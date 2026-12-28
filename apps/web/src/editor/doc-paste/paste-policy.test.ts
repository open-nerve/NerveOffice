// 文字文档的粘贴与复制（paste-policy.ts，M6-P4 S6 spec §2）：jsdom 里真实的 Univer core、docs 插件与排版；剪贴板服务与写进文档的命令是 SDK 真的
// （testing/doc-clipboard.test-support.ts），只有画布与系统剪贴板是替身。真实的界面在 E2E（paste.spec.ts）
import type { IDocumentData } from '@univerjs/core'
import type { UploadedDocImage } from '../doc-images/image-flow.ts'
import type { DocImages } from '../doc-images/image-policy.ts'
import type { EditorAccess } from '../editor-access.ts'
import { DOC_TABLE_TOKENS } from '@nerve-office/contracts'
import { ICommandService, JSONX, TextX, TextXActionType } from '@univerjs/core'
import { FUniver } from '@univerjs/core/facade'
import { DocStateChangeManagerService } from '@univerjs/docs'
import { DocHtmlExportService } from '@univerjs/docs-ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { deferred } from '../async-tools.ts'
import { injectorOf } from '../internal-api/common.ts'
import { DOC_PASTE_TEXTS } from '../profile/doc-locale.ts'
import { installDocTableParagraphGuard } from '../profile/doc-table-paragraph-guard.ts'
import { docFragment, docFragmentComment, openDocClipboard } from '../testing/doc-clipboard.test-support.ts'
import { canvasStandIn, docOf, openLaidOutDoc, UNIT } from '../testing/doc-layout.test-support.ts'
import { installDocPaste } from './paste-policy.ts'

vi.hoisted(() => {
  // jsdom 没有 Path2D：界面包在模块求值时可能创建它。这里不渲染
  globalThis.Path2D ??= class {} as unknown as typeof Path2D
})

const ORIGIN = 'https://nerve.example'
const ASSET = '/api/assets/11111111-1111-4111-8111-111111111111'
const INNER_PASTE = 'doc.command.inner-paste'
const MUTATION = 'doc.mutation.rich-text-editing'
const { tableStart, rowStart, cellStart, cellEnd, rowEnd, tableEnd } = DOC_TABLE_TOKENS
const tableOf = (...rows: string[][]): string => `${tableStart}${rows.map(cells => `${rowStart}${cells.map(text => `${cellStart}${text}\r\n${cellEnd}`).join('')}${rowEnd}`).join('')}${tableEnd}`
const table = (...cells: string[]): string => tableOf(cells)
const HTML_TABLE = '<table><tr><td>a</td><td>b</td></tr></table>'
/** 一张不是占位图的内嵌图片 */
const DATA_IMAGE = `<img src="data:image/png;base64,${btoa('x'.repeat(200))}">`
/** 外站的图片 */
const THIRD_IMAGE = '<img src="https://third.example/a.png" width="90" height="90">'

const cleanups: (() => void)[] = []
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => canvasStandIn())
})
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse())
    cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function open({ access = 'edit', dataStream = '甲乙\r\n', images = true }: { readonly access?: EditorAccess, readonly dataStream?: string, readonly images?: boolean } = {}) {
  const doc = openLaidOutDoc(docOf(dataStream))
  cleanups.push(doc.dispose)
  const { univer, select, selectCells } = doc
  const injector = injectorOf(univer)
  const { service, paste } = openDocClipboard(univer)
  /** 交给写进文档的命令的内容，一次一份 */
  const written: Partial<IDocumentData>[] = []
  /** 接下来的一次粘贴，写进去之后排版抛错 */
  let broken = false
  injector.get(ICommandService).onCommandExecuted(({ id, params }) => {
    if (id === INNER_PASTE)
      written.push((params as { readonly doc: Partial<IDocumentData> }).doc)
    if (id !== MUTATION || !broken || (params as { readonly trigger?: string }).trigger !== INNER_PASTE)
      return
    broken = false
    throw new Error('排不出来')
  })
  const stream = (): string | undefined => doc.snapshot().body?.dataStream
  /** 在开头打字；接着打的合成一步撤销 */
  const type = (text: string): void => {
    const textX = new TextX()
    textX.push({ t: TextXActionType.INSERT, body: { dataStream: text }, len: text.length })
    doc.mutate(JSONX.getInstance().editOp(textX.serialize()), null, true)
  }
  select(1)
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
  const reported = vi.fn()
  vi.stubGlobal('reportError', reported)
  const univerAPI = FUniver.newAPI(univer)
  // 与编辑器相同：先装段落的守卫
  if (access === 'edit')
    installDocTableParagraphGuard(univerAPI, { unitId: UNIT, body: () => doc.snapshot().body })
  const registerTransformer = vi.spyOn(injector.get(DocHtmlExportService), 'registerTransformer')
  const uninstall = installDocPaste(univer, univerAPI, { unitId: UNIT, access, origin: ORIGIN, body: () => doc.snapshot().body, images: images ? { insertFiles, uploadThen } : undefined, notify })
  cleanups.push(uninstall)
  return { doc, service, paste, written, stream, type, select, selectCells, notify, reported, insertFiles, upload, committed, uninstall, registerTransformer, breakLayout: () => {
    broken = true
  } }
}

