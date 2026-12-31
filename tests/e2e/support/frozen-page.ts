// 用例失败、页面又不回应时，记下网页进程那一刻在忙还是在等（DEF-166）。
//
// Linux 的 WebKit 上见过一次（M6-P6，线上 #142）：编辑器渲染完的那一刻整页停住，不画、不发请求，也不回应 Playwright，直到用例超时。
// 录像与服务端日志只看得出它停了，分不清是页面里的脚本跑不完，还是浏览器自己的线程在互相等；本机反复打开又造不出来。
// 所以失败时多看一眼：主线程这两秒里一直在用 CPU，是在忙，多半是脚本或排版跑不完；几乎不用、又停在锁上（futex），是在等别的线程或进程；
// 停在等事件的地方（poll），是闲着，正常的页面没事干时就是这样（同一次启动里另有一两个不相干的网页进程，平时都是这个样子）。
// 三种都在本机 Docker 的 WebKit 里造出来核对过。
//
// 只在 Linux 的 WebKit 上、用例已经失败、并且有页面不回应时才做；只读 /proc，不碰进程，不改变用例的结论，自己出错也只记一笔。
import type { BrowserContext, TestInfo } from '@playwright/test'
import type { ProcessRow } from './browser-processes.ts'
import { readdirSync, readFileSync } from 'node:fs'
import process from 'node:process'
import { descendantsOf, launchRootIn, readProcessTable, roleOf } from './browser-processes.ts'

/** 问页面一声，等多久算不回应 */
export const ANSWER_TIMEOUT_MS = 3_000
/** 隔多久看两次用掉的 CPU */
export const SAMPLE_MS = 2_000
/** 记下过的用例带这一类注解（报告里能数） */
export const FROZEN_PAGE_ANNOTATION = 'frozen-page'

/** 一个线程此刻的样子；cpuTicks 是开始以来用掉的 CPU（时钟滴答，Linux 上一秒 100 个） */
export interface ThreadUse {
  readonly tid: number
  readonly name: string
  readonly state: string
  /** 睡在内核的哪个函数里；读不到时是空串 */
  readonly waitingIn: string
  readonly cpuTicks: number
}

const TICK_MS = 10
/** 主线程没事干时睡在内核的这几个函数里（等文件描述符上的事件） */
const WAITING_FOR_EVENTS = /^(?:poll_|ep_poll|do_epoll_)/

/** /proc/<pid>/task/<tid>/stat 的一行：线程名可能含空格与括号，从最后一个右括号之后切；第 14、15 项是用户态与内核态的滴答 */
export function parseThread(tid: number, stat: string, waitingIn: string): ThreadUse | undefined {
  const open = stat.indexOf('(')
  const close = stat.lastIndexOf(')')
  if (open < 0 || close < open)
    return undefined
  const fields = stat.slice(close + 1).trim().split(/\s+/)
  const cpuTicks = Number(fields[11]) + Number(fields[12])
  if (fields[0] === undefined || fields[0] === '' || !Number.isInteger(cpuTicks))
    return undefined
  return { tid, name: stat.slice(open + 1, close), state: fields[0], waitingIn: waitingIn === '0' ? '' : waitingIn, cpuTicks }
}

/** 主线程在做什么。机器忙的时候在跑的线程也分不到多少 CPU，不能说成在等；读不到停在哪里时也不断定 */
function verdictOf(main: ThreadUse, usedMs: number, sampleMs: number): string {
  if (usedMs >= sampleMs / 2)
    return '在忙'
  if (main.state === 'R')
    return '在跑，没分到多少 CPU'
  if (main.waitingIn === '')
    return '没有在跑，读不到停在哪里'
  return WAITING_FOR_EVENTS.test(main.waitingIn) ? '闲着' : '在等'
}

