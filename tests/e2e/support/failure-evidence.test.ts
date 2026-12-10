import { afterEach, describe, expect, it, vi } from 'vitest'
import { EVIDENCE_TIMEOUT_MS, evidenceWithin, rethrowWithEvidence } from './failure-evidence.ts'

afterEach(() => {
  vi.useRealTimers()
})

describe('evidenceWithin', () => {
  it('取到时交回证据', async () => {
    await expect(evidenceWithin(async () => ({ keys: 2 }))).resolves.toEqual({ keys: 2 })
  })

  it('取证出错（含同步抛出）时交回错误的说明，不抛出', async () => {
    await expect(evidenceWithin(async () => Promise.reject(new Error('页面已关闭')))).resolves.toEqual({ unavailable: 'Error: 页面已关闭' })
    await expect(evidenceWithin(() => {
      throw new Error('同步')
    })).resolves.toEqual({ unavailable: 'Error: 同步' })
  })

  it('页面卡住：到了时限交回 timeout，之后迟到的结果与错误都丢掉', async () => {
    vi.useFakeTimers()
    let fail: (reason: unknown) => void = () => {}
    const result = evidenceWithin(async () => new Promise((_, reject) => {
      fail = reject
    }))
    await vi.advanceTimersByTimeAsync(EVIDENCE_TIMEOUT_MS - 1)
    let settled = false
    void result.then(() => {
      settled = true
    })
    await vi.advanceTimersByTimeAsync(0)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await expect(result).resolves.toEqual({ unavailable: 'timeout' })
    // 迟到的拒绝已被接住：不会成为未处理的拒绝
    fail(new Error('迟到'))
    await vi.advanceTimersByTimeAsync(0)
  })
})

describe('rethrowWithEvidence', () => {
  const original = new Error('断言：撤销回到操作前')

  it('附上证据，原样抛出原来的错误', async () => {
    const attach = vi.fn(async (_body: string) => {})
    await expect(rethrowWithEvidence(original, { events: ['heartbeat'] }, async () => ({ keys: [] }), attach)).rejects.toBe(original)
    expect(attach).toHaveBeenCalledOnce()
    expect(JSON.parse(attach.mock.calls[0]![0])).toEqual({ events: ['heartbeat'], page: { keys: [] } })
  })

  it('附件写不上：照样抛出原来的错误', async () => {
    await expect(rethrowWithEvidence(original, {}, async () => ({}), async () => Promise.reject(new Error('写附件失败')))).rejects.toBe(original)
  })

  it('页面里取证卡住：到了时限照样附上测试进程里的证据，页面的一份记 timeout，抛出原来的错误', async () => {
    vi.useFakeTimers()
    const attach = vi.fn(async (_body: string) => {})
    const thrown = rethrowWithEvidence(original, { deadline: 1_000 }, async () => new Promise(() => {}), attach)
    const caught = thrown.catch((reason: unknown) => reason)
    await vi.advanceTimersByTimeAsync(EVIDENCE_TIMEOUT_MS)
    expect(await caught).toBe(original)
    expect(JSON.parse(attach.mock.calls[0]![0])).toEqual({ deadline: 1_000, page: { unavailable: 'timeout' } })
  })
})
