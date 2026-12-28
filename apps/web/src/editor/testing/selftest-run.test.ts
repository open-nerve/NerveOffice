// 一次页面自检的开始与交回里与文档类型无关的部分（selftest-run.ts，M6-P2 S10 spec §3）：表格与文字文档的自检共用。
// 地址里的场景与 next（next 不是本机的地址时不跑，原因写在页面上）、页面被隐藏的时刻、整页停住的总数、编辑器页没有就绪的说明、结果的拼装。
// 表格经它的整体行为另由 selftest.test.ts 核对（开始时已经隐藏、next 不是本机），断言不变
import type { SelftestPageHost, SelftestRun } from './selftest-session.ts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SELFTEST_REPORT_FORMAT } from './selftest-report.ts'
import { hiddenFailure, notReadyProblem, selftestReportOf, selftestRunOf, selftestTarget, watchHidden, watchStalls } from './selftest-run.ts'
import { stallPage } from './stall.test-support.ts'

function host(overrides: Partial<SelftestPageHost> = {}): SelftestPageHost {
  return {
    documentId: '01a0fb60-a504-7c95-8bdf-8aeaec893aaf',
    surface: document.createElement('div'),
    chrome: document.createElement('div'),
    startedAt: '2026-12-04T06:13:41.000Z',
    page: { state: 'ready', readOnly: false },
    view: () => ({ mode: 'editing', surface: 'steady' }),
    subscribe: () => () => {},
    visibility: () => ['2026-12-04T06:13:41.488Z visible'],
    allowLeave: () => {},
    pageErrors: () => [],
    consoleErrors: () => [],
    ignoredNotices: () => [],
    firstLoad: () => ({ ready: 1200, steady: 4300 }),
    ...overrides,
  }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  document.body.replaceChildren()
  history.replaceState(null, '', '/')
})

describe('地址里要求的场景与 next', () => {
  it('没有 next：只跑、不跳转；场景照地址取，没有时是空串', () => {
    history.replaceState(null, '', '/documents/d?selftest=doc-format&runs=3')
    const target = selftestTarget()
    expect(target?.scenario).toBe('doc-format')
    expect(target?.next).toBeNull()
    expect(target?.params.get('runs')).toBe('3')
    history.replaceState(null, '', '/documents/d')
    expect(selftestTarget()?.scenario).toBe('')
  })

  it('next 是本机的地址：交回它', () => {
    history.replaceState(null, '', `/documents/d?selftest=doc-read-only&next=${encodeURIComponent('http://127.0.0.1:4173/report?step=1')}`)
    expect(selftestTarget()?.next).toBe('http://127.0.0.1:4173/report?step=1')
    expect(document.body.querySelector('[role="alert"]')).toBeNull()
  })

  it('next 不是本机的地址：不跑，原因写在页面的最上面，交回 undefined', () => {
    history.replaceState(null, '', `/documents/d?selftest=doc-read-only&next=${encodeURIComponent('https://collector.example/report')}`)
    document.body.append(document.createElement('main'))
    expect(selftestTarget()).toBeUndefined()
    const alert = document.body.firstElementChild
    expect(alert?.getAttribute('role')).toBe('alert')
    expect(alert?.textContent).toBe('页面自检没有运行：next 只能是本机的地址（http://127.0.0.1:<端口> 或 http://localhost:<端口>），这里是 https://collector.example')
  })
})

describe('一次运行与页面被隐藏的时刻', () => {
  it('一次运行：检查与计时从空开始，最晚做到开始的时刻加上总时限', () => {
    vi.spyOn(performance, 'now').mockReturnValue(1000)
    const page = host()
    const run = selftestRunOf(page, 180_000)
    expect(run).toEqual({ host: page, checks: [], timings: [], deadline: 181_000, budgetMs: 180_000 })
  })

  it('开始时已经隐藏：立即记下；之后再隐藏不改第一次的时刻，停止之后不再记', () => {
    const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    const run: SelftestRun = selftestRunOf(host(), 1000)
    const stop = watchHidden(run, false)
    const first = run.hiddenAt
    expect(first).toMatch(/^\d{4}-\d\d-\d\dT/)
    state.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    state.mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    expect(run.hiddenAt).toBe(first)
    stop()
    expect(hiddenFailure(run)).toBe(`页面在 ${first} 被隐藏，余下的检查没有做`)
  })

  it('开始时看得见、中途被隐藏：那一刻记下；停止之后的隐藏不记', () => {
    const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    const run = selftestRunOf(host(), 1000)
    const stop = watchHidden(run, false)
    expect(run.hiddenAt).toBeUndefined()
    expect(hiddenFailure(run)).toBeUndefined()
    state.mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    expect(run.hiddenAt).toBeDefined()
    stop()

    state.mockReturnValue('visible')
    const stopped = selftestRunOf(host(), 1000)
    watchHidden(stopped, false)()
    state.mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    expect(stopped.hiddenAt).toBeUndefined()
  })

  it('场景本来就要页面在中途隐藏（expected）：不记', () => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    const run = selftestRunOf(host(), 1000)
    const stop = watchHidden(run, true)
    document.dispatchEvent(new Event('visibilitychange'))
    stop()
    expect(run.hiddenAt).toBeUndefined()
  })
})

