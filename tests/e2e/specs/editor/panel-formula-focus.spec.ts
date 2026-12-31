// DEF-174。面板刚出现时，画布已经有大小，里面的文档可能还是 0 × 0。
// 现有用例打开后就点。这里单独模拟看了一会儿再点，覆盖按下时直接点到文档的路径。
import type { Locator, Page } from '@playwright/test'
import type { Workbook } from '../../support/sheet.ts'
import { pauseTime } from '../../support/autosave.ts'
import { dataValidationDetail } from '../../support/data-validation.ts'
import { createUser } from '../../support/database.ts'
import { commitGroup, composingGroups, dispatchImeGroups } from '../../support/doc-ime.ts'
import { commandMark, formulaBarText, insertTextRecorded, nameBox, probeCommands, probeSnapshot, undoOrRedo } from '../../support/editor-probe.ts'
import { expect, test } from '../../support/fixtures.ts'
import { pressUniverShortcut } from '../../support/keyboard.ts'
import { CONDITIONAL_FORMULA_BOX, conditionalFormulaCanvas, DATA_VALIDATION_FORMULA_BOX, focusedPanelBox, openDataValidationRule, panelText, validationFormulaCanvas } from '../../support/panel-editors.ts'
import { formulaBarEditor, formulaBarInput } from '../../support/read-only-checks.ts'
import { loginThroughApi } from '../../support/session.ts'
import { committedWorkbook, selectAddress } from '../../support/sheet-capabilities.ts'
import { appendSheet, cellOf, createSheetThroughApi, EDITOR_TEST_TIMEOUT, openAndEnterEditing, openCellEditor, resourceOf, ribbon, selectCell, sheetTab } from '../../support/sheet.ts'

test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

async function openSheet(page: Page): Promise<string> {
  await loginThroughApi(page, await createUser('panel-focus', '作者'))
  const id = await createSheetThroughApi(page)
  await openAndEnterEditing(page, id, 'steady')
  return id
}

async function waitForResize(canvas: Locator): Promise<void> {
  // docs-ui 1.0.1 的 useResize 在挂载 500 毫秒后调整文档尺寸。点击前的停顿是本组的输入条件。
  await expect(canvas).toBeVisible()
  await canvas.evaluate(async () => new Promise<void>(resolve => setTimeout(resolve, 800)))
}

async function clickAfterResize(canvas: Locator): Promise<void> {
  await waitForResize(canvas)
  await canvas.click({ position: { x: 12, y: 8 }, delay: 50 })
}

async function dragOverEquals(page: Page, canvas: Locator): Promise<void> {
  await waitForResize(canvas)
  const box = await canvas.boundingBox()
  if (!box)
    throw new Error('没有找到公式框画布')
  // 从等号右侧空白拖到最左端。若松开时把选区重置成光标，输入后会多一个等号。
  await page.mouse.move(box.x + 100, box.y + 8)
  await page.mouse.down()
  await page.mouse.move(box.x + 1, box.y + 8, { steps: 8 })
  await page.mouse.up()
}

// 面板的快捷键要临时把撤销目标切到本框。只核对全局的撤销命令不足以区分正在编辑的框。
async function undoInPanel(page: Page, unitId: string, key: 'Z' | 'Y'): Promise<void> {
  const mark = await commandMark(page)
  await undoOrRedo(page, key)
  const operations = (await probeCommands(page, mark)).filter(c => c.phase === 'executed' && c.id.startsWith('sheet.operation.editor-'))
  expect(operations.map(c => c.id.startsWith(`sheet.operation.editor-${unitId}-keyboard-`))).toEqual([true])
}

async function typeOutsidePanel(page: Page, target: '名称框' | '编辑栏'): Promise<Locator> {
  if (target === '名称框') {
    const name = nameBox(page)
    await name.click()
    await name.fill('')
    await page.keyboard.type('D4')
    await expect(name).toHaveValue('D4')
    return name
  }
  await formulaBarEditor(page).click()
  const bar = formulaBarInput(page)
  await expect(bar).toBeFocused()
  await page.keyboard.type('D4')
  await expect.poll(async () => formulaBarText(page)).toBe('D4')
  return bar
}

