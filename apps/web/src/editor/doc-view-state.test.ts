// 文字文档的视图状态（doc-view-state.ts，M6-P2 S5 spec §10）：重建之前取出、重建之后恢复滚动位置与正文里的主选区
import type { DocViewAccess, DocViewState } from './doc-view-state.ts'
import { describe, expect, it, vi } from 'vitest'
import { readDocViewState, restoreDocViewState, restoreDocViewStateWhenReady, VIEWPORT_READY_MAX_FRAMES, VIEWPORT_SETTLE_MAX_FRAMES } from './doc-view-state.ts'

/** 正文“abc\r\n”的长度：光标最远在 \r 之前（偏移 3） */
const BODY_LENGTH = 5

interface FakeView extends DocViewAccess {
  readonly calls: string[]
}

/** 假的访问：记下设选区与滚动的先后 */
function fakeView(overrides: Partial<DocViewAccess> = {}): FakeView {
  const calls: string[] = []
  return {
    calls,
    ready: () => true,
    selection: () => ({ start: 1, end: 2 }),
    scroll: () => ({ x: 0, y: 240 }),
    select: (selection) => {
      calls.push(`select ${selection.start}-${selection.end}`)
    },
    scrollTo: (position) => {
      calls.push(`scroll ${position.x},${position.y}`)
    },
    fitContainer: () => {
      calls.push('fit')
    },
    bodyLength: () => BODY_LENGTH,
    ...overrides,
  }
}

const STATE: DocViewState = { scroll: { x: 0, y: 240 }, selection: { start: 1, end: 3 } }

describe('文字文档的视图状态：取出', () => {
  it('取出主视口的滚动位置与正文里的主选区', () => {
    const report = vi.fn()
    expect(readDocViewState(fakeView(), report)).toEqual({ scroll: { x: 0, y: 240 }, selection: { start: 1, end: 2 } })
    expect(report).not.toHaveBeenCalled()
  })

  it('没有选区时只有滚动位置', () => {
    expect(readDocViewState(fakeView({ selection: () => undefined }), vi.fn())).toEqual({ scroll: { x: 0, y: 240 }, selection: undefined })
  })

  it('没有主视口（还没渲染）时没有视图状态，不报告', () => {
    const report = vi.fn()
    expect(readDocViewState(fakeView({ scroll: () => undefined }), report)).toBeUndefined()
    expect(report).not.toHaveBeenCalled()
  })

  it('意外出错时报告并交回 undefined（重建之后是默认视图），不抛出', () => {
    const report = vi.fn()
    const failure = new Error('选区服务坏了')
    expect(readDocViewState(fakeView({ selection: () => {
      throw failure
    } }), report)).toBeUndefined()
    expect(report).toHaveBeenCalledOnce()
    expect(report.mock.calls[0]?.[0]).toMatchObject({ message: '取出视图状态时出错，重建之后是默认视图', cause: failure })
  })
})

