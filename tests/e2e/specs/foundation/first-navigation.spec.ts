// 夹具的对照（DEF-073）：新页面先打开的小页面卡住时，在同一页再打开一次（support/first-navigation.ts）。把第一次请求扣住不回，稳定地造出“卡住”，
// 每个浏览器都核对；平时只有 Linux 的 WebKit 走这一步
import { FIRST_PAGE_PATH, openFirstPage } from '../../support/first-navigation.ts'
import { expect, test } from '../../support/fixtures.ts'

/** 扣住之后等多久算卡住：真的卡住时等 10 秒。不能太短：Chromium 把隔得很近的同一个地址当成重复的打开、直接忽略（实测隔 2.3 秒还是，隔 3 秒就不是） */
const HELD_MS = 5_000

test.describe('新页面的第一次打开卡住', () => {
  test('扣住第一次：到时限认出来、记一次，在同一页再打开一次成功；之后产品的页面照常打开', async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL })
    try {
      const page = await context.newPage()
      await page.route(`**${FIRST_PAGE_PATH}`, () => {}, { times: 1 })
      const reports: string[] = []
      await openFirstPage(page, { origin: new URL(baseURL ?? '').origin, report: text => reports.push(text), timeoutMs: HELD_MS })
      expect(reports).toEqual([expect.stringMatching(/没有回应，也没有失败；主框架在 about:blank/)])
      expect(new URL(page.url()).pathname, '停在小页面').toBe(FIRST_PAGE_PATH)
      await page.goto('/login')
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    }
    finally {
      await context.close()
    }
  })
})
