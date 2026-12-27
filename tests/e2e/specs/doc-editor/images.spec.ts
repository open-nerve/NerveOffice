// US-M6-05 文字文档的图片：插入与编辑（M6-P4 S4 spec §8；P4 设计 §3.5。粘贴与拖放是 S5 的）。平台接管 SDK 的两条插入命令：
// - 入口：功能区“插入 → 图片”、段落把手（空段落的“插入图片”、“在下方插入 → 插入图片”）、`/` 菜单、功能搜索；
// - 几张逐张上传、逐张插入，中间一张失败时前面的留着；上传期间接着打字、移动光标，图片仍插在开始时的地方，光标不被抢走；
// - 表格里、离线时不能插，按钮灰着，灰不掉的入口说明原因；
// - 选中图片之后两个删除键都能删，Esc 离开；光标去了别处就不再选中；五种环绕；读取失败的占位与重试，退出登录与换回本人；上传还没完时退出编辑。
// 文档是回归样本 doc-all 的收敛形态（内联图片 H2Qtn4、四周型的浮动图片 psivdm、一张 3 行 3 列的空表格）。视口 1280×1400。
// 用到探针与测试构建：标签 @test-build
import type { Page } from '@playwright/test'
import type { DocImage, SampleImage } from '../../support/doc-images.ts'
import { DOC_TABLE_TOKENS } from '@nerve-office/contracts'
import { createUser, grantDocument } from '../../support/database.ts'
import { cellAt, centerOf, clickAt, DOC_VIEWPORT, drawingRect, expectCaret, expectDrawingAt, expectTypingAt, inserted, openDoc, paragraphEnd, QUIET_MS, reenterEditing, stream, wait } from '../../support/doc-editing.ts'
import { closeFind, findOnly } from '../../support/doc-find.ts'
import { bodyOf, chooseFromRibbon, expectSavedAndReopened, LINE_INSET, paragraphOf } from '../../support/doc-format.ts'
import { chooseImages, chooseWrapOption, docImages, expectImagePainted, expectImagePlaceholder, holdUploads, imageOperation, imagePanel, imageToolbar, openWrapMenu, ribbonImageButton, selectImage, toolbarWrapStyle, watchUploads, wrapOptions } from '../../support/doc-images.ts'
import { commitGroup, composingGroups, dispatchImeGroups, redoByShortcut, undoByShortcut } from '../../support/doc-ime.ts'
import { docContentOf, docSnapshot, docViewState, executeDocCommand, focusDoc, setDocSelection } from '../../support/doc-probe.ts'
import { caretPointAt, chooseFromParagraphMenu, chooseFromTableMenu, focusInDocInput, ribbonTab } from '../../support/doc-tables.ts'
import { expect, test } from '../../support/fixtures.ts'
import { liftFaultAndRetryImages } from '../../support/image-editor.ts'
import { pressUniverShortcut } from '../../support/keyboard.ts'
import { logoutWithOpenEditor } from '../../support/logout.ts'
import { nextFrames } from '../../support/read-only.ts'
import { loginThroughApi, loginThroughUi } from '../../support/session.ts'
import { createDocumentThroughApi, EDITOR_TEST_TIMEOUT, holdLeaseRelease, openAndEnterEditing, openReader, saveAndCapture, saveAndWait, savedContent, saveStatus, startExitInPlace, waitForEditorAccess } from '../../support/sheet.ts'

// 打开编辑器的用例：整份 spec 放宽时限（support/sheet.ts 里有实测数字与理由）
test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

const PNG: SampleImage = 'rgba-text.png'
const PLATFORM_ADDRESS = /^\/api\/assets\/[\da-f-]{36}$/
/** 样本里的内联图片 */
const INLINE_IMAGE = 'H2Qtn4'
/** 段落样式“标题2”（SDK 的 NamedStyleType.HEADING_2，同 format.spec.ts） */
const HEADING_2 = 5

const BUSY = '正在插入图片…'
const CANCELLED = '已取消插入图片。'
const OFFLINE = '离线时不能插入图片，联网后可用。'
const FAILED_IN_TABLE = '插入图片未完成。表格里不能放图片。'
const done = (count: number): string => `插入图片已完成。已插入 ${count}/${count} 张图片。`

/** 切到“插入”页签，点“图片”，选这几张 */
async function insertFromRibbon(page: Page, names: readonly SampleImage[] = [PNG]): Promise<void> {
  await ribbonTab(page, '插入').click()
  await chooseImages(page, async () => ribbonImageButton(page).click(), names)
}

/** 正文里的图片 */
async function images(page: Page): Promise<DocImage[]> {
  return docImages(await docSnapshot(page))
}

/** 占位在偏移 at 的那张图片；没有时报错 */
async function imageAt(page: Page, at: number): Promise<DocImage> {
  const image = (await images(page)).find(item => item.at === at)
  if (image === undefined)
    throw new Error(`偏移 ${at} 处没有图片`)
  return image
}

