// 页面自检的一次运行（M3-P2 设计 §3.5；M3-P4 S1 从 ./selftest.ts 拆出来，两组场景共用）：编辑器页交给自检的（host）、一项检查怎么记、
// 命令日志的几个查询、内容的差别与页头的按钮。场景在 ./selftest.ts（只读与进入、退出编辑）与 ./selftest-capture.ts（捕获时机的复核）。
// M6-P2 S10（spec §3）：与文档类型无关的部分——host 的公共字段（SelftestPageHost）、一次运行的检查、计时、时限与隐藏的时刻（SelftestRun）、
// 记一项检查、页头的按钮、等切换、读服务器上的文档——表格与文字文档的自检共用，表格的 SelftestHost、Session 在其上扩展，行为不变。
// 点之前等那一点落在要点的元素里（hitTarget）与点页头的按钮切换（switchBy）也从 ./selftest.ts 搬来两类共用，行为不变（S10 第二批）。
// 只在测试构建里（editor/testing/，随自检的分块动态引入）
import type { AutosaveControl } from './autosave-control.ts'
import type { EditorProbe, ProbeCommand } from './e2e-probe.ts'
import type { OutboxReviewApi } from './outbox-review-api.ts'
import type { EntryApi, EntryRange, EntrySheet, EntryWorkbook } from './read-only-entries.ts'
import type { PageClock } from './selftest-dom.ts'
import type { LocalSaveSelftest } from './selftest-local-save.ts'
import type { LocalPauseSelftest } from './selftest-pause.ts'
import type { SelftestCheck, SelftestFact, SelftestPage, SelftestTimelineEntry, SelftestTiming } from './selftest-report.ts'
import type { SwitchDirection, SwitchTimingRecorder } from './switch-timing.ts'
import { AUTOSAVE_CONTROL_GLOBAL } from './autosave-control.ts'
import { canonicalJson, contentOf } from './content-compare.ts'
import { byRole, isVisible, pageClock, waitFor } from './selftest-dom.ts'
import { summarizeSwitch, switchDurations } from './switch-timing.ts'

/**
 * 编辑器页现在的样子：阅读还是编辑（edit-mode.ts 的状态，例如 reading、entering、editing、exiting）、编辑器容器的状态（loading、ready、
 * steady、failed）与编辑时的保存状态（save-coordinator.ts 的 status，例如 clean、dirty、saving；不在编辑时没有）
 */
export interface SelftestPageView {
  readonly mode: string | undefined
  readonly surface: string
  readonly save?: string | undefined
  /**
   * 交接的复核（M3-P5，./selftest-handover.ts）用到的：阅读时"在此编辑"的进展（preparing、asking、waiting-save、failed）、持有者是自己时
   * 那个页面在哪里（this-browser、elsewhere、just-closed）、上一次操作留下的说明（例如 handed-over-tab；copied 是另存为副本成功之后回到阅读，
   * copyDocumentId 是建好的副本）；没有时 undefined
   */
  readonly takeover?: string | undefined
  readonly selfHolder?: string | undefined
  readonly notice?: string | undefined
  /**
   * 失去编辑权时（losing、lost）：原因（种类，被接管的另带在哪里，例如 taken-over:this-browser；续上时别处正在编辑的另带是谁，held:other、
   * held:self、held:unknown，M3-P6）、本页有没有服务端没确认的内容、另存为副本的进展（idle、saving、failed、refused、done）与建好的副本
   */
  readonly loss?: string | undefined
  readonly unsaved?: boolean | undefined
  readonly copy?: string | undefined
  readonly copyDocumentId?: string | undefined
  /**
   * 请求编辑的复核（M3-P6，./selftest-request.ts）用到的：阅读时请求方这一侧的进展（sending、waiting、cancelling、granted）与 granted 在等什么
   * （visible：回到这一页时进入；ready：一能进入就进入）；编辑与离开编辑时持有者这一侧在等回应的请求是谁发的（请求方的 id）、离开编辑的原因
   * （exit、idle、handover-request、handover-tab）。没有时 undefined
   */
  readonly request?: string | undefined
  readonly requestUntil?: string | undefined
  readonly incoming?: string | undefined
  readonly leaving?: string | undefined
}

