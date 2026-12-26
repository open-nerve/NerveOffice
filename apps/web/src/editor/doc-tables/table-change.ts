// 增删行列要改哪几处（M6-P4 S11 spec §3）：给出正文与表格属性各改哪几处、改完光标放在哪里，不执行。规则：
// - 插在合并的范围中间的，这一处合并跟着变大，新的格子算被它盖住的；紧挨着它的边插的，不变大；
// - 删掉合并的范围的一部分时，它跟着变小；左上角的一格也删掉了的，字与格式挪到剩下的左上角，不会悄悄丢掉；
// - 删过之后，一格看得见的都没有的行一并收掉（例如一格占两行，旁边的列全删了：留着只是把这一格撑高）。这样的列留着：列宽是看得见的；
// - 新的格子照旁边那一格的边框与段落样式，底色、标题与编号不带。SDK 新建的表格里各格的样式相同，与 SDK 自己插的一样
import type { IDocumentBody, IParagraphStyle, ITableCell } from '@univerjs/core'
import type { DocBodyPatch, DocTablePatch } from '../internal-api/common.ts'
import type { CellArea, DocTableGrid, DocTableSource } from './table-grid.ts'
import { genTableSource } from '../internal-api/common-ui.ts'
import { copyDocContent, docContentIds, emptyDocCells } from '../internal-api/common.ts'
import { areaAt } from './table-grid.ts'

export interface DocTable {
  readonly grid: DocTableGrid
  readonly source: DocTableSource
  readonly body: IDocumentBody
}

export interface DocTableChange {
  readonly body: readonly DocBodyPatch[]
  readonly source: readonly DocTablePatch[]
  /** 改完光标的偏移 */
  readonly caret: number
}

/** 插在前面（上方、左方）还是后面 */
export type InsertSide = 'before' | 'after'

const COVERED = { rowSpan: 0, columnSpan: 0 } as const
/** 一个空格子在数据流里的长度：开始的标记、段落结尾、分节符、结束的标记 */
const EMPTY_CELL_LENGTH = 4

/** SDK 新建的表格里的一行、一列，每次都是新的一份 */
function blank(width = 1) {
  const { tableRows: [row], tableColumns: [column] } = genTableSource(1, 1, width)
  if (row === undefined || column === undefined)
    throw new Error('SDK 没有给出新表格的行列')
  return { row, column }
}

function newCell(like: Partial<ITableCell>): ITableCell {
  return { ...blank().row.tableCells[0], ...like }
}

/** 这一格的属性，拷一份：文档里的那一份接着还会改 */
function cellAt({ source }: DocTable, row: number, column: number): ITableCell {
  return structuredClone(source.tableRows[row]?.tableCells[column] ?? {})
}

/** 新的格子照这一格的边框；它被盖住时照盖着它的那一格 */
function bordersLike(table: DocTable, row: number, column: number): Partial<ITableCell> {
  const { top, left } = areaAt(table.grid, row, column)
  const { borderTop, borderBottom, borderLeft, borderRight } = cellAt(table, top, left)
  return Object.fromEntries(Object.entries({ borderTop, borderBottom, borderLeft, borderRight }).filter(([, border]) => border !== undefined))
}

/** 新的格子照这一格第一段的样式，标题不带 */
function paragraphLike({ grid, body }: DocTable, row: number, column: number): IParagraphStyle | undefined {
  const { top, left } = areaAt(grid, row, column)
  const start = grid.rows[top]?.cells[left]?.start ?? 0
  const { namedStyleType, headingId, ...style } = body.paragraphs?.find(paragraph => paragraph.startIndex > start)?.paragraphStyle ?? {}
  return Object.keys(style).length === 0 ? undefined : style
}

/** 合并的格子换成占这么多行、列 */
function resized(cell: ITableCell, rowSpan: number, columnSpan: number): ITableCell {
  const { rowSpan: _rows, columnSpan: _columns, ...rest } = cell
  return { ...rest, ...(rowSpan > 1 ? { rowSpan } : {}), ...(columnSpan > 1 ? { columnSpan } : {}) }
}

