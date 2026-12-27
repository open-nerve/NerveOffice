// 选中的格子碰到合并的格子（docs-ui 1.0.1 的 RectRange、engine-render 1.0.1 的 findNodePositionByCharIndex；平台补丁见 M6-P4 S7 spec，UR-080）。
// SDK 画的是扩大之后的范围，交给退格、剪切、复制、改格式的却是鼠标起止的两点；最后一格被合并掉的表格，从外面拖过去、全选都选不中。
// 选区服务、排版、命令、变更都是真的 SDK（testing/ 的 doc-selection、doc-layout）；真实的拖动、复制与改格式在 E2E（table-merges.spec.ts）
import type { LaidOutDoc } from '../testing/doc-layout.test-support.ts'
import type { DocSelecting } from '../testing/doc-selection.test-support.ts'
import type { DrawnTable } from '../testing/doc-table.test-support.ts'
import type { CellArea } from './table-grid.ts'
import { DOC_TABLE_TOKENS } from '@nerve-office/contracts'
import { ICommandService } from '@univerjs/core'
import { CutContentCommand, DeleteLeftCommand, DocSelectAllCommand } from '@univerjs/docs-ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { injectorOf, validateDocBodyStructure } from '../internal-api/common.ts'
import { canvasStandIn, openLaidOutDoc } from '../testing/doc-layout.test-support.ts'
import { openDocSelecting } from '../testing/doc-selection.test-support.ts'
import { caretCell, dice, drawTable, randomTable, tableDoc } from '../testing/doc-table.test-support.ts'
import { closedArea, readDocTable } from './table-grid.ts'

vi.hoisted(() => {
  // jsdom 没有 Path2D：界面包在模块求值时可能创建它
  globalThis.Path2D ??= class {} as unknown as typeof Path2D
})

/** 标题占满一行，甲占两行，庚占两列 */
const MERGED: DrawnTable = [
  ['标题', '←', '←'],
  ['甲', '乙', '丙'],
  ['↑', '丁', '戊'],
  ['己', '庚', '←'],
]
/** 最后一格被六盖住 */
const LAST_COVERED: DrawnTable = [
  ['一', '二', '三'],
  ['四', '五', '六'],
  ['七', '八', '↑'],
]
/** 最后一行的第一格被四盖住 */
const FIRST_COVERED: DrawnTable = [
  ['一', '二', '三'],
  ['四', '五', '六'],
  ['↑', '七', '八'],
]

const cleanups: (() => void)[] = []
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => canvasStandIn())
})
afterEach(() => {
  for (const cleanup of cleanups.splice(0).toReversed())
    cleanup()
  vi.restoreAllMocks()
})

interface Opened {
  readonly doc: LaidOutDoc
  readonly selecting: DocSelecting
  /** 从一个字拖到另一个字，都在它后面按下、松手 */
  readonly drag: (from: string, to: string) => void
  /** 退格：选中了格子时 SDK 接着执行剪切的命令 */
  readonly backspace: () => Promise<void>
  readonly run: (id: string) => Promise<boolean>
}

/** 上面一段“上面”、这张表格、下面一段“下面” */
function open(table: DrawnTable): Opened {
  const doc = openLaidOutDoc(tableDoc(table))
  const commands = injectorOf(doc.univer).get(ICommandService)
  for (const command of [CutContentCommand, DeleteLeftCommand, DocSelectAllCommand])
    commands.registerCommand(command)
  const selecting = openDocSelecting(doc)
  cleanups.push(doc.dispose, selecting.dispose)
  const at = (text: string): number => {
    const found = doc.snapshot().body?.dataStream.indexOf(text) ?? -1
    if (found < 0)
      throw new Error(`正文里没有“${text}”`)
    return found + 1
  }
  const run = async (id: string): Promise<boolean> => commands.executeCommand(id)
  return {
    doc,
    selecting,
    drag: (from, to) => selecting.drag(at(from), at(to)),
    run,
    backspace: async () => {
      await run(DeleteLeftCommand.id)
      // 光标随变更放好在下一个微任务里
      await Promise.resolve()
    },
  }
}

