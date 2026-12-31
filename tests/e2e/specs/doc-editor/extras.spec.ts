// 附加能力（M6-P3 S6；P3 设计 §3.8，不属于 15 个故事）：计划书 §4.3 的附加能力里，格式刷、清除格式与段落设置已有用例（P2 的 format.spec.ts），
// 粘贴选项在 P4；这里补分割线、符号与表情、段落把手。
// - 分割线（docs-ui 的 HorizontalLineCommand 经 BreakLineCommand）：在光标处插入一个段落结尾，光标之前的这一段带上下边框（内边距 5、颜色
//   #CDD0D8、宽 1、实线）与段后间距 10（docs 的 generateParagraphs）；光标在空段落里时，这个空段落就成了分割线，光标到它之后新起的空段落。
//   入口是功能区“插入”页签的“水平分割线”与平台的 `/` 菜单（M6-P3 S3）。删除：在分割线下一段的开头按退格，SDK 只拿掉下边框
//   （RemoveHorizontalLineCommand），这个空段落与段后间距留着；
// - 符号与表情：功能区“插入”页签的“符号”“表情”（docs-ui 的 doc.menu.insert-symbol、doc.menu.insert-emoji），选一个执行
//   insert-special-character（带上光标处的样式与链接，同键入）；表情是代理对（两个 UTF-16 码元）。插在链接里的行为记下来，交给 P4 的
//   链接规范一并定：光标在链接的两个字之间时插入的字并进这个链接（docs-ui 的 getCustomRangeAtPosition），在链接的开头或末尾时不并进；
// - 段落把手（docs-ui 的段落菜单）：复制（文档不变；Chromium 内核读剪贴板核对文字，无头 WebKit 读不了剪贴板，M0-P3 报告 §5.2）、剪切、
//   删除；拖动把手上的“拖动块”把一段移到另一段之前（docs-ui 的 MoveDocBlockCommand，落点取离鼠标最近的一段的中线之上或之下）；
// - 每一步撤销、重做（功能区“开始”页签的按钮，或者焦点在正文里时的快捷键）；最后保存：服务端收下，存下的与内存里的相同，重开一致；
// - 撤销：SDK 把 300 毫秒之内的编辑合成一步（docs 的 DEBOUNCE_DELAY），要分开的两步之间等 QUIET_MS；
// - 页面错误由夹具在每条用例结束时核对一条也没有。
// 用到探针与测试构建：标签 @test-build
import type { Locator, Page } from '@playwright/test'
import type { DocBody, DocParagraph } from '../../support/doc-format.ts'
import { HYPERLINK_RANGE_TYPE } from '@nerve-office/contracts'
import { clickAt, expectCaret } from '../../support/doc-editing.ts'
import { bodyOf, docRibbonItem, expectSavedAndReopened } from '../../support/doc-format.ts'
import { redoByShortcut, undoByShortcut } from '../../support/doc-ime.ts'
import { docCommandMark, docContentOf, docSnapshot, expectDocUnchanged, focusDoc, setDocSelection, waitForDocCommand } from '../../support/doc-probe.ts'
import { docScene } from '../../support/doc-read-only.ts'
import { docSampleFor } from '../../support/doc-samples.ts'
import { caretPointAt, chooseFromParagraphMenu, paragraphHandle, ribbonTab, showParagraphHandle } from '../../support/doc-tables.ts'
import { expect, test } from '../../support/fixtures.ts'
import { grantClipboard } from '../../support/read-only-checks.ts'
import { loginThroughApi } from '../../support/session.ts'
import { EDITOR_TEST_TIMEOUT, exitEditButton, openAndEnterEditing, openReader, saveAndWait, savedContent, saveStatus, waitForEditorAccess } from '../../support/sheet.ts'

// 打开编辑器的用例：整份 spec 放宽时限（support/sheet.ts 里有实测数字与理由）
test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

/** SDK 合并历史的间隔是 300 毫秒：等过它，之前的编辑就各自进了历史 */
const QUIET_MS = 400

