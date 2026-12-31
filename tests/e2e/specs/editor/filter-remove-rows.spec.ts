// US-M5-03 筛选着删除几行（M6-P6，UR-098、UR-099）：只删看得见的。筛掉的行留着，它们上面的批注、数据验证、条件格式、合并与图片一样不少；下面各行的
// 跟着自己那一行；冻结的行数只减去真正删掉的。撤销一次全部回来，改过的行高也回到原来的行上；保存重开一致。原来 SDK 告诉各个插件整段都删了，留下来的行上的东西悄悄没了。
// 用到探针（只在测试构建里）：标签 @test-build
import type { Page } from '@playwright/test'
import { cellRect, probeSnapshot, runFacade, setCellValue } from '../../support/editor-probe.ts'
import { expect, test } from '../../support/fixtures.ts'
import { drawingsIn, prepareImageDocument } from '../../support/image-editor.ts'
import { canvasOrigin } from '../../support/read-only-checks.ts'
import { EDITOR_TEST_TIMEOUT, openAndEnterEditing, reloadAndEnterEditing, resourceOf, saveAndWait } from '../../support/sheet.ts'

// 打开编辑器的用例：整份 spec 放宽时限（support/sheet.ts 里有实测数字与理由）
test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

/** 第 5～7 行要筛掉。第 6 行（筛掉、留着的）与第 13 行（在删掉的几行下面）上各有一样东西 */
const CATEGORIES = ['类别', '甲', '甲', '甲', '乙', '乙', '乙', '甲', '甲', '甲', '甲', '甲', '甲', '甲']
const MARKED = [6, 13]
/** 这一行的行高改过；它与第 8 行（样本里行高 80）都在删掉的一段里，隔着两行 */
const TALL = { row: 11, height: 33 }
/** 冻结上面几行：删掉的一段里，第 4 行是冻结的，第 5 行冻结着、又筛掉了 */
const FROZEN = 5

type Book = Parameters<typeof resourceOf>[0]

async function command(page: Page, id: string, params: object = {}): Promise<void> {
  expect(await page.evaluate(async ([name, given]) => {
    const workbook = window.__nerveEditorProbe?.univerAPI.getActiveWorkbook()
    return window.__nerveEditorProbe?.univerAPI.executeCommand(name, { unitId: workbook?.getId(), subUnitId: workbook?.getActiveSheet().getSheetId(), ...given })
  }, [id, params] as const), id).toBe(true)
}

/** 在第 6、13 行上放好各样东西：H 列数据验证与条件格式，I 列批注，J:K 合并，两张图片 */
async function decorate(page: Page): Promise<void> {
  for (const [index, value] of CATEGORIES.entries()) {
    await setCellValue(page, `A${index + 1}`, value)
    await setCellValue(page, `N${index + 1}`, `第${index + 1}行`)
  }
  await command(page, 'sheet.command.set-frozen', { startRow: FROZEN, startColumn: -1, ySplit: FROZEN, xSplit: 0 })
  await command(page, 'sheet.command.set-row-height', { ranges: [{ startRow: TALL.row - 1, endRow: TALL.row - 1, startColumn: 0, endColumn: 14 }], value: TALL.height })
  for (const [order, row] of MARKED.entries()) {
    const at = (startColumn: number, endColumn = startColumn) => ({ startRow: row - 1, endRow: row - 1, startColumn, endColumn })
    await command(page, 'sheet.command.addDataValidation', { rule: { uid: `数据验证-${row}`, type: 'whole', operator: 'between', formula1: '1', formula2: '9', ranges: [at(7)] } })
    await command(page, 'sheet.command.add-conditional-rule', { rule: { cfId: `条件格式-${row}`, ranges: [at(7)], stopIfTrue: false, rule: { type: 'highlightCell', subType: 'number', operator: 'greaterThan', value: 5, style: { bg: { rgb: '#ff0000' } } } } })
    await command(page, 'sheet.command.update-note', { row: row - 1, col: 8, note: { width: 100, height: 50, note: `批注-${row}`, id: `note-${row}` } })
    await command(page, 'sheet.command.add-worksheet-merge', { selections: [at(9, 10)], defaultMerge: true })
    const { startX, startY } = await cellRect(page, `C${row}`)
    const place = { from: { row: row - 1, rowOffset: 0, column: 2, columnOffset: 0 }, to: { row: row - 1, rowOffset: 16, column: 2, columnOffset: 40 } }
    const turn = { angle: 0, flipX: false, flipY: false, skewX: 0, skewY: 0 }
    const snapshot = JSON.parse(await probeSnapshot(page)) as Book
    await command(page, 'sheet.command.set-sheet-image', { drawings: [{ unitId: snapshot.id, subUnitId: 'images', drawingId: ['first', 'second'][order], transform: { left: startX, top: startY, width: 40, height: 16, ...turn }, sheetTransform: { ...place, ...turn }, axisAlignSheetTransform: { ...place, ...turn } }] })
  }
}

