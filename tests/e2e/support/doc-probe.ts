// 文字文档编辑器的探针（M6-P2 S5 spec §9；apps/web/src/editor/testing/doc-probe.ts）：只在测试构建里，E2E 这边看不到 web 的类型，这里声明用到的部分。
// 与表格的探针（support/editor-probe.ts，window.__nerveEditorProbe）分开：挂在 window.__nerveDocProbe，类型不同。
// - 内存里的快照：画布上的内容读不出来，“改动被拦住”比较内存里的快照（比较的口径与页面自检共用，contentOf，按 doc@1）；
// - 命令日志：每条命令执行前（带是否被取消）与执行后各一条，用例按“某条命令已经被尝试、已被取消或已执行完”等到这次操作处理完；
// - Facade：只读入口清单的 Facade 入口经它调用（与页面自检共用一份声明，editor/testing/doc-read-only-entries.ts 的 DocEntry*）；
// - 已注册的菜单项、快捷键与这一页的隐藏与守卫的清单：隐藏与守卫的每个 id 在运行时存在（P2 设计 §3.6）、只读时的快捷键回归；
// - 视图状态（正文里的主选区与主视口的滚动位置）：屏幕上现在的样子（不是编辑器交给会话层的那一份：恢复完成之前那里交回待恢复的），
//   核对重建之后确实恢复了（S5 spec §10）。
// 用到探针的用例打上 @test-build：外部模式测生产镜像，里面没有探针，按标签排除（playwright.config.ts）
import type { Locator, Page } from '@playwright/test'
import type { DocEntryApi, DocEntryDocument, DocEntryScope } from '../../../apps/web/src/editor/testing/doc-read-only-entries.ts'
import type { FacadeOutcome, ProbeCommand, ProbeOpenCheck, ProbeShortcut } from './editor-probe.ts'
import { contentOf, documentChangeAttemptsIn, documentChangesIn } from '../../../apps/web/src/editor/testing/content-compare.ts'
import { expect } from './fixtures.ts'

/** 已注册的一个菜单项（与 web 的 testing/menu-registry.ts 的 ProbeMenuItem 相同） */
export interface DocProbeMenuItem {
  readonly id: string
  /** 位置与各层的键 */
  readonly path: string
  /** 是否隐藏；读不出来时为 null */
  readonly hidden: boolean | null
}

/** 这一页的隐藏与守卫的清单（与 web 的 testing/doc-probe.ts 的 DocProbePolicy 相同） */
export interface DocProbePolicy {
  readonly hiddenMenus: readonly string[]
  readonly unsupportedCommands: readonly string[]
  readonly editOnlyCommands: readonly string[]
  readonly readOnlyCommands: readonly string[]
}

/** 视图状态（与 web 的 editor/doc-view-state.ts 的 DocViewState 相同）：主视口滚到的位置（内容坐标）与正文里的主选区 */
export interface DocProbeViewState {
  readonly scroll: { readonly x: number, readonly y: number }
  readonly selection: { readonly start: number, readonly end: number } | undefined
}

/** 页面上的一个矩形（CSS 像素，相对视口的左上角；与 web 的 internal-api/doc-drawing-rect.ts 的 DocDrawingRect 相同） */
export interface DocDrawingRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** 探针给出的这份文档：入口清单用到的部分，加上 id 与保存 */
export interface DocProbeDocument extends DocEntryDocument {
  readonly getId: () => string
}

interface DocEditorProbe {
  readonly univerAPI: DocEntryApi
  readonly document: DocProbeDocument
  readonly snapshot: () => string
  readonly changeSeq: () => number
  readonly openCheck: ProbeOpenCheck
  readonly commands: (after?: number) => readonly ProbeCommand[]
  readonly shortcuts: () => readonly ProbeShortcut[]
  readonly menus: () => readonly DocProbeMenuItem[]
  readonly policy: DocProbePolicy
  readonly viewState: () => DocProbeViewState | undefined
  readonly viewportReady: () => boolean
  /** 装上探针之后这份文档的 SDK 发出的 `/` 菜单请求的次数（M6-P3 S10；数不了时抛错） */
  readonly slashMenuRequests: () => number
  /** 一张图片现在画在页面上的位置（M6-P3 S4；没有这张图片的对象时为 undefined） */
  readonly drawingRect: (drawingId: string) => DocDrawingRect | undefined
  /** 画在页面上这个矩形里的字（M6-P4 S10；还没有排好版时为 undefined） */
  readonly textIn: (rect: DocDrawingRect) => string | undefined
}

declare global {
  interface Window {
    /** 只在测试构建里有 */
    __nerveDocProbe?: DocEditorProbe
  }
}

/** 文字文档的主画布（docs-ui 的 DOC_MAIN_CANVAS_ID，1.0.1 的 lib/es/index.js:26459） */
export function docCanvas(page: Page): Locator {
  return page.locator('canvas#univer-doc-main-canvas')
}