/** 分割线那一段的样式：下边框（DashStyleType.SOLID 是 1）与段后间距 */
const DIVIDER_STYLE = { borderBottom: { padding: 5, color: { rgb: '#CDD0D8' }, width: 1, dashStyle: 1 }, spaceBelow: { v: 10 } }

/** 符号与表情的样本：标题；一段在末尾插符号与表情；一段里有链接 */
const TITLE = '附加能力样本'
const SYMBOL_LINE = '符号与表情：'
const LINK_TEXT = '官网首页'
const LINK_LINE = `请看${LINK_TEXT}了解`
const LINK = { id: 'dex-link', url: 'https://example.com/home' } as const

/** 符号与表情的样本（合规的样本换上这几段正文与一个链接，链接资源与正文一致） */
function symbolSampleFor(unitId: string): string {
  const snapshot = JSON.parse(docSampleFor(unitId)) as { body: Record<string, unknown>, resources: { name: string, data: string }[] }
  const dataStream = `${TITLE}\r${SYMBOL_LINE}\r${LINK_LINE}\r\r\n`
  const linkAt = dataStream.indexOf(LINK_TEXT)
  const ends = [...dataStream].flatMap((char, index) => char === '\r' ? [index] : [])
  snapshot.body = {
    dataStream,
    customBlocks: [],
    customRanges: [{ rangeId: LINK.id, rangeType: HYPERLINK_RANGE_TYPE, startIndex: linkAt, endIndex: linkAt + LINK_TEXT.length - 1, properties: { url: LINK.url } }],
    paragraphs: ends.map((startIndex, index) => ({ startIndex, paragraphId: `dex_para_${index}`, ...(index === 0 ? { paragraphStyle: { namedStyleType: 2 } } : {}) })),
    textRuns: [],
    tables: [],
    sectionBreaks: [],
    customDecorations: [],
  }
  snapshot.resources = snapshot.resources.map(resource => resource.name === 'DOC_HYPER_LINK_PLUGIN'
    ? { ...resource, data: JSON.stringify({ links: [{ id: LINK.id, payload: LINK.url }] }) }
    : resource)
  return JSON.stringify(snapshot)
}

/** 作者打开样本（snapshotFor 省略时是合规的样本）、进入编辑，键盘焦点在正文里；交回文档 id */
async function openSample(page: Page, prefix: string, snapshotFor?: (unitId: string) => string): Promise<string> {
  const s = await docScene(prefix, snapshotFor)
  await loginThroughApi(page, s.author)
  await openAndEnterEditing(page, s.documentId, 'steady')
  await expect(saveStatus(page), '打开不算修改').toHaveText('已保存到云端')
  await focusDoc(page)
  return s.documentId
}

/** 内存里正文的 dataStream */
async function stream(page: Page): Promise<string> {
  return bodyOf(await docSnapshot(page)).dataStream
}

/** s 的 at 处插入 text */
function inserted(s: string, at: number, text: string): string {
  return `${s.slice(0, at)}${text}${s.slice(at)}`
}

/** s 去掉 text 所在的那一段（text 与它的段落结尾） */
function withoutParagraph(s: string, text: string): string {
  const at = s.indexOf(text)
  expect(at, `正文里有“${text}”`).toBeGreaterThanOrEqual(0)
  expect(s.slice(at + text.length, at + text.length + 1), `“${text}”是一整段`).toBe('\r')
  return `${s.slice(0, at)}${s.slice(at + text.length + 1)}`
}

/** text 在 s 里的起点（只出现一次） */
function offsetIn(s: string, text: string): number {
  expect(s.split(text), `“${text}”在正文里只出现一次`).toHaveLength(2)
  return s.indexOf(text)
}

/** 光标放到偏移 at（经探针） */
async function placeCaret(page: Page, at: number): Promise<void> {
  await page.evaluate((offset) => {
    const document = window.__nerveDocProbe?.document
    if (document === undefined)
      throw new Error('页面里没有文字文档的探针')
    document.setSelection(offset, offset)
  }, at)
}