describe('粘贴 HTML', () => {
  it('用平台的转换；外站的图片不收、说明少了几张', async () => {
    const { paste, written, stream, notify } = open()
    await expect(paste({ html: `<p>前<b>粗</b>${THIRD_IMAGE}</p>`, text: '前粗' })).resolves.toBe(true)
    expect(written).toMatchObject([{ body: { dataStream: '前粗', textRuns: [{ st: 1, ed: 2, ts: { bl: 1 } }] }, drawings: {} }])
    expect(stream()).toBe('甲前粗乙\r\n')
    expect(notify.mock.calls).toEqual([[DOC_PASTE_TEXTS.images(1)]])
  })

  it('都带进来了就不说', async () => {
    const { paste, written, notify } = open()
    await paste({ html: `<p>甲</p>${HTML_TABLE}<p><img src="${ORIGIN}${ASSET}" width="900" height="90"></p>` })
    expect(written[0]?.body?.dataStream).toBe(`甲\r${table('a', 'b')}\b\r`)
    // 比正文宽的图片等比缩到正文的宽
    expect(Object.values(written[0]?.drawings ?? {})).toMatchObject([{ source: ASSET, docTransform: { size: { width: expect.closeTo(660.37, 1) as number, height: expect.closeTo(66.04, 1) as number } } }])
    expect(notify).not.toHaveBeenCalled()
  })

  it.each<[string, (h: ReturnType<typeof open>) => void, string]>([
    ['光标在单元格里', ({ select }) => select(6), `甲乙\r${tableOf(['a\tb一', '二'], ['三', '四'])}后面的字\r\n`],
    ['从表格上面选进单元格', ({ selectCells }) => selectCells('一', '二', { spanEntireRow: true }, '乙'), `甲a\tb\r${tableOf(['三', '四'])}后面的字\r\n`],
  ])('%s：表格换成文字，说明', async (_name, choose, expected) => {
    const h = open({ dataStream: `甲乙\r${tableOf(['一', '二'], ['三', '四'])}后面的字\r\n` })
    choose(h)
    await expect(h.paste({ html: HTML_TABLE })).resolves.toBe(true)
    expect(h.stream()).toBe(expected)
    expect(h.notify.mock.calls).toEqual([[DOC_PASTE_TEXTS.cellTables]])
  })

  it.each([
    // SDK 见到表格会一声不响地不粘贴；没有文字选区时它给粘贴的内容补一个段落结尾
    ['选中几个单元格：同样换成文字', false, 'a\tb\r', [[DOC_PASTE_TEXTS.cellTables]]],
    ['选中整张表格是换掉它，表格照旧', true, table('a', 'b'), []],
  ])('%s', async (_name, whole, expected, said) => {
    const { paste, written, notify, selectCells } = open({ dataStream: `${tableOf(['一', '二'], ['三', '四'])}后面的字\r\n` })
    selectCells('一', whole ? '四' : '二', whole ? { spanEntireTable: true } : { spanEntireRow: true })
    await expect(paste({ html: HTML_TABLE })).resolves.toBe(true)
    expect(written.map(({ body }) => body?.dataStream)).toEqual([expected])
    expect(notify.mock.calls).toEqual(said)
  })

  it('只有元信息的 HTML 不交给 SDK：它有 HTML 就不看纯文本', async () => {
    const { paste, stream } = open()
    await paste({ html: '<meta charset="utf-8"><style>p{}</style>', text: '文字' })
    expect(stream()).toBe('甲文字乙\r\n')
  })

  it('有能当正文的内容时不要随带的图片文件（多半是整体的预览图）', async () => {
    const { paste, stream, insertFiles, notify } = open()
    await paste({ html: '<p>丙</p>', files: [new File(['x'], 'preview.png', { type: 'image/png' })] })
    expect(stream()).toBe('甲丙乙\r\n')
    expect(insertFiles).not.toHaveBeenCalled()
    expect(notify).not.toHaveBeenCalled()
  })
})

