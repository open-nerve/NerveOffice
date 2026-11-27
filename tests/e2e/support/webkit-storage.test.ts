// macOS WebKit 收尾归档 OPFS 之前打开同源一页的那次导航（DEF-093）：限时，超时或失败时附上服务端与上下文的状态，照样判失败。
// 浏览器边界用假的上下文与页面，不启动真实浏览器；默认的探测在本机起一个 HTTP 服务核对。
import type { AddressInfo } from 'node:net'
import type { ArchivePageContext } from './webkit-storage.ts'
import { createServer } from 'node:http'
import { performance } from 'node:perf_hooks'
import { describe, expect, it, vi } from 'vitest'
import { ARCHIVE_NAVIGATION_TIMEOUT_MS, ARCHIVE_SERVER_PROBE_TIMEOUT_MS, ArchiveProbeTimeout, openArchivePage, probeStatus } from './webkit-storage.ts'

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

async function failureOf(promise: Promise<unknown>): Promise<Error> {
  const reason = await promise.then(() => undefined, (error: unknown) => error)
  expect(reason).toBeInstanceOf(Error)
  return reason as Error
}

/** 本机起一个 HTTP 服务，用完关掉（连同没有回应的连接） */
async function withServer(handler: Parameters<typeof createServer>[1], check: (url: string) => Promise<void>): Promise<void> {
  const server = createServer(handler)
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    await check(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/health/ready`)
  }
  finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
}

describe('openArchivePage：归档之前打开同源一页（DEF-093）', () => {
  it('导航成功：交回新开的这一页，不另向服务端请求', async () => {
    const { page, context } = fakeContext(async () => null)
    const probe = vi.fn()
    expect(await openArchivePage(context, ORIGIN, { probe })).toBe(page)
    expect(page.goto).toHaveBeenCalledWith(READY, { timeout: ARCHIVE_NAVIGATION_TIMEOUT_MS })
    expect(probe).not.toHaveBeenCalled()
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
    const probe = vi.fn(async () => 200)
    const error = await failureOf(openArchivePage(context, ORIGIN, { probe }))
    expect(error.message).toContain(READY)
    expect(error.message).toContain('page.goto: Timeout 30000ms exceeded.')
    expect(error.message).toContain('测试进程请求同一地址得到 200')
    expect(error.message).toContain('上下文里有 1 个页面')
    expect(error.cause).toBe(timeout)
    expect(page.goto).toHaveBeenCalledTimes(1)
    expect(probe).toHaveBeenCalledWith(READY, ARCHIVE_SERVER_PROBE_TIMEOUT_MS)
  })

  it('服务端在时限内也没有回应：写明几秒内没有回应，原错误仍是原因', async () => {
    const failure = new Error('page.goto: Timeout 30000ms exceeded.')
    const { context } = fakeContext(async () => {
      throw failure
    }, 2)
    const probe = vi.fn(async () => {
      throw new ArchiveProbeTimeout(ARCHIVE_SERVER_PROBE_TIMEOUT_MS)
    })
    const error = await failureOf(openArchivePage(context, ORIGIN, { probe }))
    expect(error.message).toContain('测试进程请求同一地址 5 秒内也没有回应')
    expect(error.message).toContain('上下文里有 3 个页面')
    expect(error.cause).toBe(failure)
  })

  it('请求失败（例如连接被拒）：写明错误与错误码，不说成没有回应', async () => {
    const { context } = fakeContext(async () => {
      throw new Error('page.goto: net::ERR_CONNECTION_REFUSED')
    })
    const refused = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:49297'), { code: 'ECONNREFUSED' })
    const error = await failureOf(openArchivePage(context, ORIGIN, { probe: async () => Promise.reject(refused) }))
    expect(error.message).toContain('测试进程请求同一地址失败（connect ECONNREFUSED 127.0.0.1:49297，错误码 ECONNREFUSED）')
    expect(error.message).not.toContain('没有回应')
  })
})

describe('probeStatus：从测试进程请求一次，只取状态码（DEF-093 的诊断）', () => {
  it('交回服务端的状态码，正文丢弃', async () => {
    await withServer((_request, response) => {
      response.writeHead(503)
      response.end('not ready')
    }, async (url) => {
      expect(await probeStatus(url, 1_000)).toBe(503)
    })
  })

  it('服务端接了连接却不回应：到时限以 ArchiveProbeTimeout 失败，不一直等', async () => {
    await withServer(() => {}, async (url) => {
      const started = performance.now()
      const error = await failureOf(probeStatus(url, 200))
      expect(error).toBeInstanceOf(ArchiveProbeTimeout)
      expect(performance.now() - started).toBeLessThan(5_000)
    })
  })
})
