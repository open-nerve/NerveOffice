// SDK 的对话框关上之后键盘焦点回到打开之前的元素（M6-P3 S4 spec §3.5、§5.2 第 11 条；需求方 2026-12-17 的决定，补丁 UR-048）：
// design 的 Dialog（确认框 Confirm 也经它）关上、焦点落在 body 时，还给打开之前的元素。改前 Radix 只把焦点还给触发按钮，SDK 的对话框
// 由服务打开、没有触发按钮，焦点落在 body：接着键入的字哪儿也不去，标签上的方向键也不起作用。表格编辑器页的这两条随文字文档的补丁
// 一起改变（跨模块）：
// - 数据验证“拒绝输入”的提示框：在单元格里键入、回车，SDK 先关上单元格编辑器、再校验，提示框打开之前焦点在表格的隐藏输入框（单元格
//   编辑器的），点“确定”之后回到它，接着键入就重新编辑这一格；
// - 删除工作表的确认框：工作表标签的右键菜单是 sheets-ui 自己的（SheetBarTabsContextMenu，直接执行命令、不先交回焦点；ui 的右键菜单
//   补丁管不到它，ADR-022），确认框打开之前焦点在右键点中的标签上，点“取消”之后回到这个标签，方向键照常在标签之间切换。
// - “搜索功能”（Ctrl/Cmd+Shift+P，M6-P6，DEF-111）：里面的输入框自己取走焦点，原来的补丁记不到打开之前的元素；按 Esc 关掉、用鼠标选一项之后回到表格。
import type { Workbook } from '../../support/sheet.ts'
import { sheetSnapshotFor } from '@nerve-office/contracts'
import { createDocument, createUser } from '../../support/database.ts'
import { expect, test } from '../../support/fixtures.ts'
import { featureSearchKeys } from '../../support/keyboard.ts'
import { loginThroughApi } from '../../support/session.ts'
import { appendSheet, cellOf, createSheetThroughApi, EDITOR_TEST_TIMEOUT, openAndEnterEditing, saveAndWait, savedContent, selectCell, sheetTab, typeInCell } from '../../support/sheet.ts'

// 打开编辑器的用例：整份 spec 放宽时限（support/sheet.ts 里有实测数字与理由）
test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

const FIRST_SHEET = 'sheet-1'
const C3 = { startRow: 2, endRow: 2, startColumn: 2, endColumn: 2 }

test('US-M5-04 数据验证拒绝输入的提示框点“确定”之后，键盘焦点回到表格，接着键入的有效值进了这一格（UR-048）', async ({ page }) => {
  const author = await createUser('dialog-focus-dv')
  // C3 只收 100（小数、等于），拒绝输入（errorStyle 1，同 data-validation-panel.spec.ts）
  const documentId = await createDocument(author, '拒绝输入的焦点', (unitId) => {
    const snapshot = JSON.parse(sheetSnapshotFor(unitId)) as Workbook
    snapshot.resources.find(item => item.name === 'SHEET_DATA_VALIDATION_PLUGIN')!.data = JSON.stringify({
      [FIRST_SHEET]: [{ uid: 'reject-rule', type: 'decimal', operator: 'equal', formula1: '100', allowBlank: true, errorStyle: 1, ranges: [C3] }],
    })
    return JSON.stringify(snapshot)
  })
  await loginThroughApi(page, author)
  await openAndEnterEditing(page, documentId, 'steady')

  await typeInCell(page, 'C3', '5')
  const dialog = page.getByRole('dialog', { name: '提示', exact: true })
  await expect(dialog, '5 被拒绝：提示框打开').toBeVisible()
  await dialog.getByRole('button', { name: '确定', exact: true }).click()
  await expect(dialog, '提示框关上').toHaveCount(0)
  await expect.poll(async () => page.evaluate(() => document.activeElement?.getAttribute('data-u-comp') ?? document.activeElement?.tagName), { message: '焦点回到表格的隐藏输入框' }).toBe('editor')

  await page.keyboard.type('100')
  await page.keyboard.press('Enter')
  await saveAndWait(page)
  const { snapshot } = await savedContent(page, documentId)
  expect(cellOf(snapshot, 'C3')?.v, '接着键入的 100 进了 C3').toBe(100)
})

test('US-M1-05 删除工作表的确认框点“取消”之后，键盘焦点回到右键点中的工作表标签，按 ← 切到前一张表（UR-048）', async ({ page }) => {
  await loginThroughApi(page, await createUser('dialog-focus'))
  const documentId = await createSheetThroughApi(page)
  await openAndEnterEditing(page, documentId, 'steady')
  await appendSheet(page)
  await expect(sheetTab(page, '工作表2'), '新加的表成为当前的表').toHaveAttribute('aria-selected', 'true')
  await selectCell(page, 'B2')

  await sheetTab(page, '工作表2').click({ button: 'right' })
  await page.getByRole('button', { name: '删除', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '删除工作表' })
  await dialog.getByRole('button', { name: '取消' }).click()
  await expect(dialog, '确认框关上').toHaveCount(0)
  await expect(sheetTab(page, '工作表2'), '取消：表还在').toHaveCount(1)
  await expect(sheetTab(page, '工作表2'), '焦点回到工作表2 的标签').toBeFocused()

  await page.keyboard.press('ArrowLeft')
  await expect(sheetTab(page, '工作表1'), '按 ← 切到工作表1').toHaveAttribute('aria-selected', 'true')
  await expect(sheetTab(page, '工作表1'), '焦点跟到工作表1 的标签').toBeFocused()
})

test('US-M3-02 “搜索功能”按 Esc 关掉、用鼠标选一项之后，键盘焦点回到表格，接着键入的内容进了选中的单元格（DEF-111，UR-048 的补充）', async ({ page }) => {
  await loginThroughApi(page, await createUser('dialog-focus-search'))
  const documentId = await createSheetThroughApi(page)
  await openAndEnterEditing(page, documentId, 'steady')
  const search = page.getByRole('dialog', { name: '搜索功能' })
  for (const [name, cell, text, close] of [
    ['按 Esc 关掉', 'B2', '12', async () => page.keyboard.press('Escape')],
    ['用鼠标选“粗体”', 'C3', '34', async () => search.locator('[role="option"][data-value*="/sheet.command.set-range-bold:"]').first().click()],
  ] as const) {
    await test.step(name, async () => {
      await selectCell(page, cell)
      await page.keyboard.press(await featureSearchKeys(page))
      await expect(search.getByPlaceholder(/输入功能或菜单名称/), '搜索框取得焦点').toBeFocused()
      await close()
      await expect(search).toHaveCount(0)
      await expect.poll(async () => page.evaluate(() => document.activeElement?.getAttribute('data-u-comp') ?? document.activeElement?.tagName), { message: '焦点回到表格的隐藏输入框' }).toBe('editor')
      await page.keyboard.type(text)
      await page.keyboard.press('Enter')
    })
  }
  await saveAndWait(page)
  const { snapshot } = await savedContent(page, documentId)
  expect([cellOf(snapshot, 'B2')?.v, cellOf(snapshot, 'C3')?.v], '接着键入的进了选中的单元格').toEqual([12, 34])
})