function replaceCell(table: DocTable, row: number, column: number, value: ITableCell): DocTablePatch {
  return { kind: 'replace', path: ['tableRows', row, 'tableCells', column], old: cellAt(table, row, column), value }
}

/** 在 beside 的上方或下方插入一行 */
export function insertDocTableRow(table: DocTable, beside: CellArea, side: InsertSide): DocTableChange {
  const { grid: { rows, columnCount, merges }, body } = table
  const row = side === 'before' ? beside.top : beside.bottom + 1
  const near = side === 'before' ? beside.top : beside.bottom
  const cut = merges.filter(({ top, bottom }) => top < row && row <= bottom)
  const columns = Array.from({ length: columnCount }, (_, column) => ({ column, covered: cut.some(({ left, right }) => left <= column && column <= right) }))
  const at = rows[row]?.start ?? (rows.at(-1)?.end ?? 0) + 1
  return {
    body: [{ at, removed: 0, inserted: emptyDocCells(docContentIds(body), columns.map(({ column }) => paragraphLike(table, near, column)), true) }],
    source: [
      ...cut.map(({ top, left, bottom, right }) => replaceCell(table, top, left, resized(cellAt(table, top, left), bottom - top + 2, right - left + 1))),
      { kind: 'insert', path: ['tableRows', row], value: { ...blank().row, tableCells: columns.map(({ column, covered }) => newCell(covered ? COVERED : bordersLike(table, near, column))) } },
    ],
    // 行开始的标记、单元格开始的标记之后
    caret: at + 2 + columns.findIndex(({ covered }) => !covered) * EMPTY_CELL_LENGTH,
  }
}

/** 在 beside 的左方或右方插入一列：宽与它旁边的一列一样，各列一起缩，表格的总宽不变（同 SDK） */
export function insertDocTableColumn(table: DocTable, beside: CellArea, side: InsertSide): DocTableChange {
  const { grid: { rows, merges }, source: { tableColumns }, body } = table
  const column = side === 'before' ? beside.left : beside.right + 1
  const near = side === 'before' ? beside.left : beside.right
  const cut = merges.filter(({ left, right }) => left < column && column <= right)
  const covered = rows.map((_, row) => cut.some(({ top, bottom }) => top <= row && row <= bottom))
  const places = rows.map(({ cells, end }) => cells[column]?.start ?? end)
  const widths = tableColumns.map(({ size }) => size.width.v)
  const width = widths.reduce((total, item) => total + item, 0)
  const added = widths[near] ?? 0
  const scaled = (value: number): number => value / (width + added) * width
  const first = covered.indexOf(false)
  const ids = docContentIds(body)
  return {
    body: places.map((at, row) => ({ at, removed: 0, inserted: emptyDocCells(ids, [paragraphLike(table, row, near)], false) })),
    source: [
      ...cut.map(({ top, left, bottom, right }) => replaceCell(table, top, left, resized(cellAt(table, top, left), bottom - top + 1, right - left + 2))),
      ...rows.map((_, row): DocTablePatch => ({ kind: 'insert', path: ['tableRows', row, 'tableCells', column], value: newCell(covered[row] === true ? COVERED : bordersLike(table, row, near)) })),
      ...widths.map((value, index): DocTablePatch => ({ kind: 'replace', path: ['tableColumns', index, 'size', 'width', 'v'], old: value, value: scaled(value) })),
      { kind: 'insert', path: ['tableColumns', column], value: blank(scaled(added)).column },
    ],
    // 上面各行也各加了一格
    caret: (places[first] ?? 0) + first * EMPTY_CELL_LENGTH + 1,
  }
}

/** 留下的行、列 */
interface Kept {
  readonly rows: readonly number[]
  readonly columns: readonly number[]
}

/** 合并的范围里还剩哪些行、列；第一行第一列的交点是剩下的左上角 */
function remaining({ rows, columns }: Kept, { top, left, bottom, right }: CellArea): Kept {
  return { rows: rows.filter(row => top <= row && row <= bottom), columns: columns.filter(column => left <= column && column <= right) }
}

