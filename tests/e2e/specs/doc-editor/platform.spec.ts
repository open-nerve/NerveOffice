// US-M6-14 平台功能在文字文档上的完整链路（M6-P5 S2、S3、S5；P5 设计 §3.2、§3.3、§3.5）。
// 目录、授权、回收站与历史的规则与类型无关，逐条的用例在 specs/documents、specs/history（表格）；这里每样走一条，核对文字文档自己的几样：
// - 历史预览用的是文字文档的编辑器：有大纲、画得出图片，不写任何内容；排不出来的一版说明不能预览，不是一片空白；撤权之后清掉；
// - 恢复为副本、复制：内容与图片相同，之后改副本不影响原来那份；搜索、与我共享、回收站、转移页都写着类型；
// - 删除之后恢复、停用者的文档转移到团队空间：内容不变，图片读得出来；
// - 没见过的类型（升级之后还开着的旧页面）：列表与编辑器页都请人刷新，不整页出错。
import type { Page, Request } from '@playwright/test'
import { documentPagePath, historyPreviewPagePath } from '@nerve-office/contracts'
import { clickNeedingConnection } from '../../support/connection-click.ts'
import { createDocDocument, createTeamSpace, createUser, editLeaseEpoch, grantDocument } from '../../support/database.ts'
import { clickAt, DOC_VIEWPORT, stream } from '../../support/doc-editing.ts'
import { DOC_HISTORY_TITLE, prepareDocHistory } from '../../support/doc-history.ts'
import { expectSampleImagesPainted } from '../../support/doc-images.ts'
import { docSnapshot, focusDoc } from '../../support/doc-probe.ts'
import { convergedTemplate } from '../../support/doc-roundtrip.ts'
import { expect, test } from '../../support/fixtures.ts'
import { searchList } from '../../support/list-search.ts'
import { actAs, loginThroughApi } from '../../support/session.ts'
import { EDITOR_TEST_TIMEOUT, openAndEnterEditing, openReader, saveAndWait, savedContent, saveStatus, waitForEditorAccess } from '../../support/sheet.ts'

test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })
test.use({ viewport: DOC_VIEWPORT })

/** 大纲里的标题（SDK 的侧栏，样本 doc-all 有六级标题） */
function outlineItems(page: Page) {
  return page.getByRole('navigation', { name: '文档大纲', exact: true }).getByRole('button')
}

