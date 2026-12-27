// US-M6-14 平台功能在文字文档上的完整链路（M6-P5 S2、S3、S5；P5 设计 §3.2、§3.3、§3.5）。
// 目录、授权、回收站与历史的规则与类型无关，逐条的用例在 specs/documents、specs/history（表格）；这里每样走一条，核对文字文档自己的几样：
// - 没见过的类型（升级之后还开着的旧页面）：列表与编辑器页都请人刷新，不整页出错。
import { documentPagePath } from '@nerve-office/contracts'
import { createDocDocument, createUser } from '../../support/database.ts'
import { expect, test } from '../../support/fixtures.ts'
import { loginThroughApi } from '../../support/session.ts'

test.describe('US-M6-14 平台功能（M6-P5）', () => {
  test('US-M6-14 以后的版本才有的类型（升级之后还开着的旧页面）：列表写“未知类型（请刷新页面）”；打开之后说明要刷新页面，不是一片空白', async ({ page }) => {
    const owner = await createUser('doc-platform-later', '作者')
    const documentId = await createDocDocument(owner, '以后的类型')
    await loginThroughApi(page, owner)
    // 服务端已经升级：响应里的类型是这个页面没见过的
    await page.route(url => /^\/api\/(?:documents|spaces)(?:\/|$)/.test(url.pathname), async (route) => {
      const response = await route.fetch()
      await route.fulfill({ response, body: (await response.text()).replaceAll('"type":"doc"', '"type":"slides"') })
    })
    await page.goto('/')
    await expect(page.getByRole('list', { name: '文档列表' })).toContainText('未知类型（请刷新页面）')
    await page.goto(documentPagePath(documentId))
    await expect(page.getByText('这份文档的格式比当前页面新，请刷新页面')).toBeVisible()
  })
})
