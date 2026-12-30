// 失败时页面不回应的诊断（frozen-page.ts，DEF-166）：什么时候看、怎么写，不碰真实的进程
import type { ProcessRow } from './browser-processes.ts'
import type { FrozenPageSources, ThreadUse } from './frozen-page.ts'
import process from 'node:process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { describeProcess, FROZEN_PAGE_ANNOTATION, noteFrozenPages, parseThread } from './frozen-page.ts'

const PROFILE = '/runs/persistent-profiles/abc-0-0-standard-webkit'
const row = (pid: number, ppid: number, command: string): ProcessRow => ({ pid, ppid, pgid: 100, state: 'S', startedAt: 0, command })
const TABLE: readonly ProcessRow[] = [
  row(100, process.pid, `/bin/bash /ms-playwright/webkit/pw_run.sh --user-data-dir=${PROFILE}`),
  row(101, 100, '/ms-playwright/webkit/MiniBrowser --headless'),
  row(102, 101, '/ms-playwright/webkit/WPENetworkProcess 7 12'),
  row(103, 101, '/ms-playwright/webkit/WPEWebProcess 8 20'),
  row(900, 1, '/ms-playwright/webkit/WPEWebProcess 8 20'),
]
const thread = (tid: number, name: string, cpuTicks: number, state = 'S', waitingIn = 'futex_wait_queue'): ThreadUse => ({ tid, name, state, waitingIn, cpuTicks })

beforeEach(() => {
  vi.stubEnv('GITHUB_ACTIONS', '')
})
afterEach(() => {
  vi.unstubAllEnvs()
})

describe('读一个线程', () => {
  it('线程名里有空格与括号时，用掉的 CPU 照样取第 14、15 项', () => {
    const stat = `103 (Web Process (1)) R ${'0 '.repeat(10).trim()} 40 2 0 0 20 0 30 0 5000`
    expect(parseThread(103, stat, '0')).toEqual({ tid: 103, name: 'Web Process (1)', state: 'R', waitingIn: '', cpuTicks: 42 })
  })

  it('读不完整的不算', () => {
    expect(parseThread(103, '', '')).toBeUndefined()
    expect(parseThread(103, '103 (Web', '')).toBeUndefined()
    expect(parseThread(103, '103 (Web) S 1', '')).toBeUndefined()
  })
})

describe('主线程在忙、在等还是闲着', () => {
  it('两秒里几乎都在用 CPU：在忙', () => {
    const text = describeProcess(103, [thread(103, 'WPEWebProcess', 100, 'R', '')], [thread(103, 'WPEWebProcess', 298, 'R', '')], 2000)
    expect(text).toBe('网页进程 103：主线程在忙，2000 毫秒里 WPEWebProcess（R）用了 1980 毫秒；别的线程 都没有用 CPU（共 1 个线程）')
  })

  it('没有用 CPU：在等，写出停在哪里；别的线程按用得多少列，新出现的线程不算进来', () => {
    const before = [thread(103, 'WPEWebProcess', 100), thread(104, 'Compositor', 10), thread(105, 'SkiaWorker', 10)]
    const after = [thread(103, 'WPEWebProcess', 100), thread(104, 'Compositor', 12), thread(105, 'SkiaWorker', 60, 'R', ''), thread(106, 'New', 500)]
    expect(describeProcess(103, before, after, 2000)).toBe('网页进程 103：主线程在等，2000 毫秒里 WPEWebProcess（S，停在 futex_wait_queue）用了 0 毫秒；别的线程 SkiaWorker（R）用了 500 毫秒、Compositor（S，停在 futex_wait_queue）用了 20 毫秒（共 4 个线程）')
  })

  it.each(['poll_schedule_timeout.constprop.0', 'ep_poll', 'do_epoll_wait'])('停在等事件的地方（%s）：闲着，正常的页面没事干时就是这样', (waitingIn) => {
    const idle = [thread(103, 'WPEWebProcess', 100, 'S', waitingIn)]
    expect(describeProcess(103, idle, idle, 2000)).toBe(`网页进程 103：主线程闲着，2000 毫秒里 WPEWebProcess（S，停在 ${waitingIn}）用了 0 毫秒；别的线程 都没有用 CPU（共 1 个线程）`)
  })

  it('停在等事件的地方、这两秒里却几乎都在用 CPU：仍算在忙', () => {
    expect(describeProcess(103, [thread(103, 'WPEWebProcess', 100, 'S', 'ep_poll')], [thread(103, 'WPEWebProcess', 280, 'S', 'ep_poll')], 2000)).toContain('主线程在忙')
  })

  it('在跑、只是没分到多少 CPU（机器忙）：不说成在等', () => {
    expect(describeProcess(103, [thread(103, 'WPEWebProcess', 100, 'R', '')], [thread(103, 'WPEWebProcess', 190, 'R', '')], 2000)).toBe('网页进程 103：主线程在跑，没分到多少 CPU，2000 毫秒里 WPEWebProcess（R）用了 900 毫秒；别的线程 都没有用 CPU（共 1 个线程）')
  })

  it('没有用 CPU、又读不到停在哪里：照实写，不断定是在等锁', () => {
    const unknown = [thread(103, 'WPEWebProcess', 100, 'S', '')]
    expect(describeProcess(103, unknown, unknown, 2000)).toBe('网页进程 103：主线程没有在跑，读不到停在哪里，2000 毫秒里 WPEWebProcess（S）用了 0 毫秒；别的线程 都没有用 CPU（共 1 个线程）')
  })

  it('主线程已经不在时照实写', () => {
    expect(describeProcess(103, [], [], 2000)).toBe('网页进程 103 的主线程已经不在')
  })
})

