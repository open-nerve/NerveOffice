// US-M6-05 浮动图片的位置与绕排（M6-P4 S10 spec §7）：改环绕方式、拖动、拖大、按方向键之后，图片画在该在的地方，四周型、上下型的下面没有字；
// 撤销、重做、保存重开都跟着；拖动之后接着打字不碰别的字。SDK 1.0.1 在这几处的位置算法不一致，由平台在适配层改（editor/doc-images/image-float.ts）。
// 文档是回归样本 doc-all 的收敛形态，另在一段里写几行字、放一张图片。视口 1280×1400。用到探针与测试构建：标签 @test-build
import type { Page } from '@playwright/test'
import type { CanvasPoint } from '../../support/doc-format.ts'
import type { DocImage } from '../../support/doc-images.ts'
import { cellAt, centerOf, clickAt, drawingRect, expectDrawingAt, inserted, openDoc, paragraphEnd, QUIET_MS, reenterEditing, stream, wait } from '../../support/doc-editing.ts'
import { expectSavedAndReopened, LINE_INSET } from '../../support/doc-format.ts'
import { chooseWrapOption, docImages, imageOperation, imagePath, imageToolbar, pasteFiles, plainImage, selectImage } from '../../support/doc-images.ts'
import { redoByShortcut, undoByShortcut } from '../../support/doc-ime.ts'
import { docCanvas, docDrawingRect, docSnapshot, docTextIn, docViewState } from '../../support/doc-probe.ts'
import { caretPointAt } from '../../support/doc-tables.ts'
import { expect, test } from '../../support/fixtures.ts'
import { EDITOR_TEST_TIMEOUT } from '../../support/sheet.ts'

// 打开编辑器的用例：整份 spec 放宽时限（support/sheet.ts 里有实测数字与理由）
test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

/** 排成几行的字，每个字都不同：在哪里、少了哪个都认得出 */
const WORDS = Array.from({ length: 150 }, (_, index) => String.fromCodePoint(0x4E00 + index)).join('')
/** 图片比一行高几倍：四周型的旁边有几行字 */
const [WIDTH, HEIGHT] = [150, 90]
/** 五种环绕里的四种浮动：名字、环绕、衬不衬于文字下方、图片的位置上有没有字 */
const FLOATS = [['四周型', 3, 0, /^$/], ['上下型', 6, 0, /^$/], ['衬于文字下方', 1, 1, /./], ['浮于文字上方', 1, 0, /./]] as const

interface Opened {
  readonly documentId: string
  /** 写了字的那一段的开头 */
  readonly start: number
  readonly drawingId: string
}

/** 打开样本，在“五级标题”下面的空段落里写几行字，在第 at 个字后面粘贴一张图片，等它画出来 */
async function openWithImage(page: Page, prefix: string, at: number): Promise<Opened> {
  const documentId = await openDoc(page, prefix)
  const start = paragraphEnd(await stream(page), '五级标题') + 1
  await clickAt(page, start)
  await page.keyboard.insertText(WORDS)
  await wait(page, QUIET_MS)
  await clickAt(page, start + at)
  await pasteFiles(page, [await plainImage(WIDTH, HEIGHT)])
  await expect(imageOperation(page)).toHaveText('粘贴已完成。已插入 1/1 张图片。')
  const drawingId = docImages(await docSnapshot(page)).find(image => image.at === start + at)?.drawingId ?? ''
  await expect.poll(async () => (await docDrawingRect(page, drawingId))?.width, { message: '图片画出来了' }).toBe(WIDTH)
  await wait(page, QUIET_MS)
  return { documentId, start, drawingId }
}

async function imageOf(page: Page, drawingId: string): Promise<DocImage> {
  const image = docImages(await docSnapshot(page)).find(item => item.drawingId === drawingId)
  if (image === undefined)
    throw new Error(`正文里没有图片 ${drawingId}`)
  return image
}

/** 从浮动工具栏改环绕方式，等合并历史的间隔过去 */
async function wrapAs(page: Page, drawingId: string, label: string): Promise<void> {
  const before = (await imageOf(page, drawingId)).layoutType
  await selectImage(page, drawingId)
  await chooseWrapOption(page, label)
  await expect.poll(async () => (await imageOf(page, drawingId)).layoutType, { message: `成了${label}` }).not.toBe(before)
  await wait(page, QUIET_MS)
}

