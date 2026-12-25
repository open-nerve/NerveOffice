// 文字文档粘贴的入口（M6-P4 S5 spec §3）：右键、段落把手的“粘贴”与功能区的“粘贴选项”经浏览器的剪贴板接口读出内容，到剪贴板服务的入口分流，
// 只有图片文件的交给平台的图片流程。当即交回、不等上传：SDK 的命令还没结束时，别的修改会被算到它名下。键盘粘贴的图片在事件里就分流了
// （doc-images/image-transfer.ts）；“仅保留文本”只收文字，照旧交给 SDK。
// 只在编辑时装；创建文档之后装（剪贴板服务由 docs-ui 在文档插件启动时提供）
import type { Univer } from '@univerjs/core'
import { interceptDocPaste } from '../internal-api/common-ui.ts'
import { pastesOnlyFiles } from './paste-route.ts'

export interface DocPasteEntryOptions {
  /** 把粘贴进来的图片文件插进正文 */
  readonly insertImages: (files: readonly File[]) => void
}

/** 装上；交回摘掉 */
export function installDocPasteEntry(univer: Univer, { insertImages }: DocPasteEntryOptions): () => void {
  const installed = interceptDocPaste(univer, async (payload, next) => {
    if (payload.mode === 'text' || !pastesOnlyFiles(payload))
      return next(payload)
    insertImages(payload.files)
    return true
  })
  return () => installed.dispose()
}