describe('什么时候看', () => {
  type Status = 'passed' | 'failed' | 'timedOut'
  const answering = { evaluate: async () => true }
  const closed = { evaluate: async () => Promise.reject(new Error('Target page, context or browser has been closed')) }
  const frozen = { evaluate: async () => new Promise<boolean>(() => {}) }

  async function run(pages: readonly object[], status: Status, sources: Partial<FrozenPageSources> = {}) {
    const annotations: { type: string, description?: string }[] = []
    const lines: string[] = []
    const looked: number[] = []
    await noteFrozenPages(
      { pages: () => [...pages] } as never,
      PROFILE,
      { annotations, title: '打开表格', status, expectedStatus: 'passed' } as never,
      line => void lines.push(line),
      { platform: 'linux', processes: () => TABLE, threads: (pid) => {
        looked.push(pid)
        return [thread(pid, 'WPEWebProcess', 100)]
      }, pause: async () => new Promise(resolve => setTimeout(resolve, 5)), ...sources },
    )
    return { annotations, lines, looked }
  }

  it('失败、有页面不回应：只看这次启动的网页进程，记进注解与日志', async () => {
    const { annotations, lines, looked } = await run([answering, frozen], 'failed')
    expect(new Set(looked)).toEqual(new Set([103]))
    expect(annotations).toEqual([{ type: FROZEN_PAGE_ANNOTATION, description: '1 个页面 3000 毫秒里没有回应。网页进程 103：主线程在等，2000 毫秒里 WPEWebProcess（S，停在 futex_wait_queue）用了 0 毫秒；别的线程 都没有用 CPU（共 1 个线程）' }])
    expect(lines).toEqual([`失败时页面不回应（DEF-166）：打开表格：${annotations[0]?.description}\n`])
  })

  it('GitHub 上写成 notice', async () => {
    vi.stubEnv('GITHUB_ACTIONS', 'true')
    expect((await run([frozen], 'timedOut')).lines[0]).toMatch(/^::notice title=失败时页面不回应（DEF-166）::打开表格：1 个页面/)
  })

  it.each([
    ['用例通过', [frozen], 'passed', {}],
    ['页面都回应', [answering], 'failed', {}],
    ['页面已经关掉', [closed], 'failed', {}],
    ['别的平台', [frozen], 'failed', { platform: 'darwin' }],
  ] as const)('%s：什么也不记，不读进程', async (_name, pages, status, sources) => {
    expect(await run(pages, status, sources)).toEqual({ annotations: [], lines: [], looked: [] })
  })

  it('认不出这次启动的浏览器、读进程出错：照实记一笔，不抛出', async () => {
    expect((await run([frozen], 'failed', { processes: () => [] })).annotations[0]?.description).toBe('1 个页面 3000 毫秒里没有回应；没有认出这次启动的浏览器')
    expect((await run([frozen], 'failed', { processes: () => {
      throw new Error('读不到进程表')
    } })).annotations[0]?.description).toBe('看进程时出错：读不到进程表')
  })
})
