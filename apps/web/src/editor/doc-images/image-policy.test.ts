// 文字文档插入图片（image-policy.ts，M6-P4 S4 spec §2～§6）：jsdom 里真实的 Univer core 与 docs、docs-drawing 插件（渲染引擎给 docs 的命令取
// 渲染服务用，不画）。界面插件起不来：开始插入的命令用同 id 的替身登记，菜单、快捷键、布局与组件服务记下调用；选区直接写进真实的选区服务。
// 变更、历史与撤销都由真实的 SDK 执行；文件框由用例给文件，上传是替身。真实的界面在 E2E（images.spec.ts）
import type { IDocumentData } from '@univerjs/core'
import type { IMenuItem } from '@univerjs/ui'
import type { ImageInputState } from '../images/image-input-state.ts'
import type { PlatformImageIo } from '../images/platform-image-io.ts'
import type { DocImagesOptions } from './image-policy.ts'
import { File as NodeFile } from 'node:buffer'
import { DOC_TABLE_TOKENS } from '@nerve-office/contracts'
import { BooleanNumber, CommandType, ICommandService, IUniverInstanceService, JSONX, PositionedObjectLayoutType, TextXActionType, Univer } from '@univerjs/core'
import { FUniver } from '@univerjs/core/facade'
import { DocContentInsertService, DocSelectionManagerService, UniverDocsPlugin } from '@univerjs/docs'
import { UniverDocsDrawingPlugin } from '@univerjs/docs-drawing'
import { UniverDrawingPlugin } from '@univerjs/drawing'
import { UniverRenderEnginePlugin } from '@univerjs/engine-render'
import { ComponentManager, ILayoutService, IMenuManagerService, IShortcutService } from '@univerjs/ui'
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { deferred } from '../async-tools.ts'
import { deselectDocImages, docCaretInView, placeDocCaretAt, selectedDocImages } from '../internal-api/common-ui.ts'
import { injectorOf, IUndoRedoService } from '../internal-api/common.ts'
import { DOC_IMAGE_COMMANDS, installDocImages } from './image-policy.ts'
import '@univerjs/docs/facade'

vi.hoisted(() => {
  // jsdom 没有 Path2D：界面包在模块求值时可能创建它。这里不渲染
  globalThis.Path2D ??= class {} as unknown as typeof Path2D
})

// 要靠渲染的几样用替身：页面上的一点换成光标，默认是不在画布上；光标看不看得见，默认看得见；选中的图片，默认没有
// （换算在 internal-api 的 doc-view.test.ts、doc-image-selection.test.ts）
vi.mock('../internal-api/common-ui.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../internal-api/common-ui.ts')>()
  return { ...actual, placeDocCaretAt: vi.fn(() => false), docCaretInView: vi.fn(() => true), selectedDocImages: vi.fn(() => []), deselectDocImages: vi.fn() }
})

type Uploaded = Awaited<ReturnType<PlatformImageIo['upload']>>

const UNIT = 'doc-1'
const USER = 'user-1'
const ORIGIN = 'https://nerve.example'
const MUTATION = 'doc.mutation.rich-text-editing'
const WRAP = 'doc.command.update-doc-drawing-wrapping-style'
const ASSETS = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333'] as const
const { tableStart, rowStart, cellStart, cellEnd, rowEnd, tableEnd } = DOC_TABLE_TOKENS
const TABLE = `${tableStart}${rowStart}${cellStart}格\r\n${cellEnd}${rowEnd}${tableEnd}`

function documentOf(dataStream: string): IDocumentData {
  const paragraphs = [...dataStream].flatMap((char, index) => char === '\r' ? [{ startIndex: index, paragraphId: `para_${index}` }] : [])
  return { id: UNIT, documentStyle: {}, body: { dataStream, paragraphs, sectionBreaks: [{ startIndex: dataStream.length - 1, sectionId: 'section_1' }] } }
}

function uploaded(index: number, width = 1000, height = 400): Uploaded {
  const assetId = ASSETS[index] ?? ''
  return { assetId, url: `/api/assets/${assetId}`, width, height, bytes: 1, mimeType: 'image/png' }
}

const cleanups: (() => void)[] = []

