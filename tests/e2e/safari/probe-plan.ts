// 真实 Safari 能不能跑页面自检的探测（./probe.ts，M6-P2 S10 spec §6）里不碰进程与网络的部分，单元测试覆盖（./probe-plan.test.ts）：
// - 参数（probeOptionsOf）：--idle、--idle-wait、--timeout 三个秒数，不认得的、不是秒数的都是参数不对（准备阶段失败）；
// - 探测页（PROBE_PAGE）：约 10 秒里记下开始时的可见性、每次变化与每一帧的时刻，开始与交回时页面有没有键盘焦点，到时把结果整页带回
//   （location.replace，与自检交回结果的方式相同）；
// - 页面交回的事实（parsePageFacts）与三项检查：页面一直可见、动画帧一直在来、交回时有键盘焦点（pageProblems；没有交回结果也是不能跑的一项事实）；
// - 桌面的检查（desktopProblems）：./desktop.ts 读得出用户多久没有操作与屏幕锁没锁、屏幕没锁，且照自检的门槛等到了用户空闲、等完之后屏幕也没锁、
//   探测期间没人操作——与自检的准备阶段、运行期间是同一套读法与门槛。探测核对的是自检开始之前不久的状况：两者之间隔着构建（几分钟），
//   这期间变了（例如显示器休眠、屏保）由自检自己的检查报出来，照“未知异常即停止”处理；
// - 会话保护在运行（sessionGuardOf）：本轮台账（run.py 写的 run.json）里登记的类型是 native、会话保护在监视并有基线；
// - 结论（conclusionOf）与 GitHub Actions 的步骤输出、注解（githubTargetsOf、githubOutputOf、annotationOf）：在 GitHub Actions 里一定要交给工作流。
import { parseArgs } from 'node:util'
import { z } from 'zod'

/** 探测页的路径 */
export const PROBE_PATH = '/probe'

/** 探测页交回结果的路径（结果在查询参数 PROBE_DATA_PARAM 里，JSON） */
export const PROBE_RESULT_PATH = '/result'

export const PROBE_DATA_PARAM = 'data'

/** 页面记录多久（毫秒） */
export const PROBE_WINDOW_MS = 10_000

/** 动画帧之间最长的间隔（含开始到第一帧、最后一帧到窗口结束）：任何一段不短于它，就算动画帧中断过 */
export const MAX_FRAME_GAP_MS = 1_000

/** 页面记下的帧最多多少个：显示器 120 Hz 时 10 秒约 1200 帧，留余量，也限住结果地址的长度 */
export const MAX_FRAMES = 3_000

/** 注解的标题 */
export const PROBE_TITLE = '真实 Safari 探测'

/** 最多等页面交回结果多久的下限（秒，--timeout）：页面本身约 10 秒，另留打开与载入的时间 */
export const MIN_TIMEOUT_SECONDS = 20

/** 能跑时的原因 */
export const USABLE_REASON = '页面一直可见、动画帧一直在来、交回时有键盘焦点；桌面检查读得出来，屏幕没锁、用户空闲、探测期间没人操作；会话保护在运行'

/** 探测的参数（秒） */
export interface ProbeOptions {
  /** 开始之前用户要空闲多久（--idle，同自检） */
  readonly idleSeconds: number
  /** 等用户空闲最多等多久（--idle-wait，同自检） */
  readonly idleWaitSeconds: number
  /** 打开探测页之后最多等它交回结果多久（--timeout） */
  readonly timeoutSeconds: number
}

/** 一个秒数的参数：没给时用 fallback；给了要是不小于 minimum 的数 */
function secondsOf(value: string | undefined, option: string, fallback: number, minimum: number): { readonly value: number } | { readonly problem: string } {
  if (value === undefined)
    return { value: fallback }
  const parsed = Number(value)
  return value.trim() !== '' && Number.isFinite(parsed) && parsed >= minimum ? { value: parsed } : { problem: `参数不对：${option} 要是不小于 ${minimum} 的秒数：${value}` }
}

/** 解析命令行参数：没给的用 defaults；不认得的选项、多出来的参数、不是秒数或小于下限的值都是参数不对（探测的准备阶段失败） */
export function probeOptionsOf(args: readonly string[], defaults: ProbeOptions): { readonly options: ProbeOptions } | { readonly problem: string } {
  let values: { readonly 'idle'?: string | undefined, readonly 'idle-wait'?: string | undefined, readonly 'timeout'?: string | undefined }
  try {
    ({ values } = parseArgs({ args: [...args], options: { 'idle': { type: 'string' }, 'idle-wait': { type: 'string' }, 'timeout': { type: 'string' } } }))
  }
  catch (error) {
    return { problem: `参数不对：${error instanceof Error ? error.message : String(error)}` }
  }
  const idle = secondsOf(values.idle, '--idle', defaults.idleSeconds, 0)
  if ('problem' in idle)
    return idle
  const idleWait = secondsOf(values['idle-wait'], '--idle-wait', defaults.idleWaitSeconds, 0)
  if ('problem' in idleWait)
    return idleWait
  const timeout = secondsOf(values.timeout, '--timeout', defaults.timeoutSeconds, MIN_TIMEOUT_SECONDS)
  if ('problem' in timeout)
    return timeout
  return { options: { idleSeconds: idle.value, idleWaitSeconds: idleWait.value, timeoutSeconds: timeout.value } }
}