describe('内部片段', () => {
  it('同样清洗：外站的图片、不合法的地址去掉', async () => {
    const { paste, written, notify } = open()
    await paste({ internalJson: docFragment({
      body: { dataStream: '甲\b乙\r', customBlocks: [{ startIndex: 1, blockId: 'd' }], customRanges: [{ startIndex: 2, endIndex: 2, rangeId: 'r', rangeType: 0, properties: { url: 'javascript:x()' } }] },
      drawings: { d: { drawingType: 0, source: 'https://third.example/a.png', docTransform: { size: { width: 9, height: 9 } } } },
    }) })
    expect(written).toMatchObject([{ body: { dataStream: '甲乙\r', customRanges: [] }, drawings: {} }])
    expect(notify.mock.calls).toEqual([[DOC_PASTE_TEXTS.images(1)]])
  })
})

describe('只有图片文件', () => {
  const files = [new File(['x'], 'a.png', { type: 'image/png' })]

  it('交给图片流程，不到 SDK；“仅保留文本”没有可粘贴的，说明', async () => {
    const { paste, written, insertFiles, notify } = open()
    await expect(paste({ files })).resolves.toBe(true)
    expect(insertFiles.mock.calls).toEqual([['paste', files]])
    await expect(paste({ files, mode: 'text' })).resolves.toBe(false)
    expect(notify.mock.calls).toEqual([[DOC_PASTE_TEXTS.nothing]])
    expect(written).toEqual([])
  })

  it('按快捷键“仅保留文本”（事件里没有写明方式，由 SDK 记着）：同样不收图片；只管这一次', async () => {
    const { service, paste, stream, insertFiles, notify } = open()
    service.setNextPasteMode('text')
    await expect(paste({ files })).resolves.toBe(false)
    expect(notify.mock.calls).toEqual([[DOC_PASTE_TEXTS.nothing]])
    service.setNextPasteMode('text')
    await expect(paste({ files, text: '文字' })).resolves.toBe(true)
    expect(stream()).toBe('甲文字乙\r\n')
    expect(insertFiles).not.toHaveBeenCalled()
    await expect(paste({ files })).resolves.toBe(true)
    expect(insertFiles.mock.calls).toEqual([['paste', files]])
  })

  it('图片插件没有注册时说明没有可粘贴的', async () => {
    const { paste, notify } = open({ images: false })
    await expect(paste({ files })).resolves.toBe(false)
    expect(notify.mock.calls).toEqual([[DOC_PASTE_TEXTS.nothing]])
  })
})

/** SDK 自己拆不开的写法：网页懒加载的占位图、坏掉的数据 */
const UNREADABLE = [
  '<img src="data:image/svg+xml;utf8,<svg xmlns=\'http://www.w3.org/2000/svg\'></svg>" width="600" height="400">',
  '<img src="data:image/svg+xml;charset=utf-8,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27%3E%3C/svg%3E" width="60" height="40">',
  '<img src="data:image/svg+xml,<svg width=\'100%\'></svg>" width="60" height="40">',
  '<img src="data:image/png;base64,@@@" width="60" height="40">',
]