/**
 * 点文字文档的画布，让键盘焦点到 SDK 的输入框（docs-ui 的隐藏输入框，id 是 __editor_ 加文档的 unitId，在编辑器的容器里），等它拿到焦点。
 * 点在画布的水平中间、顶部往下 120 像素：样本的标题与副标题一带，SDK 把光标放到最近的文字上（之后的用例另经 Facade 放光标）
 */
export async function focusDoc(page: Page): Promise<void> {
  const box = await docCanvas(page).boundingBox()
  if (box === null)
    throw new Error('看不到文字文档的画布')
  await page.mouse.click(box.x + box.width / 2, box.y + 120)
  await expect.poll(async () => page.evaluate(() => {
    const active = document.activeElement
    return active !== null && active.id.startsWith('__editor_') && document.querySelector('#document-editor')?.contains(active) === true
  }), { message: '等 SDK 的输入框拿到键盘焦点' }).toBe(true)
}

/** 经 Facade 设选区：text 在正文里第一次出现的位置往后 from 到 to 个字（to 省略时是光标）。设选区是操作，阅读时照常可用 */
export async function setDocSelection(page: Page, text: string, from: number, to = from): Promise<void> {
  await docProbeIn(page)
  await page.evaluate(({ text, from, to }) => {
    const document = window.__nerveDocProbe?.document
    if (document === undefined)
      throw new Error('页面里没有文字文档的探针')
    const at = document.getBody().dataStream.indexOf(text)
    if (at < 0)
      throw new Error(`正文里没有“${text}”`)
    document.setSelection(at + from, at + to)
  }, { text, from, to })
}

/** 经 Facade 执行一条命令的结局：交回的值，或者抛出的错误 */
export interface DocCommandOutcome {
  readonly result?: unknown
  readonly error?: string
}

/**
 * 经 Facade 执行一条命令（params 省略时不带参数）。被守卫取消时，Facade 在执行前的监听里抛出的 CanceledError 由命令服务接住，调用方拿到 false
 * （core 1.0.1 的 lib/es/index.js:2211），不是页面错误；没有注册的命令在执行前的监听之前就抛错（同一处，“is not registered”），
 * 执行前的记录也没有。抛出的错误在页面里接住并返回
 */
export async function executeDocCommand(page: Page, id: string, params?: object): Promise<DocCommandOutcome> {
  await docProbeIn(page)
  return page.evaluate(async ({ commandId, commandParams }) => {
    const api = window.__nerveDocProbe?.univerAPI
    if (api === undefined)
      return { error: '页面里没有文字文档的探针' }
    try {
      return { result: await api.executeCommand(commandId, commandParams) }
    }
    catch (error) {
      return { error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) }
    }
  }, { commandId: id, commandParams: params })
}

const NO_PROBE = '页面里没有文字文档的探针：要跑测试构建（web 的 build:e2e），而且编辑器已经就绪'

/** 页面里的文字文档探针；没有时（不是测试构建、或者编辑器还没就绪）等到它出现 */
async function docProbeIn(page: Page): Promise<void> {
  await expect.poll(async () => page.evaluate(() => window.__nerveDocProbe !== undefined), { message: NO_PROBE }).toBe(true)
}

/** 内存里的快照（与编辑器的捕获相同：JSON.stringify(save())）。编辑器正在重建时没有探针，等新的就绪再读：看有没有与读取是同一步 */
export async function docSnapshot(page: Page): Promise<string> {
  let text: string | undefined
  await expect.poll(async () => {
    text = await page.evaluate(() => window.__nerveDocProbe?.snapshot())
    return text !== undefined
  }, { message: NO_PROBE }).toBe(true)
  return text ?? ''
}

/** 快照的内容（比较用，文字文档的口径：去掉 settings 的缩放等） */
export function docContentOf(snapshotText: string): unknown {
  return contentOf(snapshotText, 'doc@1')
}

/** 快照的 unitId（本文档的 mutation 按它认） */
export function docUnitIdOf(snapshotText: string): string {
  return (JSON.parse(snapshotText) as { id: string }).id
}

/** 命令日志：序号大于 after 的各条 */
export async function docCommands(page: Page, after = 0): Promise<readonly ProbeCommand[]> {
  return page.evaluate(since => window.__nerveDocProbe?.commands(since) ?? [], after)
}

/** 命令日志当前的最后一个序号：之后的操作从这里开始看 */
export async function docCommandMark(page: Page): Promise<number> {
  await docProbeIn(page)
  return page.evaluate(() => window.__nerveDocProbe?.commands().at(-1)?.seq ?? 0)
}

/** 等到 mark 之后的命令日志里出现符合 expected 的一条 */
export async function waitForDocCommand(page: Page, mark: number, expected: Partial<ProbeCommand>): Promise<void> {
  await expect.poll(async () => docCommands(page, mark), { message: `等命令日志里出现 ${JSON.stringify(expected)}` }).toContainEqual(expect.objectContaining(expected))
}

