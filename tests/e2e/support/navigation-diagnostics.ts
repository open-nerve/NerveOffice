// E2E 里打开一页的那次导航没完成时的诊断（DEF-093、DEF-094）。导航限时；超时或失败时附上诊断再抛出，照样判失败、不重试：
// - 服务端一侧：测试进程以几秒的时限请求同一地址，回应了没有、状态码或失败的错误码；
// - 浏览器一侧（gotoWithDiagnostics）：这一页主框架的文档请求在 Playwright 里报出的经过（报出没有、回应的状态、失败原因），主框架停在哪个地址，
//   上下文里有几个页面。
// 只用 Playwright 的公开接口与事件（request、response、requestfailed），不记请求头、Cookie 与正文。浏览器里看到的地址只写来源与路径，不带查询与片段；
// 调用方给的目标地址原样写进报错（原错误的调用日志里本来也有完整地址），所以目标地址不得含令牌之类的秘密。
// main 定时 CI #112 里崩溃用例重开浏览器之后的那次导航，服务端已回 200、浏览器既没有回应也没有失败，等满了用例的 300 秒（DEF-094，
// 签名与 DEF-073 吻合，缺协议证据）；这里让同样的卡住约 30 秒就失败，并留下能与之对照的诊断。
import type { Page, Request, Response } from '@playwright/test'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { performance } from 'node:perf_hooks'

/** 打开一页的时限：比用例的时限（崩溃用例 300 秒，WebKit 收尾的用例 240 秒）短得多，卡住时不会等满整条用例 */
export const NAVIGATION_TIMEOUT_MS = 30_000
/** 导航没完成时，从测试进程请求同一地址、看服务端是否回应的时限（空闲这么久就算没有回应） */
export const SERVER_PROBE_TIMEOUT_MS = 5_000
/**
 * 探测请求带的请求标识（X-Request-Id）：服务端日志里记作 clientRequestId，与浏览器发的同一地址的请求分得开
 * （#112 的结论之一“之后服务端没收到任何请求”就是靠这份日志得出的）。写法要合服务端的要求（apps/api 的 logging/request-id.ts）
 */
export const PROBE_REQUEST_ID = 'e2e-navigation-probe'
/** 错误里最多列出几次文档请求 */
const LISTED_REQUESTS = 5
/** 地址最多写多长（data: 之类的地址可能很长） */
const ADDRESS_MAX_CHARS = 120

/** 从测试进程请求一次、交回状态码（测试替身可换掉） */
export type ServerProbe = (url: string, timeoutMs: number) => Promise<number>

/** 探测在时限内没有回应 */
export class ServerProbeTimeout extends Error {
  readonly timeoutMs: number

  constructor(timeoutMs: number) {
    super(`${timeoutMs} 毫秒内没有回应`)
    this.name = 'ServerProbeTimeout'
    this.timeoutMs = timeoutMs
  }
}

/**
 * 从测试进程请求一次，只取状态码、丢弃正文；时限内没有回应时以 ServerProbeTimeout 失败。带 PROBE_REQUEST_ID，服务端日志里认得出。
 * HTTPS 不校验证书：只会是测试 Compose 的 Caddy 自签名证书，与既有容器请求夹具相同
 */
export async function probeStatus(url: string, timeoutMs: number): Promise<number> {
  const target = new URL(url)
  return new Promise((resolve, reject) => {
    const request = (target.protocol === 'https:' ? httpsRequest : httpRequest)(target, { rejectUnauthorized: false, headers: { 'x-request-id': PROBE_REQUEST_ID } }, (response) => {
      response.resume()
      resolve(response.statusCode ?? 0)
    })
    request.setTimeout(timeoutMs, () => request.destroy(new ServerProbeTimeout(timeoutMs)))
    request.on('error', reject)
    request.end()
  })
}

/** 错误的第一行 */
export function firstLine(error: unknown): string {
  return error instanceof Error ? (error.message.split('\n')[0] ?? error.name) : String(error)
}

/** 错误的第一行，有错误码（连接被拒、重置、证书等）时一并写出 */
function describeFailure(error: unknown): string {
  const code: unknown = error instanceof Error ? Reflect.get(error, 'code') : undefined
  return typeof code === 'string' ? `${firstLine(error)}，错误码 ${code}` : firstLine(error)
}

