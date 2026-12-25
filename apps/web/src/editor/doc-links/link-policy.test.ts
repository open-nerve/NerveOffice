// 文字文档的超链接（link-policy.ts，M6-P4 S3 spec §2、§3）：jsdom 里真实的 Univer core 与 docs、docs-hyper-link 插件（渲染引擎给 docs 的
// 命令取渲染服务用，不画）。界面插件起不来：SDK 的五条命令用同 id 的替身登记，对话框、提示与菜单服务记下调用；选区服务的读法换成用例给的选区。
// 变更、撤销都由真实的 SDK 执行；真实的界面在 E2E（links.spec.ts）
import type { ICustomRange, IDocumentData, ITextStyle } from '@univerjs/core'
import type { DocLinkDialogProps } from './link-dialog.tsx'
import type { TextSpan } from './link-model.ts'
import { HYPERLINK_RANGE_TYPE } from '@nerve-office/contracts'
import { BooleanNumber, CommandType, ICommandService, IUniverInstanceService, Univer } from '@univerjs/core'
import { FUniver } from '@univerjs/core/facade'
import { DocSelectionManagerService, UniverDocsPlugin } from '@univerjs/docs'
import { UniverDocsHyperLinkPlugin } from '@univerjs/docs-hyper-link'
import { UniverRenderEnginePlugin } from '@univerjs/engine-render'
import { ILayoutService, IMenuManagerService } from '@univerjs/ui'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { injectorOf, IUndoRedoService } from '../internal-api/common.ts'
import { DOC_LINK_TEXTS } from '../profile/doc-locale.ts'
import { DocLinkDialog } from './link-dialog.tsx'
import { DOC_LINK_COMMANDS, DOC_LINK_DIALOG, docLinkAddress, installDocLinks } from './link-policy.ts'
import '@univerjs/docs/facade'

vi.hoisted(() => {
  // jsdom 没有 Path2D：界面包在模块求值时可能创建它。这里不渲染
  globalThis.Path2D ??= class {} as unknown as typeof Path2D
})

const UNIT = 'doc-1'
const URL_A = 'https://example.com/a'
const URL_B = 'https://example.com/b'
/** 3～7 是链接 a */
const TEXT = '前面的链接文字后面\r第二段\r\n'

function link(rangeId: string, start: number, end: number, url = URL_A): ICustomRange {
  return { rangeId, rangeType: HYPERLINK_RANGE_TYPE, startIndex: start, endIndex: end - 1, properties: { url } }
}

function documentOf(customRanges: ICustomRange[], dataStream = TEXT, textRuns: { st: number, ed: number, ts: ITextStyle }[] = []): IDocumentData {
  const paragraphs = [...dataStream].flatMap((char, index) => char === '\r' ? [{ startIndex: index, paragraphId: `para_${index}` }] : [])
  return { id: UNIT, documentStyle: {}, body: { dataStream, textRuns, customRanges, paragraphs, sectionBreaks: [{ startIndex: dataStream.length - 1, sectionId: 'section_1' }] } }
}

const univers: Univer[] = []

afterEach(() => {
  for (const univer of univers.splice(0))
    univer.dispose()
  vi.restoreAllMocks()
})

interface OpenedDialog {
  readonly options: { readonly id: string, readonly title: { readonly title: string }, readonly children: { readonly label: { readonly name: string, readonly props: DocLinkDialogProps } }, readonly maskClosable: boolean }
  readonly dispose: ReturnType<typeof vi.fn>
}