/** 段落结尾在 at 或之后的第一段 */
function paragraphFrom(body: DocBody, at: number): DocParagraph | undefined {
  return body.paragraphs?.find(paragraph => paragraph.startIndex >= at)
}

async function wait(page: Page, ms: number): Promise<void> {
  await page.evaluate(async ms => new Promise(resolve => setTimeout(resolve, ms)), ms)
}

/** 切到功能区“开始”页签，点撤销或重做，等它执行完 */
async function undoOrRedo(page: Page, id: 'univer.command.undo' | 'univer.command.redo'): Promise<void> {
  await ribbonTab(page, '开始').click()
  const mark = await docCommandMark(page)
  await docRibbonItem(page, id).click()
  await waitForDocCommand(page, mark, { phase: 'executed', id })
}

/** 撤销一次内容回到 before，重做一次回到 after（比较内容的口径同只读用例） */
async function expectUndoRedo(page: Page, before: string, after: string, label: string): Promise<void> {
  await wait(page, QUIET_MS)
  await undoOrRedo(page, 'univer.command.undo')
  expect(docContentOf(await docSnapshot(page)), `${label}：撤销之后与之前相同`).toEqual(docContentOf(before))
  await undoOrRedo(page, 'univer.command.redo')
  expect(docContentOf(await docSnapshot(page)), `${label}：重做之后与改过之后相同`).toEqual(docContentOf(after))
  await wait(page, QUIET_MS)
}

/** 平台的 `/` 菜单 */
function slashMenu(page: Page): Locator {
  return page.locator('[data-nerve-slash-menu="menu"]')
}

/** 功能区“插入”页签上的选择器（符号、表情）：点开，在里面点名为 label 的一项，等插入的命令执行完；之后按 Esc 关上（选择器选了之后不关） */
async function pickFromInsertTab(page: Page, menuId: 'doc.menu.insert-symbol' | 'doc.menu.insert-emoji', label: string): Promise<void> {
  const picker = page.locator(menuId === 'doc.menu.insert-symbol' ? '[data-u-comp="ui.symbol-picker"]' : '[data-u-comp="ui.emoji-picker"]')
  await ribbonTab(page, '插入').click()
  await docRibbonItem(page, menuId).click()
  await expect(picker, '选择器打开').toBeVisible()
  const mark = await docCommandMark(page)
  await picker.getByRole('button', { name: label, exact: true }).first().click()
  await waitForDocCommand(page, mark, { phase: 'executed', id: 'doc.command.insert-special-character' })
  await page.keyboard.press('Escape')
  await expect(picker, 'Esc 关上选择器').toBeHidden()
}

/** 光标放到 at，从功能区的选择器插入 label（交给 pickFromInsertTab），交回插入之后的正文 */
async function insertAt(page: Page, at: number, menuId: 'doc.menu.insert-symbol' | 'doc.menu.insert-emoji', label: string): Promise<string> {
  await placeCaret(page, at)
  await pickFromInsertTab(page, menuId, label)
  return stream(page)
}

/** 正文连同链接等区间（SDK 保存的 ICustomRange） */
type BodyWithRanges = DocBody & { readonly customRanges?: readonly Record<string, unknown>[] }

/** 链接的区间（全部区间都应是这一个链接的） */
function linkRanges(snapshotText: string): Record<string, unknown>[] {
  return [...((bodyOf(snapshotText) as BodyWithRanges).customRanges ?? [])]
}

/** 链接只盖住 s 里 text 这一处，地址不变 */
function linkOver(s: string, text: string): Record<string, unknown> {
  const start = offsetIn(s, text)
  return expect.objectContaining({ rangeId: LINK.id, rangeType: HYPERLINK_RANGE_TYPE, startIndex: start, endIndex: start + text.length - 1, properties: expect.objectContaining({ url: LINK.url }) })
}