test.describe('DEF-174 面板里的文档铺满公式框后再点击', { tag: '@test-build' }, () => {
  test('条件格式里组字后能撤销、重做，接着输入仍在公式框里', async ({ page }) => {
    await openSheet(page)
    await clickAfterResize(await conditionalFormulaCanvas(page))
    const { inputId, unitId } = await focusedPanelBox(page, CONDITIONAL_FORMULA_BOX)
    const read = async (): Promise<string> => panelText(page, unitId)
    await pressUniverShortcut(page, 'A')
    await insertTextRecorded(page, { unitId, text: 'abcdef', expected: 'abcdef', read })
    for (let i = 0; i < 6; i += 1)
      await page.keyboard.press('ArrowLeft')
    await dispatchImeGroups(page, [...composingGroups(['n', 'ni', 'ni h', 'ni ha', 'ni hao']), commitGroup('chrome', '你好')], { inputId })
    await expect.poll(read).toBe('你好abcdef')
    await undoInPanel(page, unitId, 'Z')
    await expect.poll(read).toBe('abcdef')
    await expect(page.locator(CONDITIONAL_FORMULA_BOX.input)).toBeFocused()
    await undoInPanel(page, unitId, 'Y')
    await expect.poll(read).toBe('你好abcdef')
    await expect(page.locator(CONDITIONAL_FORMULA_BOX.input)).toBeFocused()
    await pressUniverShortcut(page, 'A')
    await page.keyboard.type('=A2>1')
    await expect.poll(read).toBe('=A2>1')
  })

  test('数据验证关掉面板后，名称框确认同一地址，接着输入写进 C3', async ({ page }) => {
    const id = await openSheet(page)
    await clickAfterResize(await validationFormulaCanvas(page))
    const { unitId } = await focusedPanelBox(page, DATA_VALIDATION_FORMULA_BOX)
    await pressUniverShortcut(page, 'A')
    await page.keyboard.type('=C3>2')
    await expect.poll(async () => panelText(page, unitId)).toBe('=C3>2')
    const detail = dataValidationDetail(page)
    await detail.getByRole('button', { name: '确认', exact: true }).click()
    await expect(detail).toBeHidden()
    await page.getByRole('button', { name: '关闭侧边栏' }).click()
    expect(resourceOf(await committedWorkbook(page, id), 'SHEET_DATA_VALIDATION_PLUGIN')).toMatchObject({
      'sheet-1': [{ type: 'custom', formula1: '=C3>2' }],
    })
    await selectAddress(page, 'C3')
    await page.keyboard.type('7')
    await page.keyboard.press('Enter')
    expect(cellOf(await committedWorkbook(page, id), 'C3')?.v).toBe(7)
  })

  test('数据验证首次按下就拖选，替换原有的等号，撤销和重做都在本框', async ({ page }) => {
    await openSheet(page)
    const canvas = await validationFormulaCanvas(page)
    await dragOverEquals(page, canvas)
    const { unitId } = await focusedPanelBox(page, DATA_VALIDATION_FORMULA_BOX)
    const read = async (): Promise<string> => panelText(page, unitId)
    expect(await read()).toBe('=')
    await insertTextRecorded(page, { unitId, text: '=C3>2', expected: '=C3>2', read })
    await undoInPanel(page, unitId, 'Z')
    await expect.poll(read).toBe('=')
    await undoInPanel(page, unitId, 'Y')
    await expect.poll(read).toBe('=C3>2')
    await expect(page.locator(DATA_VALIDATION_FORMULA_BOX.input)).toBeFocused()
    await page.keyboard.type('0')
    await expect.poll(read).toBe('=C3>20')
  })

  test('数据验证的下拉菜单引用数据，切表点选后公式和焦点仍在原框', async ({ page }) => {
    await openSheet(page)
    await appendSheet(page)
    await expect(sheetTab(page, '工作表2')).toHaveAttribute('aria-selected', 'true')
    await sheetTab(page, '工作表1').click()
    await expect(sheetTab(page, '工作表1')).toHaveAttribute('aria-selected', 'true')
    await openDataValidationRule(page)
    const detail = dataValidationDetail(page)
    await detail.locator('[data-u-comp="select"]').first().click()
    await page.getByRole('menuitemradio', { name: '下拉菜单', exact: true }).click()
    await detail.getByText('引用数据', { exact: true }).click()
    await clickAfterResize(detail.locator('canvas').filter({ visible: true }).nth(1))
    const { unitId } = await focusedPanelBox(page, DATA_VALIDATION_FORMULA_BOX)
    expect(await panelText(page, unitId)).toBe('=')
    await page.keyboard.press('ArrowRight')
    await sheetTab(page, '工作表2').click()
    await expect(sheetTab(page, '工作表2')).toHaveAttribute('aria-selected', 'true')
    await selectCell(page, 'B2')
    await expect.poll(async () => panelText(page, unitId)).toBe('=工作表2!B2')
    await expect(page.locator(DATA_VALIDATION_FORMULA_BOX.input)).toBeFocused()
  })

  for (const target of ['名称框', '编辑栏'] as const) {
    test(`点在等号前能就地输入，改在${target}按撤销不能撤掉侧栏公式`, async ({ page }) => {
      await openSheet(page)
      const canvas = await validationFormulaCanvas(page)
      await waitForResize(canvas)
      await canvas.click({ position: { x: 1, y: 8 }, delay: 50 })
      const { unitId } = await focusedPanelBox(page, DATA_VALIDATION_FORMULA_BOX)
      const read = async (): Promise<string> => panelText(page, unitId)
      await insertTextRecorded(page, { unitId, text: 'x', expected: 'x=', read })
      await pressUniverShortcut(page, 'A')
      await insertTextRecorded(page, { unitId, text: '=C3>2', expected: '=C3>2', read })
      const outside = await typeOutsidePanel(page, target)
      await expect(outside).toBeFocused()
      const mark = await commandMark(page)
      await pressUniverShortcut(page, 'Z')
      await expect(outside).toBeFocused()
      expect(await read()).toBe('=C3>2')
      const panelCommands = (await probeCommands(page, mark)).filter(c => c.id.startsWith(`sheet.operation.editor-${unitId}-keyboard-`))
      expect(panelCommands).toEqual([])
    })
  }
})