function open(options: { readonly data?: IDocumentData, readonly selections?: readonly TextSpan[], readonly access?: 'edit' | 'read' } = {}) {
  const univer = new Univer()
  univers.push(univer)
  univer.registerPlugin(UniverRenderEnginePlugin)
  univer.registerPlugin(UniverDocsPlugin)
  univer.registerPlugin(UniverDocsHyperLinkPlugin)
  const univerAPI = FUniver.newAPI(univer)
  const document = univerAPI.createDocument(options.data ?? documentOf([link('a', 3, 7)]))
  const injector = injectorOf(univer)
  injector.get(IUniverInstanceService).focusUnit(UNIT)
  // 撤销、重做的命令随这个服务登记
  injector.get(IUndoRedoService)
  const steps: string[] = []
  const mergeMenu = vi.fn()
  injector.add([IMenuManagerService, { useValue: { mergeMenu } as never }])
  injector.add([ILayoutService, { useValue: { focus: (unitId: string) => steps.push(`focus ${unitId}`) } as never }])
  const commands = injector.get(ICommandService)
  const sdk = vi.fn(() => true)
  for (const id of Object.values(DOC_LINK_COMMANDS))
    commands.registerCommand({ id, type: id.startsWith('docs.command.') ? CommandType.COMMAND : CommandType.OPERATION, handler: sdk })
  // 选区由用例给：没有界面，选区服务里没有
  let selections = options.selections ?? []
  vi.spyOn(DocSelectionManagerService.prototype, 'getTextRanges').mockImplementation(() => selections.map(({ start, end }, index) => ({ startOffset: start, endOffset: end, collapsed: start === end, isActive: index === 0, segmentId: '' })))
  const dialogs: OpenedDialog[] = []
  const messages: string[] = []
  const components = new Map<string, unknown>()
  Object.assign(univerAPI, {
    openDialog: (dialog: OpenedDialog['options']) => {
      steps.push('open')
      const dispose = vi.fn()
      dialogs.push({ options: dialog, dispose })
      return { dispose }
    },
    registerComponent: (name: string, component: unknown) => {
      components.set(name, component)
      return { dispose: () => components.delete(name) }
    },
    showMessage: ({ content }: { content: string }) => {
      messages.push(content)
    },
  })
  /** 执行过的正文变更写出的光标 */
  const carets: unknown[] = []
  commands.onCommandExecuted(({ id, params }) => {
    if (id === 'doc.mutation.rich-text-editing')
      carets.push((params as { textRanges?: unknown }).textRanges)
  })
  const uninstall = installDocLinks(univer, univerAPI, {
    unitId: UNIT,
    access: options.access ?? 'edit',
    body: () => document.getBody(),
    typingStyle: () => ({ bl: BooleanNumber.TRUE }),
  })
  const run = (id: string, params?: object): unknown => commands.syncExecuteCommand(id, params)
  /** 打开对话框，交回交给组件的东西 */
  const dialog = (params?: object): DocLinkDialogProps => {
    expect(run(DOC_LINK_COMMANDS.open, params)).toBe(true)
    const opened = dialogs.at(-1)
    if (opened === undefined)
      throw new Error('没有打开对话框')
    return opened.options.children.label.props
  }
  return {
    univerAPI,
    commands,
    components,
    dialogs,
    messages,
    mergeMenu,
    steps,
    sdk,
    carets,
    uninstall,
    run,
    dialog,
    select: (...next: TextSpan[]) => {
      selections = next
    },
    text: () => document.getBody().dataStream,
    /** 链接：[开头, 末尾之后, 地址] */
    links: () => (document.getBody().customRanges ?? []).map(range => [range.startIndex, range.endIndex + 1, String(range.properties?.url)]),
    runs: () => document.getBody().textRuns ?? [],
  }
}

const caretAt = (offset: number): object[] => [expect.objectContaining({ startOffset: offset, endOffset: offset, collapsed: true }) as object]

describe('写进文字文档的地址', () => {
  it('按平台的规则规范；不合法的与文内锚点都不收', () => {
    expect(docLinkAddress(' HTTPS://Example.com ')).toBe('https://example.com/')
    expect(docLinkAddress('mailto:a@example.com')).toBe('mailto:a@example.com')
    expect(docLinkAddress('/documents/1')).toBe('/documents/1')
    for (const refused of ['example.com', '#标题', 'javascript:void(0)', '', undefined])
      expect(docLinkAddress(refused), String(refused)).toBeNull()
  })
})

