// US-M6-06 文字文档的超链接（M6-P4 S3 spec §5；P4 设计 §3.4）：平台接管 SDK 的链接命令，用自己的对话框与地址规则。
// - 入口：功能区“插入 → 链接”、Ctrl/Cmd+K、信息弹窗里的“编辑”“取消链接”、Ctrl/Cmd+单击；浮动工具栏与右键菜单执行同一条命令；
// - 三种情形：选中文字（加上）、只有光标（插入带链接的文字）、光标或选区在链接里（编辑）；
// - 地址与服务端同一份规则：存的是规范写法，不合法的说明原因、留着输入；
// - 对话框与查找面板互不影响；用拼音时取消组字的 Esc 不关对话框；
// - 链接中间按回车之后，SDK 把后一截的 id 写成“原 id$1”，照样能保存。
// 文档是回归样本 doc-all 的收敛形态，“链接：外部网页、发邮件”一段里有两条链接。用到探针与测试构建：标签 @test-build
import type { Locator, Page } from '@playwright/test'
import type { DocLinkText } from '../../support/doc-links.ts'
import { cellAt, clickAt, expectCaret, expectTypingAt, inserted, openDoc, QUIET_MS, stream, wait } from '../../support/doc-editing.ts'
import { closeFind, findDialog, findInput, findOnly } from '../../support/doc-find.ts'
import { bodyOf, docRibbonItem, expectSavedAndReopened, LINE_INSET, offsetOf, stylesOf } from '../../support/doc-format.ts'
import { selectImage } from '../../support/doc-images.ts'
import { composeInDoc, redoByShortcut, undoByShortcut } from '../../support/doc-ime.ts'
import { confirmLink, linkDialog, linkFields, linkPopup, linkTexts, popupEdit, popupUnlink } from '../../support/doc-links.ts'
import { docMessages, messagesGone, recordDocMessages } from '../../support/doc-messages.ts'
import { docCommandMark, docSnapshot, expectDocUnchanged, setDocSelection, waitForDocCommand } from '../../support/doc-probe.ts'
import { docScene } from '../../support/doc-read-only.ts'
import { caretPointAt, focusInDocInput, pointAt, ribbonTab } from '../../support/doc-tables.ts'
import { expect, test } from '../../support/fixtures.ts'
import { pressUniverShortcut, univerIsMac } from '../../support/keyboard.ts'
import { loginThroughApi } from '../../support/session.ts'
import { EDITOR_TEST_TIMEOUT, openReader, saveAndWait, savedContent } from '../../support/sheet.ts'

test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

const LINK_COMMAND = 'doc.operation.show-hyper-link-edit-popup'
/** 样本里的两条链接 */
const WEB: DocLinkText = { text: '外部网页', url: 'https://example.com/doc' }
const MAIL: DocLinkText = { text: '发邮件', url: 'mailto:someone@example.com' }

const ADDRESS_INVALID = '这个地址不能使用。请写完整的地址，例如 https://example.com 或 mailto:name@example.com。'
const NOTHING_SELECTED = '请先选中文字，或者把光标放到要插入链接的地方。'

/** 点功能区“插入 → 链接”，等对话框打开 */
async function openFromRibbon(page: Page, title: '插入链接' | '编辑链接'): Promise<Locator> {
  await ribbonTab(page, '插入').click()
  await docRibbonItem(page, LINK_COMMAND).click()
  return opened(page, title)
}

/** 按 Ctrl/Cmd+K，等对话框打开 */
async function openByShortcut(page: Page, title: '插入链接' | '编辑链接'): Promise<Locator> {
  await pressUniverShortcut(page, 'K')
  return opened(page, title)
}

async function opened(page: Page, title: '插入链接' | '编辑链接'): Promise<Locator> {
  const dialog = linkDialog(page, title)
  await expect(dialog, `“${title}”的对话框打开`).toBeVisible()
  return dialog
}

/** 正文里的链接（按先后） */
async function links(page: Page): Promise<DocLinkText[]> {
  return linkTexts(await docSnapshot(page))
}

/** 撤销一步，正文与链接都回到 before；重做一步，都回到现在 */
async function expectOneUndoStep(page: Page, before: string, label: string): Promise<void> {
  const after = await docSnapshot(page)
  const contentOf = (snapshot: string): unknown => [bodyOf(snapshot).dataStream, linkTexts(snapshot)]
  await wait(page, QUIET_MS)
  await undoByShortcut(page)
  await expect.poll(async () => contentOf(await docSnapshot(page)), { message: `${label}：撤销一步回到之前` }).toEqual(contentOf(before))
  await redoByShortcut(page)
  await expect.poll(async () => contentOf(await docSnapshot(page)), { message: `${label}：重做一步回来` }).toEqual(contentOf(after))
  await wait(page, QUIET_MS)
}

