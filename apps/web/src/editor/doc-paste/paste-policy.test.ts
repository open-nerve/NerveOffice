// 文字文档的粘贴与复制（paste-policy.ts，M6-P4 S6 spec §2）：jsdom 里真实的 Univer core 与 docs 插件。界面插件起不来，剪贴板服务是照
// docs-ui 1.0.1 的次序写的替身（转成正文 → 钩子 → 写进文档的命令），只看接线；真实的粘贴在 E2E（paste.spec.ts）
import type { IDocumentBody, IDocumentData } from '@univerjs/core'
import type { IDocClipboardHook } from '@univerjs/docs-ui'
import type { UploadedDocImage } from '../doc-images/image-flow.ts'
import type { DocImages } from '../doc-images/image-policy.ts'
import type { EditorAccess } from '../editor-access.ts'
import type { DocPastePayload } from '../internal-api/common-ui.ts'
import { DOC_TABLE_TOKENS } from '@nerve-office/contracts'
import { CommandType, ICommandService, IUniverInstanceService, JSONX, TextX, TextXActionType, Univer } from '@univerjs/core'
import { FUniver } from '@univerjs/core/facade'
import { DocSelectionManagerService, UniverDocsPlugin } from '@univerjs/docs'
import { DocHtmlExportService, IDocClipboardService } from '@univerjs/docs-ui'
import { UniverRenderEnginePlugin } from '@univerjs/engine-render'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { deferred } from '../async-tools.ts'
import { injectorOf, IUndoRedoService } from '../internal-api/common.ts'
import { DOC_PASTE_TEXTS } from '../profile/doc-locale.ts'
import { installDocPaste } from './paste-policy.ts'
import '@univerjs/docs/facade'

vi.hoisted(() => {
  // jsdom 没有 Path2D：界面包在模块求值时可能创建它。这里不渲染
  globalThis.Path2D ??= class {} as unknown as typeof Path2D
})

const UNIT = 'doc-1'
const ORIGIN = 'https://nerve.example'
const ASSET = '/api/assets/11111111-1111-4111-8111-111111111111'
const INNER_PASTE = 'doc.command.inner-paste'
const { tableStart, rowStart, cellStart, cellEnd, rowEnd, tableEnd } = DOC_TABLE_TOKENS
const table = (...cells: string[]): string => `${tableStart}${rowStart}${cells.map(text => `${cellStart}${text}\r\n${cellEnd}`).join('')}${rowEnd}${tableEnd}`
const HTML_TABLE = '<table><tr><td>a</td><td>b</td></tr></table>'
/** 一张不是占位图的内嵌图片 */
const DATA_IMAGE = `<img src="data:image/png;base64,${btoa('x'.repeat(200))}">`
/** SDK 复制时写在 HTML 注释里的完整片段：有它就不看 HTML 本身 */
const FRAGMENT_COMMENT = /<!--\s*univer-doc-fragment:([\w+/=]+)\s*-->/
const fragmentComment = (doc: Partial<IDocumentData>): string => `<!--univer-doc-fragment:${btoa(JSON.stringify(doc))}-->`

type Write = (id: string, params: object) => boolean

class FakeClipboard {
  readonly pasted: DocPastePayload[] = []
  readonly hooks: IDocClipboardHook[] = []
  readonly _htmlToUDM = { convert: (html: string): Partial<IDocumentData> => ({ body: { dataStream: `SDK 转换了 ${html.length} 个字` } }) }
  private readonly write: Write

  constructor(write: Write) {
    this.write = write
  }

  async legacyPaste(payload: DocPastePayload): Promise<boolean> {
    this.pasted.push(payload)
    const { html = '', text = '', internalJson = '' } = payload
    const internal = internalJson === '' ? atob(FRAGMENT_COMMENT.exec(html)?.[1] ?? '') : internalJson
    const documentData: Partial<IDocumentData> = internal !== ''
      ? JSON.parse(internal) as Partial<IDocumentData>
      : html === '' ? { body: { dataStream: text } } : this._htmlToUDM.convert(html)
    await Promise.resolve()
    return this._paste(documentData)
  }