describe('打开对话框', () => {
  it('光标处插入：标题是“插入链接”，文字与地址空着，没有“去掉链接”；打开之前先把焦点放回文档；点到外面不关', () => {
    const f = open({ selections: [{ start: 0, end: 0 }] })
    expect(f.dialog()).toMatchObject({ initialText: '', initialAddress: '', remove: undefined })
    expect(f.dialogs[0]?.options).toMatchObject({ id: DOC_LINK_DIALOG, title: { title: DOC_LINK_TEXTS.insertTitle }, children: { label: { name: DOC_LINK_DIALOG } }, maskClosable: false })
    expect(f.components.get(DOC_LINK_DIALOG)).toBe(DocLinkDialog)
    expect(f.steps).toEqual([`focus ${UNIT}`, 'open'])
    expect(f.sdk, 'SDK 自己的表单不再打开').not.toHaveBeenCalled()
  })

  it('选中了文字：不给文字一栏；碰到旧链接时先填它的地址', () => {
    const f = open({ selections: [{ start: 0, end: 2 }] })
    expect(f.dialog()).toMatchObject({ initialText: undefined, initialAddress: '', remove: undefined })
    f.select({ start: 5, end: 9 })
    expect(f.dialog()).toMatchObject({ initialText: undefined, initialAddress: URL_A, remove: undefined })
  })

  it('光标在链接里：标题是“编辑链接”，填好它的文字与地址，可以去掉', () => {
    const f = open({ selections: [{ start: 5, end: 5 }] })
    const props = f.dialog()
    expect(props).toMatchObject({ initialText: '链接文字', initialAddress: URL_A })
    expect(props.remove).toBeTypeOf('function')
    expect(f.dialogs[0]?.options.title.title).toBe(DOC_LINK_TEXTS.editTitle)
  })

  it('从悬停弹窗点“编辑”：改弹窗里的那条，不看光标在哪儿', () => {
    const f = open({ data: documentOf([link('a', 3, 7), link('b', 10, 12, URL_B)]), selections: [{ start: 0, end: 0 }] })
    expect(f.dialog({ link: { unitId: UNIT, linkId: 'b', segmentId: '', startIndex: 10, endIndex: 11 } })).toMatchObject({ initialText: '第二', initialAddress: URL_B })
  })

  it('没有文字选区（选中几个单元格）、选中的只有空段落：不打开，说明先选中文字', () => {
    const f = open({ selections: [] })
    expect(f.run(DOC_LINK_COMMANDS.open)).toBe(false)
    f.select({ start: 9, end: 10 })
    expect(f.run(DOC_LINK_COMMANDS.open)).toBe(false)
    expect(f.dialogs).toEqual([])
    expect(f.messages).toEqual([DOC_LINK_TEXTS.nothingSelected, DOC_LINK_TEXTS.nothingSelected])
  })

  it('“链接”按钮换成一直可用的', () => {
    const f = open()
    expect(f.mergeMenu).toHaveBeenCalledTimes(1)
    expect(Object.keys(f.mergeMenu.mock.calls[0]?.[0] as object)).toEqual([DOC_LINK_COMMANDS.open])
  })
})

