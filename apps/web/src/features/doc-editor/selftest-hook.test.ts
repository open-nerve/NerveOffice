// 文字文档页面自检的挂接（selftest-hook.ts，M6-P2 S10 spec §2）：认领文字文档的场景（M6-P4 S8 起六个）、不认表格的；页面到 steady 才引入文字文档的自检、
// 只跑一次；doc-format、doc-composition、doc-slash 与 doc-paste 先进入编辑、到编辑的 steady 再跑，doc-read-only 与 doc-enter-exit 在阅读时开始；交给自检的 host
// 带上文档 id、两个挂载点、随页面变化的 view 与从挂上起收集的页面日志；挂载已经取消时什么也不装、不跑。
// 与类型无关的等待与页面日志在会话层（document-editor/testing/selftest-page.ts），由表格的挂接的用例逐项核对，这里核对文字文档的接线
import type { SelftestPageHost } from '../../editor/testing/doc-selftest.ts'
import type { EditorPageLoad } from '../document-editor/index.test-support.ts'
import type { EditorPage } from '../document-editor/index.ts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DOC_SELFTEST_SCENARIOS, SELFTEST_SCENARIOS } from '../../editor/testing/selftest-report.ts'
import { DOC_EDITING_SCENARIOS, docSelftestWatchOf, watchForDocSelftest } from './selftest-hook.ts'

const run = vi.hoisted(() => vi.fn(async (_host: SelftestPageHost) => undefined))
vi.mock('../../editor/testing/doc-selftest.ts', () => ({ runDocSelftestAndReport: run }))

const DOCUMENT_ID = '01a0fb60-a504-7c95-8bdf-8aeaec893aaf'

/** 假的编辑器页：只有挂接用到的 view、subscribe 与 enterEditing，视图由测试改 */
function fakePage() {
  const listeners = new Set<() => void>()
  let view: Readonly<Record<string, unknown>> = { load: { kind: 'loading' }, mode: undefined, surface: 'loading' }
  const enterEditing = vi.fn(async () => {})
  const page = {
    view: () => view,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    enterEditing,
  } as unknown as EditorPage
  return {
    page,
    enterEditing,
    listenerCount: () => listeners.size,
    set: (next: Readonly<Record<string, unknown>>): void => {
      view = { ...view, ...next }
      for (const listener of [...listeners])
        listener()
    },
  }
}

const READY = { kind: 'ready', documentId: DOCUMENT_ID, title: '文字文档样本', space: { id: 's', type: 'team', name: '空间' }, accessVia: 'space', canShare: false, canViewHistory: true, userId: 'u' } as unknown as EditorPageLoad

/** 就绪的页面：阅读（readOnly）或编辑，编辑器的容器到了 surface 这一步 */
function ready(surface: 'ready' | 'steady', readOnly = true): Readonly<Record<string, unknown>> {
  return { load: READY, mode: { kind: readOnly ? 'reading' : 'editing' }, surface }
}

const elements = { chrome: document.createElement('div'), surface: document.createElement('div') }

function visit(scenario: string): void {
  window.history.replaceState(null, '', `/documents/${DOCUMENT_ID}?selftest=${scenario}`)
}

/** 挂接包装的"原来的" console.error：每个用例之前换成假的，用例之后恢复（挂接的包装随之撤掉） */
let forwarded: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  run.mockClear()
  forwarded = vi.spyOn(console, 'error').mockImplementation(() => {})
  visit('doc-read-only')
})

afterEach(async () => {
  await vi.dynamicImportSettled()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

async function hostOfFirstRun(): Promise<SelftestPageHost> {
  await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1))
  const host = run.mock.calls[0]?.[0]
  if (host === undefined)
    throw new Error('自检没有被调用')
  return host
}

describe('文字文档的挂接认领的场景（M6-P2 S10 spec §2.1）', () => {
  it('认领文字文档的全部场景，交回同一个挂接', () => {
    for (const scenario of DOC_SELFTEST_SCENARIOS)
      expect(docSelftestWatchOf(scenario), scenario).toBe(watchForDocSelftest)
  })

  it('表格的场景、崩溃恢复与不认识的不认领：交回 undefined', () => {
    for (const scenario of [...SELFTEST_SCENARIOS, 'crash-recovery', 'doc', ''])
      expect(docSelftestWatchOf(scenario), scenario).toBeUndefined()
  })

  it('要在编辑时跑的是 doc-format、doc-composition、doc-slash（M6-P3 S7）与 doc-paste（M6-P4 S8）', () => {
    expect([...DOC_EDITING_SCENARIOS].sort()).toEqual(['doc-composition', 'doc-format', 'doc-paste', 'doc-slash'])
  })
})

