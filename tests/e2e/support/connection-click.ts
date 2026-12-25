// 点需要联网的控件（DEF-096，M6-P3 设计 §3.1）。Playwright 确认控件可用之后、真正按下之前，浏览器可能真实离线一小段（托管 Mac #13 的 Chrome 片
// 约 2.8 秒，DEF-092 同一个环境现象）：页面在离线时按设计不开始、也不排队，这一下被忽略，页面上同时有"此操作需要联网，连接恢复后可继续。"
// （与页面忽略点击同源，都是连接不可用；回到在线之后要等一次探测成功才消失）。
// 点下去之后立即看一眼：开始了就返回（这一眼正赶上整页跳转、旧页面销毁的，也算开始了）；没开始、页面上又有那句说明，才认作离线时被忽略；
// 两样都没有（认不出）照原样往下等，由原来的断言报出，不盲目重试，也不在原断言之前多等。认出来了在用例报告里记一笔（注解 DEF-096）、
// 向标准错误打印一行，等那句消失、控件重新可用再点一次；第二次仍然这样就失败。键盘按（press）、不经控件的快捷键（trigger，例如编辑器页保存的 Cmd/Ctrl+S）同样处理
import type { Locator, Page } from '@playwright/test'
import process from 'node:process'
import { expect, test } from './fixtures.ts'

/** "需要联网"的说明（apps/web 的 messages.common.connectionRequired） */
export const CONNECTION_REQUIRED = '此操作需要联网，连接恢复后可继续。'

/**
 * CSV 新建页离线时的状态说明（apps/web 的 editorMessages.csvCreate.problems.offline）：那一页没有上面那句，按钮离线时不可用。
 * 同一句话也会作为"确认"没成的原因（role=alert）留在页面上、联网之后不消失：只认状态说明（role=status），它随连接状态出现与消失
 */
const CSV_PAGE_OFFLINE = '当前无法连接服务，请联网后重试。'

/** 等联网恢复（那句说明消失）、等控件重新可用：与编辑器切换的等法相同 */
const RECOVERY_TIMEOUT_MS = 30_000

/** 这一下的结果：开始了；离线时被忽略；认不出（没开始、也没有那句说明） */
export type ClickOutcome = 'started' | 'ignored-offline' | 'unknown'

export function clickOutcome(seen: { readonly started: boolean, readonly connectionRequiredSeen: boolean }): ClickOutcome {
  if (seen.started)
    return 'started'
  return seen.connectionRequiredSeen ? 'ignored-offline' : 'unknown'
}

/** 第 attempt 次（从 1 数）点下去之后怎么做：照原样往下等；等联网恢复再点一次；失败 */
export function nextAfterClick(outcome: ClickOutcome, attempt: number): 'proceed' | 'retry' | 'fail' {
  if (outcome !== 'ignored-offline')
    return 'proceed'
  return attempt === 1 ? 'retry' : 'fail'
}

/**
 * 页面上看得见的那句说明：编辑器的页头、确认框里、平台页的按钮旁边都可能有。按文字找、不按角色：确认框开着时，确认框之外的内容
 * （包括编辑器的页头）在 aria-hidden 之下，按角色找不到。CSV 新建页上是那一页的状态说明（CSV_PAGE_OFFLINE）
 */
export function connectionRequiredNotices(page: Page): Locator {
  return page.getByText(CONNECTION_REQUIRED, { exact: true })
    .or(page.getByText(CSV_PAGE_OFFLINE, { exact: true }).and(page.getByRole('status')))
    .filter({ visible: true })
}

/**
 * 没有另给"开始了"的样子时，按控件本身的变化判断：页面换了地址；控件不在了（换成"正在新建…"一类进行中的说法、随表单或面板关掉、
 * 被打开的对话框遮住而不在无障碍树里）；控件标成忙（aria-busy）。离线时被忽略的那一下，控件原样还在
 */
export function controlChangedFrom(seen: { readonly urlChanged: boolean, readonly count: number, readonly busy: boolean }): boolean {
  return seen.urlChanged || seen.count === 0 || seen.busy
}

/** Playwright 在查询期间主框架换了文档（整页跳转，旧页面随之销毁）时的报错：各引擎同一说法，有的带句号。Worker 的执行上下文没了是另一句，不算 */
const NAVIGATED_DURING_QUERY = 'Execution context was destroyed, most likely because of a navigation'

/** 这个报错是不是查询期间页面换了文档 */
export function destroyedByNavigation(error: unknown): boolean {
  return error instanceof Error && error.message.includes(NAVIGATED_DURING_QUERY)
}

/**
 * 查一次；正赶上整页跳转（例如平台页新建之后跳到编辑器页：进行中的说法还没画出、地址也还没换，接着的查询却撞上旧页面销毁）时
 * 返回 navigated。点下去之后页面换了文档，与换了地址一样算开始了。别的报错照样抛出
 */
async function unlessNavigated<T>(query: () => Promise<T>, navigated: T): Promise<T> {
  try {
    return await query()
  }
  catch (error) {
    if (destroyedByNavigation(error))
      return navigated
    throw error
  }
}

