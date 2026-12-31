// DEF-173 / UR-136。真实输入和按键，只控制页面时间，让下一轮候选还没有到 300 毫秒的刷新点。
import type { Locator, Page } from '@playwright/test'
import type { RecordedWrites } from '../../support/autosave.ts'
import type { Workbook } from '../../support/sheet.ts'
import { pauseTime, recordWrites, uploadedText } from '../../support/autosave.ts'
import { createUser } from '../../support/database.ts'
import { commandMark, editorView, formulaBarText, probeCommands, probeShortcuts, probeSnapshot } from '../../support/editor-probe.ts'
import { expect, test } from '../../support/fixtures.ts'
import { pressUniverShortcut } from '../../support/keyboard.ts'
import { CONDITIONAL_FORMULA_BOX, focusedPanelBox, panelText } from '../../support/panel-editors.ts'
import { FORMULA_BAR_UNIT, formulaBarEditor, formulaBarInput } from '../../support/read-only-checks.ts'
import { loginThroughApi } from '../../support/session.ts'
import { cellOf, createSheetThroughApi, EDITOR_TEST_TIMEOUT, openAndEnterEditing, saveAndWait, savedContent, selectCell, typeInCell } from '../../support/sheet.ts'

test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

const CELL = '__INTERNAL_EDITOR__DOCS_NORMAL'
const SEARCH = 'sheet.formula-embedding-editor.search_function.'
const FORMULA = '=SUM(A1:A2)'

interface Example {
  readonly documentId: string
  readonly writes: RecordedWrites
  readonly first: Locator
  readonly pausedAt: number
}

async function checkInput(page: Page, text: string): Promise<void> {
  expect(await panelText(page, CELL)).toBe(text)
  expect(await formulaBarText(page)).toBe(text)
}

async function withCandidate(page: Page, prefix: string, name: string): Promise<Example> {
  const { documentId, writes } = await openSheet(page)
  await typeInCell(page, 'A3', prefix, false)
  const first = await expectCandidate(page, CELL, name)
  const pausedAt = await pauseTime(page)
  await checkInput(page, prefix)
  await expect(first.locator(':scope > span:first-child')).toHaveText(name)
  return { documentId, writes, first, pausedAt }
}

async function openSheet(page: Page): Promise<Pick<Example, 'documentId' | 'writes'>> {
  await page.clock.install()
  await loginThroughApi(page, await createUser('save-completion'))
  const documentId = await createSheetThroughApi(page)
  const writes = recordWrites(page, documentId)
  await openAndEnterEditing(page, documentId, 'steady')
  await typeInCell(page, 'A1', '1')
  await typeInCell(page, 'A2', '=A1*2')
  return { documentId, writes }
}

async function expectCandidate(page: Page, unit: string, name: string): Promise<Locator> {
  const first = page.locator('ul[data-u-comp="sheets-formula-editor"][data-presentation="desktop"] > li:first-child')
  await expect(first).toBeVisible()
  await expect(first.locator(':scope > span:first-child')).toHaveText(name)
  await expect.poll(async () => (await probeShortcuts(page)).map(s => s.id)).toContain(SEARCH + unit)
  return first
}

async function finishReference(page: Page): Promise<Example> {
  const example = await withCandidate(page, '=SUM(A', 'ACCRINT')
  await page.keyboard.type('1:A2)')
  await page.clock.runFor(32)
  await checkInput(page, FORMULA)
  await expect(example.first).toBeVisible()
  await expect(example.first.locator(':scope > span:first-child')).toHaveText('ACCRINT')
  return example
}

async function clickFirst(first: Locator): Promise<void> {
  // 确认点击确实到达这批候选，防止误把没点到当成拒绝了替换。
  const event = await first.evaluateHandle((li) => {
    const result = { received: false }
    li.addEventListener('click', () => {
      result.received = true
    }, { once: true })
    return result
  })
  await first.click()
  expect(await event.jsonValue()).toEqual({ received: true })
  await event.dispose()
}

async function commitAndSave(page: Page, example: Example, key: 'Enter' | 'Tab', next: string): Promise<Workbook> {
  const mark = await commandMark(page)
  await page.keyboard.press(key)
  await page.clock.runFor(48)
  expect(await page.evaluate(() => performance.now()) - example.pausedAt).toBeLessThan(300)
  const commands = (await probeCommands(page, mark)).filter(c => c.phase === 'executed').map(c => c.id)
  expect(commands.filter(id => id.startsWith(SEARCH))).toEqual([])
  expect(commands).toContain('sheet.operation.set-cell-edit-visible')
  expect(commands).toContain('sheet.command.move-selection-enter-tab')
  expect((await editorView(page)).current).toBe(next)
  expect(cellOf(JSON.parse(await probeSnapshot(page)) as Workbook, 'A3')?.f).toBe(FORMULA)
  await page.clock.resume()
  await saveAndWait(page)
  const first = JSON.parse(uploadedText(example.writes.saves[0])) as Workbook
  expect(cellOf(first, 'A3')).toMatchObject({ f: FORMULA, v: 3 })
  return (await savedContent(page, example.documentId)).snapshot
}

