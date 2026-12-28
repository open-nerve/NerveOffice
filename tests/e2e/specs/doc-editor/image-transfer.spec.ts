// US-M6-05 图片的粘贴与拖放（M6-P4 S5 spec §7；P4 设计 §3.5、§3.6）：接插入图片的流程（images.spec.ts），这里核对从哪里进来、插在哪里、
// 什么时候不插：
// - 只有图片文件的粘贴插在光标处；HTML 里有文字的照文字粘贴，随带的预览图不要；不支持的文件说明原因，文件名不当文字贴进去；
// - 拖进来的插在松手的地方，浏览器打开文件的默认动作一律取消，阅读时、松手在页头与各种浮层上也一样；
// - 插完之后接着打的字在正文里、在新的一张后面，原来选中的图片不再选中；光标看得见时画面跟着它走，滚到了别处就不拉回来；
// - 单元格里、离线时说明原因，正文不变，不上传。
// 剪贴板与拖放的事件是合成的：从系统真实拖文件进来、截图之后粘贴并进人工核对（DEF-103）。
// 文档是回归样本 doc-all 的收敛形态。视口 1280×1400。用到探针与测试构建：标签 @test-build
import type { Locator, Page } from '@playwright/test'
import type { SampleImage } from '../../support/doc-images.ts'
import { createUser, grantDocument } from '../../support/database.ts'
import { cellAt, clickAt, drawingRect, expectCaret, expectTypingAt, inserted, openDoc, QUIET_MS, stream, wait } from '../../support/doc-editing.ts'
import { findDialog, findInput } from '../../support/doc-find.ts'
import { expectSavedAndReopened, LINE_INSET } from '../../support/doc-format.ts'
import { docImages, dropFiles, dropLink, expectImagePainted, holdUploads, imageOperation, imageToolbar, pasteFiles, plainImage, selectImage, tallImages, watchUploads } from '../../support/doc-images.ts'
import { commitGroup, composingGroups, dispatchImeGroups, redoByShortcut, undoByShortcut } from '../../support/doc-ime.ts'
import { linkDialog } from '../../support/doc-links.ts'
import { docMessages, recordDocMessages } from '../../support/doc-messages.ts'
import { docCanvas, docSnapshot, docViewState } from '../../support/doc-probe.ts'
import { caretPointAt, currentCaretPoint, ribbonTab } from '../../support/doc-tables.ts'
import { expect, test } from '../../support/fixtures.ts'
import { pressUniverShortcut } from '../../support/keyboard.ts'
import { startTargetServer } from '../../support/servers.ts'
import { loginThroughApi } from '../../support/session.ts'
import { EDITOR_TEST_TIMEOUT, openReader } from '../../support/sheet.ts'

// 打开编辑器的用例：整份 spec 放宽时限（support/sheet.ts 里有实测数字与理由）
test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

/** 正文的宽（平台的文档模板：纸宽减去左右页边） */
const CONTENT_WIDTH = 660

const PNG: SampleImage = 'rgba-text.png'
/** 样本里的内联图片 */
const INLINE_IMAGE = 'H2Qtn4'
const pasted = (count: number): string => `粘贴已完成。已插入 ${count}/${count} 张图片。`
const dropped = (count: number): string => `插入图片已完成。已插入 ${count}/${count} 张图片。`

/** 正文里 at 起的 count 张图片，按先后 */
async function imagesFrom(page: Page, at: number, count: number) {
  return docImages(await docSnapshot(page)).filter(image => image.at >= at && image.at < at + count)
}

/** 页面上偏移 at 那一行的一点：拖到这里松手（光标随之停在 at，之后要放到别处） */
async function pointAt(page: Page, at: number) {
  const { x, y } = await caretPointAt(page, at)
  return { x: x + 1, y: y + LINE_INSET }
}

