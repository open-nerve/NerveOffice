// US-M6-04 的表格部分（M6-P3 S4 spec §5.2；P3 设计 §3.6；计划书 §4.3“单元格里不放图片、不嵌套表格”由平台在客户端落实）：
// - 插入：功能区（对话框选行列）、段落把手的“在下方插入 → 插入表格”（对话框）、空段落把手的“插入表格”（直接插入 3 行 5 列）、`/` 菜单（对话框）；
//   单元格里键入、组字、Tab，右键菜单增删行列、删除表格，撤销重做，保存重开；
// - 补丁（S4 spec §3）：“表格”按钮在单元格里禁用（UR-046）；对话框取消之后不留插入位置（UR-047）；对话框关上之后焦点回到正文
//   （UR-048 design、UR-049 docs-ui）；浮动工具栏的环绕方式被取消之后显示原来的（UR-050 drawing-ui）；
// - 守卫（S4 spec §4.3）：嵌套表格、图片前面插入表格、图片进单元格（拖动内联与浮动图片、改为内联）、段落拖动的命令，都被取消并说明，文档不变。
// - 边界（S4 spec §5.2 第 12 条）：表格上面那一段的末尾按 Delete 文档不变（补丁 UR-051），另外三个边界按删除键也不变，表格上方的空行用退格删。
// - 文档：回归样本 doc-all 的收敛形态（正文、标题、内联图片 H2Qtn4 与四周型的浮动图片 psivdm、3 行 3 列的空表格，表格之后两个空段落）；
//   第 8 条的后两步用锚点在单元格里的浮动图片的样本（support/doc-tables/floating-image-in-cell.json，改前由 SDK 自己拖进去、保存下来）。
// - 视口 1280×1400：样本从标题到表格之后的空段落都在视口里（图片约在 960、第一格约在 1070），拖动与点击不用滚动。
// - 撤销：SDK 把 300 毫秒之内的编辑合成一步（docs 的 DEBOUNCE_DELAY），要分开的两步之间等 QUIET_MS。
// - 页面错误由夹具在每条用例结束时核对一条也没有。
// 用到探针与测试构建：标签 @test-build
import type { Locator, Page } from '@playwright/test'
import type { CanvasPoint } from '../../support/doc-format.ts'
import type { DocDrawingRect } from '../../support/doc-probe.ts'
import { DOC_TABLE_TOKENS } from '@nerve-office/contracts'
import { createUser } from '../../support/database.ts'
import { bodyOf, chooseFromRibbon, expectSavedAndReopened, LINE_INSET, paragraphOf } from '../../support/doc-format.ts'
import { composeInDoc, redoByShortcut, undoByShortcut } from '../../support/doc-ime.ts'
import { docMessages, recordDocMessages } from '../../support/doc-messages.ts'
import { docCommandMark, docCommands, docDrawingRect, docSnapshot, docUnitIdOf, docViewState, executeDocCommand, expectDocUnchanged, focusDoc, waitForDocCommand } from '../../support/doc-probe.ts'
import { createRoundtripDocument, uploadRoundtripImages } from '../../support/doc-roundtrip-documents.ts'
import { convergedTemplate } from '../../support/doc-roundtrip.ts'
import { cancelTableDialog, caretPointAt, chooseFromParagraphMenu, confirmTableDialog, emptyTableStream, floatingImageInCellTemplate, focusInDocInput, insertTableFromRibbon, ribbonTab, ribbonTableButton, tableDialog, tableStreamOf } from '../../support/doc-tables.ts'
import { expect, test } from '../../support/fixtures.ts'
import { loginThroughApi } from '../../support/session.ts'
import { EDITOR_TEST_TIMEOUT, openAndEnterEditing, saveStatus } from '../../support/sheet.ts'

// 打开编辑器的用例：整份 spec 放宽时限（support/sheet.ts 里有实测数字与理由）
test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

const VIEWPORT = { width: 1280, height: 1400 }

/** SDK 合并历史的间隔是 300 毫秒：等过它，之前的编辑就各自进了历史 */
const QUIET_MS = 400

/** 守卫的说明（apps/web/src/editor/profile/doc-locale.ts 的 DOC_NESTED_TABLE_MESSAGE、DOC_TABLE_BESIDE_IMAGE_MESSAGE、DOC_IMAGE_IN_TABLE_MESSAGE） */
const NESTED = '表格里不能再插入表格。'
const BESIDE_IMAGE = '光标紧挨在图片前面，这里不能插入表格。'
const IMAGE_IN_TABLE = '表格里不能放图片。'

/** 样本里的两张图片：内联的与四周型的浮动图片 */
const INLINE_IMAGE = 'H2Qtn4'
const FLOATING_IMAGE = 'psivdm'

/** 段落样式“标题2”（SDK 的 NamedStyleType.HEADING_2，同 format.spec.ts） */
const HEADING_2 = 5

const { tableStart: TABLE_START, tableEnd: TABLE_END, cellStart: CELL_START } = DOC_TABLE_TOKENS

