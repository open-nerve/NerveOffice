// 文字文档正文里图片的写法（M6-P4；doc-images/ 用）：拼出 doc.mutation.rich-text-editing 要的 actions，用 core 公开的 TextX、JSONX。
// - 插入（S4 spec §5）：正文里一个 \b 加 customBlocks，图片数据进 drawings 与 drawingsOrder 的末尾，都在同一次变更里；SDK 按路径认出新加的
//   图片、画出来（docs-drawing-ui 的 getAddOrRemoveDrawings）。不用 core 的 BuildTextUtils.drawing.add：空白文档里它把位置 0 改成 1，图片落在
//   第二段；它也不能单独成段。图片数据的字段照 SDK 插入时写的（docs-drawing-ui 的 _insertFloatImages）：嵌入型，位置写 0，改成浮动时再算；
// - 改环绕方式、位置，把占位往前挪（S10 spec §4）：几张图片在同一次变更里。浮动的位置只有一种写法：水平以页边距为准，竖直以占位所在的段落为准
import type { ICustomBlock, IDocDrawingBase, IDocumentData, JSONXActions, JSONXPath, TextXAction } from '@univerjs/core'
import { BooleanNumber, createParagraphId, DrawingTypeEnum, ImageSourceType, JSONX, ObjectRelativeFromH, ObjectRelativeFromV, PositionedObjectLayoutType, TextXActionType, WrapTextType } from '@univerjs/core'
import { buildDocTransform, docDrawingPositionToTransform } from '@univerjs/docs'

export interface DocImageData {
  readonly unitId: string
  readonly drawingId: string
  /** 平台的相对地址 */
  readonly source: string
  /** 画面上的尺寸（已经缩好的） */
  readonly width: number
  readonly height: number
}

/** 插在哪里 */
export interface DocImagePosition {
  /** 正文里的偏移 */
  readonly at: number
  /** 一起换掉的字数（从 at 往后） */
  readonly replaced: number
  /** 图片后面跟一个新的段落结尾，单独成段（at 是一段的开头） */
  readonly ownParagraph: boolean
}

/** 用到的快照 */
export type DocImageTarget = Pick<IDocumentData, 'body' | 'drawings' | 'drawingsOrder'>

/** SDK 的图片数据：嵌入型，不含图片的 id */
export function docImageDrawing({ unitId, source, width, height }: Omit<DocImageData, 'drawingId'>): object {
  const docTransform = buildDocTransform(width, height)
  return {
    unitId,
    subUnitId: unitId,
    drawingType: DrawingTypeEnum.DRAWING_IMAGE,
    imageSourceType: ImageSourceType.URL,
    source,
    transform: docDrawingPositionToTransform(docTransform),
    docTransform,
    behindDoc: BooleanNumber.FALSE,
    title: '',
    description: '',
    layoutType: PositionedObjectLayoutType.INLINE,
    wrapText: WrapTextType.BOTH_SIDES,
    distB: 0,
    distL: 0,
    distR: 0,
    distT: 0,
  }
}

export function insertDocImage(target: DocImageTarget, image: DocImageData, { at, replaced, ownParagraph }: DocImagePosition): JSONXActions {
  const jsonX = JSONX.getInstance()
  const { drawingId } = image
  const textX: TextXAction[] = []
  if (at > 0)
    textX.push({ t: TextXActionType.RETAIN, len: at })
  const ids = new Set((target.body?.paragraphs ?? []).map(paragraph => paragraph.paragraphId))
  textX.push({
    t: TextXActionType.INSERT,
    len: ownParagraph ? 2 : 1,
    body: {
      dataStream: ownParagraph ? '\b\r' : '\b',
      customBlocks: [{ startIndex: 0, blockId: drawingId }],
      ...(ownParagraph ? { paragraphs: [{ startIndex: 1, paragraphId: createParagraphId(ids) }] } : {}),
    },
  })
  if (replaced > 0)
    textX.push({ t: TextXActionType.DELETE, len: replaced })
  const operations = [
    // 文档加载之后这两项总在（docs-drawing 的资源 hook 会补上空的）；没有时先补，同 SDK
    ...(target.drawings === undefined ? [jsonX.insertOp(['drawings'], {})] : []),
    ...(target.drawingsOrder === undefined ? [jsonX.insertOp(['drawingsOrder'], [])] : []),
    jsonX.editOp(textX, ['body']),
    jsonX.insertOp(['drawings', drawingId], { ...docImageDrawing(image), drawingId }),
    jsonX.insertOp(['drawingsOrder', target.drawingsOrder?.length ?? 0], drawingId),
  ]
  return operations.reduce<JSONXActions>((all, operation) => JSONX.compose(all, operation), null)
}

/** 浮动图片在数据里的位置：离页边距多远、离占位所在的段落的起点多远 */
export interface FloatingImagePlace {
  readonly x: number
  readonly y: number
}

/** 写成 SDK 的 docTransform 里的两项 */
export function floatingImagePosition({ x, y }: FloatingImagePlace): { readonly positionH: object, readonly positionV: object } {
  return { positionH: { relativeFrom: ObjectRelativeFromH.MARGIN, posOffset: x }, positionV: { relativeFrom: ObjectRelativeFromV.PARAGRAPH, posOffset: y } }
}

