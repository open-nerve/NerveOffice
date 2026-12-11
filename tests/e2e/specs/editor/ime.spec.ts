// DEF-097 表格的单元格编辑器与编辑栏里的组字（M6-P3 S2 第 5 批；需求方 2026-12-11 决定在 P3 修）。它们都是 docs-ui 的内部文档编辑器，
// 与文字文档走同一个组字控制器（docs-ui 的 DocIMEInputController）：WebKit 的提交顺序（真实 Safari）下，组字之后在编辑器里撤销会按拼音的
// 长度多删字、重做插回拼音，回车之后这样的结果写进单元格（DEF-013 的 3z2rqh；S2 第 4 批的观察，三个浏览器一致）。表格编辑器页编辑时
// 装着输入法事件的归一（apps/web 的 editor/sheet-input-policy.ts），两种提交顺序的结果相同：
// - 已有“abcdef”的单元格，在单元格编辑器里、在编辑栏里，开头组字“ni hao”选定“你好”：撤销一次回到“abcdef”，重做一次是“你好abcdef”；
// - 新的单元格里键入“abcdef”、开头组字：撤销一次清空（单元格编辑器把键入与组字算作一步），重做一次是“你好abcdef”；
// - 前三种回车之后单元格里是“你好abcdef”；
// - 已有“abcdef”的单元格只选中、不进入编辑，直接组字（最常见的路径，S2 独立审查 Minor 4）：第一次 compositionupdate 打开单元格编辑器，
//   键盘打开时替换原有的内容，撤销一次清空，重做一次是“你好”，回车之后单元格里是“你好”。
// 每种情形、每种顺序一条用例，各用一份新表格。
// 驱动同文字文档（support/doc-ime.ts 的 dispatchImeGroups：向给定的隐藏输入框派发合成的事件）。编辑器里的文字经探针读编辑栏（单元格编辑器
// 里的内容同步到编辑栏）；撤销、重做按 Univer 的快捷键，等命令执行完。SDK 默认行为的对照只在文字文档上做（specs/doc-editor/ime.spec.ts
// 的 inputPolicy=off，同一个组字控制器）。用到探针：标签 @test-build
import type { Page } from '@playwright/test'
import type { CompositionOrder } from '../../../../apps/web/src/editor/testing/ime-records.ts'
import type { Workbook } from '../../support/sheet.ts'
import { createUser } from '../../support/database.ts'
import { commitGroup, composingGroups, dispatchImeGroups } from '../../support/doc-ime.ts'
import { commandMark, formulaBarText, probeSnapshot, setCellValue, waitForCommand } from '../../support/editor-probe.ts'
import { expect, test } from '../../support/fixtures.ts'
import { pressUniverShortcut } from '../../support/keyboard.ts'
import { formulaBarEditor, formulaBarInput } from '../../support/read-only-checks.ts'
import { loginThroughApi } from '../../support/session.ts'
import { cellOf, createSheetThroughApi, EDITOR_TEST_TIMEOUT, openAndEnterEditing, openCellEditor, selectCell } from '../../support/sheet.ts'

// 打开编辑器的用例：整份 spec 放宽时限（support/sheet.ts 里有实测数字与理由）
test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

/** docs-ui 给单元格编辑器与编辑栏建的隐藏输入框：`__editor_` 加编辑器的单元 id（core 的 DOCS_NORMAL_EDITOR_UNIT_ID_KEY、DOCS_FORMULA_BAR_EDITOR_UNIT_ID_KEY） */
const CELL_EDITOR_INPUT = '__editor___INTERNAL_EDITOR__DOCS_NORMAL'
const FORMULA_BAR_INPUT = '__editor___INTERNAL_EDITOR__DOCS_FORMULA_BAR'

const ORDERS: readonly CompositionOrder[] = ['chrome', 'webkit']
const ORDER_NAMES: Readonly<Record<CompositionOrder, string>> = { chrome: 'Chrome 的顺序', webkit: 'WebKit 的顺序' }

const BASE = 'abcdef'
const COMPOSED = '你好abcdef'
/** 只选中单元格、直接组字时编辑器里与回车之后的文字：键盘打开编辑器时替换原有的内容 */
const DIRECT = '你好'