describe('在对话框里点“确定”', () => {
  it('地址空着、不合法：交回说明，文档不变，对话框还开着', () => {
    const f = open({ selections: [{ start: 0, end: 0 }] })
    const { submit } = f.dialog()
    expect(submit({ text: '字', address: '  ' })).toBe(DOC_LINK_TEXTS.addressMissing)
    expect(submit({ text: '字', address: 'example.com' })).toBe(DOC_LINK_TEXTS.addressInvalid)
    expect(f.text()).toBe(TEXT)
    expect(f.dialogs[0]?.dispose).not.toHaveBeenCalled()
    expect(f.messages, '说明在对话框里，不另外弹提示').toEqual([])
  })

  it('插入：文字带链接写在光标处，样式照光标处键入的，光标在它后面；撤销一步回到原样；对话框关上', async () => {
    const f = open({ selections: [{ start: 2, end: 2 }] })
    expect(f.dialog().submit({ text: '新的', address: ' HTTPS://Example.com ' })).toBeUndefined()
    expect(f.text()).toBe(`前面新的${TEXT.slice(2)}`)
    expect(f.links()).toEqual([[2, 4, 'https://example.com/'], [5, 9, URL_A]])
    expect(f.runs()).toEqual([{ st: 2, ed: 4, ts: { bl: BooleanNumber.TRUE } }])
    expect(f.carets.at(-1)).toEqual(caretAt(4))
    expect(f.dialogs[0]?.dispose).toHaveBeenCalledTimes(1)
    await f.univerAPI.undo()
    expect(f.text()).toBe(TEXT)
    expect(f.links()).toEqual([[3, 7, URL_A]])
  })

  it('文字空着：显示填的地址（照填的，不是规范写法）', () => {
    const f = open({ selections: [{ start: 0, end: 0 }] })
    expect(f.dialog().submit({ text: ' ', address: ' HTTPS://Example.com ' })).toBeUndefined()
    expect(f.text().startsWith('HTTPS://Example.com前面')).toBe(true)
    expect(f.links()[0]).toEqual([0, 19, 'https://example.com/'])
  })

  it('选中了文字：只给选中的加上，文字与样式不动，光标在选区末尾', () => {
    const runs = [{ st: 0, ed: 1, ts: { it: BooleanNumber.TRUE } }]
    const f = open({ data: documentOf([link('a', 3, 7)], TEXT, runs), selections: [{ start: 0, end: 5 }] })
    expect(f.dialog().submit({ text: undefined, address: URL_B })).toBeUndefined()
    expect(f.text()).toBe(TEXT)
    expect(f.links()).toEqual([[0, 5, URL_B], [5, 7, URL_A]])
    expect(f.runs()).toEqual(runs)
    expect(f.carets.at(-1)).toEqual(caretAt(5))
  })

  it('编辑时只改地址：文字与各自的样式不动（SDK 的会重写文字、只留第一种样式）', () => {
    const runs = [{ st: 4, ed: 5, ts: { bl: BooleanNumber.TRUE } }]
    // 中间加粗过：正文里是连着的三截
    const f = open({ data: documentOf([link('a', 3, 4), link('a', 4, 5), link('a', 5, 7)], TEXT, runs), selections: [{ start: 5, end: 5 }] })
    expect(f.dialog().submit({ text: '链接文字', address: URL_B })).toBeUndefined()
    expect(f.text()).toBe(TEXT)
    expect(f.links()).toEqual([[3, 7, URL_B]])
    expect(f.runs()).toEqual(runs)
  })

  it('编辑时改了文字：换成新文字，样式取原来第一个字的；光标在它后面；撤销一步回到原样', async () => {
    const runs = [{ st: 3, ed: 7, ts: { it: BooleanNumber.TRUE } }]
    const f = open({ data: documentOf([link('a', 3, 7)], TEXT, runs), selections: [{ start: 5, end: 5 }] })
    expect(f.dialog().submit({ text: '改', address: URL_A })).toBeUndefined()
    expect(f.text()).toBe('前面的改后面\r第二段\r\n')
    expect(f.links()).toEqual([[3, 4, URL_A]])
    expect(f.runs()).toEqual([{ st: 3, ed: 4, ts: { it: BooleanNumber.TRUE } }])
    expect(f.carets.at(-1)).toEqual(caretAt(4))
    await f.univerAPI.undo()
    expect(f.text()).toBe(TEXT)
    expect(f.links()).toEqual([[3, 7, URL_A]])
  })

  it('编辑时什么也没改：不改文档，直接关上', () => {
    const f = open({ selections: [{ start: 5, end: 5 }] })
    expect(f.dialog().submit({ text: '链接文字', address: URL_A })).toBeUndefined()
    expect(f.carets).toEqual([])
    expect(f.dialogs[0]?.dispose).toHaveBeenCalledTimes(1)
  })

  it('要改的那条已经不在了（例如这期间内容变了）：交回“没有写进文档”，对话框还开着', () => {
    const f = open({ selections: [{ start: 5, end: 5 }] })
    const props = f.dialog()
    expect(f.run(DOC_LINK_COMMANDS.remove, { unitId: UNIT, linkId: 'a' })).toBe(true)
    expect(props.submit({ text: '链接文字', address: URL_B })).toBe(DOC_LINK_TEXTS.failed)
    expect(f.dialogs[0]?.dispose).not.toHaveBeenCalled()
  })

  it('“去掉链接”去掉整条，文字留着；“取消”只关上', () => {
    const f = open({ data: documentOf([link('a', 3, 4), link('a', 4, 7)]), selections: [{ start: 5, end: 5 }] })
    f.dialog().cancel()
    expect(f.links()).toHaveLength(2)
    expect(f.dialogs[0]?.dispose).toHaveBeenCalledTimes(1)
    f.dialog().remove?.()
    expect(f.links()).toEqual([])
    expect(f.text()).toBe(TEXT)
    expect(f.dialogs[1]?.dispose).toHaveBeenCalledTimes(1)
  })
})

