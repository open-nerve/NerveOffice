// 文字文档的格式、列表与大纲用例共用的部分（M6-P2 S8：US-M6-02、03、08）：
// - 功能区（开始页签）的入口按命令 id 找：docs-ui 的功能区按钮带 data-u-command；撤销、重做也点功能区的按钮；
// - 一步界面操作的核对（expectUiStep）：等这一步的命令执行完，内容变了、写进文档的值符合预期；点“撤销”回到之前、点“重做”回到之后，
//   内容逐项相同（比较的口径与只读用例相同，docContentOf）；
// - 在画布上点某个字（格式刷之后点要刷的词、任务列表的方框）：先把光标放到那里，读 SDK 隐藏输入框的位置——docs-ui 把它挪到光标处，
//   给输入法定位候选框（_updateInputPosition：光标的左上角），再在那里点；
// - 保存重开（expectSavedAndReopened）：保存的内容与内存里的相同，重新打开之后内存里的内容与保存的相同。
// 用到探针（只在测试构建里）：调用方的用例打上 @test-build
import type { Locator, Page } from '@playwright/test'
import { docCommandMark, docContentOf, docSnapshot, setDocSelection, waitForDocCommand } from './doc-probe.ts'
import { expect } from './fixtures.ts'
import { nextFrames } from './read-only.ts'
import { openReader, saveAndWait, savedContent } from './sheet.ts'

/** 正文里一段文字的样式（SDK 保存的 ITextRun：st 到 ed 之前） */
export interface DocTextRun {
  readonly st: number
  readonly ed: number
  readonly ts?: Record<string, unknown>
}

/** 正文里的一段（SDK 保存的 IParagraph：startIndex 是段落结尾 \r 的下标） */
export interface DocParagraph {
  readonly startIndex: number
  readonly paragraphId?: string
  readonly paragraphStyle?: Record<string, unknown>
  readonly bullet?: { readonly listType: string, readonly listId: string, readonly nestingLevel: number }
}

/** 正文（用到的部分） */
export interface DocBody {
  readonly dataStream: string
  readonly textRuns?: readonly DocTextRun[]
  readonly paragraphs?: readonly DocParagraph[]
  /** 图片等块在正文里的位置（\b 的偏移与块的 id） */
  readonly customBlocks?: readonly { readonly startIndex: number, readonly blockId: string }[]
}

/** 快照的正文 */
export function bodyOf(snapshotText: string): DocBody {
  return (JSON.parse(snapshotText) as { body: DocBody }).body
}

/** text 在正文里的起点：只出现一次（用例按文字找落笔的地方，出现两次就不知道改的是哪一处） */
export function offsetOf(body: DocBody, text: string): number {
  expect(body.dataStream.split(text), `“${text}”在正文里只出现一次`).toHaveLength(2)
  return body.dataStream.indexOf(text)
}

/** text 每个字的样式（没有样式的字是空对象）：核对“这几个字都是粗体”等 */
export function stylesOf(body: DocBody, text: string): Record<string, unknown>[] {
  const start = offsetOf(body, text)
  return [...text].map((_, index) => body.textRuns?.find(run => run.st <= start + index && start + index < run.ed)?.ts ?? {})
}

/** text 所在的那一段（text 不跨段） */
export function paragraphOf(body: DocBody, text: string): DocParagraph {
  const start = offsetOf(body, text)
  const paragraph = body.paragraphs?.find(candidate => candidate.startIndex >= start)
  expect(paragraph, `“${text}”所在的段落`).toBeDefined()
  return paragraph as DocParagraph
}

/** 功能区（开始页签）里命令 id 是 id 的那一项 */
export function docRibbonItem(page: Page, id: string): Locator {
  return page.locator(`[data-u-comp="ribbon-toolbar"] [data-u-command="${id}"]`)
}

/** 功能区里的下拉菜单（段落样式、对齐）：点开，选名字是 name 的一项 */
export async function chooseFromRibbon(page: Page, id: string, name: string): Promise<void> {
  await docRibbonItem(page, id).click()
  await page.getByRole('menuitem', { name, exact: true }).click()
}

