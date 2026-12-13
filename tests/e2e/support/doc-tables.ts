// 文字文档表格的 E2E 共用部分（M6-P3 S4 spec §5.2；specs/doc-editor/tables.spec.ts 与 slash.spec.ts）：
// - SDK 新建的空表格的 dataStream（docs-ui 1.0.1 的 genEmptyTable，lib/es/index.js:4695：每格是一个空段落加节的结尾）；
// - 插入表格的对话框（docs-ui 的 DocCreateTableOperation 经确认框打开，标题是 docs-ui.toolbar.table.insert“插入表格”；行数与列数是
//   design 的 InputNumber，输入框改了即生效）；
// - 功能区“插入”页签上的“表格”按钮（doc.menu.table）与它下拉里的“插入表格”。
import type { Locator, Page } from '@playwright/test'
import { DOC_TABLE_TOKENS } from '@nerve-office/contracts'
import { expect } from './fixtures.ts'

/** SDK 新建的 rows 行 cols 列的空表格的 dataStream */
export function emptyTableStream(rows: number, cols: number): string {
  const { tableStart, rowStart, cellStart, cellEnd, rowEnd, tableEnd } = DOC_TABLE_TOKENS
  return `${tableStart}${`${rowStart}${`${cellStart}\r\n${cellEnd}`.repeat(cols)}${rowEnd}`.repeat(rows)}${tableEnd}`
}

/** 插入表格的对话框 */
export function tableDialog(page: Page): Locator {
  return page.getByRole('dialog').filter({ hasText: '插入表格' })
}

/** 对话框里的行数与列数 */
export interface TableSize {
  readonly rows: number
  readonly cols: number
}

/** 等对话框打开；size 给出时填上行数与列数（省略时是 SDK 默认的 3 行 5 列），点“确定”，等对话框关上 */
export async function confirmTableDialog(page: Page, size?: TableSize): Promise<void> {
  const dialog = tableDialog(page)
  await expect(dialog, '插入表格的对话框打开').toBeVisible()
  if (size !== undefined) {
    const inputs = dialog.locator('input')
    await expect(inputs, '对话框里有行数与列数两个输入框').toHaveCount(2)
    await inputs.nth(0).fill(String(size.rows))
    await inputs.nth(1).fill(String(size.cols))
  }
  await dialog.getByRole('button', { name: '确定' }).click()
  await expect(dialog, '确定之后对话框关上').toHaveCount(0)
}

/** 等对话框打开，点“取消”，等对话框关上 */
export async function cancelTableDialog(page: Page): Promise<void> {
  const dialog = tableDialog(page)
  await expect(dialog, '插入表格的对话框打开').toBeVisible()
  await dialog.getByRole('button', { name: '取消' }).click()
  await expect(dialog, '取消之后对话框关上').toHaveCount(0)
}

/** 功能区的页签（“开始”“插入”） */
export function ribbonTab(page: Page, name: '开始' | '插入'): Locator {
  return page.locator('[data-u-comp="ribbon-header-menu"]').getByRole('tab').filter({ hasText: name })
}

/** 功能区“插入”页签上的“表格”按钮 */
export function ribbonTableButton(page: Page): Locator {
  return page.locator('[data-u-comp="ribbon-toolbar"] [data-u-command="doc.menu.table"]')
}

/** 切到“插入”页签，点“表格”按钮，在下拉里选“插入表格”（打开对话框） */
export async function insertTableFromRibbon(page: Page): Promise<void> {
  await ribbonTab(page, '插入').click()
  await ribbonTableButton(page).click()
  await page.getByRole('menuitem', { name: '插入表格' }).filter({ visible: true }).click()
}