/**
 * 内存里一格的文字：富文本取正文（去掉结尾的段落符与节符），否则取值；没有这一格时为 null。
 * 编辑器里撤销、重做过再回车，SDK 把这一格存成富文本（两种提交顺序一样，S2 第 4 批的观察）
 */
async function cellText(page: Page, a1: string): Promise<unknown> {
  const cell = cellOf(JSON.parse(await probeSnapshot(page)) as Workbook, a1)
  if (cell === undefined)
    return null
  const body = cell.p?.body?.dataStream
  return body === undefined ? (cell.v ?? null) : body.replace(/\r\n$/, '')
}

/** 在 inputId 的隐藏输入框里组字“ni hao”，按 order 的顺序选定“你好” */
async function compose(page: Page, inputId: string, order: CompositionOrder): Promise<void> {
  await dispatchImeGroups(page, [...composingGroups(['n', 'ni', 'ni h', 'ni ha', 'ni hao']), commitGroup(order, '你好')], { inputId })
}

/** 按 Univer 的快捷键撤销（Z）或重做（两种平台都有的 Ctrl/Cmd+Y），等命令执行完 */
async function undoOrRedo(page: Page, key: 'Z' | 'Y'): Promise<void> {
  const mark = await commandMark(page)
  await pressUniverShortcut(page, key)
  await waitForCommand(page, mark, { phase: 'executed', id: key === 'Z' ? 'univer.command.undo' : 'univer.command.redo' })
}

/**
 * 光标从末尾移到开头（单元格编辑器里 Home 不移动光标，方向键移动），在 inputId 里组字，撤销一次、重做一次；每一步之后核对编辑栏显示的文字
 */
async function composeUndoRedo(page: Page, step: { readonly inputId: string, readonly order: CompositionOrder, readonly undone: string, readonly label: string }): Promise<void> {
  for (let left = 0; left < BASE.length; left += 1)
    await page.keyboard.press('ArrowLeft')
  await compose(page, step.inputId, step.order)
  await expect.poll(async () => formulaBarText(page), { message: `${step.label}：组字提交之后` }).toBe(COMPOSED)
  await undoOrRedo(page, 'Z')
  await expect.poll(async () => formulaBarText(page), { message: `${step.label}：撤销一次之后` }).toBe(step.undone)
  await undoOrRedo(page, 'Y')
  await expect.poll(async () => formulaBarText(page), { message: `${step.label}：重做一次之后` }).toBe(COMPOSED)
}

const CELL = 'B2'

/** 已有“abcdef”的单元格（经探针写入）：双击打开单元格编辑器（光标在末尾），开头组字。组字是这次编辑的第一步 */
async function existingInCellEditor(page: Page, order: CompositionOrder): Promise<void> {
  await setCellValue(page, CELL, BASE)
  await expect.poll(async () => cellText(page, CELL)).toBe(BASE)
  await openCellEditor(page, CELL)
  await expect(page.locator(`[id="${CELL_EDITOR_INPUT}"]`)).toBeFocused()
  await expect.poll(async () => formulaBarText(page)).toBe(BASE)
  await composeUndoRedo(page, { inputId: CELL_EDITOR_INPUT, order, undone: BASE, label: `${ORDER_NAMES[order]}，单元格编辑器、已有内容` })
}

/** 已有“abcdef”的单元格：选中，点编辑栏的编辑框（点到的位置不一定在末尾，先把光标移到末尾），开头组字 */
async function existingInFormulaBar(page: Page, order: CompositionOrder): Promise<void> {
  await setCellValue(page, CELL, BASE)
  await expect.poll(async () => cellText(page, CELL)).toBe(BASE)
  await selectCell(page, CELL)
  await expect.poll(async () => formulaBarText(page)).toBe(BASE)
  await formulaBarEditor(page).click()
  await expect(formulaBarInput(page)).toBeFocused()
  for (let right = 0; right < BASE.length; right += 1)
    await page.keyboard.press('ArrowRight')
  await composeUndoRedo(page, { inputId: FORMULA_BAR_INPUT, order, undone: BASE, label: `${ORDER_NAMES[order]}，编辑栏、已有内容` })
}