/** 服务端一侧的结果：回应的状态码（没有回应或失败时没有）与写成一句的说明 */
interface ServerOutcome {
  readonly status?: number
  readonly text: string
}

async function askServer(url: string, probe: ServerProbe = probeStatus): Promise<ServerOutcome> {
  try {
    const status = await probe(url, SERVER_PROBE_TIMEOUT_MS)
    return { status, text: `测试进程请求同一地址得到 ${status}` }
  }
  catch (error) {
    return {
      text: error instanceof ServerProbeTimeout
        ? `测试进程请求同一地址 ${error.timeoutMs / 1000} 秒内也没有回应`
        : `测试进程请求同一地址失败（${describeFailure(error)}）`,
    }
  }
}

/** 服务端一侧：测试进程以 SERVER_PROBE_TIMEOUT_MS 的时限请求同一地址，结果写成一句（回应的状态码、几秒内也没有回应，或失败的错误与错误码） */
export async function describeServer(url: string, probe?: ServerProbe): Promise<string> {
  return (await askServer(url, probe)).text
}

/** 打开一页用到的页面接口（测试替身只实现这些） */
export type NavigablePage = Pick<Page, 'goto' | 'on' | 'off' | 'mainFrame' | 'context'>

/** 要打开的一页 */
export interface NavigationTarget {
  /** 相对被测来源的路径（可带查询）。与 origin 拼成绝对地址，浏览器打开与测试进程探测都用它；原样写进报错，不得含令牌之类的秘密 */
  readonly path: string
  /** 被测的来源（baseURL） */
  readonly origin: string
  /** 这一步在做什么，写在错误的开头，例如“第 6 次重开之后打开探针页” */
  readonly purpose: string
}

export interface GotoDiagnosticsOptions {
  /** 测试替身用；默认是 probeStatus */
  readonly probe?: ServerProbe
  /** 打开一页的时限；默认是 NAVIGATION_TIMEOUT_MS */
  readonly timeoutMs?: number
}

/**
 * 没有完成的是哪一种：
 * - stuck：文档请求发出去了，没有回应也没有失败，主框架还停在 about:blank，而测试进程此刻请求同一地址得到 200。WebKit 在换进程时取消了
 *   这次打开就是这个样子（DEF-073、UR-035）；
 * - failed：浏览器报出了明确的失败（连不上、被拦下等）；
 * - other：别的，例如服务端也没有回应
 */
export type IncompleteNavigation = 'stuck' | 'failed' | 'other'

/** 打开一页没有完成：说明里有服务端与浏览器两侧的经过，原错误在 cause 里 */
export class NavigationError extends Error {
  readonly kind: IncompleteNavigation

  constructor(message: string, kind: IncompleteNavigation, cause: unknown) {
    super(message, { cause })
    this.name = 'NavigationError'
    this.kind = kind
  }
}

/** 一次文档请求在 Playwright 里报出的经过：报出的时刻从开始导航算起（测试进程收到 request 事件的时刻） */
interface DocumentRequest {
  readonly address: string
  readonly reportedAfterMs: number
  status?: number
  failure?: string
}

/** 地址只写来源与路径（about:blank 之类没有来源的写协议与路径），不带查询与片段；读不出时如实写明 */
function addressOf(url: string): string {
  let address: string
  try {
    const parsed = new URL(url)
    address = parsed.origin === 'null' ? `${parsed.protocol}${parsed.pathname}` : `${parsed.origin}${parsed.pathname}`
  }
  catch {
    return '（地址读不出）'
  }
  return address.length > ADDRESS_MAX_CHARS ? `${address.slice(0, ADDRESS_MAX_CHARS)}…` : address
}

/** 主框架的导航请求（文档请求）。取框架只在请求没有框架时抛出（例如 Service Worker 的请求，正常到不了页面的事件），防御地不算 */
function isDocumentRequest(request: Request): boolean {
  if (!request.isNavigationRequest())
    return false
  try {
    return request.frame().parentFrame() === null
  }
  catch {
    return false
  }
}

function describeRequest(record: DocumentRequest): string {
  const outcomes = [
    ...(record.status === undefined ? [] : [`得到 ${record.status}`]),
    ...(record.failure === undefined ? [] : [`失败（${record.failure}）`]),
  ]
  return `${record.address}（开始导航后 ${record.reportedAfterMs} ms 报出）${outcomes.length === 0 ? '没有回应，也没有失败' : outcomes.join('，之后')}`
}