/** 一格看得见的都没有的行也收掉 */
function withoutHiddenRows(grid: DocTableGrid, kept: Kept): Kept {
  return {
    ...kept,
    rows: kept.rows.filter(row => kept.columns.some((column) => {
      const left = remaining(kept, areaAt(grid, row, column))
      return left.rows[0] === row && left.columns[0] === column
    })),
  }
}

/** 删掉 area 占的几行（或几列）；一行、一列都不剩时为 undefined，由调用方去掉整张表格 */
export function removeFromDocTable(table: DocTable, area: CellArea, what: 'rows' | 'columns'): DocTableChange | undefined {
  const { grid, body } = table
  const all: Kept = { rows: [...grid.rows.keys()], columns: Array.from({ length: grid.columnCount }, (_, column) => column) }
  const kept = withoutHiddenRows(grid, what === 'rows'
    ? { ...all, rows: all.rows.filter(row => row < area.top || row > area.bottom) }
    : { ...all, columns: all.columns.filter(column => column < area.left || column > area.right) })
  if (kept.rows.length === 0 || kept.columns.length === 0)
    return undefined

  /** 挪到剩下的左上角的内容，按那一格 */
  const moved = new Map<string, IDocumentBody>()
  const ids = docContentIds(body)
  const resizes = grid.merges.flatMap((merge) => {
    const { rows, columns } = remaining(kept, merge)
    const [row] = rows
    const [column] = columns
    const whole = rows.length === merge.bottom - merge.top + 1 && columns.length === merge.right - merge.left + 1
    if (row === undefined || column === undefined || whole)
      return []
    const corner = grid.rows[merge.top]?.cells[merge.left]
    if ((row !== merge.top || column !== merge.left) && corner !== undefined)
      moved.set(`${row},${column}`, copyDocContent(body, corner.start + 1, corner.end - 1, ids))
    return [replaceCell(table, row, column, resized(cellAt(table, merge.top, merge.left), rows.length, columns.length))]
  })

  const texts = grid.rows.flatMap(({ start, end, cells }, row): DocBodyPatch[] => {
    if (!kept.rows.includes(row))
      return [{ at: start, removed: end - start + 1 }]
    return cells.flatMap((cell, column): DocBodyPatch[] => {
      if (!kept.columns.includes(column))
        return [{ at: cell.start, removed: cell.end - cell.start + 1 }]
      const inserted = moved.get(`${row},${column}`)
      // 被盖住的格子里只有一个空段落，换成挪来的
      return inserted === undefined ? [] : [{ at: cell.start + 1, removed: cell.end - cell.start - 2, inserted }]
    })
  })

  const removedRows = all.rows.filter(row => !kept.rows.includes(row)).toReversed()
  const removedColumns = all.columns.filter(column => !kept.columns.includes(column)).toReversed()
  // 光标放进顶上来的那一格；删的是最后几行、几列时放进前面的
  const nearest = (indexes: readonly number[], from: number): number => indexes.find(index => index >= from) ?? indexes.at(-1) ?? 0
  const { rows: [row = 0], columns: [column = 0] } = remaining(kept, areaAt(grid, nearest(kept.rows, area.top), nearest(kept.columns, area.left)))
  const before = grid.rows[row]?.cells[column]?.start ?? 0
  return {
    body: texts,
    source: [
      ...resizes,
      ...kept.rows.flatMap(row => removedColumns.map((column): DocTablePatch => ({ kind: 'remove', path: ['tableRows', row, 'tableCells', column] }))),
      ...removedColumns.map((column): DocTablePatch => ({ kind: 'remove', path: ['tableColumns', column] })),
      ...removedRows.map((row): DocTablePatch => ({ kind: 'remove', path: ['tableRows', row] })),
    ],
    caret: texts.filter(({ at }) => at < before).reduce((offset, { removed, inserted }) => offset - removed + (inserted?.dataStream.length ?? 0), before) + 1,
  }
}