  /** 写进文档；粘贴选项换一种方式时，SDK 撤销之后也从这里重新粘贴（changePasteMode），不经过入口 */
  _paste(documentData: Partial<IDocumentData>): boolean {
    let body: IDocumentBody = documentData.body ?? { dataStream: '' }
    for (const hook of this.hooks)
      body = hook.onBeforePaste?.(body, { documentData, targetUnitId: UNIT }) ?? body
    return this.write(INNER_PASTE, { unitId: UNIT, doc: { ...documentData, body } })
  }

  addClipboardHook(hook: IDocClipboardHook) {
    this.hooks.push(hook)
    return { dispose: () => void this.hooks.splice(this.hooks.indexOf(hook), 1) }
  }
}

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse())
    cleanup()
  vi.unstubAllGlobals()
})

function open({ access = 'edit', dataStream = '甲乙\r\n', images = true }: { readonly access?: EditorAccess, readonly dataStream?: string, readonly images?: boolean } = {}) {
  const univer = new Univer()
  cleanups.push(() => univer.dispose())
  univer.registerPlugin(UniverRenderEnginePlugin)
  univer.registerPlugin(UniverDocsPlugin)
  const univerAPI = FUniver.newAPI(univer)
  univerAPI.createDocument({
    id: UNIT,
    documentStyle: {},
    body: {
      dataStream,
      paragraphs: [...dataStream].flatMap((char, index) => char === '\r' ? [{ startIndex: index, paragraphId: `p${index}` }] : []),
      sectionBreaks: [...dataStream].flatMap((char, index) => char === '\n' ? [{ startIndex: index, sectionId: `s${index}` }] : []),
    },
  })
  const injector = injectorOf(univer)
  injector.get(IUniverInstanceService).focusUnit(UNIT)
  const written: Partial<IDocumentData>[] = []
  const commands = injector.get(ICommandService)
  const answer = vi.fn(() => true)
  commands.registerCommand({ id: INNER_PASTE, type: CommandType.COMMAND, handler: (_accessor, params) => {
    written.push((params as { readonly doc: Partial<IDocumentData> }).doc)
    return answer()
  } })
  // 正文的历史（平台的 createEditorUniver 里由界面插件取用）：撤销、重做随它登记
  injector.get(IUndoRedoService)
  const clipboard = new FakeClipboard((id, params) => commands.syncExecuteCommand(id, params))
  /** 正文真的写进去一段，记进历史 */
  const insert = (text: string): boolean => {
    const textX = new TextX()
    textX.push({ t: TextXActionType.INSERT, body: { dataStream: text }, len: text.length })
    return commands.syncExecuteCommand('doc.mutation.rich-text-editing', { unitId: UNIT, segmentId: '', actions: JSONX.getInstance().editOp(textX.serialize()), textRanges: null, trigger: INNER_PASTE })
  }
  const stream = (): string | undefined => univerAPI.getActiveDocument()?.getBody().dataStream
  injector.add([IDocClipboardService, { useValue: clipboard as never }])
  const registerTransformer = vi.fn(() => ({ dispose: () => {} }))
  injector.add([DocHtmlExportService, { useValue: { registerTransformer } as never }])
  const range = (start: number, end: number): object => ({ startOffset: start, endOffset: end, collapsed: start === end, segmentId: '', isActive: true })
  const selected = (textRanges: object[], rectRanges: object[]): void => injector.get(DocSelectionManagerService).__replaceTextRangesWithNoRefresh({ textRanges, rectRanges, segmentId: '', segmentPage: -1, isEditing: false, style: undefined } as never, { unitId: UNIT, subUnitId: UNIT })
  const select = (start: number, end = start): void => selected([range(start, end)], [])
  /** 选中表格里的几格，或者整张表格 */
  const selectCells = (start: number, end: number, spanEntireTable: boolean): void => selected([], [{ ...range(start, end), spanEntireTable }])
  select(1)
  let current = dataStream
  const insertFiles = vi.fn()
  /** 传好之后交给 commit；undefined 是取消了，不再交 */
  const upload = vi.fn(async (files: readonly File[]): Promise<readonly (UploadedDocImage | undefined)[] | undefined> => files.map(() => ({ source: ASSET, width: 30, height: 20 })))
  const committed = vi.fn<(done: boolean) => void>()
  const uploadThen = vi.fn<DocImages['uploadThen']>(async (files, commit) => {
    const uploaded = await upload(files)
    const done = uploaded !== undefined && await commit(uploaded)
    committed(done)
    return done
  })
  const notify = vi.fn()
  const uninstall = installDocPaste(univer, univerAPI, { unitId: UNIT, access, origin: ORIGIN, body: () => ({ dataStream: current }), images: images ? { insertFiles, uploadThen } : undefined, notify })
  cleanups.push(uninstall)
  const paste = async (payload: Partial<DocPastePayload>): Promise<boolean> => clipboard.legacyPaste({ files: [], unitId: UNIT, ...payload })
  return { clipboard, paste, written, answer, insert, stream, select, selectCells, notify, insertFiles, upload, committed, uninstall, registerTransformer, edit: (text: string) => {
    current = text
  } }
}

