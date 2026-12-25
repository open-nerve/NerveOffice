// DEF-096 的确定用例共用（specs/editor/connection-click.spec.ts、specs/documents/connection-click.spec.ts，M6-P3 设计 §3.1）：
// 造出托管机上的那一刻——浏览器离线、控件带上 aria-disabled 之后，用例撤掉这个属性（页面的连接状态仍是离线），Playwright 认为可用、
// 页面却忽略点击。恢复联网不按固定的时刻：共用的助手认出、在用例报告里记下注解 DEF-096 之后再隔 1 秒（托管机上一停十几秒也不误报）；
// 助手没认出就等它自己结束（原来的断言报出）再恢复
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { setTimeout as delay } from 'node:timers/promises'
import { CONNECTION_REQUIRED } from './connection-click.ts'
import { expect, test } from './fixtures.ts'

/** 认出之后隔多久恢复联网：助手得先等那句说明消失，不能在离线时再点（"不等说明消失就再点"的变异据此确定地失败） */
const RESTORE_AFTER_MS = 1_000
const POLL_MS = 50

export interface OfflineControl {
  /** 页面离线时的说明；省略时是"需要联网"的那句（按整页找：在编辑器的页头、确认框里或者平台页的按钮旁边） */
  readonly notice?: Locator
  /** 控件离线时带的属性：aria-disabled（省略时），或者原生的 disabled（CSV 新建页的按钮） */
  readonly attribute?: 'aria-disabled' | 'disabled'
}

/**
 * 浏览器离线，等页面上的说明与控件不可用，撤掉那个属性（React 只在属性的值变了才改它：恢复联网之前不会再写上）
 */
export async function offlineButLooksEnabled(context: BrowserContext, page: Page, control: Locator, options: OfflineControl = {}): Promise<void> {
  const attribute = options.attribute ?? 'aria-disabled'
  await context.setOffline(true)
  await expect(options.notice ?? page.getByText(CONNECTION_REQUIRED, { exact: true }).first()).toBeVisible()
  if (attribute === 'disabled')
    await expect(control).toBeDisabled()
  else
    await expect(control).toHaveAttribute('aria-disabled', 'true')
  await control.evaluate((element, name) => element.removeAttribute(name), attribute)
  await expect(control).toBeEnabled()
}

/** 助手在用例报告里记下的 DEF-096 */
export function def096Notes(): readonly string[] {
  return test.info().annotations.filter(annotation => annotation.type === 'DEF-096').map(annotation => annotation.description ?? '')
}

/**
 * 做 action（经助手点那个控件、等结果），助手认出之后隔 RESTORE_AFTER_MS 恢复联网；没认出就等 action 结束再恢复。action 的失败照样抛出。
 * 只看这次 action 记下的注解：先记下调用时已有几笔（action 点下去之前不会有它的那一笔），之前的步骤记过的不算
 */
export async function restoreAfterRecognition(context: BrowserContext, action: Promise<void>): Promise<void> {
  const before = def096Notes().length
  let outcome: Outcome | undefined
  const settled = action.then(() => {
    outcome = { ok: true }
  }, (error: unknown) => {
    outcome = { ok: false, error }
  })
  // 经函数读：outcome 在回调里改，直接读会被类型收窄成 undefined
  const current = (): Outcome | undefined => outcome
  while (current() === undefined && def096Notes().length === before)
    await delay(POLL_MS)
  if (current() === undefined)
    await delay(RESTORE_AFTER_MS)
  await context.setOffline(false)
  await settled
  const result = current()
  if (result?.ok === false)
    throw result.error
}

type Outcome = { readonly ok: true } | { readonly ok: false, readonly error: unknown }