/** 插进一张之后：撤销一次回到 before，重做一次图片回来、画得出来 */
async function expectImageOneStep(page: Page, before: string, at: number): Promise<void> {
  const after = await stream(page)
  const { drawingId } = await imageAt(page, at)
  await wait(page, QUIET_MS)
  await undoByShortcut(page)
  await expect.poll(async () => stream(page), { message: '一步撤销' }).toBe(before)
  await redoByShortcut(page)
  await expect.poll(async () => stream(page), { message: '重做回来' }).toBe(after)
  await expectImagePainted(page, drawingId)
  await wait(page, QUIET_MS)
}

test.describe('US-M6-05 插入图片（M6-P4 S4）', { tag: '@test-build' }, () => {
  test('US-M6-05 从功能区插入：图片画出来，焦点在正文、接着打的字在它后面；撤销重做各一步；保存重开一致，再进编辑没有多出修改', async ({ page }) => {
    const documentId = await openDoc(page, 'images-ribbon')
    const base = await stream(page)
    const at = base.indexOf('居中段落') + 2
    await clickAt(page, at)
    await insertFromRibbon(page)
    await expect(imageOperation(page)).toHaveText(done(1))
    expect(await stream(page)).toBe(inserted(base, at, '\b'))
    const image = await imageAt(page, at)
    expect(image.layoutType, '嵌入型').toBe(0)
    expect(image.source, '平台的相对地址').toMatch(PLATFORM_ADDRESS)
    await expectImagePainted(page, image.drawingId)
    const withImage = await stream(page)
    await expectCaret(page, at + 1, '光标在图片后面')
    await expectTypingAt(page, at + 1, '后')
    const typed = await stream(page)

    await wait(page, QUIET_MS)
    await undoByShortcut(page)
    expect(await stream(page), '撤销一次：打的字').toBe(withImage)
    await undoByShortcut(page)
    expect(await stream(page), '再撤销一次：图片').toBe(base)
    expect((await images(page)).map(item => item.drawingId)).not.toContain(image.drawingId)
    await redoByShortcut(page)
    expect(await stream(page)).toBe(withImage)
    await expectImagePainted(page, image.drawingId)
    await redoByShortcut(page)
    expect(await stream(page)).toBe(typed)

    await expectSavedAndReopened(page, documentId)
    await expectImagePainted(page, image.drawingId)
    await reenterEditing(page)
    await expect(saveStatus(page), '再进编辑不算修改').toHaveText('已保存到云端')
    expect((await saveAndCapture(page)).answer.unchanged, '再保存一次：内容没有变').toBe(true)
  })

  test('US-M6-05 空白文档里插第一张：图片在第一段，前面不留空段落', async ({ page }) => {
    await loginThroughApi(page, await createUser('images-blank', '作者'))
    const documentId = await createDocumentThroughApi(page, 'doc')
    await openAndEnterEditing(page, documentId, 'steady')
    await focusDoc(page)
    expect(await stream(page), '前提：只有一个空段落').toBe('\r\n')
    await insertFromRibbon(page)
    await expect(imageOperation(page)).toHaveText(done(1))
    expect(await stream(page)).toBe('\b\r\n')
    await expectImagePainted(page, (await imageAt(page, 0)).drawingId)
    await expectTypingAt(page, 1, '说明')
    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-05 段落把手：“在下方插入”单独成段，空段落的插在本段，各一步撤销重做；之后选“标题2”改的是光标所在的段落，插入位置没有留下来；保存重开一致', async ({ page }) => {
    const documentId = await openDoc(page, 'images-handle')
    const base = await stream(page)
    const below = paragraphEnd(base, '居中段落') + 1
    await chooseImages(page, async () => chooseFromParagraphMenu(page, base.indexOf('居中段落') + 1, ['在下方插入', '插入图片']), [PNG])
    await expect(imageOperation(page)).toHaveText(done(1))
    const first = inserted(base, below, '\b\r')
    expect(await stream(page), '单独成一段').toBe(first)
    await expectImagePainted(page, (await imageAt(page, below)).drawingId)
    await expectImageOneStep(page, base, below)

    await clickAt(page, first.indexOf('文档标题') + 1)
    await ribbonTab(page, '开始').click()
    await chooseFromRibbon(page, 'doc.command.set-paragraph-named-style', '标题2')
    await expect.poll(async () => paragraphOf(bodyOf(await docSnapshot(page)), '文档标题').paragraphStyle?.namedStyleType, { message: '光标所在的段落成了标题2' }).toBe(HEADING_2)
    expect(await stream(page), '没有多出段落').toBe(first)

    const empty = paragraphEnd(first, '居中段落') + 3
    await clickAt(page, empty - 1)
    await page.keyboard.press('Enter')
    await wait(page, QUIET_MS)
    const spaced = await stream(page)
    expect(spaced, '前提：图片下面新起一个空段落').toBe(inserted(first, empty, '\r'))
    await chooseImages(page, async () => chooseFromParagraphMenu(page, empty, ['插入图片']), ['static.webp'])
    await expect(imageOperation(page)).toHaveText(done(1))
    expect(await stream(page), '插在空段落里').toBe(inserted(spaced, empty, '\b'))
    await expectImageOneStep(page, spaced, empty)
    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-05 表格的把手：“在下方插入 → 插入图片”在表格下面单独成段，不并进后面那一段；一步撤销重做；保存重开一致', async ({ page }) => {
    const documentId = await openDoc(page, 'images-table-handle')
    const after = (await stream(page)).indexOf(DOC_TABLE_TOKENS.tableEnd) + 1
    await clickAt(page, after)
    await page.keyboard.insertText('第二章')
    await wait(page, QUIET_MS)
    const base = await stream(page)
    await chooseImages(page, async () => chooseFromTableMenu(page, cellAt(base, 0), ['在下方插入', '插入图片']), [PNG])
    await expect(imageOperation(page)).toHaveText(done(1))
    const withImage = inserted(base, after, '\b\r')
    expect(await stream(page)).toBe(withImage)
    await expectTypingAt(page, after + 1, '图一')
    await wait(page, QUIET_MS)
    await undoByShortcut(page)
    await undoByShortcut(page)
    expect(await stream(page), '图片与它的段落一步撤销').toBe(base)
    await redoByShortcut(page)
    expect(await stream(page), '重做回来').toBe(withImage)
    await expectImagePainted(page, (await imageAt(page, after)).drawingId)
    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-05 `/` 菜单与功能搜索：点“插入图片”、搜到“图片”再选，都打开文件框，图片插在光标所在的地方，各一步撤销重做；保存重开一致', async ({ page }) => {
    const documentId = await openDoc(page, 'images-menus')
    const at = paragraphEnd(await stream(page), '正文段落') + 1
    await clickAt(page, at - 1)
    await page.keyboard.press('Enter')
    await wait(page, QUIET_MS)
    const base = await stream(page)
    await page.keyboard.type('/')
    const option = page.locator('[data-nerve-slash-menu="menu"]').getByRole('option', { name: '插入图片', exact: true })
    await expect(option).toBeVisible()
    // `/` 在打开文件框之前就删去了：扣住上传，等过合并历史的间隔，图片自成一步
    const uploads = await holdUploads(page)
    await chooseImages(page, async () => option.click(), [PNG])
    await expect.poll(uploads.held).toBe(1)
    await wait(page, QUIET_MS)
    uploads.release()
    await expect(imageOperation(page)).toHaveText(done(1))
    const first = inserted(base, at, '\b')
    expect(await stream(page), '`/` 去掉，图片在这个空段落里').toBe(first)
    await expectImageOneStep(page, base, at)

    expect(await executeDocCommand(page, 'ui.operation.open-feature-search')).toEqual({ result: true })
    const search = page.getByRole('dialog', { name: '搜索功能' })
    await search.getByPlaceholder(/输入功能或菜单名称/).fill('图片')
    const result = search.getByRole('option').filter({ hasText: '图片' }).first()
    await expect(result).toBeVisible()
    await chooseImages(page, async () => result.click(), [PNG])
    await expect.poll(async () => stream(page), { message: '第二张接在第一张后面' }).toBe(inserted(base, at, '\b\b'))
    await expect(imageOperation(page)).toHaveText(done(1))
    // “搜索功能”用鼠标选过之后，键盘焦点不一定回到正文（DEF-111）：先点一下
    await expect(search).toHaveCount(0)
    await clickAt(page, base.indexOf('文档标题') + 1)
    await expectImageOneStep(page, first, at + 1)
    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-05 一次选几张：一张一张上传，先后不变，都在一段里；中间一张处理不了时停下，前面的留着、说清插进了几张', async ({ page }) => {
    const documentId = await openDoc(page, 'images-several')
    const uploads = watchUploads(page)
    const base = await stream(page)
    const at = base.indexOf('居中段落') + 2
    await clickAt(page, at)
    await insertFromRibbon(page, [PNG, 'orientation.jpg', 'static.webp'])
    await expect(imageOperation(page)).toHaveText(done(3))
    expect(await stream(page)).toBe(inserted(base, at, '\b\b\b'))
    expect([uploads.count(), uploads.most()], '三次上传，同时只有一个').toEqual([3, 1])
    // 三张尺寸各不相同（JPEG 按方向摆正过）：按尺寸核对先后
    const placed = (await images(page)).filter(image => image.at >= at && image.at < at + 3)
    for (const image of placed)
      await expectImagePainted(page, image.drawingId)
    const natural = await page.evaluate(async sources => Promise.all(sources.map(async (source) => {
      const bitmap = await createImageBitmap(await (await fetch(source)).blob())
      return [bitmap.width, bitmap.height]
    })), placed.map(image => image.source))
    expect(placed.map(({ width, height }) => [width, height]), '画出来的就是这一张').toEqual(natural)

    await insertFromRibbon(page, ['static.webp', 'html-disguised.png', PNG])
    await expect(imageOperation(page)).toHaveText('插入图片未完成。图片无法处理，请检查格式或使用较小的图片。已插入 1/3 张图片。')
    expect(await stream(page), '第一张留着').toBe(inserted(base, at, '\b\b\b\b'))
    expect(uploads.count(), '第三张没有传').toBe(5)
    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-05 上传期间接着写：图片仍插在开始时的地方，光标留在正在写的地方；图片自成一步撤销', async ({ page }) => {
    await openDoc(page, 'images-meanwhile')
    const uploads = await holdUploads(page)
    const base = await stream(page)
    const at = base.indexOf('居中段落') + 2
    await clickAt(page, at)
    await insertFromRibbon(page)
    await expect.poll(uploads.held).toBe(1)
    await expect(imageOperation(page)).toHaveText(BUSY)
    // 先在前面打两个字（位置跟着后移两位），再到后面接着写
    await clickAt(page, base.indexOf('文档标题') + 1)
    await page.keyboard.insertText('甲乙')
    const writing = base.indexOf('右对齐段落') + 2 + 2
    await clickAt(page, writing)
    await page.keyboard.insertText('丙')
    const typed = await stream(page)
    uploads.release()
    await expect(imageOperation(page)).toHaveText(done(1))
    const after = await stream(page)
    expect(after, '仍在“居中段落”的两个字之间').toBe(inserted(typed, at + 2, '\b'))
    await expectCaret(page, writing + 2, '光标还在正在写的地方（图片在前面，跟着后移一位）')
    await wait(page, QUIET_MS)
    await undoByShortcut(page)
    expect(await stream(page), '撤销一次只去掉图片').toBe(typed)
  })

  test('US-M6-05 组字期间上传完了：等组字结束才插，组出来的字一个不少，排在图片后面', async ({ page }) => {
    await openDoc(page, 'images-composing')
    const uploads = await holdUploads(page)
    const base = await stream(page)
    const at = base.indexOf('居中段落') + 2
    await clickAt(page, at)
    await insertFromRibbon(page)
    await expect.poll(uploads.held).toBe(1)
    await dispatchImeGroups(page, composingGroups(['n', 'ni', 'nihao']))
    const uploaded = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/assets')
    uploads.release()
    expect((await uploaded).status()).toBe(201)
    await wait(page, 500)
    expect((await stream(page)).split('\b'), '组字期间不插').toHaveLength(base.split('\b').length)
    await expect(imageOperation(page)).toHaveText(BUSY)
    await dispatchImeGroups(page, [commitGroup('chrome', '你好')])
    await expect(imageOperation(page)).toHaveText(done(1))
    expect(await stream(page)).toBe(inserted(base, at, '\b你好'))
    await expectCaret(page, at + 3, '光标在组出来的字后面')
  })

  test('US-M6-05 选中文字再插入：换掉这几个字；上传期间去了别处，就不换、插在它后面', async ({ page }) => {
    await openDoc(page, 'images-replace')
    const base = await stream(page)
    const at = base.indexOf('居中段落') + 1
    await setDocSelection(page, '居中段落', 1, 3)
    await insertFromRibbon(page)
    await expect(imageOperation(page)).toHaveText(done(1))
    expect(await stream(page)).toBe(`${base.slice(0, at)}\b${base.slice(at + 2)}`)
    await wait(page, QUIET_MS)
    await undoByShortcut(page)
    expect(await stream(page), '撤销一次，字回来').toBe(base)

    const uploads = await holdUploads(page)
    await setDocSelection(page, '居中段落', 1, 3)
    await insertFromRibbon(page)
    await expect.poll(uploads.held).toBe(1)
    await clickAt(page, base.indexOf('文档标题') + 1)
    uploads.release()
    await expect(imageOperation(page)).toHaveText(done(1))
    expect(await stream(page), '字都在').toBe(inserted(base, at + 2, '\b'))
    await expectCaret(page, base.indexOf('文档标题') + 1, '光标不动')
  })

  test('US-M6-05 表格里不放图片：按钮灰着，切走页签再切回来仍灰着；段落把手说明原因；不打开文件框也不上传；回到正文照常', async ({ page }) => {
    await openDoc(page, 'images-table')
    const uploads = watchUploads(page)
    const choosers: unknown[] = []
    page.on('filechooser', chooser => choosers.push(chooser))
    const base = await stream(page)
    await clickAt(page, cellAt(base, 0))
    await ribbonTab(page, '插入').click()
    await expect(ribbonImageButton(page)).toBeDisabled()
    await ribbonTab(page, '开始').click()
    await ribbonTab(page, '插入').click()
    await expect(ribbonImageButton(page), '切走再切回：仍灰着').toBeDisabled()

    await chooseFromParagraphMenu(page, cellAt(base, 0), ['插入图片'])
    await expect(imageOperation(page)).toHaveText(FAILED_IN_TABLE)

    // 选中几个单元格
    const from = await caretPointAt(page, cellAt(base, 0))
    const to = await caretPointAt(page, cellAt(base, 4))
    await page.mouse.move(from.x + 2, from.y + LINE_INSET)
    await page.mouse.down()
    await page.mouse.move(to.x + 2, to.y + LINE_INSET, { steps: 10 })
    await page.mouse.up()
    await expect(ribbonImageButton(page), '选中几个单元格：灰着').toBeDisabled()
    expect(await executeDocCommand(page, 'doc.command.insert-float-image'), '经接口也不行').toEqual({ result: false })
    await expect(imageOperation(page)).toHaveText(FAILED_IN_TABLE)
    expect(await stream(page)).toBe(base)
    expect([choosers.length, uploads.count()], '没有打开文件框，没有上传').toEqual([0, 0])

    await clickAt(page, base.indexOf('居中段落') + 1)
    await expect(ribbonImageButton(page), '回到正文：可用').toBeEnabled()
    await chooseImages(page, async () => ribbonImageButton(page).click(), [PNG])
    await expect(imageOperation(page)).toHaveText(done(1))
  })

  test('US-M6-05 离线：按钮灰着，页头说明；`/` 菜单里点了也说明，不打开文件框；恢复联网之后可用', async ({ page, context }) => {
    await openDoc(page, 'images-offline')
    const base = await stream(page)
    const at = paragraphEnd(base, '正文段落') + 1
    await clickAt(page, at - 1)
    await page.keyboard.press('Enter')
    await ribbonTab(page, '插入').click()
    await expect(ribbonImageButton(page)).toBeEnabled()
    // 点过页签，键盘焦点在页签上：回到新的空行再打字
    await clickAt(page, at)
    const notice = page.locator('[data-slot="image-offline"]')
    await expect(notice).toHaveCount(0)
    const choosers: unknown[] = []
    page.on('filechooser', chooser => choosers.push(chooser))
    await context.setOffline(true)
    try {
      await expect(ribbonImageButton(page)).toBeDisabled()
      await expect(notice).toHaveText(OFFLINE)
      await page.keyboard.type('/')
      await page.locator('[data-nerve-slash-menu="menu"]').getByRole('option', { name: '插入图片', exact: true }).click()
      await expect(imageOperation(page)).toHaveText(`插入图片未完成。${OFFLINE}`)
      expect(choosers).toEqual([])
    }
    finally {
      await context.setOffline(false)
    }
    await expect(notice).toHaveCount(0)
    await expect(ribbonImageButton(page)).toBeEnabled()
    await clickAt(page, base.indexOf('居中段落') + 1)
    await chooseImages(page, async () => ribbonImageButton(page).click(), [PNG])
    await expect(imageOperation(page)).toHaveText(done(1))
  })

  test('US-M6-05 上传还没完时退出编辑：取消、说明，图片既不留在阅读里，也不留在重新打开的文档里', async ({ page }) => {
    const documentId = await openDoc(page, 'images-exit')
    const base = await stream(page)
    const uploads = await holdUploads(page)
    const lease = await holdLeaseRelease(page, documentId)
    await clickAt(page, base.indexOf('居中段落') + 2)
    await insertFromRibbon(page)
    await expect.poll(uploads.held).toBe(1)
    await startExitInPlace(page)
    await expect(imageOperation(page), '开始退出就取消').toHaveText(CANCELLED)
    // 停在释放编辑权这一步：最后一次捕获已经过去，这时才放行上传
    await expect.poll(lease.seen).toBe(true)
    uploads.release()
    await wait(page, 500)
    lease.letGo()
    await waitForEditorAccess(page, 'read', 'steady')
    expect(await stream(page), '阅读里没有').toBe(base)
    await openReader(page, documentId, 'steady')
    expect(await stream(page), '重新打开也没有').toBe(base)
  })
})

