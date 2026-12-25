// 粘贴内容拼成 SDK 的正文片段（M6-P4 S6 spec §3）：数据流、段落、分节符、文字样式、图片的占位、链接与表格的下标都在这里一次算出来，
// 结构按写法就对。形状照 SDK 自己建表格、插图片时写的（docs-ui 的 genEmptyTable 与 genTableSource，docs-drawing-ui 的 _insertFloatImages）：
// - 表格：每个单元格至少一段，段落结尾后面跟一个分节符；tables 的 endIndex 是表格结束之后的下标（不含）；合并掉的格子也在数据流里，
//   rowSpan、columnSpan 都是 0；
// - 链接：一截文字一个区间，相邻、地址相同的并成一个；endIndex 是最后一个字的下标（含）；
// - 图片：一个 \b 与一项 customBlocks，数据按 id 放进 drawings。
// 片段没有文末的分节符，SDK 的结构检查要补上才能跑（docFragmentSound）
import type { ICustomBlock, ICustomRange, ICustomTable, IDocumentBody, IParagraph, IParagraphStyle, ISectionBreak, ITable, ITableCell, ITextRun } from '@univerjs/core'
import type { PasteContent, PasteInline, PasteParagraph, PasteTable } from './paste-blocks.ts'
import { DOC_TABLE_TOKENS, HYPERLINK_RANGE_TYPE } from '@nerve-office/contracts'
import { genTableSource } from '../internal-api/common-ui.ts'
import { createParagraphId, createSectionId, generateRandomId, validateDocBodyStructure } from '../internal-api/common.ts'

const PARAGRAPH = '\r'
const SECTION_BREAK = '\n'
const IMAGE = '\b'
/** 正文的样式（SDK 的 NamedStyleType.NORMAL_TEXT）；比它大的是标题、副标题与各级标题 */
const NORMAL_TEXT = 1

/** 正文与没有指定的不是标题；其余的（标题、副标题与各级）都要有 headingId，大纲按它找段落 */
function withHeadingId(style: IParagraphStyle): IParagraphStyle {
  const { namedStyleType = NORMAL_TEXT } = style
  return namedStyleType <= NORMAL_TEXT ? style : { ...style, headingId: generateRandomId(6) }
}

/** 交给剪贴板服务的片段 */
export interface DocFragment {
  readonly body: IDocumentBody
  readonly tableSource: Record<string, ITable>
  readonly drawings: Record<string, object>
  readonly drawingsOrder: string[]
}

class FragmentWriter {
  dataStream = ''
  readonly paragraphs: IParagraph[] = []
  readonly sectionBreaks: ISectionBreak[] = []
  readonly textRuns: ITextRun[] = []
  readonly customBlocks: ICustomBlock[] = []
  readonly customRanges: ICustomRange[] = []
  readonly tables: ICustomTable[] = []
  readonly tableSource: Record<string, ITable> = {}
  readonly drawings: Record<string, object> = {}
  private readonly paragraphIds = new Set<string>()
  private readonly sectionIds = new Set<string>()

  paragraph({ inlines, style, bullet }: PasteParagraph, closed: boolean): void {
    for (const inline of inlines)
      this.inline(inline)
    if (!closed)
      return
    this.paragraphs.push({
      startIndex: this.dataStream.length,
      paragraphId: createParagraphId(this.paragraphIds),
      ...(style === undefined ? {} : { paragraphStyle: withHeadingId(style) }),
      ...(bullet === undefined ? {} : { bullet }),
    })
    this.dataStream += PARAGRAPH
  }

  table({ source, rows }: PasteTable): void {
    const startIndex = this.dataStream.length
    const tableId = generateRandomId(6)
    this.dataStream += DOC_TABLE_TOKENS.tableStart
    for (const row of rows) {
      this.dataStream += DOC_TABLE_TOKENS.rowStart
      for (const cell of row) {
        this.dataStream += DOC_TABLE_TOKENS.cellStart
        for (const paragraph of cell)
          this.paragraph(paragraph, true)
        this.sectionBreaks.push({ startIndex: this.dataStream.length, sectionId: createSectionId(this.sectionIds) })
        this.dataStream += SECTION_BREAK + DOC_TABLE_TOKENS.cellEnd
      }
      this.dataStream += DOC_TABLE_TOKENS.rowEnd
    }
    this.dataStream += DOC_TABLE_TOKENS.tableEnd
    this.tables.push({ startIndex, endIndex: this.dataStream.length, tableId })
    this.tableSource[tableId] = { ...source, tableId }
  }

  private inline(inline: PasteInline): void {
    const start = this.dataStream.length
    if (inline.kind === 'image') {
      const drawingId = generateRandomId(6)
      this.dataStream += IMAGE
      this.customBlocks.push({ startIndex: start, blockId: drawingId })
      this.drawings[drawingId] = { ...inline.drawing, drawingId }
      return
    }
    const { text, style, link } = inline
    if (text === '')
      return
    this.dataStream += text
    const end = this.dataStream.length
    if (style !== undefined && Object.keys(style).length > 0)
      this.textRuns.push({ st: start, ed: end, ts: style })
    if (link === undefined)
      return
    const last = this.customRanges.at(-1)
    if (last?.endIndex === start - 1 && last.properties?.url === link)
      last.endIndex = end - 1
    else
      this.customRanges.push({ rangeId: generateRandomId(), rangeType: HYPERLINK_RANGE_TYPE, startIndex: start, endIndex: end - 1, properties: { url: link } })
  }
}

export function buildDocFragment({ blocks, open }: PasteContent): DocFragment {
  const writer = new FragmentWriter()
  for (const [index, block] of blocks.entries()) {
    if (block.kind === 'table')
      writer.table(block)
    else
      writer.paragraph(block, !open || index < blocks.length - 1)
  }
  const { dataStream, paragraphs, sectionBreaks, textRuns, customBlocks, customRanges, tables, tableSource, drawings } = writer
  return {
    body: { dataStream, paragraphs, sectionBreaks, textRuns, customBlocks, customRanges, tables },
    tableSource,
    drawings,
    drawingsOrder: Object.keys(drawings),
  }
}

/** 片段的结构对不对：补上文末的段落结尾与分节符，跑 SDK 自己的检查 */
export function docFragmentSound(body: IDocumentBody): boolean {
  const end = body.dataStream.length
  return validateDocBodyStructure({
    ...body,
    dataStream: `${body.dataStream}${PARAGRAPH}${SECTION_BREAK}`,
    paragraphs: [...(body.paragraphs ?? []), { startIndex: end, paragraphId: createParagraphId(new Set((body.paragraphs ?? []).map(item => item.paragraphId))) }],
    sectionBreaks: [...(body.sectionBreaks ?? []), { startIndex: end + 1, sectionId: createSectionId(new Set((body.sectionBreaks ?? []).map(item => item.sectionId))) }],
  }).length === 0
}

/** 新表格的数据：每行的格子与列宽（像素）；没给的都照 SDK 新建的表格（默认的边框与内边距，行高随内容） */
export function docTableSource(rows: readonly (readonly ITableCell[])[], columns: readonly number[]): ITable {
  const source = genTableSource(rows.length, columns.length, columns.reduce((total, width) => total + width, 0))
  return {
    ...source,
    tableRows: source.tableRows.map((row, index) => ({ ...row, tableCells: row.tableCells.map((cell, column) => ({ ...cell, ...rows[index]?.[column] })) })),
    tableColumns: source.tableColumns.map((column, index) => ({ ...column, size: { ...column.size, width: { v: columns[index] ?? 0 } } })),
  }
}