beforeEach(() => {
  vi.stubGlobal('File', NodeFile)
})

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse())
    cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.mocked(placeDocCaretAt).mockClear()
  vi.mocked(docCaretInView).mockReset().mockReturnValue(true)
  vi.mocked(selectedDocImages).mockReset().mockReturnValue([])
  vi.mocked(deselectDocImages).mockClear()
})

function open(dataStream = '甲乙丙\r\n', count = 1) {
  const univer = new Univer()
  cleanups.push(() => univer.dispose())
  univer.registerPlugin(UniverRenderEnginePlugin)
  univer.registerPlugin(UniverDocsPlugin)
  univer.registerPlugin(UniverDrawingPlugin)
  univer.registerPlugin(UniverDocsDrawingPlugin)
  const univerAPI = FUniver.newAPI(univer)
  const document_ = univerAPI.createDocument(documentOf(dataStream))
  const injector = injectorOf(univer)
  injector.get(IUniverInstanceService).focusUnit(UNIT)
  // 撤销、重做的命令随这个服务登记
  injector.get(IUndoRedoService)
  const steps: string[] = []
  const menus = new Map<string, IMenuItem>()
  injector.add([IMenuManagerService, { useValue: { mergeMenu: (source: Record<string, { menuItemFactory: (accessor: unknown) => IMenuItem }>) => {
    for (const [key, { menuItemFactory }] of Object.entries(source))
      menus.set(key, menuItemFactory({ get: (token: never) => injector.get(token) }))
  } } as never }])
  injector.add([IShortcutService, { useValue: { registerShortcut: () => ({ dispose: () => {} }) } as never }])
  injector.add([ILayoutService, { useValue: { focus: (unitId: string) => steps.push(`focus ${unitId}`) } as never }])
  injector.add([ComponentManager])
  const components = injector.get(ComponentManager)
  components.register('drawing-ui.arrange', () => 'arrange')
  components.register('COMPONENT_DOC_DRAWING_PANEL', () => createElement('div', {}, '裁剪', '文字环绕', '位置'))
  const commands = injector.get(ICommandService)
  const sdk = vi.fn(() => true)
  commands.registerCommand({ id: DOC_IMAGE_COMMANDS.start, type: CommandType.COMMAND, handler: sdk })
  const closeCrop = vi.fn((_accessor: unknown, _params?: object) => true)
  commands.registerCommand({ id: 'sheet.operation.close-image-crop', type: CommandType.OPERATION, handler: closeCrop })

  const selections = injector.get(DocSelectionManagerService)
  const select = (start: number, end = start): void => selections.__replaceTextRangesWithNoRefresh({ textRanges: [{ startOffset: start, endOffset: end, collapsed: start === end, segmentId: '', isActive: true }], rectRanges: [], segmentId: '', segmentPage: -1, isEditing: false, style: undefined } as never, { unitId: UNIT, subUnitId: UNIT })
  const container = window.document.createElement('div')
  window.document.body.append(container)
  cleanups.push(() => container.remove())
  // 文件框：点开就交回这几个文件
  const files = Array.from({ length: count }, (_, index) => new File([new Uint8Array(1)], `${index}.png`, { type: 'image/png' }))
  const clicked = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) {
    Object.defineProperty(this, 'files', { value: files })
    queueMicrotask(() => this.dispatchEvent(new Event('change')))
  })
  let user: string | undefined = USER
  const permission = new Set<() => void>()
  const compositions = new Set<() => void>()
  let composing = false
  let next = 0
  const upload = vi.fn<DocImagesOptions['io']['upload']>(async () => uploaded(next++))
  const states: ImageInputState[] = []
  const failed = vi.fn()
  const placed: number[] = []
  const redraw = vi.fn()
  /** 另外请 SDK 放的选区（由 docs-ui 放，这里没有它） */
  const asked: unknown[] = []
  selections.refreshSelection$.subscribe(refresh => refresh && asked.push(refresh.docRanges))
  /** 变更带的选区：SDK 按它放光标；isEditing 为真时把光标滚进画面 */
  const carets: unknown[] = []
  const scrolls: unknown[] = []
  /** 接下来的一次变更，正文改完之后排版抛错：排在平台的监听之前，与 SDK 相同 */
  let broken = false
  commands.onCommandExecuted(({ id, params }) => {
    if (id !== MUTATION)
      return
    if (broken) {
      broken = false
      throw new Error('排不出来')
    }
    const { textRanges, isEditing } = params as { textRanges?: unknown, isEditing?: unknown }
    carets.push(textRanges)
    scrolls.push(isEditing)
  })
  const images = installDocImages(univer, univerAPI, {
    unitId: UNIT,
    container,
    origin: ORIGIN,
    snapshot: () => document_.getDocumentDataModel().getSnapshot(),
    placeCaret: offset => placed.push(offset),
    redraw,
    identity: { current: () => user === undefined ? undefined : { user: { id: user } }, subscribe: (listener: () => void) => {
      permission.add(listener)
      return () => {
        permission.delete(listener)
      }
    } } as never,
    io: { upload },
    composition: { composing: () => composing, onChange: (listener) => {
      compositions.add(listener)
      return () => {
        compositions.delete(listener)
      }
    } },
    changed: state => states.push(state),
    failed,
  })
  const snapshot = (): IDocumentData => document_.getDocumentDataModel().getSnapshot()
  return {
    univerAPI,
    commands,
    components,
    menus,
    container,
    steps,
    sdk,
    closeCrop,
    select,
    images,
    upload,
    clicked,
    states,
    failed,
    placed,
    redraw,
    carets,
    scrolls,
    insertPositions: injector.get(DocContentInsertService),
    breakLayout: () => {
      broken = true
    },
    text: () => snapshot().body?.dataStream,
    snapshot,
    asked,
    start: (params?: object): boolean => commands.syncExecuteCommand(DOC_IMAGE_COMMANDS.start, params),
    done: async () => vi.waitFor(() => expect(states.at(-1)?.kind).not.toBe('busy')),
    last: () => states.at(-1),
    compose: (next: boolean) => {
      composing = next
      for (const listener of [...compositions])
        listener()
    },
    changeUser: (id: string | undefined) => {
      user = id
      for (const listener of [...permission])
        listener()
    },
  }
}

