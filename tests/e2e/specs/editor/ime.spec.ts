// DEF-097 表格的单元格编辑器与编辑栏里的组字（M6-P3 S2 第 5 批；需求方 2026-12-11 决定在 P3 修）。它们都是 docs-ui 的内部文档编辑器，
// 与文字文档走同一个组字控制器（docs-ui 的 DocIMEInputController）：WebKit 的提交顺序（真实 Safari）下，组字之后在编辑器里撤销会按拼音的
// 长度多删字、重做插回拼音，回车之后这样的结果写进单元格（DEF-013 的 3z2rqh；S2 第 4 批的观察，三个浏览器一致）。表格编辑器页编辑时
// 装着输入法事件的归一（apps/web 的 editor/sheet-input-policy.ts），两种提交顺序的结果相同：
// - 已有“abcdef”的单元格，在单元格编辑器里、在编辑栏里，开头组字“ni hao”选定“你好”：撤销一次回到“abcdef”，重做一次是“你好abcdef”；
// - 新的单元格里输入“abcdef”、等它记进撤销栈，再开头组字：撤销一次回到“abcdef”，重做一次是“你好abcdef”。SDK 把连续的修改停 300 毫秒
//   才记作一步（docs 的 DocStateChangeManagerService），这期间结束的组字与之前的输入并作一步：不等的话，撤销一次的结果随机器快慢在
//   清空与“abcdef”之间变（M6-P3 S11 查明；原来写作“单元格编辑器把键入与组字算作一步”，撤销一次清空）；
// - 前三种回车之后单元格里是“你好abcdef”；
// - 已有“abcdef”的单元格只选中、不进入编辑，直接组字（最常见的路径，S2 独立审查 Minor 4）：第一次 compositionupdate 打开单元格编辑器，
//   键盘打开时替换原有的内容，撤销一次清空，重做一次是“你好”，回车之后单元格里是“你好”。
// 每种情形、每种顺序一条用例，各用一份新表格。
// DEF-098（M6-P3 S11 核对、S12 修；需求方 2026-12-12 决定在 P3 修，认全部编辑框）：面板里的编辑框也是 docs-ui 的内部文档编辑器，单元 id 随机，
// 走同一个组字控制器、同有这个缺陷（S11 改前：WebKit 的顺序撤销一次剩“ef”）。表格编辑器页的归一认全部 docs-ui 编辑框之后，同样输入“abcdef”、
// 等它记进编辑框的撤销栈，再开头组字，两种提交顺序下撤销、重做的结果相同。编辑框：公式框（sheets-formula-ui 的 FormulaEditor：条件格式的
// 公式规则、数据验证的自定义公式）与数据验证的应用范围框（RangeSelector 画的 RichTextEditor）；正文经公开的 Docs Facade 按单元 id 读。
// 驱动同文字文档（support/doc-ime.ts 的 dispatchImeGroups：向给定的隐藏输入框派发合成的事件）。编辑器里的文字经探针读编辑栏（单元格编辑器
// 里的内容同步到编辑栏）；撤销、重做按 Univer 的快捷键，等命令执行完。SDK 默认行为的对照只在文字文档上做（specs/doc-editor/ime.spec.ts
// 的 inputPolicy=off，同一个组字控制器）。用到探针：标签 @test-build
import type { Page } from '@playwright/test'
import type { CompositionOrder } from '../../../../apps/web/src/editor/testing/ime-records.ts'
import type { Workbook } from '../../support/sheet.ts'
import { clickNeedingConnection } from '../../support/connection-click.ts'
import { DATA_VALIDATION_RANGE_INPUT, dataValidationDetail, selectDataValidationRangeText } from '../../support/data-validation.ts'
import { createUser } from '../../support/database.ts'
import { commitGroup, composingGroups, dispatchImeGroups } from '../../support/doc-ime.ts'
import { commandMark, formulaBarText, probeSnapshot, setCellValue, waitForCommand } from '../../support/editor-probe.ts'
import { expect, test } from '../../support/fixtures.ts'
import { pressUniverShortcut } from '../../support/keyboard.ts'
import { formulaBarEditor, formulaBarInput } from '../../support/read-only-checks.ts'
import { loginThroughApi } from '../../support/session.ts'
import { selectAddress } from '../../support/sheet-capabilities.ts'
import { cellOf, createSheetThroughApi, EDITOR_TEST_TIMEOUT, exitEditButton, exitingStarted, openAndEnterEditing, openCellEditor, ribbon, saveStatus, selectCell, typeInCell, waitForEditorAccess } from '../../support/sheet.ts'