/** 探测页：页面自己的脚本，不引用任何外部资源 */
export const PROBE_PAGE = `<!doctype html><meta charset="utf-8"><title>NerveOffice：真实 Safari 探测</title>
<p>NerveOffice 的真实 Safari 探测：约 ${PROBE_WINDOW_MS / 1000} 秒，记下这一页是不是一直可见、动画帧是不是一直在来，之后自动交回结果。请不要操作键盘和鼠标。</p>
<script>
(() => {
  const start = performance.now()
  const since = () => Math.round(performance.now() - start)
  const initial = document.visibilityState
  const focusedAtStart = document.hasFocus()
  const changes = []
  const frames = []
  let ticks = 0
  document.addEventListener('visibilitychange', () => {
    if (changes.length < 100)
      changes.push({ at: since(), state: document.visibilityState })
  })
  const frame = () => {
    const at = since()
    if (at >= ${PROBE_WINDOW_MS})
      return
    if (frames.length < ${MAX_FRAMES})
      frames.push(at)
    requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
  const timer = setInterval(() => { ticks += 1 }, 500)
  setTimeout(() => {
    clearInterval(timer)
    const facts = { initial, final: document.visibilityState, changes, frames, ticks, elapsed: since(), focusedAtStart, focusedAtEnd: document.hasFocus(), userAgent: navigator.userAgent.slice(0, 512) }
    location.replace('${PROBE_RESULT_PATH}?${PROBE_DATA_PARAM}=' + encodeURIComponent(JSON.stringify(facts)))
  }, ${PROBE_WINDOW_MS})
})()
</script>`

const pageFactsSchema = z.strictObject({
  /** 开始时的 document.visibilityState */
  initial: z.string().max(16),
  /** 交回结果时的 document.visibilityState */
  final: z.string().max(16),
  /** 每次 visibilitychange：相对开始的毫秒与变成什么 */
  changes: z.array(z.strictObject({ at: z.number().int().nonnegative(), state: z.string().max(16) })).max(100),
  /** 每一帧（requestAnimationFrame 的回调）相对开始的毫秒，窗口之内 */
  frames: z.array(z.number().int().nonnegative().max(PROBE_WINDOW_MS - 1)).max(MAX_FRAMES),
  /** 每 500 毫秒一次的计时器触发了几次（只作记录：计时器被压低时会少） */
  ticks: z.number().int().nonnegative(),
  /** 从开始到交回结果的毫秒（只作记录） */
  elapsed: z.number().int().nonnegative(),
  /** 开始时 document.hasFocus()（只作记录：窗口可能还在出来） */
  focusedAtStart: z.boolean(),
  /** 交回结果时 document.hasFocus()：文字文档的几步要在正文里放光标，没有焦点算不能跑 */
  focusedAtEnd: z.boolean(),
  userAgent: z.string().max(512),
})

/** 探测页交回的事实 */
export type PageFacts = z.infer<typeof pageFactsSchema>

/** 解析探测页交回的地址：只认 PROBE_RESULT_PATH，结果是 PROBE_DATA_PARAM 里的 JSON */
export function parsePageFacts(url: URL): PageFacts | { readonly error: string } {
  if (url.pathname !== PROBE_RESULT_PATH)
    return { error: `不是交回结果的地址：${url.pathname}` }
  const raw = url.searchParams.get(PROBE_DATA_PARAM)
  if (raw === null || raw === '')
    return { error: '没有结果' }
  let value: unknown
  try {
    value = JSON.parse(raw)
  }
  catch (error) {
    return { error: `结果不是 JSON：${error instanceof Error ? error.message : String(error)}` }
  }
  const parsed = pageFactsSchema.safeParse(value)
  return parsed.success ? parsed.data : { error: `结果的格式不对：${parsed.error.issues.map(issue => `${issue.path.join('.')} ${issue.message}`).join('；')}` }
}