function setOnline(online: boolean): void {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online)
  window.dispatchEvent(new Event(online ? 'online' : 'offline'))
}

/** 一个按钮现在是不是灰着 */
function disabledOf(item: IMenuItem | undefined): unknown {
  let value: unknown
  item?.disabled$?.subscribe((next) => {
    value = next
  }).unsubscribe()
  return value
}

describe('从光标处插入', () => {
  it('图片写进正文与图片数据：平台的相对地址、嵌入型、缩到 500 以内；光标放到它后面；一步撤销、一步重做', async () => {
    const h = open()
    h.select(1)
    expect(h.start()).toBe(true)
    expect(h.sdk, 'SDK 自己的流程不再走').not.toHaveBeenCalled()
    await h.done()
    expect(h.text()).toBe('甲\b乙丙\r\n')
    const [id = ''] = h.snapshot().drawingsOrder ?? []
    expect(h.snapshot().body?.customBlocks).toEqual([{ startIndex: 1, blockId: id }])
    expect(h.snapshot().drawings?.[id]).toMatchObject({ source: `/api/assets/${ASSETS[0]}`, layoutType: PositionedObjectLayoutType.INLINE, behindDoc: BooleanNumber.FALSE, docTransform: { size: { width: 500, height: 200 } } })
    expect(h.carets).toEqual([[{ startOffset: 2, endOffset: 2, collapsed: true }]])
    expect(h.last()).toEqual({ kind: 'complete', operation: 'insert', completed: 1, total: 1 })
    await h.univerAPI.undo()
    expect(h.text()).toBe('甲乙丙\r\n')
    expect(h.snapshot().drawingsOrder ?? []).toEqual([])
    await h.univerAPI.redo()
    expect(h.text()).toBe('甲\b乙丙\r\n')
  })

  it('打开文件框之前先把焦点放回文档：选完接着打字', async () => {
    const h = open()
    h.select(1)
    h.start()
    expect(h.steps).toEqual([`focus ${UNIT}`])
    expect(h.clicked).toHaveBeenCalledOnce()
    await h.done()
  })

  it('焦点不在正文时按下画布：先把焦点放回文档（image-click-focus.ts）；销毁之后不管', () => {
    const h = open()
    const canvas = window.document.createElement('canvas')
    h.container.append(canvas)
    canvas.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    expect(h.steps).toEqual([`focus ${UNIT}`])
    h.images.dispose()
    canvas.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    expect(h.steps).toHaveLength(1)
  })

  it('插进去的图片：改环绕方式由平台写（image-float.ts）；选中期间占位挪了，文字选区跟着走（image-selection.ts）；销毁之后都撤掉', async () => {
    const h = open()
    h.select(1)
    h.start()
    await h.done()
    const [drawingId = ''] = h.snapshot().drawingsOrder ?? []
    const wrap = { unitId: UNIT, subUnitId: UNIT, wrappingStyle: 'behindText', drawings: [{ drawingId }] }
    h.redraw.mockClear()
    expect(h.commands.syncExecuteCommand(WRAP, wrap)).toBe(true)
    expect(h.redraw, '图片的数据变了，请 SDK 重画').toHaveBeenCalledOnce()
    expect(h.snapshot().drawings?.[drawingId]).toMatchObject({ layoutType: PositionedObjectLayoutType.WRAP_NONE, behindDoc: BooleanNumber.TRUE })

    vi.mocked(selectedDocImages).mockReturnValue([drawingId])
    h.select(1, 2)
    const insertBefore = (): boolean => h.commands.syncExecuteCommand(MUTATION, { unitId: UNIT, segmentId: '', actions: JSONX.getInstance().editOp([{ t: TextXActionType.INSERT, len: 2, body: { dataStream: '开头' } }], ['body']), textRanges: null })
    h.asked.length = 0
    insertBefore()
    expect(h.asked).toEqual([[expect.objectContaining({ startOffset: 3, endOffset: 4 })]])
    h.images.dispose()
    insertBefore()
    expect(h.asked).toHaveLength(1)
    expect(h.commands.hasCommand(WRAP)).toBe(false)
  })

  it('命令当即交回，不等上传；上传期间打的字留在原处，图片仍插在开始时的地方，光标不抢', async () => {
    const h = open()
    const slow = deferred<Uploaded>()
    h.upload.mockReturnValueOnce(slow.promise)
    h.select(1)
    h.start()
    await vi.waitFor(() => expect(h.upload).toHaveBeenCalled())
    h.univerAPI.getDocument(UNIT)?.insertText(0, '开头')
    h.select(5)
    h.carets.length = 0
    slow.resolve(uploaded(0))
    await h.done()
    expect(h.text()).toBe('开头甲\b乙丙\r\n')
    expect(h.carets, '光标在图片后面的文字里，跟着后移一位').toEqual([[expect.objectContaining({ startOffset: 6, endOffset: 6 })]])
    await h.univerAPI.undo()
    expect(h.text(), '图片自成一步').toBe('开头甲乙丙\r\n')
  })

  it('上传期间在前面粘贴的内容排不出来、又退了回去：图片仍插在开始时的地方', async () => {
    const h = open()
    const slow = deferred<Uploaded>()
    h.upload.mockReturnValueOnce(slow.promise)
    h.select(3)
    h.start()
    await vi.waitFor(() => expect(h.upload).toHaveBeenCalled())
    const pasted = JSONX.getInstance().editOp([{ t: TextXActionType.INSERT, len: 2, body: { dataStream: '粘贴' } }], ['body'])
    const undo = JSONX.invertWithDoc(pasted, h.snapshot())
    h.breakLayout()
    expect(() => h.commands.syncExecuteCommand(MUTATION, { unitId: UNIT, segmentId: '', actions: pasted, textRanges: null })).toThrow('排不出来')
    h.commands.syncExecuteCommand(MUTATION, { unitId: UNIT, segmentId: '', actions: undo, textRanges: null, noHistory: true })
    expect(h.text()).toBe('甲乙丙\r\n')
    slow.resolve(uploaded(0))
    await h.done()
    expect(h.text()).toBe('甲乙丙\b\r\n')
  })

  it('几张一起：先后不变，都在一段里，每张一步撤销', async () => {
    const h = open('甲乙\r\n', 3)
    h.select(1)
    h.start()
    await h.done()
    expect(h.text()).toBe('甲\b\b\b乙\r\n')
    expect(h.snapshot().body?.customBlocks?.map(block => h.snapshot().drawings?.[block.blockId])).toEqual(ASSETS.map(asset => expect.objectContaining({ source: `/api/assets/${asset}` }) as object))
    await h.univerAPI.undo()
    expect(h.text()).toBe('甲\b\b乙\r\n')
  })

  it('光标看得见时由 SDK 滚过去；上传期间滚到了别处就不拉回来，每一张都按当时的画面算', async () => {
    const h = open('甲乙\r\n', 3)
    vi.mocked(docCaretInView).mockReturnValueOnce(true).mockReturnValueOnce(false).mockReturnValueOnce(true)
    h.select(1)
    h.start()
    await h.done()
    expect(h.scrolls).toEqual([true, false, true])
  })

  it('选中图片时插入：插完之后光标在新的一张后面，原来那张不再选中（image-selection.ts）', async () => {
    const h = open('甲乙\r\n')
    h.select(1)
    h.start()
    await h.done()
    vi.mocked(selectedDocImages).mockReturnValue(h.snapshot().drawingsOrder ?? [])
    h.select(1, 2)
    expect(deselectDocImages, '前提：选中的就是它').not.toHaveBeenCalled()
    h.start()
    await h.done()
    expect(h.text(), '插在它后面，不换掉它').toBe('甲\b\b乙\r\n')
    // 界面在时 SDK 按变更带的选区放光标
    expect(h.carets.at(-1)).toEqual([{ startOffset: 3, endOffset: 3, collapsed: true }])
    h.select(3)
    expect(deselectDocImages).toHaveBeenCalledOnce()
  })

  it('选中了一段之内的文字：换掉它，段落留着', async () => {
    const h = open()
    h.select(1, 3)
    h.start()
    await h.done()
    expect(h.text()).toBe('甲\b\r\n')
  })

  it('正在组字：等组字结束、SDK 写进最后的文字之后才插', async () => {
    const h = open()
    h.select(1)
    h.compose(true)
    h.start()
    await vi.waitFor(() => expect(h.upload).toHaveBeenCalled())
    await new Promise(resolve => setTimeout(resolve, 10))
    expect(h.text()).toBe('甲乙丙\r\n')
    h.compose(false)
    // 组字结束的通知早于 SDK 写进最后的文字
    h.univerAPI.getDocument(UNIT)?.insertText(1, '你好')
    h.select(3)
    await h.done()
    expect(h.text()).toBe('甲\b你好乙丙\r\n')
  })
})

