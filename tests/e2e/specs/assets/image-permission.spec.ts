// US-M6-14 正在显示的图片，读权没了就清掉（M6-P5 S4，DEF-088；ADR-023 的 M6-P5 补充，A09）。
// 图片的读权按文档求并集：这份文档里的一张图片，可能只因为另一份文档才读得到。那份文档撤权、这份的权限不变时，服务端拒绝新的读取，
// 已经画出来的也要在一轮核对（30 秒）之内清掉。核对只问读不读得到，不下载字节。
// 前置：每张图片只与一份“图片的出处”有登记的引用；正文里也有它的那一份直接写库、不登记引用（经接口保存时，作者读得到就会登记），
// 历史预览的那一份经接口存出历史，再删掉它自己的登记。
// 阅读中的文字文档、编辑中的表格、历史预览各一条，另有一条是别人删掉了图片；时间用 Playwright 的时钟拨
import type { Page, Request } from '@playwright/test'
import type { TestUser } from '../../support/database.ts'
import { historyPreviewPagePath } from '@nerve-office/contracts'
import { saveAssetSnapshot, uploadAsset } from '../../support/asset-protocol.ts'
import { createDocDocument, createDocument, createUser, grantDocument, revokeGrant, withDatabase } from '../../support/database.ts'
import { DOC_VIEWPORT } from '../../support/doc-editing.ts'
import { prepareDocHistory } from '../../support/doc-history.ts'
import { docImages, expectImagePainted, expectImagePlaceholder, selectImage } from '../../support/doc-images.ts'
import { docSnapshot } from '../../support/doc-probe.ts'
import { convergedTemplate, instantiate, ROUNDTRIP_IMAGES } from '../../support/doc-roundtrip.ts'
import { expect, test } from '../../support/fixtures.ts'
import { expectImagePixels, expectImagePlaceholderPixels } from '../../support/image-editor.ts'
import { imageSample } from '../../support/image-sample.ts'
import { nextFrames } from '../../support/read-only.ts'
import { loginThroughApi } from '../../support/session.ts'
import { cellOf, EDITOR_TEST_TIMEOUT, openAndEnterEditing, openReader, saveAndWait, savedContent, typeInCell, waitForEditorAccess } from '../../support/sheet.ts'

test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

const CHECK_MS = 30_000
const FAILED = '部分图片暂时无法显示'
/** 历史预览的说明是另一句，后面跟着“重新打开” */
const PREVIEW_FAILED = '部分图片未能显示，可重新确认权限后重试。'

interface Scene {
  readonly owner: TestUser
  readonly reader: TestUser
  /** 图片的地址 */
  readonly urls: readonly string[]
  /** 每张图片的出处：撤掉它们的授权 */
  readonly sourceIds: readonly string[]
}

/** 每个地址另存一份只有它的表格（登记引用），授权给读者：图片的出处 */
async function saveSources(page: Page, owner: TestUser, reader: TestUser, urls: readonly string[]): Promise<string[]> {
  const sourceIds: string[] = []
  for (const url of urls) {
    const sourceId = await createDocument(owner, '图片的出处')
    await saveAssetSnapshot(page, sourceId, imageSample((await savedContent(page, sourceId)).snapshot.id, url))
    await grantDocument(sourceId, reader, 'viewer', owner)
    sourceIds.push(sourceId)
  }
  return sourceIds
}

/** 作者上传几张图片，各有一份出处；读者只能经出处读到它们 */
async function borrowedImages(page: Page, prefix: string, count: number): Promise<Scene> {
  const owner = await createUser(`${prefix}-a`, '作者')
  const reader = await createUser(`${prefix}-b`, '读者')
  await loginThroughApi(page, owner)
  const urls: string[] = []
  for (const image of ROUNDTRIP_IMAGES.slice(0, count))
    urls.push((await uploadAsset(page, ...image.upload)).url)
  return { owner, reader, urls, sourceIds: await saveSources(page, owner, reader, urls) }
}

