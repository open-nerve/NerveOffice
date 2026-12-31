// 文字文档的剪贴板服务里平台要接的几处（M6-P4 S5 spec §3、S6 spec §2）。Facade 没有粘贴的接口，都接在这份服务实例上：
// - 粘贴的入口 legacyPaste：键盘、右键、段落把手与功能区的“粘贴选项”最后都到这里（docs-ui 1.0.1 的 lib/es/index.js：DocClipboardController
//   收到 paste 事件之后，pasteFromClipboard 读完剪贴板之后）。“仅保留文本”的快捷键先把方式记在服务上（私有字段 _nextPasteMode），原方法里才
//   取走；平台要按方式分流，所以在包的这一层取走、写明。例外：浏览器不给用剪贴板接口时（http 访问），右键与段落把手贴本页刚复制、留在内存里的
//   那一份，不经过它；清洗照常（钩子），只少了分流与说明，正式部署是 HTTPS；
// - HTML 转成正文的那一个转换器：服务的私有字段 _htmlToUDM，只在没有内部片段、也不是本页刚复制的内容时用（_genDocDataFromHtmlAndText），
//   粘贴选项从“仅保留文本”换回来时也经过它。换掉它，别的都照 SDK 原来的走；没有这个字段（SDK 升级改了）时抛错，不悄悄用回 SDK 的；
// - 写进文档的 _paste（私有方法，同步，每条路都经过）：排版抛出来的错误它自己接住、只交回 false，那时正文已经改了，会照常自动保存。包一层，
//   这时把正文退回去；没有这个方法时同样抛错；
// - 钩子：onBeforePaste 能改正文与随它的数据、不能取消；onCopyDocData 能改复制出去的片段。不登记 onBeforePasteImage：有它，SDK 会先自己拆一遍
//   HTML 里的 data: 图片，遇到不认的写法（例如有的网页懒加载的占位图）就抛错，整段都粘贴不进来。没有它就跳过，图片由平台的流程上传；
// - 复制成 HTML 之前的转换：DocHtmlExportService.registerTransformer，拿到的是复制用的副本；
// - 复制时写进剪贴板的完整片段（DOC_INTERNAL_FRAGMENT_MIME 与 DOC_INTERNAL_FRAGMENT_COMMENT_PREFIX，都没有导出）：一份是自己的类型，
//   浏览器多半不收；一份编码之后放在 HTML 开头的注释里。粘贴时 SDK 有片段就不看 HTML 本身
import type { IDisposable, IDocumentBody, IDocumentData, IUndoRedoItem, Univer } from '@univerjs/core'
import type { IDocClipboardHook } from '@univerjs/docs-ui'
import { IUndoRedoService, toDisposable } from '@univerjs/core'
import { DocHtmlExportService, IDocClipboardService } from '@univerjs/docs-ui'
import { flushDocHistory } from './doc-offsets.ts'
import { injectorOf } from './injector.ts'

/** 完整片段在剪贴板里的类型 */
export const DOC_FRAGMENT_TYPE = 'application/x-doc-fragment+json'
/** 与 SDK 找它时的写法相同 */
const FRAGMENT_COMMENT = /<!--\s*univer-doc-fragment:[A-Za-z0-9+/=]+\s*-->/g

/** 去掉 HTML 注释里的完整片段，让 HTML 本身来转换 */
export function dropDocFragment(html: string): string {
  return html.replace(FRAGMENT_COMMENT, '')
}

/** 一次粘贴的内容：HTML、内部片段、纯文本、图片文件与粘贴方式（省略时是 SDK 记下的那一种） */
export type DocPastePayload = Parameters<IDocClipboardService['legacyPaste']>[0]

type DocPasteMode = NonNullable<DocPastePayload['mode']>

/** 服务上记着的、下一次粘贴的方式；没有这个字段（SDK 升级改了）时为 undefined */
function nextPasteMode(service: IDocClipboardService): DocPasteMode | undefined {
  return (service as unknown as { readonly _nextPasteMode?: DocPasteMode })._nextPasteMode
}

/** 按了“仅保留文本”的快捷键：接着来的这一次粘贴只收文字 */
export function plainDocPasteNext(univer: Univer): boolean {
  const injector = injectorOf(univer)
  return injector.has(IDocClipboardService) && nextPasteMode(injector.get(IDocClipboardService)) === 'text'
}

/** 包住粘贴的入口：next 是 SDK 原来的做法；交给 around 的都写明了方式。交回的 dispose 还原 */
export function interceptDocPaste(univer: Univer, around: (payload: DocPastePayload, next: (payload: DocPastePayload) => Promise<boolean>) => Promise<boolean>): IDisposable {
  const service = injectorOf(univer).get(IDocClipboardService)
  if (nextPasteMode(service) === undefined)
    throw new Error('剪贴板服务里没有下一次粘贴的方式')
  const paste = service.legacyPaste.bind(service)
  service.legacyPaste = async (payload) => {
    const mode = payload.mode ?? nextPasteMode(service)
    // 记着的只管一次，用没用上都取走（同 SDK）
    service.setNextPasteMode('source')
    return around({ ...payload, mode }, paste)
  }
  return toDisposable(() => {
    service.legacyPaste = paste
  })
}

interface HtmlConverter {
  convert: (html: string) => Partial<IDocumentData>
}

