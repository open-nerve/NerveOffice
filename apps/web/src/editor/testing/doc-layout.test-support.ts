// 文字文档真实的排版（M6-P4 S6 spec §9、S10 spec §7）：jsdom 里跑 engine-render 真实的排版与绘制，只有画布是替身（每个字一样宽）。
// - layOut：粘贴的内容写进文档之后 SDK 排不排得出来。SDK 排版时取必需的字段不看在不在（图片的 docTransform.size、列宽、行高、边框的颜色等），
//   缺了就抛错；那时正文已经改了，会照常自动保存，之后这份文档阅读与编辑都打不开。所以只核对“过得了结构检查”不够，要真的排一遍、画一遍；
// - openLaidOutDoc：真实的 Univer（docs、docs-drawing 插件与它们的命令、变更、历史）加一个假的渲染单元。排版是真的；画布上的图片照 SDK 画的
//   规则摆（docs-drawing-ui 1.0.1 的 _collectDrawingPosition），变更之后要不要重新排也照它的规则（docs-ui 的 doesDocMutationRequireLayout）。
//   真实的界面在 E2E（image-float.spec.ts）
import type { ICustomBlock, IDocumentBody, IDocumentData, IParagraph } from '@univerjs/core'
import { DOC_TABLE_TOKENS, DOC_TEMPLATE } from '@nerve-office/contracts'
import { DocumentDataModel, ICommandService, IUniverInstanceService, ObjectRelativeFromH, PositionedObjectLayoutType, Univer, UniverInstanceType } from '@univerjs/core'
import { DocSelectionManagerService, DocSkeletonManagerService, UniverDocsPlugin } from '@univerjs/docs'
import { UniverDocsDrawingPlugin } from '@univerjs/docs-drawing'
import { DocRenderController } from '@univerjs/docs-ui'
import { getDrawingShapeKeyByDrawingSearch, UniverDrawingPlugin } from '@univerjs/drawing'
import { Documents, DocumentSkeleton, DocumentViewModel, UniverRenderingContext, Vector2 } from '@univerjs/engine-render'
import { genTableSource, laidOutLines } from '../internal-api/common-ui.ts'
import { injectorOf, IUndoRedoService } from '../internal-api/common.ts'
import { IRenderManagerService } from '../internal-api/ui.ts'

export type LaidOutLine = ReturnType<typeof laidOutLines>[number]

/** 每个字的宽 */
export const CHAR_WIDTH = 8

/** 画布的替身：量文字按字数算，画什么都不做 */
function drawing(): CanvasRenderingContext2D {
  const known: Record<string, unknown> = {
    canvas: { width: 1000, height: 1000 },
    measureText: (text: string) => ({
      width: text.length * CHAR_WIDTH,
      fontBoundingBoxAscent: 10,
      fontBoundingBoxDescent: 3,
      actualBoundingBoxAscent: 9,
      actualBoundingBoxDescent: 2,
      actualBoundingBoxLeft: 0,
      actualBoundingBoxRight: text.length * CHAR_WIDTH,
    }),
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    getLineDash: () => [],
    createLinearGradient: () => ({ addColorStop: () => {} }),
  }
  return new Proxy(known, {
    get: (target, key) => typeof key === 'string' && key in target ? target[key] : () => {},
    set: (target, key, value) => typeof key === 'string' && Reflect.set(target, key, value),
  }) as unknown as CanvasRenderingContext2D
}

/** 让 jsdom 的画布交回替身：用例开头调用一次，vi.restoreAllMocks 之后失效 */
export function canvasStandIn(): CanvasRenderingContext2D {
  return drawing()
}

function skeletonOf(viewModel: DocumentViewModel): DocumentSkeleton {
  // 文档的排版用不到语言服务
  const skeleton = DocumentSkeleton.create(viewModel, {} as Parameters<typeof DocumentSkeleton.create>[1])
  skeleton.calculate()
  return skeleton
}

export interface LaidOut {
  /** 每一行的高 */
  readonly lines: readonly number[]
  /** 画出来的宽：排版结果里没有算不出来的数 */
  readonly finite: boolean
}