test.describe('US-M6-14 平台功能（M6-P5）', { tag: '@test-build' }, () => {
  test('US-M6-14 文字文档的历史：列表写着类型；预览只读，有大纲、画得出图片，不拿编辑权、不写任何内容；恢复出来的副本内容相同，之后改副本不影响原来那份', async ({ page, context }) => {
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
    await expectSampleImagesPainted(preview)
    await expect(preview.getByRole('button', { name: '编辑', exact: true })).toHaveCount(0)
    const shown = await docSnapshot(preview)
    await clickAt(preview, (await stream(preview)).indexOf('居中段落') + 2)
    await preview.keyboard.type('只读不能写')
    expect(await docSnapshot(preview), '点进正文键入，什么也没有写进去').toBe(shown)
    context.off('request', record)
    const requests = observed.filter(request => request.frame().page() === preview).map(request => `${request.method()} ${new URL(request.url()).pathname}`)
    expect(requests.filter(value => /^(?:POST|PUT|PATCH|DELETE) |edit-lease|local-key|open-check-failures/.test(value)), '预览不写、不拿编辑权').toEqual([])
    expect(await savedContent(page, scene.documentId)).toEqual(original)
    expect(await editLeaseEpoch(scene.documentId)).toBe(epoch)
    await preview.close()

    await row.getByRole('button', { name: '恢复为副本', exact: true }).click()
    await clickNeedingConnection(list, list.getByRole('button', { name: '恢复到这里', exact: true }), '恢复到这里')
    const link = list.getByRole('link', { name: '打开新副本', exact: true })
    await expect(link).toBeVisible()
    const copyId = (await link.getAttribute('href') ?? '').split('/').at(-1) ?? ''
    expect((await savedContent(list, copyId)).text, '副本是那一版的内容，逐字节相同').toBe(scene.text)
    await openAndEnterEditing(list, copyId, 'steady')
    await expectSampleImagesPainted(list)
    await focusDoc(list)
    await list.keyboard.insertText('只在副本里')
    await saveAndWait(list)
    expect(await savedContent(page, scene.documentId), '原来那份不变').toEqual(original)
    await list.close()
  })

  test('US-M6-14 SDK 排不出来的一版历史：说明不能预览，不是一片空白', async ({ page, pageErrors }) => {
    // SDK 排版抛出来的错误
    pageErrors.expectErrors()
    const template = JSON.parse(convergedTemplate('doc-all')) as { readonly tableSource: Record<string, { tableColumns: { size: object }[] }> }
    for (const table of Object.values(template.tableSource))
      table.tableColumns = table.tableColumns.map(() => ({ size: { type: 1 } }))
    const broken = await prepareDocHistory(page, 'doc-platform-broken', JSON.stringify(template))
    await page.goto(historyPreviewPagePath(broken.documentId, broken.history.id))
    await expect(page.getByRole('alert').filter({ hasText: '无法预览' })).toBeVisible()
    await expect(page.locator('#document-editor')).toBeHidden()
  })

  test('US-M6-14 撤权之后，打开着的历史预览清掉，说明历史已不可用', async ({ page, anotherDevice }) => {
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

  test('US-M6-14 复制、搜索与分享：副本的内容与图片相同，之后改副本不影响原来那份；查看者从“与我共享”打开，只读，图片读得出来', async ({ page, anotherDevice }) => {
    const { owner, documentId, text } = await prepareDocHistory(page, 'doc-platform-copy')

    await test.step('列表里复制，之后只改副本', async () => {
      await page.goto('/')
      await page.getByRole('button', { name: `操作 ${DOC_HISTORY_TITLE}`, exact: true }).click()
      await clickNeedingConnection(page, page.getByRole('button', { name: '复制', exact: true }), '复制')
      await clickNeedingConnection(page, page.getByRole('form', { name: '复制' }).getByRole('button', { name: '复制到这里', exact: true }), '复制到这里')
      await expect(page.getByText(`已复制出「${DOC_HISTORY_TITLE} 的副本」`)).toBeVisible()
      const copyId = (await page.getByRole('link', { name: '打开副本', exact: true }).getAttribute('href') ?? '').split('/').at(-1) ?? ''
      expect((await savedContent(page, copyId)).text, '逐字节相同').toBe(text)
      await openAndEnterEditing(page, copyId, 'steady')
      await expectSampleImagesPainted(page)
      await focusDoc(page)
      await page.keyboard.insertText('只在副本里')
      await saveAndWait(page)
      expect((await savedContent(page, copyId)).text).toContain('只在副本里')
      expect((await savedContent(page, documentId)).text, '原来那份不变').toBe(text)
    })

    await test.step('搜索找得到两份，都写着类型', async () => {
      await page.goto(`/search?q=${encodeURIComponent(DOC_HISTORY_TITLE)}`)
      const results = page.getByRole('list', { name: '搜索结果', exact: true }).getByRole('listitem')
      await expect(results).toHaveCount(2)
      await expect(results.filter({ hasText: '文字文档 · 我的空间' })).toHaveCount(2)
    })

    await test.step('分享给查看者', async () => {
      const viewer = await createUser('doc-platform-viewer', '查看者')
      await grantDocument(documentId, viewer, 'viewer', owner)
      await loginThroughApi(anotherDevice, viewer)
      await anotherDevice.setViewportSize(DOC_VIEWPORT)
      await anotherDevice.goto('/shared')
      const shared = anotherDevice.getByRole('list', { name: '分享给我的文档' }).getByRole('listitem').filter({ hasText: DOC_HISTORY_TITLE })
      await expect(shared).toContainText('文字文档')
      await shared.getByRole('link').click()
      await waitForEditorAccess(anotherDevice, 'read', 'steady')
      await expect(saveStatus(anotherDevice)).toHaveText('只能查看')
      await expectSampleImagesPainted(anotherDevice)
    })
  })

  test('US-M6-14 删除之后从回收站恢复：回收站里写着类型，这期间打不开；恢复之后内容不变，图片读得出来', async ({ page, context }) => {
    const { documentId, text } = await prepareDocHistory(page, 'doc-platform-trash')
    await page.goto('/')
    await page.getByRole('button', { name: `操作 ${DOC_HISTORY_TITLE}`, exact: true }).click()
    await clickNeedingConnection(page, page.getByRole('button', { name: '删除', exact: true }), '删除')
    await expect(page.getByText(`已把「${DOC_HISTORY_TITLE}」移到回收站`)).toBeVisible()
    const gone = await context.newPage()
    await gone.goto(documentPagePath(documentId))
    await expect(gone.getByText('内容不存在，或者你没有访问权限')).toBeVisible()
    await gone.close()

    await page.getByRole('link', { name: '打开回收站', exact: true }).click()
    const entry = page.getByRole('table', { name: '回收站列表' }).getByRole('row').filter({ hasText: DOC_HISTORY_TITLE })
    await expect(entry).toContainText('文字文档')
    await clickNeedingConnection(page, entry.getByRole('button', { name: `恢复 ${DOC_HISTORY_TITLE}`, exact: true }), `恢复 ${DOC_HISTORY_TITLE}`)
    await expect(page.getByText(`已恢复「${DOC_HISTORY_TITLE}」`)).toBeVisible()
    await openReader(page, documentId, 'steady')
    await expectSampleImagesPainted(page)
    expect((await savedContent(page, documentId)).text).toBe(text)
  })

  test('US-M6-14 停用者的文字文档转移到团队空间：转移页写着类型；之后空间的成员照常打开、编辑，图片读得出来', async ({ page, anotherDevice }) => {
    const { owner: leaver, documentId } = await prepareDocHistory(page, 'doc-platform-leaver')
    const admin = await createUser('doc-platform-admin', '管理员', { systemRole: 'admin' })
    const receiver = await createUser('doc-platform-new', '接手的同事')
    const space = await createTeamSpace('接手的空间', admin, [[receiver, 'editor']])
    await loginThroughApi(page, admin)
    await page.goto('/admin/users')
    await searchList(page, '按名字或登录名搜索', leaver.username)
    const row = page.getByRole('table', { name: '账户列表' }).getByRole('row').filter({ hasText: leaver.username })
    await row.getByRole('button', { name: /^停用 / }).click()
    await page.getByRole('dialog').getByRole('button', { name: '停用', exact: true }).click()
    await row.getByRole('link', { name: /^转移文档 / }).click()
    const listed = page.getByRole('table', { name: '个人空间里的文档' }).getByRole('row').filter({ hasText: DOC_HISTORY_TITLE })
    await expect(listed).toContainText('文字文档')
    await page.getByLabel(`选择 ${DOC_HISTORY_TITLE}`).check()
    await page.getByLabel('目标团队空间', { exact: true }).fill(space.name)
    await page.getByRole('list', { name: '找到的团队空间', exact: true }).getByRole('button', { name: space.name, exact: true }).click()
    await page.getByRole('button', { name: '转移', exact: true }).click()
    await page.getByRole('dialog', { name: `把 1 份文档转移到 ${space.name}？` }).getByRole('button', { name: '转移', exact: true }).click()
    await expect(page.getByRole('status').filter({ hasText: `已把 1 份文档转移到 ${space.name}` })).toBeVisible()

    await loginThroughApi(anotherDevice, receiver)
    await anotherDevice.setViewportSize(DOC_VIEWPORT)
    await openAndEnterEditing(anotherDevice, documentId, 'steady')
    await expectSampleImagesPainted(anotherDevice)
    await focusDoc(anotherDevice)
    await anotherDevice.keyboard.insertText('接手之后写的')
    await saveAndWait(anotherDevice)
    expect((await savedContent(anotherDevice, documentId)).text).toContain('接手之后写的')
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
