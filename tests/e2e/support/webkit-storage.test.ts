// macOS WebKit 收尾归档 OPFS 之前打开同源一页的那次导航（DEF-093）：限时，超时或失败时附上服务端与上下文的状态，照样判失败。
// 浏览器边界用假的上下文与页面，不启动真实浏览器。
import type { ArchivePageContext } from './webkit-storage.ts'
import { describe, expect, it, vi } from 'vitest'
import { ARCHIVE_NAVIGATION_TIMEOUT_MS, ARCHIVE_SERVER_PROBE_TIMEOUT_MS, openArchivePage } from './webkit-storage.ts'

const ORIGIN = 'http://127.0.0.1:49297'
const READY = `${ORIGIN}/api/health/ready`

function fakeContext(goto: (url: string, options: { timeout: number }) => Promise<unknown>, otherPages = 0) {
  const page = { goto: vi.fn(goto) }
  const context = {
    newPage: vi.fn(async () => page),
    pages: () => [...Array.from({ length: otherPages }, () => ({})), page],
  }
  return { page, context: context as unknown as ArchivePageContext }
}

describe('openArchivePage：归档之前打开同源一页（DEF-093）', () => {
  it('导航成功：交回新开的这一页，不另向服务端请求', async () => {
    const { page, context } = fakeContext(async () => null)
    const fetch = vi.fn()
    expect(await openArchivePage(context, ORIGIN, { fetch })).toBe(page)
    expect(page.goto).toHaveBeenCalledWith(READY, { timeout: ARCHIVE_NAVIGATION_TIMEOUT_MS })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('导航有时限：30 秒，比用例的 240 秒短得多，卡住时不会等满整条用例', () => {
    expect(ARCHIVE_NAVIGATION_TIMEOUT_MS).toBe(30_000)
    expect(ARCHIVE_SERVER_PROBE_TIMEOUT_MS).toBe(5_000)
  })

  it('导航超时而服务端照常回应：错误写明服务端的状态码与页面数，原错误作为原因，不重试', async () => {
    const timeout = new Error('page.goto: Timeout 30000ms exceeded.')
    const { page, context } = fakeContext(async () => {
      throw timeout
    })
    const fetch = vi.fn(async (_url: string, init: { signal: AbortSignal }) => {
      expect(init.signal).toBeInstanceOf(AbortSignal)
      return { status: 200 }
    })
    const error = await openArchivePage(context, ORIGIN, { fetch }).then(() => undefined, (reason: unknown) => reason)
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toContain(READY)
    expect((error as Error).message).toContain('page.goto: Timeout 30000ms exceeded.')
    expect((error as Error).message).toContain('测试进程请求同一地址得到 200')
    expect((error as Error).message).toContain('上下文里有 1 个页面')
    expect((error as Error).cause).toBe(timeout)
    expect(page.goto).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledWith(READY, expect.anything())
  })

  it('服务端也没有回应：如实写明，原错误仍是原因', async () => {
    const failure = new Error('page.goto: Timeout 30000ms exceeded.')
    const { context } = fakeContext(async () => {
      throw failure
    }, 2)
    const fetch = vi.fn(async () => {
      throw new Error('The operation was aborted due to timeout')
    })
    const error = await openArchivePage(context, ORIGIN, { fetch }).then(() => undefined, (reason: unknown) => reason)
    expect((error as Error).message).toContain('测试进程请求同一地址也没有回应（The operation was aborted due to timeout）')
    expect((error as Error).message).toContain('上下文里有 3 个页面')
    expect((error as Error).cause).toBe(failure)
  })
})
