// 按标题搜索（M2-P4，US-M2-12）：页头的搜索框找到我能访问的文档，结果里带着它在哪里；回收站里的搜不到。
// 顺带核对页头的排布（审查 B3）：搜索框加进页头之后，当前用户那一组仍然贴着右边。
// 搜索失败之后用键盘按"重试"：进行中按钮不卸载，搜到之后焦点交给结果的列表（规范 §2.4，M3-P2 收尾）。
import type { Locator, Page } from '@playwright/test'
import { clickNeedingConnection } from '../../support/connection-click.ts'
import { createDocumentIn, createFolderIn, createUser } from '../../support/database.ts'
import { expect, test } from '../../support/fixtures.ts'
import { plainName, shownName } from '../../support/people.ts'
import { loginThroughApi } from '../../support/session.ts'

/** 页头的名字放得下登录名的头几个字时至少有多宽（apps/web 的 UserMenu：容器窄于 3rem 时只给读屏，第五批 G7） */
const NAME_MIN_WIDTH = 48

/**
 * P4 增加本机草稿入口后，窄屏账户组独占一行；管理员名字在这些断点都应至少显示登录名的头几个字。
 */
const ADMIN_NAME_HIDDEN: ReadonlyMap<number, boolean> = new Map([[320, false], [360, false], [480, false], [639, false], [640, false], [767, false], [768, false]])

/** 量一个元素在页面上的位置；量不到（没渲染出来）就让用例失败 */
async function boxOf(locator: Locator): Promise<{ readonly x: number, readonly width: number }> {
  const box = await locator.boundingBox()
  if (box === null)
    throw new Error('元素没有出现在页面上，量不到它的位置')
  return box
}

/** 名字只给读屏（sr-only：绝对定位、1px 见方）：看不见，可读的文字仍在 */
async function onlyForScreenReaders(name: Locator): Promise<boolean> {
  return name.evaluate(node => getComputedStyle(node).position === 'absolute' && node.getBoundingClientRect().width <= 1)
}

/**
 * 页头的名字（第五批 G7）：要么只给读屏——余下的宽度连登录名的头几个字都放不下；要么看得见，至少放得下登录名的头几个字
 * （不只剩"@…"）。不论哪种，可读的文字与 title 都是全名。expectedHidden 给出时还要是那一种。返回它是不是只给读屏
 */
async function checkHeaderName(name: Locator, person: { readonly username: string, readonly displayName: string }, width: number, expectedHidden: boolean | undefined): Promise<boolean> {
  const hidden = await onlyForScreenReaders(name)
  if (expectedHidden !== undefined)
    expect(hidden, `${width}px：名字${expectedHidden ? '应当只给读屏' : '应当看得见'}`).toBe(expectedHidden)
  if (!hidden)
    expect((await boxOf(name)).width, `${width}px：名字只剩"@…"`).toBeGreaterThanOrEqual(NAME_MIN_WIDTH)
  await expect(name).toHaveText(shownName(person))
  await expect(name).toHaveAttribute('title', plainName(person))
  return hidden
}

/** 视口的宽度 */
function viewportWidth(page: Page): number {
  const viewport = page.viewportSize()
  if (viewport === null)
    throw new Error('这个用例要在有视口的浏览器里跑')
  return viewport.width
}