/** 选中图片，用鼠标拖开 (dx, dy) */
async function mouseDrag(page: Page, drawingId: string, dx: number, dy: number): Promise<void> {
  await selectImage(page, drawingId)
  const { x, y } = centerOf(await drawingRect(page, drawingId))
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 5 })
  await page.mouse.move(x + dx, y + dy, { steps: 5 })
  await page.mouse.up()
  await wait(page, QUIET_MS)
}

/** 拖开 (dx, dy)，核对它就在松手的地方 */
async function dragBy(page: Page, drawingId: string, dx: number, dy: number, message: string): Promise<void> {
  const from = await drawingRect(page, drawingId)
  await mouseDrag(page, drawingId, dx, dy)
  await expectDrawingAt(page, drawingId, { x: from.x + dx, y: from.y + dy }, message)
}

/** 图片在正文里的位置：画面滚动过、页头少了一行提示都不影响 */
async function placeOf(page: Page, drawingId: string): Promise<CanvasPoint> {
  const { x, y } = await drawingRect(page, drawingId)
  const canvas = await docCanvas(page).boundingBox()
  const scroll = (await docViewState(page))?.scroll
  if (canvas === null || scroll === undefined)
    throw new Error('看不到文字文档的画布')
  return { x: x - canvas.x + scroll.x, y: y - canvas.y + scroll.y }
}

/** 等图片到正文里的 place（各差不到 1 像素） */
async function expectPlace(page: Page, drawingId: string, place: CanvasPoint, message: string): Promise<void> {
  await expect.poll(async () => {
    const { x, y } = await placeOf(page, drawingId)
    return Math.hypot(x - place.x, y - place.y) < 1 ? '在' : `在 (${Math.round(x)}, ${Math.round(y)})，应在 (${Math.round(place.x)}, ${Math.round(place.y)})`
  }, { message }).toBe('在')
}

/** 右、下方向键各按几次：SDK 一次挪 2 像素 */
async function nudge(page: Page, drawingId: string, times: number): Promise<void> {
  const from = await drawingRect(page, drawingId)
  for (const key of ['ArrowRight', 'ArrowDown']) {
    for (let index = 0; index < times; index++)
      await page.keyboard.press(key)
  }
  await expectDrawingAt(page, drawingId, { x: from.x + 2 * times, y: from.y + 2 * times }, '方向键')
  await wait(page, QUIET_MS)
}

/** 图片画着的地方有哪些字 */
async function textUnder(page: Page, drawingId: string): Promise<string> {
  return docTextIn(page, await drawingRect(page, drawingId))
}