/** 帧之间最长的间隔（毫秒）：含开始到第一帧、最后一帧到窗口结束；一帧也没有时是整个窗口 */
export function largestFrameGap(frames: readonly number[]): number {
  const points = [0, ...[...frames].sort((a, b) => a - b), PROBE_WINDOW_MS]
  return Math.max(...points.slice(1).map((point, index) => point - (points[index] ?? 0)))
}

/** 页面的三项检查：一直可见、动画帧一直在来、交回时有键盘焦点。没有交回结果（facts 为 undefined）时是一项事实：在 timeoutSeconds 秒内没有回音 */
export function pageProblems(facts: PageFacts | undefined, timeoutSeconds: number): string[] {
  if (facts === undefined)
    return [`页面在 ${timeoutSeconds} 秒内没有交回结果（多半是被挡住或在后台：Safari 停了隐藏页面的计时器）`]
  const problems: string[] = []
  if (facts.initial !== 'visible' || facts.final !== 'visible' || facts.changes.length > 0) {
    const first = facts.changes[0]
    problems.push(`页面没有一直可见：开始时 ${facts.initial}、结束时 ${facts.final}，期间变了 ${facts.changes.length} 次${first === undefined ? '' : `（第一次在 +${first.at} ms 变成 ${first.state}）`}`)
  }
  if (facts.frames.length === 0) {
    problems.push(`没有拿到动画帧（${PROBE_WINDOW_MS / 1000} 秒里 0 帧）`)
  }
  else {
    const gap = largestFrameGap(facts.frames)
    if (gap >= MAX_FRAME_GAP_MS)
      problems.push(`动画帧中断过：最长 ${gap} ms 没有一帧（共 ${facts.frames.length} 帧；每一段都要短于 ${MAX_FRAME_GAP_MS} ms）`)
  }
  if (!facts.focusedAtEnd)
    problems.push('交回结果时页面没有键盘焦点（document.hasFocus() 为假）：Safari 的窗口不在最前，或者有别的窗口挡在前面；文字文档的几步要在正文里放光标')
  return problems
}

/** 一次读取：读到的值，或者读不出来的原因 */
export type Reading<T> = { readonly value: T } | { readonly error: string }

/** 桌面的事实（./desktop.ts 读的） */
export interface DesktopFacts {
  /** 开始时用户多久没有操作（秒）；undefined 是 ioreg 的输出里没有 HIDIdleTime */
  readonly idle: Reading<number | undefined>
  /** 开始时屏幕锁着没有（或者这次登录不在控制台上） */
  readonly locked: Reading<boolean>
  /** 照自检的门槛等到了用户空闲没有；没有等（读不出来、屏幕锁着）时不写 */
  readonly idleReached?: boolean | undefined
  /** 等完空闲、打开 Safari 之前再看一次屏幕锁着没有（等的时候可能锁上）；没有等时不写 */
  readonly lockedAfterIdle?: Reading<boolean> | undefined
  /** 探测期间用户回来的时刻（键盘、鼠标有了操作，ISO）；没有时不写 */
  readonly returnedAt?: string | undefined
  /** 探测结束时屏幕锁着没有；没有走到这一步时不写 */
  readonly lockedAtEnd?: Reading<boolean> | undefined
}

/** 桌面的检查：空闲与锁屏读得出来、屏幕没锁、等到了空闲（门槛 idleSeconds 秒，最多等 idleWaitSeconds 秒，与自检相同）、探测期间没人操作 */
export function desktopProblems(facts: DesktopFacts, idleSeconds: number, idleWaitSeconds: number): string[] {
  const problems: string[] = []
  if ('error' in facts.idle)
    problems.push(`读不出用户多久没有操作（ioreg）：${facts.idle.error}`)
  else if (facts.idle.value === undefined)
    problems.push('读不出用户多久没有操作：ioreg 的输出里没有 HIDIdleTime')
  if ('error' in facts.locked)
    problems.push(`读不出屏幕锁没锁（ioreg）：${facts.locked.error}`)
  else if (facts.locked.value)
    problems.push('屏幕锁着（或者这次登录不在控制台上）：Safari 的页面都是隐藏的')
  if (facts.idleReached === false)
    problems.push(`等了 ${idleWaitSeconds} 秒，用户一直不空闲（要空闲满 ${idleSeconds} 秒，与自检的门槛相同）`)
  if (facts.lockedAfterIdle !== undefined) {
    if ('error' in facts.lockedAfterIdle)
      problems.push(`等完空闲之后读不出屏幕锁没锁（ioreg）：${facts.lockedAfterIdle.error}`)
    else if (facts.lockedAfterIdle.value)
      problems.push('等完空闲之后屏幕锁着（或者这次登录不在控制台上）：Safari 的页面都是隐藏的')
  }
  if (facts.returnedAt !== undefined)
    problems.push(`探测期间用户回来了（${facts.returnedAt}，键盘、鼠标有了操作）：自检遇到这种情况作废`)
  if (facts.lockedAtEnd !== undefined) {
    if ('error' in facts.lockedAtEnd)
      problems.push(`探测结束时读不出屏幕锁没锁（ioreg）：${facts.lockedAtEnd.error}`)
    else if (facts.lockedAtEnd.value)
      problems.push('探测结束时屏幕锁着（或者这次登录不在控制台上）')
  }
  return problems
}

