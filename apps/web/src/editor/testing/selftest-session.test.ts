// 页面自检一次运行里两类共用的两个操作（selftest-session.ts，M6-P2 S10 从表格的 selftest.ts 搬来，行为不变）：
// - 点到页面上一点之前等它落在要点的元素里（关掉的对话框淡出时遮罩还挡一会儿），一直挡着时说明是谁挡着；
// - 点页头的按钮切换阅读与编辑：等到目标的 steady、换上新的编辑器（两类各自的探针），记下这次切换的耗时，没有按钮时不点；
//   点下去之后整页停住、页面正在重新核对编辑权而没做成，才等能按了再点一次，别的没做成照实不通过（M6-P6）；
// - 点页头的按钮之前等它能按（M6-P3 S9）：页面停顿之后重新核对编辑权的一会儿里按钮是灰的（aria-disabled），合成的点击照样送得到，人却按不了；
// - 一项检查的时限只数页面在跑的时间（M6-P6）：整页停住的那一段不算，说明里写停了多久。
// 表格经它们的整体行为另由 E2E 的校准核对（selftest.spec.ts）
import type { AutosaveControlLimits, AutosaveLogEntry } from './autosave-control.ts'
import type { SelftestPageHost, SelftestPageView, SelftestRun } from './selftest-session.ts'
import type { SwitchTimingRecorder } from './switch-timing.ts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AUTOSAVE_CONTROL_GLOBAL, installAutosaveControl } from './autosave-control.ts'
import { check, CHECK_TIMEOUT_MS, hitTarget, readyChromeButton, SWITCH_TIMEOUT_MS, switchBy, withTimeout } from './selftest-session.ts'
import { stallPage } from './stall.test-support.ts'

