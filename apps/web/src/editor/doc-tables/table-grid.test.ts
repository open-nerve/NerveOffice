// 从正文与属性读出表格的格子（M6-P4 S11 spec §2）：每一格的位置、合并的范围、选中的几格要圈进哪些；读不懂的表格交回 undefined，命令就什么也不做
import type { IDocumentData } from '@univerjs/core'
import type { DrawnTable } from '../testing/doc-table.test-support.ts'
import type { DocTableGrid } from './table-grid.ts'
import { DOC_TABLE_TOKENS } from '@nerve-office/contracts'
import { describe, expect, it } from 'vitest'
import { tableDoc } from '../testing/doc-table.test-support.ts'
import { areaAt, areaAtOffset, closedArea, readDocTable, visibleAreas } from './table-grid.ts'

const { tableStart, tableEnd, rowStart, cellStart, cellEnd } = DOC_TABLE_TOKENS
const DRAWN: DrawnTable = [
  ['标题', '←', '←'],
  ['甲', '乙', '丙'],
  ['↑', '丁', '戊'],
  ['己', '庚', '←'],
]

function partsOf(data: IDocumentData) {
  const source = data.tableSource?.t0
  if (data.body === undefined || source === undefined)
    throw new Error('没有表格')
  return { text: data.body.dataStream, start: data.body.dataStream.indexOf(tableStart), source }
}

function gridOf(drawn: DrawnTable): DocTableGrid {
  const { text, start, source } = partsOf(tableDoc(drawn))
  const grid = readDocTable(text, start, source)
  if (grid === undefined)
    throw new Error('读不出表格')
  return grid
}

const area = (top: number, left: number, bottom = top, right = left) => ({ top, left, bottom, right })

describe('readDocTable', () => {
  it('每一行、每一格的位置与合并的范围', () => {
    const { text } = partsOf(tableDoc(DRAWN))
    const { rows, columnCount, merges } = gridOf(DRAWN)
    expect(columnCount).toBe(3)
    expect(rows.map(({ cells }) => cells.map(({ start, end }) => text.slice(start + 1, end - 2)))).toEqual([['标题', '', ''], ['甲', '乙', '丙'], ['', '丁', '戊'], ['己', '庚', '']])
    expect(rows.every(({ start, end }) => text.charAt(start) === rowStart && text.charAt(end) === DOC_TABLE_TOKENS.rowEnd)).toBe(true)
    expect(merges).toEqual([area(0, 0, 0, 2), area(1, 0, 2, 0), area(3, 1, 3, 2)])
  })

  it('合并写得比表格还大的，收到表格的边上', () => {
    const { text, start, source } = partsOf(tableDoc([['一', '二'], ['三', '四']]))
    Object.assign(source.tableRows[1]?.tableCells[1] ?? {}, { rowSpan: 9, columnSpan: 9 })
    Object.assign(source.tableRows[0]?.tableCells[1] ?? {}, { rowSpan: 1, columnSpan: 9 })
    expect(readDocTable(text, start, source)?.merges).toEqual([area(0, 1), area(1, 1)])
  })

  it.each<[string, (parts: ReturnType<typeof partsOf>) => string]>([
    ['属性多一行', ({ text, source }) => {
      source.tableRows.push(structuredClone(source.tableRows[0] ?? { tableCells: [] } as never))
      return text
    }],
    ['属性少一列', ({ text, source }) => {
      source.tableColumns.pop()
      return text
    }],
    ['属性有一行少一格', ({ text, source }) => {
      source.tableRows[2]?.tableCells.pop()
      return text
    }],
    ['正文有一行少一格', ({ text }) => text.replace(`${cellStart}丁\r\n${cellEnd}`, '')],
    ['格子里套着另一张表格', ({ text }) => text.replace('乙', `${tableStart}${tableEnd}`)],
    ['没有结束', ({ text }) => text.replace(tableEnd, '')],
    ['一行也没有', ({ text, source }) => {
      source.tableRows.length = 0
      return `${text.slice(0, text.indexOf(rowStart))}${tableEnd}\r\n`
    }],
  ])('读不懂的交回 undefined：%s', (_name, spoil) => {
    const parts = partsOf(tableDoc(DRAWN))
    expect(readDocTable(spoil(parts), parts.start, parts.source)).toBeUndefined()
  })
})

describe('占的范围', () => {
  const grid = gridOf(DRAWN)

  it('没有合并的是它自己，被盖住的算盖着它的那一格的', () => {
    expect(areaAt(grid, 1, 1)).toEqual(area(1, 1))
    expect(areaAt(grid, 0, 2)).toEqual(area(0, 0, 0, 2))
    expect(areaAt(grid, 2, 0)).toEqual(area(1, 0, 2, 0))
  })

  it('按正文的偏移：格子里的算，格子之间的标记不算', () => {
    const [, row] = grid.rows
    const [first] = row?.cells ?? []
    expect(areaAtOffset(grid, (first?.start ?? 0) + 1)).toEqual(area(1, 0, 2, 0))
    expect(areaAtOffset(grid, first?.start ?? 0)).toBeUndefined()
    expect(areaAtOffset(grid, row?.start ?? 0)).toBeUndefined()
  })

  it('碰到合并的格子就整个圈进来，圈进来的又碰到别的也算', () => {
    expect(closedArea(grid, area(1, 1, 2, 2))).toEqual(area(1, 1, 2, 2))
    expect(closedArea(grid, area(2, 1))).toEqual(area(2, 1))
    expect(closedArea(grid, area(2, 0, 2, 1))).toEqual(area(1, 0, 2, 1))
    // 甲占第一、二行，乙占第二、三行：选中第一行就圈到第三行
    const chained = gridOf([['甲', '乙', '丙'], ['↑', '丁', '↑'], ['戊', '己', '庚'], ['↑', '辛', '壬']])
    expect(closedArea(chained, area(0, 0, 0, 2))).toEqual(area(0, 0, 1, 2))
    expect(closedArea(gridOf([['甲', '乙'], ['↑', '丙'], ['丁', '↑']]), area(0, 0, 0, 1))).toEqual(area(0, 0, 2, 1))
  })

  it('看得见的格子从左到右、从上到下', () => {
    expect(visibleAreas(grid).map(({ top, left }) => [top, left])).toEqual([[0, 0], [1, 0], [1, 1], [1, 2], [2, 1], [2, 2], [3, 0], [3, 1]])
  })
})