/** 这张图片正浮动着，位置已经是上面那一种写法 */
export function isPlacedFloating(drawing: Pick<IDocDrawingBase, 'layoutType' | 'docTransform'>): boolean {
  const { positionH, positionV } = drawing.docTransform
  return drawing.layoutType !== PositionedObjectLayoutType.INLINE && positionH.relativeFrom === ObjectRelativeFromH.MARGIN && positionV.relativeFrom === ObjectRelativeFromV.PARAGRAPH
}

/** 环绕方式：SDK 的名字（docs-drawing 的 TextWrappingStyle）与它写进数据的两项；只有衬于、浮于文字写 behindDoc */
export const DOC_IMAGE_WRAPS = {
  inline: { layoutType: PositionedObjectLayoutType.INLINE },
  behindText: { layoutType: PositionedObjectLayoutType.WRAP_NONE, behindDoc: BooleanNumber.TRUE },
  inFrontOfText: { layoutType: PositionedObjectLayoutType.WRAP_NONE, behindDoc: BooleanNumber.FALSE },
  wrapSquare: { layoutType: PositionedObjectLayoutType.WRAP_SQUARE },
  wrapTopAndBottom: { layoutType: PositionedObjectLayoutType.WRAP_TOP_AND_BOTTOM },
} as const

export type DocImageWrapStyle = keyof typeof DOC_IMAGE_WRAPS

export function isDocImageWrapStyle(value: unknown): value is DocImageWrapStyle {
  return typeof value === 'string' && Object.hasOwn(DOC_IMAGE_WRAPS, value)
}

/** 一张图片要改的几样，省略的不动 */
export interface DocImageChange {
  readonly drawingId: string
  readonly wrap?: DocImageWrapStyle
  readonly place?: FloatingImagePlace
  /** 竖直再往下多少（上为负），参照不变；与 place 只给一个 */
  readonly down?: number
  /** 占位挪到的偏移，不在它现在的位置后面 */
  readonly moveTo?: number
}

/** 图片的数据里要改的一项：没变的不写 */
function change(path: JSONXPath, old: unknown, value: unknown): JSONXActions[] {
  if (JSON.stringify(old) === JSON.stringify(value))
    return []
  const jsonX = JSONX.getInstance()
  return [old === undefined ? jsonX.insertOp(path, value) : jsonX.replaceOp(path, old, value)]
}

/** 占位往前挪：挪到同一处的几个一起插在那里，先后照旧，再逐个删掉原来的 */
function moveBlocks(moves: readonly { readonly block: ICustomBlock, readonly to: number }[]): TextXAction[] {
  const actions: TextXAction[] = []
  let at = 0
  const skipTo = (offset: number): void => {
    if (offset > at)
      actions.push({ t: TextXActionType.RETAIN, len: offset - at })
    at = offset
  }
  for (const to of [...new Set(moves.map(move => move.to))].toSorted((a, b) => a - b)) {
    const blocks = moves.filter(move => move.to === to).map(move => move.block).toSorted((a, b) => a.startIndex - b.startIndex)
    skipTo(to)
    actions.push({ t: TextXActionType.INSERT, len: blocks.length, body: { dataStream: '\b'.repeat(blocks.length), customBlocks: blocks.map((block, startIndex) => ({ ...block, startIndex })) } })
    for (const { startIndex } of blocks) {
      skipTo(startIndex)
      actions.push({ t: TextXActionType.DELETE, len: 1 })
      at += 1
    }
  }
  return actions
}

/** 这次变更动了图片的数据没有：只打字、只改格式的没有 */
export function changesDocImages(actions: unknown): boolean {
  const onDrawings = (part: unknown): boolean => Array.isArray(part) && part[0] === 'drawings'
  return onDrawings(actions) || (Array.isArray(actions) && actions.some(onDrawings))
}

/** 改这几张图片；没有要改的时为 null */
export function changeDocImages(target: DocImageTarget, images: readonly DocImageChange[]): JSONXActions {
  const moves = images.flatMap(({ drawingId, moveTo }) => {
    const block = target.body?.customBlocks?.find(item => item.blockId === drawingId)
    return block === undefined || moveTo === undefined ? [] : [{ block, to: moveTo }]
  })
  const edits = images.flatMap(({ drawingId, wrap, place, down }) => {
    const drawing = target.drawings?.[drawingId]
    if (drawing === undefined)
      return []
    const path = ['drawings', drawingId]
    const wraps = wrap === undefined ? [] : Object.entries(DOC_IMAGE_WRAPS[wrap])
    const { positionV } = drawing.docTransform
    const moved = down === undefined ? {} : { positionV: { ...positionV, posOffset: (positionV.posOffset ?? 0) + down } }
    const positions = Object.entries(place === undefined ? moved : floatingImagePosition(place))
    return [
      ...wraps.flatMap(([key, value]) => change([...path, key], drawing[key as 'layoutType' | 'behindDoc'], value)),
      ...positions.flatMap(([key, value]) => change([...path, 'docTransform', key], drawing.docTransform[key as 'positionH' | 'positionV'], value)),
    ]
  })
  return [
    ...(moves.length === 0 ? [] : [JSONX.getInstance().editOp(moveBlocks(moves), ['body'])]),
    ...edits,
  ].reduce<JSONXActions>((all, operation) => JSONX.compose(all, operation), null)
}