describe('文字文档的视图状态：恢复', () => {
  it('先设选区、最后滚动（设选区时 SDK 把选区滚进视口，最后的滚动定下可见区域）', () => {
    const view = fakeView()
    const report = vi.fn()
    expect(restoreDocViewState(view, STATE, report)).toBe('restored')
    expect(view.calls).toEqual(['select 1-3', 'scroll 0,240'])
    expect(report).not.toHaveBeenCalled()
  })

  it('没有选区：只滚动', () => {
    const view = fakeView()
    expect(restoreDocViewState(view, { ...STATE, selection: undefined }, vi.fn())).toBe('restored')
    expect(view.calls).toEqual(['scroll 0,240'])
  })

  it('选区不在现在的正文里（内容变短了等）：不设选区，照样滚动，不报告', () => {
    const report = vi.fn()
    for (const selection of [{ start: 0, end: 4 }, { start: 4, end: 4 }, { start: -1, end: 1 }, { start: 2, end: 1 }, { start: 0.5, end: 1 }, { start: 0, end: Number.NaN }]) {
      const view = fakeView()
      expect(restoreDocViewState(view, { ...STATE, selection }, report), JSON.stringify(selection)).toBe('restored')
      expect(view.calls, JSON.stringify(selection)).toEqual(['scroll 0,240'])
    }
    expect(report).not.toHaveBeenCalled()
  })

  it('选区的边界：光标最远在正文最后的段落标记之前（偏移是长度减 2），文首的光标也行', () => {
    const atEnd = fakeView()
    restoreDocViewState(atEnd, { ...STATE, selection: { start: 0, end: BODY_LENGTH - 2 } }, vi.fn())
    expect(atEnd.calls[0]).toBe('select 0-3')
    const atStart = fakeView()
    restoreDocViewState(atStart, { ...STATE, selection: { start: 0, end: 0 } }, vi.fn())
    expect(atStart.calls[0]).toBe('select 0-0')
  })

  it('滚动位置不是有限的数：不滚', () => {
    const view = fakeView()
    expect(restoreDocViewState(view, { ...STATE, scroll: { x: 0, y: Number.POSITIVE_INFINITY } }, vi.fn())).toBe('restored')
    expect(view.calls).toEqual(['select 1-3'])
  })

  it('设选区意外出错：报告，照样滚动（用户还在原来的地方），交回 failed', () => {
    const report = vi.fn()
    const failure = new Error('设不上')
    const view = fakeView({ select: () => {
      throw failure
    } })
    expect(restoreDocViewState(view, STATE, report)).toBe('failed')
    expect(view.calls).toEqual(['scroll 0,240'])
    expect(report).toHaveBeenCalledOnce()
    expect(report.mock.calls[0]?.[0]).toMatchObject({ message: '恢复视图状态时出错（选区），选区停在默认的位置', cause: failure })
  })

  it('滚动意外出错：报告，交回 failed；选区已经设好', () => {
    const report = vi.fn()
    const failure = new Error('滚不动')
    const calls: string[] = []
    const view = fakeView({
      select: (selection) => {
        calls.push(`select ${selection.start}-${selection.end}`)
      },
      scrollTo: () => {
        throw failure
      },
    })
    expect(restoreDocViewState(view, STATE, report)).toBe('failed')
    expect(calls).toEqual(['select 1-3'])
    expect(report.mock.calls[0]?.[0]).toMatchObject({ message: '恢复视图状态时出错（滚动位置），停在文首', cause: failure })
  })

  it('读正文的长度意外出错：当作设选区出错，照样滚动', () => {
    const report = vi.fn()
    const view = fakeView({ bodyLength: () => {
      throw new Error('没有正文')
    } })
    expect(restoreDocViewState(view, STATE, report)).toBe('failed')
    expect(view.calls).toEqual(['scroll 0,240'])
    expect(report).toHaveBeenCalledOnce()
  })
})