test.describe('US-M6-05 选中、环绕与显示（M6-P4 S4）', { tag: '@test-build' }, () => {
  test('US-M6-05 选中图片之后按 Backspace、Delete 都能删掉它，撤销回来；按 Esc 离开，接着打的字在图片后面、不替换它', async ({ page }) => {
    await openDoc(page, 'images-keys')
    const base = await stream(page)
    const { at } = (await images(page)).find(image => image.drawingId === INLINE_IMAGE) ?? { at: -1 }
    for (const key of ['Backspace', 'Delete']) {
      await selectImage(page, INLINE_IMAGE)
      await page.keyboard.press(key)
      await expect.poll(async () => stream(page), { message: `${key}：删掉图片` }).toBe(`${base.slice(0, at)}${base.slice(at + 1)}`)
      await expect(imageToolbar(page)).toHaveCount(0)
      await wait(page, QUIET_MS)
      await undoByShortcut(page)
      expect(await stream(page), `${key}：撤销回来`).toBe(base)
      await expectImagePainted(page, INLINE_IMAGE)
    }
    await selectImage(page, INLINE_IMAGE)
    await page.keyboard.press('Escape')
    await expect(imageToolbar(page), 'Esc：取消选中').toHaveCount(0)
    await expectTypingAt(page, at + 1, '后')
    expect((await images(page)).map(image => image.drawingId)).toContain(INLINE_IMAGE)
  })

  test('US-M6-05 选中图片之后光标去了别处，图片就不再选中：再插一张、撤销别处的字、查找跳过去，之后的退格都不删图片', async ({ page }) => {
    await openDoc(page, 'images-left')
    const opened = await stream(page)
    const word = opened.indexOf('居中段落')
    await clickAt(page, word + 2)
    await page.keyboard.insertText('甲乙')
    await wait(page, QUIET_MS)
    await selectImage(page, INLINE_IMAGE)
    await undoByShortcut(page)
    await expectCaret(page, word + 2, '撤销把光标带到了那两个字原来的地方')
    await expect(imageToolbar(page), '撤销之后图片不再选中').toHaveCount(0)
    await page.keyboard.press('Backspace')
    await expect.poll(async () => stream(page), { message: '退格删的是光标前面的字' }).toBe(`${opened.slice(0, word + 1)}${opened.slice(word + 2)}`)
    await wait(page, QUIET_MS)
    await undoByShortcut(page)

    await selectImage(page, INLINE_IMAGE)
    await pressUniverShortcut(page, 'F')
    await findOnly(page, '居中段落')
    await expect(imageToolbar(page), '找到之后图片不再选中').toHaveCount(0)
    await closeFind(page)
    await expect.poll(async () => focusInDocInput(page), { message: '查找面板关上，焦点回到正文' }).toBe(true)
    await page.keyboard.press('Backspace')
    await expect.poll(async () => stream(page), { message: '退格删的是找到的字' }).toBe(`${opened.slice(0, word)}${opened.slice(word + 4)}`)
    await wait(page, QUIET_MS)
    await undoByShortcut(page)
    expect(await stream(page), '前提：回到打开时的样子').toBe(opened)

    const { at } = (await images(page)).find(image => image.drawingId === INLINE_IMAGE) ?? { at: -1 }
    await selectImage(page, INLINE_IMAGE)
    await insertFromRibbon(page)
    await expect(imageOperation(page)).toHaveText(done(1))
    const withImage = inserted(opened, at + 1, '\b')
    expect(await stream(page), '插在选中的图片后面，不换掉它').toBe(withImage)
    await expect(imageToolbar(page), '插完之后原来那张不再选中').toHaveCount(0)
    await expectTypingAt(page, at + 2, '说')
    await page.keyboard.press('Backspace')
    await expect.poll(async () => stream(page), { message: '退格只删刚打的字' }).toBe(withImage)
  })

  test('US-M6-05 键盘焦点不在正文时（点过页头、功能区的页签，按过保存），第一次点图片就选中它', async ({ page }) => {
    await openDoc(page, 'images-first-click')
    const { at } = (await images(page)).find(image => image.drawingId === INLINE_IMAGE) ?? { at: -1 }
    const leave = async (): Promise<void> => {
      await page.keyboard.press('Escape')
      await expectTypingAt(page, at + 1, '后')
    }
    await page.mouse.click(600, 20)
    expect(await focusInDocInput(page), '前提：点过页头的空白处，焦点不在正文').toBe(false)
    await selectImage(page, INLINE_IMAGE)
    await leave()
    // 点按钮在 Safari 上不移动焦点，后两种只看结果
    await ribbonTab(page, '插入').click()
    await selectImage(page, INLINE_IMAGE)
    await leave()
    await saveAndWait(page)
    await selectImage(page, INLINE_IMAGE)
  })

  test('US-M6-05 由嵌入型改成浮动：四周型、衬于文字下方、浮于文字上方都留在画面上原来的地方，撤销回到嵌入型也不动', async ({ page }) => {
    await openDoc(page, 'images-wrap-place')
    const titleEnd = paragraphEnd(await stream(page), '文档标题')
    const place = await drawingRect(page, INLINE_IMAGE)
    for (const label of ['四周型', '衬于文字下方', '浮于文字上方']) {
      await test.step(label, async () => {
        await selectImage(page, INLINE_IMAGE)
        await chooseWrapOption(page, label)
        await expect.poll(async () => (await images(page)).find(image => image.drawingId === INLINE_IMAGE)?.layoutType, { message: `成了${label}` }).not.toBe(0)
        await expectDrawingAt(page, INLINE_IMAGE, place, '改成浮动')
        await wait(page, QUIET_MS)
        await clickAt(page, titleEnd)
        await undoByShortcut(page)
        await expectDrawingAt(page, INLINE_IMAGE, place, '撤销')
      })
    }
  })

  test('US-M6-05 浮动的图片拖到别处、换成衬于文字下方之后，点一下正文再撤销、重做：图片画在该在的地方', async ({ page }) => {
    await openDoc(page, 'images-floating-undo')
    const titleEnd = paragraphEnd(await stream(page), '文档标题')
    await selectImage(page, INLINE_IMAGE)
    await chooseWrapOption(page, '浮于文字上方')
    await wait(page, QUIET_MS)
    const from = await drawingRect(page, INLINE_IMAGE)
    const to = { x: from.x + 180, y: from.y + 230 }

    await test.step('拖动', async () => {
      await selectImage(page, INLINE_IMAGE)
      const { x, y } = centerOf(from)
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x + 90, y + 115, { steps: 5 })
      await page.mouse.move(x + 180, y + 230, { steps: 5 })
      await page.mouse.up()
      await expectDrawingAt(page, INLINE_IMAGE, to, '拖到别处')
      await wait(page, QUIET_MS)
      await clickAt(page, titleEnd)
      await undoByShortcut(page)
      await expectDrawingAt(page, INLINE_IMAGE, from, '撤销回到原处')
      await redoByShortcut(page)
      await expectDrawingAt(page, INLINE_IMAGE, to, '重做又到那里')
    })

    await test.step('换成衬于文字下方', async () => {
      await wait(page, QUIET_MS)
      await selectImage(page, INLINE_IMAGE)
      await chooseWrapOption(page, '衬于文字下方')
      await expectDrawingAt(page, INLINE_IMAGE, to, '位置不变')
      await wait(page, QUIET_MS)
      await clickAt(page, titleEnd)
      await undoByShortcut(page)
      await expect.poll(async () => (await images(page)).find(image => image.drawingId === INLINE_IMAGE)?.behindDoc, { message: '撤销' }).toBe(0)
      await wait(page, QUIET_MS)
      await expectDrawingAt(page, INLINE_IMAGE, to, '撤销之后位置不变')
      await redoByShortcut(page)
      await expect.poll(async () => (await images(page)).find(image => image.drawingId === INLINE_IMAGE)?.behindDoc, { message: '重做' }).toBe(1)
      await wait(page, QUIET_MS)
      await expectDrawingAt(page, INLINE_IMAGE, to, '重做之后位置不变')
    })
  })

  test('US-M6-05 五种环绕：从浮动工具栏逐个选，各一步撤销重做，保存之后在别处打开还是它，工具栏标着现在的；侧栏里没有“排列”与“位置”', async ({ page, anotherDevice }) => {
    const author = await createUser('images-wrap', '作者')
    const documentId = await openDoc(page, 'images-wrap', undefined, author)
    await loginThroughApi(anotherDevice, author)
    await anotherDevice.setViewportSize(DOC_VIEWPORT)
    // 插在一行字的后面：改成浮动之后图片留在原处，那里没有字。衬于文字下方时，字盖住的地方点到的是字，选不中图片
    const at = paragraphEnd(await stream(page), '四级标题')
    await clickAt(page, at)
    await insertFromRibbon(page)
    await expect(imageOperation(page)).toHaveText(done(1))
    const { drawingId } = await imageAt(page, at)
    const look = async (): Promise<unknown> => {
      const image = (await images(page)).find(item => item.drawingId === drawingId)
      return [image?.layoutType, image?.behindDoc]
    }
    const titleEnd = paragraphEnd(await stream(page), '文档标题')
    let before: unknown = [0, 0]
    let current = '嵌入型'
    expect(await look(), '前提：插进来是嵌入型').toEqual(before)
    await wait(page, QUIET_MS)
    for (const [label, layoutType, behindDoc] of [['四周型', 3, 0], ['上下型', 6, 0], ['衬于文字下方', 1, 1], ['浮于文字上方', 1, 0], ['嵌入型', 0, 0]] as const) {
      await test.step(label, async () => {
        await selectImage(page, drawingId)
        expect(await toolbarWrapStyle(page), '工具栏标着现在的').toBe(current)
        await chooseWrapOption(page, label)
        await expect.poll(look, { message: `成了${label}` }).toEqual([layoutType, behindDoc])
        await wait(page, QUIET_MS)
        // 先点一下正文：图片没有选中时撤销、重做，也画在该在的地方（UR-058）
        await clickAt(page, titleEnd)
        await undoByShortcut(page)
        await expect.poll(look, { message: '撤销' }).toEqual(before)
        await redoByShortcut(page)
        await expect.poll(look, { message: '重做' }).toEqual([layoutType, behindDoc])
        before = [layoutType, behindDoc]
        current = label
        const edited = docContentOf(await docSnapshot(page))
        await saveAndWait(page)
        await openReader(anotherDevice, documentId, 'steady')
        expect(docContentOf(await docSnapshot(anotherDevice)), '别处打开的与编辑的相同').toEqual(edited)
        await expectImagePainted(anotherDevice, drawingId)
      })
    }
    await selectImage(page, drawingId)
    await imageToolbar(page).locator('button').nth(1).click()
    await expect(imagePanel(page).getByText('文字环绕', { exact: true }), '图片面板打开').toBeVisible()
    await expect(imagePanel(page).locator('header').filter({ visible: true }), '只有这两块：没有“排列”（层级）与“位置”').toHaveText(['编辑图片', '裁剪', '文字环绕'])
  })

  test('US-M6-05 环绕方式的下拉：第一项点在中间也选得上，选了之后接着撤销、重做、退格；打开又关上，图片仍选中、按键照样到正文（UR-064）', async ({ page }) => {
    await openDoc(page, 'images-wrap-menu')
    const FLOATING = 'psivdm'
    const layout = async () => (await images(page)).find(image => image.drawingId === FLOATING)?.layoutType
    expect(await layout(), '前提：样本里是四周型').toBe(3)
    const tooltip = page.getByRole('tooltip')

    await test.step('打开又关上：再点一次按钮，按 Esc', async () => {
      for (const close of [async () => imageToolbar(page).locator('button').first().click(), async () => page.keyboard.press('Escape')]) {
        await selectImage(page, FLOATING)
        await openWrapMenu(page)
        await close()
        await expect(wrapOptions(page), '下拉关上').toHaveCount(0)
        await expect.poll(async () => focusInDocInput(page), { message: '焦点回到正文' }).toBe(true)
        await expect(imageToolbar(page), '图片仍选中').toBeVisible()
      }
    })

    await test.step('提示框出来之后打开下拉：它收起来，第一项点在中间', async () => {
      await imageToolbar(page).locator('button').first().hover()
      await expect(tooltip, '前提：停在按钮上有提示框').toHaveText('四周型')
      await openWrapMenu(page)
      await expect(tooltip, '下拉打开着时不显示').toHaveCount(0)
      await wrapOptions(page).filter({ hasText: '嵌入型' }).click()
      await expect.poll(layout, { message: '成了嵌入型' }).toBe(0)
    })

    await test.step('不点正文，接着按键', async () => {
      await wait(page, QUIET_MS)
      await undoByShortcut(page)
      await expect.poll(layout, { message: '撤销' }).toBe(3)
      await redoByShortcut(page)
      await expect.poll(layout, { message: '重做' }).toBe(0)
      await page.keyboard.press('Backspace')
      await expect.poll(layout, { message: '退格删掉图片' }).toBeUndefined()
    })
  })

  test('US-M6-05 图片读不出来：说明有图片暂时无法显示，文档照常；“重新加载图片”之后画出来，内容没有变', async ({ page }) => {
    const documentId = await openDoc(page, 'images-retry')
    const at = (await stream(page)).indexOf('居中段落') + 2
    await clickAt(page, at)
    await insertFromRibbon(page)
    await expect(imageOperation(page)).toHaveText(done(1))
    const image = await imageAt(page, at)
    await saveAndWait(page)
    const saved = (await savedContent(page, documentId)).text
    const path = `**${image.source}`
    await page.route(path, async route => route.fulfill({ status: 200, headers: { 'Content-Type': 'image/png', 'X-Asset-Status': '503' }, body: 'controlled unavailable' }))
    await openReader(page, documentId, 'steady')
    await expect(page.getByText('部分图片暂时无法显示', { exact: true })).toBeVisible()
    await expectImagePlaceholder(page, image.drawingId)
    await liftFaultAndRetryImages(page, async () => page.unroute(path))
    await expectImagePainted(page, image.drawingId)
    await expect(page.getByText('部分图片暂时无法显示', { exact: true })).toHaveCount(0)
    await reenterEditing(page)
    expect((await saveAndCapture(page)).answer.unchanged, '占位没有写进文档').toBe(true)
    expect((await savedContent(page, documentId)).text).toBe(saved)
  })

  test('US-M6-05 在别处退出登录：图片收起来，不能再插入；本人重新登录之后图片回来，照常插入', async ({ page, context }) => {
    const author = await createUser('images-session', '作者')
    await openDoc(page, 'images-session', undefined, author)
    const at = (await stream(page)).indexOf('居中段落') + 2
    await clickAt(page, at)
    await insertFromRibbon(page)
    await expect(imageOperation(page)).toHaveText(done(1))
    const { drawingId } = await imageAt(page, at)
    await expectImagePainted(page, drawingId)
    await saveAndWait(page)
    const other = await context.newPage()
    try {
      await other.goto('/')
      await logoutWithOpenEditor(other)
      await expect(page.getByRole('alert').filter({ hasText: '登录已过期或已在别处退出' })).toBeVisible()
      await expectImagePainted(page, drawingId, false)
      await loginThroughUi(other, author)
      await expect(page.getByRole('alert').filter({ hasText: '登录已过期或已在别处退出' })).toHaveCount(0)
      await expectImagePainted(page, drawingId)
    }
    finally {
      await other.close()
    }
    await clickAt(page, at + 1)
    await insertFromRibbon(page)
    await expect(imageOperation(page)).toHaveText(done(1))
    expect((await images(page)).filter(image => [at, at + 1].includes(image.at))).toHaveLength(2)
  })

  test('US-M6-05 查看者照常看到图片，没有插入的入口', async ({ page, anotherDevice }) => {
    const author = await createUser('images-viewer', '作者')
    const documentId = await openDoc(page, 'images-viewer', undefined, author)
    const at = (await stream(page)).indexOf('居中段落') + 2
    await clickAt(page, at)
    await insertFromRibbon(page)
    await expect(imageOperation(page)).toHaveText(done(1))
    const { drawingId } = await imageAt(page, at)
    await saveAndWait(page)
    const viewer = await createUser('images-viewer', '查看者')
    await grantDocument(documentId, viewer, 'viewer', author)
    await loginThroughApi(anotherDevice, viewer)
    await anotherDevice.setViewportSize(DOC_VIEWPORT)
    await openReader(anotherDevice, documentId, 'steady')
    await nextFrames(anotherDevice)
    await expectImagePainted(anotherDevice, drawingId)
    await expect(ribbonImageButton(anotherDevice)).toHaveCount(0)
    expect((await docViewState(anotherDevice)) !== undefined, '阅读正常').toBe(true)
  })
})
