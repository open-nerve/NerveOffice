// 一次页面自检的开始与交回里与文档类型无关的部分（M6-P2 S10 spec §3，从 ./selftest.ts 抽出来，行为不变）：表格（./selftest.ts）与
// 文字文档（./doc-selftest.ts）的自检共用。
// - 地址里要求的场景与 next：next 不是本机的地址时不跑、不跳转，原因写在页面的最上面（M3-P2 复核 B7）；
// - 一次运行（./selftest-session.ts 的 SelftestRun）从空的检查与计时开始，最晚做到开始的时刻加上总时限；
// - 页面中途被隐藏（Safari 几秒之后就暂停隐藏的页面）：记下第一次的时刻，之后的检查不再做；开始时已经隐藏同样算；场景本来就要隐藏的不算；
// - 整页停住过几次、共多久、停住之后又点过几次（M6-P6）：检查照样通过，总数随结果交回，驱动脚本打印出来；
// - 编辑器页没有就绪、页面被隐藏时结果里的说明；
// - 结果的拼装与整页交回（替换当前的历史记录；跳之前放行编辑器页的离开提示）。
// 只在测试构建里（editor/testing/，随自检的分块动态引入）
import type { SelftestCheck, SelftestFact, SelftestPage, SelftestReport, SelftestStalls, SelftestTimelineEntry, SelftestTiming } from './selftest-report.ts'
import type { SelftestPageHost, SelftestRun } from './selftest-session.ts'
import { pageClock } from './selftest-dom.ts'
import { encodeSelftestReport, NEXT_PARAM, nextProblem, reportUrl, SELFTEST_PARAM, SELFTEST_REPORT_FORMAT } from './selftest-report.ts'
import { truncate } from './selftest-session.ts'

/** 地址里要求的：场景（selftest）、交回结果的地址（next；没有时只跑、不跳转）与其余的参数（例如表格的 runs） */
export interface SelftestTarget {
  readonly scenario: string
  readonly next: string | null
  readonly params: URLSearchParams
}

/** 自检没有运行的原因：写在页面的最上面（手工打开时看得到），页面的其余部分照常 */
function showProblem(text: string): void {
  const notice = document.createElement('p')
  notice.setAttribute('role', 'alert')
  notice.textContent = text
  document.body.prepend(notice)
}

/**
 * 地址里要求的场景与 next。next 不是本机的地址时（nextProblem）原因写在页面上，交回 undefined、不跑：
 * 带着任意 next 打开测试构建的编辑器页，既不会动这份文档（有的场景要保存），也不会把结果带出本机
 */
export function selftestTarget(): SelftestTarget | undefined {
  const params = new URL(window.location.href).searchParams
  const next = params.get(NEXT_PARAM)
  const problem = next === null ? undefined : nextProblem(next)
  if (problem !== undefined) {
    showProblem(`页面自检没有运行：${problem}`)
    return undefined
  }
  return { scenario: params.get(SELFTEST_PARAM) ?? '', next, params }
}

/** 一次运行：检查与计时从空开始，最晚做到现在加上总时限（毫秒） */
export function selftestRunOf(host: SelftestPageHost, budgetMs: number): SelftestRun {
  return { host, checks: [], timings: [], deadline: performance.now() + budgetMs, budgetMs }
}

/**
 * 记下页面第一次被隐藏的时刻（run.hiddenAt）：浏览器窗口被挡住、切到别的标签页时 Safari 几秒之后就暂停它，余下的检查不再做（check 按它跳过），
 * 趁计时器还在走把结果交回去。自检开始时已经隐藏了（到 steady 之前就被挡住：挂接只在页面一开始就隐藏时不等 steady）同样算，不然每项都在
 * 没有动画帧的页面上超时。expected 为真的场景本来就要页面在中途隐藏（例如表格的 hidden-save），不记。交回停止的函数
 */