/** mark 之后执行了的、变更检测会认作修改的 mutation（文字文档的排除名单） */
export async function docChanges(page: Page, mark: number, unitId: string): Promise<ProbeCommand[]> {
  return documentChangesIn(await docCommands(page, mark), unitId, 'doc@1')
}

/** mark 之后尝试过的、变更检测会认作修改的 mutation（被取消的也算） */
export async function docChangeAttempts(page: Page, mark: number, unitId: string): Promise<ProbeCommand[]> {
  return documentChangeAttemptsIn(await docCommands(page, mark), unitId, 'doc@1')
}

/** mark 之后内存里的内容与 baseline 相同，也没有改动文档的 mutation 执行 */
export async function expectDocUnchanged(page: Page, baseline: string, mark: number, message = ''): Promise<void> {
  expect(docContentOf(await docSnapshot(page)), `${message}内存里的内容与之前相同`).toEqual(docContentOf(baseline))
  expect(await docChanges(page, mark, docUnitIdOf(baseline)), `${message}没有改动文档的 mutation 执行`).toEqual([])
}

/** SDK 当前注册的全部快捷键 */
export async function docShortcuts(page: Page): Promise<readonly ProbeShortcut[]> {
  await docProbeIn(page)
  return page.evaluate(() => window.__nerveDocProbe?.shortcuts() ?? [])
}

/** 已注册的菜单项（功能区、右键菜单与浮动工具栏，展开子菜单） */
export async function docMenus(page: Page): Promise<readonly DocProbeMenuItem[]> {
  await docProbeIn(page)
  return page.evaluate(() => window.__nerveDocProbe?.menus() ?? [])
}

/** 这一页的隐藏与守卫的清单 */
export async function docPolicy(page: Page): Promise<DocProbePolicy> {
  await docProbeIn(page)
  const policy = await page.evaluate(() => window.__nerveDocProbe?.policy)
  if (policy === undefined)
    throw new Error('页面里没有文字文档的探针')
  return policy
}

/** 屏幕上现在的视图状态（每次现读）；没有主视口时为 undefined */
export async function docViewState(page: Page): Promise<DocProbeViewState | undefined> {
  await docProbeIn(page)
  return page.evaluate(() => window.__nerveDocProbe?.viewState())
}

/**
 * 主视口排好了没有（SDK 自己的判断：画布有了大小、正文的位置算好了；没排好时正文画在看不见的地方，页面上正文区域空白）。
 * 交互屏障一撤掉就该已排好（UR-044，docs-ui 补丁：原来要等容器下一次变尺寸，Chromium 上重建之后空白约 1 秒）
 */
export async function docViewportReady(page: Page): Promise<boolean> {
  await docProbeIn(page)
  return page.evaluate(() => window.__nerveDocProbe?.viewportReady() === true)
}

/** 一张图片现在画在页面上的位置（看的是画上去的对象：拖动时跟着鼠标走）；没有这张图片的对象时为 undefined */
export async function docDrawingRect(page: Page, drawingId: string): Promise<DocDrawingRect | undefined> {
  await docProbeIn(page)
  return page.evaluate(id => window.__nerveDocProbe?.drawingRect(id), drawingId)
}

/** 画在页面上这个矩形里的正文文字，一行接一行（按排版结果，单元格里的不算） */
export async function docTextIn(page: Page, rect: DocDrawingRect): Promise<string> {
  await docProbeIn(page)
  const text = await page.evaluate(box => window.__nerveDocProbe?.textIn(box), rect)
  if (text === undefined)
    throw new Error('文字文档还没有排好版')
  return text
}

/** 这个编辑器的打开自检的结果 */
export async function docOpenCheck(page: Page): Promise<ProbeOpenCheck> {
  await docProbeIn(page)
  const check = await page.evaluate(() => window.__nerveDocProbe?.openCheck)
  if (check === undefined)
    throw new Error('页面里没有文字文档的探针')
  return check
}

/**
 * 在页面里执行一段 Facade 调用（只读入口清单的 Facade 入口）。entry 会被序列化到页面里执行（Playwright 经调试协议求值，不受页面 CSP 的限制），
 * 不能引用外面的变量。调用抛出的错误在页面里接住并返回：命令被平台的守卫取消时，Facade 在执行前的监听里抛出的 CanceledError
 * 由命令服务接住、交回 false（executeDocCommand）；取消之后仍去取结果的 Facade 方法可能在调用方抛错（同表格的 runFacade），
 * 这不是页面错误，用例据此区分
 */
export async function runDocFacade(page: Page, entry: (scope: DocEntryScope) => unknown): Promise<FacadeOutcome> {
  await docProbeIn(page)
  const run = async (fn: (scope: DocEntryScope) => unknown): Promise<FacadeOutcome> => {
    const probe = window.__nerveDocProbe
    if (probe === undefined)
      return { error: '页面里没有文字文档的探针' }
    try {
      await fn({ api: probe.univerAPI, document: probe.document })
      return {}
    }
    catch (error) {
      return { error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) }
    }
  }
  return page.evaluate<FacadeOutcome>(`(${run.toString()})(${entry.toString()})`)
}
