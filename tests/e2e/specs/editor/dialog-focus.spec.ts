// SDK 的对话框关上之后键盘焦点回到打开之前的元素（M6-P3 S4 spec §3.5、§5.2 第 11 条；需求方 2026-12-17 的决定，补丁 UR-048）：
// design 的 Dialog（确认框 Confirm 也经它）关上、焦点落在 body 时，还给打开之前的元素。改前 Radix 只把焦点还给触发按钮，SDK 的对话框
// 由服务打开、没有触发按钮，焦点落在 body，接着键入的字哪儿也不去。表格编辑器页的这条随文字文档的补丁一起改变（跨模块）。
// 删除工作表的确认框：工作表标签的右键菜单执行命令之前先把焦点交回表格（ui 的补丁，ADR-022），确认框打开之前焦点在表格的隐藏输入框。
import { createUser } from '../../support/database.ts'
import { expect, test } from '../../support/fixtures.ts'
import { loginThroughApi } from '../../support/session.ts'
import { appendSheet, cellOf, createSheetThroughApi, EDITOR_TEST_TIMEOUT, openAndEnterEditing, saveAndWait, savedContent, selectCell, sheetTab } from '../../support/sheet.ts'

// 打开编辑器的用例：整份 spec 放宽时限（support/sheet.ts 里有实测数字与理由）
test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

test('US-M1-05 删除工作表的确认框点“取消”之后，键盘焦点回到表格，接着键入的字进了选中的单元格（UR-048）', async ({ page }) => {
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
  await expect.poll(async () => page.evaluate(() => document.activeElement?.getAttribute('data-u-comp') ?? document.activeElement?.tagName), { message: '焦点回到表格的隐藏输入框' }).toBe('editor')

  await page.keyboard.type('x')
  await page.keyboard.press('Enter')
  await saveAndWait(page)
  const { snapshot } = await savedContent(page, documentId)
  expect(snapshot.sheetOrder, '两张表都在').toHaveLength(2)
  expect(cellOf(snapshot, 'B2', snapshot.sheetOrder[1])?.v, '键入的字进了工作表2 的 B2').toBe('x')
})
