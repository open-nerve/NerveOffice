// US-M6-01 新建文字文档（M6-P2 设计 §3.5）：在空间页点“新建文字文档”，整页打开编辑器页、直接进入编辑；新建出的是 doc@1、MODERN；
// 列表与搜索按类型显示文字文档的图标与类型（图标对读屏隐藏，看 lucide 的类名；类型由旁边的文字说出）。
// 新建模板的收敛回归在 template.spec.ts。不用探针（focusDoc 点画布、等 SDK 的输入框拿到焦点）：生产镜像的容器 E2E 照样跑
import type { DocumentDetail } from '@nerve-office/contracts'
import type { Locator, Page } from '@playwright/test'
import { DOC_MODERN_FLAVOR, documentDetailSchema } from '@nerve-office/contracts'
import { createUser } from '../../support/database.ts'
import { focusDoc } from '../../support/doc-probe.ts'
import { expect, test } from '../../support/fixtures.ts'
import { loginThroughApi } from '../../support/session.ts'
import { createDocumentThroughApi, EDITOR_TEST_TIMEOUT, saveAndWait, savedContent, saveStatus, waitForEditorAccess } from '../../support/sheet.ts'

// 打开编辑器的用例：整份 spec 放宽时限（support/sheet.ts 里有实测数字与理由）
test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

/** 一份文档的元数据（用这个页面的会话） */
async function detailOf(page: Page, documentId: string): Promise<DocumentDetail> {
  const response = await page.request.get(`/api/documents/${documentId}`)
  expect(response.status(), await response.text()).toBe(200)
  return documentDetailSchema.parse(await response.json())
}

/** 列表或搜索结果里标题是 title 的那一项 */
function itemTitled(list: Locator, title: string): Locator {
  return list.getByRole('listitem').filter({ hasText: title })
}

test.describe('US-M6-01 新建文字文档', () => {
  test('点“新建文字文档”：整页打开编辑器页，直接进入编辑；新建出的是 doc@1、MODERN；键入的文字保存下来', async ({ page }) => {
    await loginThroughApi(page, await createUser('doc-create'))
    await page.goto('/')
    await expect(page.getByRole('button', { name: '新建表格', exact: true })).toBeVisible()
    await page.getByRole('button', { name: '新建文字文档', exact: true }).click()
    await waitForEditorAccess(page, 'edit')
    // 刚建好的直接进入编辑（?edit=new），进入之后地址里去掉它
    await expect(page).toHaveURL(/\/documents\/[\da-f-]{36}$/)
    const documentId = new URL(page.url()).pathname.split('/').at(-1) ?? ''
    expect(await detailOf(page, documentId)).toMatchObject({ type: 'doc', profile: 'doc@1', title: '未命名文字文档', revision: 1 })
    await expect(saveStatus(page), '新建的模板合规：打开不算修改').toHaveText('已保存到云端')

    await focusDoc(page)
    await page.keyboard.type('第一段')
    await expect(saveStatus(page)).toHaveText('有未保存的修改')
    await saveAndWait(page)
    const saved = await savedContent(page, documentId)
    const snapshot = saved.snapshot as unknown as { readonly documentStyle: { readonly documentFlavor: number }, readonly body: { readonly dataStream: string } }
    expect(snapshot.documentStyle.documentFlavor).toBe(DOC_MODERN_FLAVOR)
    expect(snapshot.body.dataStream).toBe('第一段\r\n')
    expect(saved.revision).toBe(2)
  })

  test('列表与搜索按类型显示：文字文档是文字文档的图标与“文字文档”，表格照旧', async ({ page }) => {
    await loginThroughApi(page, await createUser('doc-create-list'))
    await createDocumentThroughApi(page, 'doc', '季度计划')
    await createDocumentThroughApi(page, 'sheet', '季度预算')

    await page.goto('/')
    const list = page.getByRole('list', { name: '文档列表', exact: true })
    await expect(itemTitled(list, '季度计划')).toContainText('文字文档 · 更新于')
    await expect(itemTitled(list, '季度计划').locator('svg.lucide-file-text')).toHaveCount(1)
    await expect(itemTitled(list, '季度预算')).toContainText('表格 · 更新于')
    await expect(itemTitled(list, '季度预算').locator('svg.lucide-file-spreadsheet')).toHaveCount(1)

    await page.goto(`/search?q=${encodeURIComponent('季度')}`)
    const results = page.getByRole('list', { name: '搜索结果', exact: true })
    await expect(results.getByRole('listitem')).toHaveCount(2)
    await expect(itemTitled(results, '季度计划')).toContainText('文字文档 · 我的空间')
    await expect(itemTitled(results, '季度计划').locator('svg.lucide-file-text')).toHaveCount(1)
    await expect(itemTitled(results, '季度预算')).toContainText('表格 · 我的空间')
    await expect(itemTitled(results, '季度预算').locator('svg.lucide-file-spreadsheet')).toHaveCount(1)
  })
})
