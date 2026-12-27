// 读不到了：本机没同步的那一份什么时候交给恢复流程检查（M6-P5 S9，DEF-108）。核实与删除由恢复流程做
// （shared/local-drafts/document-recovery.test.ts）；哪些时候得知在 edit-mode.test.ts
import type { RecoveryView } from '../../shared/local-drafts/document-recovery.ts'
import { describe, expect, it, vi } from 'vitest'
import { fakeLeaseClock, settle } from '../../shared/outbox/fake-lease-clock.test-support.ts'
import { createLocalCheck } from './local-check.ts'
import { READING_CHECK_INTERVAL_MS } from './reading-checks.ts'

const CLEARED = { stage: 'finished', decision: { kind: 'remove', reason: 'unreadable' }, cleanup: { kind: 'absent' } } satisfies Partial<RecoveryView>
const OFFLINE = { stage: 'ready', decision: { kind: 'preserve', reason: 'offline' } } satisfies Partial<RecoveryView>
const MINUTE = 60_000

function listenable() {
  const listeners = new Set<() => void>()
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    notify: () => {
      for (const listener of [...listeners])
        listener()
    },
    count: () => listeners.size,
  }
}

/**
 * results：每一次检查依次得到的，用完之后都是已经清掉。检查做的时候 operation 是 discover，同真的一样；during 在做的途中调用（核实自己引出的信号）
 */
function setup({ results = [], during }: { readonly results?: Partial<RecoveryView>[], readonly during?: (signal: (patch?: Partial<PageState>) => void) => void | Promise<void> } = {}) {
  const time = fakeLeaseClock()
  const signals = listenable()
  const recovery = listenable()
  const page: PageState = { reachable: true, writable: true, active: true }
  let view: RecoveryView = { stage: 'unchecked', decision: undefined, updatedAt: undefined, operation: undefined, cleanup: undefined, copy: { kind: 'idle' }, notice: undefined, problem: undefined }
  const setView = (patch: Partial<RecoveryView>): void => {
    view = { ...view, ...patch }
    recovery.notify()
  }
  /** 页面信号：换掉几项并通知 */
  const signal = (patch: Partial<PageState> = {}): void => {
    Object.assign(page, patch)
    signals.notify()
  }
  const discover = vi.fn(async () => {
    setView({ operation: 'discover', problem: undefined })
    await during?.(signal)
    setView(results.shift() ?? CLEARED)
    setView({ operation: undefined })
  })
  const check = createLocalCheck({
    recovery: { view: () => view, subscribe: recovery.subscribe, discover },
    clock: time.clock,
    page: { reachable: () => page.reachable, sessionWritable: () => page.writable, onChange: signals.subscribe },
    active: () => page.active,
  })
  return { check, time, discover, setView, signal, listening: () => signals.count() + recovery.count() }
}

interface PageState {
  reachable: boolean
  writable: boolean
  active: boolean
}

/** 一直没有结论 */
function endless(result: Partial<RecoveryView>): Partial<RecoveryView>[] {
  return Array.from<Partial<RecoveryView>>({ length: 500 }).fill(result)
}

