// US-M6-09 `/` 不吞字与平台菜单（M6-P3 S3 spec §9.2；P3 设计 §3.5、§3.11；总设计 §2.2 第 11 条）：装着输入策略时，`/` 由平台插入、只进一次，
// SDK 1.0.1 的段落菜单一律不开；表格之外的空段落里另开平台的菜单（在光标旁边，焦点留在隐藏输入框，↓↑ 回车 Esc 与鼠标），选一项时删去 `/` 再执行。
// - 驱动：键盘经 Playwright（可信的按键）；Safari 中文标点的序列、没有可以取消的 beforeinput 的 input 与组字经 support/doc-ime.ts 在隐藏输入框上
//   派发合成的事件；组字另有本文件的 composeWithDom（组字的文字在 compositionupdate 之前或之后写进输入框：SDK 与策略的 `/` 判定都读输入框的文字，
//   Chromium 派发 update 时输入框里还是上一次的组字文字，S3 spec §1.2）；Chromium 内核另经 CDP 驱动浏览器自己的组字；
// - 文档：回归样本 doc-all 的收敛形态（同 ime.spec.ts）；空段落由在“正文段落”那一段的末尾按回车新起，样本里另有标题之后与表格之后的空段落、空单元格；
// - SDK 的菜单：判定按探针数的 SDK 的 `/` 菜单请求（slashMenuRequests，M6-P3 S10）——SDK 判定要开菜单时在事件里同步发出请求，菜单之后
//   可能来不及渲染、或者渲染之后很快被悬停的重算关上（1.0.1，P3 实施记录 S10“对照用例”一节），不能按几帧之后菜单在不在判定。装着策略时整条
//   用例里一次请求都没有；另外等三帧（SDK 在下一帧把焦点移到它的菜单）之后，焦点还在隐藏输入框里、页面上没有 SDK 的菜单面板（ui 的
//   ContextMenuPanel，212px 宽的那一类）。平台的菜单按它的标记找（data-nerve-slash-menu="menu"）；
// - 撤销：SDK 把 300 毫秒之内的编辑合成一步（docs 的 DEBOUNCE_DELAY，S3 spec §1.4），要分开的两步之间等 QUIET_MS；
// - 对照（地址带 inputPolicy=off）：锁定 SDK 1.0.1 的行为（设计 §3.11），上游修好时这条报出；
// - 页面错误（策略接住的异常经 reportError 上报，同样是页面错误）由夹具在每条用例结束时核对一条也没有。
// 用到探针与测试构建的开关：标签 @test-build
import type { Locator, Page } from '@playwright/test'
import type { CompositionOrder } from '../../../../apps/web/src/editor/testing/ime-records.ts'
import type { DocParagraph } from '../../support/doc-format.ts'
import type { PunctuationKey } from '../../support/doc-ime.ts'
import { startComposition } from '../../support/composition.ts'
import { createUser } from '../../support/database.ts'
import { bodyOf, expectSavedAndReopened } from '../../support/doc-format.ts'
import { chooseImages } from '../../support/doc-images.ts'
import { commitGroup, comparableDocContent, composingGroups, contentWithoutParagraphIds, dispatchImeGroups, redoByShortcut, safariPunctuationGroups, undoByShortcut } from '../../support/doc-ime.ts'
import { docCanvas, docSnapshot, docViewState, executeDocCommand, focusDoc, setDocSelection } from '../../support/doc-probe.ts'
import { createRoundtripDocument, uploadRoundtripImages } from '../../support/doc-roundtrip-documents.ts'
import { convergedTemplate } from '../../support/doc-roundtrip.ts'
import { confirmTableDialog, emptyTableStream, tableDialog } from '../../support/doc-tables.ts'
import { expect, test } from '../../support/fixtures.ts'
import { pressUniverShortcut } from '../../support/keyboard.ts'
import { nextFrames } from '../../support/read-only.ts'
import { loginThroughApi } from '../../support/session.ts'
import { createDocumentThroughApi, EDITOR_TEST_TIMEOUT, editorSurface, enterEditButton, enterEditing, holdLeaseRelease, openAndEnterEditing, saveStatus, startExitInPlace, waitForEditorAccess } from '../../support/sheet.ts'

// 打开编辑器的用例：整份 spec 放宽时限（support/sheet.ts 里有实测数字与理由）
test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

/** `/` 键：Safari 的序列里按下与松开的是它 */
const SLASH_KEY: PunctuationKey = { key: '/', code: 'Slash', keyCode: 191 }

/** 表格的开头：表格、第一行、第一格的起始标记（doc-all 的表格各格都是空的，光标放在第一格的段落里） */
const TABLE_START = '\u001A\u001B\u001C'

/** 菜单的项（S3 spec §4.1；“插入表格”在 M6-P3 S4 加上，S4 spec §4.4；“插入图片”在 M6-P4 S4 加上） */
const MENU_LABELS = ['标题1', '标题2', '标题3', '标题4', '标题5', '有序列表', '无序列表', '任务列表', '水平分割线', '插入表格', '插入图片'] as const

/** 列表项执行之后段落的列表类型（SDK 的 PresetListType） */
const LIST_TYPES: Readonly<Record<string, string>> = { 有序列表: 'ORDER_LIST', 无序列表: 'BULLET_LIST', 任务列表: 'CHECK_LIST' }

/** SDK 合并历史的间隔是 300 毫秒：等过它，之前的编辑就各自进了历史 */
const QUIET_MS = 400

/** 没有 SDK 的菜单：装上探针（进入编辑）以来 SDK 一次 `/` 菜单请求都没有，焦点还在隐藏输入框里，页面上没有 SDK 的菜单面板 */
const NO_SDK_MENU = { requests: 0, focusInInput: true, panel: false }

/** 菜单的左边在光标右侧多远、离视口边缘至少多远（S3 spec §4.2） */
const MENU_GAP = 16
const VIEWPORT_MARGIN = 8

/**
 * 核对菜单与光标对齐时用的视口：菜单约 266px 高，默认 720 高的视口里，样本里“正文段落”之后那个空段落的光标下方放不下它
 * （WebKit 上按规则上移，Chromium 只余 1.6px，P3 实施记录 S3）。调高到 900，对齐这一路在各浏览器上都走得到
 */
const TALL_VIEWPORT = { width: 1280, height: 900 }
/** 核对“下方放不下时上移”用的视口：同一个空段落的光标下方差一百多像素 */
const SHORT_VIEWPORT = { width: 1280, height: 600 }

/**
 * 作者经接口新建 doc-all（收敛的形态），打开、进入编辑，键盘焦点在正文里。search 是地址带的参数（例如 '?inputPolicy=off'）。
 * 交回文档 id
 */
