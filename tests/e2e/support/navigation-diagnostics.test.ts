// E2E 里打开一页的那次导航没完成时的诊断（DEF-093、DEF-094）：限时，超时或失败时附上服务端是否回应、浏览器里文档请求的经过、主框架的地址与页面数，
// 照样判失败、不重试。浏览器边界用假的页面，不启动真实浏览器；默认的探测在本机起一个 HTTP 服务核对。
import type { AddressInfo } from 'node:net'
import type { NavigablePage, NavigationTarget, ServerProbe } from './navigation-diagnostics.ts'
import { EventEmitter } from 'node:events'
import { createServer } from 'node:http'
import { performance } from 'node:perf_hooks'
import { describe, expect, it, vi } from 'vitest'
import { gotoWithDiagnostics, NAVIGATION_TIMEOUT_MS, NavigationError, PROBE_REQUEST_ID, probeStatus, SERVER_PROBE_TIMEOUT_MS, ServerProbeTimeout } from './navigation-diagnostics.ts'

const ORIGIN = 'http://127.0.0.1:49297'
const PROBE_PATH = '/editor.html?crashProbe&outboxProbe'
const PROBE_URL = `${ORIGIN}${PROBE_PATH}`
const TARGET: NavigationTarget = { path: PROBE_PATH, origin: ORIGIN, purpose: '第 6 次重开之后打开探针页' }
const TIMEOUT_MESSAGE = 'page.goto: Timeout 30000ms exceeded.'

const LISTENED = ['request', 'response', 'requestfailed'] as const

/** 假的请求：默认是主框架的导航请求 */
function fakeRequest(url: string, options: { navigation?: boolean, childFrame?: boolean, failure?: string } = {}) {
  return {
    isNavigationRequest: () => options.navigation ?? true,
    frame: () => ({ parentFrame: () => (options.childFrame === true ? {} : null) }),
    url: () => url,
    failure: () => (options.failure === undefined ? null : { errorText: options.failure }),
  }
}

type FakeRequest = ReturnType<typeof fakeRequest>

function fakeResponse(request: FakeRequest, status: number) {
  return { request: () => request, status: () => status }
}

type Emit = (event: (typeof LISTENED)[number], value: unknown) => void

/** 假的页面：goto 里按需发出 request、response、requestfailed 事件，再成功或失败；主框架的地址可以中途改 */
function fakePage(goto: (emit: Emit) => Promise<unknown>, options: { mainFrameUrl?: string, pages?: number } = {}) {
  const events = new EventEmitter()
  let mainFrameUrl = options.mainFrameUrl ?? 'about:blank'
  const page = {
    goto: vi.fn<(url: string, options: { timeout: number }) => Promise<unknown>>(async () => goto((event, value) => events.emit(event, value))),
    on: vi.fn((event: string, listener: (value: unknown) => void) => {
      events.on(event, listener)
      return page
    }),
    off: vi.fn((event: string, listener: (value: unknown) => void) => {
      events.off(event, listener)
      return page
    }),
    mainFrame: () => ({ url: () => mainFrameUrl }),
    context: () => ({ pages: () => Array.from({ length: options.pages ?? 1 }, () => ({})) }),
  }
  const listeners = (): number => LISTENED.reduce((sum, event) => sum + events.listenerCount(event), 0)
  const commitTo = (url: string): void => {
    mainFrameUrl = url
  }
  return { page, events, listeners, commitTo, navigable: page as unknown as NavigablePage }
}

async function failureOf(promise: Promise<unknown>): Promise<Error> {
  const reason = await promise.then(() => undefined, (error: unknown) => error)
  expect(reason).toBeInstanceOf(Error)
  return reason as Error
}

async function timeoutAfter(emit: Emit, ...events: ReadonlyArray<readonly [(typeof LISTENED)[number], unknown]>): Promise<never> {
  for (const [event, value] of events)
    emit(event, value)
  throw new Error(TIMEOUT_MESSAGE)
}