/** 剪贴板里的文字是这一段（SDK 复制段落时带上段落结尾，去掉末尾的换行再比）。无头 WebKit 读不了剪贴板（M0-P3 报告 §5.2），在 WebKit 上只跳过读取这一步 */
async function expectClipboardParagraph(page: Page, browserName: string, expected: string): Promise<void> {
  if (browserName !== 'chromium')
    return
  const text = await page.evaluate(async () => navigator.clipboard.readText())
  expect(text.replace(/[\r\n]+$/, ''), '剪贴板里是这一段的文字').toBe(expected)
}

/** at 那一段的段落把手：在菜单里点 label，等 command 执行完 */
async function chooseParagraphAction(page: Page, at: number, label: '复制' | '剪切' | '删除', command: string): Promise<void> {
  const mark = await docCommandMark(page)
  await chooseFromParagraphMenu(page, at, [label])
  await waitForDocCommand(page, mark, { phase: 'executed', id: command })
}

/**
 * 拖动 from 那一段的段落把手上的“拖动块”，放到 to 那一段第一行的上沿往下 2 像素：在 to 这一段与上一段的中线之间，SDK 取离得近的那一段，
 * 落点都是 to 这一段的开头。等段落移动的命令执行完
 */
async function dragParagraph(page: Page, from: number, to: number): Promise<void> {
  const target = await caretPointAt(page, to)
  await showParagraphHandle(page, from)
  const grip = paragraphHandle(page).getByRole('button', { name: '拖动块', exact: true })
  await expect(grip, '段落把手上有“拖动块”').toBeVisible()
  // SDK 的弹出层先挂在屏幕外，下一个动画帧才挪过来
  await expect(grip).toBeInViewport()
  const box = await grip.boundingBox()
  if (box === null)
    throw new Error('看不到“拖动块”')
  const mark = await docCommandMark(page)
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(target.x + 10, target.y + 2, { steps: 10 })
  await page.mouse.up()
  await waitForDocCommand(page, mark, { phase: 'executed', id: 'doc.command.move-block' })
}

