// 粘贴进文字文档的内容走哪条路（M6-P4 S5 spec §2）：能当正文的交给 SDK，只有图片文件的交给平台的图片流程（doc-images/）。
// 与表格的 classifyImageInput 不同：表格在“有文字又有图片文件”时只收图片，文字文档要保住文字；Word、WPS、表格软件复制时会另放一张整体的
// 预览图，不能当成要插的图片
import { htmlHasContent } from '../images/image-input-policy.ts'

export interface DocPasteContent {
  readonly html?: string | undefined
  /** 本平台复制时写进剪贴板的完整片段 */
  readonly internalJson?: string | undefined
  readonly files: readonly File[]
}

/**
 * 这份 HTML 要不要转换：有能当正文的内容，或者有图片、分割线。只有元信息的（一些程序在复制纯文字时也放）不要，否则 SDK 有 HTML 就不看纯文本，
 * 什么也贴不进来
 */
export function pasteHtmlWorthReading(html: string): boolean {
  return /<(?:img|hr)[\s/>]/i.test(html) || htmlHasContent(html)
}

/** 只能当图片插：有文件，又没有能当正文的内容。随带的纯文本（多半是文件名）不算；文件合不合规由图片流程判定并说明 */
export function pastesOnlyFiles({ html, internalJson, files }: DocPasteContent): boolean {
  return files.length > 0 && (internalJson ?? '') === '' && !htmlHasContent(html ?? '')
}
