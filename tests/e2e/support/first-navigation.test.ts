// WebKit 新页面的第一次打开卡住时，测试夹具怎么处理（DEF-073；需求方 2026-12-28 决定）：只在 Linux 的 WebKit 上，每个新页面先打开同源的小页面；卡住时在
// 同一页再打开一次，逐次记下；再不成就判失败；浏览器明确报出的失败留给用例自己的那次打开。浏览器边界用假的页面；真实浏览器里的对照在
// specs/foundation/first-navigation.spec.ts
import type { BrowserContext, Page, TestInfo } from '@playwright/test'
import type { NavigablePage, ServerProbe } from './navigation-diagnostics.ts'
import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FIRST_PAGE_ANNOTATION, FIRST_PAGE_PATH, FIRST_PAGE_TIMEOUT_MS, firstPageReport, openFirstPage, openFirstPages, openOwnPage, prepareFirstPages } from './first-navigation.ts'

const ORIGIN = 'http://127.0.0.1:49297'
const FIRST_URL = `${ORIGIN}${FIRST_PAGE_PATH}`

/** 一次打开的结果：成功；卡住（请求报出了、没有回应也没有失败，到时限）；浏览器报出明确的失败 */
type Outcome = 'opened' | 'stuck' | 'refused'

/** 假的页面：按先后给出每一次打开的结果；address 是它现在的地址 */
function fakePage(outcomes: readonly Outcome[], address = 'about:blank') {
  const events = new EventEmitter()
  const request = { isNavigationRequest: () => true, frame: () => ({ parentFrame: () => null }), url: () => FIRST_URL, failure: () => null }
  let index = 0
  const page = {
    goto: vi.fn<(url: string, options: { timeout: number }) => Promise<unknown>>(async (_url, { timeout }) => {
      const outcome = outcomes[index]
      index += 1
      if (outcome === 'opened')
        return null
      if (outcome === 'refused')
        throw new Error('page.goto: Could not connect to server')
      events.emit('request', request)
      throw Object.assign(new Error(`page.goto: Timeout ${timeout}ms exceeded.`), { name: 'TimeoutError' })
    }),
    on: (event: string, listener: (value: unknown) => void) => events.on(event, listener),
    off: (event: string, listener: (value: unknown) => void) => events.off(event, listener),
    mainFrame: () => ({ url: () => address }),
    url: () => address,
    context: () => ({ pages: () => [{}] }),
  }
  return { goto: page.goto, page: page as unknown as NavigablePage & Page }
}

/** 假的上下文：newPage 依次交出这些页面 */
function fakeContext(pages: readonly ReturnType<typeof fakePage>[]): BrowserContext {
  let index = 0
  return {
    newPage: async () => {
      const opened = pages[index]
      index += 1
      return opened?.page
    },
  } as unknown as BrowserContext
}

const answers = (status: number): ServerProbe => async () => status

describe('openFirstPage：新页面先打开同源的小页面', () => {
  it('打开了：只打开一次，时限 10 秒，什么也不报', async () => {
    const { goto, page } = fakePage(['opened'])
    const report = vi.fn<(text: string) => void>()
    await openFirstPage(page, { origin: ORIGIN, report, probe: answers(200) })
    expect(goto).toHaveBeenCalledExactlyOnceWith(FIRST_URL, { timeout: FIRST_PAGE_TIMEOUT_MS })
    expect(FIRST_PAGE_TIMEOUT_MS).toBe(10_000)
    expect(report).not.toHaveBeenCalled()
  })

  it('卡住一次（服务端已回 200，浏览器没有回应也没有失败，停在 about:blank）：报一次经过，在同一页再打开一次', async () => {
    const { goto, page } = fakePage(['stuck', 'opened'])
    const report = vi.fn<(text: string) => void>()
    await openFirstPage(page, { origin: ORIGIN, report, probe: answers(200) })
    expect(goto).toHaveBeenCalledTimes(2)
    expect(report).toHaveBeenCalledTimes(1)
    expect(report.mock.calls[0]?.[0]).toContain('没有回应，也没有失败；主框架在 about:blank')
  })

  it('再打开一次还是卡住：判失败，只报一次，不再打开第三次', async () => {
    const { goto, page } = fakePage(['stuck', 'stuck', 'opened'])
    const report = vi.fn<(text: string) => void>()
    await expect(openFirstPage(page, { origin: ORIGIN, report, probe: answers(200) })).rejects.toThrow('再打开一次小页面')
    expect(goto).toHaveBeenCalledTimes(2)
    expect(report).toHaveBeenCalledTimes(1)
  })

  it('浏览器明确报出失败（断着网、被用例拦下）：不管，留给用例自己的那次打开', async () => {
    const { goto, page } = fakePage(['refused', 'opened'])
    const report = vi.fn<(text: string) => void>()
    await openFirstPage(page, { origin: ORIGIN, report, probe: answers(200) })
    expect(goto).toHaveBeenCalledTimes(1)
    expect(report).not.toHaveBeenCalled()
  })

  it('服务端也没有回 200：不是这个缺陷，照样判失败，不再打开', async () => {
    const { goto, page } = fakePage(['stuck', 'opened'])
    const report = vi.fn<(text: string) => void>()
    await expect(openFirstPage(page, { origin: ORIGIN, report, probe: answers(503) })).rejects.toThrow('得到 503')
    expect(goto).toHaveBeenCalledTimes(1)
    expect(report).not.toHaveBeenCalled()
  })
})

