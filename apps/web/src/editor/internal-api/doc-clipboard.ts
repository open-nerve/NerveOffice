// 文字文档粘贴的入口（M6-P4 S5 spec §3）：键盘、右键、段落把手与功能区的“粘贴选项”最后都到剪贴板服务的 legacyPaste（docs-ui 1.0.1 的
// lib/es/index.js：DocClipboardController 收到 paste 事件之后，pasteFromClipboard 读完剪贴板之后）。Facade 与 SDK 的钩子都只在内容转成正文
// 之后才看得到，要在那之前分流，只能在这份服务实例上包一层。原方法里“下一次按纯文本”的标记是同步取走的，所以要交给 SDK 的当即就交
import type { IDisposable, Univer } from '@univerjs/core'
import { toDisposable } from '@univerjs/core'
import { IDocClipboardService } from '@univerjs/docs-ui'
import { injectorOf } from './injector.ts'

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
