// A19 正文里有外站图片地址的文字文档（M6-P6 S3；表格的同一件事在 specs/editor/image-policy.spec.ts）：保存接口拒收这样的地址（规则 image-source），
// 只有从别的途径写进库的数据里才会有。打开、编辑、换环绕方式、撤销重做、重新加载图片、看历史都不向第三方发请求，画的是占位；保存时说明是图片的问题，
// 删掉那几张就存得上。两张图片的地址指向本机的目标服务，以它零命中为准（浏览器的请求记录有盲区，见 support/external-requests.ts）。
// 用到探针与测试构建：标签 @test-build
import type { TargetServer } from '../../support/servers.ts'
import { historyPreviewPagePath } from '@nerve-office/contracts'
import { createDocDocument, createUser } from '../../support/database.ts'
import { clickAt, DOC_VIEWPORT, inserted, QUIET_MS, reenterEditing, stream, wait } from '../../support/doc-editing.ts'
import { prepareDocHistory } from '../../support/doc-history.ts'
import { chooseWrapOption, docImages, expectImagePlaceholder, selectImage } from '../../support/doc-images.ts'
import { redoByShortcut, undoByShortcut } from '../../support/doc-ime.ts'
import { docSnapshot } from '../../support/doc-probe.ts'
import { convergedTemplate, instantiate } from '../../support/doc-roundtrip.ts'
import { focusInDocInput } from '../../support/doc-tables.ts'
import { expect, test } from '../../support/fixtures.ts'
import { replaceHistorySnapshot } from '../../support/history.ts'
import { liftFaultAndRetryImages } from '../../support/image-editor.ts'
import { startTargetServer } from '../../support/servers.ts'
import { loginThroughApi } from '../../support/session.ts'
import { EDITOR_TEST_TIMEOUT, openReader, saveAndWait, saveButton, savedContent, waitForEditorAccess } from '../../support/sheet.ts'

test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

/** 样本 doc-all 里的两张：嵌入型、四周型 */
const INLINE = 'H2Qtn4'
const FLOAT = 'psivdm'

test.describe('A19 文字文档里的外站图片地址', { tag: '@test-build' }, () => {
  let target: TargetServer
  /** 两张图片的地址：目标服务上的 */
  let foreign: readonly string[]

  test.beforeEach(async () => {
    target = await startTargetServer()
    foreign = [`${target.origin}/foreign-inline.png`, `${target.origin}/foreign-float.png?size=big`]
  })

  test.afterEach(async () => {
    try {
      expect(target.requests(), '一个请求也没有发到第三方').toEqual([])
    }
    finally {
      await target.close()
    }
  })

  test('A19 打开、编辑、换环绕方式、重新加载图片都不去取外站的图片，画占位；存不上时说明是图片的问题，删掉之后存得上', async ({ page }) => {
    const owner = await createUser('doc-foreign', '作者')
    const documentId = await createDocDocument(owner, '从别处写进来的文档', { snapshotFor: unitId => instantiate(convergedTemplate('doc-all'), { unitId, images: foreign }) })
    await page.setViewportSize(DOC_VIEWPORT)
    await loginThroughApi(page, owner)

    await openReader(page, documentId, 'steady')
    expect(docImages(await docSnapshot(page)).map(image => image.source), '样本里确实是外站的地址').toEqual(foreign)
    const notice = page.getByText('部分图片暂时无法显示', { exact: true })
    await expect(notice).toBeVisible()
    await expectImagePlaceholder(page, INLINE)
    await expectImagePlaceholder(page, FLOAT)
    // 重试先重新读文档的详情，再读图片：等它做完，仍是占位。上面的说明这时没有了（DEF-110）
    await liftFaultAndRetryImages(page, async () => {}, response => new URL(response.url()).pathname === `/api/documents/${documentId}`)
    await expect(page.getByText('正在重新加载图片…', { exact: true })).toHaveCount(0)
    await expectImagePlaceholder(page, INLINE)
    await expectImagePlaceholder(page, FLOAT)

    await reenterEditing(page)
    await expectImagePlaceholder(page, FLOAT)
    const base = await stream(page)
    const at = base.indexOf('居中段落') + 2
    await clickAt(page, at)
    await expect.poll(async () => focusInDocInput(page), { message: '焦点在正文里' }).toBe(true)
    await page.keyboard.insertText('接着写')
    expect(await stream(page)).toBe(inserted(base, at, '接着写'))
    await wait(page, QUIET_MS)

    const layout = async () => docImages(await docSnapshot(page)).find(image => image.drawingId === FLOAT)?.layoutType
    expect(await layout(), '前提：四周型').toBe(3)
    await selectImage(page, FLOAT)
    await chooseWrapOption(page, '上下型')
    await expect.poll(layout, { message: '成了上下型' }).toBe(6)
    await expectImagePlaceholder(page, FLOAT)
    await wait(page, QUIET_MS)
    await undoByShortcut(page)
    await expect.poll(layout, { message: '撤销' }).toBe(3)
    await expectImagePlaceholder(page, FLOAT)
    await redoByShortcut(page)
    await expect.poll(layout, { message: '重做' }).toBe(6)
    await expectImagePlaceholder(page, FLOAT)

    await saveButton(page).click()
    await expect(page.getByText(/^保存失败：文字文档里有不能保存的图片。/), '说明是哪里的问题').toBeVisible()

    for (const id of [FLOAT, INLINE]) {
      await selectImage(page, id)
      await page.keyboard.press('Backspace')
    }
    await expect.poll(async () => docImages(await docSnapshot(page))).toEqual([])
    await saveAndWait(page)
    const saved = (await savedContent(page, documentId)).text
    expect(saved).toContain('接着写')
    expect(saved, '外站的地址不在了').not.toContain(target.origin)
  })

  test('A19 历史里的一版有外站图片：预览照常打开、画占位，不去取它', async ({ page }) => {
    const { documentId, history, text } = await prepareDocHistory(page, 'doc-foreign-history')
    await replaceHistorySnapshot(history.id, instantiate(convergedTemplate('doc-all'), { unitId: (JSON.parse(text) as { readonly id: string }).id, images: foreign }))
    await page.setViewportSize(DOC_VIEWPORT)
    await page.goto(historyPreviewPagePath(documentId, history.id))
    await waitForEditorAccess(page, 'read')
    expect(docImages(await docSnapshot(page)).map(image => image.source), '前提：这一版里是外站的地址').toEqual(foreign)
    await expectImagePlaceholder(page, INLINE)
    await expectImagePlaceholder(page, FLOAT)
  })
})