describe('粘贴与拖放进来的文件（M6-P4 S5）', () => {
  const files = () => [new File([new Uint8Array(1)], 'a.png', { type: 'image/png' })]

  it('粘贴的插在光标处，不开文件框；键盘焦点先回到正文', async () => {
    const h = open()
    h.select(1)
    h.images.insertFiles('paste', files())
    expect(h.steps).toEqual([`focus ${UNIT}`])
    await h.done()
    expect(h.clicked).not.toHaveBeenCalled()
    expect(h.text()).toBe('甲\b乙丙\r\n')
    expect(h.last()).toEqual({ kind: 'complete', operation: 'paste', completed: 1, total: 1 })
  })

  it('拖进来的先把光标放到松手的地方，再从那里插；不在画布上时用现在的光标；键盘焦点都回到正文', async () => {
    const h = open()
    h.select(1)
    const point = { clientX: 40, clientY: 60 }
    vi.mocked(placeDocCaretAt).mockImplementationOnce(() => {
      h.select(3)
      return true
    })
    h.images.insertFiles('insert', files(), point)
    await h.done()
    expect(placeDocCaretAt).toHaveBeenCalledExactlyOnceWith(expect.anything(), UNIT, point)
    expect(h.text()).toBe('甲乙丙\b\r\n')
    expect(h.steps, '放光标时 SDK 会避让正在用的输入框（查找面板），所以另外放一次').toEqual([`focus ${UNIT}`])
    h.select(0)
    h.images.insertFiles('insert', files(), point)
    await h.done()
    expect(h.text()).toBe('\b甲乙丙\b\r\n')
    expect(h.steps).toEqual([`focus ${UNIT}`, `focus ${UNIT}`])
  })

  it('离线时拖进来：说明，光标不动', () => {
    const h = open()
    setOnline(false)
    h.images.insertFiles('insert', files(), { clientX: 40, clientY: 60 })
    expect(h.last()).toMatchObject({ kind: 'failed', reason: 'offline' })
    expect(placeDocCaretAt).not.toHaveBeenCalled()
  })
})