test.describe('US-M6-05 粘贴图片（M6-P4 S5）', { tag: '@test-build' }, () => {
  test('US-M6-05 粘贴截图：插在光标处，画出来，接着打的字在它后面；撤销重做各一步；保存重开一致', async ({ page }) => {
    const documentId = await openDoc(page, 'paste-image')
    const base = await stream(page)
    const at = base.indexOf('居中段落') + 2
    await clickAt(page, at)
    expect(await pasteFiles(page, [PNG]), '浏览器自己的粘贴取消了').toBe(true)
    await expect(imageOperation(page)).toHaveText(pasted(1))
    const withImage = inserted(base, at, '\b')
    expect(await stream(page), '只多出图片，没有空段落').toBe(withImage)
    const [image] = await imagesFrom(page, at, 1)
    expect(image).toMatchObject({ layoutType: 0, source: expect.stringMatching(/^\/api\/assets\/[\da-f-]{36}$/) })
    await expectImagePainted(page, image?.drawingId ?? '')
    await expectTypingAt(page, at + 1, '后')
    await wait(page, QUIET_MS)
    await undoByShortcut(page)
    expect(await stream(page), '撤销一次：打的字').toBe(withImage)
    await undoByShortcut(page)
    expect(await stream(page), '再撤销一次：图片').toBe(base)
    await redoByShortcut(page)
    expect(await stream(page)).toBe(withImage)
    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-05 一次粘贴几张（含 GIF）：先后不变，都在一段里，一张一张上传', async ({ page }) => {
    await openDoc(page, 'paste-several')
    const uploads = watchUploads(page)
    const base = await stream(page)
    const at = base.indexOf('居中段落') + 2
    await clickAt(page, at)
    await pasteFiles(page, [PNG, 'single.gif', 'static.webp'], { text: 'rgba-text.png\nsingle.gif\nstatic.webp' })
    await expect(imageOperation(page)).toHaveText(pasted(3))
    expect(await stream(page), '随带的文件名没有贴进来').toBe(inserted(base, at, '\b\b\b'))
    expect([uploads.count(), uploads.most()], '三次上传，同时只有一个').toEqual([3, 1])
    const types = await page.evaluate(async sources => Promise.all(sources.map(async source => (await fetch(source)).headers.get('content-type'))), (await imagesFrom(page, at, 3)).map(image => image.source))
    expect(types, '先后不变').toEqual(['image/png', 'image/gif', 'image/webp'])
  })

  test('US-M6-05 一次粘贴三张宽图：一行放不下的折到下一行，都在页面里（UR-067）；保存重开一致', async ({ page }) => {
    const documentId = await openDoc(page, 'paste-wide')
    const base = await stream(page)
    const at = base.indexOf('居中段落')
    await clickAt(page, at)
    await pasteFiles(page, await Promise.all(['a.png', 'b.png', 'c.png'].map(async name => plainImage(400, 60, name))))
    await expect(imageOperation(page)).toHaveText(pasted(3))
    expect(await stream(page), '在同一段里').toBe(inserted(base, at, '\b\b\b'))
    const rects: Awaited<ReturnType<typeof drawingRect>>[] = []
    for (const { drawingId } of await imagesFrom(page, at, 3))
      rects.push(await drawingRect(page, drawingId))
    const { x: left } = await caretPointAt(page, base.indexOf('一级标题'))
    expect(rects.map(({ x, width }) => x >= left - 1 && x + width <= left + CONTENT_WIDTH + 1), '都在正文的宽度里').toEqual([true, true, true])
    expect(rects.map(({ y }, index) => index === 0 || y >= (rects[index - 1]?.y ?? 0) + 60), '一张在一张下面').toEqual([true, true, true])
    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-05 浏览器的“复制图片”：HTML 里只有一张图片、同时带着文件，只插一张，不去读外站的地址', async ({ page }) => {
    const target = await startTargetServer()
    try {
      await openDoc(page, 'paste-copied')
      const base = await stream(page)
      const at = base.indexOf('居中段落') + 2
      await clickAt(page, at)
      await pasteFiles(page, [PNG], { html: `<meta charset="utf-8"><img src="${target.origin}/outside.png" alt="外站图片">` })
      await expect(imageOperation(page)).toHaveText(pasted(1))
      expect(await stream(page)).toBe(inserted(base, at, '\b'))
      await wait(page, QUIET_MS)
      expect(target.requests(), '没有发往外站的请求').toEqual([])
    }
    finally {
      await target.close()
    }
  })

  test('US-M6-05 带着文字又随带一张预览图（从 Word、WPS 复制）：文字进来，预览图不上传', async ({ page }) => {
    await openDoc(page, 'paste-preview')
    const uploads = watchUploads(page)
    const base = await stream(page)
    const at = base.indexOf('居中段落') + 2
    await clickAt(page, at)
    await pasteFiles(page, [PNG], { html: '<p>表格软件里的一句话</p>', text: '表格软件里的一句话' })
    await expect.poll(async () => stream(page), { message: '文字进来了' }).toContain('表格软件里的一句话')
    expect((await stream(page)).split('\b'), '没有多出图片').toHaveLength(base.split('\b').length)
    expect(uploads.count(), '没有上传').toBe(0)
  })

  test('US-M6-05 粘贴的文件插不了：格式不支持、超过 10 张时说明原因，正文不变，文件名不贴进来，不上传', async ({ page }) => {
    await openDoc(page, 'paste-refused')
    const uploads = watchUploads(page)
    const base = await stream(page)
    await clickAt(page, base.indexOf('居中段落') + 2)
    await pasteFiles(page, [{ name: '报告.pdf', type: 'application/pdf' }], { text: '报告.pdf' })
    await expect(imageOperation(page)).toHaveText('粘贴未完成。请选择 PNG、JPEG、WebP 或 GIF 图片，文件格式须与后缀一致。')
    await pasteFiles(page, Array.from<SampleImage>({ length: 11 }).fill(PNG))
    await expect(imageOperation(page)).toHaveText('粘贴未完成。每次最多选择 10 张图片。')
    await wait(page, QUIET_MS)
    expect(await stream(page)).toBe(base)
    expect(uploads.count()).toBe(0)
  })

  test('US-M6-05 单元格里、离线时粘贴图片：说明原因，正文不变，不上传；回到正文、恢复联网之后照常', async ({ page, context }) => {
    await openDoc(page, 'paste-table')
    const uploads = watchUploads(page)
    const base = await stream(page)
    await clickAt(page, cellAt(base, 0))
    await pasteFiles(page, [PNG])
    await expect(imageOperation(page)).toHaveText('粘贴未完成。表格里不能放图片。')
    const at = base.indexOf('居中段落') + 2
    await clickAt(page, at)
    await context.setOffline(true)
    try {
      await expect(page.locator('[data-slot="image-offline"]')).toBeVisible()
      await pasteFiles(page, [PNG])
      await expect(imageOperation(page)).toHaveText('粘贴未完成。离线时不能插入图片，联网后可用。')
    }
    finally {
      await context.setOffline(false)
    }
    await expect(page.locator('[data-slot="image-offline"]')).toHaveCount(0)
    expect(await stream(page)).toBe(base)
    expect(uploads.count()).toBe(0)
    await pasteFiles(page, [PNG])
    await expect(imageOperation(page)).toHaveText(pasted(1))
    expect(await stream(page)).toBe(inserted(base, at, '\b'))
  })

  test('US-M6-05 选中图片之后粘贴截图：插在它后面，它不再选中；粘贴文字、用拼音打字换掉它也一样；之后的退格只删刚写的', async ({ page }) => {
    await openDoc(page, 'paste-over-image')
    const base = await stream(page)
    const at = docImages(await docSnapshot(page)).find(image => image.drawingId === INLINE_IMAGE)?.at ?? -1
    await selectImage(page, INLINE_IMAGE)
    await pasteFiles(page, [PNG])
    await expect(imageOperation(page)).toHaveText(pasted(1))
    const withImage = inserted(base, at + 1, '\b')
    expect(await stream(page)).toBe(withImage)
    await expect(imageToolbar(page), '原来那张不再选中').toHaveCount(0)
    await expectTypingAt(page, at + 2, '说')
    await page.keyboard.press('Backspace')
    await expect.poll(async () => stream(page), { message: '退格只删刚打的字' }).toBe(withImage)

    const replaced = (text: string): string => `${withImage.slice(0, at)}${text}${withImage.slice(at + 1)}`
    await wait(page, QUIET_MS)
    await selectImage(page, INLINE_IMAGE)
    await pasteFiles(page, [], { html: '<p>图注</p>', text: '图注' })
    await expect.poll(async () => stream(page), { message: '粘贴的文字换掉了它' }).toBe(replaced('图注'))
    await expect(imageToolbar(page), '换掉的图片不再选中').toHaveCount(0)
    await page.keyboard.press('Backspace')
    await expect.poll(async () => stream(page), { message: '退格删粘贴的最后一个字' }).toBe(replaced('图'))
    await wait(page, QUIET_MS)
    await undoByShortcut(page)
    await undoByShortcut(page)
    expect(await stream(page), '前提：图片回来了').toBe(withImage)

    await selectImage(page, INLINE_IMAGE)
    await dispatchImeGroups(page, [...composingGroups(['n', 'ni', 'nihao']), commitGroup('chrome', '你好')])
    await expect.poll(async () => stream(page), { message: '拼音打的字换掉了它' }).toBe(replaced('你好'))
    await expect(imageToolbar(page), '换掉的图片不再选中').toHaveCount(0)
    await page.keyboard.press('Backspace')
    await expect.poll(async () => stream(page), { message: '退格删打的最后一个字' }).toBe(replaced('你'))
  })

  test('US-M6-05 粘贴几张高的图片：画面跟着光标走；上传期间滚到了别处就留在那里，不一次次拉回来；接着打字时回到光标处', async ({ page }) => {
    await openDoc(page, 'paste-scroll')
    await page.setViewportSize({ width: 1280, height: 700 })
    const canvas = docCanvas(page)
    await expect.poll(async () => (await canvas.boundingBox())?.height ?? Number.NaN, { message: '画布跟上窗口' }).toBeLessThan(700)
    const box = await canvas.boundingBox()
    const { top, bottom } = { top: box?.y ?? Number.NaN, bottom: (box?.y ?? Number.NaN) + (box?.height ?? Number.NaN) }
    const scrolled = async (): Promise<number> => (await docViewState(page))?.scroll.y ?? Number.NaN
    const at = (await stream(page)).indexOf('居中段落') + 2
    await clickAt(page, at)
    const files = await tallImages(3)
    await pasteFiles(page, files)
    await expect(imageOperation(page)).toHaveText(pasted(3))
    const caret = await currentCaretPoint(page)
    expect(caret.y, '最后一张后面的光标在画面里').toBeGreaterThan(top)
    expect(caret.y, '最后一张后面的光标在画面里').toBeLessThan(bottom)
    expect(await scrolled(), '前提：光标在图片的下沿，画面往下跟了').toBeGreaterThan(200)

    const uploads = await holdUploads(page)
    await pasteFiles(page, files)
    await expect.poll(uploads.held).toBe(1)
    await page.mouse.move((box?.x ?? 0) + 300, (top + bottom) / 2)
    await page.mouse.wheel(0, -20_000)
    await expect.poll(scrolled, { message: '滚回最上面' }).toBe(0)
    uploads.release()
    await expect(imageOperation(page)).toHaveText(pasted(3))
    await wait(page, QUIET_MS)
    expect(await scrolled(), '画面留在滚到的地方').toBe(0)
    await page.keyboard.insertText('后')
    await expect.poll(scrolled, { message: '接着打字：画面回到光标处' }).toBeGreaterThan(200)
    expect((await stream(page)).slice(at, at + 7)).toBe('\b\b\b\b\b\b后')
  })

  test('US-M6-05 右键菜单里的“粘贴”：图片插在右键点的地方；命令当即做完，接着打的字自成一步撤销', async ({ page }) => {
    await openDoc(page, 'paste-menu')
    const base = await stream(page)
    const at = base.indexOf('居中段落') + 2
    const { x, y } = await pointAt(page, at)
    // 系统剪贴板的替身：不算真实环境的补验
    await page.evaluate(async (address) => {
      const image = await (await fetch(address)).blob()
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText: async () => '', read: async () => [{ types: ['image/png'], getType: async () => image }] } })
    }, (docImages(await docSnapshot(page))[0]?.source ?? ''))
    await page.mouse.click(x, y, { button: 'right' })
    const menu = page.locator('div[tabindex="-1"]').filter({ has: page.getByText('段落设置', { exact: true }) }).last()
    await expect(menu, '右键菜单打开').toBeVisible()
    await menu.getByText('粘贴', { exact: true }).first().click()
    await expect(imageOperation(page)).toHaveText(pasted(1))
    const withImage = inserted(base, at, '\b')
    expect(await stream(page)).toBe(withImage)
    await expectTypingAt(page, at + 1, '后')
    await wait(page, QUIET_MS)
    await undoByShortcut(page)
    expect(await stream(page), '撤销一次只去掉打的字').toBe(withImage)
  })
})