/** 点下去之前记下地址；返回的函数按 controlChangedFrom 判断这一下开始了没有 */
export function controlChanged(page: Page, control: Locator): () => Promise<boolean> {
  const url = page.url()
  return async () => controlChangedFrom({
    urlChanged: page.url() !== url,
    count: await control.count(),
    busy: await control.and(page.locator('[aria-busy="true"]')).count() > 0,
  })
}

export interface ConnectionClickOptions {
  /** 这一下开始了的样子；省略时按控件本身的变化判断（controlChanged） */
  readonly started?: () => Promise<boolean>
  /** 用键盘按这个键（例如 'Enter'）：焦点先移到控件上；省略时用鼠标点 */
  readonly press?: string
  /**
   * 不按控件本身，另用这个办法触发（给了就不看 press）：例如在还开着的单元格编辑器里按保存的快捷键，焦点要留在原处、不能先移到按钮上。
   * control 仍是页面上对应的那个控件（快捷键对应页头的"保存"）：联网恢复之后等它重新可用，再触发一次
   */
  readonly trigger?: () => Promise<void>
}

/** 这一下怎么做：另给的触发办法，或者用键盘按、用鼠标点控件 */
function triggerOf(control: Locator, options: ConnectionClickOptions): () => Promise<void> {
  if (options.trigger !== undefined)
    return options.trigger
  const { press } = options
  return press === undefined ? async () => control.click() : async () => control.press(press)
}

/** 看一眼的结果 */
interface Look { readonly outcome: ClickOutcome, readonly notice: string }

const STARTED: Look = { outcome: 'started', notice: '' }

/**
 * 点下去之后立即看一眼，不另加观察期。编辑器页的交互屏障、页头状态与按钮的说法都在点下去的那个事件里画好；平台页的进行中说法
 * （"正在新建…"一类）来自 TanStack Query 的通知（默认 setTimeout(0)），通常在这一眼之前已经画出，没画出时这一眼看到的是没开始：
 * 在线时页面上没有那句说明，按认不出照原样往下等（设计 §3.1 的剩余窗口）；这一眼正赶上整页跳转的，算开始了（unlessNavigated）。
 * notice 是看见的那句说明的原文（没看见时为空），写进注解与报错
 */
async function lookAfterClick(page: Page, started: () => Promise<boolean>): Promise<Look> {
  return unlessNavigated(async (): Promise<Look> => {
    if (await started())
      return STARTED
    const notices = await connectionRequiredNotices(page).allTextContents()
    return { outcome: clickOutcome({ started: false, connectionRequiredSeen: notices.length > 0 }), notice: notices[0] ?? '' }
  }, STARTED)
}

/** 认出来的那一下写进注解与报错的说法：照实写页面上看见的那句说明（CSV 新建页上是那一页的状态说明） */
export function ignoredClickNote(name: string, notice: string): string {
  return `点"${name}"时页面离线（没有开始，页面上有"${notice}"），这一下被忽略`
}

/** 认出来的那一下：记进用例报告，也打到标准错误（助手里的再点一次不是 Playwright 的重试，failOnFlakyTests 管不到，CI 的日志里看得见次数） */
function noteIgnoredClick(name: string, notice: string): void {
  const description = `${ignoredClickNote(name, notice)}；等联网恢复之后再点一次`
  test.info().annotations.push({ type: 'DEF-096', description })
  process.stderr.write(`[DEF-096] ${test.info().titlePath.join(' › ')}：${description}\n`)
}

/**
 * 点一个需要联网的控件（name 是它的名字，写进注解与报错）。返回之后调用方照原样等结果。
 * 离线时被忽略、再点一次的，之后的断言从再点的那一下算起
 */
export async function clickNeedingConnection(page: Page, control: Locator, name: string, options: ConnectionClickOptions = {}): Promise<void> {
  const started = options.started ?? controlChanged(page, control)
  const trigger = triggerOf(control, options)
  for (let attempt = 1; ; attempt += 1) {
    await trigger()
    const seen = await lookAfterClick(page, started)
    const next = nextAfterClick(seen.outcome, attempt)
    if (next === 'proceed')
      return
    if (next === 'fail')
      throw new Error(`${ignoredClickNote(name, seen.notice)}：这已是联网恢复之后再点的一次，不再点（DEF-096）`)
    noteIgnoredClick(name, seen.notice)
    await expect(connectionRequiredNotices(page), `点"${name}"被离线忽略之后，等联网恢复（DEF-096）`).toHaveCount(0, { timeout: RECOVERY_TIMEOUT_MS })
    // 保存可能在恢复联网之后自己完成（生产构建里自动保存照常运行）：开始了就不再点。控件也可能已经不在或换了说法（例如"请求编辑"成了"编辑"）：
    // 先看个数，不让 isEnabled 一直等它出现
    await expect.poll(async () => await unlessNavigated(started, true) || (await control.count() === 1 && await control.isEnabled()), {
      message: `联网恢复之后，等"${name}"重新可用（DEF-096；它也可能已经不在或换了说法）`,
      timeout: RECOVERY_TIMEOUT_MS,
    }).toBe(true)
    if (await unlessNavigated(started, true))
      return
  }
}
