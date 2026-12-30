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
// DEF-107（M6-P5 S8；需求方 2026-12-27 决定在 P5 修）：拼音打到一半、还没选词时离开编辑。SDK 在组字中就把拼音写进单元格编辑器；离开时先提交开着的
// 单元格、再捕获，不等组字结束，拼音就存进了表格。只选中有内容的单元格、直接打拼音的，第一个字母让编辑器打开、清空原有的内容，整格换成了拼音。
// 现在开始离开的那一刻（交互屏障拦下输入之前）先撤回还没选定的拼音：打好的字照常提交；整次编辑里只打过拼音的，放弃这次编辑，原有的内容不动。
// 文字文档的同一组在 specs/doc-editor/reliability.spec.ts、specs/doc-editor/ime.spec.ts。合成的组字不随失焦结束：真实的输入法在旧页失去焦点时
// 多半先把字母上屏，成了普通的文字，所以人真会碰到的是走开、在另一台设备上接手
import type { Page } from '@playwright/test'
import type { CompositionOrder } from '../../../../apps/web/src/editor/testing/ime-records.ts'
import type { TestUser } from '../../support/database.ts'
import type { PanelBox } from '../../support/panel-editors.ts'
import type { Workbook } from '../../support/sheet.ts'
import { holdSaves } from '../../support/autosave.ts'
import { clickNeedingConnection } from '../../support/connection-click.ts'
import { createUser, editLeaseEndReason, grantDocument } from '../../support/database.ts'
import { commitGroup, composeAcrossWindowSwitch, composeHalfway, composeThenLeaveInput, composingGroups, dispatchImeGroups } from '../../support/doc-ime.ts'
import { formulaBarText, insertTextRecorded, probeSnapshot, setCellValue, undoOrRedo } from '../../support/editor-probe.ts'
import { expect, test } from '../../support/fixtures.ts'
import { pressUniverShortcut } from '../../support/keyboard.ts'
import { CONDITIONAL_FORMULA_BOX, DATA_VALIDATION_FORMULA_BOX, DATA_VALIDATION_RANGE_BOX, focusedPanelBox, panelText } from '../../support/panel-editors.ts'
import { formulaBarEditor, formulaBarInput } from '../../support/read-only-checks.ts'
import { loginThroughApi } from '../../support/session.ts'
import { blockSaves, cellOf, copiedDocumentId, createSheetThroughApi, disconnectTab, EDITOR_TEST_TIMEOUT, exitEditButton, exitEditing, exitingStarted, lostNotice, openAndEnterEditing, openCellEditor, openReader, requestEditButton, requestPrompt, saveAndWait, savedContent, saveStatus, selectCell, startExitInPlace, statusRegion, takeOverHere, typeInCell, waitForEditorAccess } from '../../support/sheet.ts'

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
 * 快照里一格的文字：富文本取正文（去掉结尾的段落符与节符），否则取值；没有这一格时为 null。
 * 编辑器里撤销、重做过再回车，SDK 把这一格存成富文本（两种提交顺序一样，S2 第 4 批的观察）
 */
function textIn(workbook: Workbook, a1: string): unknown {
  const cell = cellOf(workbook, a1)
  if (cell === undefined)
    return null
  const body = cell.p?.body?.dataStream
  return body === undefined ? (cell.v ?? null) : body.replace(/\r\n$/, '')
}

/** 内存里一格的文字 */
async function cellText(page: Page, a1: string): Promise<unknown> {
  return textIn(JSON.parse(await probeSnapshot(page)) as Workbook, a1)
}

/** 在 inputId 的隐藏输入框里组字“ni hao”，按 order 的顺序选定“你好” */
async function compose(page: Page, inputId: string, order: CompositionOrder): Promise<void> {
  await dispatchImeGroups(page, [...composingGroups(['n', 'ni', 'ni h', 'ni ha', 'ni hao']), commitGroup(order, '你好')], { inputId })
}

/**
 * 一次输入 BASE，等它记进编辑器（unitId）的撤销栈（support/editor-probe.ts 的 insertTextRecorded）：SDK 把连续的修改停 300 毫秒才记作一步，
 * 这期间结束的组字与之前的输入并作一步。等到记进去，之后的组字单独是一步，撤销、重做的结果不随机器快慢变。read 读编辑器里的文字
 */
