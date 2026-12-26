// 文字文档表格的格子（M6-P4 S11 spec §2）：从正文的标记与表格的属性读出行、列、每一格在正文里的位置与合并的范围。纯函数。
// 合并的写法照 SDK（粘贴时写的也是这一种）：左上角的一格写着占几行几列，被它盖住的格子也在数据流里、只有一个空段落，两项都写 0
import type { ITable } from '@univerjs/core'
import { DOC_TABLE_TOKENS } from '@nerve-office/contracts'

const { tableStart, tableEnd, rowStart, rowEnd, cellStart, cellEnd } = DOC_TABLE_TOKENS

/** 一格在正文里的位置：start、end 是单元格开始、结束的标记；内容从 start + 1 起，到 end 前面的分节符为止 */
export interface DocTableCell {
  readonly start: number
  readonly end: number
}

/** 一行：start、end 是这一行开始、结束的标记 */
export interface DocTableRow {
  readonly start: number
  readonly end: number
  readonly cells: readonly DocTableCell[]
}

/** 几格围成的范围：行、列从 0 数，两头都算 */
export interface CellArea {
  readonly top: number
  readonly left: number
  readonly bottom: number
  readonly right: number
}

export interface DocTableGrid {
  readonly rows: readonly DocTableRow[]
  readonly columnCount: number
  /** 合并的格子，左上角在前 */
  readonly merges: readonly CellArea[]
}

export type DocTableSource = Pick<ITable, 'tableRows' | 'tableColumns'>

/** 读出一张表格；start 是表格开始的标记。正文与属性的行数、列数对不上时为 undefined（SDK 与平台都写不出来） */
export function readDocTable(dataStream: string, start: number, { tableRows, tableColumns }: DocTableSource): DocTableGrid | undefined {
  const rows: DocTableRow[] = []
  let row = { start, cells: [] as DocTableCell[] }
  let cell = start
  for (let index = start + 1; dataStream.charAt(index) !== tableEnd; index += 1) {
    const char = dataStream.charAt(index)
    // 没有结束，或者套着另一张表格
    if (char === '' || char === tableStart)
      return undefined
    if (char === rowStart)
      row = { start: index, cells: [] }
    else if (char === cellStart)
      cell = index
    else if (char === cellEnd)
      row.cells.push({ start: cell, end: index })
    else if (char === rowEnd)
      rows.push({ ...row, end: index })
  }
  const columnCount = tableColumns.length
  if (rows.length === 0 || columnCount === 0 || rows.length !== tableRows.length)
    return undefined
  if (rows.some(({ cells }, index) => cells.length !== columnCount || tableRows[index]?.tableCells.length !== columnCount))
    return undefined
  const merges = tableRows.flatMap(({ tableCells }, top) => tableCells.flatMap(({ rowSpan = 1, columnSpan = 1 }, left) =>
    rowSpan > 0 && columnSpan > 0 && rowSpan * columnSpan > 1
      ? [{ top, left, bottom: Math.min(rows.length, top + rowSpan) - 1, right: Math.min(columnCount, left + columnSpan) - 1 }]
      : []))
  return { rows, columnCount, merges }
}

function contains({ top, left, bottom, right }: CellArea, row: number, column: number): boolean {
  return top <= row && row <= bottom && left <= column && column <= right
}

/** 这一格占的范围：没有合并的就是它自己，被盖住的算盖着它的那一格的 */
export function areaAt({ merges }: DocTableGrid, row: number, column: number): CellArea {
  return merges.find(area => contains(area, row, column)) ?? { top: row, left: column, bottom: row, right: column }
}

/** 正文的这个偏移落在哪一格里，交回那一格占的范围 */
export function areaAtOffset(grid: DocTableGrid, offset: number): CellArea | undefined {
  for (const [row, { cells }] of grid.rows.entries()) {
    const column = cells.findIndex(({ start, end }) => start < offset && offset < end)
    if (column >= 0)
      return areaAt(grid, row, column)
  }
  return undefined
}

/** 把碰到的合并的格子整个圈进来，圈到不再变为止 */
export function closedArea(grid: DocTableGrid, area: CellArea): CellArea {
  const touched = grid.merges.filter(({ top, left, bottom, right }) => top <= area.bottom && area.top <= bottom && left <= area.right && area.left <= right)
  const closed: CellArea = {
    top: Math.min(area.top, ...touched.map(merge => merge.top)),
    left: Math.min(area.left, ...touched.map(merge => merge.left)),
    bottom: Math.max(area.bottom, ...touched.map(merge => merge.bottom)),
    right: Math.max(area.right, ...touched.map(merge => merge.right)),
  }
  const same = closed.top === area.top && closed.left === area.left && closed.bottom === area.bottom && closed.right === area.right
  return same ? area : closedArea(grid, closed)
}

/** 看得见的格子，从左到右、从上到下 */
export function visibleAreas(grid: DocTableGrid): CellArea[] {
  return grid.rows.flatMap(({ cells }, row) => cells.flatMap((_, column) => {
    const area = areaAt(grid, row, column)
    return area.top === row && area.left === column ? [area] : []
  }))
}
