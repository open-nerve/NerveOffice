// 表格面板里的编辑框（M6-P3 S12 的 DEF-098、S13 的 DEF-099）：公式框（sheets-formula-ui 的 FormulaEditor：条件格式的公式规则、数据验证的
// 自定义公式）与数据验证的应用范围框（RangeSelector 画的 docs-ui RichTextEditor）。它们都是 docs-ui 的内部文档编辑器，单元 id 随机：
// 打开面板、点进编辑框，从键盘焦点所在的隐藏输入框取单元 id，经公开的 Docs Facade 按单元 id 读框里的文字。读文字用到探针：调用方的用例打上 @test-build
import type { Locator, Page } from '@playwright/test'
import { DATA_VALIDATION_RANGE_INPUT, dataValidationDetail, selectDataValidationRangeText } from './data-validation.ts'
import { expect } from './fixtures.ts'
import { selectAddress } from './sheet-capabilities.ts'
import { ribbon } from './sheet.ts'

/**
 * 面板里的公式框（sheets-formula-ui 的 FormulaEditor）的隐藏输入框：单元 id 是内部编辑器的前缀加 embedding_formula_editor- 与 4 位随机串
 * （1.0.1 的 lib/es/index.js:6591）。同 capabilities-conditional.spec.ts、capabilities-rules.spec.ts 的写法
 */
export const PANEL_FORMULA_INPUT = '[data-u-comp="editor"][id^="__editor___INTERNAL_EDITOR__embedding_formula_editor-"]'

/** 面板里的编辑框：名字、隐藏输入框的选择器；open 打开面板、点进编辑框（全选之前） */
export interface PanelBox {
  readonly name: string
  readonly input: string
  readonly open: (page: Page) => Promise<void>
}

/** 选中 C3，新建数据验证的规则，等详情面板出现 */
export async function openDataValidationRule(page: Page): Promise<void> {
  await selectAddress(page, 'C3')
  await (await ribbon(page, '数据')).getByRole('button', { name: '数据验证', exact: true }).click()
  await page.getByRole('menuitem', { name: '新建规则', exact: true }).click()
  await expect(dataValidationDetail(page)).toBeVisible()
}

/**
 * 条件格式的公式规则的公式框：选中 A2:A5，新建“突出显示单元格”的规则，类型选“自定义公式”，返回公式框的画布
 * （范围与公式都画在画布上，第二个可见的画布是公式框）
 */
export async function conditionalFormulaCanvas(page: Page): Promise<Locator> {
  const sidebar = page.getByRole('complementary', { name: '侧边栏' })
  await selectAddress(page, 'A2:A5')
  await (await ribbon(page, '数据')).getByRole('button', { name: '条件格式', exact: true }).click()
  await page.getByRole('menuitem', { name: '突出显示单元格', exact: true }).click()
  await expect(sidebar.getByRole('button', { name: '确认', exact: true })).toBeVisible()
  await sidebar.locator('[data-u-comp="select"]').first().click()
  await page.getByRole('menuitemradio', { name: '自定义公式', exact: true }).click()
  return sidebar.locator('canvas').filter({ visible: true }).nth(1)
}

export const CONDITIONAL_FORMULA_BOX: PanelBox = {
  name: '条件格式的公式规则的公式框',
  input: PANEL_FORMULA_INPUT,
  open: async (page) => {
    await (await conditionalFormulaCanvas(page)).click({ position: { x: 12, y: 8 } })
  },
}

/** 数据验证的自定义公式的公式框：新建规则（C3），类型选“自定义公式”，返回公式框的画布（第二个可见的画布） */
export async function validationFormulaCanvas(page: Page): Promise<Locator> {
  await openDataValidationRule(page)
  await dataValidationDetail(page).locator('[data-u-comp="select"]').first().click()
  await page.getByRole('menuitemradio', { name: '自定义公式', exact: true }).click()
  return dataValidationDetail(page).locator('canvas').filter({ visible: true }).nth(1)
}

export const DATA_VALIDATION_FORMULA_BOX: PanelBox = {
  name: '数据验证的自定义公式的公式框',
  input: PANEL_FORMULA_INPUT,
  open: async (page) => {
    await (await validationFormulaCanvas(page)).click({ position: { x: 12, y: 8 } })
  },
}

/**
 * 数据验证的应用范围框：新建规则（C3），同 US-M5-04 的做法选中范围框里的文字（等范围文字画出、双击、全选）。
 * SDK 1.0.1 在这里撤销、重做之后键盘焦点回到表格，范围框随即整份重写文档、清空了重做栈（DEF-099）；docs-ui 的补丁把焦点留在框里（UR-045，M6-P3 S13）
 */
export const DATA_VALIDATION_RANGE_BOX: PanelBox = {
  name: '数据验证的应用范围框',
  input: DATA_VALIDATION_RANGE_INPUT,
  open: async (page) => {
    await openDataValidationRule(page)
    await selectDataValidationRangeText(page, 'C3')
  },
}

/** 编辑框（unitId）里的文字：经公开的 Docs Facade 按单元 id 取它的文档，去掉结尾的段落与节的标记；取不到时抛错 */
export async function panelText(page: Page, unitId: string): Promise<string> {
  return page.evaluate((id) => {
    const stream = window.__nerveEditorProbe?.univerAPI.getDocument(id)?.save().body?.dataStream
    if (stream === undefined)
      throw new Error(`取不到编辑框的文档 ${id}`)
    return stream.replace(/\r\n$/, '')
  }, unitId)
}

/** 键盘焦点在面板的编辑框（box）里：交回它的隐藏输入框的 id 与单元 id（`__editor_` 之后的部分） */
export async function focusedPanelBox(page: Page, box: PanelBox): Promise<{ readonly inputId: string, readonly unitId: string }> {
  const input = page.locator(box.input)
  await expect(input).toBeFocused()
  const inputId = await input.getAttribute('id')
  if (inputId === null)
    throw new Error(`${box.name}的隐藏输入框没有 id`)
  return { inputId, unitId: inputId.slice('__editor_'.length) }
}