async function openDocAll(page: Page, prefix: string, search = ''): Promise<string> {
  await loginThroughApi(page, await createUser(prefix, '作者'))
  const { documentId } = await createRoundtripDocument(page, convergedTemplate('doc-all'), await uploadRoundtripImages(page))
  if (search === '') {
    await openAndEnterEditing(page, documentId, 'steady')
  }
  else {
    await page.goto(`/documents/${documentId}${search}`)
    await waitForEditorAccess(page, 'read')
    await expect(enterEditButton(page)).toBeVisible()
    await enterEditing(page, 'steady')
  }
  await expect(saveStatus(page), '收敛的形态：打开不算修改').toHaveText('已保存到云端')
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

/** 光标放到 text 往后 offset 个字之前（经探针），交回光标的偏移 */
async function caretAt(page: Page, text: string, offset: number): Promise<number> {
  await setDocSelection(page, text, offset)
  return (await stream(page)).indexOf(text) + offset
}

/** 光标放到偏移 at（经探针），交回 at */
async function caretAtOffset(page: Page, at: number): Promise<number> {
  await page.evaluate((offset) => {
    const document = window.__nerveDocProbe?.document
    if (document === undefined)
      throw new Error('页面里没有文字文档的探针')
    document.setSelection(offset, offset)
  }, at)
  return at
}

/** 光标放到 text 所在段落的末尾（段落结尾之前），交回偏移 */
async function caretAtParagraphEnd(page: Page, text: string): Promise<number> {
  const s = await stream(page)
  const at = s.indexOf(text)
  expect(at, `正文里有“${text}”`).toBeGreaterThanOrEqual(0)
  const end = s.indexOf('\r', at)
  await setDocSelection(page, text, end - at)
  return end
}

/** 在 text 所在段落之后新起一个空段落（在它的末尾按回车），光标在里面；交回光标的偏移 */
async function emptyParagraphAfter(page: Page, text: string): Promise<number> {
  const end = await caretAtParagraphEnd(page, text)
  const before = await stream(page)
  await page.keyboard.press('Enter')
  await expect.poll(async () => stream(page), { message: '按回车新起了空段落' }).toBe(inserted(before, end, '\r'))
  return end + 1
}

/**
 * SDK 的菜单：装上探针（进入编辑）以来 SDK 发出的 `/` 菜单请求的次数（判定按它：请求在事件里同步发出，菜单在不在取决于 SDK 自己的时序）；
 * 另外等三帧（SDK 在下一帧把焦点移到它的菜单），焦点是否还在隐藏输入框里、SDK 的菜单面板在不在
 */
async function sdkMenu(page: Page): Promise<SdkMenuState> {
  return page.evaluate(async () => {
    for (let frame = 0; frame < 3; frame += 1)
      await new Promise(resolve => requestAnimationFrame(() => resolve(null)))
    const probe = window.__nerveDocProbe
    if (probe === undefined)
      throw new Error('页面里没有文字文档的探针')
    const unitId = probe.document.getId()
    return { requests: probe.slashMenuRequests(), focusInInput: document.activeElement?.id === `__editor_${unitId}`, panel: document.querySelector('.univer-w-\\[212px\\]') !== null }
  })
}

/** 装上探针（进入编辑）以来 SDK 发出的 `/` 菜单请求的次数：不等帧，请求在事件里同步发出 */
async function sdkMenuRequests(page: Page): Promise<number> {
  return page.evaluate(() => {
    const probe = window.__nerveDocProbe
    if (probe === undefined)
      throw new Error('页面里没有文字文档的探针')
    return probe.slashMenuRequests()
  })
}

/** 平台的 `/` 菜单 */
function slashMenu(page: Page): Locator {
  return page.locator('[data-nerve-slash-menu="menu"]')
}

/** 菜单里名为 label 的一项 */
function menuOption(page: Page, label: string): Locator {
  return slashMenu(page).getByRole('option', { name: label, exact: true })
}

/** 隐藏输入框上的读屏属性与菜单的当前项 */
async function menuAria(page: Page): Promise<Record<string, string | null>> {
  return page.evaluate(() => {
    const unitId = window.__nerveDocProbe?.document.getId()
    const input = document.getElementById(`__editor_${unitId}`)
    const menu = document.querySelector('[data-nerve-slash-menu="menu"]')
    const active = menu?.querySelector('[aria-selected="true"]')
    return {
      haspopup: input?.getAttribute('aria-haspopup') ?? null,
      expanded: input?.getAttribute('aria-expanded') ?? null,
      controls: input?.getAttribute('aria-controls') ?? null,
      activedescendant: input?.getAttribute('aria-activedescendant') ?? null,
      menuId: menu?.id ?? null,
      role: menu?.getAttribute('role') ?? null,
      activeId: active?.id ?? null,
      active: active?.textContent ?? null,
    }
  })
}

/**
 * 菜单与隐藏输入框（SDK 把它放在光标的左上角）的相对位置：菜单的左上角减去输入框的；光标下方给菜单留的空间（视口的下沿减去边距、
 * 光标的上沿与菜单的高，负数是放不下）；菜单的下沿离视口的下沿多远；菜单是否整个在视口里
 */
async function menuPlacement(page: Page): Promise<{ readonly dx: number, readonly dy: number, readonly width: number, readonly roomBelow: number, readonly bottomGap: number, readonly inViewport: boolean } | undefined> {
  return page.evaluate((margin) => {
    const unitId = window.__nerveDocProbe?.document.getId()
    const input = document.getElementById(`__editor_${unitId}`)
    const menu = document.querySelector('[data-nerve-slash-menu="menu"]')
    if (input === null || menu === null)
      return undefined
    const anchor = input.getBoundingClientRect()
    const box = menu.getBoundingClientRect()
    return {
      dx: box.left - anchor.left,
      dy: box.top - anchor.top,
      width: box.width,
      roomBelow: innerHeight - margin - anchor.top - box.height,
      bottomGap: innerHeight - box.bottom,
      inViewport: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
    }
  }, VIEWPORT_MARGIN)
}

/** 菜单在光标旁边（S3 spec §4.2）：前提是光标下方放得下菜单；左边在光标右侧 16px（插入的 `/` 在光标左侧），上沿与光标的上沿对齐，宽 212px，整个在视口里 */
async function expectMenuBesideCaret(page: Page, label: string): Promise<void> {
  const placement = await menuPlacement(page)
  expect(placement?.roomBelow, `${label}：前提是光标下方放得下菜单`).toBeGreaterThanOrEqual(0)
  expect(placement?.width, `${label}：宽 212px（同 SDK 的菜单面板）`).toBe(212)
  expect(placement?.inViewport, `${label}：整个在视口里`).toBe(true)
  expect(Math.abs((placement?.dx ?? Number.NaN) - MENU_GAP), `${label}：左边在光标右侧 16px`).toBeLessThanOrEqual(1)
  expect(Math.abs(placement?.dy ?? Number.NaN), `${label}：上沿与光标的上沿对齐`).toBeLessThanOrEqual(1)
}

/** 键盘焦点在这份文档的隐藏输入框里 */
async function focusInInput(page: Page): Promise<boolean> {
  return page.evaluate(() => document.activeElement?.id === `__editor_${window.__nerveDocProbe?.document.getId()}`)
}

async function wait(page: Page, ms: number): Promise<void> {
  await page.evaluate(async ms => new Promise(resolve => setTimeout(resolve, ms)), ms)
}

/** at 所在的那一段（段落结尾在 at 或之后的第一个） */
async function paragraphFrom(page: Page, at: number): Promise<DocParagraph | undefined> {
  return bodyOf(await docSnapshot(page)).paragraphs?.find(paragraph => paragraph.startIndex >= at)
}

/** at 起到段落结尾的文字 */
function paragraphText(s: string, at: number): string {
  const end = s.indexOf('\r', at)
  return s.slice(at, end < 0 ? undefined : end)
}

// ---- 组字：写 DOM 的两种时机 ----

type DomTiming = 'before' | 'after'

/** 一次组字：输入法里的文字依次是 updates，按 order 提交 commit；dom 决定组字的文字在 compositionupdate 之前还是之后写进隐藏输入框 */
interface DomComposition {
  readonly updates: readonly string[]
  readonly commit: string
  readonly order: CompositionOrder
  readonly dom: DomTiming
}

/**
 * 向隐藏输入框派发一次组字（写法同 support/doc-ime.ts 的 dispatchImeGroups：每个事件之后清空微任务，各步之间让出一个宏任务），
 * 另外按 dom 的时机把组字的文字写进输入框；提交之后让补发的 end 到点
 */
async function composeWithDom(page: Page, composition: DomComposition): Promise<void> {
  await page.evaluate(async ({ updates, commit, order, dom }) => {
    const input = document.getElementById(`__editor_${window.__nerveDocProbe?.document.getId()}`)
    if (input === null)
      throw new Error('页面里没有文字文档的隐藏输入框')
    const drain = async (): Promise<void> => {
      for (let turn = 0; turn < 20; turn += 1)
        await Promise.resolve()
    }
    const nextTask = async (): Promise<void> => new Promise((resolve) => {
      const channel = new MessageChannel()
      channel.port1.onmessage = () => {
        channel.port1.close()
        resolve()
      }
      channel.port2.postMessage(null)
    })
    const fire = async (event: Event): Promise<void> => {
      input.dispatchEvent(event)
      await drain()
    }
    const update = async (text: string): Promise<void> => {
      if (dom === 'before')
        input.textContent = text
      await fire(new CompositionEvent('compositionupdate', { data: text, bubbles: true, composed: true }))
      if (dom === 'after')
        input.textContent = text
      await fire(new InputEvent('input', { inputType: 'insertCompositionText', data: text, isComposing: true, bubbles: true, composed: true }))
    }
    await fire(new CompositionEvent('compositionstart', { data: '', bubbles: true, composed: true }))
    for (const [index, text] of updates.entries()) {
      if (index > 0)
        await nextTask()
      await update(text)
    }
    await nextTask()
    if (order === 'chrome') {
      await update(commit)
    }
    else {
      input.textContent = commit
      await fire(new InputEvent('input', { inputType: 'deleteCompositionText', data: null, isComposing: true, bubbles: true, composed: true }))
      await fire(new InputEvent('input', { inputType: 'insertFromComposition', data: commit, isComposing: true, bubbles: true, composed: true }))
    }
    await fire(new CompositionEvent('compositionend', { data: commit, bubbles: true, composed: true }))
    await nextTask()
    await new Promise(resolve => setTimeout(resolve, 10))
  }, composition)
}

/** 组字的五种序列（同可行性核对，实施记录 S3）：`/` 起头提交别的字；只组 `/`；中途回到 `/`；中途改成别的再提交 `/`；与 `/` 无关的拼音 */
const COMPOSITION_SEQUENCES: readonly { readonly updates: readonly string[], readonly commit: string }[] = [
  { updates: ['/', '/f', '/fh'], commit: '→' },
  { updates: ['/'], commit: '/' },
  { updates: ['/', '/f', '/'], commit: '/' },
  { updates: ['/', '/f'], commit: '/' },
  { updates: ['n', 'ni'], commit: '你' },
]

/** 比较用的内容：选区不折叠时换成 `/` 要与键入的结果逐项相同，整篇替换时 SDK 给新起的段落随机的 id */
async function replacedContent(page: Page): Promise<unknown> {
  return contentWithoutParagraphIds(await docSnapshot(page))
}

/** 全选到整篇：光标放在“正文段落”的开头，按四次全选（SDK 的全选逐级扩大：段落、整篇，到整篇之后不再变，docs-ui 的 DocSelectAllCommand） */
async function selectWholeDocument(page: Page): Promise<void> {
  await caretAt(page, '正文段落', 0)
  for (let press = 0; press < 4; press += 1) {
    await pressUniverShortcut(page, 'A')
    await wait(page, 150)
  }
}

/** 选区不折叠时提交组字的一处：放好选区的办法；键入 `/` 之后正文的 dataStream（original 是放选区之前的） */
interface RangeSpot {
  readonly name: string
  readonly select: (page: Page) => Promise<void>
  readonly typed: (original: string) => string
}

/** 链接里的两个字（一段普通的选区）；整篇（多段文字选区、表格的矩形选区与整篇的标记，S3 独立审查 M-1 的情形） */
const RANGE_SPOTS: readonly RangeSpot[] = [
  {
    name: '链接里的两个字',
    select: async page => setDocSelection(page, '外部网页', 1, 3),
    typed: (original) => {
      const at = original.indexOf('外部网页') + 1
      return `${original.slice(0, at)}/${original.slice(at + 2)}`
    },
  },
  { name: '整篇（多段、表格与图片）', select: selectWholeDocument, typed: () => '/\r\n' },
]

// ---- 落笔的几处与核对：分支都在这些辅助函数里，用例里只有顺序的操作与断言 ----

/** 表格的结束标记 */
const TABLE_END = '\u000F'

/** 菜单的一项 */
type MenuLabel = typeof MENU_LABELS[number]

/** 选了就生效的九项。“插入表格”“插入图片”另经对话框与上传，它们的撤销、重做与重开在 tables.spec.ts、images.spec.ts */
const DIRECT_LABELS: readonly MenuLabel[] = MENU_LABELS.filter(label => label !== '插入表格' && label !== '插入图片')

/** SDK 的菜单（sdkMenu 交回的） */
interface SdkMenuState {
  /** 装上探针（进入编辑）以来 SDK 发出的 `/` 菜单请求的次数 */
  readonly requests: number
  readonly focusInInput: boolean
  readonly panel: boolean
}

/** 一处落笔：放光标的办法（交回光标的偏移），键入 `/` 之后该不该开平台菜单 */
interface SlashSpot {
  readonly name: string
  readonly place: (page: Page) => Promise<number>
  readonly menu: boolean
}

/** 样本里已有的空段落：find 从正文里找出它的段落结尾，核对前一个字是 previous（段落之间的边界），光标放进去；交回光标的偏移 */
async function existingEmptyParagraph(page: Page, find: (text: string) => number, previous: string): Promise<number> {
  const text = await stream(page)
  const at = find(text)
  expect([text.charAt(at - 1), text.charAt(at)], '前提：光标前后都是段落的边界').toEqual([previous, '\r'])
  return caretAtOffset(page, at)
}

/** 键盘键入 `/` 的几处 */
const TYPED_SPOTS: readonly SlashSpot[] = [
  { name: '行首', place: async page => caretAt(page, '正文段落', 0), menu: false },
  { name: '行中', place: async page => caretAt(page, '中英文混排', 0), menu: false },
  { name: '行尾', place: async page => caretAtParagraphEnd(page, '正文段落'), menu: false },
  { name: '空单元格', place: async page => caretAt(page, TABLE_START, TABLE_START.length), menu: false },
  // 样本里“五级标题”之后是一个空段落；表格结束标记之后紧跟一个空段落（其后还有一个空段落与分节符）
  { name: '标题之后的空段落', place: async page => existingEmptyParagraph(page, text => text.indexOf('\r', text.indexOf('五级标题')) + 1, '\r'), menu: true },
  { name: '表格之后的空段落', place: async page => existingEmptyParagraph(page, text => text.lastIndexOf(TABLE_END) + 1, TABLE_END), menu: true },
]

/** 不经键盘键入 `/` 的两路：Safari 中文标点的序列；没有可以取消的 beforeinput、只有 input（输入框里的文字由 dispatchImeGroups 写入） */
const ROUTES: readonly { readonly name: string, readonly send: (page: Page) => Promise<void> }[] = [
  { name: 'Safari 中文标点的序列', send: async page => dispatchImeGroups(page, safariPunctuationGroups('/', SLASH_KEY)) },
  { name: 'input 那一路', send: async page => dispatchImeGroups(page, [[{ type: 'input', inputType: 'insertText', data: '/', isComposing: false }]]) },
]

/** 两路各自核对的几处 */
const ROUTE_SPOTS: readonly SlashSpot[] = [
  { name: '空段落', place: async page => emptyParagraphAfter(page, '正文段落'), menu: true },
  { name: '非空段落', place: async page => caretAt(page, '中英文混排', 0), menu: false },
  { name: '空单元格', place: async page => caretAt(page, TABLE_START, TABLE_START.length), menu: false },
]

/**
 * 在 spot 键入 `/`（send 给出怎么键入），等它进了正文、只一次：交回 SDK 的菜单与平台菜单的个数（sdkMenu 等过三帧之后再数；
 * 平台菜单与插入在同一个事件里打开）。平台菜单开着就按 Esc 关上
 */
async function slashOutcome(page: Page, spot: SlashSpot, send: () => Promise<void>): Promise<{ readonly sdk: SdkMenuState, readonly menus: number }> {
  const at = await spot.place(page)
  const before = await stream(page)
  await send()
  await expect.poll(async () => stream(page), { message: `${spot.name}：只进一次` }).toBe(inserted(before, at, '/'))
  const sdk = await sdkMenu(page)
  const menus = await slashMenu(page).count()
  if (menus > 0) {
    await page.keyboard.press('Escape')
    await expect(slashMenu(page), `${spot.name}：Esc 关上`).toHaveCount(0)
  }
  return { sdk, menus }
}

/** 菜单的当前项 */
async function activeItem(page: Page): Promise<string | null> {
  return (await menuAria(page)).active ?? null
}

/** 选菜单里的 label：从第一项起按 ↓ 到它，核对当前项，回车 */
async function chooseByKeys(page: Page, label: MenuLabel): Promise<void> {
  for (let step = 0; step < MENU_LABELS.indexOf(label); step += 1)
    await page.keyboard.press('ArrowDown')
  expect(await activeItem(page), `当前项是“${label}”`).toBe(label)
  await page.keyboard.press('Enter')
}

/** 按键选 label；“插入图片”会打开文件框，选一张 */
async function pickByKeys(page: Page, label: MenuLabel): Promise<void> {
  if (label === '插入图片')
    await chooseImages(page, async () => chooseByKeys(page, label), ['rgba-text.png'])
  else
    await chooseByKeys(page, label)
}

/**
 * 选了 label 之后：`/` 已删去，at 那一段有了这一项的效果（base 是键入 `/` 之前的正文）。“插入表格”先打开选行列的对话框（同功能区），
 * 按默认的 3 行 5 列确定：表格插在这个空段落的位置（前面已是段落的边界，不另起段落），光标在第一格。“插入图片”的图片插在这个
 * 空段落里
 */
async function expectItemApplied(page: Page, label: MenuLabel, at: number, base: string): Promise<void> {
  if (label === '插入表格') {
    await expect(tableDialog(page), '打开选行列的对话框').toBeVisible()
    expect(await stream(page), '`/` 删去，对话框开着时正文没有别的变化').toBe(base)
    await confirmTableDialog(page)
    await expect.poll(async () => stream(page), { message: '插入 3 行 5 列的空表格' }).toBe(inserted(base, at, `${emptyTableStream(3, 5)}\r`))
    expect((await docViewState(page))?.selection, '光标在第一格').toEqual({ start: at + 3, end: at + 3 })
    return
  }
  if (label === '插入图片') {
    await expect.poll(async () => stream(page), { message: '`/` 删去，图片在这个空段落里' }).toBe(inserted(base, at, '\b'))
    return
  }
  if (label === '水平分割线') {
    await expect.poll(async () => stream(page), { message: '`/` 删去，插入一个带分割线的段落' }).toBe(inserted(base, at, '\r'))
    expect((await paragraphFrom(page, at))?.paragraphStyle?.borderBottom, '新段落带下边框（分割线）').toBeDefined()
    return
  }
  await expect.poll(async () => stream(page), { message: '`/` 删去' }).toBe(base)
  const paragraph = await paragraphFrom(page, at)
  if (label.startsWith('标题'))
    expect(paragraph?.paragraphStyle?.namedStyleType, `成了${label}`).toBe(3 + Number(label.slice(2)))
  else
    expect(paragraph?.bullet?.listType, `成了${label}`).toBe(LIST_TYPES[label])
}

/** s 相对 base：恰是在 at 处插入了一段文字时交回这段文字（没有变化时为空），否则交回“（别处也变了）” */
function insertedText(s: string, base: string, at: number): string {
  const text = s.slice(at, at + s.length - base.length)
  return s === inserted(base, at, text) ? text : '（别处也变了）'
}

/**
 * 新起的空段落里键入 `/`，隔 gap 毫秒按回车选“标题1”，等过合并历史的间隔之后逐次撤销，直到回到键入之前（最多 3 次）：
 * 交回选了之后与每次撤销之后的样子——光标处插入的文字 | 这一段的样式（与键入之前相同时记作“原样”）
 */
async function undoAfterPicking(page: Page, gap: number): Promise<string[]> {
  const at = await emptyParagraphAfter(page, '正文段落')
  await wait(page, QUIET_MS)
  const base = await stream(page)
  const styleOf = async (): Promise<unknown> => (await paragraphFrom(page, at))?.paragraphStyle?.namedStyleType
  const baseStyle = await styleOf()
  const look = async (): Promise<string> => {
    const style = await styleOf()
    return `${insertedText(await stream(page), base, at)}|${style === baseStyle ? '原样' : String(style)}`
  }
  const start = await look()
  await page.keyboard.type('/')
  await expect(slashMenu(page)).toBeVisible()
  if (gap > 0)
    await wait(page, gap)
  await page.keyboard.press('Enter')
  await expect.poll(look, { message: '成了标题1，`/` 删去' }).toBe('|4')
  await wait(page, QUIET_MS)
  let current = await look()
  const trace = [current]
  for (let undo = 1; undo <= 3 && current !== start; undo += 1) {
    await undoByShortcut(page)
    current = await look()
    trace.push(`撤销${undo}:${current}`)
  }
  await wait(page, QUIET_MS)
  return trace
}

/** 画布上方的一点（同 focusDoc 点的地方，样本的标题一带） */
async function titlePoint(page: Page): Promise<{ readonly x: number, readonly y: number }> {
  const box = await docCanvas(page).boundingBox()
  if (box === null)
    throw new Error('看不到文字文档的画布')
  return { x: box.x + box.width / 2, y: box.y + 120 }
}

/** 核对样式的一处：落笔的地方，键入之前要做的（例如执行加粗） */
interface StyleSpot {
  readonly name: string
  readonly text: string
  readonly offset: number
  readonly prepare?: (page: Page) => Promise<void>
}

const STYLE_SPOTS: readonly StyleSpot[] = [
  {
    name: '刚执行了加粗',
    text: '中英文混排',
    offset: 0,
    prepare: async (page) => {
      expect((await executeDocCommand(page, 'doc.command.set-inline-format-bold')).error, '加粗执行了').toBeUndefined()
    },
  },
  { name: '链接里', text: '外部网页', offset: 2 },
  { name: '标题里', text: '一级标题', offset: 2 },
]

/** 正文里的样式、自定义区间与修饰（用到的部分） */
interface StyledBody {
  readonly textRuns?: readonly { readonly st: number, readonly ed: number, readonly ts?: unknown }[]
  readonly customRanges?: readonly { readonly startIndex: number, readonly endIndex: number, readonly rangeType: number, readonly rangeId?: string }[]
  readonly customDecorations?: readonly { readonly startIndex: number, readonly endIndex: number }[]
}

/** 在 spot 键入 ch：交回这个字的样式、所在的链接等区间与修饰的个数；之后撤销，回到键入之前 */
async function typedLook(page: Page, spot: StyleSpot, ch: string): Promise<unknown> {
  const at = await caretAt(page, spot.text, spot.offset)
  await spot.prepare?.(page)
  const before = await stream(page)
  await page.keyboard.type(ch)
  await expect.poll(async () => stream(page), { message: `${spot.name}：${ch} 进了正文` }).toBe(inserted(before, at, ch))
  const body = (JSON.parse(await docSnapshot(page)) as { body: StyledBody }).body
  const run = (body.textRuns ?? []).find(item => item.st <= at && at < item.ed)
  const ranges = (body.customRanges ?? []).filter(item => item.startIndex <= at && at <= item.endIndex).map(item => ({ rangeType: item.rangeType, rangeId: item.rangeId }))
  const decorations = (body.customDecorations ?? []).filter(item => item.startIndex <= at && at <= item.endIndex).length
  await undoByShortcut(page)
  await expect.poll(async () => stream(page), { message: `${spot.name}：撤销 ${ch}` }).toBe(before)
  return { ts: run?.ts ?? {}, ranges, decorations }
}

/** 选了一项之后接着键入的两种情形：`/` 不带样式；先经工具栏的命令加粗（`/` 随之加粗） */
const AFTER_PICK_SPOTS: readonly { readonly name: string, readonly bold: boolean }[] = [
  { name: '`/` 不带样式', bold: false },
  { name: '先加粗（`/` 随之加粗）', bold: true },
]

/** 把新起的空段落 at 设成标题1 的一种做法（base 是这时的正文） */
type HeadingRoute = (page: Page, at: number, base: string) => Promise<void>

/** 平台：键入 `/`，按键选“标题1”（平台删去 `/` 再执行这一项，S3 spec §4.6） */
async function headingBySlash(page: Page, at: number, base: string): Promise<void> {
  await page.keyboard.type('/')
  await expect(slashMenu(page)).toBeVisible()
  await chooseByKeys(page, '标题1')
  await expectItemApplied(page, '标题1', at, base)
}

/** SDK 自己的等价操作：键入 a、退格（同一条 delete-left），再直接执行标题1 的命令 */
async function headingAfterBackspace(page: Page, at: number, base: string): Promise<void> {
  await page.keyboard.type('a')
  await expect.poll(async () => stream(page), { message: 'a 进了正文' }).toBe(inserted(base, at, 'a'))
  await page.keyboard.press('Backspace')
  await expect.poll(async () => stream(page), { message: '退格删去 a' }).toBe(base)
  expect((await executeDocCommand(page, 'doc.command.h1-heading')).error, '标题1 执行了').toBeUndefined()
  expect((await paragraphFrom(page, at))?.paragraphStyle?.namedStyleType, '成了标题1').toBe(4)
}

/**
 * 新起的空段落里（bold 时先加粗）按 route 设成标题1，再键入 x：交回 x 的样式与这一段的命名样式。delete-left 把被删的字的样式写进样式缓存
 * （docs-ui :6241），选了一项之后接着键入的字带不带它，由这一项的命令决定（S3 独立审查观察 5）
 */
async function typedAfterHeading(page: Page, bold: boolean, route: HeadingRoute): Promise<unknown> {
  const at = await emptyParagraphAfter(page, '正文段落')
  await wait(page, QUIET_MS)
  const base = await stream(page)
  if (bold)
    expect((await executeDocCommand(page, 'doc.command.set-inline-format-bold')).error, '加粗执行了').toBeUndefined()
  await route(page, at, base)
  await page.keyboard.type('x')
  await expect.poll(async () => stream(page), { message: 'x 进了正文' }).toBe(inserted(base, at, 'x'))
  const run = ((JSON.parse(await docSnapshot(page)) as { body: StyledBody }).body.textRuns ?? []).find(item => item.st <= at && at < item.ed)
  return { ts: run?.ts ?? {}, named: (await paragraphFrom(page, at))?.paragraphStyle?.namedStyleType }
}

/**
 * 新起的空段落里先键入 ch，静候 QUIET_MS，再组字“ni hao”、按 order 的顺序提交“你好”：交回上屏之后、逐次撤销直到回到键入之前（最多 5 次）、
 * 再逐次重做的样子——这一段的文字（键入的字换成 X）| 正文长度的变化。
 * 键入与组字之间的静候：键入的字是防抖的改动，300 毫秒之内组字就与组字合成一步，否则各成一步。不等时这个间隔取决于机器的快慢，
 * 两边一步、两步不定（分支 CI #126 的 Linux WebKit，两次运行互换；P3 实施记录 S9）；等过之后两边都是两步
 */
async function typeThenComposeTrace(page: Page, ch: string, order: CompositionOrder): Promise<string[]> {
  const at = await emptyParagraphAfter(page, '正文段落')
  await wait(page, QUIET_MS)
  const base = await stream(page)
  const look = async (): Promise<string> => {
    const text = await stream(page)
    return `${paragraphText(text, at).split(ch).join('X')}|${text.length - base.length}`
  }
  await page.keyboard.type(ch)
  await wait(page, QUIET_MS)
  await dispatchImeGroups(page, [...composingGroups(['n', 'ni', 'ni h', 'ni ha', 'ni hao']), commitGroup(order, '你好')])
  await wait(page, 10)
  await expect.poll(async () => stream(page), { message: `${order}/${ch}：上屏` }).toBe(inserted(base, at, `${ch}你好`))
  await wait(page, QUIET_MS)
  const trace = [await look()]
  let undos = 0
  while (undos < 5 && await stream(page) !== base) {
    await undoByShortcut(page)
    undos += 1
    trace.push(`撤销${undos}:${await look()}`)
  }
  for (let redo = 1; redo <= undos; redo += 1) {
    await redoByShortcut(page)
    trace.push(`重做${redo}:${await look()}`)
  }
  await wait(page, QUIET_MS)
  return trace
}

test.describe('US-M6-09 `/` 不吞字与平台菜单（装着输入策略）', { tag: '@test-build' }, () => {
  test('US-M6-09 空段落里键入 `/`：`/` 进正文一次；平台菜单在光标旁边打开、列出十一项，读屏属性齐全，焦点留在隐藏输入框；SDK 的菜单不开；Esc 关上；保存重开之后 `/` 还在', async ({ page }) => {
    await page.setViewportSize(TALL_VIEWPORT)
    const documentId = await openDocAll(page, 'slash-empty')
    const at = await emptyParagraphAfter(page, '正文段落')
    const before = await stream(page)
    await page.keyboard.type('/')
    await expect.poll(async () => stream(page), { message: '`/` 进了正文、只一次' }).toBe(inserted(before, at, '/'))
    await expect(slashMenu(page), '平台菜单打开').toBeVisible()
    await expect(slashMenu(page).getByRole('option'), '列出十一项，按这个先后').toHaveText([...MENU_LABELS])
    expect(await sdkMenu(page), 'SDK 的菜单不开，焦点留在隐藏输入框').toEqual(NO_SDK_MENU)
    const aria = await menuAria(page)
    expect(aria, '读屏：listbox，输入框上指着菜单与当前项（第一项）').toMatchObject({ haspopup: 'listbox', expanded: 'true', role: 'listbox', active: '标题1' })
    expect(aria.controls, 'aria-controls 指着菜单').toBe(aria.menuId)
    expect(aria.activedescendant, 'aria-activedescendant 指着当前项').toBe(aria.activeId)
    await expectMenuBesideCaret(page, '键入 `/`')
    await page.keyboard.press('Escape')
    await expect(slashMenu(page), 'Esc 关上').toHaveCount(0)
    expect(await menuAria(page), '关上之后输入框上的四个属性都去掉').toMatchObject({ haspopup: null, expanded: null, controls: null, activedescendant: null })
    expect(await stream(page), 'Esc 不改正文').toBe(inserted(before, at, '/'))
    expect(await focusInInput(page), 'Esc 之后焦点还在隐藏输入框').toBe(true)
    await expectSavedAndReopened(page, documentId)
    expect(await stream(page), '重开之后 `/` 还在').toBe(inserted(before, at, '/'))
  })

  test('US-M6-09 非空段落（行首、行中、行尾）与空单元格里键入 `/`：只进一次，两种菜单都不开；标题之后与表格之后的空段落开平台菜单', async ({ page }) => {
    await openDocAll(page, 'slash-spots')
    for (const spot of TYPED_SPOTS) {
      await test.step(spot.name, async () => {
        const outcome = await slashOutcome(page, spot, async () => page.keyboard.type('/'))
        expect(outcome, `${spot.name}：SDK 的菜单不开；表格之外的空段落开一个平台菜单，别处不开`).toEqual({ sdk: NO_SDK_MENU, menus: Number(spot.menu) })
      })
    }
  })

  test('US-M6-09 空段落开头打 `/usr/bin`：一个字不丢，菜单随第二个字关上', async ({ page }) => {
    await openDocAll(page, 'slash-path')
    const at = await emptyParagraphAfter(page, '正文段落')
    const before = await stream(page)
    await page.keyboard.type('/')
    await expect(slashMenu(page)).toBeVisible()
    await page.keyboard.type('u')
    await expect(slashMenu(page), '第二个字关上菜单').toHaveCount(0)
    await page.keyboard.type('sr/bin')
    await expect.poll(async () => stream(page), { message: '一个字不丢' }).toBe(inserted(before, at, '/usr/bin'))
    await expect(slashMenu(page), '非空段落里的 `/` 不开菜单').toHaveCount(0)
    expect(await sdkMenu(page)).toEqual(NO_SDK_MENU)
  })

  test('US-M6-09 视口矮、光标下方放不下菜单：菜单上移，下沿离视口的下沿 8px，左边仍在光标右侧 16px', async ({ page }) => {
    await page.setViewportSize(SHORT_VIEWPORT)
    await openDocAll(page, 'slash-short')
    await emptyParagraphAfter(page, '正文段落')
    await page.keyboard.type('/')
    await expect(slashMenu(page)).toBeVisible()
    const placement = await menuPlacement(page)
    expect(placement?.roomBelow, '前提：光标下方放不下菜单').toBeLessThan(0)
    expect(Math.abs((placement?.bottomGap ?? Number.NaN) - VIEWPORT_MARGIN), '下沿离视口的下沿 8px').toBeLessThanOrEqual(1)
    expect(Math.abs((placement?.dx ?? Number.NaN) - MENU_GAP), '左边仍在光标右侧 16px').toBeLessThanOrEqual(1)
    expect(placement?.inViewport, '整个在视口里').toBe(true)
  })

  test('US-M6-09 菜单的按键：↓↑ 换当前项、到头回绕；回车逐项执行（每项在新的空段落里核对效果，`/` 已删去，菜单关上）', async ({ page }) => {
    await openDocAll(page, 'slash-keys')
    await emptyParagraphAfter(page, '正文段落')
    await page.keyboard.type('/')
    await expect(slashMenu(page)).toBeVisible()
    await page.keyboard.press('ArrowUp')
    expect(await activeItem(page), '第一项按 ↑ 回绕到最后一项').toBe('插入图片')
    await page.keyboard.press('ArrowDown')
    expect(await activeItem(page), '最后一项按 ↓ 回绕到第一项').toBe('标题1')
    await page.keyboard.press('ArrowDown')
    const aria = await menuAria(page)
    expect(aria.active).toBe('标题2')
    expect(aria.activedescendant, 'aria-activedescendant 跟着变').toBe(aria.activeId)
    await page.keyboard.press('Escape')

    for (const label of MENU_LABELS) {
      await test.step(label, async () => {
        const at = await emptyParagraphAfter(page, '正文段落')
        const base = await stream(page)
        await page.keyboard.type('/')
        await expect(slashMenu(page)).toBeVisible()
        await pickByKeys(page, label)
        await expect(slashMenu(page), '回车之后菜单关上').toHaveCount(0)
        await expectItemApplied(page, label, at, base)
        expect(await focusInInput(page), '焦点还在隐藏输入框').toBe(true)
      })
    }
    expect(await sdkMenu(page)).toEqual(NO_SDK_MENU)
  })

  test('US-M6-09 选了就生效的九项（标题1～5、三种列表、水平分割线）：各撤销一次 `/` 回来、这一段回到原来的样子，重做一次这一项回来；保存重开一致', async ({ page }) => {
    const documentId = await openDocAll(page, 'slash-redo')
    for (const label of DIRECT_LABELS) {
      await test.step(label, async () => {
        const at = await emptyParagraphAfter(page, '正文段落')
        const base = await stream(page)
        const blank = await paragraphFrom(page, at)
        await page.keyboard.type('/')
        await expect(slashMenu(page)).toBeVisible()
        // 键入 `/` 与选这一项之间等过合并历史的间隔：两步分得开
        await wait(page, QUIET_MS)
        await chooseByKeys(page, label)
        await expectItemApplied(page, label, at, base)
        await wait(page, QUIET_MS)
        await undoByShortcut(page)
        await expect.poll(async () => stream(page), { message: '撤销一次：`/` 回来' }).toBe(inserted(base, at, '/'))
        expect({ ...await paragraphFrom(page, at), startIndex: at }, '这一段回到原来的样子').toEqual(blank)
        await redoByShortcut(page)
        await expectItemApplied(page, label, at, base)
        await wait(page, QUIET_MS)
      })
    }
    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-09 选一项之后撤销：键入与选之间隔 400 毫秒时，撤销一次 `/` 回来、这一项撤回，再撤销一次 `/` 去掉；立即选时撤销一次全部撤回', async ({ page }) => {
    await openDocAll(page, 'slash-undo')
    expect(await undoAfterPicking(page, QUIET_MS), '隔 400 毫秒').toEqual(['|4', '撤销1:/|原样', '撤销2:|原样'])
    expect(await undoAfterPicking(page, 0), '立即选').toEqual(['|4', '撤销1:|原样'])
  })

  test('US-M6-09 鼠标：移入换当前项、点击执行；点菜单之外关上菜单；焦点一直在隐藏输入框', async ({ page }) => {
    await openDocAll(page, 'slash-mouse')
    const at = await emptyParagraphAfter(page, '正文段落')
    const base = await stream(page)
    await page.keyboard.type('/')
    await expect(slashMenu(page)).toBeVisible()
    await menuOption(page, '有序列表').hover()
    await expect.poll(async () => activeItem(page), { message: '移入换当前项' }).toBe('有序列表')
    expect(await focusInInput(page), '移入时焦点在隐藏输入框').toBe(true)
    await menuOption(page, '无序列表').click()
    await expect(slashMenu(page), '点击之后菜单关上').toHaveCount(0)
    await expect.poll(async () => (await paragraphFrom(page, at))?.bullet?.listType, { message: '执行了点的那一项' }).toBe('BULLET_LIST')
    expect(await stream(page), '`/` 删去').toBe(base)
    expect(await focusInInput(page), '点击之后焦点还在隐藏输入框').toBe(true)

    const second = await emptyParagraphAfter(page, '正文段落')
    const before = await stream(page)
    await page.keyboard.type('/')
    await expect(slashMenu(page)).toBeVisible()
    const point = await titlePoint(page)
    await page.mouse.click(point.x, point.y)
    await expect(slashMenu(page), '点菜单之外关上').toHaveCount(0)
    expect(await stream(page), '`/` 留在正文里').toBe(inserted(before, second, '/'))
  })

  test('US-M6-09 Safari 中文标点的序列（insertText 的 beforeinput，之后 keyCode 229 的按下）与 input 那一路（没有可以取消的 beforeinput）：`/` 只进一次，SDK 的菜单不开；空段落开平台菜单，别处不开', async ({ page }) => {
    await openDocAll(page, 'slash-safari')
    for (const route of ROUTES) {
      for (const spot of ROUTE_SPOTS) {
        await test.step(`${route.name}，${spot.name}`, async () => {
          const outcome = await slashOutcome(page, spot, async () => route.send(page))
          expect(outcome, `${route.name}，${spot.name}：SDK 的菜单不开；表格之外的空段落开一个平台菜单，别处不开`).toEqual({ sdk: NO_SDK_MENU, menus: Number(spot.menu) })
        })
      }
    }
  })

  test('US-M6-09 组字里的 `/`：两种写 DOM 的时机 × 两种提交顺序 × 五种序列，SDK 的菜单不开，上屏、撤销、重做正确；空段落里组字提交 `/` 时平台菜单打开', async ({ page }) => {
    await openDocAll(page, 'slash-composition')
    for (const dom of ['before', 'after'] as const) {
      for (const order of ['chrome', 'webkit'] as const) {
        for (const sequence of COMPOSITION_SEQUENCES) {
          const label = `${dom}/${order}/${sequence.updates.join(',')}→${sequence.commit}`

          await test.step(label, async () => {
            const at = await caretAt(page, '中英文混排', 0)
            const beforeStream = await stream(page)
            const before = comparableDocContent(await docSnapshot(page))
            await composeWithDom(page, { ...sequence, order, dom })
            expect(await sdkMenu(page), `${label}：SDK 的菜单不开`).toEqual(NO_SDK_MENU)
            await expect(slashMenu(page), `${label}：非空段落不开平台菜单`).toHaveCount(0)
            expect(await stream(page), `${label}：上屏`).toBe(inserted(beforeStream, at, sequence.commit))
            const after = comparableDocContent(await docSnapshot(page))
            await undoByShortcut(page)
            expect(comparableDocContent(await docSnapshot(page)), `${label}：撤销一次回到之前`).toEqual(before)
            await redoByShortcut(page)
            expect(comparableDocContent(await docSnapshot(page)), `${label}：重做一次回到上屏之后`).toEqual(after)
            await undoByShortcut(page)
            expect(await stream(page), `${label}：撤销回到之前`).toBe(beforeStream)
          })
        }
      }
    }
    for (const order of ['chrome', 'webkit'] as const) {
      for (const dom of ['before', 'after'] as const) {
        await test.step(`空段落：${dom}/${order} 组字提交 \`/\``, async () => {
          const at = await emptyParagraphAfter(page, '正文段落')
          const before = await stream(page)
          await composeWithDom(page, { updates: ['/'], commit: '/', order, dom })
          expect(await stream(page), '`/` 只进一次').toBe(inserted(before, at, '/'))
          expect(await sdkMenu(page), 'SDK 的菜单不开').toEqual(NO_SDK_MENU)
          await expect(slashMenu(page), '平台菜单打开').toBeVisible()
          await page.keyboard.press('Escape')
        })
      }
    }
  })

  test('US-M6-09 Chromium 内核：经 CDP 驱动浏览器自己的组字，`/` 起头提交别的字、只提交 `/`：SDK 的菜单不开，上屏、撤销正确；空段落里提交 `/` 开平台菜单、在光标旁边（输入框容器随组字的文字滚动不关菜单）', async ({ page, browserName }) => {
    // eslint-disable-next-line playwright/no-skipped-test -- WebKit 没有驱动输入法的接口（CDP 的 Input.imeSetComposition 只在 Chromium 内核里有）；WebKit 上的组字由合成的两种顺序核对
    test.skip(browserName !== 'chromium', '只有 Chromium 内核有 CDP 的输入法接口')
    await page.setViewportSize(TALL_VIEWPORT)
    await openDocAll(page, 'slash-cdp')
    const cases: readonly { readonly updates: readonly string[], readonly commit: string }[] = [
      { updates: ['/', '/f'], commit: '→' },
      { updates: ['/'], commit: '/' },
    ]
    for (const item of cases) {
      await test.step(`${item.updates.join(',')}→${item.commit}`, async () => {
        const at = await caretAt(page, '中英文混排', 0)
        const before = await stream(page)
        const composition = await startComposition(page, browserName)
        for (const text of item.updates)
          await composition.update(text)
        await composition.commit(item.commit)
        await expect.poll(async () => stream(page), { message: '上屏' }).toBe(inserted(before, at, item.commit))
        expect(await sdkMenu(page), 'SDK 的菜单不开').toEqual(NO_SDK_MENU)
        await expect(slashMenu(page), '非空段落不开平台菜单').toHaveCount(0)
        await undoByShortcut(page)
        expect(await stream(page), '撤销回到之前').toBe(before)
      })
    }
    const at = await emptyParagraphAfter(page, '正文段落')
    const before = await stream(page)
    const composition = await startComposition(page, browserName)
    await composition.update('/')
    await composition.commit('/')
    await expect.poll(async () => stream(page), { message: '空段落：`/` 只进一次' }).toBe(inserted(before, at, '/'))
    expect(await sdkMenu(page), '空段落：SDK 的菜单不开').toEqual(NO_SDK_MENU)
    await expect(slashMenu(page), '空段落：平台菜单打开').toBeVisible()
    // 组字的文字进出隐藏输入框时，SDK 包着它的 1px 父元素随之滚动；滚回原处之后菜单还开着、在光标旁边
    await wait(page, QUIET_MS)
    await expect(slashMenu(page), '空段落：输入框容器的滚动不关菜单').toBeVisible()
    await expectMenuBesideCaret(page, '空段落')
  })

  test('US-M6-09 样式：刚执行了加粗、在链接里、在标题里，平台插入的 `/` 与键入的 a 样式、链接与修饰相同', async ({ page }) => {
    await openDocAll(page, 'slash-style')
    for (const spot of STYLE_SPOTS) {
      await test.step(spot.name, async () => {
        const typed = await typedLook(page, spot, 'a')
        const slash = await typedLook(page, spot, '/')
        expect(slash, `${spot.name}：\`/\` 与 a 的样式、链接与修饰相同`).toEqual(typed)
      })
    }
  })

  test('US-M6-09 选了标题1 之后接着键入（`/` 不带样式、先加粗两种）：键入的字的样式与 SDK 自己的等价操作（键入一个字、退格、直接执行标题1）相同（S3 独立审查观察 5）', async ({ page }) => {
    await openDocAll(page, 'slash-after-pick')
    for (const spot of AFTER_PICK_SPOTS) {
      await test.step(spot.name, async () => {
        const native = await typedAfterHeading(page, spot.bold, headingAfterBackspace)
        const picked = await typedAfterHeading(page, spot.bold, headingBySlash)
        expect(picked, `${spot.name}：选了标题1 之后键入的字与 SDK 的等价操作相同`).toEqual(native)
      })
    }
  })

  test('US-M6-09 菜单开着时接着打字、组字（两种提交顺序）：一个字也不丢，菜单关上', async ({ page }) => {
    await openDocAll(page, 'slash-menu-typing')
    const at = await emptyParagraphAfter(page, '正文段落')
    const before = await stream(page)
    await page.keyboard.type('/')
    await expect(slashMenu(page)).toBeVisible()
    await page.keyboard.type('abc')
    await expect.poll(async () => stream(page), { message: '菜单开着时打字：一个字也不丢' }).toBe(inserted(before, at, '/abc'))
    await expect(slashMenu(page), '打字关上菜单').toHaveCount(0)
    for (const order of ['chrome', 'webkit'] as const) {
      await test.step(order, async () => {
        const empty = await emptyParagraphAfter(page, '正文段落')
        const base = await stream(page)
        await page.keyboard.type('/')
        await expect(slashMenu(page)).toBeVisible()
        await dispatchImeGroups(page, [...composingGroups(['n', 'ni', 'ni h', 'ni ha', 'ni hao']), commitGroup(order, '你好')])
        await wait(page, 10)
        await expect.poll(async () => stream(page), { message: '菜单开着时组字：一个字也不丢' }).toBe(inserted(base, empty, '/你好'))
        await expect(slashMenu(page), '组字关上菜单').toHaveCount(0)
      })
    }
    expect(await sdkMenu(page)).toEqual(NO_SDK_MENU)
  })

  test('US-M6-09 菜单开着时下一个字只有 input（听写等不经按键与组字的输入）：进正文，菜单随之关上；接着按回车照常换段', async ({ page }) => {
    await openDocAll(page, 'slash-input-only')
    const at = await emptyParagraphAfter(page, '正文段落')
    const before = await stream(page)
    await page.keyboard.type('/')
    await expect(slashMenu(page)).toBeVisible()
    await dispatchImeGroups(page, [[{ type: 'input', inputType: 'insertText', data: 'a', isComposing: false }]])
    await expect.poll(async () => stream(page), { message: '字进了正文' }).toBe(inserted(before, at, '/a'))
    await expect(slashMenu(page), '菜单随第二个字关上').toHaveCount(0)
    await page.keyboard.press('Enter')
    await expect.poll(async () => stream(page), { message: '回车换段' }).toBe(inserted(before, at, '/a\r'))
  })

  test('US-M6-09 先键入 `/` 再组字，与先键入 a 再组字相比（两种提交顺序）：逐次撤销、重做的样子相同', async ({ page }) => {
    await openDocAll(page, 'slash-menu-undo')
    for (const order of ['chrome', 'webkit'] as const) {
      await test.step(order, async () => {
        const typed = await typeThenComposeTrace(page, 'a', order)
        const slash = await typeThenComposeTrace(page, '/', order)
        expect(slash, `${order}：先键入 \`/\` 与先键入 a 一样`).toEqual(typed)
      })
    }
  })

  test('US-M6-09 选区不折叠时键入 `/`：替换选区，两种菜单都不开', async ({ page }) => {
    await openDocAll(page, 'slash-range')
    const text = await stream(page)
    const at = text.indexOf('中英文混排')
    await setDocSelection(page, '中英文混排', 0, 3)
    await page.keyboard.type('/')
    await expect.poll(async () => stream(page), { message: '选中的三个字换成 `/`' }).toBe(`${text.slice(0, at)}/${text.slice(at + 3)}`)
    expect(await sdkMenu(page)).toEqual(NO_SDK_MENU)
    await expect(slashMenu(page)).toHaveCount(0)
  })

  test('US-M6-09 选区不折叠时以 `/` 提交组字（只组 `/`、改成别的再提交 `/`，两种提交顺序）：链接里的两个字、整篇（多段、表格与图片），结果与同一选区直接键入 `/`（SDK 的键入）逐项相同，撤销一次复原；两种菜单都不开（S3 独立审查 M-1）', async ({ page }) => {
    await openDocAll(page, 'slash-range-compose')
    const original = await stream(page)
    for (const spot of RANGE_SPOTS) {
      await test.step(spot.name, async () => {
        await spot.select(page)
        await page.keyboard.type('/')
        await expect.poll(async () => stream(page), { message: `${spot.name}：键入 \`/\` 换掉选区` }).toBe(spot.typed(original))
        const typed = await replacedContent(page)
        await wait(page, QUIET_MS)
        await undoByShortcut(page)
        await expect.poll(async () => stream(page), { message: `${spot.name}：撤销一次复原` }).toBe(original)
        const undone = await replacedContent(page)
        for (const order of ['chrome', 'webkit'] as const) {
          for (const updates of [['/'], ['/', '/f']]) {
            const label = `${spot.name}：${updates.join(',')} 之后按 ${order} 的顺序提交 \`/\``
            await spot.select(page)
            await composeWithDom(page, { updates, commit: '/', order, dom: 'before' })
            await expect.poll(async () => replacedContent(page), { message: `${label}：与键入 \`/\` 相同` }).toEqual(typed)
            expect(await sdkMenu(page), `${label}：SDK 的菜单不开`).toEqual(NO_SDK_MENU)
            await expect(slashMenu(page), `${label}：平台菜单不开`).toHaveCount(0)
            await wait(page, QUIET_MS)
            await undoByShortcut(page)
            await expect.poll(async () => replacedContent(page), { message: `${label}：撤销一次复原（同键入之后撤销）` }).toEqual(undone)
          }
        }
      })
    }
  })

  test('US-M6-09 全选几个空段落再键入 `/`（SDK 给每一段一个长度为零的选区，当前的那一个看上去只是光标）：与键入 a 一样换掉整篇，两种菜单都不开，撤销一次复原', async ({ page }) => {
    await loginThroughApi(page, await createUser('slash-empty-all', '作者'))
    await openAndEnterEditing(page, await createDocumentThroughApi(page, 'doc'), 'steady')
    await focusDoc(page)
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await expect.poll(async () => stream(page), { message: '前提：三个空段落' }).toBe('\r\r\r\n')
    for (const key of ['a', '/']) {
      await test.step(key, async () => {
        await wait(page, QUIET_MS)
        await pressUniverShortcut(page, 'A')
        await wait(page, 150)
        await pressUniverShortcut(page, 'A')
        await wait(page, 150)
        await page.keyboard.type(key)
        await expect.poll(async () => stream(page), { message: '换掉整篇' }).toBe(`${key}\r\n`)
        await expect(slashMenu(page)).toHaveCount(0)
        await wait(page, QUIET_MS)
        await undoByShortcut(page)
        await expect.poll(async () => stream(page), { message: '撤销一次复原' }).toBe('\r\r\r\n')
      })
    }
    expect(await sdkMenu(page)).toEqual(NO_SDK_MENU)
  })

  test('US-M6-09 快速连打：空段落里 `/a`，非空段落里 `a/b`、`x//y`、`/q/`，顺序不乱', async ({ page }) => {
    await openDocAll(page, 'slash-rapid')
    const empty = await emptyParagraphAfter(page, '正文段落')
    const first = await stream(page)
    await page.keyboard.type('/a')
    await expect.poll(async () => stream(page), { message: '空段落 /a' }).toBe(inserted(first, empty, '/a'))
    for (const typed of ['a/b', 'x//y', '/q/']) {
      const at = await caretAt(page, '中英文混排', 0)
      const before = await stream(page)
      await page.keyboard.type(typed)
      await expect.poll(async () => stream(page), { message: `非空段落 ${typed}` }).toBe(inserted(before, at, typed))
    }
    expect(await sdkMenu(page)).toEqual(NO_SDK_MENU)
    await expect(slashMenu(page)).toHaveCount(0)
  })

  test('US-M6-09 菜单开着时开始退出编辑（没有点在菜单之外：空闲释放、被接管时同样）：菜单随即关上，之后按 ↓ 与回车不选项、不改正文；以只读重建之后与退出之前一致（M6-P3 S3 独立审查 I-1）', async ({ page }) => {
    const documentId = await openDocAll(page, 'slash-exit')
    const at = await emptyParagraphAfter(page, '正文段落')
    const before = await stream(page)
    await page.keyboard.type('/')
    await expect(slashMenu(page)).toBeVisible()
    await expect.poll(async () => stream(page), { message: '`/` 进了正文' }).toBe(inserted(before, at, '/'))
    const typed = await docSnapshot(page)
    const release = await holdLeaseRelease(page, documentId)
    try {
      // 不经指针开始退出：焦点留在隐藏输入框，也没有菜单之外的 pointerdown（WebKit 上点按钮不移走焦点；空闲释放、被接管时没有点击）
      await startExitInPlace(page)
      await expect(editorSurface(page), '退出已经开始：交互屏障挂着').toHaveAttribute('data-editor-state', 'loading')
      await expect(slashMenu(page), '开始退出时菜单关上（输入策略收尾）').toHaveCount(0)
      await expect.poll(release.seen, { message: '有修改：先保存、再捕获，释放编辑权的请求在途（被扣住）' }).toBe(true)
      for (const key of ['ArrowDown', 'Enter']) {
        await page.keyboard.press(key)
        await nextFrames(page)
        expect(comparableDocContent(await docSnapshot(page)), `退出的过程中按 ${key} 不选项、不改正文`).toEqual(comparableDocContent(typed))
      }
    }
    finally {
      release.letGo()
    }
    await waitForEditorAccess(page, 'read')
    expect(await stream(page), '以只读重建之后正文与退出之前一致：`/` 还在，没有变成标题').toBe(inserted(before, at, '/'))
  })
})

test.describe('US-M6-09 SDK 行为的对照：地址带 inputPolicy=off（不装输入策略）', { tag: '@test-build' }, () => {
  // 判定按 SDK 发出的 `/` 菜单请求（M6-P3 S10）：菜单渲染出来之后可能很快被悬停的重算关上、也可能来不及渲染（1.0.1，P3 实施记录 S10），
  // 原来“等三帧，菜单开着、焦点在菜单里”的判定在 Chrome 上偶发失败
  test('US-M6-09 对照：空段落里键入的 `/` 被吞掉、SDK 要开它的菜单；Safari 中文标点的序列下 `/` 进正文、SDK 也要开菜单；以 `/` 起头的组字在两种写 DOM 的时机、两种提交顺序下 SDK 同样要开菜单（SDK 1.0.1 的行为，上游修好时这条报出）', async ({ page }) => {
    await openDocAll(page, 'slash-off', '?inputPolicy=off')
    await emptyParagraphAfter(page, '正文段落')
    const before = await stream(page)
    expect(await sdkMenuRequests(page), '进入编辑、新起空段落：SDK 还没有要开 `/` 菜单').toBe(0)
    await page.keyboard.type('/')
    await expect.poll(async () => sdkMenuRequests(page), { message: 'keydown：SDK 要开它的菜单' }).toBeGreaterThan(0)
    expect(await stream(page), 'keydown：`/` 被吞掉').toBe(before)
    await expect(slashMenu(page), '不装策略时没有平台菜单').toHaveCount(0)
    await page.keyboard.press('Escape')
    await focusDoc(page)
    const at = await caretAt(page, '中英文混排', 0)
    const plain = await stream(page)
    const afterKeydown = await sdkMenuRequests(page)
    await dispatchImeGroups(page, safariPunctuationGroups('/', SLASH_KEY))
    await expect.poll(async () => stream(page), { message: 'Safari 的序列：`/` 进了正文' }).toBe(inserted(plain, at, '/'))
    expect(await sdkMenuRequests(page), 'Safari 的序列：SDK 也要开它的菜单').toBeGreaterThan(afterKeydown)
    // 组字那一条的“SDK 的菜单不开”靠策略拦下输入框里恰为 `/` 的 update：同样的合成序列，不装策略时 SDK 要开它的菜单（S3 独立审查 M-2）
    for (const dom of ['before', 'after'] as const) {
      for (const order of ['chrome', 'webkit'] as const) {
        await test.step(`组字：${dom}/${order}，/、/f 之后提交 →`, async () => {
          await page.keyboard.press('Escape')
          await focusDoc(page)
          await caretAt(page, '中英文混排', 0)
          const requested = await sdkMenuRequests(page)
          await composeWithDom(page, { updates: ['/', '/f'], commit: '→', order, dom })
          expect(await sdkMenuRequests(page), `组字 ${dom}/${order}：SDK 要开它的菜单`).toBeGreaterThan(requested)
        })
      }
    }
  })
})
