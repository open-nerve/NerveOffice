// 文字文档编辑用例共用的小助手（原在 specs/doc-editor/tables.spec.ts，M6-P4 S2 挪出来，表格边界、图片与粘贴的用例一起用）：
// 建一份样本文档并进入编辑、读正文的 dataStream、把光标点到某个偏移、等合并历史的间隔过去、图片在页面上的位置。
// 视口 1280×1400：样本从标题到表格之后的空段落都在视口里，点击与拖动不用滚动。
// 用到探针（只在测试构建里）：调用方的用例打上 @test-build
import type { Page } from '@playwright/test'
import type { TestUser } from './database.ts'
import type { CanvasPoint } from './doc-format.ts'
import type { DocDrawingRect } from './doc-probe.ts'
import { DOC_TABLE_TOKENS } from '@nerve-office/contracts'
import { createUser } from './database.ts'
import { bodyOf, LINE_INSET } from './doc-format.ts'
import { docDrawingRect, docSnapshot, docViewState, focusDoc } from './doc-probe.ts'
import { createRoundtripDocument, uploadRoundtripImages } from './doc-roundtrip-documents.ts'
import { convergedTemplate } from './doc-roundtrip.ts'
import { caretPointAt, focusInDocInput } from './doc-tables.ts'
import { expect } from './fixtures.ts'
import { loginThroughApi } from './session.ts'
import { clickToEdit, enterEditButton, openAndEnterEditing, saveStatus, takeOverHereButton } from './sheet.ts'

/** 文字文档编辑用例的视口：样本从标题到表格之后的空段落都在里面 */
export const DOC_VIEWPORT = { width: 1280, height: 1400 }

/** SDK 合并历史的间隔是 300 毫秒：等过它，之前的编辑就各自进了历史 */
export const QUIET_MS = 400

const { tableStart: TABLE_START, cellStart: CELL_START } = DOC_TABLE_TOKENS

/** 作者（没有给时新建一位）经接口新建一份文字文档（模板默认 doc-all 的收敛形态），打开、进入编辑，键盘焦点在正文里。交回文档 id */
export async function openDoc(page: Page, prefix: string, template = convergedTemplate('doc-all'), author?: TestUser): Promise<string> {
  await page.setViewportSize(DOC_VIEWPORT)
  await loginThroughApi(page, author ?? await createUser(prefix, '作者'))
  const { documentId } = await createRoundtripDocument(page, template, await uploadRoundtripImages(page))
  await openAndEnterEditing(page, documentId, 'steady')
  await expect(saveStatus(page), '打开不算修改').toHaveText('已保存到云端')
  await focusDoc(page)
  return documentId
}

/**
 * 从正在编辑的页面重新打开（阅读）之后，再进入编辑：照用户的做法点页头里的那一个按钮。通常是“编辑”；macOS 的 WebKit 上，离开时放开编辑权的
 * 请求被测试的存储隔离取消（DEF-095），编辑权还在自己手里，是“在此编辑”（本人接管）
 */
export async function reenterEditing(page: Page): Promise<void> {
  await clickToEdit(page, enterEditButton(page).or(takeOverHereButton(page)), '编辑', 'steady')
}

/** 内存里正文的 dataStream */
export async function stream(page: Page): Promise<string> {
  return bodyOf(await docSnapshot(page)).dataStream
}

/** s 的 at 处插入 text */
export function inserted(s: string, at: number, text: string): string {
  return `${s.slice(0, at)}${text}${s.slice(at)}`
}

export async function wait(page: Page, ms: number): Promise<void> {
  await page.evaluate(async ms => new Promise(resolve => setTimeout(resolve, ms)), ms)
}

/** 第一张表格里第 index 个单元格（从 0 起）的段落开头 */
export function cellAt(s: string, index: number): number {
  let at = s.indexOf(TABLE_START)
  for (let i = 0; i <= index; i++)
    at = s.indexOf(CELL_START, at + 1)
  return at + 1
}

/** text 所在段落的结尾（\r 的偏移） */
export function paragraphEnd(s: string, text: string): number {
  return s.indexOf('\r', s.indexOf(text))
}

/**
 * SDK 把 500 毫秒之内在同一处（2 像素之内）点的两次当作双击（engine-render 的 InputManager.DoubleClickDelay、DragMovementThreshold），不看中间
 * 做过什么：在图片上打开预览、焦点到了预览里，接着按的键都给了它；在正文里选中一个词。多出来的是两边时钟与取整的余量
 */
const DOUBLE_CLICK = { ms: 600, distance: 3 } as const
/** 每一页上一次点画布的时刻与位置 */
const lastClicks = new WeakMap<Page, { readonly time: number, readonly point: CanvasPoint }>()