describe('交出去的是画出来的范围（补丁 UR-080，补丁之前失败）', () => {
  it.each<[string, DrawnTable, string, string, string[]]>([
    ['两行两列：每行一段，盖住的一格也算在它那一行里', MERGED, '甲', '丁', ['甲|乙', '|丁']],
    ['倒着拖，一样', MERGED, '丁', '甲', ['甲|乙', '|丁']],
    ['画出来是两整行：一段', MERGED, '甲', '丙', ['甲|乙|丙/|丁|戊']],
    ['从标题的字中间拖起', MERGED, '标', '乙', ['标题||/甲|乙|丙/|丁|戊']],
    ['碰到甲与庚，圈成三整行', MERGED, '丙', '己', ['甲|乙|丙/|丁|戊/己|庚|']],
    ['整张表格', MERGED, '标', '庚', ['标题||/甲|乙|丙/|丁|戊/己|庚|']],
  ])('%s', (_name, table, from, to, expected) => {
    const { selecting, drag } = open(table)
    drag(from, to)
    expect(selecting.cells()).toEqual(expected)
    expect(selecting.highlights(), '一块高亮').toBe(1)
    // SDK 每次重排之后按记着的选区再摆一遍：范围不变，高亮不叠在一起
    selecting.refresh()
    expect(selecting.cells(), '再摆一遍').toEqual(expected)
    expect(selecting.highlights(), '再摆一遍仍是一块高亮').toBe(1)
  })

  it.each<[string, DrawnTable, string, string, string[], string[]]>([
    ['最后一格盖住了：从上面拖到下面', LAST_COVERED, '上', '下', ['一|二|三/四|五|六/七|八|'], ['面', '下']],
    ['最后一格盖住了：从格子里拖到下面', LAST_COVERED, '四', '下', ['四|五|六/七|八|'], ['下']],
    ['最后一格盖住了：从下面拖到格子里', LAST_COVERED, '下', '七', ['四|五|六/七|八|'], ['下']],
    ['最后一行的第一格盖住了：从这一行拖到下面，上一行一起圈进来', FIRST_COVERED, '七', '下', ['四|五|六/|七|八'], ['下']],
    ['最后一格盖住了：从上面拖到最后一行', LAST_COVERED, '上', '八', ['一|二|三/四|五|六/七|八|'], ['面']],
  ])('%s', (_name, table, from, to, cells, texts) => {
    const { selecting, drag } = open(table)
    drag(from, to)
    expect(selecting.cells()).toEqual(cells)
    expect(selecting.texts().map(text => text.replaceAll('\r', ''))).toEqual(texts)
    expect(selecting.highlights()).toBe(1)
  })

  it('最后一格盖住了：光标在格子里全选，先选中整张表格，再按一次是整篇', async () => {
    const { selecting, drag, run } = open(LAST_COVERED)
    drag('五', '五')
    await run(DocSelectAllCommand.id)
    expect(selecting.cells()).toEqual(['一|二|三/四|五|六/七|八|'])
    expect(selecting.texts()).toEqual([])
    await run(DocSelectAllCommand.id)
    expect(selecting.cells()).toEqual(['一|二|三/四|五|六/七|八|'])
    expect(selecting.texts()).toEqual(['上面', '下面'])
  })
})

describe('没有碰到合并的格子：照旧（回归）', () => {
  it('两行两列：每行一段、各一块高亮', () => {
    const { selecting, drag } = open(MERGED)
    drag('乙', '戊')
    expect(selecting.cells()).toEqual(['乙|丙', '丁|戊'])
    expect(selecting.highlights()).toBe(2)
    selecting.refresh()
    expect(selecting.cells()).toEqual(['乙|丙', '丁|戊'])
    expect(selecting.highlights()).toBe(2)
  })
})

describe('选中碰到合并的几格，退格（补丁 UR-080）', () => {
  it.each<[string, string, string, DrawnTable, readonly [number, number]]>([
    ['几格：清空画出来的几格，格子与合并都留着', '甲', '丁', [['标题', '←', '←'], ['', '', '丙'], ['↑', '', '戊'], ['己', '庚', '←']], [1, 0]],
    ['两整行：去掉这两行，光标放进上一行看得见的格子', '甲', '丙', [['标题', '←', '←'], ['己', '庚', '←']], [0, 0]],
    ['从第一行起的三整行', '标', '乙', [['己', '庚', '←']], [0, 0]],
  ])('%s', async (_name, from, to, expected, caret) => {
    const { doc, drag, backspace } = open(MERGED)
    drag(from, to)
    await backspace()
    expect(drawTable(doc.snapshot())).toEqual(expected)
    expect(caretCell(doc)).toEqual(caret)
  })

  it('整张表格连同上下的字', async () => {
    const { doc, drag, backspace } = open(LAST_COVERED)
    drag('上', '下')
    await backspace()
    expect(drawTable(doc.snapshot())).toEqual([])
    expect(doc.snapshot().body?.dataStream).toBe('上\r面\r\n')
  })
})