describe('粘贴 HTML', () => {
  it('用平台的转换；外站的图片不收、说明少了几张', async () => {
    const { paste, written, notify } = open()
    await expect(paste({ html: '<p>前<b>粗</b><img src="https://third.example/a.png" width="90" height="90"></p>', text: '前粗' })).resolves.toBe(true)
    expect(written).toMatchObject([{ body: { dataStream: '前粗', textRuns: [{ st: 1, ed: 2, ts: { bl: 1 } }] }, drawings: {} }])
    expect(notify.mock.calls).toEqual([[DOC_PASTE_TEXTS.images(1)]])
  })

  it('都带进来了就不说', async () => {
    const { paste, written, notify } = open()
    await paste({ html: `<p>甲</p>${HTML_TABLE}<p><img src="${ORIGIN}${ASSET}" width="900" height="90"></p>` })
    expect(written[0]?.body?.dataStream).toBe(`甲\r${table('a', 'b')}\b\r`)
    // 比正文宽的图片等比缩到正文的宽
    expect(Object.values(written[0]?.drawings ?? {})).toMatchObject([{ source: ASSET, docTransform: { size: { width: 660, height: 66 } } }])
    expect(notify).not.toHaveBeenCalled()
  })

  it.each([['光标在单元格里', 3, 3], ['选区的一端在单元格里', 0, 3]])('%s：表格换成文字，说明', async (_name, start, end) => {
    const { paste, written, notify, select } = open({ dataStream: `${table('格', '')}\r\n` })
    select(start, end)
    await paste({ html: HTML_TABLE })
    expect(written[0]?.body?.dataStream).toBe('a\tb')
    expect(notify.mock.calls).toEqual([[DOC_PASTE_TEXTS.cellTables]])
  })

  it('选中几个单元格：同样换成文字（SDK 见到表格会一声不响地不粘贴）；选中整张表格是换掉它，表格照旧', async () => {
    const { paste, written, notify, selectCells } = open({ dataStream: `${table('格', '')}\r\n` })
    selectCells(3, 8, false)
    await paste({ html: HTML_TABLE })
    selectCells(3, 8, true)
    await paste({ html: HTML_TABLE })
    expect(written.map(({ body }) => body?.dataStream)).toEqual(['a\tb', table('a', 'b')])
    expect(notify.mock.calls).toEqual([[DOC_PASTE_TEXTS.cellTables]])
  })

  it('只有元信息的 HTML 不交给 SDK：它有 HTML 就不看纯文本', async () => {
    const { paste, clipboard, written } = open()
    await paste({ html: '<meta charset="utf-8"><style>p{}</style>', text: '文字' })
    expect(clipboard.pasted).toMatchObject([{ html: '', text: '文字' }])
    expect(written[0]?.body?.dataStream).toBe('文字')
  })

  it('有能当正文的内容时不要随带的图片文件（多半是整体的预览图）', async () => {
    const { paste, clipboard, insertFiles } = open()
    await paste({ html: '<p>甲</p>', files: [new File(['x'], 'preview.png', { type: 'image/png' })] })
    expect(clipboard.pasted).toMatchObject([{ files: [] }])
    expect(insertFiles).not.toHaveBeenCalled()
  })
})

