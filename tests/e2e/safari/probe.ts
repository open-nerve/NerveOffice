// 真实 Safari 能不能跑页面自检的探测（M6-P2 S10 spec §6）。托管 Mac 的 safari job（.github/workflows/mac.yml）先跑它，能跑才跑文字文档的几步
// （./selftest.ts）；本机也可以跑。不改 Safari 的设置，不用“允许远程自动化”，只用 open -a。四件事都成立才算能跑（判定在 ./probe-plan.ts）：
// 1. 会话保护在运行：本进程经 run.py 按 native 登记，会话保护（tools/test-resources/desktop_session.py）在启动之前与运行之中守着桌面会话、会话变了
//    就停下本轮；这里读本轮台账核对它在监视并有基线。不是时准备阶段失败——那是跑法不对，不是这台机器的事实；
// 2. 桌面检查读得出来且屏幕没锁：./desktop.ts 读用户多久没有操作与屏幕锁没锁（自检的同一套读法），照自检的门槛等用户空闲满 --idle 秒
//    （最多 --idle-wait 秒），等完再看一次锁屏；探测期间每秒看一次有没有人操作（自检遇到就作废），结束时再看一次锁屏。没过时不打开 Safari
//    （锁着屏打开也是隐藏的页面；用户在用电脑时不打扰）。显示器休眠与屏保的设置另记进结果，供诊断，不作判定；
// 3. 页面一直可见、动画帧一直在来、交回时有键盘焦点：起本机的小服务（只给探测页、收结果），先 open -a Safari 让 Safari 起来、等几秒（本机跑时
//    它可能没在运行；托管 Mac 的工作流已经先启动过一次，见 tools/test-resources/ci_mac_safari.py），再 open -a Safari 打开探测页（带到前台，同自检的 --front）。页面约
//    10 秒内记下可见性的变化、每一帧的时刻与有没有键盘焦点，整页带回结果；超时没有交回算不能跑（一项事实），交回的解不开算出错；
// 4. 结论交得出去：在 GitHub Actions 里一定要有 GITHUB_OUTPUT（否则自检会被悄悄跳过），没有时准备阶段失败。
// 探测核对的是自检开始之前不久的状况：工作流里两者之间隔着构建（几分钟），这期间变了由自检自己的检查报出来。
// 结论写进 test-results/native-safari-probe/<时间>.json（经 run.py 发布到 tests/e2e/safari-results/）；在 GitHub Actions 里另写步骤的输出
// （usable、reason：工作流核对交回了结论，再按 usable 决定跑不跑自检）与注解（能跑是 notice，不能跑是 warning）。
// 退出码：0 探测做完（能跑、不能跑都是 0：不能跑是这台机器的事实，job 照常结束）；3 准备阶段失败（没经 run.py 按 native 登记、参数不对、
// 在 GitHub Actions 里没有 GITHUB_OUTPUT、Safari 打不开）；1 别的出错。
// 用法：pnpm --filter @nerve-office/e2e run safari:probe [--idle 秒] [--idle-wait 秒] [--timeout 秒（不小于 20）]
import type { AddressInfo } from 'node:net'
import type { DesktopFacts, PageFacts, Reading } from './probe-plan.ts'
import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import process from 'node:process'
import { managedOutputPath, managedRunManifest } from '../support/managed-output.ts'
import { DEFAULT_IDLE_SECONDS, DEFAULT_IDLE_WAIT_SECONDS, hidIdleSeconds, macosVersion, powerSettings, safariVersion, screenLocked, screensaverIdleTime, waitForIdle, watchActivity } from './desktop.ts'
import { annotationOf, conclusionOf, desktopProblems, githubOutputOf, githubTargetsOf, largestFrameGap, pageProblems, parsePageFacts, PROBE_PAGE, PROBE_PATH, PROBE_RESULT_PATH, PROBE_WINDOW_MS, probeOptionsOf, sessionGuardOf } from './probe-plan.ts'
import { resultFileName } from './result-file.ts'

/** 准备阶段失败 */
const SETUP_FAILED = 3

/** 最多等页面交回结果多久（秒，--timeout）：页面本身约 10 秒 */
const DEFAULT_TIMEOUT_SECONDS = 60

/** 先让 Safari 起来，过多久再打开探测页：Safari 没在运行时，冷启动的窗口要一会儿才在前面 */
const LAUNCH_SETTLE_MS = 10_000

/** 收结果的地址最长多少字节（帧的时刻在查询参数里，最多约 20 KiB） */
const MAX_REQUEST_HEADER_BYTES = 1024 * 1024