test.describe('US-M6-05 浮动图片的位置与绕排（M6-P4 S10）', { tag: '@test-build' }, () => {
  test('US-M6-05 一句话中间的图片改成浮动：四种都留在画面上原来的地方，四周型、上下型的下面没有字，那一行不从中间断开；撤销回到原处', async ({ page }) => {
    const { start, drawingId } = await openWithImage(page, 'float-wrap', 60)
    const before = await stream(page)
    const place = await drawingRect(page, drawingId)
    expect(place.x - (await caretPointAt(page, start)).x, '前提：图片在一行的中间').toBeGreaterThan(50)
    const titleEnd = paragraphEnd(before, '文档标题')
    for (const [label, layoutType, behindDoc, under] of FLOATS) {
      await test.step(label, async () => {
        await wrapAs(page, drawingId, label)
        expect(await imageOf(page, drawingId)).toMatchObject({ layoutType, behindDoc })
        await expectDrawingAt(page, drawingId, place, '改成浮动')
        expect(await textUnder(page, drawingId), '图片的位置上的字').toMatch(under)
        expect(await stream(page), '占位到了段首').toBe(before.replace(`${WORDS.slice(0, 60)}\b`, `\b${WORDS.slice(0, 60)}`))
        const { y } = await caretPointAt(page, start + 1 + 60)
        expect(await docTextIn(page, { x: 0, y: y + LINE_INSET - 2, width: 1280, height: 4 }), '原来隔着图片的两个字在一行里').toContain(WORDS.slice(59, 61))
        await clickAt(page, titleEnd)
        await undoByShortcut(page)
        expect(await stream(page), '撤销').toBe(before)
        await expectDrawingAt(page, drawingId, place, '撤销')
        await wait(page, QUIET_MS)
      })
    }
  })

  test('US-M6-05 四周型的图片：在一段里拖两次、拖大（一步撤销重做）、按方向键，都落在该在的地方，下面没有字；保存之后重新打开还在原处', async ({ page }) => {
    const { documentId, drawingId } = await openWithImage(page, 'float-square', 0)
    await wrapAs(page, drawingId, '四周型')
    expect(await textUnder(page, drawingId), '改成四周型').toBe('')
    for (const [dx, dy] of [[160, 14], [-60, 20]] as const) {
      const from = await drawingRect(page, drawingId)
      expect(await docTextIn(page, { ...from, x: from.x + dx, y: from.y + dy }), '前提：要拖过去的地方有字').not.toBe('')
      await dragBy(page, drawingId, dx, dy, `拖开 (${dx}, ${dy})`)
      expect(await textUnder(page, drawingId), '字绕得开').toBe('')
    }

    const small = await drawingRect(page, drawingId)
    const corner = { x: small.x + small.width, y: small.y + small.height }
    await page.mouse.move(corner.x, corner.y)
    await page.mouse.down()
    await page.mouse.move(corner.x + 20, corner.y + 12, { steps: 4 })
    await page.mouse.move(corner.x + 40, corner.y + 24, { steps: 4 })
    await page.mouse.up()
    await expect.poll(async () => (await drawingRect(page, drawingId)).width, { message: '拖大' }).toBeGreaterThan(small.width + 20)
    await wait(page, QUIET_MS)
    await expectDrawingAt(page, drawingId, small, '左上角不动')
    expect(await textUnder(page, drawingId), '拖大之后').toBe('')
    const large = await drawingRect(page, drawingId)
    await undoByShortcut(page)
    await expect.poll(async () => (await drawingRect(page, drawingId)).width, { message: '撤销一次：回到原来的大小' }).toBeCloseTo(small.width, 0)
    await redoByShortcut(page)
    await expect.poll(async () => (await drawingRect(page, drawingId)).width, { message: '重做一次：又拖大了' }).toBeCloseTo(large.width, 0)
    await wait(page, QUIET_MS)
    await nudge(page, drawingId, 5)
    expect(await textUnder(page, drawingId), '方向键之后').toBe('')

    const place = await placeOf(page, drawingId)
    await expectSavedAndReopened(page, documentId)
    await expectPlace(page, drawingId, place, '重新打开，阅读')
    expect(await textUnder(page, drawingId), '重新打开，阅读').toBe('')
    await reenterEditing(page)
    await expectPlace(page, drawingId, place, '再进编辑')
    expect(await textUnder(page, drawingId), '再进编辑').toBe('')
  })

  test('US-M6-05 浮于文字上方的图片：在一段里上下拖、按方向键、拖进列表、拖到表格后面，都落在该在的地方；撤销、重做跟着走', async ({ page }) => {
    const { drawingId } = await openWithImage(page, 'float-overlay', 0)
    await wrapAs(page, drawingId, '浮于文字上方')
    await dragBy(page, drawingId, 150, 36, '同一段里往下')
    await dragBy(page, drawingId, -40, -20, '同一段里往上')
    await nudge(page, drawingId, 5)

    const text = await stream(page)
    const list = await caretPointAt(page, text.indexOf('有序列表第二项') + 3)
    const image = await drawingRect(page, drawingId)
    await dragBy(page, drawingId, list.x + 40 - image.x, list.y + 5 - image.y, '拖进列表')
    expect((await stream(page)).includes('\b有序列表第二项'), '占位在这一项里').toBe(true)
    await dragBy(page, drawingId, 40, 6, '在列表里再拖')

    const from = await placeOf(page, drawingId)
    const cell = await caretPointAt(page, cellAt(await stream(page), 8))
    await dragBy(page, drawingId, -30, cell.y + 45 - (await drawingRect(page, drawingId)).y, '拖到表格后面')
    const to = await placeOf(page, drawingId)
    await clickAt(page, paragraphEnd(text, '文档标题'))
    await undoByShortcut(page)
    await expectPlace(page, drawingId, from, '撤销')
    await redoByShortcut(page)
    await expectPlace(page, drawingId, to, '重做')
  })

  test('US-M6-05 拖动图片之后接着打字：只换掉这张图片，别的字一个不少；嵌入型与浮动的都一样', async ({ page }) => {
    const { start, drawingId } = await openWithImage(page, 'float-typing', 60)
    const base = await stream(page)
    const target = await caretPointAt(page, base.indexOf('居中段落') + 2)
    const typeAfterDrag = async (message: string): Promise<void> => {
      const before = await stream(page)
      const { x, y } = centerOf(await drawingRect(page, drawingId))
      await mouseDrag(page, drawingId, target.x - x, target.y + LINE_INSET - y)
      const { at } = await imageOf(page, drawingId)
      const moved = await stream(page)
      expect(moved.replace('\b', ''), `${message}：只挪了占位`).toBe(before.replace('\b', ''))
      expect(at, `${message}：到了“居中段落”`).toBeLessThan(start)
      await expect.poll(async () => (await docViewState(page))?.selection, { message: `${message}：选区盖着图片` }).toEqual({ start: at, end: at + 1 })
      await page.keyboard.insertText('字')
      await expect.poll(async () => stream(page), { message: `${message}：换掉的是图片` }).toBe(inserted(moved.slice(0, at) + moved.slice(at + 1), at, '字'))
      await wait(page, QUIET_MS)
      await undoByShortcut(page)
      await undoByShortcut(page)
      expect(await stream(page), `${message}：撤销两步回到原样`).toBe(before)
      await expect.poll(async () => (await docDrawingRect(page, drawingId))?.width, { message: '图片画回来了' }).toBe(WIDTH)
      await wait(page, QUIET_MS)
    }
    await typeAfterDrag('嵌入型')
    await wrapAs(page, drawingId, '浮于文字上方')
    await typeAfterDrag('浮于文字上方')
  })

  test('US-M6-05 列表相邻的两项各有一张截图：先后改成上下型都留在原处，拖动停在松手的地方，另一张不动；一步撤销', async ({ page }) => {
    await openDoc(page, 'float-list')
    const items = ['有序列表第一项', '有序列表第二项']
    for (const item of items) {
      await clickAt(page, paragraphEnd(await stream(page), item))
      await pasteFiles(page, [await plainImage(WIDTH, HEIGHT)])
      await expect.poll(async () => stream(page), { message: '图片在这一项里' }).toContain(`${item}\b\r`)
      await wait(page, QUIET_MS)
    }
    const text = await stream(page)
    const images = docImages(await docSnapshot(page))
    const [first = '', second = ''] = items.map(item => images.find(image => image.at === paragraphEnd(text, item) - 1)?.drawingId ?? '')
    const elsewhere = paragraphEnd(text, '文档标题')
    for (const drawingId of [first, second]) {
      // 两张上下紧挨着：先取消选中，前一张的旋转手柄才不挡着后一张
      await clickAt(page, elsewhere)
      const place = await drawingRect(page, drawingId)
      await wrapAs(page, drawingId, '上下型')
      await expectDrawingAt(page, drawingId, place, '改成上下型')
    }
    const other = await drawingRect(page, first)
    const from = await drawingRect(page, second)
    await dragBy(page, second, 60, 25, '拖动')
    await expectDrawingAt(page, first, other, '另一张')
    await clickAt(page, elsewhere)
    await undoByShortcut(page)
    await expectDrawingAt(page, second, from, '撤销一步')
    await expectDrawingAt(page, first, other, '撤销一步，另一张')
  })

  test('US-M6-05 四周型、上下型：方向键、撤销、重做一步到位，中途不闪到画布的左上角', async ({ page }) => {
    const { drawingId } = await openWithImage(page, 'float-steady', 60)
    const elsewhere = paragraphEnd(await stream(page), '文档标题')
    for (const label of ['四周型', '上下型']) {
      await wrapAs(page, drawingId, label)
      await selectImage(page, drawingId)
      const moved = await imagePath(page, drawingId, async () => page.keyboard.press('ArrowDown'))
      expect(moved, `${label}：方向键`).toHaveLength(2)
      await wait(page, QUIET_MS)
      // 没有选中图片时，SDK 自己不重画
      await clickAt(page, elsewhere)
      expect(await imagePath(page, drawingId, async () => undoByShortcut(page)), `${label}：撤销`).toEqual(moved.toReversed())
      await wait(page, QUIET_MS)
      expect(await imagePath(page, drawingId, async () => redoByShortcut(page)), `${label}：重做`).toEqual(moved)
      await wait(page, QUIET_MS)
    }
  })

  test('US-M6-05 四周型的图片单独占一段、紧挨在表格下面：横着拖、拖大、再拖，都停在松手的地方，下面的字不动；撤销、重做跟着走；保存之后重新打开还在原处', async ({ page }) => {
    const documentId = await openDoc(page, 'float-alone')
    const text = await stream(page)
    const drawingId = docImages(await docSnapshot(page)).find(image => image.layoutType === 0)?.drawingId ?? ''
    await wrapAs(page, drawingId, '四周型')
    const image = await drawingRect(page, drawingId)
    await dragBy(page, drawingId, 60, (await caretPointAt(page, cellAt(text, 8))).y + 45 - image.y, '拖到表格后面')
    // 它单独在表格后面第一段里，再下面一段写几个字
    const below = (await stream(page)).length - 2
    await clickAt(page, below)
    await page.keyboard.insertText('下面一段')
    await wait(page, QUIET_MS)
    const before = await stream(page)
    expect(before.slice(-8), '前提：图片单独占一段').toBe('\u000F\b\r下面一段\r\n'.slice(-8))
    const line = (await caretPointAt(page, below)).y

    await dragBy(page, drawingId, 80, 0, '横着拖')
    await dragBy(page, drawingId, -30, 12, '往左下拖一点')
    const from = await drawingRect(page, drawingId)
    await selectImage(page, drawingId)
    await page.mouse.move(from.x + from.width + 1, from.y + from.height + 1)
    await page.mouse.down()
    await page.mouse.move(from.x + from.width + 31, from.y + from.height + 21, { steps: 5 })
    await page.mouse.up()
    await expect.poll(async () => Math.round((await drawingRect(page, drawingId)).width), { message: '拖大' }).toBeGreaterThan(Math.round(from.width) + 20)
    await expectDrawingAt(page, drawingId, from, '拖大：左上角不动')
    await wait(page, QUIET_MS)
    expect(await stream(page), '占位留在自己的一段里').toBe(before)
    expect((await caretPointAt(page, below)).y, '下面的字不动').toBeCloseTo(line, 0)
    const place = await placeOf(page, drawingId)

    await undoByShortcut(page)
    await expect.poll(async () => Math.round((await drawingRect(page, drawingId)).width), { message: '撤销拖大' }).toBe(Math.round(from.width))
    await expectDrawingAt(page, drawingId, from, '撤销拖大')
    await redoByShortcut(page)
    await expectPlace(page, drawingId, place, '重做')
    await expectSavedAndReopened(page, documentId)
    await expectPlace(page, drawingId, place, '重新打开')
  })

  test('US-M6-05 紧挨着表格的图片拖到表格后面、再拖回来：都仍选中，浮动工具栏还在，选区盖着它；接着按方向键挪的是它', async ({ page }) => {
    await openDoc(page, 'float-table')
    const text = await stream(page)
    // 样本里表格的上一段正好是两张图片。拖过表格之后，原来盖着图片的选区一端落在表格的标记上，SDK 先把选区清空
    const drawingId = docImages(await docSnapshot(page)).find(image => image.at === cellAt(text, 0) - 5)?.drawingId ?? ''
    await wrapAs(page, drawingId, '浮于文字上方')
    const image = await drawingRect(page, drawingId)
    const down = (await caretPointAt(page, cellAt(text, 8))).y + 45 - image.y
    for (const [dx, dy, message] of [[30, down, '拖到表格后面'], [20, -down, '拖回表格前面']] as const) {
      await dragBy(page, drawingId, dx, dy, message)
      const { at } = await imageOf(page, drawingId)
      expect(at > cellAt(text, 0), `${message}：占位跟着过去`).toBe(dy > 0)
      await expect(imageToolbar(page), `${message}：仍选中`).toBeVisible()
      await expect.poll(async () => (await docViewState(page))?.selection, { message: `${message}：选区盖着图片` }).toEqual({ start: at, end: at + 1 })
    }
    await nudge(page, drawingId, 3)
  })
})