describe('从段落把手插入', () => {
  it('所指的段落有内容：在它下面单独成段；位置取出来就清掉，不留给下一条命令', async () => {
    const h = open('甲\r乙\r\n')
    h.select(3)
    h.insertPositions.setInsertRange({ unitId: UNIT, startOffset: 2, endOffset: 2, segmentId: '' })
    h.start({ paragraphMenuPlacement: 'below' })
    expect(h.insertPositions.consumeInsertRange(UNIT)).toBeNull()
    await h.done()
    expect(h.text()).toBe('甲\r\b\r乙\r\n')
    expect(h.snapshot().body?.paragraphs?.map(paragraph => paragraph.startIndex)).toEqual([1, 3, 5])
  })

  it('表格的把手：SDK 只把光标放到表格后面、不设位置，按菜单带的参数认出来，同样单独成段', async () => {
    const h = open(`甲\r${TABLE}乙\r\n`)
    const after = h.text()?.indexOf('乙') ?? 0
    h.select(after)
    h.start({ paragraphMenuPlacement: 'below' })
    await h.done()
    expect(h.text()).toBe(`甲\r${TABLE}\b\r乙\r\n`)
    expect(h.carets).toEqual([[{ startOffset: after + 1, endOffset: after + 1, collapsed: true }]])
  })

  it('表格后面的一段是空的：图片在它前面单独成段，空段落留着', async () => {
    const h = open(`甲\r${TABLE}\r\n`)
    h.select((h.text() ?? '').length - 2)
    h.start({ paragraphMenuPlacement: 'below' })
    await h.done()
    expect(h.text()).toBe(`甲\r${TABLE}\b\r\r\n`)
  })

  it('不能插时也清掉', () => {
    const h = open(`甲\r${TABLE}乙\r\n`)
    const cell = h.text()?.indexOf('格') ?? 0
    h.insertPositions.setInsertRange({ unitId: UNIT, startOffset: cell + 2, endOffset: cell + 2, segmentId: '' })
    expect(h.start()).toBe(false)
    expect(h.last()).toMatchObject({ kind: 'failed', reason: 'in-table' })
    expect(h.clicked).not.toHaveBeenCalled()
    expect(h.insertPositions.consumeInsertRange(UNIT)).toBeNull()
  })
})