/** 鼠标移到偏移 at 的字上（光标不动），等 SDK 的信息弹窗出来。先移开：鼠标一直没有离开这条链接时，SDK 不再弹 */
async function hoverLink(page: Page, at: number, url: string): Promise<Locator> {
  const point = await pointAt(page, at)
  await page.mouse.move(point.x, point.y - 200)
  await page.mouse.move(point.x + 3, point.y + LINE_INSET)
  await page.mouse.move(point.x + 5, point.y + LINE_INSET)
  const popup = linkPopup(page, url)
  await expect(popup, `悬停在链接上：信息弹窗显示 ${url}`).toBeVisible()
  return popup
}

/**
 * 在输入框里组字之后按 Esc 取消。Safari 先结束组字、再发这个 Esc，keyCode 是 229 而 isComposing 已经为假（真实记录见 ED/testing/def013-records）；
 * SDK 只认 isComposing
 */
async function cancelComposition(input: Locator): Promise<void> {
  await input.evaluate((element) => {
    element.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    element.dispatchEvent(new CompositionEvent('compositionend', { data: '', bubbles: true }))
    const escape = new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true })
    Object.defineProperty(escape, 'keyCode', { get: () => 229 })
    element.dispatchEvent(escape)
  })
}

test.describe('US-M6-06 插入链接（M6-P4 S3）@test-build', () => {
  test('US-M6-06 选中文字，从功能区加上链接：存的是规范写法，文字与格式不变；焦点回到正文，接着键入的字不带链接；撤销重做；保存重开一致', async ({ page }) => {
    const documentId = await openDoc(page, 'links-ribbon')
    const before = await docSnapshot(page)
    await setDocSelection(page, '居中段落', 1, 4)
    const dialog = await openFromRibbon(page, '插入链接')
    const { text, address } = linkFields(dialog)
    await expect(text, '给选中的文字加链接：没有文字一栏').toHaveCount(0)
    await expect(address, '焦点在地址栏').toBeFocused()
    await page.keyboard.type(' HTTPS://Example.com ')
    await confirmLink(dialog)

    const start = offsetOf(bodyOf(before), '居中段落')
    expect(await stream(page), '文字不变').toBe(bodyOf(before).dataStream)
    expect(await links(page)).toEqual([{ text: '中段落', url: 'https://example.com/' }, WEB, MAIL])
    await expectOneUndoStep(page, before, '加上链接')
    await expectCaret(page, start + 4, '重做之后光标在选中的文字后面')
    await expectTypingAt(page, start + 4, '，')
    expect((await links(page))[0], '接着键入的字不带链接').toEqual({ text: '中段落', url: 'https://example.com/' })
    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-06 没有选中文字，按 Ctrl/Cmd+K：填文字与地址，回车提交；光标停在它后面；不填文字时显示地址；撤销一步去掉；保存重开一致', async ({ page }) => {
    const documentId = await openDoc(page, 'links-insert')
    const base = await stream(page)
    const at = base.indexOf('居中段落') + 2
    await clickAt(page, at)
    const before = await docSnapshot(page)
    const dialog = await openByShortcut(page, '插入链接')
    const { text, address } = linkFields(dialog)
    await expect(text, '焦点先在文字一栏').toBeFocused()
    await page.keyboard.type('平台首页')
    await page.keyboard.press('Tab')
    await expect(address).toBeFocused()
    await page.keyboard.type('/')
    await page.keyboard.press('Enter')
    await expect(dialog, '回车就是“确定”').toHaveCount(0)
    expect(await stream(page)).toBe(inserted(base, at, '平台首页'))
    expect(await links(page), '本站的相对地址照收').toEqual([{ text: '平台首页', url: '/' }, WEB, MAIL])
    await expectCaret(page, at + 4, '光标在插入的文字后面')
    await expectOneUndoStep(page, before, '插入链接')

    const second = await openByShortcut(page, '插入链接')
    await linkFields(second).address.fill('mailto:team@example.com')
    await confirmLink(second)
    expect((await links(page)).slice(0, 2)).toEqual([{ text: '平台首页', url: '/' }, { text: 'mailto:team@example.com', url: 'mailto:team@example.com' }])
    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-06 地址不能用：说明在地址栏下面，输入留着，改对之后能写进去；按 Esc、点“取消”不改文档，焦点回到正文原来的地方', async ({ page }) => {
    await openDoc(page, 'links-invalid')
    const base = await stream(page)
    const at = base.indexOf('居中段落') + 2
    await clickAt(page, at)
    const baseline = await docSnapshot(page)
    const mark = await docCommandMark(page)
    const dialog = await openByShortcut(page, '插入链接')
    const { text, address } = linkFields(dialog)
    await text.fill('示例')
    for (const refused of ['example.com', '#二级标题', '//example.com/']) {
      await address.fill(refused)
      await dialog.getByRole('button', { name: '确定', exact: true }).click()
      await expect(dialog.getByRole('alert'), refused).toHaveText(ADDRESS_INVALID)
      await expect(address, '焦点回到地址栏').toBeFocused()
      expect([await text.inputValue(), await address.inputValue()], '输入都留着').toEqual(['示例', refused])
    }
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expectDocUnchanged(page, baseline, mark, '按 Esc：')
    await expectTypingAt(page, at, '甲')

    const again = await openByShortcut(page, '插入链接')
    await again.getByRole('button', { name: '取消', exact: true }).click()
    await expect(again).toHaveCount(0)
    await expectTypingAt(page, at + 1, '乙')

    const third = await openByShortcut(page, '插入链接')
    await linkFields(third).text.fill('示例')
    await linkFields(third).address.fill('example.com')
    await third.getByRole('button', { name: '确定', exact: true }).click()
    await expect(third.getByRole('alert')).toHaveText(ADDRESS_INVALID)
    await linkFields(third).address.fill('https://example.com')
    await expect(third.getByRole('alert'), '改了地址，说明去掉').toHaveCount(0)
    await confirmLink(third)
    expect((await links(page))[0]).toEqual({ text: '示例', url: 'https://example.com/' })
    expect(await stream(page)).toBe(inserted(base, at, '甲乙示例'))
  })

  test('US-M6-06 选中文字之后，浮动工具栏与右键菜单里的“添加链接”打开同一个对话框，都加得上，各一步撤销重做；保存重开一致', async ({ page }) => {
    const documentId = await openDoc(page, 'links-menus')
    const before = await docSnapshot(page)
    const at = (await stream(page)).indexOf('居中段落')
    const from = await caretPointAt(page, at)
    const to = await caretPointAt(page, at + 2)
    await page.mouse.move(from.x + 1, from.y + LINE_INSET)
    await page.mouse.down()
    await page.mouse.move(to.x + 1, to.y + LINE_INSET, { steps: 5 })
    await page.mouse.up()
    await page.locator('[data-doc-float-toolbar]').locator('.univerjs-icon-link-icon').click()
    const dialog = await opened(page, '插入链接')
    await linkFields(dialog).address.fill('https://example.com/bar')
    await confirmLink(dialog)
    expect((await links(page))[0]).toEqual({ text: '居中', url: 'https://example.com/bar' })
    await expectOneUndoStep(page, before, '浮动工具栏')
    await undoByShortcut(page)
    await expect.poll(async () => links(page), { message: '去掉，再从右键菜单加' }).toEqual([WEB, MAIL])

    await setDocSelection(page, '居中段落', 0, 2)
    await page.mouse.click(from.x + 5, from.y + LINE_INSET, { button: 'right' })
    // 右键菜单的面板（ui 的 ContextMenuPanel，tabIndex -1 的根）
    await page.locator('div[tabindex="-1"]').filter({ has: page.getByText('段落设置', { exact: true }) }).last().getByText('添加链接', { exact: true }).click()
    const again = await opened(page, '插入链接')
    await linkFields(again).address.fill('https://example.com')
    await confirmLink(again)
    expect((await links(page))[0]).toEqual({ text: '居中', url: 'https://example.com/' })
    await expectOneUndoStep(page, before, '右键菜单')
    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-06 查找面板开着时加链接：对话框一次就打开；确定、按 Esc 之后查找面板都还在、还能接着找，关上之后能再打开', async ({ page }) => {
    await openDoc(page, 'links-with-find')
    const base = await stream(page)
    const at = base.indexOf('居中段落')
    await pressUniverShortcut(page, 'F')
    await findOnly(page, '居中段落')
    await clickAt(page, at + 1)
    await setDocSelection(page, '居中段落', 2, 4)
    const dialog = await openByShortcut(page, '插入链接')
    const { address } = linkFields(dialog)
    await address.click()
    await address.fill('https://example.com')
    await confirmLink(dialog)
    expect((await links(page))[0]).toEqual({ text: '段落', url: 'https://example.com/' })
    await expect(findDialog(page), '确定之后查找面板还在').toBeVisible()
    await findOnly(page, WEB.text)

    await clickAt(page, at + 3)
    const again = await openByShortcut(page, '编辑链接')
    // 点进地址栏再按：对话框刚画出来的十几毫秒里，Radix 还没有把它记成最上面的一层，Esc 会关掉查找面板（点击等它停稳）
    await linkFields(again).address.click()
    await page.keyboard.press('Escape')
    await expect(again).toHaveCount(0)
    await expect(findDialog(page), 'Esc 只关对话框').toBeVisible()
    await closeFind(page)
    await pressUniverShortcut(page, 'F')
    await expect(findDialog(page), '关上之后还能再打开').toBeVisible()
  })

  test('US-M6-06 在对话框与查找面板里用拼音时按 Esc：只取消这一段拼音，不关上，填了的还在；普通的 Esc 照旧关上', async ({ page }) => {
    await openDoc(page, 'links-ime-escape')
    await clickAt(page, (await stream(page)).indexOf('居中段落') + 2)
    const dialog = await openByShortcut(page, '插入链接')
    const { text } = linkFields(dialog)
    await text.fill('示例')
    await cancelComposition(text)
    await expect(dialog, '取消拼音：对话框还在').toBeVisible()
    await expect(text).toHaveValue('示例')
    await page.keyboard.press('Escape')
    await expect(dialog, '普通的 Esc 关上').toHaveCount(0)

    await pressUniverShortcut(page, 'F')
    await findInput(page).fill('段落')
    await cancelComposition(findInput(page))
    await expect(findInput(page), '取消拼音：查找面板还在').toHaveValue('段落')
    await findInput(page).press('Escape')
    await expect(findDialog(page)).toBeHidden()
  })

  test('US-M6-06 选中的是几个单元格或图片时：不打开对话框，说明先选中文字；文档不变', async ({ page }) => {
    await openDoc(page, 'links-nothing')
    await recordDocMessages(page)
    const base = await stream(page)
    const baseline = await docSnapshot(page)
    const from = await caretPointAt(page, cellAt(base, 0))
    const to = await caretPointAt(page, cellAt(base, 4))
    const mark = await docCommandMark(page)
    await page.mouse.move(from.x + 2, from.y + LINE_INSET)
    await page.mouse.down()
    await page.mouse.move(to.x + 2, to.y + LINE_INSET, { steps: 10 })
    await page.mouse.up()
    await pressUniverShortcut(page, 'K')
    await expect.poll(async () => docMessages(page), { message: '选中几个单元格：说明' }).toEqual([NOTHING_SELECTED])

    await selectImage(page, 'psivdm')
    await messagesGone(page)
    await ribbonTab(page, '插入').click()
    await docRibbonItem(page, LINK_COMMAND).click()
    await expect.poll(async () => docMessages(page), { message: '选中图片：说明' }).toEqual([NOTHING_SELECTED, NOTHING_SELECTED])
    await expect(linkDialog(page, '插入链接')).toHaveCount(0)
    await expectDocUnchanged(page, baseline, mark, '没有选中文字：')
  })
})