describe('整页停住的总数', () => {
  it('一次没停、也没有再点过：没有总数，结果里不带', () => {
    vi.useFakeTimers()
    const stop = watchStalls(selftestRunOf(host(), 180_000))
    vi.advanceTimersByTime(30_000)
    expect(stop()).toBeUndefined()
  })

  it('停了几次、一共多久，检查里外都算；停住之后又点了几次取自这一次运行；停止之后不再数', () => {
    vi.useFakeTimers()
    const run = selftestRunOf(host(), 180_000)
    const stop = watchStalls(run)
    vi.advanceTimersByTime(1_000)
    stallPage(15_600)
    vi.advanceTimersByTime(500)
    stallPage(15_700)
    run.clickedAgain = 1
    const stalls = stop()
    expect(stalls).toEqual({ count: 2, ms: 31_300, clickedAgain: 1 })
    expect(vi.getTimerCount()).toBe(0)
    expect(selftestReportOf(host(), 'doc-format', { checks: [], timings: [], failure: undefined, stalls }).stalls).toEqual(stalls)
  })
})

describe('编辑器页没有就绪的说明', () => {
  it('就绪时没有；没有就绪时写明状态与说明', () => {
    expect(notReadyProblem({ state: 'ready', readOnly: true })).toBeUndefined()
    expect(notReadyProblem({ state: 'timeout', detail: '90 秒内没有到 steady（loading）' })).toBe('编辑器页没有就绪（timeout：90 秒内没有到 steady（loading））')
    expect(notReadyProblem({ state: 'hidden' })).toBe('编辑器页没有就绪（hidden）')
  })
})

describe('结果的拼装', () => {
  it('页面的状态、可见性、检查与错误照 host 取；错误截短；没有计时时不带 timings', () => {
    const long = '错'.repeat(700)
    const page = host({ pageErrors: () => [long], consoleErrors: () => ['console 里的'], ignoredNotices: () => ['ResizeObserver loop completed with undelivered notifications.'] })
    const checks = [{ id: 'doc.bold', pass: true, detail: '加粗了', ms: 12 }]
    const report = selftestReportOf(page, 'doc-format', { checks, timings: [], failure: undefined })
    expect(report).toMatchObject({
      format: SELFTEST_REPORT_FORMAT,
      scenario: 'doc-format',
      documentId: page.documentId,
      userAgent: navigator.userAgent,
      startedAt: page.startedAt,
      page: page.page,
      visibility: ['2026-12-04T06:13:41.488Z visible'],
      checks,
      consoleErrors: ['console 里的'],
      ignoredNotices: ['ResizeObserver loop completed with undelivered notifications.'],
    })
    expect(report.pageErrors).toEqual([`${'错'.repeat(600)}…`])
    expect(report.timings).toBeUndefined()
    expect(report.failure).toBeUndefined()
    expect(Date.parse(report.finishedAt)).not.toBeNaN()
  })

  it('有计时、没跑完的原因与表格另带的几项时原样带上', () => {
    const timings = [{ id: 'switch.enter', ms: { total: 4000 } }]
    const report = selftestReportOf(host(), 'enter-exit', { checks: [], timings, failure: '自检中途出错：x', formulaValues: { 'sheet-1!A1': 2 }, path: 'answered', timeline: [{ kind: 'k', wall: 1 }], facts: { 'persist.after': true } })
    expect(report).toMatchObject({ timings, failure: '自检中途出错：x', formulaValues: { 'sheet-1!A1': 2 }, path: 'answered', timeline: [{ kind: 'k', wall: 1 }], facts: { 'persist.after': true } })
  })
})
