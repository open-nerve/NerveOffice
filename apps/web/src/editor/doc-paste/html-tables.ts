// 网页里的表格（M6-P4 S6 spec §5）：把行与合并的格子摊成整齐的网格，读出列宽、底色、边框与竖直对齐。格子里的内容由调用方转换。
// 行高不读：随内容。没有写边框的用文档表格默认的边框，看得出是表格
import type { ITableCell } from '@univerjs/core'
import type { OwnStyle } from './html-style.ts'
import { cleanColor, cssPixels } from './css-values.ts'
import { isHidden, ownStyle } from './html-style.ts'

/** 列数上限（与 Word 相同）；再多的按文字粘贴，挤进一页也看不清 */
export const MAX_TABLE_COLUMNS = 63

export interface HtmlTableCell {
  /** 合并掉的格子没有 */
  readonly element: HTMLTableCellElement | undefined
  readonly data: ITableCell
}

export interface HtmlTable {
  readonly rows: readonly (readonly HtmlTableCell[])[]
  /** 列宽（像素），总宽不超过正文的宽 */
  readonly columns: readonly number[]
}

const COVERED: HtmlTableCell = { element: undefined, data: { rowSpan: 0, columnSpan: 0 } }
const EMPTY: HtmlTableCell = { element: undefined, data: {} }

/** 边框的画法：SDK 的 DashStyleType */
const DASHES: Readonly<Record<string, number>> = { solid: 1, double: 1, dotted: 2, dashed: 3 }
const SIDES = { borderTop: 'border-top', borderBottom: 'border-bottom', borderLeft: 'border-left', borderRight: 'border-right' } as const
/** SDK 的 VerticalAlignmentType；靠上是默认的 */
const VERTICAL: Readonly<Record<string, number>> = { middle: 3, center: 3, bottom: 4 }

function cellData(element: HTMLTableCellElement, style: OwnStyle, row: OwnStyle, spans: { readonly rowSpan: number, readonly columnSpan: number }): ITableCell {
  // 格子自己的透出行的底色
  const background = [style.get('background-color'), element.getAttribute('bgcolor'), row.get('background-color'), element.parentElement?.getAttribute('bgcolor')]
    .map(cleanColor)
    .find(color => color !== undefined)
  const vertical = VERTICAL[style.get('vertical-align') || (element.getAttribute('valign') ?? '').toLowerCase()]
  const borders = Object.entries(SIDES).flatMap(([side, property]) => {
    const dashStyle = DASHES[style.get(`${property}-style`)]
    const width = cssPixels(style.get(`${property}-width`), 16)
    const rgb = cleanColor(style.get(`${property}-color`))
    return dashStyle === undefined || width === undefined || width <= 0 || rgb === undefined ? [] : [[side, { color: { rgb }, width: { v: Math.max(1, Math.round(width)) }, dashStyle }]]
  })
  return {
    ...(spans.rowSpan > 1 ? { rowSpan: spans.rowSpan } : {}),
    ...(spans.columnSpan > 1 ? { columnSpan: spans.columnSpan } : {}),
    ...(background === undefined || background === '#ffffff' ? {} : { backgroundColor: { rgb: background } }),
    ...(vertical === undefined ? {} : { vAlign: vertical }),
    ...Object.fromEntries(borders) as ITableCell,
  }
}

/** 元素写明的宽（像素）；百分比不算 */
function widthOf(element: Element, style: OwnStyle): number | undefined {
  const own = style.get('width') || (element.getAttribute('width') ?? '')
  const pixels = own.endsWith('%') ? undefined : cssPixels(/^\d+(?:\.\d+)?$/.test(own) ? `${own}px` : own, 16)
  return pixels !== undefined && pixels > 0 ? pixels : undefined
}

/** 每一列写明的宽：先看 col，再看没有跨列的格子 */
function columnWidths(table: HTMLTableElement, rows: readonly (readonly HtmlTableCell[])[], columns: number): (number | undefined)[] {
  const widths: (number | undefined)[] = []
  for (const column of table.querySelectorAll<HTMLTableColElement>(':scope > colgroup > col, :scope > col')) {
    const width = widthOf(column, ownStyle(column))
    widths.push(...Array.from<number | undefined>({ length: Math.min(columns, Math.max(1, column.span)) }).fill(width))
  }
  return Array.from({ length: columns }, (_, index) => widths[index] ?? rows
    .map(row => row[index])
    .filter(cell => cell?.element !== undefined && cell.data.columnSpan === undefined)
    .map(cell => cell?.element === undefined ? undefined : widthOf(cell.element, ownStyle(cell.element)))
    .find(width => width !== undefined))
}

/** 没有写宽的列平分剩下的地方；总宽超过正文时按比例缩小 */
function fitColumns(widths: readonly (number | undefined)[], contentWidth: number): number[] {
  const known = widths.filter(width => width !== undefined)
  const used = known.reduce((total, width) => total + width, 0)
  const unknown = widths.length - known.length
  const share = unknown === 0 ? 0 : Math.max(contentWidth / widths.length / 2, (contentWidth - used) / unknown)
  const filled = widths.map(width => width ?? share)
  const total = filled.reduce((sum, width) => sum + width, 0)
  const scale = Math.min(1, contentWidth / total)
  return filled.map(width => Math.round(width * scale * 100) / 100)
}

/** 读不出行、列数超过上限时为 undefined */
export function readHtmlTable(table: HTMLTableElement, contentWidth: number): HtmlTable | undefined {
  const sources = [...table.rows].filter(row => !isHidden(row, ownStyle(row)))
  const grid: (HtmlTableCell | undefined)[][] = sources.map(() => [])
  for (const [index, source] of sources.entries()) {
    const line = grid[index] ?? []
    const rowStyle = ownStyle(source)
    let column = 0
    for (const element of source.cells) {
      const style = ownStyle(element)
      if (isHidden(element, style))
        continue
      while (line[column] !== undefined)
        column += 1
      if (column + element.colSpan > MAX_TABLE_COLUMNS)
        return undefined
      // 跨列碰上从上面跨下来的格子时到它为止
      let columnSpan = 1
      while (columnSpan < element.colSpan && line[column + columnSpan] === undefined)
        columnSpan += 1
      // rowspan 为 0 是一直到最后一行
      const rowSpan = Math.min(sources.length - index, element.rowSpan === 0 ? Number.POSITIVE_INFINITY : element.rowSpan)
      for (const row of grid.slice(index, index + rowSpan)) {
        for (let right = column; right < column + columnSpan; right += 1)
          row[right] = COVERED
      }
      line[column] = { element, data: cellData(element, style, rowStyle, { rowSpan, columnSpan }) }
      column += columnSpan
    }
  }
  const columns = Math.max(0, ...grid.map(row => row.length))
  if (columns === 0)
    return undefined
  const rows = grid.map(row => Array.from({ length: columns }, (_, index) => row[index] ?? EMPTY))
  return { rows, columns: fitColumns(columnWidths(table, rows, columns), contentWidth) }
}