/**
 * 编辑器页第一次载入（打开即阅读）时容器第一次到 ready（渲染完成，交互屏障撤掉）与 steady 的时刻：performance.now()，页面的导航开始是 0；
 * 还没到时是 null。首屏的计时（M4-P1 S1 的 perf-baseline，设计 §3.6 第 12 项）：挂接在载入之前就订阅了页面的状态，这两个时刻不靠自检开始之后再装的计时
 */
export interface SelftestFirstLoad {
  readonly ready: number | null
  readonly steady: number | null
}

/** 刷新自测在页面载入前观察的保存；只有查询参数、字节指纹及是否带租约，不保留令牌或正文。 */
export interface SelftestReloadSave {
  readonly wall: number
  readonly query: string
  readonly bodyHash: Promise<string>
  readonly hasLease: boolean
  status?: number | 'failed'
}

/**
 * 编辑器页交给自检的、与文档类型无关的部分（挂接在页面开始载入时就收集页面错误与可见性，到 steady 之后才引入自检）。
 * 两类文档的挂接都给（M6-P2 S10 spec §3）：等待与页面日志在会话层（features/document-editor/testing/selftest-page.ts）
 */
export interface SelftestPageHost {
  readonly documentId: string
  readonly surface: HTMLElement
  readonly chrome: HTMLElement
  /** 编辑器页开始载入的时刻（ISO 8601） */
  readonly startedAt: string
  readonly page: SelftestPage
  /** 编辑器页现在的样子：场景里点了"编辑""退出编辑""保存"之后按它等 */
  readonly view: () => SelftestPageView
  /**
   * 编辑器页的状态每变一次同步调用 listener（M3-P6：请求编辑的场景按它记下每一次变化的时刻——页面在后台时 Safari 压低、停下计时器，轮询看不准）；
   * 交回退订的函数
   */
  readonly subscribe: (listener: () => void) => () => void
  readonly visibility: () => readonly string[]
  /** 自检要整页跳走交回结果了：之后编辑器页的离开提示不拦（编辑时改过内容的场景留着没保存的修改） */
  readonly allowLeave: () => void
  readonly pageErrors: () => readonly string[]
  readonly consoleErrors: () => readonly string[]
  readonly ignoredNotices: () => readonly string[]
  /** 第一次载入的时刻（见 SelftestFirstLoad） */
  readonly firstLoad: () => SelftestFirstLoad
}

/** 表格的挂接（features/sheet-editor/selftest-hook.ts）另给的：刷新时在途的保存、本机保存与暂停的两个场景、生产的发件箱 */
export interface SelftestHost extends SelftestPageHost {
  readonly reloadSaves?: (() => readonly SelftestReloadSave[]) | undefined
  /** 仅新的持久暂停场景：在 page.load 之前安装的真实 Worker 观察与同源阶段报告。 */
  readonly localPause?: LocalPauseSelftest | undefined
  readonly localSave?: LocalSaveSelftest | undefined
  /**
   * 生产的发件箱（M4-P1 设计 §3.6 第 9 项的生产 Worker、第 11 项）：挂接动态引入 features 那一侧的实现交给自检（editor/testing 不能引用 features）；
   * 用到的场景才调用。没有时（单元测试）为 undefined
   */
  readonly outboxReview?: (() => Promise<OutboxReviewApi>) | undefined
}

/**
 * 等一个信号（命令被取消、被拦下、执行完，提示出现或关掉）最多等多久：Playwright 的三个浏览器里这些信号都在 250 毫秒以内到达，
 * 留出二十倍的余量（与 E2E 的 expect.poll 同一个量级）
 */
export const SIGNAL_TIMEOUT_MS = 5_000

/**
 * 一项检查最多用多久：超时记为不通过（它的后续可能还在进行，下一项照常开始）。一项里最多等两三个信号。
 * 与各处等信号一样只数页面在跑的时间（./selftest-dom.ts 的 pageClock）：整页停住的不算，写在这一项的说明里
 */
export const CHECK_TIMEOUT_MS = 15_000

/** 隔多久看一次时限到了没有、整页停住过没有（毫秒） */
const CLOCK_POLL_MS = 100

/** 停过之后等页面再跑多久（毫秒）：停住时到点的计时器都轮到，页面照着变过样子 */
const SETTLE_MS = 500

/**
 * 一个场景的检查一共最多用多久：超过之后余下的检查不再做、记为不通过，结果照样交回（真实 Safari 里一项接一项地超时，
 * 也要在驱动脚本的时限之内交回结果，看得到卡在哪里）。Playwright 的三个浏览器里一个场景十几秒到三十秒（捕获时机的几个场景）
 */
