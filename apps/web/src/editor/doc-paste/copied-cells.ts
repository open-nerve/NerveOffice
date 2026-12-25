// 从文字文档复制出去的内容（M6-P4 S6 spec §6）：
// - 选中表格里的几格（不是整张）时，SDK 按每一行拼一张小表：数据流前面加了三个表格的标记，段落与文字样式的下标跟着后移，链接、图片与分节符的
//   却没有移（docs-ui 1.0.1 的 getTableCellContentClipboardBodySlice）。复制时改对，粘贴时链接才落在原来的字上；
// - 复制成 HTML 时，SDK 把字体、颜色与地址原样拼进 style="…"、href="…"（UR-014）：字体名带引号就从那里截断，后面的样式都丢。先换成规范的写法。
// 都在复制用的副本上改，不动文档
import type { IDocumentBody, IDocumentData, ITextStyle } from '@univerjs/core'
import { DOC_TABLE_TOKENS } from '@nerve-office/contracts'
import { cleanColor, cleanFontFamily } from './css-values.ts'

const { tableStart, rowStart, cellStart } = DOC_TABLE_TOKENS
/** SDK 在几格的内容前面加的标记 */
const CELL_PREFIX = `${tableStart}${rowStart}${cellStart}`

/** 这一份是几格拼成的小表：开头是表格的标记，正文里却没有对应的表格 */
function isCellSlice({ dataStream, tables }: IDocumentBody): boolean {
  return dataStream.startsWith(CELL_PREFIX) && tables?.some(table => table.startIndex === 0) !== true
}

interface Placed { readonly startIndex: number, readonly endIndex?: number }

/** 复制的片段由 sources 的正文依次接成；几格的那些把没有移的下标补上 */
export function shiftCopiedCells(data: Partial<IDocumentData>, sources: readonly IDocumentData[]): Partial<IDocumentData> {
  const { body } = data
  if (body === undefined)
    return data
  const slices: { readonly start: number, readonly end: number }[] = []
  let start = 0
  for (const { body: source } of sources) {
    if (source === undefined)
      continue
    const end = start + source.dataStream.length
    if (isCellSlice(source))
      slices.push({ start, end })
    start = end
  }
  if (slices.length === 0)
    return data
  const shift = <T extends Placed>(items: T[] | undefined): T[] | undefined => items?.map((item) => {
    if (!slices.some(slice => item.startIndex >= slice.start && item.startIndex < slice.end))
      return item
    return { ...item, startIndex: item.startIndex + CELL_PREFIX.length, ...(item.endIndex === undefined ? {} : { endIndex: item.endIndex + CELL_PREFIX.length }) }
  })
  const { customRanges, customBlocks, sectionBreaks, ...rest } = body
  const shifted: IDocumentBody = { ...rest }
  for (const [key, items] of Object.entries({ customRanges: shift(customRanges), customBlocks: shift(customBlocks), sectionBreaks: shift(sectionBreaks) })) {
    if (items !== undefined)
      Object.assign(shifted, { [key]: items })
  }
  return { ...data, body: shifted }
}

function htmlTextStyle(style: ITextStyle | undefined): void {
  if (style === undefined)
    return
  if (style.ff !== undefined && style.ff !== null)
    style.ff = cleanFontFamily(style.ff)
  for (const color of [style.cl, style.bg]) {
    if (color?.rgb !== undefined && color.rgb !== null)
      color.rgb = cleanColor(color.rgb)
  }
}

/** 复制成 HTML 之前：样式换成规范的写法，地址里的 & 转义。data 是深拷贝，就地改 */
export function escapeCopiedHtml(data: IDocumentData): IDocumentData {
  for (const run of data.body?.textRuns ?? [])
    htmlTextStyle(run.ts)
  for (const paragraph of data.body?.paragraphs ?? [])
    htmlTextStyle(paragraph.paragraphStyle?.textStyle)
  for (const range of data.body?.customRanges ?? []) {
    if (typeof range.properties?.url === 'string')
      range.properties.url = range.properties.url.replaceAll('&', '&amp;')
  }
  for (const table of Object.values(data.tableSource ?? {})) {
    for (const cell of table.tableRows.flatMap(row => row.tableCells)) {
      for (const color of [cell.backgroundColor, cell.borderTop?.color, cell.borderBottom?.color, cell.borderLeft?.color, cell.borderRight?.color]) {
        if (color?.rgb !== undefined && color.rgb !== null)
          color.rgb = cleanColor(color.rgb)
      }
    }
  }
  return data
}