// 打开编辑器的用例：整份 spec 放宽时限（support/sheet.ts 里有实测数字与理由）
test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

/** docs-ui 给单元格编辑器与编辑栏建的隐藏输入框：`__editor_` 加编辑器的单元 id（core 的 DOCS_NORMAL_EDITOR_UNIT_ID_KEY、DOCS_FORMULA_BAR_EDITOR_UNIT_ID_KEY） */
const CELL_EDITOR_UNIT = '__INTERNAL_EDITOR__DOCS_NORMAL'
const CELL_EDITOR_INPUT = `__editor_${CELL_EDITOR_UNIT}`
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

/** 编辑器（unitId）的撤销栈有几条（探针的 undoFocus） */
async function undoDepth(page: Page, unitId: string): Promise<number> {
  return page.evaluate((id) => {
    const probe = window.__nerveEditorProbe
    if (probe === undefined)
      throw new Error('页面里没有编辑器的探针')
    return probe.undoFocus(id).history.undos
  }, unitId)
}

/**
 * 一次输入 BASE（Playwright 的 insertText：一次修改），等它记进编辑器（unitId）的撤销栈、比输入之前多一条：SDK 把连续的修改停 300 毫秒
 * 才记作一步（docs 的 DocStateChangeManagerService 的 DEBOUNCE_DELAY），这期间结束的组字与之前的输入并作一步。等到记进去，之后的组字单独是一步，
 * 撤销、重做的结果不随机器快慢变。read 读编辑器里的文字
 */