export const SCENARIO_BUDGET_MS = 180_000

/** 每项的说明最多留多长：结果放在地址里 */
const DETAIL_LIMIT = 600

// ---- Facade：入口清单的声明之外，自检另外用到的几样（sheets 与 sheets-ui 的 Facade 都有） ----

export interface CellRect {
  readonly startX: number
  readonly startY: number
  readonly endX: number
  readonly endY: number
}

export interface SelftestRange extends EntryRange {
  /** 单元格在画布上的范围（相对画布的左上角，含行列表头；sheets-ui 的 Facade） */
  readonly getCell: () => CellRect
  readonly getA1Notation: () => string
  /** 写入一个值（sheet.command.set-range-values） */
  readonly setValue: (value: string | number) => unknown
}

export interface SelftestSheet extends EntrySheet {
  readonly getRange: (a1: string) => SelftestRange
}

export interface SelftestWorkbook extends EntryWorkbook {
  readonly getActiveSheet: () => SelftestSheet
  readonly getSheetByName: (name: string) => SelftestSheet
  /** 选区的主单元格；没有选区时是 null */
  readonly getActiveCell: () => SelftestRange | null
}

export interface SelftestApi extends EntryApi {
  readonly getActiveWorkbook: () => SelftestWorkbook
  readonly undo: () => Promise<boolean>
  readonly redo: () => Promise<boolean>
}

/** 检查不通过：detail 说明看到了什么 */
export class CheckFailure extends Error {
  override readonly name = 'CheckFailure'
}

export function fail(detail: string): never {
  throw new CheckFailure(detail)
}

export function describe(error: unknown): string {
  if (error instanceof CheckFailure)
    return error.message
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error)
}

export function truncate(text: string, limit = DETAIL_LIMIT): string {
  return text.length <= limit ? text : `${text.slice(0, limit)}…`
}

/**
 * 等 work 做完：页面最多再跑 timeoutMs（按 clock 算），一直停着也不等过 latest（performance.now() 的时刻）。做完的那一刻也看一次：整页停住、
 * 醒来时手上的事可能比计时器先轮到
 */
export async function withTimeout<T>(work: Promise<T>, timeoutMs: number, clock = pageClock(), latest = Number.POSITIVE_INFINITY): Promise<T> {
  const overdue = (): CheckFailure | undefined => {
    if (clock.runningMs() >= timeoutMs)
      return new CheckFailure(`${timeoutMs / 1000} 秒内没有做完`)
    return performance.now() >= latest ? new CheckFailure('场景的总时限到了，还没有做完') : undefined
  }
  let timer: ReturnType<typeof setInterval> | undefined
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setInterval(() => {
      const failure = overdue()
      if (failure !== undefined)
        reject(failure)
    }, CLOCK_POLL_MS)
  })
  try {
    const result = await Promise.race([work, timeout])
    const failure = overdue()
    if (failure !== undefined)
      throw failure
    return result
  }
  finally {
    clearInterval(timer)
  }
}

/** clock 量到停过的话，等页面接着跑满 SETTLE_MS，其间又停住就重新数，最多等到 latest；没停过不等 */
async function settleAfterStall(clock: PageClock, latest: number): Promise<void> {
  let stalls = clock.stalls()
  if (stalls === 0)
    return
  let since = clock.runningMs()
  while (clock.runningMs() - since < SETTLE_MS && performance.now() < latest) {
    await new Promise(resolve => setTimeout(resolve, CLOCK_POLL_MS))
    if (clock.stalls() !== stalls) {
      stalls = clock.stalls()
      since = clock.runningMs()
    }
  }
}

/** 一次自检里与文档类型无关的部分（M6-P2 S10 spec §3）：记下的检查结果与计时、总时限、页面被隐藏的时刻 */
export interface SelftestRun {
  readonly host: SelftestPageHost
  readonly checks: SelftestCheck[]
  /** 计时（enter-exit 的切换；捕获时机的场景里每次捕获的时间线） */
  readonly timings: SelftestTiming[]
  /** 场景的检查最晚做到什么时候（performance.now()）：之后的检查不再做 */
  readonly deadline: number
  /** 这个场景的总时限（毫秒）：deadline 是开始的时刻加上它；超过时的说明写它（各场景不同：请求编辑、Worker 的停顿更长） */
  readonly budgetMs: number
  /** 页面被隐藏的时刻（自检开始之后第一次）：之后的检查不再做 */
  hiddenAt?: string
  /** 整页停住时没做成、又点了几次（pressChromeButton，M6-P6） */
  clickedAgain?: number
}