const manifestSchema = z.object({
  kind: z.unknown().optional(),
  desktopSession: z.object({
    status: z.unknown().optional(),
    baseline: z.object({ windowServer: z.object({}).loose(), loginwindow: z.object({}).loose() }).loose().optional(),
    readCount: z.unknown().optional(),
  }).loose().optional(),
}).loose()

/** 会话保护的记录（写进结果文件）；有问题时说明原因（探测的准备阶段失败：要经 run.py 按 native 登记） */
export interface SessionGuard {
  readonly record?: { readonly kind: unknown, readonly status: unknown, readonly readCount: unknown }
  readonly problem?: string
}

/** 读本轮台账（run.py 写的 run.json）：按 native 登记、会话保护在监视并有基线（WindowServer 与 loginwindow）才算在运行 */
export function sessionGuardOf(manifest: unknown): SessionGuard {
  const parsed = manifestSchema.safeParse(manifest)
  if (!parsed.success)
    return { problem: '本轮台账的格式不对' }
  const { kind, desktopSession } = parsed.data
  if (kind !== 'native')
    return { problem: `这次按 ${String(kind)} 登记：探测要经 run.py 按 native 登记（会话保护守着桌面会话）` }
  if (desktopSession === undefined)
    return { problem: '台账里没有会话保护的记录（desktopSession）' }
  if (desktopSession.status !== 'monitoring')
    return { problem: `会话保护的状态是 ${String(desktopSession.status)}（应当是 monitoring）` }
  if (desktopSession.baseline === undefined)
    return { problem: '会话保护在监视却没有基线（WindowServer 与 loginwindow）' }
  return { record: { kind, status: desktopSession.status, readCount: desktopSession.readCount } }
}

/** 探测的结论：usable 与原因 */
export interface ProbeConclusion {
  readonly usable: boolean
  readonly reason: string
}

/** 没有问题就能跑；有问题时原因是各项问题连起来 */
export function conclusionOf(problems: readonly string[]): ProbeConclusion {
  return problems.length === 0 ? { usable: true, reason: USABLE_REASON } : { usable: false, reason: problems.join('；') }
}

function oneLine(text: string): string {
  return text.replace(/\r?\n|\r/g, ' ')
}

/** 结论交到哪里：步骤的输出（GITHUB_OUTPUT 那个文件）与要不要打注解（在 GitHub Actions 里） */
export interface GithubTargets {
  readonly output: string | undefined
  readonly annotate: boolean
}

/**
 * 从环境变量看结论交到哪里。在 GitHub Actions 里却没有 GITHUB_OUTPUT 时交回问题（探测的准备阶段失败）：结论交不给工作流，自检的条件为假、
 * 悄悄跳过，job 却是绿的（S10 第三批独立审查 M-2）。工作流另有一步核对 usable 是 true 或 false（mac-workflow.test.ts）
 */
export function githubTargetsOf(env: Readonly<Record<string, string | undefined>>): { readonly targets: GithubTargets } | { readonly problem: string } {
  const output = env.GITHUB_OUTPUT === undefined || env.GITHUB_OUTPUT === '' ? undefined : env.GITHUB_OUTPUT
  const annotate = env.GITHUB_ACTIONS === 'true'
  if (annotate && output === undefined)
    return { problem: '在 GitHub Actions 里却没有 GITHUB_OUTPUT：结论交不给工作流，自检会被悄悄跳过' }
  return { targets: { output, annotate } }
}

/** 写进 GITHUB_OUTPUT 的两行：usable 与 reason（一行；工作流按 usable 决定跑不跑自检） */
export function githubOutputOf(conclusion: ProbeConclusion): string {
  return `usable=${String(conclusion.usable)}\nreason=${oneLine(conclusion.reason)}\n`
}

/** GitHub 的工作流命令里，消息要转义的字符（% 与换行） */
function escapeData(text: string): string {
  return text.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A')
}

/** 注解：能跑是 notice，不能跑是 warning（job 照常结束，原因写在注解里） */
export function annotationOf(conclusion: ProbeConclusion): string {
  return `::${conclusion.usable ? 'notice' : 'warning'} title=${PROBE_TITLE}::${conclusion.usable ? '能跑' : '不能跑'}：${escapeData(conclusion.reason)}`
}
