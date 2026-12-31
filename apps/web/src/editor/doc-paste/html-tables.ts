// 网页里的表格（M6-P4 S6 spec §5）：把行与合并的格子摊成整齐的网格，读出列宽（table-widths.ts）、底色、边框与竖直对齐。
// 格子里的内容由调用方转换。行高不读：随内容。没有写边框的用文档表格默认的边框，看得出是表格。
// 网页的跨列常写得比实际的列多（colspan="100%" 占满一行），也常有空的行，所以先把格子放好，再只留有格子从那里开始的行与列
import type { ITableCell } from '@univerjs/core'
import { cleanColor, cssPixels } from './css-values.ts'
import { isHidden, ownBackground, ownLength, ownStyle } from './html-style.ts'
import { tableColumnWidths } from './table-widths.ts'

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
const VERTICAL: ReadonlyMap<string, number> = new Map(Object.entries({ middle: 3, center: 3, bottom: 4 }))

/** 格子外面的两层：表头或表体、行。它们写的底色与文字样式也管到格子里 */
export function aroundCell(cell: HTMLTableCellElement): readonly Element[] {
  const row = cell.closest('tr')
  return [row?.parentElement, row].filter(element => element instanceof Element)
}

/** 格子的底色：表格的、表头或表体的、行的、它自己的一层盖一层；半透明的混上下面一层的 */
function backgroundOf(cell: HTMLTableCellElement): string | undefined {
  return [cell.closest('table'), ...aroundCell(cell), cell]
    .reduce<string | undefined>((below, layer) => layer === null ? below : cleanColor(ownBackground(layer, ownStyle(layer)), below) ?? below, undefined)
}