/** 作者经接口新建一份文字文档（模板默认 doc-all 的收敛形态），打开、进入编辑，键盘焦点在正文里。交回文档 id */
async function openDoc(page: Page, prefix: string, template = convergedTemplate('doc-all')): Promise<string> {
  await page.setViewportSize(VIEWPORT)
  await loginThroughApi(page, await createUser(prefix, '作者'))
  const { documentId } = await createRoundtripDocument(page, template, await uploadRoundtripImages(page))
  await openAndEnterEditing(page, documentId, 'steady')
  await expect(saveStatus(page), '打开不算修改').toHaveText('已保存到云端')
  await focusDoc(page)
  return documentId
}

/** 内存里正文的 dataStream */
async function stream(page: Page): Promise<string> {
  return bodyOf(await docSnapshot(page)).dataStream
}

/** s 的 at 处插入 text */
function inserted(s: string, at: number, text: string): string {
  return `${s.slice(0, at)}${text}${s.slice(at)}`
}

async function wait(page: Page, ms: number): Promise<void> {
  await page.evaluate(async ms => new Promise(resolve => setTimeout(resolve, ms)), ms)
}

/** 样本里第一张表格的开始与结束（结束标记之后的偏移） */
function tableRange(s: string): { readonly start: number, readonly end: number } {
  return { start: s.indexOf(TABLE_START), end: s.indexOf(TABLE_END) + 1 }
}

/** 第一张表格里第 index 个单元格（从 0 起）的段落开头 */
function cellAt(s: string, index: number): number {
  let at = s.indexOf(TABLE_START)
  for (let i = 0; i <= index; i++)
    at = s.indexOf(CELL_START, at + 1)
  return at + 1
}

/** text 所在段落的结尾（\r 的偏移） */
function paragraphEnd(s: string, text: string): number {
  return s.indexOf('\r', s.indexOf(text))
}

/** 点在偏移 at 处（画布上光标的位置往下 LINE_INSET），光标与键盘焦点随之到那里 */
async function clickAt(page: Page, at: number): Promise<void> {
  const point = await caretPointAt(page, at)
  await page.mouse.click(point.x + 1, point.y + LINE_INSET)
  await expect.poll(async () => focusInDocInput(page), { message: `点在偏移 ${at}：焦点在隐藏输入框里` }).toBe(true)
  await expect.poll(async () => (await docViewState(page))?.selection, { message: `点在偏移 ${at}：光标在那里` }).toEqual({ start: at, end: at })
}

/** 在“正文段落”那一段的末尾按回车新起一个空段落，交回它的偏移（光标在那里） */
async function newEmptyParagraph(page: Page): Promise<number> {
  const at = paragraphEnd(await stream(page), '正文段落')
  await clickAt(page, at)
  await page.keyboard.press('Enter')
  await expect.poll(async () => (await docViewState(page))?.selection, { message: '回车之后光标在新的空段落里' }).toEqual({ start: at + 1, end: at + 1 })
  await wait(page, QUIET_MS)
  return at + 1
}

/** 选区：光标在 at */
async function expectCaret(page: Page, at: number, message: string): Promise<void> {
  await expect.poll(async () => (await docViewState(page))?.selection, { message }).toEqual({ start: at, end: at })
}

/** 等 mark 之后 id 在执行前被取消，并且弹出说明 message（之前已弹出 shown） */
async function expectCanceled(page: Page, mark: number, id: string, shown: readonly string[], message: string): Promise<void> {
  await waitForDocCommand(page, mark, { phase: 'before', id, canceled: true })
  expect((await docCommands(page, mark)).filter(command => command.phase === 'executed' && command.id === id), `${id}：没有执行`).toEqual([])
  await expect.poll(async () => docMessages(page), { message: `${id}：弹出一条说明“${message}”` }).toEqual([...shown, message])
}

/** 拖动内联图片的命令：平台取消拖动之后请 SDK 重画图片，用的也是它（只带 needRefreshDrawings，不改文档；doc-table-guards.ts 的 DOC_REDRAW_DRAWINGS_COMMAND） */
const MOVE_INLINE_DRAWING = 'doc.command.move-inline-drawing'

/**
 * 等 mark 之后拖动图片的命令 id 在执行前被取消，弹出说明 message（之前已弹出 shown）；之后平台请 SDK 重画图片：拖动图片的两条命令里，
 * 执行了的只有重画的那一次（文档没变由 expectDocUnchanged 核对）
 */
async function expectDragCanceled(page: Page, mark: number, id: string, shown: readonly string[], message: string): Promise<void> {
  await waitForDocCommand(page, mark, { phase: 'before', id, canceled: true })
  await waitForDocCommand(page, mark, { phase: 'executed', id: MOVE_INLINE_DRAWING })
  const moves = (await docCommands(page, mark)).filter(command => command.phase === 'executed' && [MOVE_INLINE_DRAWING, 'doc.command.transform-non-inline-drawing'].includes(command.id))
  expect(moves.map(command => command.id), `${id}：执行了的只有重画图片的那一次`).toEqual([MOVE_INLINE_DRAWING])
  await expect.poll(async () => docMessages(page), { message: `${id}：弹出一条说明“${message}”` }).toEqual([...shown, message])
}