/** 点功能区的撤销或重做，等它执行完 */
async function undoOrRedo(page: Page, id: 'univer.command.undo' | 'univer.command.redo'): Promise<void> {
  const mark = await docCommandMark(page)
  await docRibbonItem(page, id).click()
  await waitForDocCommand(page, mark, { phase: 'executed', id })
}

/** 一步界面操作：label 写进断言的说明；act 做操作；command 是等它执行完的命令；check 核对改过之后的正文 */
export interface UiStep {
  readonly label: string
  readonly act: () => Promise<void>
  readonly command: string
  readonly check: (body: DocBody) => void
  /** 撤销、重做时比的内容，默认 docContentOf；SDK 撤销之后留下样式相同的断口时用 doc-ime.ts 的 comparableDocContent */
  readonly content?: (snapshotText: string) => unknown
}

/**
 * 做一步界面操作并核对：等 command 执行完，内容变了、check 成立；点功能区的“撤销”，内容与之前逐项相同；点“重做”，与改过之后逐项相同。
 * 交回改过之后的快照
 */
export async function expectUiStep(page: Page, { content = docContentOf, ...step }: UiStep): Promise<string> {
  const before = await docSnapshot(page)
  const mark = await docCommandMark(page)
  await step.act()
  await waitForDocCommand(page, mark, { phase: 'executed', id: step.command })
  const after = await docSnapshot(page)
  expect(content(after), `${step.label}：改了内容`).not.toEqual(content(before))
  step.check(bodyOf(after))
  await undoOrRedo(page, 'univer.command.undo')
  expect(content(await docSnapshot(page)), `${step.label}：撤销之后与之前相同`).toEqual(content(before))
  await undoOrRedo(page, 'univer.command.redo')
  expect(content(await docSnapshot(page)), `${step.label}：重做之后与改过之后相同`).toEqual(content(after))
  return after
}

/** 画布上的一点（页面坐标） */
export interface CanvasPoint {
  readonly x: number
  readonly y: number
}

/** SDK 隐藏输入框所在的位置（它的容器挪到光标的左上角）；读不到时为空串 */
async function inputPosition(page: Page): Promise<string> {
  return page.evaluate(() => {
    const unitId = window.__nerveDocProbe?.document.getId()
    const box = document.getElementById(`__editor_${unitId}`)?.parentElement?.getBoundingClientRect()
    return box === undefined ? '' : `${box.left},${box.top}`
  })
}

/**
 * 正文里 text 的第 offset 个字之前的光标位置（页面坐标，光标的左上角）：经探针把光标放到那里，等 SDK 把隐藏的输入框挪过去
 * （隔两帧读两次相同才算挪好）。之后在这一点附近点画布，就点在那个字上
 */
export async function caretPoint(page: Page, text: string, offset: number): Promise<CanvasPoint> {
  await setDocSelection(page, text, offset)
  let last = ''
  await expect.poll(async () => {
    await nextFrames(page)
    const current = await inputPosition(page)
    const settled = current !== '' && current === last
    last = current
    return settled
  }, { message: `等 SDK 把输入框挪到“${text}”的第 ${offset} 个字之前` }).toBe(true)
  const [x = Number.NaN, y = Number.NaN] = last.split(',').map(Number)
  return { x, y }
}

/** 光标左上角往下几像素：落在这一行的文字上（行高总比它大） */
export const LINE_INSET = 6

/**
 * 保存并重新打开：保存的内容与内存里的相同；重新打开（阅读）之后，内存里的内容与保存的相同
 */
export async function expectSavedAndReopened(page: Page, documentId: string): Promise<void> {
  const edited = await docSnapshot(page)
  await saveAndWait(page)
  const stored = await savedContent(page, documentId)
  expect(docContentOf(stored.text), '保存的内容与内存里的相同').toEqual(docContentOf(edited))
  await openReader(page, documentId, 'steady')
  expect(docContentOf(await docSnapshot(page)), '重新打开之后与保存的相同').toEqual(docContentOf(stored.text))
}