test.describe('US-M6-05 拖图片进来（M6-P4 S5）', { tag: '@test-build' }, () => {
  test('US-M6-05 插在松手的地方，不在原来的光标处；几张一起先后不变；接着打的字在最后一张后面；撤销重做；保存重开一致', async ({ page }) => {
    const documentId = await openDoc(page, 'drop-image')
    const base = await stream(page)
    const at = base.indexOf('居中段落') + 2
    const point = await pointAt(page, at)
    await clickAt(page, base.indexOf('文档标题') + 1)
    expect(await dropFiles(page, [PNG, 'static.webp'], point), '浏览器打开文件的默认动作取消了').toBe(true)
    await expect(imageOperation(page)).toHaveText(dropped(2))
    const withImages = inserted(base, at, '\b\b')
    expect(await stream(page)).toBe(withImages)
    const placed = await imagesFrom(page, at, 2)
    for (const image of placed)
      await expectImagePainted(page, image.drawingId)
    await expectTypingAt(page, at + 2, '后')
    const typed = await stream(page)
    await wait(page, QUIET_MS)
    await undoByShortcut(page)
    expect(await stream(page), '撤销一次：打的字').toBe(withImages)
    await undoByShortcut(page)
    expect(await stream(page), '再撤销一次：后一张').toBe(inserted(base, at, '\b'))
    await undoByShortcut(page)
    expect(await stream(page), '再撤销一次：前一张').toBe(base)
    await redoByShortcut(page)
    await redoByShortcut(page)
    expect(await stream(page), '重做两次：两张都回来').toBe(withImages)
    for (const image of placed)
      await expectImagePainted(page, image.drawingId)
    await redoByShortcut(page)
    expect(await stream(page)).toBe(typed)
    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-05 拖到单元格里：说明表格里不能放，不上传；拖到功能区上：插在光标处', async ({ page }) => {
    await openDoc(page, 'drop-elsewhere')
    const uploads = watchUploads(page)
    const base = await stream(page)
    const cell = await pointAt(page, cellAt(base, 0))
    const at = base.indexOf('居中段落') + 2
    await clickAt(page, at)
    expect(await dropFiles(page, [PNG], cell)).toBe(true)
    await expect(imageOperation(page)).toHaveText('插入图片未完成。表格里不能放图片。')
    expect(await stream(page)).toBe(base)
    expect(uploads.count()).toBe(0)

    await clickAt(page, at)
    const tab = await ribbonTab(page, '开始').boundingBox()
    expect(await dropFiles(page, [PNG], { x: (tab?.x ?? 0) + 4, y: (tab?.y ?? 0) + 4 })).toBe(true)
    await expect(imageOperation(page)).toHaveText(dropped(1))
    expect(await stream(page)).toBe(inserted(base, at, '\b'))
    await expectCaret(page, at + 1, '光标在图片后面')
  })

  test('US-M6-05 查找面板开着、焦点在查找框里时拖到正文：图片在松手的地方，接着打的字进正文，不进查找框', async ({ page }) => {
    await openDoc(page, 'drop-with-find')
    const base = await stream(page)
    const at = base.indexOf('居中段落') + 2
    const point = await pointAt(page, at)
    await clickAt(page, base.indexOf('文档标题') + 1)
    await pressUniverShortcut(page, 'F')
    await findInput(page).fill('标题')
    // 等它找完：找到之后 SDK 会选中一处
    await expect(findDialog(page)).toContainText(/[1-9]\d*\/[1-9]/)
    await expect(findInput(page)).toBeFocused()
    expect(await dropFiles(page, [PNG], point)).toBe(true)
    await expect(imageOperation(page)).toHaveText(dropped(1))
    expect(await stream(page)).toBe(inserted(base, at, '\b'))
    await expectTypingAt(page, at + 1, '后')
    await expect(findInput(page)).toHaveValue('标题')
  })

  test('US-M6-05 松手在查找面板、图片的工具栏、对话框的遮罩、页头上：浏览器不打开文件与链接，也不插入；链接拖进输入框照旧由浏览器填', async ({ page }) => {
    await openDoc(page, 'drop-outside')
    const uploads = watchUploads(page)
    const base = await stream(page)
    const link = 'https://example.com/elsewhere'
    const topLeft = async (target: Locator): Promise<{ readonly x: number, readonly y: number }> => {
      // SDK 的弹出层先挂在屏幕外（-9999, -9999），下一个动画帧才挪过来（托管 Mac #26 上读到的就是屏幕外的位置）
      await expect(target).toBeInViewport()
      const box = await target.boundingBox()
      return { x: (box?.x ?? Number.NaN) + 6, y: (box?.y ?? Number.NaN) + 6 }
    }
    const refused = async (name: string, point: { readonly x: number, readonly y: number }): Promise<void> => {
      expect(await dropFiles(page, [PNG], point), `${name}：文件`).toBe(true)
      expect(await dropLink(page, link, point), `${name}：链接`).toBe(true)
    }
    await refused('页头', { x: 600, y: 12 })
    await selectImage(page, INLINE_IMAGE)
    await refused('图片的工具栏', await topLeft(imageToolbar(page)))
    await page.keyboard.press('Escape')
    await pressUniverShortcut(page, 'F')
    await expect(findDialog(page)).toBeVisible()
    await refused('查找面板', await topLeft(findDialog(page)))
    const input = await topLeft(findInput(page))
    expect(await dropFiles(page, [PNG], input), '输入框：文件同样不打开').toBe(true)
    expect(await dropLink(page, link, input), '输入框：链接由浏览器填进去').toBe(false)
    await findInput(page).press('Escape')
    await clickAt(page, base.indexOf('居中段落') + 2)
    await pressUniverShortcut(page, 'K')
    await expect(linkDialog(page, '插入链接')).toBeVisible()
    await refused('对话框的遮罩', { x: 30, y: 700 })
    expect(await stream(page)).toBe(base)
    expect(uploads.count()).toBe(0)
  })

  test('US-M6-05 阅读时拖进来：不打开文件、不离开页面，说明只能查看，文档不变，不上传', async ({ page }) => {
    const author = await createUser('drop-author', '作者')
    const viewer = await createUser('drop-viewer', '查看者')
    const documentId = await openDoc(page, 'drop-read', undefined, author)
    await grantDocument(documentId, viewer, 'viewer', author)
    await loginThroughApi(page, viewer)
    await openReader(page, documentId, 'steady')
    const uploads = watchUploads(page)
    const opened = await docSnapshot(page)
    await recordDocMessages(page)
    const { width, height } = page.viewportSize() ?? { width: 0, height: 0 }
    expect(await dropFiles(page, [PNG], { x: width / 2, y: height / 2 })).toBe(true)
    await expect.poll(async () => docMessages(page)).toEqual(['这份文档只能查看，不能修改。'])
    expect(await docSnapshot(page)).toBe(opened)
    expect(uploads.count()).toBe(0)
  })
})