describe('文字文档的视图状态：等主视口排好再恢复', () => {
  /** 假的帧：每等一帧记一次 */
  function frames(): { readonly next: () => Promise<void>, count: () => number } {
    let count = 0
    return {
      next: async () => {
        count += 1
      },
      count: () => count,
    }
  }

  it('已经排好：不等，直接恢复（先设选区、再滚动）', async () => {
    const view = fakeView()
    const frame = frames()
    await expect(restoreDocViewStateWhenReady(view, STATE, { nextFrame: frame.next, cancelled: () => false, report: vi.fn() })).resolves.toBe('restored')
    expect(frame.count()).toBe(0)
    expect(view.calls).toEqual(['select 1-3', 'scroll 0,240'])
  })

  it('还没排好：每帧问一次，排好了再恢复', async () => {
    let checks = 0
    const view = fakeView({ ready: () => {
      checks += 1
      return checks > 2
    } })
    const frame = frames()
    await expect(restoreDocViewStateWhenReady(view, STATE, { nextFrame: frame.next, cancelled: () => false, report: vi.fn() })).resolves.toBe('restored')
    expect(frame.count()).toBe(2)
    expect(view.calls).toEqual(['select 1-3', 'scroll 0,240'])
  })

  it('等的时候编辑器销毁了：停下，不恢复，不报告', async () => {
    let disposed = false
    const view = fakeView({ ready: () => false })
    const report = vi.fn()
    const frame = frames()
    const restoring = restoreDocViewStateWhenReady(view, STATE, { nextFrame: async () => {
      await frame.next()
      disposed = frame.count() >= 3
    }, cancelled: () => disposed, report })
    await expect(restoring).resolves.toBe('cancelled')
    expect(view.calls).toEqual([])
    expect(report).not.toHaveBeenCalled()
  })

  it(`始终没排好：等满 ${VIEWPORT_READY_MAX_FRAMES} 帧之后报告，不恢复（停在默认视图）`, async () => {
    const view = fakeView({ ready: () => false })
    const report = vi.fn()
    const frame = frames()
    await expect(restoreDocViewStateWhenReady(view, STATE, { nextFrame: frame.next, cancelled: () => false, report })).resolves.toBe('not-ready')
    expect(frame.count()).toBe(VIEWPORT_READY_MAX_FRAMES)
    expect(view.calls).toEqual([])
    expect(report).toHaveBeenCalledOnce()
    expect(report.mock.calls[0]?.[0]).toMatchObject({ message: `主视口等了 ${VIEWPORT_READY_MAX_FRAMES} 帧还没有排好，视图状态没有恢复，停在默认视图` })
  })

  it('问排好了没有时意外出错：报告，不恢复', async () => {
    const failure = new Error('控制器坏了')
    const view = fakeView({ ready: () => {
      throw failure
    } })
    const report = vi.fn()
    await expect(restoreDocViewStateWhenReady(view, STATE, { nextFrame: frames().next, cancelled: () => false, report })).resolves.toBe('failed')
    expect(view.calls).toEqual([])
    expect(report.mock.calls[0]?.[0]).toMatchObject({ message: '恢复视图状态时出错（等主视口排好），停在默认视图', cause: failure })
  })
})

