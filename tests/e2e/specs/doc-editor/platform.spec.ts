// US-M6-14 平台功能在文字文档上的完整链路（M6-P5 S2、S3、S5；P5 设计 §3.2、§3.3、§3.5）。
// 目录、授权、回收站与历史的规则与类型无关，逐条的用例在 specs/documents、specs/history（表格）；这里每样走一条，核对文字文档自己的几样：
// - 历史预览用的是文字文档的编辑器：有大纲、画得出图片，不写任何内容；排不出来的一版说明不能预览，不是一片空白；撤权之后清掉；
// - 恢复为副本：内容与那一版相同，之后两份各自编辑；
// - 没见过的类型（升级之后还开着的旧页面）：列表与编辑器页都请人刷新，不整页出错。
import type { Page, Request } from '@playwright/test'
import { documentPagePath, historyPreviewPagePath } from '@nerve-office/contracts'
import { createDocDocument, createUser, editLeaseEpoch, grantDocument } from '../../support/database.ts'
import { DOC_VIEWPORT } from '../../support/doc-editing.ts'
import { prepareDocHistory } from '../../support/doc-history.ts'
import { docImages, expectImagePainted } from '../../support/doc-images.ts'
import { docSnapshot, focusDoc } from '../../support/doc-probe.ts'
import { convergedTemplate } from '../../support/doc-roundtrip.ts'
import { expect, test } from '../../support/fixtures.ts'
import { actAs, loginThroughApi } from '../../support/session.ts'
import { EDITOR_TEST_TIMEOUT, openAndEnterEditing, saveAndWait, savedContent, waitForEditorAccess } from '../../support/sheet.ts'

test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })
test.use({ viewport: DOC_VIEWPORT })

/** 大纲里的标题（SDK 的侧栏，样本 doc-all 有六级标题） */
function outlineItems(page: Page) {
  return page.getByRole('navigation', { name: '文档大纲', exact: true }).getByRole('button')
}

/** 样本里的两张图片都画出来了 */
async function expectImagesPainted(page: Page): Promise<void> {
  const images = docImages(await docSnapshot(page))
  expect(images).toHaveLength(2)
  for (const { drawingId } of images)
    await expectImagePainted(page, drawingId)
}

/** 正文，不管 unitId：两份文档的快照只差它 */
function withoutUnitId(text: string): string {
  const { id: _, ...rest } = JSON.parse(text) as { readonly id: string }
  return JSON.stringify(rest)
}

test.describe('US-M6-14 平台功能（M6-P5）', { tag: '@test-build' }, () => {
  test('US-M6-14 文字文档的历史：列表写着类型；预览只读，有大纲、画得出图片，不拿编辑权、不写任何内容；恢复出来的副本内容相同，之后两份各自编辑', async ({ page, context }) => {
    const scene = await prepareDocHistory(page, 'doc-platform-history')
    await openAndEnterEditing(page, scene.documentId, 'steady')
    await focusDoc(page)
    await page.keyboard.insertText('后来写的')
    await saveAndWait(page)
    const original = await savedContent(page, scene.documentId)
    const epoch = await editLeaseEpoch(scene.documentId)

    const listOpened = context.waitForEvent('page')
    await page.getByRole('link', { name: '历史', exact: true }).click()
    const list = await listOpened
    const row = list.getByRole('row').filter({ hasText: '修订 2' })
    await expect(row.getByText('文字文档 · 修订 2', { exact: true })).toBeVisible()

    const observed: Request[] = []
    const record = (request: Request): number => observed.push(request)
    context.on('request', record)
    const previewOpened = context.waitForEvent('page')
    await row.getByRole('link', { name: '只读预览' }).click()
    const preview = await previewOpened
    await waitForEditorAccess(preview, 'read')
    await expect(outlineItems(preview)).toHaveText(['文档标题', '一级标题', '二级标题', '三级标题', '四级标题', '五级标题'])
    await expectImagesPainted(preview)
    await expect(preview.getByRole('button', { name: '编辑', exact: true })).toHaveCount(0)
    await preview.keyboard.type('只读不能写')
    context.off('request', record)
    const requests = observed.filter(request => request.frame().page() === preview).map(request => `${request.method()} ${new URL(request.url()).pathname}`)
    expect(requests.filter(value => /^(?:POST|PUT|PATCH|DELETE) |edit-lease|local-key|open-check-failures/.test(value)), '预览不写、不拿编辑权').toEqual([])
    expect(await savedContent(page, scene.documentId)).toEqual(original)
    expect(await editLeaseEpoch(scene.documentId)).toBe(epoch)
    await preview.close()

    await row.getByRole('button', { name: '恢复为副本', exact: true }).click()
    await list.getByRole('button', { name: '恢复到这里', exact: true }).click()
    const link = list.getByRole('link', { name: '打开新副本', exact: true })
    await expect(link).toBeVisible()
    const copyId = (await link.getAttribute('href') ?? '').split('/').at(-1) ?? ''
    expect(withoutUnitId((await savedContent(list, copyId)).text), '副本是那一版的内容').toBe(withoutUnitId(scene.text))
    await openAndEnterEditing(list, copyId, 'steady')
    await expectImagesPainted(list)
    await focusDoc(list)
    await list.keyboard.insertText('只在副本里')
    await saveAndWait(list)
    expect(await savedContent(page, scene.documentId), '原来那份不变').toEqual(original)
    await list.close()
  })

  test('US-M6-14 SDK 排不出来的一版历史：说明不能预览，不是一片空白；撤权之后打开着的预览清掉', async ({ page, anotherDevice, pageErrors }) => {
    // SDK 排版抛出来的错误
    pageErrors.expectErrors()
    const template = JSON.parse(convergedTemplate('doc-all')) as { readonly tableSource: Record<string, { tableColumns: { size: object }[] }> }
    for (const table of Object.values(template.tableSource))
      table.tableColumns = table.tableColumns.map(() => ({ size: { type: 1 } }))
    const broken = await prepareDocHistory(page, 'doc-platform-broken', JSON.stringify(template))
    await page.goto(historyPreviewPagePath(broken.documentId, broken.history.id))
    await expect(page.getByRole('alert').filter({ hasText: '无法预览' })).toBeVisible()
    await expect(page.locator('#document-editor')).toBeHidden()

    const scene = await prepareDocHistory(page, 'doc-platform-revoke')
    const editor = await createUser('doc-platform-editor')
    await grantDocument(scene.documentId, editor, 'editor', scene.owner)
    await loginThroughApi(anotherDevice, editor)
    await anotherDevice.goto(historyPreviewPagePath(scene.documentId, scene.history.id))
    await waitForEditorAccess(anotherDevice, 'read')
    await expect(outlineItems(anotherDevice)).toHaveCount(6)
    await actAs(page, 'DELETE', `/api/documents/${scene.documentId}/grants/${editor.id}`)
    await anotherDevice.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await expect(anotherDevice.getByText('这份文档的历史已不可用，或你没有查看历史的权限。')).toBeVisible()
    await expect(anotherDevice.locator('#document-editor')).toBeHidden()
    await expect(outlineItems(anotherDevice)).toHaveCount(0)
  })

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