/** 正文连同它的数据放进一份平台的空白文档：排版、绘制一遍，抛错就是打不开 */
export function layOut(body: IDocumentBody, data: Partial<IDocumentData>): LaidOut {
  const end = body.dataStream.length
  const snapshot = {
    ...structuredClone(DOC_TEMPLATE),
    ...structuredClone({ tableSource: data.tableSource ?? {}, drawings: data.drawings ?? {}, drawingsOrder: data.drawingsOrder ?? [] }),
    id: 'doc',
    body: structuredClone({
      ...body,
      dataStream: `${body.dataStream}\r\n`,
      paragraphs: [...(body.paragraphs ?? []), { startIndex: end, paragraphId: 'last' }],
      sectionBreaks: [...(body.sectionBreaks ?? []), { startIndex: end + 1, sectionId: 'last' }],
    }),
  } as unknown as IDocumentData
  const skeleton = skeletonOf(new DocumentViewModel(new DocumentDataModel(snapshot)))
  Documents.create('doc', skeleton).draw(new UniverRenderingContext(drawing()))
  const lines = (skeleton.getSkeletonData()?.pages ?? []).flatMap(page => page.sections.flatMap(section => section.columns.flatMap(column => column.lines)))
  const heights = lines.map(line => line.lineHeight)
  return { lines: heights, finite: lines.every(line => Number.isFinite(line.top) && Number.isFinite(line.lineHeight)) }
}

/** 以正文的左上角为原点的矩形 */
export type Box = Pick<LaidOutLine, 'left' | 'top' | 'right' | 'bottom'>

/** 样本里的一张图片：按 \b 的先后对应 */
export interface SampleImage {
  readonly id: string
  readonly width: number
  readonly height: number
  /** 默认嵌入型 */
  readonly layoutType?: PositionedObjectLayoutType
  readonly behindDoc?: 0 | 1
  readonly positionH?: object
  readonly positionV?: object
  /** 图片下方与字的间距 */
  readonly distB?: number
}

export const UNIT = 'doc-1'
/** 正文画在场景里的位置：换算漏掉它的，用例会差出来 */
const ORIGIN = { docsLeft: 100, docsTop: 40 }
const MUTATION = 'doc.mutation.rich-text-editing'

/** 一份文字文档的快照：段落、分节符、图片的占位与表格都按正文推出；bullets 是带编号的段落（段落的文字） */
export function docOf(dataStream: string, images: readonly SampleImage[] = [], bullets: readonly string[] = []): IDocumentData {
  const at = (char: string): number[] => [...dataStream].flatMap((item, index) => item === char ? [index] : [])
  const { tableStart, tableEnd, rowStart, cellStart } = DOC_TABLE_TOKENS
  const paragraphs = at('\r').map((startIndex): IParagraph => {
    const text = dataStream.slice(0, startIndex).split(/[\r\n]/).at(-1) ?? ''
    return { startIndex, paragraphId: `p${startIndex}`, ...(bullets.includes(text.replaceAll('\b', '')) ? { bullet: { listId: 'ordered', listType: 'ORDER_LIST', nestingLevel: 0 } } : {}) }
  })
  const tables = at(tableStart).map((startIndex, index) => ({ startIndex, endIndex: dataStream.indexOf(tableEnd, startIndex) + 1, tableId: `t${index}` }))
  const tableSource = Object.fromEntries(tables.map(({ startIndex, endIndex, tableId }) => {
    const text = dataStream.slice(startIndex, endIndex)
    const rows = text.split(rowStart).length - 1
    return [tableId, { ...genTableSource(rows, (text.split(cellStart).length - 1) / rows, 660), tableId }]
  }))
  const drawings = Object.fromEntries(images.map(({ id, width, height, layoutType = PositionedObjectLayoutType.INLINE, behindDoc = 0, positionH = { relativeFrom: 0, posOffset: 0 }, positionV = { relativeFrom: 1, posOffset: 0 }, distB = 0 }) => [id, {
    unitId: UNIT,
    subUnitId: UNIT,
    drawingId: id,
    drawingType: 0,
    source: '',
    transform: { left: 0, top: 0, width, height },
    docTransform: { size: { width, height }, positionH, positionV, angle: 0 },
    behindDoc,
    title: '',
    description: '',
    layoutType,
    wrapText: 0,
    distT: 0,
    distB,
    distL: 0,
    distR: 0,
  }]))
  const drawingsOrder = images.map(({ id }) => id)
  return {
    ...structuredClone(DOC_TEMPLATE),
    id: UNIT,
    tableSource,
    drawings,
    drawingsOrder,
    // 打开时 SDK 以资源里的这一份为准
    resources: [{ name: 'DOC_DRAWING_PLUGIN', data: JSON.stringify({ data: drawings, order: drawingsOrder }) }],
    body: {
      dataStream,
      paragraphs,
      tables,
      customBlocks: at('\b').map((startIndex, index): ICustomBlock => ({ startIndex, blockId: images[index]?.id ?? '' })),
      sectionBreaks: at('\n').map(startIndex => ({ startIndex, sectionId: `s${startIndex}` })),
    },
  } as unknown as IDocumentData
}