describe('gotoWithDiagnostics：限时打开一页，没完成时附上诊断再判失败（DEF-094）', () => {
  it('导航成功：按时限打开一次（地址由被测来源拼成绝对地址），不另向服务端请求，监听都已撤掉', async () => {
    const { page, listeners, navigable } = fakePage(async () => null)
    const probe = vi.fn<ServerProbe>()
    await gotoWithDiagnostics(navigable, TARGET, { probe })
    expect(page.goto).toHaveBeenCalledExactlyOnceWith(PROBE_URL, { timeout: NAVIGATION_TIMEOUT_MS })
    expect(probe).not.toHaveBeenCalled()
    expect(listeners()).toBe(0)
  })

  it('时限：打开一页 30 秒，比崩溃用例的 300 秒短得多；服务端探测 5 秒', () => {
    expect(NAVIGATION_TIMEOUT_MS).toBe(30_000)
    expect(SERVER_PROBE_TIMEOUT_MS).toBe(5_000)
  })

  it('文档请求报出了却没有回应（#112 的样子）：写明这一步、原错误、服务端的回应、请求的经过、主框架与页面数；原错误作原因，不重试', async () => {
    const request = fakeRequest(PROBE_URL)
    const timeout = new Error(TIMEOUT_MESSAGE)
    const { page, listeners, navigable } = fakePage(async (emit) => {
      emit('request', request)
      throw timeout
    })
    const probe = vi.fn<ServerProbe>(async () => 200)
    const error = await failureOf(gotoWithDiagnostics(navigable, TARGET, { probe }))
    expect(error.message).toContain(`第 6 次重开之后打开探针页：打开 ${PROBE_URL} 没有完成（${TIMEOUT_MESSAGE}）`)
    expect(error.message).toContain('测试进程请求同一地址得到 200')
    expect(error.message).toMatch(/浏览器里的文档请求：http:\/\/127\.0\.0\.1:49297\/editor\.html（开始导航后 \d+ ms 报出）没有回应，也没有失败/)
    expect(error.message).toContain('主框架在 about:blank')
    expect(error.message).toContain('上下文里有 1 个页面')
    expect(error.cause).toBe(timeout)
    expect(page.goto).toHaveBeenCalledTimes(1)
    expect(probe).toHaveBeenCalledExactlyOnceWith(PROBE_URL, SERVER_PROBE_TIMEOUT_MS)
    expect(listeners()).toBe(0)
  })

  it('文档请求有回应或失败：照实写出状态码或失败原因', async () => {
    const answered = fakeRequest(`${ORIGIN}/editor.html`)
    const withResponse = fakePage(async emit => timeoutAfter(emit, ['request', answered], ['response', fakeResponse(answered, 200)]))
    expect((await failureOf(gotoWithDiagnostics(withResponse.navigable, TARGET, { probe: async () => 200 }))).message).toMatch(/editor\.html（开始导航后 \d+ ms 报出）得到 200；/)

    const failed = fakeRequest(`${ORIGIN}/editor.html`, { failure: 'net::ERR_ABORTED' })
    const withFailure = fakePage(async emit => timeoutAfter(emit, ['request', failed], ['requestfailed', failed]))
    expect((await failureOf(gotoWithDiagnostics(withFailure.navigable, TARGET, { probe: async () => 200 }))).message).toMatch(/editor\.html（开始导航后 \d+ ms 报出）失败（net::ERR_ABORTED）；/)

    const both = fakeRequest(`${ORIGIN}/editor.html`, { failure: 'net::ERR_ABORTED' })
    const withBoth = fakePage(async emit => timeoutAfter(emit, ['request', both], ['response', fakeResponse(both, 200)], ['requestfailed', both]))
    expect((await failureOf(gotoWithDiagnostics(withBoth.navigable, TARGET, { probe: async () => 200 }))).message).toMatch(/editor\.html（开始导航后 \d+ ms 报出）得到 200，之后失败（net::ERR_ABORTED）；/)
  })

  it('回应按请求配对：重定向的两次文档请求各记各的，别的请求的回应不算', async () => {
    const first = fakeRequest(`${ORIGIN}/editor.html`)
    const redirected = fakeRequest(`${ORIGIN}/login`)
    const script = fakeRequest(`${ORIGIN}/assets/app.js`, { navigation: false })
    const { navigable } = fakePage(async emit => timeoutAfter(
      emit,
      ['request', first],
      ['response', fakeResponse(first, 302)],
      ['request', redirected],
      ['request', script],
      ['response', fakeResponse(script, 404)],
    ))
    const error = await failureOf(gotoWithDiagnostics(navigable, TARGET, { probe: async () => 200 }))
    expect(error.message).toMatch(/editor\.html（开始导航后 \d+ ms 报出）得到 302；http:\/\/127\.0\.0\.1:49297\/login（开始导航后 \d+ ms 报出）没有回应，也没有失败；主框架在/)
    expect(error.message).not.toContain('404')
    expect(error.message).not.toContain('app.js')
  })

  it('没有收到文档请求的事件：如实写明（写的是观察到的，不说成浏览器没发）；脚本请求与子框架的导航不算', async () => {
    const none = fakePage(async emit => timeoutAfter(emit))
    expect((await failureOf(gotoWithDiagnostics(none.navigable, TARGET, { probe: async () => 200 }))).message).toContain('；没有收到这一页主框架的文档请求事件；')

    const others = fakePage(async emit => timeoutAfter(emit, ['request', fakeRequest(`${ORIGIN}/assets/app.js`, { navigation: false })], ['request', fakeRequest(`${ORIGIN}/frame.html`, { childFrame: true })]))
    expect((await failureOf(gotoWithDiagnostics(others.navigable, TARGET, { probe: async () => 200 }))).message).toContain('；没有收到这一页主框架的文档请求事件；')
  })

  it('浏览器里看到的地址不带查询与片段：主框架与文档请求都只写来源与路径', async () => {
    const request = fakeRequest(`${ORIGIN}/editor.html?token=secret#part`)
    const { navigable } = fakePage(async emit => timeoutAfter(emit, ['request', request]), { mainFrameUrl: `${ORIGIN}/editor.html?token=secret#part`, pages: 3 })
    const error = await failureOf(gotoWithDiagnostics(navigable, TARGET, { probe: async () => 200 }))
    expect(error.message).toContain('主框架在 http://127.0.0.1:49297/editor.html；上下文里有 3 个页面')
    expect(error.message).toMatch(/浏览器里的文档请求：http:\/\/127\.0\.0\.1:49297\/editor\.html（/)
    expect(error.message).not.toContain('secret')
    expect(error.message).not.toContain('#part')
  })

  it('最多列出 5 次文档请求，其余写出次数', async () => {
    const requests = Array.from({ length: 7 }, (_, index) => ['request', fakeRequest(`${ORIGIN}/r${index}`)] as const)
    const { navigable } = fakePage(async emit => timeoutAfter(emit, ...requests))
    const error = await failureOf(gotoWithDiagnostics(navigable, TARGET, { probe: async () => 200 }))
    expect(error.message).toContain('/r4（')
    expect(error.message).not.toContain('/r5（')
    expect(error.message).toContain('另有 2 次没有列出')
  })

  it('浏览器一侧在失败的那一刻定下：探测服务端期间迟到的回应、主框架的提交都不改写', async () => {
    const request = fakeRequest(`${ORIGIN}/editor.html`)
    const { events, commitTo, navigable } = fakePage(async emit => timeoutAfter(emit, ['request', request]))
    const probe = vi.fn<ServerProbe>(async () => {
      events.emit('response', fakeResponse(request, 200))
      commitTo(`${ORIGIN}/editor.html`)
      return 200
    })
    const error = await failureOf(gotoWithDiagnostics(navigable, TARGET, { probe }))
    expect(error.message).toContain('没有回应，也没有失败')
    expect(error.message).not.toMatch(/editor\.html（开始导航后 \d+ ms 报出）得到/)
    expect(error.message).toContain('主框架在 about:blank')
  })

  it('服务端在时限内也没有回应、或请求失败：分别写明，不混为一谈', async () => {
    const silent = fakePage(async emit => timeoutAfter(emit))
    const timedOut = await failureOf(gotoWithDiagnostics(silent.navigable, TARGET, { probe: async () => Promise.reject(new ServerProbeTimeout(SERVER_PROBE_TIMEOUT_MS)) }))
    expect(timedOut.message).toContain('测试进程请求同一地址 5 秒内也没有回应')

    const refused = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:49297'), { code: 'ECONNREFUSED' })
    const down = fakePage(async emit => timeoutAfter(emit))
    const failed = await failureOf(gotoWithDiagnostics(down.navigable, TARGET, { probe: async () => Promise.reject(refused) }))
    expect(failed.message).toContain('测试进程请求同一地址失败（connect ECONNREFUSED 127.0.0.1:49297，错误码 ECONNREFUSED）')
    expect(failed.message).not.toContain('同一地址 5 秒内也没有回应')
  })
})