describe('文字文档页面自检的挂接', () => {
  it('挂载已经取消：不装页面日志与计时器、不订阅，页面之后到 steady 也不跑', async () => {
    vi.useFakeTimers()
    const abort = new AbortController()
    abort.abort()
    const originalConsole: unknown = forwarded
    const { page, set, listenerCount } = fakePage()
    watchForDocSelftest(page, elements, undefined, abort.signal)
    expect(listenerCount()).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
    expect(console).toHaveProperty('error', originalConsole)
    set(ready('steady'))
    await vi.dynamicImportSettled()
    expect(run).not.toHaveBeenCalled()
  })

  it('挂上之后取消：撤掉订阅与计时器，页面稍后到 steady 不再跑', async () => {
    vi.useFakeTimers()
    const abort = new AbortController()
    const { page, set, listenerCount } = fakePage()
    watchForDocSelftest(page, elements, undefined, abort.signal)
    expect(listenerCount()).toBe(1)
    abort.abort()
    expect(listenerCount()).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
    set(ready('steady'))
    await vi.runAllTimersAsync()
    expect(run).not.toHaveBeenCalled()
  })

  it('doc-read-only：到阅读的 steady 才跑文字文档的自检，只跑一次，不进入编辑；带上文档 id、按只读打开、两个挂载点', async () => {
    const { page, set, enterEditing } = fakePage()
    watchForDocSelftest(page, elements)
    set(ready('ready'))
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(run).not.toHaveBeenCalled()
    set(ready('steady'))
    set(ready('steady'))
    const host = await hostOfFirstRun()
    expect(enterEditing).not.toHaveBeenCalled()
    expect(host.page).toEqual({ state: 'ready', readOnly: true })
    expect(host.documentId).toBe(DOCUMENT_ID)
    expect([host.surface, host.chrome]).toEqual([elements.surface, elements.chrome])
    expect(run).toHaveBeenCalledTimes(1)
  })

  it.each(['doc-format', 'doc-composition', 'doc-slash', 'doc-paste'])('%s：阅读到 steady 之后先进入编辑（只进一次），到编辑的 steady 再跑，按可编辑打开', async (scenario) => {
    visit(scenario)
    const { page, set, enterEditing } = fakePage()
    let entered: () => void = () => {}
    enterEditing.mockImplementationOnce(async () => new Promise<void>((resolve) => {
      entered = resolve
    }))
    watchForDocSelftest(page, elements)
    set(ready('steady'))
    set(ready('steady'))
    expect(enterEditing).toHaveBeenCalledOnce()
    set({ mode: { kind: 'entering' }, surface: 'loading' })
    set(ready('ready', false))
    entered()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(run).not.toHaveBeenCalled()
    set(ready('steady', false))
    expect((await hostOfFirstRun()).page).toEqual({ state: 'ready', readOnly: false })
    expect(enterEditing).toHaveBeenCalledOnce()
  })

  it('doc-enter-exit 在阅读时开始、不先进入编辑；交给自检的 view 随页面的状态变化，编辑时带保存状态（场景里点了“编辑”“保存”之后按它等）', async () => {
    visit('doc-enter-exit')
    const { page, set, enterEditing } = fakePage()
    watchForDocSelftest(page, elements)
    set(ready('steady'))
    const host = await hostOfFirstRun()
    expect(enterEditing).not.toHaveBeenCalled()
    expect(host.page).toEqual({ state: 'ready', readOnly: true })
    expect(host.view()).toEqual({ mode: 'reading', surface: 'steady', save: undefined })
    set({ mode: { kind: 'entering' }, surface: 'loading' })
    expect(host.view()).toEqual({ mode: 'entering', surface: 'loading', save: undefined })
    set({ ...ready('steady', false), save: { status: 'dirty' } })
    expect(host.view()).toEqual({ mode: 'editing', surface: 'steady', save: 'dirty' })
    const listener = vi.fn()
    const unsubscribe = host.subscribe(listener)
    set({ save: { status: 'clean' } })
    expect(listener).toHaveBeenCalledOnce()
    unsubscribe()
  })

  it('页面日志从挂上起收集（没接住的异常、console.error、可见性），第一次载入的时刻照记；交回结果的那一刻放行离开提示', async () => {
    const guard = vi.fn((event: Event) => event.preventDefault())
    window.addEventListener('beforeunload', guard)
    try {
      const { page, set } = fakePage()
      watchForDocSelftest(page, elements)
      window.dispatchEvent(new ErrorEvent('error', { message: 'boom', error: new TypeError('boom') }))
      // eslint-disable-next-line no-console -- 模拟页面里的代码调用 console.error（挂接包装了它）
      console.error('出错了')
      set(ready('steady'))
      const host = await hostOfFirstRun()
      expect(host.pageErrors()).toEqual(['TypeError: boom'])
      expect(host.consoleErrors()).toEqual(['出错了'])
      expect(forwarded).toHaveBeenCalledWith('出错了')
      expect(host.ignoredNotices()).toEqual([])
      expect(host.visibility()).toEqual([expect.stringMatching(new RegExp(`^\\S+ ${document.visibilityState}$`))])
      expect(host.firstLoad()).toEqual({ ready: expect.any(Number) as number, steady: expect.any(Number) as number })
      const before = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(before)
      expect(before.defaultPrevented).toBe(true)
      host.allowLeave()
      const leaving = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(leaving)
      expect(leaving.defaultPrevented).toBe(false)
    }
    finally {
      window.removeEventListener('beforeunload', guard)
    }
  })
})
