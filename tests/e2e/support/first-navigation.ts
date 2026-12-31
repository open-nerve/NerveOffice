// WebKit 的一处缺陷（DEF-073、UR-035）：新页面第一次打开带 Cross-Origin-Opener-Policy 的地址时要换一个进程，几百次里有一回在交接的时候把这次
// 打开取消掉，页面一直停在 about:blank，而服务端早已回应。上游还没有修；只在 Linux 的 WebKit 上碰到过。卡住的总是一个页面的第一次打开，换过之后同一
// 来源的地址不再换进程。
//
// 所以在 Linux 的 WebKit 上，夹具让每个新页面先打开同源的一个小页面（健康检查的接口，没有产品的页面代码），把“第一次”用在它身上。它卡住时在同一页
// 再打开一次，经过记进用例的注解与日志；再不成就判失败。之后产品的页面照常打开：卡住、变慢、报错，一次也不重试。
// 小页面有明确的失败（断着网、请求被用例拦下）时不管，留给用例自己的那次打开去报。
// 只管用例自己开的页面：产品自己开的标签页（点“历史”“在新标签页中登录”等）第一次打开的就是产品的页面，按“一次也不重试”不处理，碰上照样判失败。
// 用例、断言与时限都不变；别的平台、别的浏览器照旧直接打开产品的页面。上游修好、升级之后整个去掉。
import type { BrowserContext, Page, TestInfo } from '@playwright/test'
import type { NavigablePage, ServerProbe } from './navigation-diagnostics.ts'
import process from 'node:process'
import { gotoWithDiagnostics, NavigationError } from './navigation-diagnostics.ts'

/** 小页面：只说进程在运行，不查数据库，响应头与产品的页面相同 */
export const FIRST_PAGE_PATH = '/api/health/live'
/** 打开小页面的时限：平常几十毫秒 */
export const FIRST_PAGE_TIMEOUT_MS = 10_000
/** 卡住过的用例带这一类注解（报告里能数） */
export const FIRST_PAGE_ANNOTATION = 'webkit-first-navigation'

export interface FirstPageOptions {
  /** 被测的来源（baseURL） */
  readonly origin: string
  /** 卡住一次就报一次 */
  readonly report: (text: string) => void
  /** 默认是 FIRST_PAGE_TIMEOUT_MS；对照用例写短，不必真的等 10 秒 */
  readonly timeoutMs?: number
  /** 测试替身用 */
  readonly probe?: ServerProbe
}

/** 让 page 先打开小页面；卡住时再打开一次。明确的失败不管；别的没有完成照样抛出 */
export async function openFirstPage(page: NavigablePage, { origin, report, timeoutMs = FIRST_PAGE_TIMEOUT_MS, probe }: FirstPageOptions): Promise<void> {
  const open = async (purpose: string): Promise<void> => gotoWithDiagnostics(page, { path: FIRST_PAGE_PATH, origin, purpose }, { probe, timeoutMs })
  try {
    await open('新页面先打开一个小页面')
  }
  catch (error) {
    if (!(error instanceof NavigationError) || error.kind === 'other')
      throw error
    if (error.kind === 'failed')
      return
    report(error.message)
    await open('新页面的第一次打开卡住，再打开一次小页面')
  }
}

const prepared = new WeakMap<BrowserContext, FirstPageOptions>()

/** 这个上下文里之后新开的页面（newPage）都先打开小页面；持久上下文自带的那一页由 openOwnPage 处理 */
export function openFirstPages(context: BrowserContext, options: FirstPageOptions): void {
  prepared.set(context, options)
  const newPage = context.newPage.bind(context)
  context.newPage = async () => {
    const page = await newPage()
    await openFirstPage(page, options)
    return page
  }
}

/** 持久上下文自带的那一页不经 newPage：取用时先打开小页面。已经打开过别的地址、或者这个上下文没有准备过的不管 */
export async function openOwnPage(context: BrowserContext, page: Page): Promise<void> {
  const options = prepared.get(context)
  if (options !== undefined && page.url() === 'about:blank')
    await openFirstPage(page, options)
}

/** 把卡住的经过记进用例的注解，并打印一行；GitHub 上写成 notice，不登录也看得到 */
export function firstPageReport(testInfo: Pick<TestInfo, 'annotations' | 'title'>, write: (line: string) => void = line => process.stdout.write(line)): (text: string) => void {
  return (text) => {
    testInfo.annotations.push({ type: FIRST_PAGE_ANNOTATION, description: text })
    const prefix = process.env.GITHUB_ACTIONS === 'true' ? '::notice title=WebKit 新页面的第一次打开卡住（DEF-073）::' : 'WebKit 新页面的第一次打开卡住（DEF-073）：'
    write(`${prefix}${testInfo.title}：${text}\n`)
  }
}

/** 夹具新建浏览器上下文之后调用。只在 Linux 的 WebKit 上起作用 */
export function prepareFirstPages(context: BrowserContext, testInfo: Pick<TestInfo, 'annotations' | 'title' | 'project'>, platform: NodeJS.Platform = process.platform): void {
  const { browserName, baseURL } = testInfo.project.use
  if (platform !== 'linux' || browserName !== 'webkit')
    return
  if (baseURL === undefined)
    throw new Error('让新页面先打开小页面，需要明确的测试来源')
  openFirstPages(context, { origin: new URL(baseURL).origin, report: firstPageReport(testInfo) })
}