const TABLES = 80
/** 一条用例排几张：分开排，慢的机器上一条也不久（2026-12-27 main 的 CI #130 合在一条里超过 5 秒） */
const PER_CASE = 10
const DRAGS = 4

/** 从哪里到哪里：null 是表格外面，起点在上面、终点在下面 */
type Place = readonly [row: number, column: number] | null

/** 照画出来的范围，退格之后表格应当是什么样 */
function afterBackspace(table: DrawnTable, { top, left, bottom, right }: CellArea): string[][] {
  if (left === 0 && right === (table[0]?.length ?? 0) - 1)
    return table.filter((_, row) => row < top || row > bottom).map(row => [...row])
  return table.map((line, row) => line.map((text, column) => top <= row && row <= bottom && left <= column && column <= right && text !== '←' && text !== '↑' ? '' : text))
}

it.each(Array.from({ length: TABLES / PER_CASE }, (_, index) => index * PER_CASE + 1))(`${TABLES} 张随机合并的表格，从第 %i 张起 ${PER_CASE} 张，各拖着选中 ${DRAGS} 次再退格：清空、去掉的正好是画出来的`, async (first) => {
  const { tableStart } = DOC_TABLE_TOKENS
  for (let seed = first; seed < first + PER_CASE; seed += 1) {
    const roll = dice(seed)
    const table = randomTable(roll)
    const visible = table.flatMap((row, top) => row.flatMap((text, column) => text.startsWith('字') ? [[top, column] as const] : []))
    for (let time = 0; time < DRAGS; time += 1) {
      const pick = (): Place => roll(5) === 0 ? null : visible[roll(visible.length)] ?? null
      const [from, to] = [pick(), pick()]
      // 起止在同一格里时选中的是字
      if (from !== null && to !== null && from[0] === to[0] && from[1] === to[1])
        continue
      const { doc, selecting, backspace } = open(table)
      const { body, tableSource } = doc.snapshot()
      const source = tableSource?.t0
      const grid = body === undefined || source === undefined ? undefined : readDocTable(body.dataStream, body.dataStream.indexOf(tableStart), source)
      if (body === undefined || grid === undefined)
        throw new Error('读不出表格')
      const whole = { top: 0, left: 0, bottom: grid.rows.length - 1, right: grid.columnCount - 1 }
      const outside = from === null || to === null
      const [first, last] = [from ?? [0, 0] as const, to ?? [whole.bottom, whole.right] as const]
      const box = { top: Math.min(first[0], last[0]), left: Math.min(first[1], last[1]), bottom: Math.max(first[0], last[0]), right: Math.max(first[1], last[1]) }
      const area = closedArea(grid, outside ? { ...box, left: 0, right: whole.right } : box)
      const offsetOf = (place: Place, outer: number): number => place === null ? outer : (grid.rows[place[0]]?.cells[place[1]]?.start ?? 0) + 2
      const [start, end] = [offsetOf(from, 1), offsetOf(to, body.dataStream.length - 3)]
      const backward = roll(2) === 0
      const where = `种子 ${seed}：${JSON.stringify(table)}，${JSON.stringify(from)} 到 ${JSON.stringify(to)}${backward ? '，倒着拖' : ''}`
      if (backward)
        selecting.drag(end, start)
      else
        selecting.drag(start, end)
      if (roll(2) === 0)
        selecting.refresh()
      await backspace()
      const { body: after } = doc.snapshot()
      expect(validateDocBodyStructure(after ?? { dataStream: '' }), where).toEqual([])
      expect(drawTable(doc.snapshot()), where).toEqual(afterBackspace(table, area))
      expect(after?.dataStream.startsWith(from === null ? '上\r' : '上面\r'), where).toBe(true)
      expect(after?.dataStream.endsWith(to === null ? '面\r\n' : '下面\r\n'), where).toBe(true)
    }
  }
})