/** 表格的一次自检：探针、Facade、打开时的快照与几个场景另记的 */
export interface Session extends SelftestRun {
  readonly host: SelftestHost
  /** 当前的编辑器（探针与它的 Facade）：enter-exit 每次切换之后换上新的那一个（adoptEditor） */
  probe: EditorProbe
  api: SelftestApi
  unitId: string
  /** 比较的基准：打开时（自检开始时）的内存快照；enter-exit 退出编辑之后换成那时的 */
  opened: string
  formulaValues?: Record<string, unknown>
  /** 交接的场景走了哪条路与时间线（M3-P5，selftest-report.ts 的 path、timeline） */
  path?: string
  timeline?: SelftestTimelineEntry[]
  /** 真实浏览器的前置复核（M4-P1）记下的事实（selftest-report.ts 的 facts）：判定在驱动脚本里 */
  readonly facts: Record<string, SelftestFact>
  /** 地址里的运行次数（RUNS_PARAM）；没有带时 undefined，复核的场景用各自最少的次数 */
  readonly runs: number | undefined
}

export async function check(session: SelftestRun, id: string, run: () => Promise<string>, timeoutMs = CHECK_TIMEOUT_MS): Promise<boolean> {
  const started = performance.now()
  if (started > session.deadline) {
    session.checks.push({ id, pass: false, detail: `没有做：这个场景的检查超过了总时限（${Math.round(session.budgetMs / 1000)} 秒）`, ms: 0 })
    return false
  }
  if (session.hiddenAt !== undefined) {
    session.checks.push({ id, pass: false, detail: `没有做：页面在 ${session.hiddenAt} 被隐藏（浏览器暂停隐藏页面的动画帧与计时器），之后的结果不可信，让浏览器的窗口露出来再跑`, ms: 0 })
    return false
  }
  const clock = pageClock()
  let pass = true
  let detail: string
  try {
    // 墙上的上限同以前最坏的情形：到总时限才开始的一项，再加它自己的时限
    detail = await withTimeout(run(), timeoutMs, clock, session.deadline + timeoutMs)
  }
  catch (error) {
    pass = false
    detail = describe(error)
  }
  const stalled = clock.stalledMs()
  const note = stalled === 0 ? '' : `（其间整页停住 ${Math.round(stalled / 100) / 10} 秒，没有算进时限）`
  session.checks.push({ id, pass, detail: `${truncate(detail)}${note}`, ms: Math.round(performance.now() - started) })
  await settleAfterStall(clock, session.deadline)
  return pass
}

// ---- 命令日志 ----

/** 有命令日志的探针：表格与文字文档的探针都是（./command-log.ts 的日志），下面几个查询两类共用（M6-P2 S10） */
export interface CommandSource {
  /** 序号大于 after 的各条（默认全部） */
  readonly commands: (after?: number) => readonly ProbeCommand[]
}

export function lastSeq(probe: CommandSource): number {
  return probe.commands().at(-1)?.seq ?? 0
}

export function describeCommand(command: ProbeCommand): string {
  const phase = command.phase === 'executed' ? '执行' : command.canceled ? '取消' : '尝试'
  return `${phase} ${command.id}`
}

/** mark 之后的命令（给不通过时的说明：最多 12 条） */
export function seenSince(probe: CommandSource, mark: number): string {
  const commands = probe.commands(mark)
  return commands.length === 0 ? '之后没有命令' : `之后的命令：${commands.slice(0, 12).map(describeCommand).join('、')}${commands.length > 12 ? '…' : ''}`
}

export function has(probe: CommandSource, mark: number, phase: ProbeCommand['phase'], id: string, canceled?: boolean): boolean {
  return probe.commands(mark).some(command => command.phase === phase && command.id === id && (canceled === undefined || command.canceled === canceled))
}

// ---- 服务器上的文档（同源的接口：页面的 CSP 只许同源连接） ----

/** 服务器上这份文档的内容（快照的原文：服务端原样存下上传的 gzip 字节，读回来就是上传的那一份） */
export async function fetchServerContent(documentId: string): Promise<string> {
  const response = await fetch(`/api/documents/${encodeURIComponent(documentId)}/content`, { cache: 'no-store', credentials: 'same-origin' })
  if (!response.ok)
    fail(`读服务器上的内容：${response.status}`)
  return response.text()
}