test.describe('US-M6-06 编辑与取消链接（M6-P4 S3）@test-build', () => {
  test('US-M6-06 光标在链接里按 Ctrl/Cmd+K：只改地址时文字与格式不变；改了文字就换成新的；各一步撤销；保存重开一致', async ({ page }) => {
    const documentId = await openDoc(page, 'links-edit')
    const at = (await stream(page)).indexOf(WEB.text)
    // 中间两个字加粗：SDK 把链接拆成三截，画面上仍是一条
    await setDocSelection(page, WEB.text, 1, 3)
    const bold = await docCommandMark(page)
    await pressUniverShortcut(page, 'B')
    await waitForDocCommand(page, bold, { phase: 'executed', id: 'doc.command.set-inline-format-bold' })
    await wait(page, QUIET_MS)
    const before = await docSnapshot(page)
    expect(linkTexts(before), '前提：加粗之后画面上仍是一条').toEqual([WEB, MAIL])

    await setDocSelection(page, WEB.text, 2)
    const dialog = await openByShortcut(page, '编辑链接')
    const { text, address } = linkFields(dialog)
    await expect(text).toHaveValue(WEB.text)
    await expect(address).toHaveValue(WEB.url)
    await address.fill('https://example.com/new')
    await confirmLink(dialog)
    expect(await links(page)).toEqual([{ text: WEB.text, url: 'https://example.com/new' }, MAIL])
    expect(await stream(page), '文字不变').toBe(bodyOf(before).dataStream)
    expect(stylesOf(bodyOf(await docSnapshot(page)), WEB.text).map(style => style.bl ?? 0), '中间两个字仍是粗体').toEqual([0, 1, 1, 0])
    await expectOneUndoStep(page, before, '只改地址')

    const changed = await docSnapshot(page)
    await setDocSelection(page, WEB.text, 2)
    const again = await openByShortcut(page, '编辑链接')
    await linkFields(again).text.fill('官网')
    await confirmLink(again)
    expect(await stream(page)).toBe(bodyOf(before).dataStream.replace(WEB.text, '官网'))
    expect(await links(page)).toEqual([{ text: '官网', url: 'https://example.com/new' }, MAIL])
    await expectCaret(page, at + 2, '光标在新文字后面')
    await expectOneUndoStep(page, changed, '改文字')
    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-06 悬停在链接上：信息弹窗的“编辑”改这一条、“取消链接”去掉这一条（中间加粗过也是整条），光标在另一条链接里也一样，文字留着；对话框里的“去掉链接”同样；各一步撤销；保存重开一致', async ({ page }) => {
    const documentId = await openDoc(page, 'links-popup')
    const base = await stream(page)
    await setDocSelection(page, WEB.text, 1, 3)
    const bold = await docCommandMark(page)
    await pressUniverShortcut(page, 'B')
    await waitForDocCommand(page, bold, { phase: 'executed', id: 'doc.command.set-inline-format-bold' })
    await wait(page, QUIET_MS)

    const before = await docSnapshot(page)
    await setDocSelection(page, WEB.text, 2)
    await popupEdit(await hoverLink(page, base.indexOf(MAIL.text) + 1, MAIL.url)).click()
    const dialog = linkDialog(page, '编辑链接')
    await expect(dialog).toBeVisible()
    await expect(linkFields(dialog).address).toHaveValue(MAIL.url)
    await linkFields(dialog).address.fill('mailto:other@example.com')
    await confirmLink(dialog)
    const edited = await docSnapshot(page)
    expect(linkTexts(edited)).toEqual([WEB, { text: MAIL.text, url: 'mailto:other@example.com' }])
    await expectOneUndoStep(page, before, '弹窗里的“编辑”')

    await setDocSelection(page, MAIL.text, 1)
    await popupUnlink(await hoverLink(page, base.indexOf(WEB.text) + 2, WEB.url)).click()
    await expect.poll(async () => links(page), { message: '取消链接：整条都去掉' }).toEqual([{ text: MAIL.text, url: 'mailto:other@example.com' }])
    expect(await stream(page), '文字留着').toBe(base)
    await expectOneUndoStep(page, edited, '取消链接')

    const unlinked = await docSnapshot(page)
    await setDocSelection(page, MAIL.text, 1)
    const last = await openByShortcut(page, '编辑链接')
    await last.getByRole('button', { name: '去掉链接', exact: true }).click()
    await expect(last).toHaveCount(0)
    expect(await links(page)).toEqual([])
    expect(await stream(page)).toBe(base)
    await expectOneUndoStep(page, unlinked, '对话框里的“去掉链接”')
    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-06 在链接中间按回车：两半都还是链接，能保存、重开一致；撤销之后合回一条', async ({ page }) => {
    const documentId = await openDoc(page, 'links-enter')
    const before = await docSnapshot(page)
    const base = bodyOf(before).dataStream
    const at = base.indexOf(WEB.text) + 2
    await clickAt(page, at)
    await page.keyboard.press('Enter')
    await expect.poll(async () => stream(page)).toBe(inserted(base, at, '\r'))
    expect(await links(page)).toEqual([{ text: '外部', url: WEB.url }, { text: '网页', url: WEB.url }, MAIL])
    await saveAndWait(page)
    const saved = await savedContent(page, documentId)
    expect(saved.text, '前提：SDK 把后一截的 id 写成“原 id$1”').toMatch(/"rangeId":"[\w-]+\$1"/)
    // 点过“保存”，键盘焦点在按钮上：回到正文再撤销
    await clickAt(page, (await stream(page)).indexOf('居中段落') + 1)
    await expectOneUndoStep(page, before, '回车')
    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-06 在链接里面键入、组字的字带着链接，在开头、末尾的不带', async ({ page }) => {
    await openDoc(page, 'links-typing')
    const base = await stream(page)
    const start = base.indexOf(WEB.text)
    for (const [at, text] of [[start + 4, '后'], [start, '前']] as const) {
      await setDocSelection(page, base.slice(start - 3, start + 6), at - start + 3)
      await wait(page, QUIET_MS)
      await page.keyboard.insertText(text)
      await expect.poll(async () => stream(page)).toContain(text)
      await wait(page, QUIET_MS)
      await undoByShortcut(page)
      await expect.poll(async () => stream(page)).toBe(base)
      await redoByShortcut(page)
      expect((await links(page))[0], `${text}：两头键入的字不带链接`).toEqual(WEB)
      await undoByShortcut(page)
      await expect.poll(async () => stream(page)).toBe(base)
      await wait(page, QUIET_MS)
    }
    await setDocSelection(page, WEB.text, 2)
    await page.keyboard.insertText('键')
    await expect.poll(async () => stream(page)).toBe(inserted(base, start + 2, '键'))
    expect((await links(page))[0], '中间键入的字带着链接').toEqual({ text: '外部键网页', url: WEB.url })
    await composeInDoc(page, 'chrome', { updates: ['z', 'zu'], commit: '组' })
    await expect.poll(async () => stream(page)).toBe(inserted(base, start + 2, '键组'))
    expect((await links(page))[0], '中间组字的字带着链接').toEqual({ text: '外部键组网页', url: WEB.url })
  })
})