/** 一个网页进程隔 sampleMs 看两次：主线程在忙、在等还是闲着，另列这段时间里用 CPU 最多的几个线程 */
export function describeProcess(pid: number, before: readonly ThreadUse[], after: readonly ThreadUse[], sampleMs: number): string {
  const earlier = new Map(before.map(thread => [thread.tid, thread.cpuTicks]))
  const used = (thread: ThreadUse): number => (thread.cpuTicks - (earlier.get(thread.tid) ?? thread.cpuTicks)) * TICK_MS
  const main = after.find(thread => thread.tid === pid)
  const written = (thread: ThreadUse): string => `${thread.name}（${thread.state}${thread.waitingIn === '' ? '' : `，停在 ${thread.waitingIn}`}）用了 ${used(thread)} 毫秒`
  if (main === undefined)
    return `网页进程 ${pid} 的主线程已经不在`
  const busiest = after.filter(thread => thread.tid !== pid && used(thread) > 0).sort((a, b) => used(b) - used(a)).slice(0, 4)
  return `网页进程 ${pid}：主线程${verdictOf(main, used(main), sampleMs)}，${sampleMs} 毫秒里 ${written(main)}；别的线程 ${busiest.length === 0 ? '都没有用 CPU' : busiest.map(written).join('、')}（共 ${after.length} 个线程）`
}

export interface FrozenPageSources {
  readonly platform: NodeJS.Platform
  readonly processes: () => readonly ProcessRow[]
  readonly threads: (pid: number) => readonly ThreadUse[]
  readonly pause: (ms: number) => Promise<void>
}

function readText(path: string): string {
  try {
    return readFileSync(path, 'utf8')
  }
  catch {
    return ''
  }
}

const REAL: FrozenPageSources = {
  platform: process.platform,
  processes: () => readProcessTable('linux'),
  threads: pid => readdirSync(`/proc/${pid}/task`).flatMap((name) => {
    const at = `/proc/${pid}/task/${name}`
    return parseThread(Number(name), readText(`${at}/stat`), readText(`${at}/wchan`).trim()) ?? []
  }),
  pause: async ms => new Promise(resolve => setTimeout(resolve, ms)),
}

/** 夹具在关闭上下文之前调用。write 收到的一行在 GitHub 上写成 notice，不登录也看得到 */
export async function noteFrozenPages(context: Pick<BrowserContext, 'pages'>, profileDir: string, testInfo: Pick<TestInfo, 'annotations' | 'title' | 'status' | 'expectedStatus'>, write: (line: string) => void = line => process.stdout.write(line), sources: FrozenPageSources = REAL): Promise<void> {
  if (sources.platform !== 'linux' || testInfo.status === testInfo.expectedStatus)
    return
  const note = (text: string): void => {
    testInfo.annotations.push({ type: FROZEN_PAGE_ANNOTATION, description: text })
    const prefix = process.env.GITHUB_ACTIONS === 'true' ? '::notice title=失败时页面不回应（DEF-166）::' : '失败时页面不回应（DEF-166）：'
    write(`${prefix}${testInfo.title}：${text}\n`)
  }
  try {
    // 出错也算回应：页面已经关掉、正在跳转，都不是停住
    const answers = await Promise.all(context.pages().map(async page => Promise.race([page.evaluate(() => true).catch(() => true), sources.pause(ANSWER_TIMEOUT_MS).then(() => false)])))
    const silent = answers.filter(answered => !answered).length
    if (silent === 0)
      return
    const table = sources.processes()
    const root = launchRootIn(table, process.pid, profileDir)
    if (root.kind !== 'found') {
      note(`${silent} 个页面 ${ANSWER_TIMEOUT_MS} 毫秒里没有回应；没有认出这次启动的浏览器`)
      return
    }
    const tree = descendantsOf(table, root.pid)
    const spec = { platform: 'linux', family: 'webkit', workerPid: process.pid, rootPid: root.pid, profileDir, launchedAt: 0, webkitInstallDir: undefined } as const
    const webs = table.filter(row => tree.has(row.pid) && roleOf(row, spec) === 'web-content')
    const before = new Map(webs.map(row => [row.pid, sources.threads(row.pid)]))
    await sources.pause(SAMPLE_MS)
    const lines = webs.map(row => describeProcess(row.pid, before.get(row.pid) ?? [], sources.threads(row.pid), SAMPLE_MS))
    note(`${silent} 个页面 ${ANSWER_TIMEOUT_MS} 毫秒里没有回应。${lines.length === 0 ? '没有网页进程' : lines.join('；')}`)
  }
  catch (error) {
    note(`看进程时出错：${error instanceof Error ? error.message : String(error)}`)
  }
}