describe('不能插的时候', () => {
  it('没有光标、离线、没有编辑许可：不开文件框，说明原因', () => {
    const h = open()
    expect(h.start()).toBe(false)
    expect(h.last()).toMatchObject({ reason: 'no-place' })
    h.select(1)
    setOnline(false)
    expect(h.start()).toBe(false)
    expect(h.last()).toMatchObject({ reason: 'offline' })
    setOnline(true)
    h.changeUser(undefined)
    expect(h.start()).toBe(false)
    expect(h.last()).toMatchObject({ reason: 'permission' })
    h.changeUser('user-2')
    expect(h.start(), '换了人也不行').toBe(false)
    expect(h.last()).toMatchObject({ reason: 'permission' })
    expect(h.clicked).not.toHaveBeenCalled()
  })

  it.each([
    ['离开编辑', (h: ReturnType<typeof open>) => h.images.settle()],
    ['撤权', (h: ReturnType<typeof open>) => h.changeUser(undefined)],
    ['销毁', (h: ReturnType<typeof open>) => h.images.dispose()],
  ])('上传期间%s：不再插', async (_label, stop) => {
    const h = open()
    const slow = deferred<Uploaded>()
    h.upload.mockReturnValueOnce(slow.promise)
    h.select(1)
    h.start()
    await vi.waitFor(() => expect(h.upload).toHaveBeenCalled())
    stop(h)
    slow.resolve(uploaded(0))
    await new Promise(resolve => setTimeout(resolve, 10))
    expect(h.text()).toBe('甲乙丙\r\n')
    expect(h.failed).not.toHaveBeenCalled()
  })
})

describe('离开编辑之前收尾（M6-P6）', () => {
  it('裁剪框照按回车那样关上：开着的写进文档（没有开着时 SDK 什么也不做），不带“取消”', () => {
    const h = open()
    h.images.settle()
    expect(h.closeCrop).toHaveBeenCalledOnce()
    expect(h.closeCrop.mock.calls[0]?.[1]).toBeUndefined()
  })
})

