// 真的掐断连接的中继（M6-P3 S9）：页面经它访问真实后端；闪断期间，命中的请求一到就断开 TCP 连接，浏览器得到的是网络错误，没有 HTTP 状态。
// 与 Playwright 的模拟离线不同：不改 navigator.onLine，没命中的请求照常。
// 中继自己的源映射到被测后端的源，保留原站点的同源与 CSRF 检查；只记掐断的路径，不记请求头与正文。
import type { AddressInfo } from 'node:net'
import { createServer, request } from 'node:http'
import { e2eOrigin } from './environment.ts'
import { relayedHeaders } from './relayed-headers.ts'

export interface BlipRelay {
  readonly origin: string
  /** 开始闪断：之后路径命中 matches 的请求一律掐断 */
  readonly blip: (matches: (path: string) => boolean) => void
  /** 恢复：之后的请求照常转发 */
  readonly recover: () => void
  /** 到现在掐断过的路径（按先后，同一路径重试几次就有几条） */
  readonly dropped: () => readonly string[]
  readonly close: () => Promise<void>
}

export async function startBlipRelay(): Promise<BlipRelay> {
  const upstream = new URL(e2eOrigin())
  if (upstream.protocol !== 'http:')
    throw new Error('掐断连接的中继只用于本机 HTTP 测试构建')
  let origin = ''
  let matches: ((path: string) => boolean) | undefined
  const dropped: string[] = []
  const server = createServer((incoming, response) => {
    const target = new URL(incoming.url ?? '/', upstream)
    if (matches?.(target.pathname) === true) {
      dropped.push(target.pathname)
      incoming.socket.destroy()
      return
    }
    const sent = request(target, { method: incoming.method, headers: relayedHeaders(incoming.headers, origin, upstream) }, (answer) => {
      response.writeHead(answer.statusCode ?? 502, answer.headers)
      answer.pipe(response)
    })
    sent.on('error', error => response.destroy(error))
    response.on('close', () => sent.destroy())
    incoming.on('error', error => sent.destroy(error))
    incoming.pipe(sent)
  })
  server.on('clientError', (_error, socket) => socket.destroy())
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return {
    origin,
    blip: (next) => {
      matches = next
    },
    recover: () => {
      matches = undefined
    },
    dropped: () => [...dropped],
    close: async () => new Promise<void>((resolve) => {
      server.closeAllConnections()
      server.close(() => resolve())
    }),
  }
}