describe('文字文档的视图状态：恢复之后等版面稳定', () => {
  /**
   * 主视口的最远滚动位置随版面变：页面改了页头、容器变了尺寸，要等画布跟上容器（fitContainer）才生效。
   * relayout 在测试排好的那一帧之后生效（模拟页面接上编辑器、改了页头）
   */
  function settlingView(initialMax: number) {
    let max = initialMax
    let pendingMax: number | undefined
    let position = { x: 0, y: 0 }
    let selection: { start: number, end: number } | undefined = { start: 1, end: 2 }
    const calls: string[] = []
    const view: DocViewAccess = {
      ready: () => true,
      selection: () => selection,
      scroll: () => position,
      select: (next) => {
        selection = next
        calls.push(`select ${next.start}-${next.end}`)
      },
      scrollTo: (target) => {
        position = { x: target.x, y: Math.min(target.y, max) }
        calls.push(`scroll ${position.y}`)
      },
      fitContainer: () => {
        calls.push('fit')
        if (pendingMax !== undefined)
          max = pendingMax
      },
      bodyLength: () => BODY_LENGTH,
    }
    return {
      view,
      calls,
      relayout: (nextMax: number) => {
        pendingMax = nextMax
      },
      userScroll: (y: number) => {
        position = { x: 0, y }
      },
      userSelect: (next: { start: number, end: number }) => {
        selection = next
      },
    }
  }

  /** 假的帧：第 n 帧（从 1 数）之前先做 at 里登记的事 */
  function framesWith(at: Readonly<Record<number, () => void>> = {}) {
    let count = 0
    return {
      next: async () => {
        count += 1
        at[count]?.()
      },
      count: () => count,
    }
  }

  it('滚动被暂时的视口夹住（页面还没改好页头、画布还高）：之后每帧先让画布跟上容器、再滚到目标，到了就停', async () => {
    const s = settlingView(0)
    const frame = framesWith({ 2: () => s.relayout(300) })
    await expect(restoreDocViewStateWhenReady(s.view, STATE, { nextFrame: frame.next, cancelled: () => false, report: vi.fn() })).resolves.toBe('restored')
    expect(s.view.scroll()).toEqual({ x: 0, y: 240 })
    expect(frame.count()).toBe(2)
    expect(s.calls).toEqual(['select 1-3', 'scroll 0', 'fit', 'scroll 0', 'fit', 'scroll 240'])
  })

  it('已经到了目标：不再等，也不碰画布', async () => {
    const s = settlingView(300)
    const frame = framesWith()
    await expect(restoreDocViewStateWhenReady(s.view, STATE, { nextFrame: frame.next, cancelled: () => false, report: vi.fn() })).resolves.toBe('restored')
    expect(frame.count()).toBe(0)
    expect(s.calls).toEqual(['select 1-3', 'scroll 240'])
  })

  it('这期间用户滚动了（位置不是恢复留下的）：用户接手，停下、不再滚', async () => {
    const s = settlingView(0)
    const frame = framesWith({ 1: () => s.userScroll(50) })
    await expect(restoreDocViewStateWhenReady(s.view, STATE, { nextFrame: frame.next, cancelled: () => false, report: vi.fn() })).resolves.toBe('restored')
    expect(s.view.scroll()).toEqual({ x: 0, y: 50 })
    expect(s.calls).toEqual(['select 1-3', 'scroll 0'])
  })

  it('这期间用户改了选区（点了别处、移了光标）：用户接手，停下', async () => {
    const s = settlingView(0)
    const frame = framesWith({ 1: () => s.userSelect({ start: 0, end: 0 }) })
    await expect(restoreDocViewStateWhenReady(s.view, STATE, { nextFrame: frame.next, cancelled: () => false, report: vi.fn() })).resolves.toBe('restored')
    expect(s.calls).toEqual(['select 1-3', 'scroll 0'])
  })

  it(`目标一直到不了（例如内容变短了）：最多再等 ${VIEWPORT_SETTLE_MAX_FRAMES} 帧，停在最远处，不报告`, async () => {
    const s = settlingView(100)
    const report = vi.fn()
    const frame = framesWith()
    await expect(restoreDocViewStateWhenReady(s.view, STATE, { nextFrame: frame.next, cancelled: () => false, report })).resolves.toBe('restored')
    expect(frame.count()).toBe(VIEWPORT_SETTLE_MAX_FRAMES)
    expect(s.view.scroll()).toEqual({ x: 0, y: 100 })
    expect(report).not.toHaveBeenCalled()
  })

  it('等的时候编辑器销毁了：停下', async () => {
    const s = settlingView(0)
    let disposed = false
    const frame = framesWith({ 1: () => {
      disposed = true
    } })
    await expect(restoreDocViewStateWhenReady(s.view, STATE, { nextFrame: frame.next, cancelled: () => disposed, report: vi.fn() })).resolves.toBe('cancelled')
    expect(s.calls).toEqual(['select 1-3', 'scroll 0'])
  })

  it('恢复时已经意外出错（已报告）：不再等版面稳定，不重复报告', async () => {
    const s = settlingView(0)
    const report = vi.fn()
    const view: DocViewAccess = { ...s.view, select: () => {
      throw new Error('设不上')
    } }
    const frame = framesWith()
    await expect(restoreDocViewStateWhenReady(view, STATE, { nextFrame: frame.next, cancelled: () => false, report })).resolves.toBe('failed')
    expect(frame.count()).toBe(0)
    expect(report).toHaveBeenCalledOnce()
  })

  it('让画布跟上容器时意外出错：报告，停在当时的位置', async () => {
    const s = settlingView(0)
    const failure = new Error('画布不在了')
    const report = vi.fn()
    const view: DocViewAccess = { ...s.view, fitContainer: () => {
      throw failure
    } }
    await expect(restoreDocViewStateWhenReady(view, STATE, { nextFrame: framesWith().next, cancelled: () => false, report })).resolves.toBe('failed')
    expect(view.scroll()).toEqual({ x: 0, y: 0 })
    expect(report.mock.calls[0]?.[0]).toMatchObject({ message: '恢复视图状态时出错（等版面稳定），停在当时的位置', cause: failure })
  })
})