test.describe('US-M1-05 公式补全与第一次保存', { tag: '@test-build' }, () => {
  for (const [key, next] of [['Enter', 'A4'], ['Tab', 'B3']] as const) {
    test(`打完引用后按 ${key}，过期候选不接手，完整公式存到云端`, async ({ page }) => {
      const example = await finishReference(page)
      const saved = await commitAndSave(page, example, key, next)
      expect(cellOf(saved, 'A3')).toMatchObject({ f: FORMULA, v: 3 })
    })
  }

  test('点过期候选也不能替换引用，接着回车能提交', async ({ page }) => {
    const example = await finishReference(page)
    await clickFirst(example.first)
    await page.clock.runFor(48)
    await checkInput(page, FORMULA)
    const saved = await commitAndSave(page, example, 'Enter', 'A4')
    expect(cellOf(saved, 'A3')).toMatchObject({ f: FORMULA, v: 3 })
  })

  test('只改变选区，点击不替换，Esc 只关闭候选', async ({ page }) => {
    const { first } = await withCandidate(page, '=SUM(A', 'ACCRINT')
    await pressUniverShortcut(page, 'A')
    await page.clock.runFor(32)
    await clickFirst(first)
    await page.clock.runFor(48)
    await checkInput(page, '=SUM(A')
    await expect(first).toBeVisible()
    await page.keyboard.press('Escape')
    await page.clock.runFor(64)
    await expect(first).toBeHidden()
    await checkInput(page, '=SUM(A')
    expect(await page.evaluate(() => window.__nerveEditorProbe?.univerAPI.getActiveWorkbook().isCellEditing())).toBe(true)
    await page.keyboard.type('7')
    await page.clock.runFor(32)
    await checkInput(page, '7')
    await page.clock.resume()
  })

  test('函数前已有单元格引用，补全只改变函数部分', async ({ page }) => {
    const { documentId, writes } = await withCandidate(page, '=A1+SUM', 'SUM')
    await page.keyboard.press('Tab')
    await page.clock.runFor(64)
    await checkInput(page, '=A1+SUM(')
    await page.keyboard.type('A2)')
    await page.clock.runFor(32)
    await checkInput(page, '=A1+SUM(A2)')
    await page.keyboard.press('Enter')
    await page.clock.resume()
    await saveAndWait(page)
    const first = JSON.parse(uploadedText(writes.saves[0])) as Workbook
    expect(cellOf(first, 'A3')).toMatchObject({ f: '=A1+SUM(A2)', v: 3 })
    expect(cellOf((await savedContent(page, documentId)).snapshot, 'A3')).toMatchObject({ f: '=A1+SUM(A2)', v: 3 })
  })

  test('编辑栏里的有效候选能用回车补全，公式仍存入所选的单元格', async ({ page }) => {
    const { documentId } = await openSheet(page)
    await selectCell(page, 'A3')
    await formulaBarEditor(page).click()
    await expect(formulaBarInput(page)).toBeFocused()
    await page.keyboard.type('=SUM')
    await expectCandidate(page, FORMULA_BAR_UNIT, 'SUM')
    await pauseTime(page)
    await page.keyboard.press('Enter')
    await page.clock.runFor(64)
    expect(await formulaBarText(page)).toBe('=SUM(')
    await page.keyboard.type('A1:A2)')
    await page.keyboard.press('Enter')
    await page.clock.resume()
    await saveAndWait(page)
    expect(cellOf((await savedContent(page, documentId)).snapshot, 'A3')).toMatchObject({ f: FORMULA, v: 3 })
  })

  test('条件格式公式框里只移动光标，点旧候选不能改字或移回光标', async ({ page }) => {
    await openSheet(page)
    await CONDITIONAL_FORMULA_BOX.open(page)
    const { unitId } = await focusedPanelBox(page, CONDITIONAL_FORMULA_BOX)
    await pressUniverShortcut(page, 'A')
    await page.keyboard.type('=SUM')
    const first = await expectCandidate(page, unitId, 'SUM')
    await pauseTime(page)
    await page.keyboard.press('ArrowLeft')
    await page.clock.runFor(32)
    await clickFirst(first)
    await page.clock.runFor(64)
    expect(await panelText(page, unitId)).toBe('=SUM')
    await page.keyboard.type('B')
    await page.clock.runFor(32)
    expect(await panelText(page, unitId)).toBe('=SUBM')
    await page.clock.resume()
  })

  for (const [label, choose] of [
    ['回车', async (page: Page) => page.keyboard.press('Enter')],
    ['Tab', async (page: Page) => page.keyboard.press('Tab')],
    ['鼠标', async (_page: Page, first: Locator) => clickFirst(first)],
  ] as const) {
    test(`候选有效时用 ${label} 补全 SUM，接着输入引用并保存`, async ({ page }) => {
      const example = await withCandidate(page, '=SUM', 'SUM')
      await choose(page, example.first)
      // SDK 在补全后 30 毫秒放好光标。
      await page.clock.runFor(64)
      await checkInput(page, '=SUM(')
      await page.keyboard.type('A1:A2)')
      await page.clock.runFor(32)
      await checkInput(page, FORMULA)
      const saved = await commitAndSave(page, example, 'Enter', 'A4')
      expect(cellOf(saved, 'A3')).toMatchObject({ f: FORMULA, v: 3 })
    })
  }
})