export interface LaidOutDoc {
  readonly univer: Univer
  readonly snapshot: () => IDocumentData
  /** 一张图片画着的地方；没有画出来时抛错 */
  readonly painted: (drawingId: string) => Box
  /** 用鼠标把图片拖到、缩放到这个样子（还没有执行命令） */
  readonly dragTo: (drawingId: string, box: Partial<Box>) => void
  /** 正文里排出来的各行（单元格里的不算） */
  readonly lines: () => readonly LaidOutLine[]
  /** 画面滚到、缩放到这样 */
  readonly look: (view: { readonly scroll: { readonly x: number, readonly y: number }, readonly scale: number }) => void
  /** SDK 自己之外，另外重新排了几次 */
  readonly relaid: () => number
  readonly run: (id: string, params?: object) => unknown
  /** 执行一次正文的变更，照 SDK 的命令那样带上 textRanges */
  readonly mutate: (actions: unknown, textRanges?: readonly object[] | null) => unknown
  readonly undo: () => boolean
  readonly redo: () => boolean
  readonly select: (start: number, end?: number) => void
  readonly selections: () => readonly (readonly [number, number])[]
  readonly dispose: () => void
}

/** 打开一份排好版的文档。用例开头先让 jsdom 的画布交回 canvasStandIn() */
export function openLaidOutDoc(data: IDocumentData): LaidOutDoc {
  const univer = new Univer()
  univer.registerPlugin(UniverDocsPlugin)
  univer.registerPlugin(UniverDrawingPlugin)
  univer.registerPlugin(UniverDocsDrawingPlugin)
  const injector = injectorOf(univer)
  let render: object | null = null
  injector.add([IRenderManagerService, { useValue: { getRenderUnitById: (unitId: string) => unitId === UNIT ? render : null, getRenderAll: () => new Map() } as never }])
  const model = univer.createUnit<IDocumentData, DocumentDataModel>(UniverInstanceType.UNIVER_DOC, structuredClone(data))
  injector.get(IUniverInstanceService).focusUnit(UNIT)
  // 撤销、重做的命令随这个服务登记
  injector.get(IUndoRedoService)
  const viewModel = new DocumentViewModel(model)
  const skeleton = skeletonOf(viewModel)
  const objects = new Map<string, { left: number, top: number, width: number, height: number, angle: number }>()
  const page = () => {
    const { pages } = skeleton.getSkeletonData() ?? { pages: [] }
    const [first] = pages
    if (first === undefined || pages.length !== 1)
      throw new Error('连续版式里应当正好一页')
    return first
  }
  const paint = (): void => {
    objects.clear()
    const { marginLeft, marginTop, skeDrawings } = page()
    for (const [drawingId, { aLeft, aTop, width, height, drawingOrigin }] of skeDrawings) {
      const floating = drawingOrigin.layoutType !== PositionedObjectLayoutType.INLINE
      const { positionH } = drawingOrigin.docTransform
      const left = floating && positionH.relativeFrom === ObjectRelativeFromH.PAGE ? positionH.posOffset ?? 0 : aLeft + marginLeft
      objects.set(getDrawingShapeKeyByDrawingSearch({ unitId: UNIT, subUnitId: UNIT, drawingId }), { left: ORIGIN.docsLeft + left, top: ORIGIN.docsTop + marginTop + aTop, width, height, angle: 0 })
    }
  }
  paint()
  let relaid = 0
  const services = new Map<unknown, unknown>([
    [DocSkeletonManagerService, { getViewModel: () => viewModel, getSkeleton: () => skeleton }],
    [DocRenderController, { reRender: (unitId: string) => {
      if (unitId !== UNIT)
        return
      relaid += 1
      skeleton.calculate()
      paint()
    } }],
  ])
  let view = { scroll: { x: 0, y: 0 }, scale: 1 }
  render = {
    unitId: UNIT,
    with: (token: unknown) => services.get(token),
    scene: {
      getObject: (key: string) => objects.get(key) ?? null,
      getTransformer: () => null,
      getViewport: () => ({ getAbsoluteVector: ({ x, y }: Vector2) => Vector2.FromArray([(x - view.scroll.x) * view.scale, (y - view.scroll.y) * view.scale]) }),
    },
    engine: { getCanvasElement: () => ({ getBoundingClientRect: () => ({ left: 0, top: 0 }) }) },
    mainComponent: { getOffsetConfig: () => ORIGIN },
  }

  const commands = injector.get(ICommandService)
  // 正文是原地改的，比较文字；图片的数据每次换新的
  const seen = () => ({ text: model.getBody()?.dataStream, drawings: { ...model.getSnapshot().drawings } })
  let before = seen()
  commands.onCommandExecuted(({ id }) => {
    if (id !== MUTATION)
      return
    const after = seen()
    const overlay = (drawing: object | undefined): boolean => (drawing as { layoutType?: number } | undefined)?.layoutType === PositionedObjectLayoutType.WRAP_NONE
    const changed = Object.keys({ ...before.drawings, ...after.drawings }).filter(key => before.drawings[key] !== after.drawings[key])
    if (before.text !== after.text || changed.some(key => !overlay(before.drawings[key]) || !overlay(after.drawings[key]))) {
      skeleton.calculate()
      paint()
    }
    before = after
  })

  const selections = injector.get(DocSelectionManagerService)
  const target = { unitId: UNIT, subUnitId: UNIT }
  const object = (drawingId: string) => {
    const found = objects.get(getDrawingShapeKeyByDrawingSearch({ ...target, drawingId }))
    if (found === undefined)
      throw new Error(`画布上没有图片 ${drawingId}`)
    return found
  }
  /** 场景坐标换成以正文左上角为原点的 */
  const corner = (): { readonly left: number, readonly top: number } => ({ left: ORIGIN.docsLeft + page().marginLeft, top: ORIGIN.docsTop + page().marginTop })
  return {
    univer,
    snapshot: () => model.getSnapshot(),
    painted: (drawingId) => {
      const { left, top, width, height } = object(drawingId)
      const origin = corner()
      return { left: left - origin.left, top: top - origin.top, right: left - origin.left + width, bottom: top - origin.top + height }
    },
    dragTo: (drawingId, { left, top, right, bottom }) => {
      const found = object(drawingId)
      const origin = corner()
      const x = left === undefined ? found.left : origin.left + left
      const y = top === undefined ? found.top : origin.top + top
      Object.assign(found, { left: x, top: y, width: right === undefined ? found.width : origin.left + right - x, height: bottom === undefined ? found.height : origin.top + bottom - y })
    },
    lines: () => laidOutLines(page()),
    look: (next) => {
      view = next
    },
    relaid: () => relaid,
    run: (id, params) => commands.syncExecuteCommand(id, params),
    mutate: (actions, textRanges = null) => commands.syncExecuteCommand(MUTATION, { unitId: UNIT, segmentId: '', actions, textRanges }),
    undo: () => commands.syncExecuteCommand('univer.command.undo'),
    redo: () => commands.syncExecuteCommand('univer.command.redo'),
    select: (start, end = start) => selections.__replaceTextRangesWithNoRefresh({ textRanges: [{ startOffset: start, endOffset: end, collapsed: start === end, segmentId: '', isActive: true }], rectRanges: [], segmentId: '', segmentPage: -1, isEditing: false, style: undefined } as never, target),
    selections: () => (selections.getTextRanges(target) ?? []).map(({ startOffset, endOffset }) => [startOffset, endOffset] as const),
    dispose: () => univer.dispose(),
  }
}

/** 画在这个范围里的字。左右各留半个字的余量：SDK 让一行的最后一个字略微伸出去，没有图片时在右边的页边也这样 */
export function textUnder(lines: readonly LaidOutLine[], { left, top, right, bottom }: Box): string {
  const inset = CHAR_WIDTH / 2
  return lines.filter(line => line.top < bottom - 1 && line.bottom > top + 1).flatMap(line => line.chars.filter(char => char.left < right - inset && char.right > left + inset)).map(({ char }) => char).join('')
}
