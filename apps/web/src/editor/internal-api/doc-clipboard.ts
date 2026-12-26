// 文字文档的剪贴板服务里平台要接的几处（M6-P4 S5 spec §3、S6 spec §2）。Facade 没有粘贴的接口，都接在这份服务实例上：
// - 粘贴的入口 legacyPaste：键盘、右键、段落把手与功能区的“粘贴选项”最后都到这里（docs-ui 1.0.1 的 lib/es/index.js：DocClipboardController
//   收到 paste 事件之后，pasteFromClipboard 读完剪贴板之后）。原方法里“下一次按纯文本”的标记是同步取走的。例外：浏览器不给用剪贴板接口时
//   （http 访问），右键与段落把手贴本页刚复制、留在内存里的那一份，不经过它；清洗照常（钩子），只少了分流与说明，正式部署是 HTTPS；
// - HTML 转成正文的那一个转换器：服务的私有字段 _htmlToUDM，只在没有内部片段、也不是本页刚复制的内容时用（_genDocDataFromHtmlAndText），
//   粘贴选项从“仅保留文本”换回来时也经过它。换掉它，别的都照 SDK 原来的走；没有这个字段（SDK 升级改了）时抛错，不悄悄用回 SDK 的；
// - 钩子：onBeforePaste 能改正文与随它的数据、不能取消；onCopyDocData 能改复制出去的片段；
// - 复制成 HTML 之前的转换：DocHtmlExportService.registerTransformer，拿到的是复制用的副本；
// - 复制时写进剪贴板的完整片段（DOC_INTERNAL_FRAGMENT_MIME 与 DOC_INTERNAL_FRAGMENT_COMMENT_PREFIX，都没有导出）：一份是自己的类型，
//   浏览器多半不收；一份编码之后放在 HTML 开头的注释里。粘贴时 SDK 有片段就不看 HTML 本身
import type { IDisposable, IDocumentBody, IDocumentData, Univer } from '@univerjs/core'
import type { IDocClipboardHook } from '@univerjs/docs-ui'
import { toDisposable } from '@univerjs/core'
import { DocHtmlExportService, IDocClipboardService } from '@univerjs/docs-ui'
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

/** 包住粘贴的入口：next 是 SDK 原来的做法。交回的 dispose 还原 */
export function interceptDocPaste(univer: Univer, around: (payload: DocPastePayload, next: (payload: DocPastePayload) => Promise<boolean>) => Promise<boolean>): IDisposable {
  const service = injectorOf(univer).get(IDocClipboardService)
  const paste = service.legacyPaste.bind(service)
  service.legacyPaste = async payload => around(payload, paste)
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

export interface DocPasteHooks {
  /** 写进文档之前：data 是正文之外随它的数据，就地改；交回要写的正文 */
  readonly beforePaste?: ((body: IDocumentBody, data: Partial<IDocumentData>) => IDocumentBody) | undefined
  /** 复制时：片段，以及它是由哪几份正文拼成的 */
  readonly copied?: ((data: Partial<IDocumentData>, sources: readonly IDocumentData[]) => Partial<IDocumentData>) | undefined
}

/** 挂上剪贴板的钩子。SDK 粘贴时自己带的图片一律不收：图片由平台的流程上传 */
export function hookDocClipboard(univer: Univer, { beforePaste, copied }: DocPasteHooks): IDisposable {
  const hook: IDocClipboardHook = { onBeforePasteImage: async () => null }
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
