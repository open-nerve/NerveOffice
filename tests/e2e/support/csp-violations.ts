// E2E 断言“页面里没有 CSP 违规”时，哪一种报告是浏览器的误报、不是页面做错了什么。每个用例都由夹具断言（fixtures.ts 的 cspViolations）；
// 与页面错误的排除（page-errors.ts）同一个做法：条件写死、严格匹配，排除掉的另记一份（ignored）。
// 排除的写法由 csp-violations.test.ts 核对，真实浏览器里的对照在 specs/security/csp.spec.ts

export interface CspViolation {
  /** 违反的指令，例如 script-src、connect-src */
  readonly directive: string
  readonly blockedUri: string
  /** 发生违规的页面 */
  readonly documentUri: string
  readonly sourceFile: string
  readonly line: number
  readonly sample: string
}

/**
 * 上一份文档离开途中（pagehide 起）才开始加载的 blob 图片：WebKit 把这时的图片请求改走“离开页面也发得出去”的通道，按 connect-src 而不是
 * img-src 检查（策略里 img-src 许 blob:、connect-src 不许），每张图报一条没有出处的违规，还送到了接着打开的新文档上，地址写的也是新文档的。
 * 图片的字节碰巧在离开的那一刻读完就会这样（2026-12-27 main 的 CI #130，退出编辑之后立刻刷新）。那张图反正不会再显示，对人没有影响。
 * 浏览器自己把这样的请求记成 ping、没有完成；页面还在时加载的图片是 image，页面自己取的是 fetch 或 xhr
 */
export function isLeavingImageRequest(url: string, resourceType: string): boolean {
  return resourceType === 'ping' && url.startsWith('blob:')
}

/** 离开途中的图片报出来的样子：指令是 connect-src、被拦的是 blob、说不出是哪一行。页面自己取 blob 地址，三个浏览器都写得出行号 */
function looksLikeLeavingImage(violation: CspViolation): boolean {
  return violation.directive === 'connect-src'
    && violation.blockedUri === 'blob'
    && violation.sourceFile === ''
    && violation.line === 0
}

export interface SortedViolations {
  readonly violations: readonly CspViolation[]
  /** 离开途中的图片的误报 */
  readonly notices: readonly CspViolation[]
}

/**
 * 把收到的违规分成两份。leavingImages 是浏览器记下的、没有完成的离开途中的图片有几张（isLeavingImageRequest）：样子相符的违规，一张图抵一条，
 * 多出来的照算。不按新文档载入到哪一步判断：网络进程何时答复看机器快慢（CI #132 过了 21 毫秒，新文档的第一个脚本已经从缓存载入）。
 * 误报比夹具的监听还早时收不到，剩下的图片没有对应的一条，不抵别的
 */
export function sortViolations(reported: readonly CspViolation[], leavingImages: number): SortedViolations {
  const violations: CspViolation[] = []
  const notices: CspViolation[] = []
  for (const violation of reported) {
    if (looksLikeLeavingImage(violation) && notices.length < leavingImages)
      notices.push(violation)
    else
      violations.push(violation)
  }
  return { violations, notices }
}
