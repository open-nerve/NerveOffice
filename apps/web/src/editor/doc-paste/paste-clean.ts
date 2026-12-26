// 粘贴的内容写进文档之前的清洗（M6-P4 S6 spec §4）：所有路都经过剪贴板服务的钩子，包括内部片段、同页缓存与粘贴选项的切换。
// 正文读成块（body-blocks.ts）、按去处调整、重新拼一份；随正文的数据（表格、图片）一并换成拼好的，别的（编号的定义、脚注、页眉页脚等）去掉。
// 读不通或拼出来过不了 SDK 的结构检查时退回纯文本，并记下来说明
import type { IDocumentBody, IDocumentData } from '@univerjs/core'
import type { ReadFragmentOptions } from './body-blocks.ts'
import type { PasteContent } from './paste-blocks.ts'
import { readPasteFragment } from './body-blocks.ts'
import { buildDocFragment, docFragmentSound } from './doc-fragment.ts'
import { isBlankPaste, isEmptyPaste, pasteIntoBody, pasteIntoCell } from './paste-blocks.ts'
import { plainTextBody } from './plain-text.ts'

/** 一次粘贴里没能照原样带进来的，粘贴之后说明 */
export interface PasteReport {
  /** 几张图片没有带进来 */
  images: number
  /** 单元格里不能放，去掉了几张图片：粘在单元格里的，粘进来的表格里的 */
  cellImages: number
  /** 粘在单元格里，表格拆成了文字 */
  cellTables: boolean
  /** 结构读不通，按纯文本粘贴 */
  plain: boolean
  /** 清洗之后什么也不剩 */
  empty: boolean
  /** SDK 写到一半出错，正文已经退回粘贴之前 */
  undone: boolean
}

export function newPasteReport(): PasteReport {
  return { images: 0, cellImages: 0, cellTables: false, plain: false, empty: false, undone: false }
}

export interface PasteCleaning extends ReadFragmentOptions {
  /** 光标在表格的单元格里（或者选中了几个单元格） */
  readonly intoCell: () => boolean
}

/** SDK 粘贴时会看的、正文之外的数据；表格与图片换成拼好的，其余去掉 */
const CARRIED = ['tableSource', 'drawings', 'drawingsOrder', 'lists', 'notes', 'headers', 'footers'] as const

/** 清洗一份要写进文档的正文；data 是随它的数据，就地换掉 */
export function cleanPaste(body: IDocumentBody, data: Partial<IDocumentData>, cleaning: PasteCleaning, report: PasteReport): IDocumentBody {
  const plain = (): PasteContent => {
    report.plain = true
    return readPasteFragment({ body: plainTextBody(body) }, cleaning)?.content ?? { blocks: [], open: true }
  }
  const settle = (content: PasteContent): PasteContent => {
    const placed = cleaning.intoCell() ? pasteIntoCell(content) : pasteIntoBody(content)
    report.cellTables ||= placed.tables
    report.cellImages += placed.images
    return placed.content
  }
  const reading = readPasteFragment({ body, tableSource: data.tableSource, drawings: data.drawings, lists: data.lists }, cleaning)
  report.images += reading?.lostImages ?? 0
  let content = settle(reading?.content ?? plain())
  let fragment = buildDocFragment(content)
  if (!docFragmentSound(fragment.body)) {
    content = settle(plain())
    fragment = buildDocFragment(content)
  }
  // 图片去掉之后只剩空段落的，也是什么也不剩
  if (report.images + report.cellImages > 0 && isBlankPaste(content)) {
    content = { blocks: [], open: true }
    fragment = buildDocFragment(content)
  }
  report.empty = isEmptyPaste(content)
  for (const key of CARRIED)
    delete data[key]
  data.tableSource = fragment.tableSource
  data.drawings = fragment.drawings as NonNullable<IDocumentData['drawings']>
  data.drawingsOrder = fragment.drawingsOrder
  return fragment.body
}