describe('直接执行的写入命令（弹窗里的“取消链接”、别的来源）', () => {
  it('添加、修改：地址先判一次，写进去的是规范写法；不合法时取消并说明，文档不变', () => {
    const f = open({ selections: [{ start: 0, end: 2 }] })
    expect(f.run(DOC_LINK_COMMANDS.add, { unitId: UNIT, payload: 'HTTP://Example.com' })).toBe(true)
    expect(f.links()).toEqual([[0, 2, 'http://example.com/'], [3, 7, URL_A]])
    expect(f.run(DOC_LINK_COMMANDS.update, { unitId: UNIT, linkId: 'a', payload: URL_B })).toBe(true)
    expect(f.links()[1]).toEqual([3, 7, URL_B])
    for (const [id, params] of [[DOC_LINK_COMMANDS.add, {}], [DOC_LINK_COMMANDS.update, { linkId: 'a' }]] as const)
      expect(f.run(id, { unitId: UNIT, ...params, payload: 'javascript:void(0)' })).toBe(false)
    expect(f.messages).toEqual([DOC_LINK_TEXTS.addressInvalid, DOC_LINK_TEXTS.addressInvalid])
    expect(f.links()[1]).toEqual([3, 7, URL_B])
    expect(f.sdk).not.toHaveBeenCalled()
  })

  it('取消：中间改过格式的链接是连着的几截，整条去掉；撤销一步回来；没有这条时什么也不做', async () => {
    const f = open({ data: documentOf([link('a', 3, 4), link('a', 4, 5), link('a', 5, 7)]) })
    expect(f.run(DOC_LINK_COMMANDS.remove, { unitId: UNIT, linkId: 'a' })).toBe(true)
    expect(f.links()).toEqual([])
    await f.univerAPI.undo()
    expect(f.links()).toEqual([[3, 7, URL_A]])
    expect(f.run(DOC_LINK_COMMANDS.remove, { unitId: UNIT, linkId: '没有' })).toBe(false)
  })
})

describe('点击链接', () => {
  it.each(['edit', 'read'] as const)('按平台的规则在新标签页打开，不带 opener 与来路（%s）', (access) => {
    const opened = vi.spyOn(window, 'open').mockReturnValue(null)
    const f = open({ access })
    expect(f.run(DOC_LINK_COMMANDS.follow, { unitId: UNIT, linkId: 'a' })).toBe(true)
    expect(opened.mock.calls).toEqual([[URL_A, '_blank', 'noopener,noreferrer']])
    expect(f.run(DOC_LINK_COMMANDS.follow, { unitId: UNIT, linkId: '没有' })).toBe(false)
    expect(opened).toHaveBeenCalledTimes(1)
  })

  it('地址不合规（绕过平台写进来的）：不打开并说明', () => {
    const opened = vi.spyOn(window, 'open').mockReturnValue(null)
    const f = open({ data: documentOf([link('a', 3, 7, 'javascript:void(0)')]) })
    expect(f.run(DOC_LINK_COMMANDS.follow, { unitId: UNIT, linkId: 'a' })).toBe(false)
    expect(opened).not.toHaveBeenCalled()
    expect(f.messages).toEqual([DOC_LINK_TEXTS.addressInvalid])
  })
})

describe('装与摘', () => {
  it('只读时只接管点击：打开表单与三条写入命令留给 SDK 与守卫，按钮不动', () => {
    const f = open({ access: 'read' })
    for (const id of [DOC_LINK_COMMANDS.open, DOC_LINK_COMMANDS.remove])
      f.run(id, { unitId: UNIT, linkId: 'a' })
    expect(f.sdk).toHaveBeenCalledTimes(2)
    expect(f.dialogs).toEqual([])
    expect(f.mergeMenu).not.toHaveBeenCalled()
  })

  it('摘掉时关上开着的对话框，命令与组件一并撤掉', () => {
    const f = open({ selections: [{ start: 0, end: 0 }] })
    f.dialog()
    f.uninstall()
    expect(f.dialogs[0]?.dispose).toHaveBeenCalledTimes(1)
    expect(f.components.size).toBe(0)
    for (const id of Object.values(DOC_LINK_COMMANDS))
      expect(f.commands.hasCommand(id), id).toBe(false)
  })
})