/** 点一下画布上的这一处；刚点过同一处的，等过双击的间隔再点 */
export async function clickCanvas(page: Page, point: CanvasPoint): Promise<void> {
  const last = lastClicks.get(page)
  if (last !== undefined && Math.hypot(last.point.x - point.x, last.point.y - point.y) <= DOUBLE_CLICK.distance)
    await wait(page, Math.max(0, last.time + DOUBLE_CLICK.ms - performance.now()))
  await page.mouse.click(point.x, point.y)
  lastClicks.set(page, { time: performance.now(), point })
}

/** 点在偏移 at 处（画布上光标的位置往下 LINE_INSET），光标与键盘焦点随之到那里 */
export async function clickAt(page: Page, at: number): Promise<void> {
  const point = await caretPointAt(page, at)
  await clickCanvas(page, { x: point.x + 1, y: point.y + LINE_INSET })
  await expect.poll(async () => focusInDocInput(page), { message: `点在偏移 ${at}：焦点在隐藏输入框里` }).toBe(true)
  await expect.poll(async () => (await docViewState(page))?.selection, { message: `点在偏移 ${at}：光标在那里` }).toEqual({ start: at, end: at })
}

/** 选区：光标在 at */
export async function expectCaret(page: Page, at: number, message: string): Promise<void> {
  await expect.poll(async () => (await docViewState(page))?.selection, { message }).toEqual({ start: at, end: at })
}

/** 键盘焦点在正文里：接着键入 text，进了偏移 at */
export async function expectTypingAt(page: Page, at: number, text: string): Promise<void> {
  await expect.poll(async () => focusInDocInput(page), { message: '焦点回到正文' }).toBe(true)
  const before = await stream(page)
  await page.keyboard.insertText(text)
  await expect.poll(async () => stream(page), { message: `接着键入的字进了偏移 ${at}` }).toBe(inserted(before, at, text))
}

/**
 * 页面上图片 drawingId 的矩形（画布坐标换成页面坐标）。SDK 等这张图的字节读回来、解码完才把它放到画布上，刚插进正文的先等它出现；
 * 一直没有时报错
 */
export async function drawingRect(page: Page, drawingId: string): Promise<DocDrawingRect> {
  let rect: DocDrawingRect | undefined
  await expect.poll(async () => {
    rect = await docDrawingRect(page, drawingId)
    return rect !== undefined
  }, { message: `页面上有图片 ${drawingId}` }).toBe(true)
  if (rect === undefined)
    throw new Error(`页面上没有图片 ${drawingId}`)
  return rect
}

/** 等图片的左上角到 place（各差不到 1 像素） */
export async function expectDrawingAt(page: Page, drawingId: string, place: CanvasPoint, message: string): Promise<void> {
  await expect.poll(async () => {
    const { x, y } = await drawingRect(page, drawingId)
    return Math.abs(x - place.x) <= 1 && Math.abs(y - place.y) <= 1 ? '在' : `在 (${Math.round(x)}, ${Math.round(y)})，应在 (${Math.round(place.x)}, ${Math.round(place.y)})`
  }, { message }).toBe('在')
}

/**
 * 选中图片时点的地方：宽的四分之一、高的六分之一处，不点中间。鼠标移到图片上，那一段的段落把手就在段落左边弹出来；图片也在正文左边的
 * 空白处时（样本里四周型的 psivdm），把手盖着图片的中间，它先弹出来，点到的就是它（三个浏览器都一样，UR-081）。选中之后把手收起来
 */
export function pressPointOf(rect: DocDrawingRect): CanvasPoint {
  return { x: rect.x + rect.width / 4, y: rect.y + rect.height / 6 }
}

/** 图片的中心 */
export function centerOf(rect: DocDrawingRect): CanvasPoint {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
}

/** 带下标的正文条目：起点（段落、分节符、图片等块）、起止（区间与表格，表格的 endIndex 是结束标记之后）、st 与 ed（文字样式） */
interface IndexedBody {
  dataStream: string
  readonly [list: string]: unknown
}

/**
 * 从带占位的快照里删去正文的一个字符（不经编辑器：造出它自己造不出来的样子），之后的各类下标前移，指着这个字符的段落、分节符与块一并去掉。
 * 删的字符不在任何区间与文字样式的中间（调用方挑段落结尾）
 */
export function withoutChar(template: string, at: number): string {
  const snapshot = JSON.parse(template) as { body: IndexedBody }
  const { body } = snapshot
  const shift = (index: number): number => index > at ? index - 1 : index
  for (const [name, list] of Object.entries(body)) {
    if (!Array.isArray(list))
      continue
    const entries = (list as Record<string, unknown>[])
      .filter(entry => !(entry.startIndex === at && entry.endIndex === undefined))
      .map(entry => Object.fromEntries(Object.entries(entry).map(([key, value]) => [key, typeof value === 'number' && ['startIndex', 'endIndex', 'st', 'ed'].includes(key) ? shift(value) : value])))
    Object.assign(body, { [name]: entries })
  }
  body.dataStream = `${body.dataStream.slice(0, at)}${body.dataStream.slice(at + 1)}`
  return JSON.stringify(snapshot)
}