function cellData(element: HTMLTableCellElement, spans: { readonly rowSpan: number, readonly columnSpan: number }): ITableCell {
  const style = ownStyle(element)
  const background = backgroundOf(element)
  const vertical = VERTICAL.get(style.get('vertical-align') || (element.getAttribute('valign') ?? '').toLowerCase())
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

/** 看得见的一行 */
interface VisibleRow {
  readonly element: HTMLTableRowElement
  readonly cells: readonly HTMLTableCellElement[]
}

/** 表格里看得见的行，连同各行看得见的格子；表头、表体整组藏起来的，里面的行都不要 */
export function visibleRows(table: HTMLTableElement): VisibleRow[] {
  const shown = (element: Element): boolean => !isHidden(element, ownStyle(element))
  return [...table.rows]
    .filter(row => shown(row) && (row.parentElement === null || row.parentElement === table || shown(row.parentElement)))
    .map(element => ({ element, cells: [...element.cells].filter(shown) }))
}

/** 每一行所在的一组（表头、每一个表体、表尾）到哪一行为止，不含那一行 */
function groupEnds(rows: readonly VisibleRow[]): number[] {
  const ends: number[] = []
  for (const [row, { element }] of [...rows.entries()].toReversed())
    ends[row] = element.parentElement === rows[row + 1]?.element.parentElement ? ends[row + 1] ?? rows.length : row + 1
  return ends
}

/** 一个格子放在哪里；列数是网页里写的，还没有去掉多出来的 */
interface PlacedCell {
  readonly element: HTMLTableCellElement
  readonly row: number
  readonly column: number
  readonly rowSpan: number
  readonly columnSpan: number
}

/**
 * 按 HTML 的规矩放：每一行从左往右找空着的列；跨列碰上从上面跨下来的格子时到它为止；往下跨的不出自己那一组（表头、每一个表体、表尾）。
 * 列太多时为 undefined
 */
function placeCells(rows: readonly VisibleRow[]): PlacedCell[] | undefined {
  const placed: PlacedCell[] = []
  const ends = groupEnds(rows)
  const starts = new Set<number>()
  /** 每一列从哪一行起空着 */
  const free: number[] = []
  for (const [row, { cells }] of rows.entries()) {
    const taken = (column: number): boolean => (free[column] ?? 0) > row
    let column = 0
    for (const element of cells) {
      while (taken(column))
        column += 1
      starts.add(column)
      if (starts.size > MAX_TABLE_COLUMNS)
        return undefined
      let columnSpan = 1
      while (columnSpan < element.colSpan && !taken(column + columnSpan))
        columnSpan += 1
      // rowspan 为 0 是一直到这一组的最后一行
      const rowSpan = Math.min((ends[row] ?? rows.length) - row, element.rowSpan === 0 ? Number.POSITIVE_INFINITY : element.rowSpan)
      for (let right = column; right < column + columnSpan; right += 1)
        free[right] = row + rowSpan
      placed.push({ element, row, column, rowSpan, columnSpan })
      column += columnSpan
    }
  }
  return placed
}

/** 每一列写明的宽：先看 col（网页里的几列并成一列的，加起来），再看没有跨列的格子。starts 是留下的各列在网页里从第几列开始，end 是最后一列的后面 */
function columnWidths(table: HTMLTableElement, rows: readonly (readonly HtmlTableCell[])[], starts: readonly number[], end: number): (number | undefined)[] {
  const written: number[] = []
  for (const column of table.querySelectorAll<HTMLTableColElement>(':scope > colgroup > col, :scope > col'))
    written.push(...Array.from<number>({ length: Math.max(0, Math.min(end - written.length, column.span)) }).fill(ownLength(column, ownStyle(column), 'width') ?? 0))
  return starts.map((start, index) => {
    const own = written.slice(start, starts[index + 1] ?? end).reduce((total, width) => total + width, 0)
    return own > 0
      ? own
      : rows
          .flatMap(row => row[index]?.element === undefined || row[index].data.columnSpan !== undefined ? [] : [row[index].element])
          .map(cell => ownLength(cell, ownStyle(cell), 'width'))
          .find(width => width !== undefined && width > 0)
  })
}

/** 有格子从那里开始的行（或列），从小到大 */
class Lines {
  readonly indexes: readonly number[]
  private readonly places: ReadonlyMap<number, number>

  constructor(indexes: readonly number[]) {
    this.indexes = [...new Set(indexes)].toSorted((a, b) => a - b)
    this.places = new Map(this.indexes.map((index, place) => [index, place]))
  }

  /** 网页里从 index 起的 count 行（或列），是留下的第几个、占几个 */
  span(index: number, count: number): { readonly start: number, readonly end: number } {
    const start = this.places.get(index) ?? 0
    let end = start + 1
    while ((this.indexes[end] ?? Number.POSITIVE_INFINITY) < index + count)
      end += 1
    return { start, end }
  }
}

/** 读不出行、列数超过上限时为 undefined */
export function readHtmlTable(table: HTMLTableElement, contentWidth: number): HtmlTable | undefined {
  const placed = placeCells(visibleRows(table)) ?? []
  if (placed.length === 0)
    return undefined
  // 没有一格从那里开始的行、列不算，网页里也看不见
  const lines = new Lines(placed.map(({ row }) => row))
  const columns = new Lines(placed.map(({ column }) => column))
  const rows = lines.indexes.map(() => Array.from<HtmlTableCell>({ length: columns.indexes.length }).fill(EMPTY))
  let end = 0
  for (const { element, row, column, rowSpan, columnSpan } of placed) {
    end = Math.max(end, column + columnSpan)
    const down = lines.span(row, rowSpan)
    const across = columns.span(column, columnSpan)
    const area = rows.slice(down.start, down.end)
    for (const line of area)
      line.fill(COVERED, across.start, across.end)
    area[0]?.fill({ element, data: cellData(element, { rowSpan: down.end - down.start, columnSpan: across.end - across.start }) }, across.start, across.start + 1)
  }
  return { rows, columns: tableColumnWidths(columnWidths(table, rows, columns.indexes, end), contentWidth) }
}