export function watchHidden(run: SelftestRun, expected: boolean): () => void {
  if (expected)
    return () => {}
  const onVisibility = (): void => {
    if (document.visibilityState === 'hidden')
      run.hiddenAt ??= new Date().toISOString()
  }
  onVisibility()
  document.addEventListener('visibilitychange', onVisibility)
  return () => document.removeEventListener('visibilitychange', onVisibility)
}

/** 隔多久读一次页面的钟（毫秒） */
const STALL_POLL_MS = 100

/** 从现在起数整页停住了几次、多久（检查里外都算）；交回停止的函数，停止时给出总数，没停过、也没有再点过时 undefined */
export function watchStalls(run: SelftestRun): () => SelftestStalls | undefined {
  const clock = pageClock()
  const timer = setInterval(clock.runningMs, STALL_POLL_MS)
  return () => {
    clearInterval(timer)
    const stalls = { count: clock.stalls(), ms: Math.round(clock.stalledMs()), clickedAgain: run.clickedAgain ?? 0 }
    return stalls.count === 0 && stalls.clickedAgain === 0 ? undefined : stalls
  }
}

/** 页面被隐藏过时结果里的说明；没有被隐藏时 undefined */
export function hiddenFailure(run: SelftestRun): string | undefined {
  return run.hiddenAt === undefined ? undefined : `页面在 ${run.hiddenAt} 被隐藏，余下的检查没有做`
}

/** 编辑器页没有就绪时结果里的说明（载入失败、等不到 steady、开始时在后台）；就绪时 undefined */
export function notReadyProblem(page: SelftestPage): string | undefined {
  if (page.state === 'ready')
    return undefined
  return `编辑器页没有就绪（${page.state}${page.detail === undefined ? '' : `：${page.detail}`}）`
}

/** 一次运行的结果里随场景不同的部分：检查与计时、没跑完的原因，以及表格的几个场景另带的 */
export interface SelftestOutcome {
  readonly checks: readonly SelftestCheck[]
  readonly timings: readonly SelftestTiming[]
  readonly failure: string | undefined
  readonly formulaValues?: Readonly<Record<string, unknown>> | undefined
  readonly path?: string | undefined
  readonly timeline?: readonly SelftestTimelineEntry[] | undefined
  readonly facts?: Readonly<Record<string, SelftestFact>> | undefined
  readonly stalls?: SelftestStalls | undefined
}

/** 结果：页面的状态、可见性与页面错误照 host 取（错误截短，结果放在地址里），没有计时时不带 timings */
export function selftestReportOf(host: SelftestPageHost, scenario: string, outcome: SelftestOutcome): SelftestReport {
  return {
    format: SELFTEST_REPORT_FORMAT,
    scenario,
    documentId: host.documentId,
    userAgent: navigator.userAgent,
    startedAt: host.startedAt,
    finishedAt: new Date().toISOString(),
    page: host.page,
    visibility: host.visibility(),
    checks: outcome.checks,
    pageErrors: host.pageErrors().map(text => truncate(text)),
    consoleErrors: host.consoleErrors().map(text => truncate(text)),
    ignoredNotices: host.ignoredNotices().map(text => truncate(text)),
    formulaValues: outcome.formulaValues,
    timings: outcome.timings.length === 0 ? undefined : outcome.timings,
    path: outcome.path,
    timeline: outcome.timeline,
    facts: outcome.facts,
    stalls: outcome.stalls,
    failure: outcome.failure,
  }
}

/**
 * 把结果带到 next（整页跳转，替换当前的历史记录）：跳之前放行编辑器页的离开提示（编辑时改过内容的场景留着没保存的修改）。
 * 没有 next 时只跑、不跳转（手工调试时在开发者工具里看页面）
 */
export async function deliverReport(host: SelftestPageHost, next: string | null, report: SelftestReport): Promise<void> {
  if (next === null)
    return
  const url = reportUrl(next, await encodeSelftestReport(report))
  host.allowLeave()
  window.location.replace(url)
}
