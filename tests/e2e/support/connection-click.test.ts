// 点需要联网的控件（connection-click.ts，DEF-096，M6-P3 设计 §3.1）的判定：只有"没开始、而且页面上有'需要联网'的说明"才认作离线时被忽略；
// 认出来之后再点一次，第二次仍被忽略就失败；别的情形照原样往下等，由原来的断言报出，不盲目重试
import type { Page, Route } from '@playwright/test'
import { describe, expect, it, vi } from 'vitest'
import { clickOutcome, CONNECTION_REQUIRED, controlChangedFrom, destroyedByNavigation, ignoredClickNote, nextAfterClick } from './connection-click.ts'
import { blockExitSave } from './sheet.ts'

it('DEF-171 退出的保存已经被拦，恢复编辑后再看见离线说明也不能点第二次', async () => {
  const route = vi.fn<(match: (url: URL) => boolean, handle: (r: Route) => Promise<void>) => Promise<void>>()
  const unroute = vi.fn()
  const page = {
    route,
    unroute,
    evaluate: async () => ({ state: 'steady', access: 'edit', status: '网络没有回应，正在重试' }),
  } as unknown as Page
  const blocked = await blockExitSave(page, 'doc')
  const [matches, handle] = route.mock.calls[0]!
  expect(matches(new URL('https://example.test/api/documents/doc/content?v=1'))).toBe(true)
  expect(matches(new URL('https://example.test/api/documents/other/content'))).toBe(false)
  const send = async (method: string, abort: (code: string) => Promise<void>) => handle({
    request: () => ({ method: () => method }),
    continue: async () => {},
    abort,
  } as unknown as Route)
  const outcome = async () => clickOutcome({ started: await blocked.started(), connectionRequiredSeen: true })
  const abort = vi.fn<(code: string) => Promise<void>>()
  await send('GET', abort)
  expect(abort).not.toHaveBeenCalled()
  expect(await outcome()).toBe('ignored-offline')
  // 请求一旦中断，页面就可能回到编辑。判据必须在 abort 之前生效。
  abort.mockImplementation(async () => {
    expect(await outcome()).toBe('started')
  })
  await send('PUT', abort)
  expect(abort).toHaveBeenCalledExactlyOnceWith('internetdisconnected')
  expect(await outcome()).toBe('started')
  await blocked.unblock()
  expect(unroute).toHaveBeenCalledWith(matches, handle)
})

describe('点需要联网的控件：这一下的结果', () => {
  it('看到开始了：不论有没有那句说明，都是开始了', () => {
    expect(clickOutcome({ started: true, connectionRequiredSeen: false })).toBe('started')
    expect(clickOutcome({ started: true, connectionRequiredSeen: true })).toBe('started')
  })

  it('没开始，而且页面上有"需要联网"的说明：离线时被忽略', () => {
    expect(clickOutcome({ started: false, connectionRequiredSeen: true })).toBe('ignored-offline')
  })

  it('没开始、也没有那句说明：认不出，不当作离线（不再点）', () => {
    expect(clickOutcome({ started: false, connectionRequiredSeen: false })).toBe('unknown')
  })
})

describe('点需要联网的控件：接下来怎么做', () => {
  it('开始了或认不出：照原样往下等（认不出时由原来的断言报出）', () => {
    expect(nextAfterClick('started', 1)).toBe('proceed')
    expect(nextAfterClick('unknown', 1)).toBe('proceed')
    expect(nextAfterClick('started', 2)).toBe('proceed')
    expect(nextAfterClick('unknown', 2)).toBe('proceed')
  })

  it('第一次离线时被忽略：等联网恢复之后再点一次', () => {
    expect(nextAfterClick('ignored-offline', 1)).toBe('retry')
  })

  it('第二次仍在离线时被忽略：失败，不再点', () => {
    expect(nextAfterClick('ignored-offline', 2)).toBe('fail')
  })
})

describe('点需要联网的控件：没有另给"开始了"的样子时，按控件本身的变化判断', () => {
  it('控件原样还在、没有标成忙，页面也没换地址：没开始', () => {
    expect(controlChangedFrom({ urlChanged: false, count: 1, busy: false })).toBe(false)
  })

  it('页面换了地址（例如"从 CSV 新建"打开的页面）：开始了', () => {
    expect(controlChangedFrom({ urlChanged: true, count: 1, busy: false })).toBe(true)
  })

  it('控件不在了（换成"正在新建…"一类的说法、随表单或面板关掉、被打开的对话框遮住）：开始了', () => {
    expect(controlChangedFrom({ urlChanged: false, count: 0, busy: false })).toBe(true)
  })

  it('控件标成忙（aria-busy，例如"分享"在取对话框的代码）：开始了', () => {
    expect(controlChangedFrom({ urlChanged: false, count: 1, busy: true })).toBe(true)
  })
})

describe('点需要联网的控件：认出来时写进注解与报错的说法', () => {
  it('写出点的是哪个控件、页面上看见的是哪句说明', () => {
    const note = ignoredClickNote('保存', CONNECTION_REQUIRED)
    expect(note).toContain('"保存"')
    expect(note).toContain(`"${CONNECTION_REQUIRED}"`)
  })

  it('CSV 新建页上看见的是那一页的状态说明：照实写这一句，不写成"需要联网"那句', () => {
    const note = ignoredClickNote('确认创建并导入', '当前无法连接服务，请联网后重试。')
    expect(note).toContain('"当前无法连接服务，请联网后重试。"')
    expect(note).not.toContain(CONNECTION_REQUIRED)
  })
})

describe('点需要联网的控件：看的这一眼正赶上整页跳转', () => {
  // Playwright 在查询期间主框架换了文档时的报错（playwright-core 各引擎同一说法，有的带句号）
  it('查询期间旧页面随整页跳转销毁：认作页面换了文档', () => {
    expect(destroyedByNavigation(new Error('locator.allTextContents: Execution context was destroyed, most likely because of a navigation'))).toBe(true)
    expect(destroyedByNavigation(new Error('page.evaluate: Execution context was destroyed, most likely because of a navigation.'))).toBe(true)
  })

  it('别的报错照样抛出：页面或浏览器关掉、超时、Worker 的执行上下文没了、不是 Error', () => {
    expect(destroyedByNavigation(new Error('locator.count: Target page, context or browser has been closed'))).toBe(false)
    expect(destroyedByNavigation(new Error('locator.isEnabled: Timeout 30000ms exceeded.'))).toBe(false)
    expect(destroyedByNavigation(new Error('Execution context was destroyed'))).toBe(false)
    expect(destroyedByNavigation('Execution context was destroyed, most likely because of a navigation')).toBe(false)
  })
})