async function inputRecorded(page: Page, unitId: string, read: () => Promise<string>): Promise<void> {
  const before = await undoDepth(page, unitId)
  await page.keyboard.insertText(BASE)
  await expect.poll(read, { message: '输入之后编辑器里的文字' }).toBe(BASE)
  await expect.poll(async () => undoDepth(page, unitId), { message: '输入记进编辑器的撤销栈（单独一步）' }).toBe(before + 1)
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

/** 新的单元格：双击打开单元格编辑器，输入“abcdef”、等它记进撤销栈（inputRecorded），开头组字。组字单独一步 */
async function typedInCellEditor(page: Page, order: CompositionOrder): Promise<void> {
  await openCellEditor(page, CELL)
  await expect(page.locator(`[id="${CELL_EDITOR_INPUT}"]`)).toBeFocused()
  await inputRecorded(page, CELL_EDITOR_UNIT, async () => formulaBarText(page))
  await composeUndoRedo(page, { inputId: CELL_EDITOR_INPUT, order, undone: BASE, label: `${ORDER_NAMES[order]}，单元格编辑器、输入之后` })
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
  { title: '新的单元格里输入“abcdef”、等它记进撤销栈，开头组字“ni hao”选定“你好”：撤销一次回到“abcdef”，重做一次是“你好abcdef”', run: typedInCellEditor, committed: COMPOSED },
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

// 组字刚选定、补发的组字结束还没发出时就开始退出编辑（M6-P3 S10；S2 独立审查 Minor 2 的补发残留，表格编辑器页同文字文档）：编辑器先让输入策略
// 收尾——补发结束——页面才挂交互屏障。原来补发的结束被屏障拦下，单元格编辑器的 SDK 停在组字中（docs-ui 的 _isIMEInputApply）：退出没成、
// 留在编辑之后，在别的单元格键入也打不开单元格编辑器。用例让退出没成：保存的请求按断网失败，留在编辑，接着键入
test.describe('DEF-097 组字刚选定就开始退出编辑（装着输入法事件的归一）', { tag: '@test-build' }, () => {
  test('WebKit 的顺序：只选中单元格、直接组字，选定之后、补发的组字结束发出之前就开始退出，先补发、再挂屏障；退出没成（保存失败、留在编辑）之后在别的单元格键入，字照常进单元格', async ({ page }) => {
    await loginThroughApi(page, await createUser('sheet-ime-exit', '作者'))
    const documentId = await createSheetThroughApi(page)
    await openAndEnterEditing(page, documentId, 'steady')
    await selectCell(page, CELL)
    await expect(page.locator(`[id="${CELL_EDITOR_INPUT}"]`)).toBeFocused()
    const isContent = (url: URL): boolean => url.pathname === `/api/documents/${documentId}/content`
    await page.route(isContent, async route => route.request().method() === 'PUT' ? route.abort('internetdisconnected') : route.continue())
    // 组字、选定，派发完最后一个事件就在同一个任务里点“退出编辑”（只有 click，焦点不离开单元格编辑器）：这时补发的结束还没发出
    await clickNeedingConnection(page, exitEditButton(page), '退出编辑', {
      started: async () => exitingStarted(page),
      trigger: async () => dispatchImeGroups(page, [...composingGroups(['n', 'ni', 'ni h', 'ni ha', 'ni hao']), commitGroup('webkit', '你好')], { inputId: CELL_EDITOR_INPUT, thenClick: await exitEditButton(page).elementHandle() }),
    })
    await expect(saveStatus(page), '保存失败，留在编辑').toHaveText('保存失败，稍后自动重试')
    await waitForEditorAccess(page, 'edit')
    await page.unroute(isContent)
    // 退出先提交了单元格编辑（断网之后再点的一次另组了一次字，DEF-096）
    await expect.poll(async () => cellText(page, CELL), { message: '退出时先提交了单元格编辑' }).toMatch(/^(?:你好)+$/)
    await typeInCell(page, 'C3', 'x')
    await expect.poll(async () => cellText(page, 'C3'), { message: '接着在别的单元格键入，字照常进单元格（SDK 没有停在组字中）' }).toBe('x')
  })
})

// ---- DEF-098（M6-P3 S11、S12）：面板里的编辑框 ----

/**
 * 面板里的公式框（sheets-formula-ui 的 FormulaEditor）的隐藏输入框：单元 id 是内部编辑器的前缀加 embedding_formula_editor- 与 4 位随机串
 * （1.0.1 的 lib/es/index.js:6591）。同 capabilities-conditional.spec.ts、capabilities-rules.spec.ts 的写法
 */
const PANEL_FORMULA_INPUT = '[data-u-comp="editor"][id^="__editor___INTERNAL_EDITOR__embedding_formula_editor-"]'

/** 面板里的编辑框：名字、隐藏输入框的选择器；open 打开面板、点进编辑框（全选之前） */
interface PanelBox {
  readonly name: string
  readonly input: string
  readonly open: (page: Page) => Promise<void>
}

/** 两种公式框：打开面板、新建规则、类型选“自定义公式”，点进公式框（范围与公式都画在画布上，第二个可见的画布是公式框） */
const FORMULA_BOXES: readonly PanelBox[] = [
  {
    name: '条件格式的公式规则的公式框',
    input: PANEL_FORMULA_INPUT,
    open: async (page) => {
      const sidebar = page.getByRole('complementary', { name: '侧边栏' })
      await selectAddress(page, 'A2:A5')
      await (await ribbon(page, '数据')).getByRole('button', { name: '条件格式', exact: true }).click()
      await page.getByRole('menuitem', { name: '突出显示单元格', exact: true }).click()
      await expect(sidebar.getByRole('button', { name: '确认', exact: true })).toBeVisible()
      await sidebar.locator('[data-u-comp="select"]').first().click()
      await page.getByRole('menuitemradio', { name: '自定义公式', exact: true }).click()
      await sidebar.locator('canvas').filter({ visible: true }).nth(1).click({ position: { x: 12, y: 8 } })
    },
  },
  {
    name: '数据验证的自定义公式的公式框',
    input: PANEL_FORMULA_INPUT,
    open: async (page) => {
      await openDataValidationRule(page)
      await dataValidationDetail(page).locator('[data-u-comp="select"]').first().click()
      await page.getByRole('menuitemradio', { name: '自定义公式', exact: true }).click()
      await dataValidationDetail(page).locator('canvas').filter({ visible: true }).nth(1).click({ position: { x: 12, y: 8 } })
    },
  },
]

/**
 * 数据验证的应用范围框：新建规则，同 US-M5-04 的做法选中范围框里的文字（等范围文字画出、双击、全选）。
 * 只核对撤销（缺陷就在撤销这一步：按拼音的长度多删），不核对重做：SDK 1.0.1 的范围框里，撤销之后焦点回到表格，范围框的文档随即被整份重写一次
 * （doc.command-replace-snapshot），这一次记进撤销栈、清空了重做栈，之后按重做的键到了表格、没有命令；点回范围框再按，重做命令执行了也没有
 * 可重做的。不组字、只键入时一样（M6-P3 S12 的诊断，P3 实施记录 S12，DEF-099）
 */
const RANGE_BOX: PanelBox = {
  name: '数据验证的应用范围框',
  input: DATA_VALIDATION_RANGE_INPUT,
  open: async (page) => {
    await openDataValidationRule(page)
    await selectDataValidationRangeText(page, 'C3')
  },
}

/** 选中 C3，新建数据验证的规则，等详情面板出现 */
async function openDataValidationRule(page: Page): Promise<void> {
  await selectAddress(page, 'C3')
  await (await ribbon(page, '数据')).getByRole('button', { name: '数据验证', exact: true }).click()
  await page.getByRole('menuitem', { name: '新建规则', exact: true }).click()
  await expect(dataValidationDetail(page)).toBeVisible()
}

/** 编辑框（unitId）里的文字：经公开的 Docs Facade 按单元 id 取它的文档，去掉结尾的段落与节的标记；取不到时抛错 */
async function panelText(page: Page, unitId: string): Promise<string> {
  return page.evaluate((id) => {
    const stream = window.__nerveEditorProbe?.univerAPI.getDocument(id)?.save().body?.dataStream
    if (stream === undefined)
      throw new Error(`取不到编辑框的文档 ${id}`)
    return stream.replace(/\r\n$/, '')
  }, unitId)
}

/** 键盘焦点在面板的编辑框（box）里：交回它的隐藏输入框的 id 与单元 id（`__editor_` 之后的部分） */
async function focusedPanelBox(page: Page, box: PanelBox): Promise<{ readonly inputId: string, readonly unitId: string }> {
  const input = page.locator(box.input)
  await expect(input).toBeFocused()
  const inputId = await input.getAttribute('id')
  if (inputId === null)
    throw new Error(`${box.name}的隐藏输入框没有 id`)
  return { inputId, unitId: inputId.slice('__editor_'.length) }
}

/**
 * 新表格进入编辑，打开面板、点进编辑框（box），全选（原有的内容若有就换掉），输入“abcdef”、等它记进编辑框的撤销栈；光标移到开头，组字。
 * 每一步之后核对编辑框里的文字。交回读编辑框文字的办法，用例接着撤销、重做、核对
 */
async function panelComposed(page: Page, box: PanelBox, order: CompositionOrder): Promise<() => Promise<string>> {
  await loginThroughApi(page, await createUser(`panel-ime-${order}`, '作者'))
  await openAndEnterEditing(page, await createSheetThroughApi(page), 'steady')
  await box.open(page)
  const { inputId, unitId } = await focusedPanelBox(page, box)
  const text = async (): Promise<string> => panelText(page, unitId)
  await pressUniverShortcut(page, 'A')
  await inputRecorded(page, unitId, text)
  for (let left = 0; left < BASE.length; left += 1)
    await page.keyboard.press('ArrowLeft')
  await compose(page, inputId, order)
  await expect.poll(text, { message: `${ORDER_NAMES[order]}，${box.name}：组字提交之后` }).toBe(COMPOSED)
  return text
}

test.describe('DEF-098 面板里的编辑框：组字之后撤销、重做（表格编辑器页的归一认全部 docs-ui 编辑框）', { tag: '@test-build' }, () => {
  for (const order of ORDERS) {
    for (const box of FORMULA_BOXES) {
      test(`${ORDER_NAMES[order]}：${box.name}里输入“abcdef”、等它记进撤销栈，开头组字“ni hao”选定“你好”：撤销一次回到“abcdef”，重做一次是“你好abcdef”`, async ({ page }) => {
        const text = await panelComposed(page, box, order)
        await undoOrRedo(page, 'Z')
        await expect.poll(text, { message: `${ORDER_NAMES[order]}，${box.name}：撤销一次之后` }).toBe(BASE)
        await undoOrRedo(page, 'Y')
        await expect.poll(text, { message: `${ORDER_NAMES[order]}，${box.name}：重做一次之后` }).toBe(COMPOSED)
      })
    }

    test(`${ORDER_NAMES[order]}：${RANGE_BOX.name}里输入“abcdef”、等它记进撤销栈，开头组字“ni hao”选定“你好”：撤销一次回到“abcdef”（重做不核对：SDK 1.0.1 的范围框撤销之后清空重做栈）`, async ({ page }) => {
      const text = await panelComposed(page, RANGE_BOX, order)
      await undoOrRedo(page, 'Z')
      await expect.poll(text, { message: `${ORDER_NAMES[order]}，${RANGE_BOX.name}：撤销一次之后` }).toBe(BASE)
    })
  }
})