function say(message: string): void {
  process.stdout.write(`真实 Safari 的探测：${message}\n`)
}

class SetupError extends Error {
  override readonly name = 'SetupError'
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function reading<T>(read: () => T): Reading<T> {
  try {
    return { value: read() }
  }
  catch (error) {
    return { error: messageOf(error) }
  }
}

/** 本机的小服务：给探测页（PROBE_PATH）、收页面交回的结果（PROBE_RESULT_PATH） */
interface ProbeServer {
  readonly origin: string
  /** 第一次交回的、解得开的结果 */
  readonly facts: () => PageFacts | undefined
  /** 解不开的交回（探测本身出错） */
  readonly rejected: readonly string[]
  readonly close: () => Promise<void>
}

async function startProbeServer(): Promise<ProbeServer> {
  let facts: PageFacts | undefined
  const rejected: string[] = []
  let origin = ''
  const server = createServer({ maxHeaderSize: MAX_REQUEST_HEADER_BYTES }, (request, response) => {
    const url = new URL(request.url ?? '/', origin)
    if (url.pathname === PROBE_PATH) {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(PROBE_PAGE)
      return
    }
    if (url.pathname !== PROBE_RESULT_PATH) {
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('没有这一页')
      return
    }
    const parsed = parsePageFacts(url)
    if ('error' in parsed) {
      rejected.push(parsed.error)
      say(`收到的结果解不开：${parsed.error}`)
    }
    else if (facts === undefined) {
      facts = parsed
      say('探测页交回了结果')
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
    response.end('<!doctype html><meta charset="utf-8"><title>真实 Safari 探测结束</title><p>NerveOffice 的真实 Safari 探测结束，结果已交给探测脚本。可以关掉这个标签页。</p>')
  })
  server.on('clientError', (error: NodeJS.ErrnoException, socket) => {
    // 浏览器预先建好、没用上就断开的连接（ECONNRESET）不是问题；别的（例如地址超长）说出来
    if (error.code !== 'ECONNRESET')
      say(`没能读出一个请求：${error.message}`)
    socket.destroy()
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return {
    origin,
    facts: () => facts,
    rejected,
    close: async () => new Promise<void>((resolve) => {
      server.closeAllConnections()
      server.close(() => resolve())
    }),
  }
}

/** 等页面交回结果（解得开的，或者解不开的），最多到 deadline；到时没有交回为 undefined */
async function waitForFacts(server: ProbeServer, deadline: number): Promise<PageFacts | undefined> {
  while (server.facts() === undefined && server.rejected.length === 0 && Date.now() < deadline)
    await new Promise(resolve => setTimeout(resolve, 200))
  return server.facts()
}

function openInSafari(args: readonly string[]): void {
  try {
    execFileSync('open', ['-a', 'Safari', ...args])
  }
  catch (error) {
    throw new SetupError(`Safari 打不开：${messageOf(error)}`)
  }
}

/** 桌面检查之后，在 Safari 里量页面：交回页面的事实（超时为 undefined）与探测期间的桌面事实 */
async function measurePage(desktop: DesktopFacts, timeoutSeconds: number): Promise<{ readonly page: PageFacts | undefined, readonly desktop: DesktopFacts }> {
  const server = await startProbeServer()
  // 从这里起每秒看一次有没有人操作：open 与窗口的开关不让空闲归零（./desktop.ts），归零了就是有人操作
  const activity = watchActivity()
  try {
    say(`先让 Safari 起来，${LAUNCH_SETTLE_MS / 1000} 秒之后打开探测页`)
    openInSafari([])
    await new Promise(resolve => setTimeout(resolve, LAUNCH_SETTLE_MS))
    say(`在 Safari 里（带到前台）打开探测页：约 ${PROBE_WINDOW_MS / 1000} 秒，最多等 ${timeoutSeconds} 秒`)
    openInSafari([new URL(PROBE_PATH, server.origin).href])
    const page = await waitForFacts(server, Date.now() + timeoutSeconds * 1000)
    if (page === undefined && server.rejected.length > 0)
      throw new Error(`探测页交回的结果解不开：${server.rejected.join('；')}`)
    const returnedAt = activity.returnedAt()
    return {
      page,
      desktop: { ...desktop, ...(returnedAt === undefined ? {} : { returnedAt: new Date(returnedAt).toISOString() }), lockedAtEnd: reading(() => screenLocked()) },
    }
  }
  finally {
    activity.stop()
    await server.close()
  }
}

async function main(): Promise<number> {
  const parsed = probeOptionsOf(process.argv.slice(2), { idleSeconds: DEFAULT_IDLE_SECONDS, idleWaitSeconds: DEFAULT_IDLE_WAIT_SECONDS, timeoutSeconds: DEFAULT_TIMEOUT_SECONDS })
  if ('problem' in parsed)
    throw new SetupError(parsed.problem)
  const { idleSeconds, idleWaitSeconds, timeoutSeconds } = parsed.options
  const github = githubTargetsOf(process.env)
  if ('problem' in github)
    throw new SetupError(github.problem)
  let resultsDirectory: string
  let manifest: unknown
  try {
    resultsDirectory = managedOutputPath('native-safari-probe')
    manifest = managedRunManifest()
  }
  catch (error) {
    throw new SetupError(`要经 run.py 按 native 登记运行（pnpm --filter @nerve-office/e2e run safari:probe）：${messageOf(error)}`)
  }
  const guard = sessionGuardOf(manifest)
  if (guard.problem !== undefined)
    throw new SetupError(guard.problem)
  const startedAt = new Date()
  const safari = safariVersion()
  const macos = macosVersion()
  say(`Safari ${safari}（macOS ${macos}）；会话保护在监视`)
  // 显示器休眠与屏保的设置：只记进结果，供诊断页面为什么隐藏，不作判定
  const power = { pmset: reading(() => powerSettings()), screensaverIdleTime: reading(() => screensaverIdleTime()) }
  let desktop: DesktopFacts = { idle: reading(() => hidIdleSeconds()), locked: reading(() => screenLocked()) }
  const { idle, locked } = desktop
  if ('value' in idle && idle.value !== undefined && 'value' in locked && !locked.value) {
    const idleReached = await waitForIdle(idleSeconds, idleWaitSeconds, say)
    // 等的时候屏幕可能锁上：打开 Safari 之前再看一次（自检同样）
    desktop = { ...desktop, idleReached, lockedAfterIdle: reading(() => screenLocked()) }
  }
  let page: PageFacts | undefined
  const opened = desktopProblems(desktop, idleSeconds, idleWaitSeconds).length === 0
  if (opened)
    ({ page, desktop } = await measurePage(desktop, timeoutSeconds))
  const problems = [...desktopProblems(desktop, idleSeconds, idleWaitSeconds), ...(opened ? pageProblems(page, timeoutSeconds) : ['没有打开 Safari（桌面的检查没过）'])]
  const conclusion = conclusionOf(problems)
  mkdirSync(resultsDirectory, { recursive: true })
  const file = `${resultsDirectory}/${resultFileName(startedAt)}`
  writeFileSync(file, `${JSON.stringify({
    tool: 'tests/e2e/safari/probe.ts',
    startedAt: startedAt.toISOString(),
    finishedAt: new Date().toISOString(),
    safari,
    macos,
    options: { idleSeconds, idleWaitSeconds, timeoutSeconds },
    session: guard.record,
    desktop,
    power,
    opened,
    page: page ?? null,
    largestFrameGap: page === undefined ? null : largestFrameGap(page.frames),
    problems,
    conclusion,
  }, null, 2)}\n`)
  say(`显示器休眠与睡眠：${'value' in power.pmset ? power.pmset.value.join('，') || '（pmset 的输出里没有）' : `读不出来（${power.pmset.error}）`}；屏保的 idleTime：${'value' in power.screensaverIdleTime ? power.screensaverIdleTime.value : '读不出来（多半是没有设过、按系统默认，原文在结果文件里）'}`)
  if (page !== undefined)
    say(`页面：开始时 ${page.initial}、结束时 ${page.final}，可见性变了 ${page.changes.length} 次；${page.frames.length} 帧，帧之间最长 ${largestFrameGap(page.frames)} ms；计时器 ${page.ticks} 次，用时 ${page.elapsed} ms；键盘焦点开始时 ${String(page.focusedAtStart)}、交回时 ${String(page.focusedAtEnd)}`)
  say(`${conclusion.usable ? '能跑' : '不能跑'}：${conclusion.reason}`)
  say(`结果写在 ${file}`)
  if (github.targets.output !== undefined)
    appendFileSync(github.targets.output, githubOutputOf(conclusion))
  if (github.targets.annotate)
    process.stdout.write(`${annotationOf(conclusion)}\n`)
  return 0
}

main().then(code => process.exit(code), (error: unknown) => {
  say(error instanceof SetupError ? error.message : `出错：${error instanceof Error ? error.stack ?? error.message : String(error)}`)
  process.exit(error instanceof SetupError ? SETUP_FAILED : 1)
})