describe('内部片段与纯文本', () => {
  it('同样清洗：外站的图片、不合法的地址去掉', async () => {
    const { paste, written, notify } = open()
    const fragment: Partial<IDocumentData> = {
      body: { dataStream: '甲\b乙\r', customBlocks: [{ startIndex: 1, blockId: 'd' }], customRanges: [{ startIndex: 2, endIndex: 2, rangeId: 'r', rangeType: 0, properties: { url: 'javascript:x()' } }] },
      drawings: { d: { drawingType: 0, source: 'https://third.example/a.png', docTransform: { size: { width: 9, height: 9 } } } } as never,
    }
    await paste({ internalJson: JSON.stringify(fragment) })
    expect(written).toMatchObject([{ body: { dataStream: '甲乙\r', customRanges: [] }, drawings: {} }])
    expect(notify.mock.calls).toEqual([[DOC_PASTE_TEXTS.images(1)]])
  })
})

describe('只有图片文件', () => {
  const files = [new File(['x'], 'a.png', { type: 'image/png' })]

  it('交给图片流程，不到 SDK；“仅保留文本”没有可粘贴的，说明', async () => {
    const { paste, clipboard, insertFiles, notify } = open()
    await expect(paste({ files })).resolves.toBe(true)
    expect(insertFiles.mock.calls).toEqual([['paste', files]])
    await expect(paste({ files, mode: 'text' })).resolves.toBe(false)
    expect(notify.mock.calls).toEqual([[DOC_PASTE_TEXTS.nothing]])
    expect(clipboard.pasted).toEqual([])
  })

  it('图片插件没有注册时说明没有可粘贴的', async () => {
    const { paste, notify } = open({ images: false })
    await expect(paste({ files })).resolves.toBe(false)
    expect(notify.mock.calls).toEqual([[DOC_PASTE_TEXTS.nothing]])
  })
})

