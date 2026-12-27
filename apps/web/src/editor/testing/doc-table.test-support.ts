// 文字文档的表格样本（M6-P4 S11）：几行字画出一张表格，连同合并的格子；改过之后按同样的画法画回来比较。
// 画法：每一格写它的文字（\r 是换段）；并进左边那一格的写 ←，并进上面的写 ↑（几行几列并成一格时，下面几行都写 ↑）。
// 画回来时对不上的（盖住的格子没有写明、里面还有字，写着被盖住却没有谁盖着它，两处合并叠在一起）画成 ？
import type { IDocumentData } from '@univerjs/core'
import type { LaidOutDoc } from './doc-layout.test-support.ts'
import { DOC_TABLE_TOKENS } from '@nerve-office/contracts'
import { docOf } from './doc-layout.test-support.ts'

export type DrawnTable = readonly (readonly string[])[]

const LEFT = '←'
const UP = '↑'
const WRONG = '？'
const { tableStart, tableEnd, rowStart, rowEnd, cellStart, cellEnd } = DOC_TABLE_TOKENS
/** SDK 新建表格、插入行列时给格子里的空段落写的样式 */
const CELL_STYLE = { spaceAbove: { v: 3 }, lineSpacing: 2, spaceBelow: { v: 0 } }

/** 从 (row, column) 起，往右或往下连着几格都是 mark */
function run(table: DrawnTable, row: number, column: number, down: 0 | 1, mark: string): number {
  let length = 0
  while (table[row + down * (length + 1)]?.[column + (1 - down) * (length + 1)] === mark)
    length += 1
  return length
}

/** 上面一段、这张表格、下面一段 */
export function tableDoc(table: DrawnTable, before = '上面\r', after = '下面\r\n'): IDocumentData {
  const cells = table.map(row => row.map(text => `${cellStart}${text === LEFT || text === UP ? '' : text}\r\n${cellEnd}`).join(''))
  const data = docOf(`${before}${tableStart}${cells.map(row => `${rowStart}${row}${rowEnd}`).join('')}${tableEnd}${after}`)
  for (const [row, line] of table.entries()) {
    for (const [column, text] of line.entries()) {
      const cell = data.tableSource?.t0?.tableRows[row]?.tableCells[column]
      const covered = text === LEFT || text === UP
      const rowSpan = covered ? 0 : 1 + run(table, row, column, 1, UP)
      const columnSpan = covered ? 0 : 1 + run(table, row, column, 0, LEFT)
      if (cell !== undefined && (rowSpan !== 1 || columnSpan !== 1))
        Object.assign(cell, { rowSpan, columnSpan })
    }
  }
  const { body } = data
  for (const paragraph of body?.paragraphs ?? []) {
    if (body?.tables?.some(({ startIndex, endIndex }) => startIndex < paragraph.startIndex && paragraph.startIndex < endIndex) === true)
      paragraph.paragraphStyle = structuredClone(CELL_STYLE)
  }
  return data
}

/** 撤销之后与原来比较：SDK 撤销时给分节符换了新的 id、补上几个空的列表，这两样不算 */
export function comparable({ body, tableSource }: IDocumentData): unknown {
  const { sectionBreaks, ...rest } = body ?? {}
  return {
    tableSource,
    body: Object.fromEntries(Object.entries(rest).filter(([, value]) => !(Array.isArray(value) && value.length === 0))),
    sectionBreaks: sectionBreaks?.map(({ startIndex }) => startIndex),
  }
}

interface CellText {
  readonly start: number
  readonly end: number
  readonly text: string
}

/** 每一格的位置与文字（最后一段的结尾不算） */
export function tableCells({ body }: IDocumentData): CellText[][] {
  const { dataStream = '' } = body ?? {}
  const table = dataStream.slice(0, dataStream.indexOf(tableEnd))
  const rows: CellText[][] = []
  for (let index = dataStream.indexOf(tableStart); index < table.length; index += 1) {
    if (table.charAt(index) === rowStart) {
      rows.push([])
    }
    else if (table.charAt(index) === cellStart) {
      const end = table.indexOf(cellEnd, index)
      rows.at(-1)?.push({ start: index, end, text: table.slice(index + 1, end).replace(/\r\n$/, '') })
    }
  }
  return rows
}