describe('没有完成的是哪一种（DEF-073 的夹具按它决定要不要再打开一次）', () => {
  const timedOut = () => Object.assign(new Error(TIMEOUT_MESSAGE), { name: 'TimeoutError' })
  const kindOf = async (goto: (emit: Emit) => Promise<unknown>, status: number, mainFrameUrl?: string) => {
    const error = await failureOf(gotoWithDiagnostics(fakePage(goto, { mainFrameUrl }).navigable, TARGET, { probe: async () => status, timeoutMs: 1_000 }))
    expect(error).toBeInstanceOf(NavigationError)
    return (error as NavigationError).kind
  }
  const requested = async (emit: Emit, ...events: ReadonlyArray<readonly [(typeof LISTENED)[number], unknown]>): Promise<never> => {
    for (const [event, value] of events)
      emit(event, value)
    throw timedOut()
  }

  it('请求发出去了，没有回应也没有失败，停在 about:blank，服务端此刻回 200：卡住', async () => {
    expect(await kindOf(async emit => requested(emit, ['request', fakeRequest(PROBE_URL)]), 200)).toBe('stuck')
  })

  it('浏览器报出失败、或者不是到时限：明确的失败', async () => {
    const failed = fakeRequest(PROBE_URL, { failure: 'net::ERR_ABORTED' })
    expect(await kindOf(async emit => requested(emit, ['request', failed], ['requestfailed', failed]), 200)).toBe('failed')
    expect(await kindOf(async () => Promise.reject(new Error('page.goto: Could not connect to server')), 200)).toBe('failed')
  })

  it('服务端没有回 200、已经有了回应、没有收到请求、页面不在 about:blank：都不算卡住', async () => {
    const request = fakeRequest(PROBE_URL)
    const sent = ['request', request] as const
    expect(await kindOf(async emit => requested(emit, sent), 503)).toBe('other')
    expect(await kindOf(async emit => requested(emit, sent, ['response', fakeResponse(request, 200)]), 200)).toBe('other')
    expect(await kindOf(async emit => requested(emit), 200)).toBe('other')
    expect(await kindOf(async emit => requested(emit, sent), 200, `${ORIGIN}/login`)).toBe('other')
  })
})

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

