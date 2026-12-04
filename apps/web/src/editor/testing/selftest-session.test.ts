// 页面自检一次运行里两类共用的两个操作（selftest-session.ts，M6-P2 S10 从表格的 selftest.ts 搬来，行为不变）：
// - 点到页面上一点之前等它落在要点的元素里（关掉的对话框淡出时遮罩还挡一会儿），一直挡着时说明是谁挡着；
// - 点页头的按钮切换阅读与编辑：等到目标的 steady、换上新的编辑器（两类各自的探针），记下这次切换的耗时，没有按钮时不点。
// 表格经它们的整体行为另由 E2E 的校准核对（selftest.spec.ts）
import type { SelftestPageHost, SelftestPageView, SelftestRun } from './selftest-session.ts'
import type { SwitchTimingRecorder } from './switch-timing.ts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { hitTarget, SWITCH_TIMEOUT_MS, switchBy } from './selftest-session.ts'

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

/** jsdom 不做布局：让元素有一个布局的方框 */
function laidOut<T extends Element>(element: T): T {
  vi.spyOn(element as Element, 'getClientRects').mockReturnValue([{ x: 0, y: 0, width: 10, height: 10 }] as unknown as DOMRectList)
  return element
}

/** jsdom 没有 elementFromPoint：交回 at() 给的元素 */
function pointsAt(at: () => Element | null): void {
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => at() })
}

describe('点之前等这一点落在要点的元素里', () => {
  afterEach(() => {
    Reflect.deleteProperty(document, 'elementFromPoint')
  })

  it('落在 within 里时交回那一点的元素；先被遮罩挡着、遮罩走了再交回', async () => {
    const within = document.createElement('div')
    const target = document.createElement('canvas')
    within.append(target)
    const overlay = document.createElement('div')
    document.body.append(within, overlay)
    let covered = true
    pointsAt(() => covered ? overlay : target)
    setTimeout(() => {
      covered = false
    }, 30)
    expect(await hitTarget({ x: 10, y: 20 }, within)).toBe(target)
  })

  it('一直被挡着：说明这一点被谁挡着（标签、角色与可访问的名称）', async () => {
    vi.useFakeTimers()
    const within = document.createElement('div')
    const overlay = document.createElement('div')
    overlay.setAttribute('role', 'dialog')
    overlay.setAttribute('aria-label', '提示')
    document.body.append(within, overlay)
    pointsAt(() => overlay)
    const hit = hitTarget({ x: 10.4, y: 19.6 }, within)
    const failed = expect(hit).rejects.toThrow('(10, 20) 被 div[role=dialog][aria-label=提示] 挡着')
    await vi.advanceTimersByTimeAsync(6_000)
    await failed
  })

  it('这一点在页面外：说明是页面外', async () => {
    vi.useFakeTimers()
    pointsAt(() => null)
    const hit = hitTarget({ x: -5, y: -5 }, document.createElement('div'))
    const failed = expect(hit).rejects.toThrow('(-5, -5) 被 页面外 挡着')
    await vi.advanceTimersByTimeAsync(6_000)
    await failed
  })
})

describe('点页头的按钮切换阅读与编辑', () => {
  /** 页头里有 buttons 的一次运行；点了按钮之后，页面经 passing 到 target 的 steady，容器换成 access 的编辑器 */
  function runWith(buttons: readonly string[], target: { readonly mode: string, readonly passing: string, readonly access: string }) {
    const chrome = document.createElement('div')
    const surface = document.createElement('div')
    surface.setAttribute('data-editor-access', target.access === 'edit' ? 'read' : 'edit')
    document.body.append(chrome, surface)
    let view: SelftestPageView = { mode: target.access === 'edit' ? 'reading' : 'editing', surface: 'steady' }
    const clicked: string[] = []
    for (const name of buttons) {
      const button = laidOut(document.createElement('button'))
      button.textContent = name
      button.addEventListener('click', () => {
        clicked.push(name)
        view = { mode: target.passing, surface: 'steady' }
        setTimeout(() => {
          view = { mode: target.mode, surface: 'steady' }
          surface.setAttribute('data-editor-access', target.access)
        }, 20)
      })
      chrome.append(button)
    }
    const host = { chrome, surface, view: () => view } as unknown as SelftestPageHost
    const run: SelftestRun = { host, checks: [], timings: [], deadline: Number.POSITIVE_INFINITY, budgetMs: 180_000 }
    return { run, clicked }
  }

  /** 假的计时：只记下了点击（页面上的计时装在真实的页头与容器上，这里没有），其余各段缺 */
  function timing(button: string): SwitchTimingRecorder & { readonly cleared: () => number } {
    let cleared = 0
    return {
      marks: () => [{ at: 1, kind: 'click', detail: button }],
      resources: () => [],
      clear: () => {
        cleared += 1
      },
      cleared: () => cleared,
    }
  }

  it('点“编辑”：清掉之前的计时、点下去，到编辑的 steady 之后换上新的编辑器，记下 switch.enter 的耗时并说明', async () => {
    const { run, clicked } = runWith(['编辑'], { mode: 'editing', passing: 'entering', access: 'edit' })
    const recorder = timing('编辑')
    const adopt = vi.fn()
    const seen = await switchBy(run, recorder, '编辑', 'enter', adopt)
    expect(clicked).toEqual(['编辑'])
    expect(recorder.cleared()).toBe(1)
    expect(adopt).toHaveBeenCalledTimes(1)
    expect(run.timings.map(entry => entry.id)).toEqual(['switch.enter'])
    expect(seen).toMatch(/^点击到可以操作 — ms（页头 — ms；申请编辑权 — ms；重建 — ms），到 steady — ms$/)
  })

  it('点“退出编辑”：到阅读的 steady，记下 switch.exit，说明里是保存与释放', async () => {
    const { run } = runWith(['退出编辑'], { mode: 'reading', passing: 'exiting', access: 'read' })
    const seen = await switchBy(run, timing('退出编辑'), '退出编辑', 'exit', () => {})
    expect(run.timings.map(entry => entry.id)).toEqual(['switch.exit'])
    expect(seen).toContain('保存 — ms、释放 — ms')
  })

  it('页头没有这个按钮：不点、不换编辑器，说明页面的样子', async () => {
    const { run } = runWith(['保存'], { mode: 'editing', passing: 'entering', access: 'edit' })
    const adopt = vi.fn()
    await expect(switchBy(run, timing('编辑'), '编辑', 'enter', adopt)).rejects.toThrow('页头没有"编辑"（页面 reading，编辑器 steady，容器上是 read）')
    expect(adopt).not.toHaveBeenCalled()
    expect(run.timings).toEqual([])
  })

  it('切换的时限是 60 秒', () => {
    expect(SWITCH_TIMEOUT_MS).toBe(60_000)
  })
})