test.describe('附加能力：分割线、符号与表情、段落把手（M6-P3 S6）@test-build', () => {
  test('附加能力 分割线：`/` 菜单与功能区各插入一条，这一段带下边框与段后间距；在下一段开头按退格拿掉分割线；每一步撤销重做；保存时服务端收下、存下的样式原样，重开一致', async ({ page }) => {
    const documentId = await openSample(page, 'dex-divider')
    const before = await savedContent(page, documentId)

    await test.step('`/` 菜单：在“正文段落”之后新起的空段落里键入 `/`，选“水平分割线”；撤销回到选之前，重做', async () => {
      const base = await stream(page)
      const end = offsetIn(base, '正文段落') + base.slice(offsetIn(base, '正文段落')).indexOf('\r')
      await setDocSelection(page, '正文段落', end - offsetIn(base, '正文段落'))
      await page.keyboard.press('Enter')
      const empty = inserted(base, end, '\r')
      await expect.poll(async () => stream(page), { message: '按回车新起了空段落' }).toBe(empty)
      const at = end + 1
      await wait(page, QUIET_MS)
      await page.keyboard.type('/')
      await expect.poll(async () => stream(page), { message: '`/` 进了正文' }).toBe(inserted(empty, at, '/'))
      await expect(slashMenu(page), '空段落里开平台的菜单').toBeVisible()
      const typed = await docSnapshot(page)
      await wait(page, QUIET_MS)
      const mark = await docCommandMark(page)
      await slashMenu(page).getByRole('option', { name: '水平分割线', exact: true }).click()
      await waitForDocCommand(page, mark, { phase: 'executed', id: 'doc.command.horizontal-line' })
      await expect(slashMenu(page), '选了之后菜单关上').toHaveCount(0)
      const divided = await docSnapshot(page)
      expect(bodyOf(divided).dataStream, '`/` 删去，这个空段落成了分割线，之后新起一个空段落').toBe(inserted(empty, at, '\r'))
      expect(paragraphFrom(bodyOf(divided), at)?.paragraphStyle, '分割线这一段：下边框与段后间距').toEqual(DIVIDER_STYLE)
      await expectUndoRedo(page, typed, divided, '`/` 菜单的分割线')
    })

    await test.step('功能区“插入”页签的“水平分割线”：光标在文末的空段落里；撤销、重做', async () => {
      const base = await docSnapshot(page)
      const s = bodyOf(base).dataStream
      const at = s.length - 2
      expect(s.slice(at), '文末是一个空段落与节的结尾').toBe('\r\n')
      await placeCaret(page, at)
      await ribbonTab(page, '插入').click()
      const mark = await docCommandMark(page)
      await docRibbonItem(page, 'doc.command.horizontal-line').click()
      await waitForDocCommand(page, mark, { phase: 'executed', id: 'doc.command.horizontal-line' })
      const divided = await docSnapshot(page)
      expect(bodyOf(divided).dataStream, '这个空段落成了分割线，之后新起一个空段落').toBe(inserted(s, at, '\r'))
      expect(paragraphFrom(bodyOf(divided), at)?.paragraphStyle, '分割线这一段：下边框与段后间距').toEqual(DIVIDER_STYLE)
      await expectUndoRedo(page, base, divided, '功能区的分割线')
    })

    await test.step('在文末那条分割线下一段的开头按退格：拿掉下边框，空段落与段后间距留着；撤销、重做', async () => {
      const base = await docSnapshot(page)
      const s = bodyOf(base).dataStream
      const divider = s.length - 3
      expect(paragraphFrom(bodyOf(base), divider)?.paragraphStyle, '前提：这一段是分割线').toEqual(DIVIDER_STYLE)
      await focusDoc(page)
      await placeCaret(page, divider + 1)
      const mark = await docCommandMark(page)
      await page.keyboard.press('Backspace')
      await waitForDocCommand(page, mark, { phase: 'executed', id: 'doc.command.remove-horizontal-line' })
      const removed = await docSnapshot(page)
      expect(bodyOf(removed).dataStream, '正文的字不变').toBe(s)
      expect(paragraphFrom(bodyOf(removed), divider)?.paragraphStyle, '下边框拿掉了，段后间距留着').toEqual({ spaceBelow: DIVIDER_STYLE.spaceBelow })
      await wait(page, QUIET_MS)
      await undoByShortcut(page)
      expect(docContentOf(await docSnapshot(page)), '撤销之后分割线回来').toEqual(docContentOf(base))
      await redoByShortcut(page)
      expect(docContentOf(await docSnapshot(page)), '重做之后又拿掉').toEqual(docContentOf(removed))
    })

    await test.step('保存：服务端收下，存下的分割线样式原样；重开一致', async () => {
      const edited = await docSnapshot(page)
      await saveAndWait(page)
      const stored = await savedContent(page, documentId)
      expect(stored.revision, '保存了新的一版').toBeGreaterThan(before.revision)
      expect(docContentOf(stored.text), '保存的内容与内存里的相同').toEqual(docContentOf(edited))
      const s = bodyOf(stored.text).dataStream
      const divider = offsetIn(s, '正文段落') + s.slice(offsetIn(s, '正文段落')).indexOf('\r') + 1
      expect(paragraphFrom(bodyOf(stored.text), divider)?.paragraphStyle, '存下的分割线：下边框与段后间距原样').toEqual(DIVIDER_STYLE)
      expect(paragraphFrom(bodyOf(stored.text), s.length - 3)?.paragraphStyle, '拿掉下边框的那一段：只剩段后间距').toEqual({ spaceBelow: DIVIDER_STYLE.spaceBelow })
      await openReader(page, documentId, 'steady')
      expect(docContentOf(await docSnapshot(page)), '重新打开之后与保存的相同').toEqual(docContentOf(stored.text))
    })
  })

  test('附加能力 符号与表情：功能区的“符号”“表情”插在光标处（表情是代理对），撤销重做；插在链接的两个字之间时并进链接，在链接的开头与末尾时不并进（记下来交给 P4）；保存时服务端收下、链接资源不变，重开一致', async ({ page }) => {
    const documentId = await openSample(page, 'dex-symbols', symbolSampleFor)
    const before = await savedContent(page, documentId)
    const lineEnd = (s: string): number => offsetIn(s, SYMBOL_LINE) + SYMBOL_LINE.length

    await test.step('符号：在“符号与表情：”的末尾插入 ≈；撤销、重做', async () => {
      const base = await docSnapshot(page)
      const s = bodyOf(base).dataStream
      const after = await insertAt(page, lineEnd(s), 'doc.menu.insert-symbol', '≈')
      expect(after, '插在光标处').toBe(inserted(s, lineEnd(s), '≈'))
      await expectUndoRedo(page, base, await docSnapshot(page), '符号')
    })

    await test.step('表情：接着插入 😀（代理对，两个 UTF-16 码元）；撤销、重做', async () => {
      const base = await docSnapshot(page)
      const s = bodyOf(base).dataStream
      const after = await insertAt(page, lineEnd(s) + 1, 'doc.menu.insert-emoji', '嘿嘿')
      expect(after, '插在光标处').toBe(inserted(s, lineEnd(s) + 1, '😀'))
      await expectUndoRedo(page, base, await docSnapshot(page), '表情')
    })

    await test.step('链接的两个字之间插入 ±：并进这个链接（链接盖住“官网±首页”，地址不变）', async () => {
      const s = await stream(page)
      const at = offsetIn(s, LINK_TEXT) + 2
      const after = await insertAt(page, at, 'doc.menu.insert-symbol', '±')
      expect(after).toBe(inserted(s, at, '±'))
      expect(linkRanges(await docSnapshot(page)), '链接并进了插入的符号').toEqual([linkOver(after, '官网±首页')])
    })

    await test.step('链接的开头与末尾各插入 ×：都不并进链接（链接仍只盖住“官网±首页”）', async () => {
      const s = await stream(page)
      const start = offsetIn(s, '官网±首页')
      const atStart = await insertAt(page, start, 'doc.menu.insert-symbol', '×')
      expect(atStart).toBe(inserted(s, start, '×'))
      expect(linkRanges(await docSnapshot(page)), '开头插入的不在链接里').toEqual([linkOver(atStart, '官网±首页')])
      const end = offsetIn(atStart, '官网±首页') + '官网±首页'.length
      const atEnd = await insertAt(page, end, 'doc.menu.insert-symbol', '×')
      expect(atEnd).toBe(inserted(atStart, end, '×'))
      expect(linkRanges(await docSnapshot(page)), '末尾插入的不在链接里').toEqual([linkOver(atEnd, '官网±首页')])
    })

    await test.step('保存：服务端收下（链接资源与正文一致）；重开一致', async () => {
      const edited = await docSnapshot(page)
      await saveAndWait(page)
      const stored = await savedContent(page, documentId)
      expect(stored.revision, '保存了新的一版').toBeGreaterThan(before.revision)
      expect(docContentOf(stored.text), '保存的内容与内存里的相同').toEqual(docContentOf(edited))
      const links = (JSON.parse(stored.text) as { resources: { name: string, data: string }[] }).resources.find(resource => resource.name === 'DOC_HYPER_LINK_PLUGIN')
      expect(JSON.parse(links?.data ?? '{}'), '链接资源仍是这一个链接').toEqual({ links: [{ id: LINK.id, payload: LINK.url }] })
      expect(bodyOf(stored.text).dataStream, '存下的正文').toBe(`${TITLE}\r${SYMBOL_LINE}≈😀\r请看×官网±首页×了解\r\r\n`)
      await openReader(page, documentId, 'steady')
      expect(docContentOf(await docSnapshot(page)), '重新打开之后与保存的相同').toEqual(docContentOf(stored.text))
    })
  })

  test('附加能力 段落把手：显示着时点一下正文，再退出编辑，没有未捕获的异常（UR-062；夹具在用例结束时核对页面错误）', async ({ page }) => {
    await openSample(page, 'dex-handle-exit')
    const at = offsetIn(bodyOf(await docSnapshot(page)).dataStream, '居中段落') + 1
    await showParagraphHandle(page, at)
    await clickAt(page, at)
    await exitEditButton(page).click()
    await waitForEditorAccess(page, 'read', 'steady')
    await expect(exitEditButton(page), '退出了编辑').toHaveCount(0)
  })

  test('附加能力 段落把手：复制（文档不变）、剪切、删除，动的都是把手那一段，光标在哪里都一样（UR-087）；拖动“拖动块”把一段移到另一段之前；每一步撤销重做；保存重开一致', async ({ page, context, browserName }) => {
    await grantClipboard(context, browserName)
    const documentId = await openSample(page, 'dex-handle')

    await test.step('光标在上面的“一级标题”里，复制“居中段落”：文档不变，光标留在原处；剪贴板里是“居中段落”的文字', async () => {
      const base = await docSnapshot(page)
      const s = bodyOf(base).dataStream
      const caret = offsetIn(s, '一级标题') + 2
      await placeCaret(page, caret)
      const mark = await docCommandMark(page)
      await chooseParagraphAction(page, offsetIn(s, '居中段落') + 1, '复制', 'doc.command.copy-current-paragraph')
      await expectDocUnchanged(page, base, mark, '复制：')
      await expectClipboardParagraph(page, browserName, '居中段落')
      await expectCaret(page, caret, '光标留在原处')
    })

    await test.step('光标在“一级标题”里，剪切“右对齐段落”：这一段连同段落结尾拿掉；剪贴板里是这一段的文字；撤销、重做', async () => {
      const base = await docSnapshot(page)
      const s = bodyOf(base).dataStream
      await placeCaret(page, offsetIn(s, '一级标题') + 2)
      await chooseParagraphAction(page, offsetIn(s, '右对齐段落') + 1, '剪切', 'doc.command.cut-current-paragraph')
      const cut = await docSnapshot(page)
      expect(bodyOf(cut).dataStream, '这一段拿掉了').toBe(withoutParagraph(s, '右对齐段落'))
      await expectClipboardParagraph(page, browserName, '右对齐段落')
      await expectUndoRedo(page, base, cut, '剪切')
    })

    await test.step('光标在下面的“五级标题”里，删除“二级标题”：这一段连同段落结尾拿掉；撤销、重做', async () => {
      const base = await docSnapshot(page)
      const s = bodyOf(base).dataStream
      await placeCaret(page, offsetIn(s, '五级标题') + 2)
      await chooseParagraphAction(page, offsetIn(s, '二级标题') + 1, '删除', 'doc.command.delete-current-paragraph')
      const deleted = await docSnapshot(page)
      expect(bodyOf(deleted).dataStream, '这一段拿掉了').toBe(withoutParagraph(s, '二级标题'))
      await expectUndoRedo(page, base, deleted, '删除')
    })

    await test.step('拖动“三级标题”的“拖动块”到“一级标题”之前：这一段连同样式移过去；撤销、重做', async () => {
      const base = await docSnapshot(page)
      const s = bodyOf(base).dataStream
      const target = offsetIn(s, '一级标题')
      await dragParagraph(page, offsetIn(s, '三级标题') + 1, target)
      const moved = await docSnapshot(page)
      expect(bodyOf(moved).dataStream, '“三级标题”这一段移到“一级标题”之前').toBe(inserted(withoutParagraph(s, '三级标题'), target, '三级标题\r'))
      const heading = paragraphFrom(bodyOf(moved), target)
      expect(heading?.paragraphStyle, '移过去的这一段仍是三级标题').toEqual(paragraphFrom(bodyOf(base), offsetIn(s, '三级标题'))?.paragraphStyle)
      await expectUndoRedo(page, base, moved, '拖动')
    })

    await test.step('保存重开一致', async () => {
      await expectSavedAndReopened(page, documentId)
    })
  })
})