afterEach(() => {
  document.body.replaceChildren()
  Reflect.deleteProperty(window, AUTOSAVE_CONTROL_GLOBAL)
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
    const { run } = runWith(['保存', '退出编辑'], { mode: 'reading', passing: 'exiting', access: 'read' })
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

  it.each([
    { why: '“退出编辑”是灰的', disabled: '退出编辑' },
    { why: '“保存”是灰的：退出先保存，这时存不上、照设计留在编辑', disabled: '保存' },
  ])('点“退出编辑”时$why：等它能按了才清掉之前的计时、点下去，等的时间不算进这次切换', async ({ disabled }) => {
    const { run, clicked } = runWith(['保存', '退出编辑'], { mode: 'reading', passing: 'exiting', access: 'read' })
    const button = [...run.host.chrome.querySelectorAll('button')].find(element => element.textContent === disabled)
    button?.setAttribute('aria-disabled', 'true')
    const recorder = timing('退出编辑')
    const switching = switchBy(run, recorder, '退出编辑', 'exit', () => {})
    await new Promise(resolve => setTimeout(resolve, 60))
    expect(clicked).toEqual([])
    expect(recorder.cleared()).toBe(0)
    button?.setAttribute('aria-disabled', 'false')
    await switching
    expect(clicked).toEqual(['退出编辑'])
    expect(recorder.cleared()).toBe(1)
  })

  describe('点“退出编辑”之后没存上，页面留在编辑', () => {
    type Outcome = Extract<AutosaveLogEntry, { kind: 'upload' }>['outcome']

    /** 点一次“退出编辑”、没退出去：自动保存记下了什么，按钮灰没灰 */
    interface Stay {
      /** 依次记下的上传的结果；capture-failed 是捕获出错 */
      readonly results: readonly (Outcome | 'capture-failed')[]
      /** 在途的心跳也到了时限：页面当作连不上，两个按钮都灰，2 秒之后重新核对完；late 晚 300 毫秒才变灰 */
      readonly paused?: 'now' | 'late'
      /** 点了没有反应，没有开始切换 */
      readonly ignored?: true
    }

    const STOPPED: Outcome = { kind: 'skipped', reason: 'stopped' }
    const FAILED: Outcome = { kind: 'failed', failure: { kind: 'retry' } }
    /** 照设计的那一种：页面先停住保存、重新核对编辑权，这一次没做 */
    const RECHECKING: Stay = { results: [STOPPED], paused: 'now' }

    /**
     * 每点一次用掉一种，都在点下去 10 秒之后有结果，这之前页头是退出途中的样子（editor-chrome.tsx 的 SaveControls）。用完了就照常退出
     */
    function exitingRun(stays: readonly Stay[]) {
      const { run, clicked } = runWith(['保存', '退出编辑'], { mode: 'reading', passing: 'exiting', access: 'read' })
      const { observe } = installAutosaveControl(window, {} as AutosaveControlLimits)
      const [save, exit] = run.host.chrome.querySelectorAll('button')
      const left = [...stays]
      const disabled = (value: boolean): void => {
        save?.setAttribute('aria-disabled', String(value))
        exit?.setAttribute('aria-disabled', String(value))
      }
      let view: SelftestPageView | undefined
      const stay = (event: Event): void => {
        const next = left.shift()
        if (next === undefined) {
          view = undefined
          return
        }
        event.stopImmediatePropagation()
        clicked.push('退出编辑')
        if (next.ignored !== true) {
          view = { mode: 'exiting', surface: 'steady' }
          exit?.replaceChildren('正在退出编辑…')
          disabled(true)
        }
        setTimeout(() => {
          const at = performance.now()
          for (const result of next.results)
            observe(result === 'capture-failed' ? { kind: 'capture-failed', trigger: 'exit', at } : { kind: 'upload', trigger: 'exit', startedAt: at, at, seq: 1, outcome: result })
          view = { mode: 'editing', surface: 'steady' }
          // 页面的状态先变，页头隔一会儿才画
          setTimeout(() => {
            exit?.replaceChildren('退出编辑')
            disabled(next.paused === 'now')
          }, 5)
          if (next.paused === 'late')
            setTimeout(disabled, 300, true)
          setTimeout(disabled, 2_000, false)
        }, next.ignored === true ? 1_000 : 10_000)
      }
      // 捕获阶段先于 runWith 装的处理
      exit?.addEventListener('click', stay, { capture: true })
      const viewOf = run.host.view
      return { run: { ...run, host: { ...run.host, view: () => view ?? viewOf() } }, clicked, disabled, observe }
    }

    const STAYED = '没有到阅读（页面 editing，编辑器 steady，容器上是 edit）'
    const AGAIN = `（整页停住，页面先停住保存、重新核对编辑权，第一次没做（stopped）：${STAYED}；等能按了又点了一次）`

    it.each([
      { stay: RECHECKING, when: '醒来就变灰' },
      { stay: { ...RECHECKING, paused: 'late' as const }, when: '晚一点才变灰' },
    ])('整页停住、页面正在重新核对编辑权（$when）：等“保存”能按了再点一次，到阅读；说明里写第一次的原因，耗时只记后一次', async ({ stay }) => {
      vi.useFakeTimers()
      const { run, clicked } = exitingRun([stay])
      const recorder = timing('退出编辑')
      const switching = switchBy(run, recorder, '退出编辑', 'exit', () => {})
      await vi.advanceTimersByTimeAsync(10)
      stallPage(15_600)
      await vi.advanceTimersByTimeAsync(1_900)
      expect(clicked).toEqual(['退出编辑'])
      await vi.advanceTimersByTimeAsync(500)
      expect((await switching).endsWith(AGAIN)).toBe(true)
      expect(clicked).toEqual(['退出编辑', '退出编辑'])
      expect(recorder.cleared()).toBe(2)
      expect(run.timings.map(entry => entry.id)).toEqual(['switch.exit'])
      expect(run.clickedAgain).toBe(1)
    })

    it('页面一直在跑：照旧不通过，不再点', async () => {
      vi.useFakeTimers()
      const { run, clicked } = exitingRun([RECHECKING])
      const failed = expect(switchBy(run, timing('退出编辑'), '退出编辑', 'exit', () => {})).rejects.toMatchObject({ message: STAYED })
      await vi.advanceTimersByTimeAsync(15_000)
      await failed
      expect(clicked).toEqual(['退出编辑'])
      expect(run.clickedAgain).toBeUndefined()
    })

    it.each([20, 400])('连着停两次，中间页面只跑了 %i 毫秒，第二次醒来编辑权已经核对完：见过“保存”变灰，照样再点一次', async (between) => {
      vi.useFakeTimers()
      const { run, clicked } = exitingRun([RECHECKING])
      const switching = switchBy(run, timing('退出编辑'), '退出编辑', 'exit', () => {})
      await vi.advanceTimersByTimeAsync(10)
      stallPage(15_600)
      await vi.advanceTimersByTimeAsync(between)
      expect(run.host.chrome.querySelector('button')?.getAttribute('aria-disabled')).toBe('true')
      stallPage(15_600)
      await vi.advanceTimersByTimeAsync(1_000)
      expect((await switching).endsWith(AGAIN)).toBe(true)
      expect(clicked).toEqual(['退出编辑', '退出编辑'])
    })

    it.each([
      { why: '服务器报错，“保存”照样能按', stay: { results: [FAILED] } },
      { why: '没做，是因为正在确认登录状态', stay: { results: [{ kind: 'skipped', reason: 'session' }], paused: 'now' } },
      { why: '页面停住了保存，可是上传真的失败了', stay: { results: [FAILED], paused: 'now' } },
      { why: '页面停住了保存，可是之前还有一次真的失败了', stay: { results: [FAILED, STOPPED], paused: 'now' } },
      { why: '页面停住了保存，可是捕获出错', stay: { results: ['capture-failed', STOPPED], paused: 'now' } },
      { why: '页面停住了保存，可是已经存上了，人却留在编辑', stay: { results: [{ kind: 'saved' }], paused: 'now' } },
      { why: '页面停住了保存，可是自动保存什么也没记', stay: { results: [], paused: 'now' } },
    ] satisfies { why: string, stay: Stay }[])('整页停住过，醒来得到的是别的：$why。照实不通过，不再点', async ({ stay }) => {
      vi.useFakeTimers()
      const { run, clicked } = exitingRun([stay])
      const failed = expect(switchBy(run, timing('退出编辑'), '退出编辑', 'exit', () => {})).rejects.toMatchObject({ message: STAYED })
      await vi.advanceTimersByTimeAsync(10)
      stallPage(15_600)
      await vi.advanceTimersByTimeAsync(3_000)
      await failed
      expect(clicked).toEqual(['退出编辑'])
    })

    it('整页停住过，点了却没有开始切换：照实不通过，不再点', async () => {
      vi.useFakeTimers()
      const { run, clicked } = exitingRun([{ results: [], paused: 'now', ignored: true }])
      const failed = expect(switchBy(run, timing('退出编辑'), '退出编辑', 'exit', () => {})).rejects.toMatchObject({ message: '点了之后没有开始切换（页面 editing，编辑器 steady，容器上是 edit）' })
      await vi.advanceTimersByTimeAsync(10)
      stallPage(15_600)
      await vi.advanceTimersByTimeAsync(8_000)
      await failed
      expect(clicked).toEqual(['退出编辑'])
    })

    // 点下去之前就排上的定时上传，点了之后才报“没做（stopped）”：它不说明这次退出开始过（Codex 评审 P5P6 的 CX11）
    it('整页停住过，点了却没有开始切换，这时一次早先的定时上传停下了：照实不通过，不再点', async () => {
      vi.useFakeTimers()
      const { run, clicked, observe } = exitingRun([{ results: [], paused: 'now', ignored: true }])
      const startedAt = performance.now()
      await vi.advanceTimersByTimeAsync(50)
      const failed = expect(switchBy(run, timing('退出编辑'), '退出编辑', 'exit', () => {})).rejects.toMatchObject({ message: '点了之后没有开始切换（页面 editing，编辑器 steady，容器上是 edit）' })
      await vi.advanceTimersByTimeAsync(10)
      stallPage(15_600)
      observe({ kind: 'upload', trigger: 'quiet', startedAt, at: performance.now(), seq: 1, outcome: STOPPED })
      await vi.advanceTimersByTimeAsync(8_000)
      await failed
      expect(clicked).toEqual(['退出编辑'])
    })

    it('没存上是点下去之前的事：不碍着照设计的那一种，照样再点一次', async () => {
      vi.useFakeTimers()
      const { run, clicked, observe } = exitingRun([RECHECKING])
      observe({ kind: 'upload', trigger: 'quiet', startedAt: performance.now(), at: performance.now(), seq: 1, outcome: FAILED })
      await vi.advanceTimersByTimeAsync(50)
      const switching = switchBy(run, timing('退出编辑'), '退出编辑', 'exit', () => {})
      await vi.advanceTimersByTimeAsync(10)
      stallPage(15_600)
      await vi.advanceTimersByTimeAsync(3_000)
      expect((await switching).endsWith(AGAIN)).toBe(true)
      expect(clicked).toEqual(['退出编辑', '退出编辑'])
    })

    it('停在等按钮能按的时候，点下去之后页面一直在跑：没做成就不通过，不再点', async () => {
      vi.useFakeTimers()
      const { run, clicked, disabled } = exitingRun([RECHECKING])
      disabled(true)
      const failed = expect(switchBy(run, timing('退出编辑'), '退出编辑', 'exit', () => {})).rejects.toMatchObject({ message: STAYED })
      await vi.advanceTimersByTimeAsync(100)
      stallPage(15_600)
      disabled(false)
      await vi.advanceTimersByTimeAsync(15_000)
      await failed
      expect(clicked).toEqual(['退出编辑'])
    })

    it('再点的那一次也没做成：不通过，说明里两次的原因都写，不点第三次', async () => {
      vi.useFakeTimers()
      const { run, clicked } = exitingRun([RECHECKING, { results: [FAILED] }])
      const failed = expect(switchBy(run, timing('退出编辑'), '退出编辑', 'exit', () => {})).rejects.toMatchObject({ message: `${STAYED}${AGAIN}` })
      await vi.advanceTimersByTimeAsync(10)
      stallPage(15_600)
      await vi.advanceTimersByTimeAsync(3_000)
      stallPage(15_600)
      await vi.advanceTimersByTimeAsync(15_000)
      await failed
      expect(clicked).toEqual(['退出编辑', '退出编辑'])
    })

    it('等着再点的时候，外层的检查已经到时限、记下了结果：不再点，免得影响后面的检查', async () => {
      vi.useFakeTimers()
      const { run, clicked } = exitingRun([RECHECKING])
      const failed = expect(switchBy(run, timing('退出编辑'), '退出编辑', 'exit', () => {})).rejects.toMatchObject({ message: `等按钮能按的时候，这一项的时限已经到了${AGAIN.replace('；等能按了又点了一次', '')}` })
      await vi.advanceTimersByTimeAsync(10)
      stallPage(15_600)
      await vi.advanceTimersByTimeAsync(1_000)
      run.checks.push({ id: 'switch.exit', pass: false, detail: '75 秒内没有做完', ms: 90_000 })
      await vi.advanceTimersByTimeAsync(5_000)
      await failed
      expect(clicked).toEqual(['退出编辑'])
      expect(run.clickedAgain).toBeUndefined()
    })
  })

  it('切换的时限是 60 秒', () => {
    expect(SWITCH_TIMEOUT_MS).toBe(60_000)
  })
})