/** 浏览器一侧的文档请求：写的是 Playwright 报出的事件，没收到时不说成浏览器没发 */
function describeRequests(records: readonly DocumentRequest[], unlisted: number): string {
  if (records.length === 0)
    return '没有收到这一页主框架的文档请求事件'
  return `浏览器里的文档请求：${records.map(describeRequest).join('；')}${unlisted > 0 ? `；另有 ${unlisted} 次没有列出` : ''}`
}

/** 主框架现在的地址（只在提交时更新：about:blank 说明没有提交）。读的是 Playwright 客户端的记录，正常不会抛，防御地写明读不出 */
function mainFrameAddress(page: NavigablePage): string {
  try {
    return addressOf(page.mainFrame().url())
  }
  catch {
    return '（读不出）'
  }
}

/** 是哪一种没有完成（见 IncompleteNavigation）；records 与 address 是失败那一刻的样子 */
function kindOf(records: readonly DocumentRequest[], address: string, server: ServerOutcome, error: unknown): IncompleteNavigation {
  // Playwright 到时限时抛的是 TimeoutError（公开的类型，名字就是它）
  const timedOut = error instanceof Error && error.name === 'TimeoutError'
  if (!timedOut || records.some(record => record.failure !== undefined))
    return 'failed'
  const unanswered = records.length > 0 && records.every(record => record.status === undefined)
  return unanswered && address === 'about:blank' && server.status === 200 ? 'stuck' : 'other'
}

/** 上下文里的页面数（同上，正常不会抛） */
function pageCount(page: NavigablePage): string {
  try {
    return `${page.context().pages().length} 个页面`
  }
  catch {
    return '（页面数读不出）'
  }
}

/**
 * 限时（NAVIGATION_TIMEOUT_MS）打开一页。目标先拼成绝对地址，浏览器打开与服务端探测用同一个。
 * 没完成时先定下浏览器一侧（文档请求的经过、主框架的地址、页面数），撤掉监听，再探测服务端，附上这些以新的错误抛出（原错误作原因）；
 * 照样判失败、不重试。成功时同样撤掉监听
 */
export async function gotoWithDiagnostics(page: NavigablePage, target: NavigationTarget, options: GotoDiagnosticsOptions = {}): Promise<void> {
  const url = new URL(target.path, target.origin).href
  const started = performance.now()
  const records: DocumentRequest[] = []
  const byRequest = new Map<Request, DocumentRequest>()
  let unlisted = 0
  const onRequest = (request: Request): void => {
    if (!isDocumentRequest(request))
      return
    if (records.length >= LISTED_REQUESTS) {
      unlisted += 1
      return
    }
    const record: DocumentRequest = { address: addressOf(request.url()), reportedAfterMs: Math.round(performance.now() - started) }
    records.push(record)
    byRequest.set(request, record)
  }
  const onResponse = (response: Response): void => {
    const record = byRequest.get(response.request())
    if (record !== undefined)
      record.status = response.status()
  }
  const onRequestFailed = (request: Request): void => {
    const record = byRequest.get(request)
    if (record !== undefined)
      record.failure = request.failure()?.errorText ?? '原因不明'
  }
  let attached = true
  const detach = (): void => {
    if (!attached)
      return
    attached = false
    page.off('request', onRequest)
    page.off('response', onResponse)
    page.off('requestfailed', onRequestFailed)
  }
  page.on('request', onRequest)
  page.on('response', onResponse)
  page.on('requestfailed', onRequestFailed)
  try {
    await page.goto(url, { timeout: options.timeoutMs ?? NAVIGATION_TIMEOUT_MS })
  }
  catch (error) {
    // 先同步定下浏览器一侧再撤监听：探测服务端的几秒里迟到的事件与提交不改写失败那一刻的样子
    const address = mainFrameAddress(page)
    const browser = `${describeRequests(records, unlisted)}；主框架在 ${address}；上下文里有 ${pageCount(page)}`
    const reported = records.map(record => ({ ...record }))
    detach()
    const server = await askServer(url, options.probe)
    throw new NavigationError(`${target.purpose}：打开 ${url} 没有完成（${firstLine(error)}）；${server.text}；${browser}`, kindOf(reported, address, server, error), error)
  }
  finally {
    detach()
  }
}
