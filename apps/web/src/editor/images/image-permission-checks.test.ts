import type { DisplayedImages, ImageCheckPage } from './image-permission-checks.ts'
import { describe, expect, it, vi } from 'vitest'
import { deferred } from '../async-tools.ts'
import { createImagePermissionChecks, IMAGE_PERMISSION_CHECK_MS } from './image-permission-checks.ts'
import { OTHER, SOURCE } from './image-resources.test-support.ts'

const FIRST = { url: 'first' }
const SECOND = { url: 'second' }

function setup() {
  const state = { hidden: false, online: true, allowed: true, displayed: new Map([[SOURCE, FIRST], [OTHER, SECOND]]) as DisplayedImages }
  let timer: { readonly run: () => void, readonly delay: number } | undefined
  let returned: (() => void) | undefined
  const page: ImageCheckPage = {
    hidden: () => state.hidden,
    online: () => state.online,
    onReturn: (listener) => {
      returned = listener
      return () => {
        returned = undefined
      }
    },
    schedule: (run, delay) => {
      const scheduled = { run, delay }
      timer = scheduled
      return () => {
        if (timer === scheduled)
          timer = undefined
      }
    },
  }
  const readable = vi.fn<(sources: readonly string[], signal: AbortSignal) => Promise<ReadonlySet<string>>>(async sources => new Set(sources))
  const revoke = vi.fn()
  const checks = createImagePermissionChecks({ allowed: () => state.allowed, displayed: () => state.displayed, readable, revoke, page })
  return {
    state,
    checks,
    readable,
    revoke,
    /** 到点：只有一个计时器，间隔固定 */
    tick: () => {
      const due = timer
      expect(due?.delay).toBe(IMAGE_PERMISSION_CHECK_MS)
      timer = undefined
      due?.run()
    },
    timing: () => timer !== undefined,
    comeBack: () => returned?.(),
    watching: () => returned !== undefined,
  }
}

/** 很多张图片，与一百张一批分好的样子 */
function manyImages(count: number) {
  const entries = Array.from({ length: count }, (_, index) => [`/api/assets/aaaaaaaa-aaaa-4aaa-8aaa-${String(index).padStart(12, '0')}`, { url: String(index) }] as const)
  const batch = (from: number) => new Map(entries.slice(from, from + 100))
  return { all: new Map(entries), batches: [batch(0), batch(100), batch(200)] as const }
}

/** 让已经有了结果的核对走完 */
const settled = async (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0))

describe('US-M6-14 正在显示的图片还能不能读（DEF-088）', () => {
  it('每 30 秒问一次；都还能读时什么也不动，读不到了的只交出那几张', async () => {
    const h = setup()
    expect(h.readable, '建好时不问：刚读过').not.toHaveBeenCalled()
    h.tick()
    expect(h.readable).toHaveBeenCalledExactlyOnceWith([SOURCE, OTHER], expect.any(AbortSignal))
    await settled()
    expect(h.revoke).not.toHaveBeenCalled()
    h.readable.mockResolvedValueOnce(new Set([OTHER]))
    h.tick()
    await settled()
    expect(h.revoke).toHaveBeenCalledExactlyOnceWith(new Map([[SOURCE, FIRST]]))
  })

  it('隐藏、断网、没有许可、没有图片时不问，照常计时；回到前台、恢复联网时立即问', async () => {
    const h = setup()
    for (const patch of [{ hidden: true }, { online: false }, { allowed: false }, { displayed: new Map() }]) {
      const before = { ...h.state }
      Object.assign(h.state, patch)
      h.tick()
      h.comeBack()
      expect(h.readable, JSON.stringify(patch)).not.toHaveBeenCalled()
      Object.assign(h.state, before)
    }
    h.comeBack()
    expect(h.readable).toHaveBeenCalledTimes(1)
    await settled()
    h.tick()
    expect(h.readable).toHaveBeenCalledTimes(2)
  })

  it('同一时刻至多一次在途：没回来之前到点、回到前台都不再问，回来之后接着', async () => {
    const h = setup()
    const answer = deferred<ReadonlySet<string>>()
    h.readable.mockReturnValueOnce(answer.promise)
    h.tick()
    h.tick()
    h.comeBack()
    expect(h.readable).toHaveBeenCalledTimes(1)
    answer.resolve(new Set())
    await settled()
    expect(h.revoke).toHaveBeenCalledTimes(1)
    h.tick()
    expect(h.readable).toHaveBeenCalledTimes(2)
  })

  it('没有答复（断网、服务端忙、登录失效）不算读不到，下一次再问', async () => {
    const h = setup()
    h.readable.mockRejectedValueOnce(new Error('没问成'))
    h.tick()
    await settled()
    expect(h.revoke).not.toHaveBeenCalled()
    h.readable.mockResolvedValueOnce(new Set())
    h.tick()
    await settled()
    expect(h.revoke).toHaveBeenCalledExactlyOnceWith(h.state.displayed)
  })

  // 服务端一次至多答一百张（Codex 评审 P5P6 的 CX3）
  it('多于一百张时逐批问，哪一批答了当即处理那一批；有一批没问成，不耽误别的批，下一次再问', async () => {
    const h = setup()
    const { all, batches: [first, , last] } = manyImages(250)
    h.state.displayed = all
    const [lastSource, ...restOfLast] = last.keys()
    h.readable.mockResolvedValueOnce(new Set()).mockRejectedValueOnce(new Error('没问成')).mockResolvedValueOnce(new Set(restOfLast))
    h.tick()
    await settled()
    expect(h.readable.mock.calls.map(([sources]) => sources.length)).toEqual([100, 100, 50])
    expect(h.revoke.mock.calls).toEqual([[first], [new Map([[lastSource, last.get(lastSource!)]])]])
    h.tick()
    await settled()
    expect(h.readable, '下一次照常从头问').toHaveBeenCalledTimes(6)
  })

  it('前一批答了、后一批还没回来：前一批读不到的已经清掉；这时许可变了，迟到的后一批不清，剩下的不再问', async () => {
    const h = setup()
    const { all, batches: [first] } = manyImages(250)
    h.state.displayed = all
    const late = deferred<ReadonlySet<string>>()
    h.readable.mockResolvedValueOnce(new Set()).mockReturnValueOnce(late.promise)
    h.tick()
    await settled()
    expect(h.revoke).toHaveBeenCalledExactlyOnceWith(first)
    h.checks.restart()
    late.resolve(new Set())
    await settled()
    expect(h.revoke).toHaveBeenCalledOnce()
    expect(h.readable).toHaveBeenCalledTimes(2)
  })

  it('许可变了、销毁了：在途的作废，迟到的答复不清任何图片；销毁之后不再计时、不再监听', async () => {
    const h = setup()
    const late = deferred<ReadonlySet<string>>()
    h.readable.mockReturnValueOnce(late.promise)
    h.tick()
    const [, signal] = h.readable.mock.calls[0]!
    h.checks.restart()
    expect(signal.aborted).toBe(true)
    late.resolve(new Set())
    await settled()
    expect(h.revoke).not.toHaveBeenCalled()
    h.tick()
    expect(h.readable, '重新计时之后照常问').toHaveBeenCalledTimes(2)
    h.checks.dispose()
    expect(h.readable.mock.calls[1]![1].aborted).toBe(true)
    expect([h.timing(), h.watching()]).toEqual([false, false])
    h.checks.restart()
    expect(h.timing()).toBe(false)
  })
})