describe('点页头的按钮之前等它能按', () => {
  /** 编辑中的一次运行：页头里有“保存”，disabled 时是灰的（页面用 aria-disabled，不用 disabled） */
  function editingRun(names: readonly string[], disabled: boolean): { readonly run: SelftestRun, readonly chrome: HTMLElement } {
    const chrome = document.createElement('div')
    const surface = document.createElement('div')
    surface.setAttribute('data-editor-access', 'edit')
    document.body.append(chrome, surface)
    for (const name of names)
      chrome.append(headerButton(name, disabled))
    const host = { chrome, surface, view: () => ({ mode: 'editing', surface: 'steady' }) } as unknown as SelftestPageHost
    return { run: { host, checks: [], timings: [], deadline: Number.POSITIVE_INFINITY, budgetMs: 180_000 }, chrome }
  }

  function headerButton(name: string, disabled: boolean): HTMLButtonElement {
    const button = laidOut(document.createElement('button'))
    button.textContent = name
    button.setAttribute('aria-disabled', String(disabled))
    return button
  }

  it('能按：当即交回它', async () => {
    const { run, chrome } = editingRun(['保存'], false)
    expect(await readyChromeButton(run, '保存')).toBe(chrome.querySelector('button'))
  })

  it('先是灰的（停顿之后正在重新核对编辑权），能按了才交回；页头期间换了一个元素时交回新的', async () => {
    const { run, chrome } = editingRun(['保存'], true)
    let ready = false
    const waiting = readyChromeButton(run, '保存').then((button) => {
      ready = true
      return button
    })
    await new Promise(resolve => setTimeout(resolve, 60))
    expect(ready).toBe(false)
    const next = headerButton('保存', false)
    chrome.replaceChildren(next)
    expect(await waiting).toBe(next)
  })

  it('一直是灰的：到了时限说明它一直不能按、页面的样子', async () => {
    vi.useFakeTimers()
    const { run } = editingRun(['保存'], true)
    const failed = expect(readyChromeButton(run, '保存')).rejects.toThrow(`页头的"保存" ${CHECK_TIMEOUT_MS / 1000} 秒内一直不能按（页面 editing，编辑器 steady，容器上是 edit）`)
    await vi.advanceTimersByTimeAsync(CHECK_TIMEOUT_MS + 1_000)
    await failed
  })

  it('页头没有这个按钮：不等，当即说明', async () => {
    const { run } = editingRun(['退出编辑'], false)
    await expect(readyChromeButton(run, '保存')).rejects.toThrow('页头没有"保存"（页面 editing，编辑器 steady，容器上是 edit）')
  })
})