describe('probeStatus：从测试进程请求一次，只取状态码（DEF-093 的诊断）', () => {
  it('交回服务端的状态码，正文丢弃', async () => {
    await withServer((_request, response) => {
      response.writeHead(503)
      response.end('not ready')
    }, async (url) => {
      expect(await probeStatus(url, 1_000)).toBe(503)
    })
  })

  it('服务端接了连接却不回应：到时限以 ServerProbeTimeout 失败，不一直等', async () => {
    await withServer(() => {}, async (url) => {
      const started = performance.now()
      const error = await failureOf(probeStatus(url, 200))
      expect(error).toBeInstanceOf(ServerProbeTimeout)
      expect(performance.now() - started).toBeLessThan(5_000)
    })
  })

  it('带上固定的请求标识：服务端日志里记作 clientRequestId，与浏览器的请求分得开（DEF-094）', async () => {
    let seen: string | string[] | undefined
    await withServer((request, response) => {
      seen = request.headers['x-request-id']
      response.writeHead(200)
      response.end()
    }, async (url) => {
      expect(await probeStatus(url, 1_000)).toBe(200)
    })
    expect(seen).toBe(PROBE_REQUEST_ID)
    // 服务端只认这种写法的请求标识（apps/api 的 logging/request-id.ts）
    expect(PROBE_REQUEST_ID).toMatch(/^[\w.:-]{1,128}$/)
  })
})