/** 单元格里右键：点开右键菜单，悬停 path[0] 展开子菜单，点 path[1] */
async function chooseFromContextMenu(page: Page, at: number, path: readonly [string, string]): Promise<void> {
  const point = await caretPointAt(page, at)
  await page.mouse.click(point.x + 1, point.y + LINE_INSET, { button: 'right' })
  // 右键菜单的面板（ui 的 ContextMenuPanel，tabIndex -1 的根）按单元格里也有的“段落设置”认
  const panel = page.locator('div[tabindex="-1"]').filter({ has: page.getByText('段落设置', { exact: true }) }).last()
  await expect(panel, '右键菜单打开').toBeVisible()
  await panel.getByText(path[0], { exact: true }).hover()
  await page.locator('[data-u-context-menu-submenu]').getByText(path[1], { exact: true }).click()
}

/** 页面上图片 drawingId 的矩形（画布坐标换成页面坐标）；没有这张图片时报错 */
async function drawingRect(page: Page, drawingId: string): Promise<DocDrawingRect> {
  const rect = await docDrawingRect(page, drawingId)
  if (rect === undefined)
    throw new Error(`页面上没有图片 ${drawingId}`)
  return rect
}

/** 光标的偏移（选区是一个点）；不是时报错 */
async function caretOffset(page: Page): Promise<number> {
  const selection = (await docViewState(page))?.selection
  if (selection === undefined || selection.start !== selection.end)
    throw new Error(`选区不是一个光标：${JSON.stringify(selection)}`)
  return selection.start
}

/** 图片的中心 */
function centerOf(rect: DocDrawingRect): CanvasPoint {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
}

/** 两个矩形在半个像素之内相同 */
function sameRect(a: DocDrawingRect | undefined, b: DocDrawingRect): boolean {
  return a !== undefined && [a.x - b.x, a.y - b.y, a.width - b.width, a.height - b.height].every(d => Math.abs(d) <= 0.5)
}

/** 先点一下选中图片，再从它的中心按下、分几步拖到 to 松开 */
async function dragImage(page: Page, rect: DocDrawingRect, to: CanvasPoint): Promise<void> {
  const from = centerOf(rect)
  await page.mouse.click(from.x, from.y)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 12 })
  await page.mouse.up()
}

/** 选中图片之后出现的浮动工具栏（drawing-ui 的 DocImageFloatingToolbar）：第一个按钮是环绕方式的下拉，之后是“编辑”“裁剪”“删除” */
function imageToolbar(page: Page): Locator {
  return page.locator('[data-u-comp="doc-image-floating-toolbar"]')
}

/** 浮动工具栏的环绕方式下拉里的各项（drawing-ui 1.0.1 的 ToolbarDropdownButton，:3304：当前的一项带 univer-bg-primary-50） */
function wrapOptions(page: Page): Locator {
  return page.locator('[data-radix-popper-content-wrapper]').getByRole('button')
}

/** 浮动工具栏的下拉现在标着哪一种环绕方式：点开看当前的一项，再点一次按钮关上 */
async function toolbarWrapStyle(page: Page): Promise<string> {
  const trigger = imageToolbar(page).locator('button').first()
  await trigger.click()
  await expect(wrapOptions(page).first(), '环绕方式的下拉打开').toBeVisible()
  const current = await wrapOptions(page).evaluateAll(buttons => buttons.filter(button => button.classList.contains('univer-bg-primary-50')).map(button => (button.textContent ?? '').trim()))
  await trigger.click()
  await expect(wrapOptions(page), '下拉关上').toHaveCount(0)
  return current.join('、')
}

/**
 * 在浮动工具栏的下拉里点 label 那一项：点在这一项左端的图标上。下拉按钮的提示框（design 的 Tooltip，显示当前的环绕方式）放在按钮正下方，
 * 宽约 56 像素、居中，正好盖住同样居中、宽 128 像素的第一项的中间；它在鼠标移上去时保持显示（提示框自己的 onMouseEnter），点中间点到的是
 * 提示框。左端的图标不在它下面（临时诊断，P3 实施记录 S4 第 3 批）
 */
async function chooseWrapOption(page: Page, label: string): Promise<void> {
  await imageToolbar(page).locator('button').first().click()
  const option = wrapOptions(page).filter({ hasText: label })
  await expect(option, '环绕方式的下拉打开').toBeVisible()
  await option.click({ position: { x: 12, y: 16 } })
}

/** 图片面板（浮动工具栏的“编辑”打开）里的环绕方式单选（读选中与否） */
function panelWrapRadio(page: Page, name: string): Locator {
  return page.getByRole('complementary').getByRole('radio', { name, exact: true })
}

/**
 * 图片面板里环绕方式的一项，点它用：design 的 Radio 是一个 label，里面的 input 宽高为 0、透明（看不见，点不了），用户点的是这个 label
 * （圆点与文字）
 */
function panelWrapOption(page: Page, name: string): Locator {
  return page.getByRole('complementary').locator('label[data-u-comp="radio"]').filter({ has: page.getByText(name, { exact: true }) })
}