/** 换掉 HTML 转成正文的转换器。交回的 dispose 还原 */
export function replaceDocHtmlConverter(univer: Univer, convert: HtmlConverter['convert']): IDisposable {
  const service = injectorOf(univer).get(IDocClipboardService) as unknown as { _htmlToUDM?: HtmlConverter }
  const sdk = service._htmlToUDM
  if (typeof sdk?.convert !== 'function')
    throw new Error('剪贴板服务里没有 HTML 的转换器')
  service._htmlToUDM = { convert }
  return toDisposable(() => {
    service._htmlToUDM = sdk
  })
}

interface PasteWriter {
  _paste?: (data: Partial<IDocumentData>, unitId?: string) => boolean
}

/** 历史服务里各份文档的两摞（core 1.0.1 的 LocalUndoRedoService 的私有字段）：能撤销的、能重做的，最近的在末尾 */
interface HistoryStacks {
  readonly _undoStacks?: ReadonlyMap<string, IUndoRedoItem[]>
  readonly _redoStacks?: ReadonlyMap<string, IUndoRedoItem[]>
  /** 重数各有几步，通知撤销、重做的按钮 */
  readonly _updateStatus?: () => void
}

/** 记下这份文档的历史；交回的函数原样放回去 */
function keepHistory(history: IUndoRedoService, unitId: string): () => void {
  const { _undoStacks: undos, _redoStacks: redos } = history as unknown as HistoryStacks
  const kept = [undos, redos].map(stacks => [...stacks?.get(unitId) ?? []])
  return () => {
    for (const [index, stacks] of [undos, redos].entries())
      stacks?.get(unitId)?.splice(0, Number.POSITIVE_INFINITY, ...kept[index] ?? [])
    ;(history as unknown as HistoryStacks)._updateStatus?.()
  }
}

/**
 * 粘贴写到一半出错时，把正文退回粘贴之前（用 SDK 历史的 rollback，不留重做），再通知 undone。
 * - 写进文档是同步的，当即记进历史：历史多了一项才是写过，退回的就是这一项，不会动用户的上一步。写进去之后没有过 SDK 自己的结构检查的，它已经退了；
 * - 命令抛错之后，SDK 的命令服务把它一直留在执行栈上，接着执行的变更都算到它名下、记进历史，所以退回的那次写明不进历史；
 * - 写进去的那一次清空了重做，历史满了还挤掉最早的一步：都照写之前的放回去。粘贴选项换一种方式时也靠它：SDK 先撤销先前贴的，没有贴成就重做。
 * 交回的 dispose 还原
 */
export function undoBrokenDocPaste(univer: Univer, unitId: string, undone: () => void): IDisposable {
  const injector = injectorOf(univer)
  const service = injector.get(IDocClipboardService) as unknown as PasteWriter
  const sdk = service._paste
  if (typeof sdk !== 'function')
    throw new Error('剪贴板服务里没有写进文档的方法')
  const history = injector.get(IUndoRedoService)
  const { _undoStacks, _redoStacks, _updateStatus } = history as unknown as HistoryStacks
  if (_undoStacks === undefined || _redoStacks === undefined || _updateStatus === undefined)
    throw new Error('历史服务里没有撤销与重做的记录')
  service._paste = (data, target) => {
    // 还攒着的键入先收进来，不然它会算成粘贴多出来的一项
    flushDocHistory(univer, unitId)
    const last = history.pitchTopUndoElement() ?? null
    const restore = keepHistory(history, unitId)
    if (sdk.call(service, data, target))
      return true
    const written = history.pitchTopUndoElement() ?? null
    if (written === null || written === last)
      return false
    for (const { params } of written.undoMutations)
      Object.assign(params ?? {}, { noHistory: true })
    // 文档的历史没有 id，rollback 按它核对最后一项
    history.rollback(written.id as string, unitId)
    restore()
    undone()
    return false
  }
  return toDisposable(() => {
    service._paste = sdk
  })
}

export interface DocPasteHooks {
  /** 写进文档之前：data 是正文之外随它的数据，就地改；交回要写的正文 */
  readonly beforePaste?: ((body: IDocumentBody, data: Partial<IDocumentData>) => IDocumentBody) | undefined
  /** 复制时：片段，以及它是由哪几份正文拼成的 */
  readonly copied?: ((data: Partial<IDocumentData>, sources: readonly IDocumentData[]) => Partial<IDocumentData>) | undefined
}

/** 挂上剪贴板的钩子 */
export function hookDocClipboard(univer: Univer, { beforePaste, copied }: DocPasteHooks): IDisposable {
  const hook: IDocClipboardHook = {}
  if (beforePaste !== undefined)
    hook.onBeforePaste = (body, { documentData }) => beforePaste(body, documentData)
  if (copied !== undefined)
    hook.onCopyDocData = (data, { sourceDocuments }) => copied(data, sourceDocuments)
  return injectorOf(univer).get(IDocClipboardService).addClipboardHook(hook)
}

/** 复制成 HTML 之前改一遍；拿到的是深拷贝，可以就地改 */
export function transformCopiedHtml(univer: Univer, transform: (data: IDocumentData) => IDocumentData): IDisposable {
  return injectorOf(univer).get(DocHtmlExportService).registerTransformer(transform)
}