/** 新的单元格：双击打开单元格编辑器，键入“abcdef”，开头组字。单元格编辑器把键入与组字算作一步 */
async function typedInCellEditor(page: Page, order: CompositionOrder): Promise<void> {
  await openCellEditor(page, CELL)
  await expect(page.locator(`[id="${CELL_EDITOR_INPUT}"]`)).toBeFocused()
  await page.keyboard.type(BASE)
  await expect.poll(async () => formulaBarText(page)).toBe(BASE)
  await composeUndoRedo(page, { inputId: CELL_EDITOR_INPUT, order, undone: '', label: `${ORDER_NAMES[order]}，单元格编辑器、键入之后` })
}

/**
 * 已有“abcdef”的单元格：只选中、不进入编辑，直接组字（S2 独立审查 Minor 4：最常见的路径）。第一次 compositionupdate 经单元格编辑器的
 * onInputBefore$ 打开它（sheets-ui 1.0.1 的 lib/es/index.js:35466-35472 的 _showEditorByKeyboard，键盘打开时替换原有的内容），组字进新打开的
 * 编辑器；归一补发的 update 再发一次 onInputBefore$ 时编辑器已经可见，不会重开（同一处的 isVisible 守卫）
 */
async function directOnSelectedCell(page: Page, order: CompositionOrder): Promise<void> {
  const label = `${ORDER_NAMES[order]}，只选中单元格、直接组字`
  await setCellValue(page, CELL, BASE)
  await expect.poll(async () => cellText(page, CELL)).toBe(BASE)
  await selectCell(page, CELL)
  await expect(page.locator(`[id="${CELL_EDITOR_INPUT}"]`)).toBeFocused()
  await expect.poll(async () => formulaBarText(page)).toBe(BASE)
  await compose(page, CELL_EDITOR_INPUT, order)
  await expect.poll(async () => formulaBarText(page), { message: `${label}：组字提交之后` }).toBe(DIRECT)
  await undoOrRedo(page, 'Z')
  await expect.poll(async () => formulaBarText(page), { message: `${label}：撤销一次之后` }).toBe('')
  await undoOrRedo(page, 'Y')
  await expect.poll(async () => formulaBarText(page), { message: `${label}：重做一次之后` }).toBe(DIRECT)
}

/** 四种情形：用例标题里的说法，在 CELL 里做到重做一次为止的步骤（之后由用例回车提交），与回车之后单元格里的文字 */
const FLOWS: readonly { readonly title: string, readonly run: (page: Page, order: CompositionOrder) => Promise<void>, readonly committed: string }[] = [
  { title: '已有“abcdef”的单元格，在单元格编辑器里开头组字“ni hao”选定“你好”：撤销一次回到“abcdef”，重做一次是“你好abcdef”', run: existingInCellEditor, committed: COMPOSED },
  { title: '已有“abcdef”的单元格，在编辑栏里开头组字“ni hao”选定“你好”：撤销一次回到“abcdef”，重做一次是“你好abcdef”', run: existingInFormulaBar, committed: COMPOSED },
  { title: '新的单元格里键入“abcdef”、开头组字“ni hao”选定“你好”：撤销一次清空（单元格编辑器把键入与组字算作一步），重做一次是“你好abcdef”', run: typedInCellEditor, committed: COMPOSED },
  { title: '已有“abcdef”的单元格只选中、不进入编辑，直接组字“ni hao”选定“你好”：编辑器随之打开、替换原有的内容，撤销一次清空，重做一次是“你好”', run: directOnSelectedCell, committed: DIRECT },
]

test.describe('DEF-097 表格的单元格编辑器与编辑栏：组字之后撤销、重做（装着输入法事件的归一）', { tag: '@test-build' }, () => {
  for (const order of ORDERS) {
    for (const flow of FLOWS) {
      test(`${ORDER_NAMES[order]}：${flow.title}；回车之后单元格里是“${flow.committed}”`, async ({ page }) => {
        await loginThroughApi(page, await createUser(`sheet-ime-${order}`, '作者'))
        await openAndEnterEditing(page, await createSheetThroughApi(page), 'steady')
        await flow.run(page, order)
        await page.keyboard.press('Enter')
        await expect.poll(async () => cellText(page, CELL), { message: '回车之后单元格里的文字' }).toBe(flow.committed)
      })
    }
  }
})