test.describe('US-M6-04 文字文档的表格（M6-P3 S4）@test-build', () => {
  test('US-M6-04 功能区插入表格：对话框选 2 行 3 列，单元格里键入、组字、Tab 到下一格再键入；每一步撤销重做；保存重开一致', async ({ page, browserName }) => {
    const documentId = await openDoc(page, 'tables-ribbon')
    const at = await newEmptyParagraph(page)
    const base = await stream(page)

    await insertTableFromRibbon(page)
    await confirmTableDialog(page, { rows: 2, cols: 3 })
    const withTable = inserted(base, at, `${emptyTableStream(2, 3)}\r`)
    await expect.poll(async () => stream(page), { message: '插入 2 行 3 列的空表格（空段落里：表格插在这一段的位置，之后多一个空段落）' }).toBe(withTable)
    await expectCaret(page, at + 3, '光标在第一格')
    await wait(page, QUIET_MS)

    // 点进第一格再键入（对话框关上之后的焦点另由“对话框关上之后的焦点”几条核对）
    await clickAt(page, at + 3)
    await page.keyboard.type('ab')
    const typed = inserted(base, at, `${tableStreamOf([['ab', '', ''], ['', '', '']])}\r`)
    await expect.poll(async () => stream(page), { message: '第一格里键入 ab' }).toBe(typed)
    await wait(page, QUIET_MS)
    await composeInDoc(page, browserName === 'webkit' ? 'webkit' : 'chrome', { updates: ['b', 'biao', 'biao g', 'biao ge'], commit: '表格' })
    const composed = inserted(base, at, `${tableStreamOf([['ab表格', '', ''], ['', '', '']])}\r`)
    await expect.poll(async () => stream(page), { message: '第一格里组字“表格”' }).toBe(composed)
    await wait(page, QUIET_MS)
    await page.keyboard.press('Tab')
    await expectCaret(page, at + 3 + 'ab表格'.length + 4, 'Tab 到第二格')
    await page.keyboard.type('cd')
    const final = inserted(base, at, `${tableStreamOf([['ab表格', 'cd', ''], ['', '', '']])}\r`)
    await expect.poll(async () => stream(page), { message: '第二格里键入 cd' }).toBe(final)
    await wait(page, QUIET_MS)

    const states = [base, withTable, typed, composed, final]
    for (let index = states.length - 1; index > 0; index--) {
      await undoByShortcut(page)
      await expect.poll(async () => stream(page), { message: `撤销回到第 ${index - 1} 步` }).toBe(states[index - 1])
    }
    for (let index = 1; index < states.length; index++) {
      await redoByShortcut(page)
      await expect.poll(async () => stream(page), { message: `重做到第 ${index} 步` }).toBe(states[index])
    }
    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-04 单元格的右键菜单：下方插入行、右方插入列、删除行、删除列、删除表格，每一步撤销重做；保存重开一致', async ({ page }) => {
    const documentId = await openDoc(page, 'tables-context')
    const opened = await stream(page)
    const { start, end } = tableRange(opened)
    expect(opened.slice(start, end), '前提：样本的表格是 3 行 3 列的空表格').toBe(emptyTableStream(3, 3))
    const withTable = (table: string): string => `${opened.slice(0, start)}${table}${opened.slice(end)}`
    const steps: readonly { readonly path: readonly [string, string], readonly expected: string }[] = [
      { path: ['插入', '下方插入行'], expected: withTable(emptyTableStream(4, 3)) },
      { path: ['插入', '右方插入列'], expected: withTable(emptyTableStream(4, 4)) },
      { path: ['表格删除', '删除行'], expected: withTable(emptyTableStream(3, 4)) },
      { path: ['表格删除', '删除列'], expected: withTable(emptyTableStream(3, 3)) },
      { path: ['表格删除', '删除表格'], expected: withTable('') },
    ]
    for (const step of steps) {
      await test.step(step.path.join(' → '), async () => {
        const before = await stream(page)
        await chooseFromContextMenu(page, start + 3, step.path)
        await expect.poll(async () => stream(page), { message: '改了表格' }).toBe(step.expected)
        await wait(page, QUIET_MS)
        await undoByShortcut(page)
        await expect.poll(async () => stream(page), { message: '撤销回去' }).toBe(before)
        await redoByShortcut(page)
        await expect.poll(async () => stream(page), { message: '重做回来' }).toBe(step.expected)
        await wait(page, QUIET_MS)
      })
    }
    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-04 段落把手的“在下方插入 → 插入表格”（对话框）、空段落把手的“插入表格”（直接插入）、`/` 菜单的“插入表格”（对话框）', async ({ page }) => {
    const documentId = await openDoc(page, 'tables-entries')

    await test.step('段落把手：在“正文段落”下方插入（对话框，默认 3 行 5 列）', async () => {
      const base = await stream(page)
      const below = paragraphEnd(base, '正文段落') + 1
      await chooseFromParagraphMenu(page, base.indexOf('正文段落') + 1, ['在下方插入', '插入表格'])
      await confirmTableDialog(page)
      await expect.poll(async () => stream(page), { message: '表格插在这一段的下面' }).toBe(inserted(base, below, `${emptyTableStream(3, 5)}\r`))
      await expectCaret(page, below + 3, '光标在第一格')
      await wait(page, QUIET_MS)
    })

    await test.step('空段落把手：样本表格之后的空段落，“插入表格”直接插入 3 行 5 列', async () => {
      const base = await stream(page)
      const empty = base.lastIndexOf(TABLE_END) + 1
      expect(base.charAt(empty), '前提：表格之后是空段落').toBe('\r')
      await chooseFromParagraphMenu(page, empty, ['插入表格'])
      await expect(tableDialog(page), '不经对话框').toHaveCount(0)
      await expect.poll(async () => stream(page), { message: '表格插在这个空段落的下面' }).toBe(inserted(base, empty + 1, `${emptyTableStream(3, 5)}\r`))
      await expectCaret(page, empty + 4, '光标在第一格')
      await wait(page, QUIET_MS)
    })

    await test.step('`/` 菜单：新起的空段落里键入 `/`，↑ 回绕到“插入表格”，回车（对话框，默认 3 行 5 列）', async () => {
      const at = await newEmptyParagraph(page)
      const base = await stream(page)
      await page.keyboard.press('/')
      await expect(page.locator('[data-nerve-slash-menu="menu"]'), '平台的菜单打开').toBeVisible()
      await page.keyboard.press('ArrowUp')
      await page.keyboard.press('Enter')
      await confirmTableDialog(page)
      await expect.poll(async () => stream(page), { message: '`/` 删去，表格插在这个空段落的位置' }).toBe(inserted(base, at, `${emptyTableStream(3, 5)}\r`))
      await expectCaret(page, at + 3, '光标在第一格')
    })

    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-04 “表格”按钮在单元格里禁用：先在“开始”页签点进单元格再切到“插入”，切走再切回仍禁用，点回正文可用（UR-046）', async ({ page }) => {
    await openDoc(page, 'tables-button')
    const s = await stream(page)
    await ribbonTab(page, '开始').click()
    await clickAt(page, cellAt(s, 0))
    await ribbonTab(page, '插入').click()
    await expect(ribbonTableButton(page), '单元格里：切到“插入”页签时按钮禁用').toHaveAttribute('aria-disabled', 'true')
    await ribbonTab(page, '开始').click()
    await ribbonTab(page, '插入').click()
    await expect(ribbonTableButton(page), '光标留在单元格里切走再切回：仍禁用').toHaveAttribute('aria-disabled', 'true')
    await clickAt(page, s.indexOf('正文段落') + 1)
    await expect(ribbonTableButton(page), '点回正文：可用').toHaveAttribute('aria-disabled', 'false')
  })

  test('US-M6-04 段落把手“在下方插入 → 插入表格”的对话框取消之后不留插入位置：之后从功能区选“标题2”改的是光标所在的标题，正文不多出段落（UR-047）', async ({ page }) => {
    await openDoc(page, 'tables-cancel')
    const base = await stream(page)
    await chooseFromParagraphMenu(page, base.indexOf('正文段落') + 1, ['在下方插入', '插入表格'])
    await cancelTableDialog(page)
    expect(await stream(page), '取消之后正文不变').toBe(base)

    await clickAt(page, base.indexOf('文档标题') + 1)
    await ribbonTab(page, '开始').click()
    const mark = await docCommandMark(page)
    await chooseFromRibbon(page, 'doc.command.set-paragraph-named-style', '标题2')
    await waitForDocCommand(page, mark, { phase: 'executed', id: 'doc.command.set-paragraph-named-style' })
    expect(await stream(page), '正文里没有多出空段落').toBe(base)
    expect(paragraphOf(bodyOf(await docSnapshot(page)), '文档标题').paragraphStyle?.namedStyleType, '光标所在的标题成了标题2').toBe(HEADING_2)
  })

  test('US-M6-04 不能嵌套表格：单元格里段落把手的“在下方插入 → 插入表格”与空单元格的“插入表格”、经接口建表格，都被取消并说明，文档不变；之后选“标题2”改的是光标所在的段落', async ({ page }) => {
    await openDoc(page, 'tables-nested')
    // 第一格放一个字，这一段不是空段落：段落把手出“在下方插入”
    await clickAt(page, cellAt(await stream(page), 0))
    await page.keyboard.type('x')
    await expect.poll(async () => stream(page), { message: '第一格里键入 x' }).toContain(`${CELL_START}x\r`)
    await wait(page, QUIET_MS)
    const base = await stream(page)
    const baseline = await docSnapshot(page)
    await recordDocMessages(page)

    await test.step('有字的单元格：段落把手的“在下方插入 → 插入表格”在打开对话框之前被取消', async () => {
      const mark = await docCommandMark(page)
      await chooseFromParagraphMenu(page, cellAt(base, 0) + 1, ['在下方插入', '插入表格'])
      await expectCanceled(page, mark, 'doc.operation.create-table', [], NESTED)
      await expect(tableDialog(page), '对话框没有打开').toHaveCount(0)
      await expectDocUnchanged(page, baseline, mark)
    })

    await test.step('空单元格：段落把手的“插入表格”被取消', async () => {
      const mark = await docCommandMark(page)
      await chooseFromParagraphMenu(page, cellAt(base, 1), ['插入表格'])
      await expectCanceled(page, mark, 'doc.command.create-table', [NESTED], NESTED)
      await expectDocUnchanged(page, baseline, mark)
    })

    await test.step('经接口：光标在单元格里时建表格被取消', async () => {
      await caretPointAt(page, cellAt(base, 2))
      const mark = await docCommandMark(page)
      expect(await executeDocCommand(page, 'doc.command.create-table', { rowCount: 2, colCount: 2 }), '调用方拿到 false').toEqual({ result: false })
      await expectCanceled(page, mark, 'doc.command.create-table', [NESTED, NESTED], NESTED)
      await expectDocUnchanged(page, baseline, mark)
    })

    await test.step('之后从功能区选“标题2”：改的是光标所在的“正文段落”，正文不多出段落（插入位置已清掉）', async () => {
      await clickAt(page, base.indexOf('正文段落') + 1)
      await ribbonTab(page, '开始').click()
      const mark = await docCommandMark(page)
      await chooseFromRibbon(page, 'doc.command.set-paragraph-named-style', '标题2')
      await waitForDocCommand(page, mark, { phase: 'executed', id: 'doc.command.set-paragraph-named-style' })
      expect(await stream(page), '正文里没有多出段落').toBe(base)
      expect(paragraphOf(bodyOf(await docSnapshot(page)), '正文段落').paragraphStyle?.namedStyleType, '“正文段落”成了标题2').toBe(HEADING_2)
    })
  })

  test('US-M6-04 光标紧挨在图片前面（内联图片之前、浮动图片的锚点之前）：功能区插入表格被取消并说明，对话框不开，文档不变', async ({ page }) => {
    await openDoc(page, 'tables-beside-image')
    const baseline = await docSnapshot(page)
    const body = bodyOf(baseline)
    await recordDocMessages(page)
    const shown: string[] = []
    const image = body.dataStream.indexOf('\b')
    expect(body.dataStream.slice(image, image + 2), '前提：内联图片之后紧跟浮动图片的锚点').toBe('\b\b')
    for (const [name, at] of [['内联图片之前', image], ['浮动图片的锚点之前', image + 1]] as const) {
      await test.step(name, async () => {
        // 经探针放光标（点在图片前面会选中图片）；功能区的按钮执行之前先把焦点交回正文（ui 的 ToolbarItem）
        await caretPointAt(page, at)
        const mark = await docCommandMark(page)
        await insertTableFromRibbon(page)
        await expectCanceled(page, mark, 'doc.operation.create-table', shown, BESIDE_IMAGE)
        shown.push(BESIDE_IMAGE)
        await expect(tableDialog(page), '对话框没有打开').toHaveCount(0)
        await expectDocUnchanged(page, baseline, mark)
      })
    }
  })

  test('US-M6-04 图片不进单元格：内联图片拖进第一格、浮动图片拖到单元格上，都被取消并说明，文档不变，图片回到原处（UR-018 的重跑）', async ({ page }) => {
    await openDoc(page, 'tables-drag-images')
    const baseline = await docSnapshot(page)
    const s = bodyOf(baseline).dataStream
    await recordDocMessages(page)
    const shown: string[] = []
    const cases = [
      { name: '内联图片拖进第一格', drawingId: INLINE_IMAGE, command: MOVE_INLINE_DRAWING, to: (cell: CanvasPoint) => ({ x: cell.x + 2, y: cell.y + LINE_INSET }) },
      { name: '浮动图片拖到第一格上', drawingId: FLOATING_IMAGE, command: 'doc.command.transform-non-inline-drawing', to: (cell: CanvasPoint, rect: DocDrawingRect) => ({ x: cell.x + rect.width / 2 + 4, y: cell.y + rect.height / 2 + 2 }) },
    ] as const
    for (const item of cases) {
      await test.step(item.name, async () => {
        const cell = await caretPointAt(page, cellAt(s, 0))
        const rect = await drawingRect(page, item.drawingId)
        const mark = await docCommandMark(page)
        await dragImage(page, rect, item.to(cell, rect))
        await expectDragCanceled(page, mark, item.command, shown, IMAGE_IN_TABLE)
        shown.push(IMAGE_IN_TABLE)
        await expectDocUnchanged(page, baseline, mark)
        await expect.poll(async () => sameRect(await docDrawingRect(page, item.drawingId), rect), { message: '图片回到原处' }).toBe(true)
        // 取消之后图片仍是选中的、浮动工具栏还在（与 SDK 拖完的样子一样），工具栏盖着旁边那张图片：点一下正文取消选中。
        // 文字文档的 Esc 只关页眉页脚（docs-ui 的 CloseHeaderFooterShortcut），不取消选中图片
        await clickAt(page, paragraphEnd(s, '正文段落'))
        await expect(imageToolbar(page), '点正文：图片取消选中，浮动工具栏收起').toHaveCount(0)
      })
    }
  })

  test('US-M6-04 锚点在单元格里的浮动图片改为内联：图片面板与浮动工具栏的下拉都被取消并说明，文档不变，面板与下拉都仍是四周型（UR-050）', async ({ page }) => {
    await openDoc(page, 'tables-wrap', floatingImageInCellTemplate())
    const baseline = await docSnapshot(page)
    const body = bodyOf(baseline)
    const anchor = body.customBlocks?.find(block => block.blockId === FLOATING_IMAGE)?.startIndex ?? -1
    const { start, end } = tableRange(body.dataStream)
    expect(anchor > start && anchor < end, '前提：浮动图片的锚点在表格里').toBe(true)
    await recordDocMessages(page)

    const center = centerOf(await drawingRect(page, FLOATING_IMAGE))
    await page.mouse.click(center.x, center.y)
    await expect(imageToolbar(page), '选中图片：浮动工具栏出现').toBeVisible()

    await test.step('浮动工具栏的下拉：选“嵌入型”', async () => {
      expect(await toolbarWrapStyle(page), '前提：下拉标着四周型').toBe('四周型')
      const mark = await docCommandMark(page)
      await chooseWrapOption(page, '嵌入型')
      await expectCanceled(page, mark, 'doc.command.update-doc-drawing-wrapping-style', [], IMAGE_IN_TABLE)
      await expectDocUnchanged(page, baseline, mark)
      expect(await toolbarWrapStyle(page), '取消之后下拉仍标着四周型').toBe('四周型')
    })

    await test.step('图片面板（浮动工具栏的“编辑”）：点“嵌入型”', async () => {
      await imageToolbar(page).locator('button').nth(1).click()
      await expect(panelWrapRadio(page, '四周型'), '前提：面板里是四周型').toBeChecked()
      const mark = await docCommandMark(page)
      await panelWrapOption(page, '嵌入型').click()
      await expectCanceled(page, mark, 'doc.command.update-doc-drawing-wrapping-style', [IMAGE_IN_TABLE], IMAGE_IN_TABLE)
      await expectDocUnchanged(page, baseline, mark)
      await expect(panelWrapRadio(page, '四周型'), '取消之后面板仍是四周型').toBeChecked()
    })
  })

  test('US-M6-04 段落拖动的命令：把表格、含图片的段落移进单元格被取消并说明；把只有文字的段落移进单元格照常', async ({ page }) => {
    await openDoc(page, 'tables-move-block')
    // 另插一张 1 行 2 列的表格（在“正文段落”之后新起的空段落里，经接口）：要挪进第一张表格的那一张
    await newEmptyParagraph(page)
    expect(await executeDocCommand(page, 'doc.command.create-table', { rowCount: 1, colCount: 2 }), '经接口插入表格').toEqual({ result: true })
    await wait(page, QUIET_MS)
    const baseline = await docSnapshot(page)
    const s = bodyOf(baseline).dataStream
    const unitId = docUnitIdOf(baseline)
    // 新表格在“正文段落”之后、样本表格之前：正文里第一张是新的，最后一张是样本的
    const added = { start: s.indexOf(TABLE_START), end: s.indexOf(TABLE_END) + 1 }
    const sampleTable = s.lastIndexOf(TABLE_START)
    expect(added.start < sampleTable, '前提：正文里有两张表格').toBe(true)
    const image = s.indexOf('\b')
    const imageParagraph = { startOffset: s.lastIndexOf('\r', image) + 1, endOffset: s.indexOf('\r', image) + 1 }
    const textParagraph = { startOffset: s.indexOf('正文段落'), endOffset: paragraphEnd(s, '正文段落') + 1 }
    await recordDocMessages(page)

    const move = (sourceRange: { readonly startOffset: number, readonly endOffset: number }) => ({ unitId, sourceRange, targetOffset: sampleTable + 3 })

    await test.step('新表格移进样本表格的第一格：取消', async () => {
      const mark = await docCommandMark(page)
      expect(await executeDocCommand(page, 'doc.command.move-block', move({ startOffset: added.start, endOffset: added.end })), '调用方拿到 false').toEqual({ result: false })
      await expectCanceled(page, mark, 'doc.command.move-block', [], NESTED)
      await expectDocUnchanged(page, baseline, mark)
    })

    await test.step('含图片的段落移进单元格：取消', async () => {
      const mark = await docCommandMark(page)
      expect(await executeDocCommand(page, 'doc.command.move-block', move(imageParagraph)), '调用方拿到 false').toEqual({ result: false })
      await expectCanceled(page, mark, 'doc.command.move-block', [NESTED], IMAGE_IN_TABLE)
      await expectDocUnchanged(page, baseline, mark)
    })

    await test.step('只有文字的“正文段落”移进单元格：照常（对照）', async () => {
      const mark = await docCommandMark(page)
      expect(await executeDocCommand(page, 'doc.command.move-block', move(textParagraph)), '执行了').toEqual({ result: true })
      expect((await docCommands(page, mark)).filter(command => command.phase === 'before' && command.canceled === true), '没有被取消').toEqual([])
      const after = await stream(page)
      const at = after.indexOf('正文段落')
      expect(at > after.lastIndexOf(TABLE_START) && at < after.lastIndexOf(TABLE_END), '“正文段落”挪进了样本表格').toBe(true)
      expect(await docMessages(page), '没有多弹说明').toEqual([NESTED, IMAGE_IN_TABLE])
    })
  })

  test('US-M6-04 表格的四个边界上按删除键：表格上面那一段的末尾按 Delete 文档不变（UR-051）；那里的空行按 Delete 不变、按退格删掉；另外三个边界也不变；保存重开一致', async ({ page }) => {
    const documentId = await openDoc(page, 'tables-edges')
    const opened = await stream(page)
    const end = paragraphEnd(opened, '正文段落')
    await chooseFromParagraphMenu(page, opened.indexOf('正文段落') + 1, ['在下方插入', '插入表格'])
    await confirmTableDialog(page, { rows: 2, cols: 2 })
    const base = inserted(opened, end + 1, `${emptyTableStream(2, 2)}\r`)
    await expect.poll(async () => stream(page), { message: '前提：2 行 2 列的表格插在“正文段落”的下面' }).toBe(base)
    await wait(page, QUIET_MS)

    /** 光标点在 at，按一次 key：SDK 执行了这条删除命令，文档不变 */
    async function expectKeyChangesNothing(at: number, key: 'Delete' | 'Backspace', message: string): Promise<void> {
      await clickAt(page, at)
      const baseline = await docSnapshot(page)
      const mark = await docCommandMark(page)
      await page.keyboard.press(key)
      await waitForDocCommand(page, mark, { phase: 'executed', id: key === 'Delete' ? 'doc.command.delete-right' : 'doc.command.delete-left' })
      await expectDocUnchanged(page, baseline, mark, message)
    }

    const endMark = base.indexOf(TABLE_END, end)

    await test.step('表格上面那一段（“正文段落”）的末尾按 Delete：文档不变，这一段不会接到表格里去（UR-051；改前这一段的段落结尾被删掉，整段画不出来）', async () => {
      await expectKeyChangesNothing(end, 'Delete', '表格上面那一段的末尾按 Delete：')
    })

    await test.step('另外三个边界：第一格的段首按退格、最后一格的段尾按 Delete、表格后一段的段首按退格，文档都不变', async () => {
      await expectKeyChangesNothing(end + 1 + 3, 'Backspace', '第一格的段首按退格：')
      await expectKeyChangesNothing(endMark - 4, 'Delete', '最后一格的段尾按 Delete：')
      await expectKeyChangesNothing(endMark + 1, 'Backspace', '表格后一段的段首按退格：')
    })

    await test.step('表格上方的空行：按 Delete 文档不变；按退格空行删掉，表格之前仍是“正文段落”的段落结尾', async () => {
      await clickAt(page, end)
      await page.keyboard.press('Enter')
      await expect.poll(async () => stream(page), { message: '“正文段落”的末尾回车：表格上方多出一个空行' }).toBe(inserted(base, end, '\r'))
      await wait(page, QUIET_MS)
      await expectKeyChangesNothing(end + 1, 'Delete', '表格上方的空行里按 Delete：')
      await clickAt(page, end + 1)
      await page.keyboard.press('Backspace')
      await expect.poll(async () => stream(page), { message: '空行里按退格：空行删掉' }).toBe(base)
    })

    await expectSavedAndReopened(page, documentId)
  })
})

