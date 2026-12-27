// 表格前后要有段落（M6-P4 S2 spec §2，P4 设计 §3.2）：编辑时的守卫（profile/doc-table-paragraph-guard.ts）与加载时的规范（doc-normalize.ts）
// 共用的规则。engine-render 按控制符建树（parseDataStreamToTree）：文字到段落结尾才成为一段，遇到表格开始时还没结束的文字被丢掉；表格挂在
// 它后面那个段落上，后面没有段落就挂不上去，两张表格紧挨着时先后颠倒。数据都还在，服务端照收，画面上看不见（P3 实施记录 S4 的边界诊断）。
// 纯函数，只看 dataStream，按 doc@1 的表格控制符（contracts 的 DOC_TABLE_TOKENS）。分栏与块的控制符（\x10～\x15）doc@1 造不出来
// （粘贴的清洗去掉它们），遇到时当作边界、不补：
// - 表格开始之前：正文开头、段落结尾、单元格开始都行；是文字、图片等内容时，缺一个段落结尾；
// - 表格结束之后：直接是分节符、单元格结束、另一张表格的开始或正文结束时，缺一个段落。两张表格紧挨着只算这一处
import { DOC_TABLE_TOKENS } from '@nerve-office/contracts'

const { tableStart, cellStart, cellEnd, tableEnd } = DOC_TABLE_TOKENS
const PARAGRAPH = '\r'
const SECTION_BREAK = '\n'

/** 表格开始的前一个字符是这些时，前面没有还没结束的文字（前一个是表格结束时，缺的段落归“之后”那一条） */
const NOTHING_PENDING = new Set<string>([PARAGRAPH, SECTION_BREAK, cellStart, tableEnd, '\x10', '\x11', '\x12', '\x13', '\x14', '\x15'])
/** 表格结束的后一个字符是这些时，它后面没有段落（空串：正文到此结束） */
const NO_PARAGRAPH = new Set<string>(['', SECTION_BREAK, cellEnd, tableStart])

/** 缺的一个段落结尾 */
export interface MissingTableParagraph {
  /** 补在哪个偏移之前 */
  readonly at: number
  /** before：表格之前的内容没有段落结尾；after：表格之后没有段落 */
  readonly side: 'before' | 'after'
}

/** 这份 dataStream 里表格前后缺的段落结尾，按位置从前往后 */
export function missingTableParagraphs(dataStream: string): MissingTableParagraph[] {
  const missing: MissingTableParagraph[] = []
  for (let index = dataStream.indexOf(tableStart); index >= 0; index = dataStream.indexOf(tableStart, index + 1)) {
    if (index > 0 && !NOTHING_PENDING.has(dataStream.charAt(index - 1)))
      missing.push({ at: index, side: 'before' })
  }
  for (let index = dataStream.indexOf(tableEnd); index >= 0; index = dataStream.indexOf(tableEnd, index + 1)) {
    if (NO_PARAGRAPH.has(dataStream.charAt(index + 1)))
      missing.push({ at: index + 1, side: 'after' })
  }
  return missing.sort((a, b) => a.at - b.at)
}