describe('夹带 data: 图片的 HTML', () => {
  it('留着的表格里的、贴进单元格的不上传，当即粘贴，说明表格里不能放图片；表格外面的照传', async () => {
    const { paste, written, upload, committed, notify, select, stream } = open({ dataStream: `甲\r${table('格', '')}\r\n` })
    const html = `<table><tr><td>a${DATA_IMAGE}</td><td>b</td></tr></table>`
    select(5)
    await expect(paste({ html: `<p>丙${DATA_IMAGE}</p>` })).resolves.toBe(true)
    select(stream()?.length ?? 0)
    select(1)
    await expect(paste({ html })).resolves.toBe(true)
    expect(upload).not.toHaveBeenCalled()
    expect(written.map(({ body }) => body?.dataStream)).toEqual(['丙', table('a', 'b')])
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
    const html = `<body><!--StartFragment-->${docFragmentComment({ body: { dataStream: 'ab\b\r', customBlocks: [{ startIndex: 2, blockId: 'd' }] } })}<p>甲${DATA_IMAGE}</p></body>`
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

  it.each([['正文变了', 'type'], ['光标动了', 'select']] as const)('上传期间%s：不粘贴，说明', async (_name, change) => {
    const { paste, written, upload, committed, notify, type, select } = open()
    const uploading = deferred<readonly UploadedDocImage[]>()
    upload.mockReturnValueOnce(uploading.promise)
    await paste({ html: `<p>甲${DATA_IMAGE}</p>` })
    const changes = { type: () => type('丙'), select: () => select(0) }
    changes[change]()
    uploading.resolve([{ source: ASSET, width: 30, height: 20 }])
    await vi.waitFor(() => expect(committed.mock.calls).toEqual([[false]]))
    expect(notify.mock.calls).toEqual([[DOC_PASTE_TEXTS.moved]])
    expect(written).toEqual([])
  })

  it('上传期间只改了选中的字的格式：选区与文字都没变，同样不粘贴——贴上去会盖掉刚改的', async () => {
    const { doc, paste, written, upload, committed, notify, select } = open()
    // 没有这个列表时 core 不收只改样式的；真的文档都有
    Object.assign(doc.snapshot().body ?? {}, { textRuns: [] })
    select(0, 1)
    const uploading = deferred<readonly UploadedDocImage[]>()
    upload.mockReturnValueOnce(uploading.promise)
    await paste({ html: `<p>丙${DATA_IMAGE}</p>` })
    const bold = new TextX()
    bold.push({ t: TextXActionType.RETAIN, len: 1, body: { dataStream: '', textRuns: [{ st: 0, ed: 1, ts: { bl: 1 } }] } })
    doc.mutate(JSONX.getInstance().editOp(bold.serialize()), null)
    expect(doc.snapshot().body?.textRuns, '前提：加粗了').toMatchObject([{ st: 0, ed: 1, ts: { bl: 1 } }])
    expect(doc.selections(), '前提：选区没有动').toEqual([[0, 1]])
    uploading.resolve([{ source: ASSET, width: 30, height: 20 }])
    await vi.waitFor(() => expect(committed.mock.calls).toEqual([[false]]))
    expect(notify.mock.calls).toEqual([[DOC_PASTE_TEXTS.moved]])
    expect(written).toEqual([])
  })

  it('按快捷键“仅保留文本”：只收文字，不上传', async () => {
    const { service, paste, stream, upload } = open()
    service.setNextPasteMode('text')
    await expect(paste({ html: `<p>丙${DATA_IMAGE}</p>`, text: '丙' })).resolves.toBe(true)
    expect(upload).not.toHaveBeenCalled()
    expect(stream()).toBe('甲丙乙\r\n')
  })

  it.each(['hidden', 'style="display:none"'])('网页里整组藏起来的行（%s）：里面的字不带进来，图片也不上传', async (attribute) => {
    const { paste, stream, upload } = open()
    await expect(paste({ html: `<p>丙</p><table><tbody ${attribute}><tr><td>藏${DATA_IMAGE}</td></tr></tbody></table>` })).resolves.toBe(true)
    expect(upload).not.toHaveBeenCalled()
    expect(stream()).toBe('甲丙乙\r\n')
  })

  it('只夹带占位图：不用上传，当即粘贴，不说', async () => {
    const { paste, stream, upload, notify } = open()
    await expect(paste({ html: `<p>丙<img src="data:image/gif;base64,${btoa('x'.repeat(40))}"></p>` })).resolves.toBe(true)
    expect(upload).not.toHaveBeenCalled()
    expect(stream()).toBe('甲丙乙\r\n')
    expect(notify).not.toHaveBeenCalled()
  })

  it.each(UNREADABLE)('SDK 自己拆不开的（%s）：别的照贴，说明少了一张', async (image) => {
    const { paste, stream, upload, notify } = open()
    await expect(paste({ html: `<p>丙</p>${image}<p>丁</p>` })).resolves.toBe(true)
    expect(stream()).toBe('甲丙\r丁\r乙\r\n')
    expect(upload).not.toHaveBeenCalled()
    expect(notify.mock.calls).toEqual([[DOC_PASTE_TEXTS.images(1)]])
  })

  it('拆不开的与能上传的夹在一起：能传的传一次、贴进来，拆不开的说明', async () => {
    const { paste, written, upload, committed, notify } = open()
    await paste({ html: `<p>丙${DATA_IMAGE}</p>${UNREADABLE.join('')}` })
    await vi.waitFor(() => expect(committed.mock.calls).toEqual([[true]]))
    expect(upload.mock.calls.map(([files]) => files.length)).toEqual([1])
    expect(written.map(({ body }) => body?.dataStream)).toEqual(['丙\b'])
    expect(notify.mock.calls).toEqual([[DOC_PASTE_TEXTS.images(UNREADABLE.length)]])
  })

  it('“仅保留文本”与内部片段不用上传', async () => {
    const { paste, stream, upload } = open()
    await paste({ html: `<p>丙${DATA_IMAGE}</p>`, text: '丙', mode: 'text' })
    await paste({ html: `<p>丙${DATA_IMAGE}</p>`, internalJson: docFragment({ body: { dataStream: '丁\r' } }) })
    expect(upload).not.toHaveBeenCalled()
    // 后一次接着前一次的后面
    expect(stream()).toBe('甲丙丁\r乙\r\n')
  })
})

describe('粘贴选项换一种方式', () => {
  it('这时才少了的说一次：先“仅保留文本”、再换成保留格式，图片到这时才去掉；说过的不再说', async () => {
    const { paste, service, stream, notify } = open()
    const html = `<p>丙<b>丁</b>${THIRD_IMAGE}${UNREADABLE.join('')}</p>`
    await paste({ html, text: '丙丁', mode: 'text' })
    expect(notify).not.toHaveBeenCalled()
    await expect(service.changePasteMode('source')).resolves.toBe(true)
    const said = [DOC_PASTE_TEXTS.images(1 + UNREADABLE.length)]
    expect(notify.mock.calls).toEqual([said])
    await expect(service.changePasteMode('destination')).resolves.toBe(true)
    expect(stream()).toBe('甲丙丁乙\r\n')
    expect(notify.mock.calls).toEqual([said])
    // 新的一次粘贴重新说
    await paste({ html })
    expect(notify.mock.calls).toEqual([said, said])
  })

  it('换过去的那一种排不出来：先前贴的还在，说明没有变；撤销一步回到粘贴之前，重做回来', async () => {
    const { doc, paste, service, stream, notify, breakLayout } = open()
    await paste({ html: '<p><b>丙丁</b></p>', text: '丙丁', mode: 'text' })
    breakLayout()
    await expect(service.changePasteMode('source')).resolves.toBe(false)
    expect(stream()).toBe('甲丙丁乙\r\n')
    expect(notify.mock.calls).toEqual([[DOC_PASTE_TEXTS.undone]])
    expect(doc.undo()).toBe(true)
    expect(stream()).toBe('甲乙\r\n')
    expect(doc.redo()).toBe(true)
    expect(stream()).toBe('甲丙丁乙\r\n')
  })
})

describe('网页的编号从 0 开始', () => {
  it('中途从 0 重新编的照样：写进文档的起点还在，后面的接着编', async () => {
    const { paste, written, select } = open()
    select(0)
    await expect(paste({ html: '<ol start="7"><li>甲</li><li value="0">乙</li><li>丙</li></ol>' })).resolves.toBe(true)
    const bullets = written[0]?.body?.paragraphs?.flatMap(({ bullet }) => bullet === undefined ? [] : [bullet])
    // SDK 的起点从 0 数：7 是 6，0 是 -1；接着编的不写
    expect(bullets?.map(({ startNumber }) => startNumber)).toEqual([6, -1, undefined])
    expect(new Set(bullets?.map(({ listId }) => listId)).size).toBe(1)
  })
})

describe('粘贴不成', () => {
  it('什么也不剩：命令执行前取消（SDK 会把选中的文字删掉），说明少了什么', async () => {
    const { paste, written, stream, select, notify } = open()
    select(0, 1)
    await expect(paste({ html: THIRD_IMAGE, text: '' })).resolves.toBe(false)
    expect(written).toEqual([])
    expect(stream()).toBe('甲乙\r\n')
    expect(notify.mock.calls).toEqual([[`${DOC_PASTE_TEXTS.nothing}${DOC_PASTE_TEXTS.images(1)}`]])
  })

  it('几段都只有外站的图片：剩下的只是空段落，同样取消，选中的文字还在', async () => {
    const { paste, stream, select, notify } = open()
    select(0, 1)
    await expect(paste({ html: Array.from({ length: 3 }).fill(`<p>${THIRD_IMAGE}</p>`).join('<p><br></p>') })).resolves.toBe(false)
    expect(stream()).toBe('甲乙\r\n')
    expect(notify.mock.calls).toEqual([[`${DOC_PASTE_TEXTS.nothing}${DOC_PASTE_TEXTS.images(3)}`]])
  })

  it.each([
    ['整行，贴一张本平台的图片', '二', { spanEntireRow: true }, { internalJson: docFragment({ body: { dataStream: '\b', customBlocks: [{ startIndex: 0, blockId: 'd' }] }, drawings: { d: { drawingType: 0, source: ASSET, docTransform: { size: { width: 80, height: 60 } } } } }) }, DOC_PASTE_TEXTS.cellImages],
    ['整张表格，贴几段外站的图片', '四', { spanEntireTable: true }, { html: Array.from({ length: 3 }).fill(`<p>${THIRD_IMAGE}</p>`).join('<p><br></p>') }, DOC_PASTE_TEXTS.images(3)],
  ] as const)('选中%s：清洗之后什么也不剩，不写进文档，原来的格子都在（SDK 会补一个段落结尾、把它们换掉）', async (_name, last, span, content, lost) => {
    const dataStream = `${tableOf(['一', '二'], ['三', '四'])}后面的字\r\n`
    const { doc, paste, written, stream, selectCells, notify } = open({ dataStream })
    selectCells('一', last, span)
    const before = structuredClone(doc.snapshot().tableSource)
    await expect(paste(content)).resolves.toBe(false)
    expect(written).toEqual([])
    expect(stream()).toBe(dataStream)
    expect(doc.snapshot().tableSource).toEqual(before)
    expect(notify.mock.calls).toEqual([[`${DOC_PASTE_TEXTS.nothing}${lost}`]])
    expect(doc.undo()).toBe(false)
  })

  it('写到一半出错（SDK 排不出来）：正文退回粘贴之前，刚打的字还在；只说没有变，不说少了什么', async () => {
    const { doc, paste, stream, type, notify, breakLayout } = open()
    type('打')
    type('字')
    breakLayout()
    await expect(paste({ html: `<p>粘贴${THIRD_IMAGE}</p>` })).resolves.toBe(false)
    expect(stream()).toBe('字打甲乙\r\n')
    expect(notify.mock.calls).toEqual([[DOC_PASTE_TEXTS.undone]])
    expect(doc.undo()).toBe(true)
    expect(stream()).toBe('甲乙\r\n')
  })

  it('SDK 给的位置在正文末尾之后：什么也不写，说明；用户的上一步还在', async () => {
    const { doc, paste, stream, select, notify } = open()
    await paste({ text: '丙' })
    // SDK 选中整张表格再替换时算错过位置（UR-075）；写进去的话，这份文档就再也存不上
    select(9)
    await expect(paste({ text: '丁' })).resolves.toBe(false)
    expect(stream()).toBe('甲丙乙\r\n')
    expect(notify.mock.calls).toEqual([[DOC_PASTE_TEXTS.failed]])
    expect(doc.undo()).toBe(true)
    expect(stream()).toBe('甲乙\r\n')
  })

  it('SDK 没有写成（等待期间按了键等）：说明；抛出来的错误上报', async () => {
    const { doc, paste, service, stream, notify, reported } = open()
    const pasting = paste({ text: '丙' })
    service.dismissPasteOptions()
    await expect(pasting).resolves.toBe(false)
    expect(reported).not.toHaveBeenCalled()
    const broken = new Error('SDK 出错')
    vi.spyOn(injectorOf(doc.univer).get(DocStateChangeManagerService), 'flushPendingChanges').mockImplementationOnce(() => {
      throw broken
    })
    await expect(paste({ text: '丙' })).resolves.toBe(false)
    expect(reported.mock.calls).toEqual([[broken]])
    expect(stream()).toBe('甲乙\r\n')
    expect(notify.mock.calls).toEqual([[DOC_PASTE_TEXTS.failed], [DOC_PASTE_TEXTS.failed]])
  })
})

describe('装与摘', () => {
  it('阅读时只管复制：粘贴的入口、转换都不动', async () => {
    const { paste, written, registerTransformer } = open({ access: 'read' })
    expect(registerTransformer).toHaveBeenCalledOnce()
    await paste({ html: '<p>丙</p>' })
    expect(written[0]?.body?.dataStream, 'SDK 自己的转换').toBe('丙\r')
  })

  it('摘掉之后照 SDK 原来的走', async () => {
    const { paste, uninstall, written } = open()
    uninstall()
    await paste({ html: '<p>丙</p>' })
    expect(written[0]?.body?.dataStream).toBe('丙\r')
  })
})