describe('openFirstPages、openOwnPage：上下文里的页面都先打开小页面', () => {
  it('之后新开的：交回的还是原来那一页，每一页各打开一次', async () => {
    const pages = [fakePage(['opened']), fakePage(['stuck', 'opened'])]
    const context = fakeContext(pages)
    const report = vi.fn<(text: string) => void>()
    openFirstPages(context, { origin: ORIGIN, report, probe: answers(200) })
    expect(await context.newPage()).toBe(pages[0]?.page)
    expect(await context.newPage()).toBe(pages[1]?.page)
    expect(pages.map(({ goto }) => goto.mock.calls.length)).toEqual([1, 2])
    expect(report).toHaveBeenCalledTimes(1)
  })

  it('持久上下文自带的那一页：取用时打开；已经打开过别的地址的不动', async () => {
    const context = fakeContext([])
    openFirstPages(context, { origin: ORIGIN, report: () => {}, probe: answers(200) })
    const blank = fakePage(['opened'])
    await openOwnPage(context, blank.page)
    expect(blank.goto).toHaveBeenCalledTimes(1)
    const opened = fakePage(['opened'], `${ORIGIN}/login`)
    await openOwnPage(context, opened.page)
    expect(opened.goto).not.toHaveBeenCalled()
  })

  it('没有准备过的上下文：什么也不做', async () => {
    const own = fakePage(['opened'])
    await openOwnPage(fakeContext([]), own.page)
    expect(own.goto).not.toHaveBeenCalled()
  })
})

describe('prepareFirstPages：只在 Linux 的 WebKit 上起作用', () => {
  const testInfo = (use: object) => ({ annotations: [], title: '某条用例', project: { use } }) as unknown as TestInfo

  it.each<[NodeJS.Platform, string, number]>([
    ['linux', 'webkit', 1],
    ['darwin', 'webkit', 0],
    ['linux', 'chromium', 0],
  ])('%s 上的 %s：新页面交回之前打开 %i 次', async (platform, browserName, times) => {
    const opened = fakePage(['opened'])
    const context = fakeContext([opened])
    prepareFirstPages(context, testInfo({ browserName, baseURL: `${ORIGIN}/` }), platform)
    expect(await context.newPage()).toBe(opened.page)
    expect(opened.goto).toHaveBeenCalledTimes(times)
  })

  it('没有测试来源：直接报错，不悄悄跳过', () => {
    expect(() => prepareFirstPages(fakeContext([]), testInfo({ browserName: 'webkit' }), 'linux')).toThrow('需要明确的测试来源')
  })
})

describe('firstPageReport：卡住的经过记进用例的注解与日志', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it.each([
    ['本机', undefined, 'WebKit 新页面的第一次打开卡住（DEF-073）：'],
    ['GitHub 上写成 notice', 'true', '::notice title=WebKit 新页面的第一次打开卡住（DEF-073）::'],
  ] as const)('%s', (_name, actions, prefix) => {
    vi.stubEnv('GITHUB_ACTIONS', actions)
    const testInfo = { annotations: [] as { type: string, description?: string }[], title: '某条用例' }
    const lines: string[] = []
    firstPageReport(testInfo, line => lines.push(line))('经过')
    expect(testInfo.annotations).toEqual([{ type: FIRST_PAGE_ANNOTATION, description: '经过' }])
    expect(lines).toEqual([`${prefix}某条用例：经过\n`])
  })
})