/** 做 act（拨时钟、回到前台），等随之而来的一轮核对有了答复、页面处理完 */
async function checkedAfter(page: Page, act: () => Promise<unknown>): Promise<void> {
  const answered = page.waitForResponse(response => new URL(response.url()).pathname === '/api/assets/readable')
  await act()
  await (await answered).finished()
  await nextFrames(page)
}

/** 核对的请求；page 发出的读图片的请求也记下来（不许重新下载） */
function watchImages(page: Page): { readonly checks: Request[], readonly downloads: Request[] } {
  const watched = { checks: [] as Request[], downloads: [] as Request[] }
  page.on('request', (request) => {
    const { pathname } = new URL(request.url())
    if (pathname === '/api/assets/readable')
      watched.checks.push(request)
    else if (pathname.startsWith('/api/assets/'))
      watched.downloads.push(request)
  })
  return watched
}

test.describe('US-M6-14 正在显示的图片，读权没了就清掉（M6-P5 S4）', { tag: '@test-build' }, () => {
  test('US-M6-14 文字文档：图片的出处撤权之后，一轮核对就清掉、换成占位；正文与文档的权限不变，没有重新下载', async ({ page, anotherDevice }) => {
    const { owner, reader, urls, sourceIds } = await borrowedImages(page, 'img-perm-doc', 2)
    const documentId = await createDocDocument(owner, '借来的图片', { snapshotFor: unitId => instantiate(convergedTemplate('doc-all'), { unitId, images: urls }) })
    await grantDocument(documentId, reader, 'viewer', owner)
    await anotherDevice.setViewportSize(DOC_VIEWPORT)
    await anotherDevice.clock.install()
    await loginThroughApi(anotherDevice, reader)
    await openReader(anotherDevice, documentId, 'steady')
    const images = docImages(await docSnapshot(anotherDevice))
    for (const { drawingId } of images)
      await expectImagePainted(anotherDevice, drawingId)
    const watched = watchImages(anotherDevice)

    await checkedAfter(anotherDevice, async () => anotherDevice.clock.fastForward(CHECK_MS))
    expect(watched.checks, '一轮核对').toHaveLength(1)
    for (const { drawingId } of images)
      await expectImagePainted(anotherDevice, drawingId)
    await expect(anotherDevice.getByText(FAILED, { exact: true })).toHaveCount(0)

    for (const sourceId of sourceIds)
      await revokeGrant(sourceId, reader)
    await anotherDevice.clock.fastForward(CHECK_MS)
    for (const { drawingId } of images)
      await expectImagePlaceholder(anotherDevice, drawingId)
    await expect(anotherDevice.getByText(FAILED, { exact: true })).toBeVisible()
    await expect(anotherDevice.locator('#document-editor')).toHaveAttribute('data-editor-access', 'read')
    expect(watched.downloads, '没有重新下载').toEqual([])
  })

  test('US-M6-14 文字文档：别人删掉一张图并保存之后，还停在旧版本上的阅读页把它换成占位；点“有更新”换上新版本，提示随之消失', async ({ page, anotherDevice }) => {
    const scene = await prepareDocHistory(page, 'img-perm-gone')
    const reader = await createUser('img-perm-gone-b', '读者')
    await grantDocument(scene.documentId, reader, 'viewer', scene.owner)
    const [kept = '', gone = ''] = docImages(scene.text).map(({ drawingId }) => drawingId)
    expect(gone, '样本里有两张图片').not.toBe('')
    await anotherDevice.setViewportSize(DOC_VIEWPORT)
    await anotherDevice.clock.install()
    await loginThroughApi(anotherDevice, reader)
    await openReader(anotherDevice, scene.documentId, 'steady')
    for (const drawingId of [kept, gone])
      await expectImagePainted(anotherDevice, drawingId)

    await page.setViewportSize(DOC_VIEWPORT)
    await openAndEnterEditing(page, scene.documentId, 'steady')
    await selectImage(page, gone)
    await page.keyboard.press('Delete')
    await saveAndWait(page)
    await anotherDevice.clock.fastForward(CHECK_MS)
    await expectImagePlaceholder(anotherDevice, gone)
    await expectImagePainted(anotherDevice, kept)
    await expect(anotherDevice.getByText(FAILED, { exact: true })).toBeVisible()

    await anotherDevice.getByRole('button', { name: '有更新，点击刷新', exact: true }).click()
    await expect.poll(async () => docImages(await docSnapshot(anotherDevice)).map(({ drawingId }) => drawingId), { message: '换上了新版本' }).toEqual([kept])
    await expectImagePainted(anotherDevice, kept)
    await expect(anotherDevice.getByText(FAILED, { exact: true })).toHaveCount(0)
  })

  test('US-M6-14 表格，正在编辑：图片的出处撤权之后，回到前台就当即核对、换成占位，不等下一轮；编辑权还在，照常编辑、保存，图片的地址不变', async ({ page, anotherDevice }) => {
    const { owner, reader, urls: [url = ''], sourceIds } = await borrowedImages(page, 'img-perm-sheet', 1)
    const documentId = await createDocument(owner, '借来的图片', unitId => imageSample(unitId, url))
    await grantDocument(documentId, reader, 'editor', owner)
    await loginThroughApi(anotherDevice, reader)
    await openAndEnterEditing(anotherDevice, documentId, 'steady')
    // 样本图片盖着 C3～D6：C4 这一格里红、蓝两色都有，换成占位之后灰线也经过它
    await expectImagePixels(anotherDevice, 'C4')
    const watched = watchImages(anotherDevice)
    for (const sourceId of sourceIds)
      await revokeGrant(sourceId, reader)
    await checkedAfter(anotherDevice, async () => anotherDevice.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))))
    await expectImagePlaceholderPixels(anotherDevice, 'C4')
    await expect(anotherDevice.getByText(FAILED, { exact: true })).toBeVisible()
    // 样本的行高与默认的不同，点格子的助手按默认的算：用不受影响的 A1（原来是“绘制哨兵”）
    await typeInCell(anotherDevice, 'A1', '照常编辑')
    await saveAndWait(anotherDevice)
    const saved = await savedContent(page, documentId)
    expect(cellOf(saved.snapshot, 'A1')?.v).toBe('照常编辑')
    expect(saved.text).toContain(url)
    expect(watched.downloads, '没有重新下载').toEqual([])
  })

  test('US-M6-14 历史预览（文字文档）：图片的出处撤权之后，一轮核对就清掉、换成占位；预览还在，没有重新下载', async ({ page, anotherDevice }) => {
    const scene = await prepareDocHistory(page, 'img-perm-history')
    const reader = await createUser('img-perm-history-b', '读者')
    await grantDocument(scene.documentId, reader, 'editor', scene.owner)
    const images = docImages(scene.text)
    const sourceIds = await saveSources(page, scene.owner, reader, images.map(({ source }) => source))
    await withDatabase(async (client) => {
      await client.query('DELETE FROM document_checkpoint_assets WHERE checkpoint_id IN (SELECT id FROM document_checkpoints WHERE source_document_id = $1)', [scene.documentId])
      await client.query('DELETE FROM document_asset_links WHERE document_id = $1', [scene.documentId])
    })
    await anotherDevice.setViewportSize(DOC_VIEWPORT)
    await anotherDevice.clock.install()
    await loginThroughApi(anotherDevice, reader)
    await anotherDevice.goto(historyPreviewPagePath(scene.documentId, scene.history.id))
    await waitForEditorAccess(anotherDevice, 'read')
    for (const { drawingId } of images)
      await expectImagePainted(anotherDevice, drawingId)
    const watched = watchImages(anotherDevice)
    for (const sourceId of sourceIds)
      await revokeGrant(sourceId, reader)
    await anotherDevice.clock.fastForward(CHECK_MS)
    for (const { drawingId } of images)
      await expectImagePlaceholder(anotherDevice, drawingId)
    await expect(anotherDevice.getByRole('status').filter({ hasText: PREVIEW_FAILED })).toBeVisible()
    await expect(anotherDevice.locator('#document-editor'), '预览还在').toBeVisible()
    expect(watched.downloads, '没有重新下载').toEqual([])
  })
})
