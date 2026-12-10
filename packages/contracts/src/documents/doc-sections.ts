// 文字文档（doc@1）的分节符（M6-P2 S6 spec §3.5，S9 spec §3.1）：服务端的规则 doc-section-break（apps/api 的 snapshot-doc-rules.ts）与
// 客户端加载时的规范（apps/web 的 editor/doc-normalize.ts）共用这一份判定，两边才不会一个规范、一个拒收。纯函数、不抛出，遍历一律迭代。
// 按控制符的完整结构判定（DEF-089）：表格的控制符按 SDK 结构校验器（core 1.0.1 的 validateDocBodyStructure）的口径成对、嵌套，
// 再数 dataStream 里单元格之外的分节符 \n。渲染按控制符建树，单元格之外的 \n 都进根分节；只看 tables 的区间或 sectionBreaks 的条目时，
// 伪造的区间、自造的一对控制符与没有条目的 \n 都能多出分节（P1 审查 A 的 M-1）。
// 原则同 M3：只拒绝有证据会出问题的内容。tables 的条目与控制符是否一一对应、没有行的空表格，SDK 都放行，这里也不判；
// 分栏与块（columnGroups、blockRanges）P2 造不出来，P4 的富文本粘贴再核对

/** Univer 的 DocumentFlavor.MODERN（无分页的版式）：doc@1 只收这一种 */
export const DOC_MODERN_FLAVOR = 2

/** Univer 的 DataStreamTreeTokenType 里与表格有关的控制符（core 1.0.1）：表格、行、单元格各自的开始与结束 */
export const DOC_TABLE_TOKENS = {
  tableStart: '\x1A',
  rowStart: '\x1B',
  cellStart: '\x1C',
  cellEnd: '\x1D',
  rowEnd: '\x0E',
  tableEnd: '\x0F',
} as const

/** 段落结尾与分节符 */
const PARAGRAPH = '\r'
const SECTION_BREAK = '\n'

/**
 * 一个分节符条目归哪一类：
 * - cell：指向单元格里的 \n（表格的每个单元格各有一个，是正常结构）；
 * - end：指向单元格之外、dataStream 最后一位的 \n（文末；它有没有条目都行）；
 * - extra：指向单元格之外、不在文末的 \n（多余的）；
 * - duplicate：与前面的条目指向同一个 \n；
 * - malformed：写法不对：不是对象，下标不是非负整数，或者下标上不是 \n
 */
export type DocSectionBreakKind = 'cell' | 'end' | 'extra' | 'duplicate' | 'malformed'

/** 一份正文的分节符 */
export interface DocSectionBreaks {
  /** 表格控制符的结构对：成对，行在表格里、单元格在行里、嵌套的表格在单元格里，每个单元格至少一个 \r 与一个 \n */
  readonly tablesWellFormed: boolean
  /** dataStream 里单元格之外的 \n 的下标，递增（没有条目的也在内） */
  readonly outside: readonly number[]
  /** 每个条目归哪一类，与 sectionBreaks 的先后一一对应 */
  readonly kinds: readonly DocSectionBreakKind[]
}

interface OpenCell {
  paragraph: boolean
  sectionBreak: boolean
}

interface OpenTable {
  inRow: boolean
  cell: OpenCell | undefined
}

function record(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** dataStream 里的下标：非负整数 */
function isIndex(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

/** 正文里的一个列表：不是数组时是空的（结构的检查另行要求在时是数组） */
function listOf(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value as readonly unknown[] : []
}

/** 扫一遍 dataStream：表格控制符的结构对不对（每一步的条件同 SDK 的结构校验器），单元格之外的 \n 在哪里 */
function scanTables(dataStream: string): { wellFormed: boolean, outside: number[] } {
  const open: OpenTable[] = []
  const outside: number[] = []
  let wellFormed = true
  for (let index = 0; index < dataStream.length; index += 1) {
    const table = open.at(-1)
    const cell = table?.cell
    switch (dataStream.charAt(index)) {
      case PARAGRAPH:
        if (cell !== undefined)
          cell.paragraph = true
        break
      case SECTION_BREAK:
        if (cell !== undefined)
          cell.sectionBreak = true
        else
          outside.push(index)
        break
      case DOC_TABLE_TOKENS.tableStart:
        if (table !== undefined && cell === undefined)
          wellFormed = false
        open.push({ inRow: false, cell: undefined })
        break
      case DOC_TABLE_TOKENS.rowStart:
        if (table === undefined || table.inRow)
          wellFormed = false
        if (table !== undefined)
          table.inRow = true
        break
      case DOC_TABLE_TOKENS.cellStart:
        if (table?.inRow !== true || cell !== undefined)
          wellFormed = false
        if (table !== undefined)
          table.cell = { paragraph: false, sectionBreak: false }
        break
      case DOC_TABLE_TOKENS.cellEnd:
        if (cell === undefined || !cell.paragraph || !cell.sectionBreak)
          wellFormed = false
        if (table !== undefined)
          table.cell = undefined
        break
      case DOC_TABLE_TOKENS.rowEnd:
        if (table?.inRow !== true || cell !== undefined)
          wellFormed = false
        if (table !== undefined)
          table.inRow = false
        break
      case DOC_TABLE_TOKENS.tableEnd:
        if (table === undefined || table.inRow || cell !== undefined)
          wellFormed = false
        open.pop()
        break
      default:
        break
    }
  }
  return { wellFormed: wellFormed && open.length === 0, outside }
}

/** 一份正文的分节符：表格控制符的结构、单元格之外的 \n 与每个条目的归类。正文不是对象时什么也没有；dataStream 不是字符串时按空串 */
export function analyzeDocSectionBreaks(body: unknown): DocSectionBreaks {
  if (!record(body))
    return { tablesWellFormed: true, outside: [], kinds: [] }
  const dataStream = typeof body.dataStream === 'string' ? body.dataStream : ''
  const { wellFormed, outside } = scanTables(dataStream)
  const outsideCells = new Set(outside)
  const end = dataStream.length - 1
  const seen = new Set<number>()
  const kinds = listOf(body.sectionBreaks).map((entry): DocSectionBreakKind => {
    const index = record(entry) ? entry.startIndex : undefined
    if (!isIndex(index) || dataStream[index] !== SECTION_BREAK)
      return 'malformed'
    if (seen.has(index))
      return 'duplicate'
    seen.add(index)
    if (!outsideCells.has(index))
      return 'cell'
    return index === end ? 'end' : 'extra'
  })
  return { tablesWellFormed: wellFormed, outside, kinds }
}

/** 规则 doc-section-break：表格控制符的结构对；单元格之外的 \n 恰好一个，在文末；条目都写对、不重复 */
export function docSectionBreaksAllowed(body: unknown): boolean {
  if (!record(body) || typeof body.dataStream !== 'string')
    return false
  const { tablesWellFormed, outside, kinds } = analyzeDocSectionBreaks(body)
  return tablesWellFormed && outside.length === 1 && outside[0] === body.dataStream.length - 1
    && kinds.every(kind => kind === 'cell' || kind === 'end')
}