test.describe('US-M2-12 按标题搜索', () => {
  test('搜索失败之后用键盘按"重试"：重试期间说明与同一个按钮留着（不可用、说正在重试），焦点还在按钮上；搜到之后焦点交给结果的列表，不落到 body（规范 §2.4）', async ({ page }) => {
    const owner = await createUser('search-retry')
    await createDocumentIn(owner.personalSpaceId, owner, '重试之后的预算')
    await loginThroughApi(page, owner)
    // 只拦搜索的请求：服务暂时不可用（查询自动重试一次之后才算失败）
    const isSearch = (url: URL): boolean => url.pathname === '/api/search'
    await page.route(isSearch, async route => route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'SERVICE_UNAVAILABLE', message: '服务暂时不可用', requestId: 'e2e' } }),
    }))
    await page.goto(`/search?q=${encodeURIComponent('预算')}`)
    const problem = page.getByRole('alert').filter({ hasText: '搜索失败' })
    await expect(problem).toContainText('服务暂时不可用，请稍后重试')
    // 说明里只有这一个按钮：按名称找的话，它改说"正在重试…"之后就找不到了
    const retry = problem.getByRole('button')
    await expect(retry).toHaveText('重试')

    // 恢复之前先挂住重试的那一次请求，看进行中的样子；放开之后照常发给后端
    let release: () => void = () => {}
    const released = new Promise<void>((resolve) => {
      release = resolve
    })
    await page.unroute(isSearch)
    await page.route(isSearch, async (route) => {
      await released
      await route.continue()
    })
    await retry.focus()
    await page.keyboard.press('Enter')
    await expect(retry).toHaveText('正在重试…')
    await expect(retry).toHaveAttribute('aria-disabled', 'true')
    await expect(retry).toHaveAttribute('aria-busy', 'true')
    await expect(retry).toBeFocused()
    await expect(page.getByRole('status', { name: '正在搜索…' })).toHaveCount(0)

    release()
    const results = page.getByRole('list', { name: '搜索结果' })
    await expect(results.getByRole('listitem')).toHaveCount(1)
    await expect(results).toContainText('重试之后的预算')
    await expect(problem).toHaveCount(0)
    await expect(results).toBeFocused()
  })

  test('搜到并打开：结果给出空间与文件夹路径；删掉的文档在回收站里，搜不到', async ({ page }) => {
    const owner = await createUser('search-owner')
    const folderId = await createFolderIn(owner.personalSpaceId, owner, '归档')
    const draftId = await createDocumentIn(owner.personalSpaceId, owner, '预算草稿', { folderId })
    await createDocumentIn(owner.personalSpaceId, owner, '年度预算表')

    await loginThroughApi(page, owner)
    await page.goto('/')

    // 页头的排布（M2-P4 审查 B3）：当前用户那一组贴着页头内容的右边，搜索框落在中间的空当里，右边不空出一大片。
    // 页头是居中的定宽容器，左右内边距相同，所以"内容的右边"就是视口宽度减去产品名称的左边
    const brand = await boxOf(page.getByRole('link', { name: 'NerveOffice', exact: true }))
    const searchBox = await boxOf(page.getByRole('search'))
    const signOut = await boxOf(page.getByRole('button', { name: '退出', exact: true }))
    const account = await boxOf(page.getByRole('button', { name: '退出', exact: true }).locator('..'))
    expect(Math.abs(signOut.x + signOut.width - (viewportWidth(page) - brand.x))).toBeLessThanOrEqual(2)
    const beforeSearch = searchBox.x - (brand.x + brand.width)
    const afterSearch = account.x - (searchBox.x + searchBox.width)
    expect(beforeSearch).toBeGreaterThanOrEqual(12)
    expect(Math.abs(beforeSearch - afterSearch)).toBeLessThanOrEqual(2)

    // 先把根目录下那一份删掉：回收站里的不该被搜到
    await page.getByRole('button', { name: '操作 年度预算表', exact: true }).click()
    await clickNeedingConnection(page, page.getByRole('button', { name: '删除', exact: true }), '删除')
    await expect(page.getByText('已把「年度预算表」移到回收站')).toBeVisible()

    const box = page.getByRole('search')
    await box.getByLabel('按标题搜索文档', { exact: true }).fill('预算')
    await box.getByRole('button', { name: '搜索', exact: true }).click()
    await expect(page).toHaveURL(/\/search\?q=/)
    await expect(page.getByRole('heading', { name: '“预算”的搜索结果' })).toBeVisible()
    // 排序如实写明是"最近更新在前"，不是"最佳匹配"
    await expect(page.getByText('按标题匹配，最近更新在前。')).toBeVisible()

    const results = page.getByRole('list', { name: '搜索结果' }).getByRole('listitem')
    await expect(results).toHaveCount(1)
    await expect(results.first()).toContainText('预算草稿')
    await expect(results.first()).toContainText('我的空间 / 归档')

    await results.first().getByRole('link').click()
    await expect(page).toHaveURL(`/documents/${draftId}`)
  })

  test('窄屏：页头品牌、搜索、账户及本机草稿入口互不重叠、不溢出；名字仍放得下登录名的头几个字（M2-P1 审查 B11、M4-P4）', async ({ page }) => {
    // 系统管理员（页头多一个"管理"）、显示名很长：最挤的情形
    const admin = await createUser('narrow-header', '一个很长很长很长很长很长很长很长很长的显示名', { systemRole: 'admin' })
    await loginThroughApi(page, admin)
    await page.goto('/')
    const header = page.getByRole('banner')
    const parts = {
      'brand': header.getByRole('link', { name: 'NerveOffice', exact: true }),
      'admin': header.getByRole('link', { name: '管理', exact: true }),
      'search': header.getByRole('search').getByLabel('按标题搜索文档', { exact: true }),
      'submit': header.getByRole('search').getByRole('button', { name: '搜索', exact: true }),
      'name': header.locator('[data-slot="person-name"]'),
      // 窄屏时只留图标，可读名称不变
      'change-password': header.getByRole('link', { name: '修改密码', exact: true }),
      'local-drafts': header.getByRole('link', { name: '本机草稿', exact: true }),
      'sign-out': header.getByRole('button', { name: '退出', exact: true }),
    }
    for (const width of [320, 360, 480, 639, 640, 767, 768]) {
      await page.setViewportSize({ width, height: 700 })
      await expect(page.getByRole('heading', { level: 1, name: '我的空间' })).toBeVisible()
      // 全部入口都必须参与碰撞检查；换行不能以把名字挤成“@…”为代价。
      const hidden = await checkHeaderName(parts.name, admin, width, ADMIN_NAME_HIDDEN.get(width))
      const shownParts = Object.entries(parts).filter(([part]) => !hidden || part !== 'name')
      const boxes = await Promise.all(shownParts.map(async ([part, locator]) => {
        const box = await locator.boundingBox()
        if (box === null)
          throw new Error(`${width}px 宽时页头里的 ${part} 没有出现`)
        return { part, box }
      }))
      for (const [index, { part, box }] of boxes.entries()) {
        // 不溢出：每一项都在视口之内
        expect(box.x, `${width}px：${part}`).toBeGreaterThanOrEqual(0)
        expect(box.x + box.width, `${width}px：${part}`).toBeLessThanOrEqual(width + 0.5)
        // 互不重叠（原来 520px 以下"搜索"按钮挤出搜索框、盖到人名上）
        for (const other of boxes.slice(index + 1)) {
          const apart = box.x + box.width <= other.box.x + 0.5 || other.box.x + other.box.width <= box.x + 0.5
            || box.y + box.height <= other.box.y + 0.5 || other.box.y + other.box.height <= box.y + 0.5
          expect(apart, `${width}px：${part} 与 ${other.part} 重叠`).toBe(true)
        }
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `${width}px：页面横向溢出`).toBeLessThanOrEqual(width)
    }
  })

  test('窄屏：成员的页头没有"管理"，320px 宽时名字照样看得见、放得下登录名的头几个字（第五批 G7：按余下的宽度藏，不按视口一刀切）', async ({ page }) => {
    const member = await createUser('narrow-member', '一个很长很长很长很长很长很长的显示名')
    await loginThroughApi(page, member)
    await page.setViewportSize({ width: 320, height: 700 })
    await page.goto('/')
    await expect(page.getByRole('heading', { level: 1, name: '我的空间' })).toBeVisible()
    await checkHeaderName(page.getByRole('banner').locator('[data-slot="person-name"]'), member, 320, false)
  })
})