describe('夹带 data: 图片的 HTML', () => {
  it('留着的表格里的、贴进单元格的不上传，当即粘贴，说明表格里不能放图片；表格外面的照传', async () => {
    const { paste, written, upload, committed, notify, select } = open({ dataStream: `甲\r${table('格', '')}\r\n` })
    const html = `<table><tr><td>a${DATA_IMAGE}</td><td>b</td></tr></table>`
    await expect(paste({ html })).resolves.toBe(true)
    select(5)
    await expect(paste({ html: `<p>甲${DATA_IMAGE}</p>` })).resolves.toBe(true)
    expect(upload).not.toHaveBeenCalled()
    expect(written.map(({ body }) => body?.dataStream)).toEqual([table('a', 'b'), '甲'])
    expect(notify.mock.calls).toEqual([[DOC_PASTE_TEXTS.cellImages], [DOC_PASTE_TEXTS.cellImages]])
    select(1)
    await paste({ html: `<p>外${DATA_IMAGE}</p>${html}` })
    await vi.waitFor(() => expect(committed.mock.calls).toEqual([[true]]))
    expect(upload.mock.calls.map(([files]) => files.length)).toEqual([1])
    expect(written[2]?.body?.dataStream).toBe(`外\b\r${table('a', 'b')}`)
    expect(notify.mock.calls).toHaveLength(3)
  })

  it('先逐张上传，再连同正文一起粘贴；传不上的说明', async () => {
    const { paste, written, upload, committed, notify } = open()
    upload.mockResolvedValueOnce([{ source: ASSET, width: 30, height: 20 }, undefined])
    await expect(paste({ html: `<p>甲${DATA_IMAGE}</p><p>${DATA_IMAGE}</p>` })).resolves.toBe(true)
    await vi.waitFor(() => expect(committed.mock.calls).toEqual([[true]]))
    expect(upload.mock.calls[0]?.[0].map(file => file.name)).toEqual(['image-1.png', 'image-2.png'])
    // 只有一段、没有格式：没有段落结尾，并进光标所在的那一段
    expect(written[0]?.body?.dataStream).toBe('甲\b')
    expect(Object.values(written[0]?.drawings ?? {})).toMatchObject([{ source: ASSET, docTransform: { size: { width: 30, height: 20 } } }])
    expect(notify.mock.calls).toEqual([[DOC_PASTE_TEXTS.images(1)]])
  })

  it('别的产品复制出来的，注释里另有一份片段：图片传好之后不要那一份（里面还是原来的地址）；一张也没传上时照用', async () => {
    const { paste, written, upload, committed, notify } = open()
    const html = `<body><!--StartFragment-->${fragmentComment({ body: { dataStream: 'ab\b\r', customBlocks: [{ startIndex: 2, blockId: 'd' }] } })}<p>甲${DATA_IMAGE}</p></body>`
    await paste({ html })
    await vi.waitFor(() => expect(committed.mock.calls).toEqual([[true]]))
    expect(written[0]?.body?.dataStream).toBe('甲\b')
    expect(notify).not.toHaveBeenCalled()
    upload.mockResolvedValueOnce([undefined])
    await paste({ html })
    await vi.waitFor(() => expect(committed.mock.calls).toHaveLength(2))
    expect(written[1]?.body?.dataStream).toBe('ab\r')
    expect(notify.mock.calls).toEqual([[DOC_PASTE_TEXTS.images(1)]])
  })

  it('取消上传：什么也不粘贴，由图片的提示说明', async () => {
    const { paste, written, upload, committed, notify } = open()
    upload.mockResolvedValueOnce(undefined)
    await paste({ html: `<p>甲${DATA_IMAGE}</p>` })
    await vi.waitFor(() => expect(committed.mock.calls).toEqual([[false]]))
    expect(written).toEqual([])
    expect(notify).not.toHaveBeenCalled()
  })

  it.each([['正文变了', 'edit'], ['光标动了', 'select']] as const)('上传期间%s：不粘贴，说明', async (_name, change) => {
    const { paste, written, upload, committed, notify, edit, select } = open()
    const uploading = deferred<readonly UploadedDocImage[]>()
    upload.mockReturnValueOnce(uploading.promise)
    await paste({ html: `<p>甲${DATA_IMAGE}</p>` })
    const changes = { edit: () => edit('甲乙丙\r\n'), select: () => select(0) }
    changes[change]()
    uploading.resolve([{ source: ASSET, width: 30, height: 20 }])
    await vi.waitFor(() => expect(committed.mock.calls).toEqual([[false]]))
    expect(notify.mock.calls).toEqual([[DOC_PASTE_TEXTS.moved]])
    expect(written).toEqual([])
  })

  it('只夹带占位图、坏掉的图片：不用上传，当即粘贴', async () => {
    const { paste, written, upload, notify } = open()
    await expect(paste({ html: `<p>甲<img src="data:image/gif;base64,${btoa('x'.repeat(40))}"><img src="data:image/png,坏的" width="9" height="9"></p>` })).resolves.toBe(true)
    expect(upload).not.toHaveBeenCalled()
    expect(written[0]?.body?.dataStream).toBe('甲')
    expect(notify.mock.calls).toEqual([[DOC_PASTE_TEXTS.images(1)]])
  })

  it('“仅保留文本”与内部片段不用上传', async () => {
    const { paste, upload } = open()
    await paste({ html: `<p>甲${DATA_IMAGE}</p>`, text: '甲', mode: 'text' })
    await paste({ html: `<p>甲${DATA_IMAGE}</p>`, internalJson: JSON.stringify({ body: { dataStream: '甲\r' } }) })
    expect(upload).not.toHaveBeenCalled()
  })
})

describe('粘贴选项换一种方式', () => {
  it('这时才少了的说一次：先“仅保留文本”、再换成保留格式，图片到这时才去掉；说过的不再说', async () => {
    const { paste, clipboard, written, notify } = open()
    const html = '<p>甲<img src="https://third.example/a.png" width="90" height="90"></p>'
    await paste({ text: '甲' })
    expect(notify).not.toHaveBeenCalled()
    clipboard._paste(clipboard._htmlToUDM.convert(html))
    expect(notify.mock.calls).toEqual([[DOC_PASTE_TEXTS.images(1)]])
    clipboard._paste({ body: { dataStream: '甲\b', customBlocks: [{ startIndex: 1, blockId: 'd' }] } })
    expect(written).toHaveLength(3)
    expect(notify).toHaveBeenCalledOnce()
    // 新的一次粘贴重新说
    await paste({ html })
    expect(notify.mock.calls).toEqual([[DOC_PASTE_TEXTS.images(1)], [DOC_PASTE_TEXTS.images(1)]])
  })
})