describe('本机没同步的那一份什么时候交给恢复流程检查（M6-P5 S9）', () => {
  it('交一次；得出结论之后，页面信号来了、过了多久都不再交', async () => {
    const h = setup()
    h.check.start()
    await settle()
    expect(h.discover).toHaveBeenCalledOnce()
    h.signal()
    await h.time.advance(10 * MINUTE)
    expect(h.discover).toHaveBeenCalledOnce()
    expect(h.time.pending()).toBe(0)
  })

  it.each([
    ['核实的请求断了网', OFFLINE],
    ['本机存储读不出', { stage: 'ready', decision: { kind: 'preserve', reason: 'storage' } }],
    ['途中确认会话，作废了', { problem: 'invalidated' }],
    ['没删成', { stage: 'ready', decision: { kind: 'remove', reason: 'unreadable' }, cleanup: { kind: 'quota' } }],
  ] satisfies [string, Partial<RecoveryView>][])('%s，没有得出结论：当即再交一次', async (_case, inconclusive) => {
    const h = setup({ results: [inconclusive] })
    h.check.start()
    await settle()
    expect(h.discover).toHaveBeenCalledTimes(2)
    expect(h.time.pending()).toBe(0)
  })

  it('连着没有结论：第二次起隔 30 秒再交，间隔逐次加倍，至多 8 分钟；歇着的时候不理会页面信号；得出结论就停', async () => {
    const h = setup({ results: endless(OFFLINE).slice(0, 8) })
    h.check.start()
    await settle()
    expect(h.discover).toHaveBeenCalledTimes(2)
    let asked = 2
    for (const wait of [0.5, 1, 2, 4, 8, 8, 8].map(minutes => minutes * MINUTE)) {
      h.signal()
      await h.time.advance(wait - 1)
      expect(h.discover).toHaveBeenCalledTimes(asked)
      await h.time.advance(1)
      asked += 1
      expect(h.discover).toHaveBeenCalledTimes(asked)
    }
    await h.time.advance(30 * MINUTE)
    expect(h.discover).toHaveBeenCalledTimes(asked)
    expect(h.time.pending()).toBe(0)
  })

  // 复验里推演出来的：核实自己引出页面信号，服务端又一直拒绝时，信号来了就交会按网络往返的速度连着发
  it.each([
    ['会话类失败：页面确认会话，确认照常是本人', async (signal: (patch?: Partial<PageState>) => void) => {
      signal({ writable: false })
      setTimeout(signal, 0, { writable: true })
    }],
    ['只有核实的请求断网：随后探测成功', async (signal: (patch?: Partial<PageState>) => void) => {
      signal({ reachable: false })
      setTimeout(signal, 0, { reachable: true })
    }],
  ])('核实自己引出的信号不让它一直转（%s）：30 秒之内只交两次', async (_case, during) => {
    const h = setup({ results: endless(OFFLINE), during })
    h.check.start()
    for (let round = 0; round < 20; round += 1)
      await h.time.advance(1_000)
    expect(h.discover).toHaveBeenCalledTimes(2)
    await h.time.advance(10 * MINUTE)
    expect(h.discover.mock.calls.length).toBeLessThanOrEqual(7)
  })

  it.each([
    ['连不上服务端', { reachable: false }, { reachable: true }],
    ['会话还没有确认', { writable: false }, { writable: true }],
    ['不是本人', { active: false }, { active: true }],
  ])('得知时%s：先等着，好了之后当即交；核实之后才这样的同样', async (_case, before, after) => {
    const h = setup()
    h.signal(before)
    h.check.start()
    h.signal()
    await h.time.advance(MINUTE)
    expect(h.discover).not.toHaveBeenCalled()
    h.signal(after)
    await settle()
    expect(h.discover).toHaveBeenCalledOnce()

    const later = setup({ results: [OFFLINE], during: signal => signal(before) })
    later.check.start()
    await later.time.advance(MINUTE)
    expect(later.discover).toHaveBeenCalledOnce()
    later.signal(after)
    await settle()
    expect(later.discover).toHaveBeenCalledTimes(2)
  })

  it('得知时恢复流程正忙（正在另存副本，不接新的）：它忙完了当即交', async () => {
    const h = setup()
    h.setView({ operation: 'copy' })
    h.check.start()
    h.signal()
    expect(h.discover).not.toHaveBeenCalled()
    h.setView({ operation: undefined })
    await settle()
    expect(h.discover).toHaveBeenCalledOnce()
  })

  it('到了再交的时候连不上服务端：连上了当即交', async () => {
    const h = setup({ results: [OFFLINE, OFFLINE] })
    h.check.start()
    await settle()
    h.signal({ reachable: false })
    await h.time.advance(READING_CHECK_INTERVAL_MS)
    expect(h.discover).toHaveBeenCalledTimes(2)
    h.signal({ reachable: true })
    await settle()
    expect(h.discover).toHaveBeenCalledTimes(3)
  })

  it('歇着的时候使用者自己重新检查过、有了结论：到时间不再交', async () => {
    const h = setup({ results: [OFFLINE, OFFLINE] })
    h.check.start()
    await settle()
    h.setView(CLEARED)
    await h.time.advance(MINUTE)
    expect(h.discover).toHaveBeenCalledTimes(2)
    expect(h.time.pending()).toBe(0)
  })

  it('到时间的那一刻使用者自己点的检查正在做：等它做完；它也没有结论，照样再交', async () => {
    const h = setup({ results: [OFFLINE, OFFLINE] })
    h.setView({ stage: 'ready', decision: { kind: 'none' } })
    h.check.start()
    await settle()
    // 自己点的：判定还是上一次的（恢复流程开始查时只换 stage 与 operation）
    h.setView({ stage: 'checking', decision: { kind: 'none' }, problem: undefined, operation: 'discover' })
    await h.time.advance(READING_CHECK_INTERVAL_MS)
    expect(h.discover).toHaveBeenCalledTimes(2)
    h.setView({ problem: 'invalidated', operation: undefined })
    await settle()
    expect(h.discover).toHaveBeenCalledTimes(3)
  })

  it('作废之后不再交：还等着的、歇着的、正在做的都一样；之后重新开始，从头算', async () => {
    const waiting = setup()
    waiting.signal({ reachable: false })
    waiting.check.start()
    waiting.check.cancel()
    waiting.signal({ reachable: true })
    expect(waiting.discover).not.toHaveBeenCalled()

    const h = setup({ results: endless(OFFLINE) })
    h.check.start()
    await settle()
    h.check.cancel()
    await h.time.advance(MINUTE)
    expect(h.discover, '歇着的').toHaveBeenCalledTimes(2)
    h.check.start()
    expect(h.discover).toHaveBeenCalledTimes(3)
    h.check.cancel()
    await h.time.advance(MINUTE)
    expect(h.discover, '正在做的，做完之后不再交').toHaveBeenCalledTimes(3)
    h.check.start()
    await settle()
    expect(h.discover, '从头算：第一次没有结论当即再交').toHaveBeenCalledTimes(5)
  })

  it('页面关掉了：不再听信号，到了时间也不交；之后才得知的不交', async () => {
    const h = setup({ results: endless(OFFLINE) })
    h.check.start()
    await settle()
    expect(h.listening()).toBe(2)
    h.check.dispose()
    expect(h.listening()).toBe(0)
    h.check.start()
    await h.time.advance(MINUTE)
    expect(h.discover).toHaveBeenCalledTimes(2)
  })
})