// DEF-175。工作簿聚焦时，编辑栏和单元格各有自己的撤销栈。让待提交的规则横跨两次按键。
function expectRule(book: Workbook, formula1: string): void {
  expect(resourceOf(book, 'SHEET_DATA_VALIDATION_PLUGIN')).toMatchObject({
    'sheet-1': [{ type: 'custom', formula1 }],
  })
}

async function reopenRule(page: Page, id: string): Promise<Locator> {
  await clickAfterResize(await validationFormulaCanvas(page))
  const { unitId } = await focusedPanelBox(page, DATA_VALIDATION_FORMULA_BOX)
  await pressUniverShortcut(page, 'A')
  await page.keyboard.type('=C3>2')
  await expect.poll(async () => panelText(page, unitId)).toBe('=C3>2')
  const detail = dataValidationDetail(page)
  await detail.getByRole('button', { name: '确认', exact: true }).click()
  await expect(detail).toBeHidden()
  await page.getByRole('button', { name: '关闭侧边栏' }).click()
  expectRule(await committedWorkbook(page, id), '=C3>2')
  await selectAddress(page, 'C3')
  await (await ribbon(page, '数据')).getByRole('button', { name: '数据验证', exact: true }).click()
  await page.getByRole('menuitem', { name: '管理数据验证', exact: true }).click()
  await page.getByRole('complementary', { name: '侧边栏' }).getByText('C3', { exact: true }).click()
  await expect(detail).toBeVisible()
  return detail.locator('canvas').filter({ visible: true }).nth(1)
}

test.describe('DEF-175 侧栏刚改的条件不随其他输入框一起撤销', { tag: '@test-build' }, () => {
  for (const [label, focus, input] of [
    ['编辑栏', async (page: Page) => formulaBarEditor(page).click(), formulaBarInput],
    ['单元格', async (page: Page) => openCellEditor(page, 'A1'), (page: Page) => page.locator('[id="__editor___INTERNAL_EDITOR__DOCS_NORMAL"]')],
  ] as const) {
    test(`${label}撤销再重做，未到一秒的面板输入仍在，保存后读回新条件`, async ({ page }) => {
      await page.clock.install()
      const id = await openSheet(page)
      await clickAfterResize(await reopenRule(page, id))
      const { unitId } = await focusedPanelBox(page, DATA_VALIDATION_FORMULA_BOX)
      const read = async (): Promise<string> => panelText(page, unitId)
      expect(await read()).toBe('=C3>2')
      const start = await pauseTime(page)
      await pressUniverShortcut(page, 'A')
      await page.keyboard.type('=C3>5')
      await page.clock.runFor(64)
      expect(await read()).toBe('=C3>5')
      await focus(page)
      await page.clock.runFor(64)
      await expect(input(page)).toBeFocused()
      await page.keyboard.type('77')
      await page.clock.runFor(64)
      expect(await formulaBarText(page)).toBe('77')
      expectRule(JSON.parse(await probeSnapshot(page)) as Workbook, '=C3>2')
      for (const [key, text] of [['Z', ''], ['Y', '77']] as const) {
        await undoOrRedo(page, key)
        await page.clock.runFor(64)
        expect(await formulaBarText(page)).toBe(text)
        await expect(input(page)).toBeFocused()
        expect(await read()).toBe('=C3>5')
      }
      expect(await page.evaluate(() => performance.now()) - start).toBeLessThan(1000)
      expectRule(JSON.parse(await probeSnapshot(page)) as Workbook, '=C3>2')
      await page.clock.runFor(1001)
      expectRule(JSON.parse(await probeSnapshot(page)) as Workbook, '=C3>5')
      await page.clock.resume()
      await page.keyboard.press('Escape')
      expectRule(await committedWorkbook(page, id), '=C3>5')
    })
  }
})