/** 服务器上这份文档的修订号与"公式待更新"（GET /api/documents/<id> 的元数据里的两项） */
export async function fetchServerDocument(documentId: string): Promise<{ readonly revision: number, readonly formulasPending: boolean }> {
  const response = await fetch(`/api/documents/${encodeURIComponent(documentId)}`, { cache: 'no-store', credentials: 'same-origin', headers: { accept: 'application/json' } })
  if (!response.ok)
    fail(`读服务器上的文档：${response.status}`)
  const detail = await response.json() as { readonly revision?: unknown, readonly formulasPending?: unknown }
  if (typeof detail.revision !== 'number' || typeof detail.formulasPending !== 'boolean')
    fail('服务器上的文档没有修订号或"公式待更新"')
  return { revision: detail.revision, formulasPending: detail.formulasPending }
}

// ---- 内容与页头 ----

/** 内容与 baseline 不同的部分（给不通过时的说明）：顶层的键，工作表按 id */
export function differences(baseline: string, current: string): string {
  const before = contentOf(baseline) as Record<string, unknown>
  const after = contentOf(current) as Record<string, unknown>
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])]
  const changed = keys.filter(key => canonicalJson(before[key]) !== canonicalJson(after[key]))
  const sheetsBefore = (before.sheets ?? {}) as Record<string, unknown>
  const sheetsAfter = (after.sheets ?? {}) as Record<string, unknown>
  const sheets = [...new Set([...Object.keys(sheetsBefore), ...Object.keys(sheetsAfter)])]
    .filter(id => canonicalJson(sheetsBefore[id]) !== canonicalJson(sheetsAfter[id]))
  return `${changed.join('、')}${sheets.length > 0 ? `（工作表 ${sheets.join('、')}）` : ''}`
}

/** 页头里看得见的、名称恰好是 name 的按钮 */
export function chromeButton(session: SelftestRun, name: string): HTMLElement | undefined {
  return byRole('button', { name, root: session.host.chrome }).find(isVisible)
}

export function describeView(session: SelftestRun): string {
  const view = session.host.view()
  return `页面 ${view.mode ?? '没有状态'}，编辑器 ${view.surface}，容器上是 ${session.host.surface.getAttribute('data-editor-access') ?? '没有编辑器'}`
}

/**
 * 页头里名称恰好是 name 的按钮，等到它能按（M6-P3 S9）。页面不能做的事用 aria-disabled 标成灰的，不用 disabled（焦点不丢，editor-chrome.tsx）：
 * 合成的点击照样送得到，人却按不了，这时点下去得到的"没做"不是缺陷。常见的一种：页面停顿十几秒之后，心跳到了请求的时限，页面照设计先停住保存、
 * 约 2 秒之后重新核对编辑权，核对完按钮才恢复（托管 Mac #23 的真实 Safari 正好在这一会儿点了"保存"）。没有这个按钮时不等，一直不能按时不点，都说明页面的样子
 */
export async function readyChromeButton(session: SelftestRun, name: string): Promise<HTMLElement> {
  const usable = (): HTMLElement | undefined => {
    const button = chromeButton(session, name)
    return button?.getAttribute('aria-disabled') === 'true' ? undefined : button
  }
  if (chromeButton(session, name) === undefined)
    fail(`页头没有"${name}"（${describeView(session)}）`)
  await waitFor(() => usable() !== undefined, CHECK_TIMEOUT_MS)
  return usable() ?? fail(`页头的"${name}" ${CHECK_TIMEOUT_MS / 1000} 秒内一直不能按（${describeView(session)}）`)
}

/** 点页头的按钮做一件要连着服务器的事 */
export interface ChromeAction<T> {
  /** 点之前要等到能按的几个，最后一个是要点的 */
  readonly buttons: readonly [string, ...string[]]
  /** 它会存一次：自动保存记下的原因。不存的没有 */
  readonly upload?: string | undefined
  /** 每次点下去之前做的；again 是停住之后再点的那一次 */
  readonly before?: (again: boolean) => void
  /** 等它做成；没做成时抛出原因 */
  readonly done: () => Promise<T>
}

/** 点一次的结果：做成了，或者没做成的原因与是不是照设计的那一种（点下去之后整页停过，自动保存记的是“没做（stopped）”） */
type Pressed<T> = { readonly result: T } | { readonly error: unknown, readonly designed: boolean }