/** 按同样的画法画回来；没有表格了是空的 */
export function drawTable(data: IDocumentData): string[][] {
  const cells = tableCells(data)
  const [source] = Object.values(data.tableSource ?? {})
  const spans = source?.tableRows.map(row => row.tableCells.map(({ rowSpan = 1, columnSpan = 1 }) => ({ rowSpan, columnSpan }))) ?? []
  if (spans.length !== cells.length || spans.some((row, index) => row.length !== cells[index]?.length || row.length !== source?.tableColumns.length))
    return [[WRONG]]
  const drawn = cells.map((row, line) => row.map(({ text }, column) => {
    const { rowSpan = 1, columnSpan = 1 } = spans[line]?.[column] ?? {}
    return rowSpan > 0 && columnSpan > 0 ? text : WRONG
  }))
  for (const [row, line] of spans.entries()) {
    for (const [column, { rowSpan, columnSpan }] of line.entries()) {
      for (let down = 0; down < rowSpan; down += 1) {
        for (let across = 0; across < columnSpan; across += 1) {
          if (down === 0 && across === 0)
            continue
          const covered = spans[row + down]?.[column + across]
          const target = drawn[row + down]
          if (target === undefined)
            return [[WRONG]]
          // 盖住的格子两项都写 0、里面没有字，也没有被别处盖住过
          const sound = covered?.rowSpan === 0 && covered.columnSpan === 0 && cells[row + down]?.[column + across]?.text === '' && target[column + across] === WRONG
          target[column + across] = sound ? down === 0 ? LEFT : UP : `${WRONG}${WRONG}`
        }
      }
    }
  }
  return drawn
}

/** 光标放进写着 text 的那一格，正好在它后面 */
export function caretInto(doc: LaidOutDoc, text: string): void {
  const at = doc.snapshot().body?.dataStream.indexOf(text) ?? -1
  if (at < 0)
    throw new Error(`正文里没有“${text}”`)
  doc.select(at + text.length)
}

/** 光标所在的格子 [行, 列]；不是一个光标、不在表格里时为 undefined */
export function caretCell(doc: LaidOutDoc): readonly [number, number] | undefined {
  const [[start, end] = [-1, -1]] = doc.selections()
  for (const [row, line] of tableCells(doc.snapshot()).entries()) {
    const column = line.findIndex(cell => cell.start < start && start === end && end <= cell.end - 2)
    if (column >= 0)
      return [row, column]
  }
  return undefined
}

/** 固定种子的随机数（mulberry32）：交回 0～limit-1 */
export function dice(seed: number): (limit: number) => number {
  let state = seed
  return (limit) => {
    state = (state + 0x6D2B79F5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) % limit
  }
}

/** 随机的一张表格：先填满，再随机挑几处并起来（碰到已经并过的就不并） */
export function randomTable(roll: (limit: number) => number): string[][] {
  const [rows, columns] = [1 + roll(5), 1 + roll(5)]
  const table = Array.from({ length: rows }, (_, row) => Array.from({ length: columns }, (_, column) => `字${row}${column}。`))
  for (let tries = roll(6); tries > 0; tries -= 1) {
    const [top, left] = [roll(rows), roll(columns)]
    const [bottom, right] = [Math.min(rows - 1, top + roll(3)), Math.min(columns - 1, left + roll(3))]
    const area = table.slice(top, bottom + 1).map(row => row.slice(left, right + 1))
    if (area.flat().some(text => !text.startsWith('字')) || [table[bottom + 1]?.slice(left, right + 1) ?? [], table.map(row => row[right + 1] ?? '').slice(top, bottom + 1)].flat().some(text => text === '←' || text === '↑'))
      continue
    for (let row = top; row <= bottom; row += 1) {
      for (let column = left; column <= right; column += 1) {
        const line = table[row]
        if (line !== undefined && (row !== top || column !== left))
          line[column] = row === top ? '←' : '↑'
      }
    }
  }
  return table
}
