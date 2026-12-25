// 文字文档正文里一个位置的判定（M6-P3 S3 spec §5，P3 设计 §3.6）：是否空段落、是否在表格里。`/` 菜单（doc-input/slash-input.ts）
// 按它决定开不开，表格守卫（profile/doc-table-guards.ts）共用。纯函数，只看 dataStream：
// - 表格按 doc@1 的控制符（contracts 的 DOC_TABLE_TOKENS），不用 tables 的区间：控制符是渲染建树的依据，tables 的条目与它是否一致，
//   SDK 与服务端都不判（contracts 的 doc-sections.ts）；
// - 在表格里：表格的内部，从头数到偏移，表格开始多于表格结束（S4 spec §4.1）。光标能到的位置都在单元格里，与原来数单元格的结果相同；
//   命令参数里的偏移可能落在控制符之间（例如行开始与单元格开始之间），也算在表格里，与 SDK 判嵌套用的表格区间（startIndex < 偏移 < endIndex）一致；
// - 空段落：光标处是段落结尾，而且它前面没有字符，或前面是段落结尾、分节符或任何表格控制符。内联图片（custom block）算内容；
//   标题、列表里的空段落也算（段落的样式不在 dataStream 里）
import { DOC_TABLE_TOKENS } from '@nerve-office/contracts'

const PARAGRAPH = '\r'
const SECTION_BREAK = '\n'
/** 段落的第一个字符之前可能出现的字符：段落结尾、分节符与表格的控制符 */
const BEFORE_PARAGRAPH = new Set<string>([PARAGRAPH, SECTION_BREAK, ...Object.values(DOC_TABLE_TOKENS)])

/** 正文里的一个位置 */
export interface DocPosition {
  /** 所在段落里只有段落结尾 */
  readonly emptyParagraph: boolean
  /** 在表格里（表格的内部，含控制符之间） */
  readonly inTable: boolean
}

/** offset 在一段的开头：它前面没有字符，或者是段落结尾、分节符与表格的控制符（插入图片单独成段时用，M6-P4 S4） */
export function isDocParagraphStart(dataStream: string, offset: number): boolean {
  return offset === 0 || BEFORE_PARAGRAPH.has(dataStream.charAt(offset - 1))
}

/** offset 是光标的位置（它前面的字符个数，按 UTF-16 计）；不是 0～dataStream.length 之间的整数时为 undefined */
export function docPositionAt(dataStream: string, offset: number): DocPosition | undefined {
  if (!Number.isInteger(offset) || offset < 0 || offset > dataStream.length)
    return undefined
  let openTables = 0
  for (let index = 0; index < offset; index += 1) {
    const char = dataStream.charAt(index)
    if (char === DOC_TABLE_TOKENS.tableStart)
      openTables += 1
    else if (char === DOC_TABLE_TOKENS.tableEnd)
      openTables -= 1
  }
  const emptyParagraph = dataStream.charAt(offset) === PARAGRAPH && isDocParagraphStart(dataStream, offset)
  return { emptyParagraph, inTable: openTables > 0 }
}