/**
 * 点下去之后（since 是那一刻的 performance.now()），自动保存记下的是不是页面先停住了保存、这一次没做：这一次的上传（原因是 upload、点了之后才
 * 开始）确实记着“没做（stopped）”，其间有结果的别的上传也都是，没有捕获出错。只认这一种，不去排除别的：失败、没有结果、别的原因没做、
 * 存上了却没退出去，都不算；只有早先排着的定时上传停下了也不算，它说明不了这一次开始过
 */
function onlyStoppedSince(since: number, upload: ChromeAction<unknown>['upload']): boolean {
  const control = (window as unknown as Record<string, AutosaveControl | undefined>)[AUTOSAVE_CONTROL_GLOBAL]
  const results = control?.log().filter(entry => entry.at >= since && entry.kind !== 'capture') ?? []
  return results.every(entry => entry.kind === 'upload' && entry.outcome.kind === 'skipped' && entry.outcome.reason === 'stopped')
    && results.some(entry => entry.kind === 'upload' && entry.trigger === upload && entry.startedAt >= since)
}

/** 等按钮都能按了点下去，等它做成。live 为假时（外层的检查已经记下结果、总时限到了）不点 */
async function pressOnce<T>(session: SelftestRun, { buttons, upload, done }: ChromeAction<T>, live: () => boolean, before: () => void): Promise<Pressed<T>> {
  let target: HTMLElement | undefined
  for (const name of buttons)
    target = await readyChromeButton(session, name)
  if (!live())
    fail('等按钮能按的时候，这一项的时限已经到了')
  before()
  // 停没停过、自动保存记了什么，都从点下去算起
  const clock = pageClock()
  const timer = setInterval(clock.runningMs, CLOCK_POLL_MS)
  const clicked = performance.now()
  target?.click()
  try {
    return { result: await done() }
  }
  catch (error) {
    await settleAfterStall(clock, session.deadline)
    return { error, designed: clock.stalls() > 0 && onlyStoppedSince(clicked, upload) }
  }
  finally {
    clearInterval(timer)
  }
}

/**
 * 点页头的按钮（保存、切换阅读与编辑），等它做成（M6-P6）。照设计会有一种没做成：点下去之后整页停住，在途的心跳到了时限，页面先停住保存、
 * 重新核对编辑权，“保存”变灰约 2 秒，这一次存不上、退不出去。认得出是这一种，就等按钮能按了再点一次，人也是这样；第一次的原因写进说明，
 * 再点仍没做成就不通过。别的没做成照原样不通过：同 E2E 的 support/connection-click.ts，认不出的不再点
 */
export async function pressChromeButton<T>(session: SelftestRun, action: ChromeAction<T>): Promise<{ readonly result: T, readonly note: string }> {
  const recorded = session.checks.length
  const live = (): boolean => session.checks.length === recorded && performance.now() <= session.deadline
  const first = await pressOnce(session, action, live, () => action.before?.(false))
  if ('result' in first)
    return { result: first.result, note: '' }
  if (!first.designed || !live())
    throw first.error
  const reason = `整页停住，页面先停住保存、重新核对编辑权，第一次没做（stopped）：${truncate(describe(first.error), 80)}`
  let note = `（${reason}）`
  let error: unknown
  try {
    const second = await pressOnce(session, action, live, () => {
      session.clickedAgain = (session.clickedAgain ?? 0) + 1
      note = `（${reason}；等能按了又点了一次）`
      action.before?.(true)
    })
    if ('result' in second)
      return { result: second.result, note }
    error = second.error
  }
  catch (reasonNotPressed) {
    error = reasonNotPressed
  }
  return fail(`${describe(error)}${note}`)
}

/** 元素的简短写法（给不通过时的说明） */
function describeElement(element: Element | null): string {
  if (element === null)
    return '页面外'
  const role = element.getAttribute('role')
  const label = element.getAttribute('aria-label')
  return `${element.tagName.toLowerCase()}${role === null ? '' : `[role=${role}]`}${label === null ? '' : `[aria-label=${label}]`}`
}

/**
 * 页面上这一点的元素，真实的点击也落在它上面：等到它在 within 里（关掉的对话框淡出时，它的遮罩还会挡一会儿，
 * 与 Playwright 点击之前等元素能接收事件同样的看法）
 */