describe('写进文档的命令只认平台自己的参数', () => {
  const SPOT = { at: 1, replaced: 0, ownParagraph: false, follow: false }

  it.each([
    ['SDK 自己的参数', { unitId: UNIT, drawings: [{ source: 'https://example.com/a.png' }] }],
    ['没有参数', undefined],
    ['外部地址', { image: { source: 'https://example.com/a.png', width: 10, height: 10 }, spot: SPOT }],
    ['内嵌的图片', { image: { source: 'data:image/png;base64,AAAA', width: 10, height: 10 }, spot: SPOT }],
    ['没有位置', { image: { source: `/api/assets/${ASSETS[0]}`, width: 10, height: 10 } }],
  ])('%s：交回没做成，文档不变', (_label, params) => {
    const h = open()
    expect(h.commands.syncExecuteCommand(DOC_IMAGE_COMMANDS.insert, params)).toBe(false)
    expect(h.text()).toBe('甲乙丙\r\n')
    expect(h.snapshot().drawingsOrder ?? []).toEqual([])
  })

  it('位置在表格里：同样不写', () => {
    const h = open(`甲\r${TABLE}乙\r\n`)
    const at = h.text()?.indexOf('格') ?? 0
    expect(h.commands.syncExecuteCommand(DOC_IMAGE_COMMANDS.insert, { image: { source: `/api/assets/${ASSETS[0]}`, width: 10, height: 10 }, spot: { ...SPOT, at } })).toBe(false)
    expect(h.snapshot().drawingsOrder ?? []).toEqual([])
  })
})

describe('按钮、按键与侧栏', () => {
  it('三个按钮都执行开始插入；段落把手的两个带上位置参数（表格的把手借用的是第一个）', () => {
    const { menus } = open()
    expect([...menus.keys()]).toEqual(['doc.menu.image', 'doc.command.insert-float-image', 'doc.command.insert-float-image.below'])
    expect([...menus.values()].map(item => (item as { commandId?: string }).commandId)).toEqual([DOC_IMAGE_COMMANDS.start, DOC_IMAGE_COMMANDS.start, DOC_IMAGE_COMMANDS.start])
    for (const id of ['doc.command.insert-float-image', 'doc.command.insert-float-image.below'])
      expect(menus.get(id), id).toMatchObject({ params: { paragraphMenuPlacement: 'below' } })
    expect(menus.get('doc.menu.image')).not.toHaveProperty('params')
  })

  it('功能区的：在表格里、没有光标、离线时灰着，选区与连接变了当即重算；段落把手的只看离线', () => {
    const h = open(`甲\r${TABLE}乙\r\n`)
    const ribbon = h.menus.get('doc.menu.image')
    const handle = h.menus.get('doc.command.insert-float-image')
    expect([disabledOf(ribbon), disabledOf(handle)], '没有光标').toEqual([true, false])
    const values: unknown[] = []
    const subscription = ribbon?.disabled$?.subscribe(value => values.push(value))
    h.select(0)
    h.select(h.text()?.indexOf('格') ?? 0)
    h.select(0)
    setOnline(false)
    expect(disabledOf(handle)).toBe(true)
    setOnline(true)
    expect(values).toEqual([true, false, true, false, true, false])
    subscription?.unsubscribe()
    expect(disabledOf(handle)).toBe(false)
  })

  it('Esc 离开图片：光标放到图片后面（选区的末尾）', () => {
    const h = open()
    h.select(1, 2)
    expect(h.commands.syncExecuteCommand('nerve.operation.leave-doc-image')).toBe(true)
    expect(h.placed).toEqual([2])
  })

  it('侧栏：“层级”什么也不画，“位置”去掉', () => {
    const { components } = open()
    const drawn = (name: string): unknown => (components.get(name) as unknown as () => unknown)()
    expect(drawn('drawing-ui.arrange')).toBeNull()
    expect(drawn('COMPONENT_DOC_DRAWING_PANEL')).toMatchObject({ props: { children: ['裁剪', '文字环绕'] } })
  })

  it('销毁之后：两条命令都撤掉', () => {
    const h = open()
    h.images.dispose()
    expect(Object.values(DOC_IMAGE_COMMANDS).map(id => h.commands.hasCommand(id))).toEqual([false, false])
  })
})