test.describe('US-M6-04 插入表格的对话框关上之后键盘焦点回到正文（UR-048、UR-049）@test-build', () => {
  /** 打开插入表格的对话框的一条路：光标先由 newEmptyParagraph 放在新起的空段落里，段落把手那条路再把光标放到“正文段落”里 */
  interface DialogRoute {
    readonly name: string
    readonly open: (page: Page) => Promise<void>
  }

  const routes: readonly DialogRoute[] = [
    { name: '功能区', open: async page => insertTableFromRibbon(page) },
    {
      name: '`/` 菜单',
      open: async (page) => {
        await page.keyboard.press('/')
        await expect(page.locator('[data-nerve-slash-menu="menu"]'), '平台的菜单打开').toBeVisible()
        await page.keyboard.press('ArrowUp')
        await page.keyboard.press('Enter')
      },
    },
    { name: '段落把手的“在下方插入”', open: async page => chooseFromParagraphMenu(page, (await stream(page)).indexOf('正文段落') + 1, ['在下方插入', '插入表格']) },
  ]

  /** 新起一个空段落，经 route 打开对话框，点 button 关上，等焦点回到隐藏输入框；交回对话框开着时光标的偏移 */
  async function openAndClose(page: Page, route: DialogRoute, button: '确定' | '取消'): Promise<number> {
    await newEmptyParagraph(page)
    await route.open(page)
    await expect(tableDialog(page), '对话框打开').toBeVisible()
    const caretWhileOpen = await caretOffset(page)
    await tableDialog(page).getByRole('button', { name: button }).click()
    await expect(tableDialog(page), '对话框关上').toHaveCount(0)
    await expect.poll(async () => focusInDocInput(page), { message: `${button}之后焦点回到隐藏输入框` }).toBe(true)
    return caretWhileOpen
  }

  /** 键入一个字：进了光标所在的地方 */
  async function expectTypedAtCaret(page: Page, message: string): Promise<void> {
    const before = await stream(page)
    const at = await caretOffset(page)
    await page.keyboard.type('Q')
    await expect.poll(async () => stream(page), { message }).toBe(inserted(before, at, 'Q'))
    await wait(page, QUIET_MS)
  }

  for (const route of routes) {
    test(`US-M6-04 ${route.name}打开的对话框：确定之后接着键入的字进了第一格，取消之后进了原来光标所在的地方，焦点在隐藏输入框里`, async ({ page }) => {
      await openDoc(page, 'tables-focus')

      await test.step('确定', async () => {
        await openAndClose(page, route, '确定')
        const at = await caretOffset(page)
        expect((await stream(page)).slice(at - 3, at), '确定之后光标在新表格的第一格').toBe(`${TABLE_START}${DOC_TABLE_TOKENS.rowStart}${CELL_START}`)
        await expectTypedAtCaret(page, '确定之后键入的字进了第一格')
      })

      await test.step('取消', async () => {
        const caretWhileOpen = await openAndClose(page, route, '取消')
        expect(await caretOffset(page), '取消之后光标还在原来的地方').toBe(caretWhileOpen)
        await expectTypedAtCaret(page, '取消之后键入的字进了原来光标所在的地方')
      })
    })
  }
})