test.describe('US-M6-06 打开链接（M6-P4 S3）@test-build', () => {
  /** 按住 Ctrl/Cmd 点偏移 at 的字 */
  async function followAt(page: Page, at: number): Promise<void> {
    const point = await caretPointAt(page, at)
    const modifier = await univerIsMac(page) ? 'Meta' : 'Control'
    await page.keyboard.down(modifier)
    await page.mouse.click(point.x + 3, point.y + LINE_INSET)
    await page.keyboard.up(modifier)
  }

  test('US-M6-06 按住 Ctrl/Cmd 点链接：在新标签页打开，新页拿不到原来的页；阅读时同样；阅读时信息弹窗没有“编辑”与“取消链接”，按 Ctrl/Cmd+K 说明只能查看', async ({ page, context }) => {
    const documentId = await openDoc(page, 'links-follow')
    const at = (await stream(page)).indexOf(WEB.text) + 1
    await setDocSelection(page, WEB.text, 1)
    const dialog = await openByShortcut(page, '编辑链接')
    await linkFields(dialog).address.fill(`/documents/${documentId}`)
    await confirmLink(dialog)
    await saveAndWait(page)

    const follow = async (label: string): Promise<void> => {
      const target = context.waitForEvent('page')
      await followAt(page, at)
      const tab = await target
      await expect(tab, `${label}：打开链接的地址`).toHaveURL(new RegExp(`/documents/${documentId}$`))
      expect(await tab.evaluate(() => ({ hasOpener: window.opener !== null, referrer: document.referrer })), `${label}：不带 opener 与来路`).toEqual({ hasOpener: false, referrer: '' })
      await tab.close()
    }
    await follow('编辑时')

    await openReader(page, documentId, 'steady')
    await follow('阅读时')
    const popup = await hoverLink(page, at, `/documents/${documentId}`)
    await expect(popupEdit(popup), '阅读时没有“编辑”').toHaveCount(0)
    await expect(popupUnlink(popup), '阅读时没有“取消链接”').toHaveCount(0)
  })

  test('US-M6-06 查看者按 Ctrl/Cmd+K：说明只能查看，不打开对话框，文档不变', async ({ page }) => {
    const s = await docScene('links-read')
    await loginThroughApi(page, s.viewer)
    await openReader(page, s.documentId, 'steady')
    await recordDocMessages(page)
    const baseline = await docSnapshot(page)
    const mark = await docCommandMark(page)
    await page.evaluate(() => window.__nerveDocProbe?.document.setSelection(1, 1))
    await expect.poll(async () => focusInDocInput(page)).toBe(true)
    await pressUniverShortcut(page, 'K')
    await expect.poll(async () => docMessages(page)).toEqual(['这份文档只能查看，不能修改。'])
    await expect(linkDialog(page, '插入链接')).toHaveCount(0)
    await expectDocUnchanged(page, baseline, mark, '只读时按 Ctrl/Cmd+K：')
  })
})