/** 各样东西在哪一行上（按那一行 N 列的字认），表里有哪几行，改过的行高，冻结了几行 */
async function layout(page: Page) {
  const text = await probeSnapshot(page)
  const book = JSON.parse(text) as Book
  const sheet = book.sheets.images as Book['sheets'][string] & { mergeData: { startRow: number }[], rowData: Record<string, { h?: number, ia?: number }>, freeze?: { ySplit: number } }
  const label = (row: number) => String((sheet.cellData as Record<string, Record<string, { v?: unknown }>>)[row]?.[13]?.v ?? '空行')
  const rules = (name: string) => ((resourceOf(book, name) as Record<string, { uid?: string, cfId?: string, ranges: { startRow: number }[] }[]>).images ?? []).map(({ uid, cfId, ranges }) => `${uid ?? cfId} 在${ranges.map(({ startRow }) => label(startRow)).join()}`)
  const notes = (resourceOf(book, 'SHEET_NOTE_PLUGIN') as Record<string, Record<string, Record<string, { note: string }>>>).images ?? {}
  return {
    things: [
      ...rules('SHEET_DATA_VALIDATION_PLUGIN'),
      ...rules('SHEET_CONDITIONAL_FORMATTING_PLUGIN'),
      ...Object.entries(notes).flatMap(([row, columns]) => Object.values(columns).map(({ note }) => `${note} 在${label(Number(row))}`)),
      ...sheet.mergeData.map(({ startRow }) => `合并 在${label(startRow)}`),
      ...Object.entries(drawingsIn(text)).map(([id, { sheetTransform }]) => `图片 ${id} 在${label(sheetTransform.from.row)}`),
    ].sort(),
    rows: Array.from({ length: CATEGORIES.length }, (_, row) => label(row)).filter(name => name !== '空行'),
    heights: Object.entries(sheet.rowData).filter(([, { h, ia }]) => h !== undefined && ia === 0).map(([row, { h }]) => `${label(Number(row))} ${h}`),
    frozen: sheet.freeze?.ySplit,
  }
}

/** 在行号上从 from 拖选到 to，右键点“删除选中行” */
async function removeRows(page: Page, from: number, to: number): Promise<void> {
  const { x, y } = await canvasOrigin(page)
  const middle = async (row: number) => {
    const { startY, endY } = await cellRect(page, `A${row}`)
    return { x: x + 20, y: y + (startY + endY) / 2 }
  }
  const [start, end] = [await middle(from), await middle(to)]
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(start.x, (start.y + end.y) / 2, { steps: 4 })
  await page.mouse.move(end.x, end.y, { steps: 4 })
  await page.mouse.up()
  await page.mouse.click(end.x, end.y, { button: 'right' })
  await page.getByRole('button', { name: '删除选中行', exact: true }).click()
}

test.describe('US-M5-03 筛选着删除几行', { tag: '@test-build' }, () => {
  test('US-M5-03 在行号上选中第 4～11 行、当中三行筛掉了，删除选中行：只删看得见的五行；筛掉的行上批注、数据验证、条件格式、合并、图片一样不少，下面的跟着自己那一行；撤销一次全部回来；保存重开一致', async ({ page }) => {
    const { documentId } = await prepareImageDocument(page)
    await openAndEnterEditing(page, documentId, 'steady')
    await decorate(page)
    const before = await layout(page)
    expect(before.things, '前提：各样东西都在第 6、13 行上').toHaveLength(MARKED.length * 5)
    expect(before.heights).toEqual(['第8行 80', '第11行 33'])
    expect(before.frozen).toBe(FROZEN)
    expect(await runFacade(page, ({ sheet }) => {
      const range = sheet.getRange('A1:A14') as unknown as { createFilter: () => { setColumnFilterCriteria: (column: number, criteria: object) => void } }
      range.createFilter().setColumnFilterCriteria(0, { colId: 0, filters: { filters: ['甲'] } })
    })).toEqual({})
    await expect.poll(async () => {
      const { startY, endY } = await cellRect(page, 'A6')
      return endY - startY
    }, { message: '第 6 行筛掉了' }).toBe(0)

    await removeRows(page, 4, 11)
    const removed = { things: before.things, rows: before.rows.filter(row => !['第4行', '第8行', '第9行', '第10行', '第11行'].includes(row)), heights: [], frozen: FROZEN - 1 }
    await expect.poll(async () => (await layout(page)).rows).toEqual(removed.rows)
    expect(await layout(page)).toEqual(removed)
    await command(page, 'univer.command.undo')
    expect(await layout(page), '撤销一次').toEqual(before)
    await command(page, 'univer.command.redo')
    expect(await layout(page), '重做一次').toEqual(removed)
    await saveAndWait(page)
    await reloadAndEnterEditing(page, 'steady')
    expect(await layout(page), '保存重开').toEqual(removed)
  })
})