async function inputRecorded(page: Page, unitId: string, read: () => Promise<string>): Promise<void> {
  await insertTextRecorded(page, { unitId, text: BASE, expected: BASE, read })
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

/** CELL 里写上“abcdef”（经探针） */
async function fillCell(page: Page): Promise<void> {
  await setCellValue(page, CELL, BASE)
  await expect.poll(async () => cellText(page, CELL)).toBe(BASE)
}

/** 双击打开已有“abcdef”的 CELL：单元格编辑器得到焦点，光标在末尾 */
async function editInCell(page: Page): Promise<void> {
  await openCellEditor(page, CELL)
  await expect(page.locator(`[id="${CELL_EDITOR_INPUT}"]`)).toBeFocused()
  await expect.poll(async () => formulaBarText(page)).toBe(BASE)
}

/** 选中已有“abcdef”的 CELL，点编辑栏的编辑框：点到的位置不一定在末尾，把光标移到末尾 */
async function editInFormulaBar(page: Page): Promise<void> {
  await selectCell(page, CELL)
  await expect.poll(async () => formulaBarText(page)).toBe(BASE)
  await formulaBarEditor(page).click()
  await expect(formulaBarInput(page)).toBeFocused()
  for (let right = 0; right < BASE.length; right += 1)
    await page.keyboard.press('ArrowRight')
}

/** 只选中已有“abcdef”的 CELL，不进入编辑：焦点在单元格编辑器的隐藏输入框里，编辑器还没有打开 */
async function selectFilledCell(page: Page): Promise<void> {
  await selectCell(page, CELL)
  await expect(page.locator(`[id="${CELL_EDITOR_INPUT}"]`)).toBeFocused()
  await expect.poll(async () => formulaBarText(page)).toBe(BASE)
}

/** 已有“abcdef”的单元格：双击打开单元格编辑器，开头组字。组字是这次编辑的第一步 */
async function existingInCellEditor(page: Page, order: CompositionOrder): Promise<void> {
  await fillCell(page)
  await editInCell(page)
  await composeUndoRedo(page, { inputId: CELL_EDITOR_INPUT, order, undone: BASE, label: `${ORDER_NAMES[order]}，单元格编辑器、已有内容` })
}

/** 已有“abcdef”的单元格：在编辑栏里，开头组字 */
async function existingInFormulaBar(page: Page, order: CompositionOrder): Promise<void> {
  await fillCell(page)
  await editInFormulaBar(page)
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
  await fillCell(page)
  await selectFilledCell(page)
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

// ---- DEF-107（M6-P5 S8）：拼音打到一半、还没选词时离开编辑 ----

/** 打到一半的拼音：输入法里依次是这几串，SDK 把它写进单元格编辑器 */
const HALF = ['n', 'ni', 'nihao']
/** 组字之前打好的字 */
const TYPED = '已经打的'

/** 停在哪里的几种样子（CELL 里已经有“abcdef”） */
interface HalfTyped {
  readonly title: string
  /** 开始编辑，停在那里 */
  readonly stop: (page: Page) => Promise<void>
  /** 离开之后单元格里应有的文字 */
  readonly kept: string
}

/** 拼音打到一半停在那里：核对它在编辑器里、跟在 typed 后面（离开时要从这里拿掉） */
async function composeHalf(page: Page, inputId: string, typed: string): Promise<void> {
  await dispatchImeGroups(page, composingGroups(HALF), { inputId })
  await expect.poll(async () => formulaBarText(page), { message: '组字中 SDK 把拼音写进编辑器' }).toBe(`${typed}${HALF.at(-1) ?? ''}`)
}

/** 只选中 CELL、直接打一段拼音又取消（按 Esc，或者把字母删光）：编辑器还开着，SDK 已经清空原有的内容，里面什么也没有 */
async function composeAndCancel(page: Page): Promise<void> {
  await selectFilledCell(page)
  await dispatchImeGroups(page, composingGroups(['c', 'ceshi']), { inputId: CELL_EDITOR_INPUT })
  await expect.poll(async () => formulaBarText(page)).toBe('ceshi')
  await dispatchImeGroups(page, [[{ type: 'compositionupdate', data: '' }, { type: 'compositionend', data: '' }]], { inputId: CELL_EDITOR_INPUT })
  await expect.poll(async () => formulaBarText(page), { message: '取消之后里面什么也没有' }).toBe('')
}

const IN_CELL: HalfTyped = {
  title: '双击打开单元格，打了字接着打',
  stop: async (page) => {
    await editInCell(page)
    await page.keyboard.insertText(TYPED)
    await composeHalf(page, CELL_EDITOR_INPUT, `${BASE}${TYPED}`)
  },
  kept: `${BASE}${TYPED}`,
}

const IN_FORMULA_BAR: HalfTyped = {
  title: '在编辑栏里打了字接着打',
  stop: async (page) => {
    await editInFormulaBar(page)
    await page.keyboard.insertText(TYPED)
    await composeHalf(page, FORMULA_BAR_INPUT, `${BASE}${TYPED}`)
  },
  kept: `${BASE}${TYPED}`,
}

const DIRECT_ON_CELL: HalfTyped = {
  title: '只选中有内容的单元格，直接打',
  stop: async (page) => {
    await selectFilledCell(page)
    await composeHalf(page, CELL_EDITOR_INPUT, '')
  },
  kept: BASE,
}

const DIRECT_TWICE: HalfTyped = {
  title: '只选中有内容的单元格，直接打一段、取消，再打一段',
  stop: async (page) => {
    await composeAndCancel(page)
    await composeHalf(page, CELL_EDITOR_INPUT, '')
  },
  kept: BASE,
}

const DIRECT_CANCELLED: HalfTyped = {
  title: '只选中有内容的单元格，直接打一段又取消',
  stop: composeAndCancel,
  kept: BASE,
}

/** 新表格进入编辑，CELL 里的“abcdef”已经存上 */
async function openFilled(page: Page, person: TestUser): Promise<string> {
  await loginThroughApi(page, person)
  const documentId = await createSheetThroughApi(page)
  await openAndEnterEditing(page, documentId, 'steady')
  await fillCell(page)
  await saveAndWait(page)
  return documentId
}

test.describe('DEF-107 拼音打到一半、还没选词时离开编辑（装着输入法事件的归一）', { tag: '@test-build' }, () => {
  for (const shape of [IN_CELL, IN_FORMULA_BAR, DIRECT_ON_CELL, DIRECT_TWICE, DIRECT_CANCELLED]) {
    test(`走开了，10 分钟没有操作（${shape.title}）：存上再释放编辑权，单元格里是“${shape.kept}”，没有拼音`, async ({ page }) => {
      await page.clock.install()
      const documentId = await openFilled(page, await createUser('sheet-half-idle', '作者'))
      await shape.stop(page)
      await page.clock.fastForward('10:00')
      await waitForEditorAccess(page, 'read', 'steady')
      await expect(statusRegion(page)).toHaveText('10 分钟没有操作，已保存并释放编辑权')
      expect(await cellText(page, CELL), '回到阅读看到的').toBe(shape.kept)
      expect(textIn((await savedContent(page, documentId)).snapshot, CELL), '存到云端的').toBe(shape.kept)
      expect(await editLeaseEndReason(documentId)).toBe('released')
    })
  }

  // 真的用鼠标点（2026-12-31 补）：按下时键盘焦点要留在编辑器里。焦点一移走，浏览器就把拼音当成打好的字，离开之前撤不掉
  for (const { title, edit, base, kept } of [
    { title: '双击打开单元格，打了字接着打', edit: editInCell, base: `${BASE}${TYPED}`, kept: `${BASE}${TYPED}` },
    { title: '只选中有内容的单元格，直接打', edit: selectFilledCell, base: '', kept: BASE },
  ]) {
    test(`用鼠标点“退出编辑”（${title}）：存上的单元格里是“${kept}”，没有拼音`, async ({ page, browserName }) => {
      const documentId = await openFilled(page, await createUser('sheet-half-click', '作者'))
      await edit(page)
      await page.keyboard.insertText(base.slice(BASE.length))
      await composeHalfway(page, browserName, HALF)
      await expect.poll(async () => formulaBarText(page), { message: '组字中 SDK 把拼音写进编辑器' }).toBe(`${base}${HALF.at(-1)}`)
      await exitEditing(page, 'steady')
      expect(await cellText(page, CELL), '回到阅读看到的').toBe(kept)
      expect(textIn((await savedContent(page, documentId)).snapshot, CELL), '存到云端的').toBe(kept)
    })
  }

  test('别人请求编辑，只选中有内容的单元格、直接打拼音时用鼠标点“交出”：对方接着编辑的是原来的内容，没有拼音', async ({ page, anotherDevice, browserName }) => {
    const author = await createUser('sheet-half-owner', '作者')
    const other = await createUser('sheet-half-asker', '另一位编辑者')
    const documentId = await openFilled(page, author)
    await grantDocument(documentId, other, 'editor', author)
    await loginThroughApi(anotherDevice, other)
    await openReader(anotherDevice, documentId, 'steady')
    await clickNeedingConnection(anotherDevice, requestEditButton(anotherDevice), '请求编辑')
    const handOver = requestPrompt(page).getByRole('button', { name: '交出', exact: true })
    await expect(handOver).toBeVisible({ timeout: 30_000 })
    await selectFilledCell(page)
    await composeHalfway(page, browserName, HALF)
    await expect.poll(async () => formulaBarText(page)).toBe(HALF.at(-1))
    await clickNeedingConnection(page, handOver, '交出')
    await waitForEditorAccess(page, 'read')
    await waitForEditorAccess(anotherDevice, 'edit', 'steady')
    expect(await cellText(anotherDevice, CELL)).toBe(BASE)
  })

  test('本人在另一台设备上接手：旧页留着的、另存出来的副本里都只有打好的字', async ({ page, anotherDevice }) => {
    const person = await createUser('sheet-half-device', '作者')
    const documentId = await openFilled(page, person)
    const asleep = await disconnectTab(page)
    await IN_CELL.stop(page)
    await loginThroughApi(anotherDevice, person)
    await openReader(anotherDevice, documentId, 'steady')
    await takeOverHere(anotherDevice, 'steady')
    await asleep.reconnect()
    const lost = lostNotice(page)
    await expect(lost).toContainText('你在另一台设备或浏览器上接手了编辑', { timeout: 30_000 })
    await waitForEditorAccess(page, 'read', 'steady')
    expect(await cellText(page, CELL), '本页留着的').toBe(IN_CELL.kept)
    await clickNeedingConnection(page, lost.getByRole('button', { name: '另存为副本', exact: true }), '另存为副本')
    expect(textIn((await savedContent(page, await copiedDocumentId(page))).snapshot, CELL), '副本里的').toBe(IN_CELL.kept)
  })

  test('只选中有内容的单元格、直接打拼音，退出编辑没成（保存失败、留在编辑）：原来的内容还在；同一次组字接着打完，照常换掉它', async ({ page }) => {
    await openFilled(page, await createUser('sheet-half-exit', '作者'))
    // 另有没保存的修改，退出时才要保存
    await setCellValue(page, 'D4', '没保存的')
    const saves = await blockSaves(page)
    await DIRECT_ON_CELL.stop(page)
    await startExitInPlace(page)
    await expect(saveStatus(page), '保存失败，留在编辑').toHaveText('保存失败，稍后自动重试')
    await waitForEditorAccess(page, 'edit')
    await saves.unblock()
    expect(await cellText(page, CELL), '原来的内容还在').toBe(BASE)
    // 浏览器不知道已经撤回：没有新的 compositionstart
    await dispatchImeGroups(page, [commitGroup('webkit', DIRECT)], { inputId: CELL_EDITOR_INPUT })
    await page.keyboard.press('Enter')
    await expect.poll(async () => cellText(page, CELL), { message: '选好的词换掉了原来的内容' }).toBe(DIRECT)
  })

  // 边界：离开时已经照回车提交，选中的格移到下一格；同一次组字接着选定，词进下一格的编辑器，看得见，按 Esc 可以不要
  test('双击打开单元格、打了字接着打拼音，退出编辑没成：打好的字已经在这一格里；同一次组字接着选定，词在下一格的编辑器里，没有丢', async ({ page }) => {
    await openFilled(page, await createUser('sheet-half-next', '作者'))
    const saves = await blockSaves(page)
    await IN_CELL.stop(page)
    await startExitInPlace(page)
    await expect(saveStatus(page), '保存失败，留在编辑').toHaveText('保存失败，稍后自动重试')
    await waitForEditorAccess(page, 'edit')
    await saves.unblock()
    expect(await cellText(page, CELL)).toBe(IN_CELL.kept)
    await dispatchImeGroups(page, [commitGroup('webkit', DIRECT)], { inputId: CELL_EDITOR_INPUT })
    await expect.poll(async () => formulaBarText(page), { message: '在下一格的编辑器里' }).toBe(DIRECT)
    await page.keyboard.press('Enter')
    await expect.poll(async () => cellText(page, 'B3')).toBe(DIRECT)
    expect(await cellText(page, CELL), '打好的字不动').toBe(IN_CELL.kept)
  })

  test('正在存上、离开编辑的当口才开始打拼音，离开没成、留在编辑：选好的词照常进单元格', async ({ page }) => {
    await openFilled(page, await createUser('sheet-half-late', '作者'))
    await setCellValue(page, 'D4', '没保存的')
    await selectFilledCell(page)
    const saves = await holdSaves(page)
    await startExitInPlace(page)
    await expect.poll(saves.held, { message: '正在存上，交互屏障挂着' }).toBe(1)
    await dispatchImeGroups(page, composingGroups(HALF), { inputId: CELL_EDITOR_INPUT })
    expect(await formulaBarText(page), 'SDK 没有收到组字的开始').toBe(BASE)
    saves.fail()
    await expect(saveStatus(page), '保存失败，留在编辑').toHaveText('保存失败，稍后自动重试')
    await waitForEditorAccess(page, 'edit')
    await dispatchImeGroups(page, [commitGroup('webkit', DIRECT)], { inputId: CELL_EDITOR_INPUT })
    await page.keyboard.press('Enter')
    await expect.poll(async () => cellText(page, CELL), { message: '选好的词进了单元格' }).toBe(DIRECT)
  })
})

// ---- DEF-168（2026-12-30 的人工核对查出，M6-P6 修）：没选词就走开，再回来接着打 ----

// SDK 等不到 compositionend，停在组字中，回来之后打的字一概不收。原因与文字文档的同一组见 specs/doc-editor/ime.spec.ts
test.describe('DEF-168 拼音没选词就走开，再回来接着打（装着输入法事件的归一）', { tag: '@test-build' }, () => {
  for (const { title, edit, base } of [
    { title: '双击打开单元格', edit: editInCell, base: BASE },
    { title: '在编辑栏里', edit: editInFormulaBar, base: BASE },
    { title: '只选中有内容的单元格、直接打', edit: selectFilledCell, base: '' },
  ]) {
    test(`${title}，切到别的应用再切回来：没选词的拼音留着，不用再点一下，接着打的字跟在它后面；回车之后单元格里是“${base}ceshiabc”`, async ({ page, browserName }) => {
      await openFilled(page, await createUser('sheet-switch', '作者'))
      await edit(page)
      await composeAcrossWindowSwitch(page, browserName, { updates: ['c', 'ce', 'ce s', 'ce sh', 'ce shi'], commit: 'ceshi' })
      await page.keyboard.type('abc')
      await expect.poll(async () => formulaBarText(page)).toBe(`${base}ceshiabc`)
      await page.keyboard.press('Enter')
      await expect.poll(async () => cellText(page, CELL)).toBe(`${base}ceshiabc`)
    })
  }

  test('双击打开单元格，键盘焦点移到页面别处，浏览器没有给组字的结束：点别的单元格接着打，字照常进去；原来那格留着没选词的拼音', async ({ page }) => {
    await openFilled(page, await createUser('sheet-away', '作者'))
    await editInCell(page)
    await composeThenLeaveInput(page, HALF)
    await selectCell(page, 'C3')
    await page.keyboard.type('abc')
    await page.keyboard.press('Enter')
    await expect.poll(async () => cellText(page, 'C3')).toBe('abc')
    expect(await cellText(page, CELL)).toBe(`${BASE}${HALF.at(-1)}`)
  })
})

// ---- DEF-098（M6-P3 S11、S12；范围框的重做 S13 起核对，DEF-099）：面板里的编辑框 ----

/** 面板里的编辑框（support/panel-editors.ts）：两种公式框与数据验证的应用范围框 */
const PANEL_BOXES = [CONDITIONAL_FORMULA_BOX, DATA_VALIDATION_FORMULA_BOX, DATA_VALIDATION_RANGE_BOX] as const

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
    for (const box of PANEL_BOXES) {
      test(`${ORDER_NAMES[order]}：${box.name}里输入“abcdef”、等它记进撤销栈，开头组字“ni hao”选定“你好”：撤销一次回到“abcdef”，重做一次是“你好abcdef”`, async ({ page }) => {
        const text = await panelComposed(page, box, order)
        await undoOrRedo(page, 'Z')
        await expect.poll(text, { message: `${ORDER_NAMES[order]}，${box.name}：撤销一次之后` }).toBe(BASE)
        await undoOrRedo(page, 'Y')
        await expect.poll(text, { message: `${ORDER_NAMES[order]}，${box.name}：重做一次之后` }).toBe(COMPOSED)
      })
    }
  }
})
