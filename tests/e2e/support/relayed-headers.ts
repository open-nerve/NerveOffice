// 本机中继转发请求头的写法（stalled-response.ts、blip-relay.ts 共用）：中继自己的源换成被测后端的源，保留原站点的同源与 CSRF 检查
import type { IncomingHttpHeaders } from 'node:http'

/** origin 是中继自己的源，upstream 是被测后端；别的源（测试进程直接带的后端源、真正跨站的）原样转发 */
export function relayedHeaders(incoming: IncomingHttpHeaders, origin: string, upstream: URL): IncomingHttpHeaders {
  const headers: IncomingHttpHeaders = { ...incoming, host: upstream.host }
  if (headers.origin === origin)
    headers.origin = upstream.origin
  if (headers.referer?.startsWith(`${origin}/`) === true)
    headers.referer = `${upstream.origin}${headers.referer.slice(origin.length)}`
  return headers
}