describe('粘贴不成', () => {
  it('什么也不剩：命令执行前取消（SDK 会把选中的文字删掉），说明少了什么', async () => {
    const { paste, written, notify } = open()
    await expect(paste({ html: '<img src="https://third.example/a.png" width="90" height="90">', text: '' })).resolves.toBe(false)
    expect(written).toEqual([])
    expect(notify.mock.calls).toEqual([[`${DOC_PASTE_TEXTS.nothing}${DOC_PASTE_TEXTS.images(1)}`]])
  })

  it('几段都只有外站的图片：剩下的只是空段落，同样取消，选中的文字还在', async () => {
    const { paste, written, notify } = open()
    const image = '<p><img src="https://third.example/a.png" width="90" height="90"></p>'
    await expect(paste({ html: [image, image, image].join('<p><br></p>') })).resolves.toBe(false)
    expect(written).toEqual([])
    expect(notify.mock.calls).toEqual([[`${DOC_PASTE_TEXTS.nothing}${DOC_PASTE_TEXTS.images(3)}`]])
  })

  it('写到一半出错（SDK 排不出来）：正文退回粘贴之前，只说没有变，不说少了什么；换粘贴方式时不经过入口，同样', async () => {
    const { paste, clipboard, answer, insert, stream, notify } = open()
    answer.mockImplementation(() => {
      insert('粘贴')
      return false
    })
    await expect(paste({ html: '<p>粘贴<img src="https://third.example/a.png" width="90" height="90"></p>' })).resolves.toBe(false)
    expect(stream()).toBe('甲乙\r\n')
    expect(notify.mock.calls).toEqual([[DOC_PASTE_TEXTS.undone]])
    answer.mockReturnValueOnce(true)
    await paste({ text: '粘贴' })
    clipboard._paste({ body: { dataStream: '粘贴' } })
    expect(stream()).toBe('甲乙\r\n')
    expect(notify.mock.calls).toEqual([[DOC_PASTE_TEXTS.undone], [DOC_PASTE_TEXTS.undone]])
  })

  it('SDK 没有写成（等待期间按了键等）：说明；抛出来的错误上报', async () => {
    const { paste, answer, notify } = open()
    answer.mockReturnValueOnce(false)
    await expect(paste({ text: '甲' })).resolves.toBe(false)
    const reported = vi.fn()
    vi.stubGlobal('reportError', reported)
    const broken = new Error('SDK 出错')
    answer.mockImplementationOnce(() => {
      throw broken
    })
    await expect(paste({ text: '甲' })).resolves.toBe(false)
    expect(reported.mock.calls).toEqual([[broken]])
    expect(notify.mock.calls).toEqual([[DOC_PASTE_TEXTS.failed], [DOC_PASTE_TEXTS.failed]])
  })
})

describe('装与摘', () => {
  it('阅读时只管复制：粘贴的入口、转换都不动', async () => {
    const { clipboard, registerTransformer } = open({ access: 'read' })
    expect(registerTransformer).toHaveBeenCalledOnce()
    expect(clipboard.hooks).toMatchObject([{ onCopyDocData: expect.any(Function) as unknown }])
    expect(clipboard._htmlToUDM.convert('')).toEqual({ body: { dataStream: 'SDK 转换了 0 个字' } })
  })

  it('摘掉之后照 SDK 原来的走', async () => {
    const { clipboard, paste, uninstall, written } = open()
    uninstall()
    await paste({ html: '<p>甲</p>' })
    expect(clipboard.hooks).toEqual([])
    expect(written[0]?.body?.dataStream).toBe('SDK 转换了 8 个字')
  })
})