export async function hitTarget(point: { readonly x: number, readonly y: number }, within: Element): Promise<Element> {
  const found = (): Element | undefined => {
    const target = document.elementFromPoint(point.x, point.y)
    return target !== null && within.contains(target) ? target : undefined
  }
  await waitFor(() => found() !== undefined, SIGNAL_TIMEOUT_MS)
  const target = found()
  if (target === undefined)
    fail(`(${Math.round(point.x)}, ${Math.round(point.y)}) 被 ${describeElement(document.elementFromPoint(point.x, point.y))} 挡着`)
  return target
}

// ---- 进入、退出编辑（M3-P2 S5；M3-P4 S1 的公式时序也用）----

/** 一次切换最多等多久：申请编辑权或保存、释放，重建，再到 steady（渲染完成之后 3 秒）。Playwright 的三个浏览器里 4 秒上下 */
export const SWITCH_TIMEOUT_MS = 60_000

/**
 * 点了"编辑""退出编辑"之后等页面到 target（editing 或 reading）的 steady，而且容器上是那一种编辑器（edit、read）。
 * 先等切换开始（页面进入过程中的状态 passing：entering、exiting；页头的处理是异步的，退出编辑先确认会话，点下去的那一刻还没开始）；
 * 之后离开了过程中的状态却没有到 target 时不再等：进入没有成功、退出时保存失败、失去编辑权
 */
export async function untilSwitched(session: SelftestRun, target: 'editing' | 'reading', passing: 'entering' | 'exiting'): Promise<void> {
  const access = target === 'editing' ? 'edit' : 'read'
  const mode = (): string | undefined => session.host.view().mode
  if (!await waitFor(() => mode() === passing || mode() === target, SIGNAL_TIMEOUT_MS))
    fail(`点了之后没有开始切换（${describeView(session)}）`)
  const settled = (): boolean => {
    const view = session.host.view()
    if (view.mode === target)
      return view.surface === 'steady' && session.host.surface.getAttribute('data-editor-access') === access
    return view.mode !== passing
  }
  if (!await waitFor(settled, SWITCH_TIMEOUT_MS, 50))
    fail(`${SWITCH_TIMEOUT_MS / 1000} 秒内没有到 steady（${describeView(session)}）`)
  if (mode() !== target)
    fail(`没有到${target === 'editing' ? '编辑' : '阅读'}（${describeView(session)}）`)
}

/**
 * 点页头里的按钮（真实的按钮，合成的点击；先等它能按，等的时间不算进这次切换），等切换完、换上新的编辑器（adopt：两类各自换上新的探针，
 * 调用方在点之前记下旧的）；记下这次切换的耗时（./switch-timing.ts），返回说明
 */
export async function switchBy(session: SelftestRun, timing: SwitchTimingRecorder, button: string, direction: Extract<SwitchDirection, 'enter' | 'exit'>, adopt: () => void): Promise<string> {
  const { note } = await pressChromeButton(session, {
    // 退出先保存："保存"还是灰的时候（正在重新核对编辑权）存不上，页面照设计留在编辑
    buttons: direction === 'exit' ? ['保存', button] : [button],
    upload: direction === 'exit' ? 'exit' : undefined,
    before: () => timing.clear(),
    done: async () => untilSwitched(session, direction === 'enter' ? 'editing' : 'reading', direction === 'enter' ? 'entering' : 'exiting'),
  })
  adopt()
  const ms = switchDurations(summarizeSwitch(direction, timing.marks(), timing.resources()))
  session.timings.push({ id: `switch.${direction}`, ms })
  const network = direction === 'enter' ? `申请编辑权 ${ms.acquire ?? '—'} ms` : `保存 ${ms.save ?? '—'} ms、释放 ${ms.release ?? '—'} ms`
  return `点击到可以操作 ${ms.ready ?? '—'} ms（页头 ${ms.header ?? '—'} ms；${network}；重建 ${ms.rebuild ?? '—'} ms），到 steady ${ms.steady ?? '—'} ms${note}`
}

/** 切换之后换上新的编辑器：探针随编辑器重建（旧的销毁时撤掉，新的就绪时装上） */
export function adoptEditor(session: Session, previous: EditorProbe): void {
  const probe = window.__nerveEditorProbe
  if (probe === undefined || probe === previous)
    fail('页面里没有换上新的编辑器的探针')
  session.probe = probe
  session.api = probe.univerAPI as unknown as SelftestApi
  session.unitId = session.api.getActiveWorkbook().getId()
}