describe('一项检查的时限只数页面在跑的时间', () => {
  // 整页停住、醒来时手上的事先轮到，量时限的计时器还没有轮到（Codex 评审 P5P6 的 CX6）
  it.each([
    ['过了场景的总时限', 5_000, 15_600, '场景的总时限到了'],
    ['页面跑的时间过了这一项的时限', Number.POSITIVE_INFINITY, 1_100, '1 秒内没有做完'],
  ])('做完的那一刻已经%s：照样不通过', async (_name, latest, finishedAt, message) => {
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const work = Promise.resolve().then(() => {
      now = finishedAt
      return '完成'
    })
    await expect(withTimeout(work, 1_000, undefined, latest)).rejects.toThrow(message)
  })

  function freshRun(): SelftestRun {
    return { host: {} as SelftestPageHost, checks: [], timings: [], deadline: Number.POSITIVE_INFINITY, budgetMs: 180_000 }
  }

  /** 开始一项检查：做到 finishAt 毫秒时有结果，不给就一直没有。交回这一次运行与它做完了没有 */
  function started(finishAt?: number): { readonly run: SelftestRun, readonly passed: Promise<boolean>, readonly ended: () => boolean } {
    vi.useFakeTimers()
    const run = freshRun()
    let done = false
    const passed = check(run, 'page.editing', async () => new Promise<string>((resolve) => {
      if (finishAt !== undefined)
        setTimeout(resolve, finishAt, '编辑中')
    })).then((result) => {
      done = true
      return result
    })
    return { run, passed, ended: () => done }
  }

  it('做得完：通过，说明照写', async () => {
    const { run, passed } = started(3_500)
    await vi.advanceTimersByTimeAsync(3_600)
    expect(await passed).toBe(true)
    expect(run.checks).toEqual([{ id: 'page.editing', pass: true, detail: '编辑中', ms: 3_500 }])
  })

  it('一直做不完：15 秒为止，不通过', async () => {
    const { run, passed, ended } = started()
    await vi.advanceTimersByTimeAsync(CHECK_TIMEOUT_MS - 200)
    expect(ended()).toBe(false)
    await vi.advanceTimersByTimeAsync(400)
    expect(await passed).toBe(false)
    expect(run.checks).toMatchObject([{ pass: false, detail: '15 秒内没有做完' }])
  })

  it('整页停住 15 秒多，醒来才轮到服务器的回应（托管 Mac #26）：停住的不算，照常通过，说明里写停了多久', async () => {
    const { run, passed } = started(15_600)
    await vi.advanceTimersByTimeAsync(10)
    stallPage(15_533)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(await passed).toBe(true)
    expect(run.checks).toEqual([{ id: 'page.editing', pass: true, detail: '编辑中（其间整页停住 15.5 秒，没有算进时限）', ms: 15_600 }])
  })

  it('停住过、页面跑满 15 秒还是没有做完：不通过，说明里也写停了多久', async () => {
    const { run, passed, ended } = started()
    await vi.advanceTimersByTimeAsync(5_000)
    stallPage(16_000)
    await vi.advanceTimersByTimeAsync(9_800)
    expect(ended()).toBe(false)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(await passed).toBe(false)
    expect(run.checks).toMatchObject([{ pass: false, detail: '15 秒内没有做完（其间整页停住 16 秒，没有算进时限）' }])
  })

  it('停过的一项做完，等页面再跑半秒才交回：停住时到点的计时器都轮到、页面变过样子，再做下一项', async () => {
    const { passed } = started(10_000)
    let paused = false
    // 在途的心跳到时限，页面随后把“保存”变灰
    setTimeout(() => setTimeout(() => {
      paused = true
    }, 300), 12_000)
    let seen: boolean | undefined
    void passed.then(() => {
      seen = paused
    })
    stallPage(15_600)
    await vi.advanceTimersByTimeAsync(400)
    expect(seen, '页面还没有跑满半秒').toBeUndefined()
    // 醒来又停一次：重新数
    stallPage(15_600)
    await vi.advanceTimersByTimeAsync(400)
    expect(seen, '第二次醒来之后也要跑满半秒').toBeUndefined()
    await vi.advanceTimersByTimeAsync(300)
    expect(seen).toBe(true)
  })

  it('一停再停、页面总也跑不满时限：墙上到了场景的总时限再加这一项的时限，照样判不通过、交回', async () => {
    const { run, passed, ended } = started()
    const limited = { ...run, deadline: performance.now() + 20_000 }
    const checked = check(limited, 'save.button', async () => new Promise<string>(() => {}))
    let over = false
    void checked.then(() => {
      over = true
    })
    for (let time = 0; time < 3; time += 1) {
      stallPage(11_000)
      await vi.advanceTimersByTimeAsync(400)
    }
    expect(over, '墙上 34 秒').toBe(false)
    stallPage(11_000)
    await vi.advanceTimersByTimeAsync(400)
    expect(over, '墙上 46 秒').toBe(true)
    expect(await checked).toBe(false)
    expect(limited.checks).toMatchObject([{ id: 'save.button', pass: false, detail: '场景的总时限到了，还没有做完（其间整页停住 44 秒，没有算进时限）' }])
    // 没有总时限的那一次照旧接着等
    expect(ended()).toBe(false)
    void passed
  })

  it('页面自己忙、一次占住几秒：不是停住，照算', async () => {
    const { run, passed } = started(20_000)
    for (let time = 0; time < 5; time += 1) {
      stallPage(3_100)
      await vi.advanceTimersByTimeAsync(0)
    }
    expect(await passed).toBe(false)
    expect(run.checks).toMatchObject([{ pass: false, detail: '15 秒内没有做完' }])
  })
})
