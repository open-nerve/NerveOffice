// US-M5-05 表格里裁剪浮动图片（M6-P6，DEF-113、DEF-115）：图片的菜单“裁剪”，拖裁剪框的左边。原来没有用例。
// - 回车写进去；接着放大，裁剪范围跟着变，撤销、重做各一步，保存重开一致；
// - 裁剪框还开着就退出编辑：照按回车那样写进去，不悄悄丢掉；
// - 裁剪框开着时撤销图片自己的缩放、挪动：裁剪框跟着图片走，回车裁出来的正是框里的那一块；按 Esc 则图片在撤销之后该在的地方；
// - 裁剪框开着时拖图片自己（在框里按住图片，或者图片自己的把手）：换的是框里露出哪一块，松手时什么也不写，图片不变形；整张伸到表格边线外面时也一样；
// - 打开裁剪框什么也不动就按回车：画面上还是裁好的样子，接着拖动不变形；
// - 翻转过的图片（UR-094、DEF-118）：框着哪一块就留下哪一块，按截图核对留下的那一块画面没有变。
// 裁剪过的图片不拖把手改大小（右侧面板里填宽度，随单元格改大小），裁掉的也不再露出来；横跨的几列隐藏过再显示，裁剪范围还在（DEF-119）。
// 用到探针（只在测试构建里）：标签 @test-build
import type { Page } from '@playwright/test'
import type { Buffer } from 'node:buffer'
import sharp from 'sharp'
import { activeImageCount, probeSnapshot } from '../../support/editor-probe.ts'
import { expect, test } from '../../support/fixtures.ts'
import { drawingsIn, prepareImageDocument } from '../../support/image-editor.ts'
import { pressUniverShortcut } from '../../support/keyboard.ts'
import { canvasOrigin, expectImageAt, expectNoImageAt } from '../../support/read-only-checks.ts'
import { EDITOR_TEST_TIMEOUT, exitEditButton, openAndEnterEditing, reloadAndEnterEditing, saveAndWait, savedContent, selectCell, waitForEditorAccess } from '../../support/sheet.ts'

// 打开编辑器的用例：整份 spec 放宽时限（support/sheet.ts 里有实测数字与理由）
test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

interface Crop { readonly srcRect?: { readonly left?: number, readonly top?: number, readonly right?: number, readonly bottom?: number } | null }
interface Rect { readonly x: number, readonly y: number, readonly width: number, readonly height: number }

const centerOf = ({ x, y, width, height }: Rect) => ({ x: x + width / 2, y: y + height / 2 })

/** 第一张浮动图片的数据，与它在页面上的矩形 */
async function firstImage(page: Page) {
  const image = drawingsIn(await probeSnapshot(page)).first
  if (image === undefined)
    throw new Error('没有第一张浮动图片')
  const origin = await canvasOrigin(page)
  const { left, top, width, height } = image.transform
  return { data: image as typeof image & Crop, rect: { x: origin.x + left, y: origin.y + top, width, height } }
}

async function drag(page: Page, from: { readonly x: number, readonly y: number }, dx: number, dy: number): Promise<void> {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x + dx / 2, from.y + dy / 2, { steps: 5 })
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 5 })
  await page.mouse.up()
}

/** 点中图片，等它被选中 */
async function selectAt(page: Page, center: { readonly x: number, readonly y: number }): Promise<void> {
  await expectImageAt(page, center)
  await page.mouse.click(center.x, center.y)
  await expect.poll(async () => activeImageCount(page), { message: '等图片被选中' }).toBe(1)
}

/** 点图片外面的单元格，取消选中 */
async function deselect(page: Page): Promise<void> {
  await selectCell(page, 'H3')
  await expect.poll(async () => activeImageCount(page), { message: '没有选中图片' }).toBe(0)
}

/** 选中图片，点它菜单里的一项 */
async function chooseFromImageMenu(page: Page, item: string): Promise<void> {
  await selectAt(page, centerOf((await firstImage(page)).rect))
  await page.locator('[data-u-comp="rect-popup"] [aria-haspopup="menu"]').click()
  await page.getByRole('menuitem', { name: item, exact: true }).click()
}

/** 选中图片，从它的菜单打开裁剪框，把左边（或者上边）往里拖 by 像素；裁剪框留着 */
async function openCrop(page: Page, by: number, edge: 'left' | 'top' = 'left'): Promise<void> {
  const { rect } = await firstImage(page)
  const center = centerOf(rect)
  await chooseFromImageMenu(page, '裁剪')
  // 抓在这一边的中间、往里 2 像素：裁剪框的把手压在边上
  if (edge === 'left')
    await drag(page, { x: rect.x + 2, y: center.y }, by, 0)
  else
    await drag(page, { x: center.x, y: rect.y + 2 }, 0, by)
}

/** 页面上这一块的像素；四边各往里收 4 像素，不看边上 */
async function pixelsIn(page: Page, { x, y, width, height }: Rect): Promise<Buffer> {
  return sharp(await page.screenshot({ clip: { x: x + 4, y: y + 4, width: width - 8, height: height - 8 } })).removeAlpha().raw().toBuffer()
}

/** 两块画面有几成像素不一样 */
function differing(left: Buffer, right: Buffer): number {
  expect(left, '前提：一样大').toHaveLength(right.length)
  const pixels = Array.from({ length: left.length / 3 }, (_, index) => index * 3)
  return pixels.filter(at => [0, 1, 2].some(channel => Math.abs((left[at + channel] ?? 0) - (right[at + channel] ?? 0)) > 24)).length / pixels.length
}

/** 裁掉左边 left 之后，图片宽、高是这么多 */
function cropped(left: number, width: number, height: number): unknown {
  return expect.objectContaining({
    srcRect: expect.objectContaining({ left: expect.closeTo(left, 0) }),
    transform: expect.objectContaining({ width: expect.closeTo(width, 0), height: expect.closeTo(height, 0) }),
  })
}

test.describe('US-M5-05 裁剪浮动图片', { tag: '@test-build' }, () => {
  test('US-M5-05 裁掉左边，回车写进去；接着放大，裁剪范围跟着变；撤销、重做各一步；保存重开一致', async ({ page }) => {
    const { documentId } = await prepareImageDocument(page)
    await openAndEnterEditing(page, documentId, 'steady')
    await openCrop(page, 20)
    await page.keyboard.press('Enter')
    await expect.poll(async () => (await firstImage(page)).data, { message: '裁掉左边 20' }).toEqual(cropped(20, 100, 80))
    const { rect } = await firstImage(page)
    await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2)
    await drag(page, { x: rect.x + rect.width + 1, y: rect.y + rect.height + 1 }, 60, 48)
    await expect.poll(async () => (await firstImage(page)).data, { message: '放大到 1.6 倍' }).toEqual(cropped(32, 160, 128))
    for (const [name, expected] of [['undo', cropped(20, 100, 80)], ['redo', cropped(32, 160, 128)]] as const) {
      expect(await page.evaluate(async command => window.__nerveEditorProbe?.univerAPI.executeCommand(`univer.command.${command}`), name)).toBe(true)
      await expect.poll(async () => (await firstImage(page)).data, { message: name }).toEqual(expected)
    }
    await saveAndWait(page)
    await reloadAndEnterEditing(page, 'steady')
    expect((await firstImage(page)).data).toEqual(cropped(32, 160, 128))
  })

  test('US-M5-05 裁剪框还开着就退出编辑：照按回车那样写进去（DEF-113）', async ({ page }) => {
    const { documentId } = await prepareImageDocument(page)
    await openAndEnterEditing(page, documentId, 'steady')
    await openCrop(page, 20)
    await exitEditButton(page).click()
    await waitForEditorAccess(page, 'read', 'steady')
    expect(drawingsIn((await savedContent(page, documentId)).text).first, '服务器上的图片').toEqual(cropped(20, 100, 80))
  })

  test('US-M5-05 裁剪过的图片再打开裁剪框，拖图片自己：框留在原地，松手时什么也不写；按 Esc 不变，回车写进去的正是框里露出的那一块，没有变形；转图片自己，裁剪框跟着转；撤销、重做各一步；保存重开一致', async ({ page }) => {
    const { documentId } = await prepareImageDocument(page)
    await openAndEnterEditing(page, documentId, 'steady')
    await openCrop(page, 20)
    await page.keyboard.press('Enter')
    await expect.poll(async () => (await firstImage(page)).data, { message: '前提：裁掉过左边 20，整张 120×80' }).toEqual(cropped(20, 100, 80))
    const { data: before, rect } = await firstImage(page)
    // 框里、离边上的把手远一点
    const inFrame = { x: rect.x + rect.width * 3 / 4, y: rect.y + rect.height / 2 }
    const kept = (srcRect: Required<NonNullable<Crop['srcRect']>>): unknown => expect.objectContaining({
      srcRect: Object.fromEntries(Object.entries(srcRect).map(([side, cut]) => [side, expect.closeTo(cut, 0)])),
      transform: expect.objectContaining({ left: expect.closeTo(before.transform.left, 0), top: expect.closeTo(before.transform.top, 0), width: expect.closeTo(100, 0), height: expect.closeTo(80, 0) }),
    })

    await test.step('在框里按住图片往右拖，再按 Esc', async () => {
      await chooseFromImageMenu(page, '裁剪')
      await drag(page, inFrame, 15, 0)
      expect((await firstImage(page)).data, '松手时什么也不写').toEqual(before)
      await page.keyboard.press('Escape')
      await expectImageAt(page, { x: rect.x + 4, y: rect.y + 4 })
      expect((await firstImage(page)).data, 'Esc 之后').toEqual(before)
    })

    await test.step('同样拖过去，按回车；撤销、重做', async () => {
      await chooseFromImageMenu(page, '裁剪')
      await drag(page, inFrame, 15, 0)
      await page.keyboard.press('Enter')
      const panned = kept({ left: 5, top: 0, right: 15, bottom: 0 })
      await expect.poll(async () => (await firstImage(page)).data, { message: '左边多露出 15，右边少 15' }).toEqual(panned)
      for (const [name, expected] of [['undo', before], ['redo', panned]] as const) {
        expect(await page.evaluate(async command => window.__nerveEditorProbe?.univerAPI.executeCommand(`univer.command.${command}`), name)).toBe(true)
        await expect.poll(async () => (await firstImage(page)).data, { message: name }).toEqual(expected)
      }
    })

    await test.step('拖图片自己左上角的把手，整张放大到 1.5 倍', async () => {
      await chooseFromImageMenu(page, '裁剪')
      await drag(page, { x: rect.x - 5 - 1, y: rect.y - 1 }, -60, -40)
      expect((await firstImage(page)).data, '松手时什么也不写').toEqual(kept({ left: 5, top: 0, right: 15, bottom: 0 }))
      await page.keyboard.press('Enter')
      await expect.poll(async () => (await firstImage(page)).data, { message: '横竖都放大了 1.5 倍，框没有动' }).toEqual(kept({ left: 65, top: 40, right: 15, bottom: 0 }))
    })

    await test.step('转图片自己', async () => {
      await chooseFromImageMenu(page, '裁剪')
      // 旋转的手柄在整张图片下面约 41 像素，往左拖顺时针转
      await drag(page, { x: rect.x - 65 + 90, y: rect.y + rect.height + 41 }, -40, -10)
      const angle = async (): Promise<number> => ((await firstImage(page)).data.transform as { readonly angle?: number }).angle ?? 0
      await expect.poll(angle, { message: '当即写进数据' }).toBeGreaterThan(10)
      const turned = await angle()
      await page.keyboard.press('Enter')
      await expect.poll(async () => (await firstImage(page)).data, { message: '还是原来的那一块' }).toEqual(kept({ left: 65, top: 40, right: 15, bottom: 0 }))
      expect(await angle()).toBeCloseTo(turned, 1)
    })

    const { data: after } = await firstImage(page)
    await saveAndWait(page)
    await reloadAndEnterEditing(page, 'steady')
    expect((await firstImage(page)).data).toEqual(after)
  })

  test('US-M5-05 裁剪过的图片再打开裁剪框，什么也不动就按回车：画面上还是裁好的样子；接着拖动，尺寸与裁剪范围都不变；撤销、重做各一步；保存重开一致', async ({ page }) => {
    const { documentId } = await prepareImageDocument(page)
    await openAndEnterEditing(page, documentId, 'steady')
    await openCrop(page, 20)
    await page.keyboard.press('Enter')
    await expect.poll(async () => (await firstImage(page)).data, { message: '前提：裁掉过左边 20' }).toEqual(cropped(20, 100, 80))
    const { data: before, rect } = await firstImage(page)
    await chooseFromImageMenu(page, '裁剪')
    await page.keyboard.press('Enter')
    await expectImageAt(page, { x: rect.x + 4, y: rect.y + 4 })
    await expectNoImageAt(page, { x: rect.x - 10, y: centerOf(rect).y }, '左边裁掉的地方没有图片：没有拉宽')
    await drag(page, centerOf(rect), 60, 40)
    await expect.poll(async () => (await firstImage(page)).data.transform.left, { message: '拖过去了' }).toBeCloseTo(before.transform.left + 60, 0)
    const { data: moved } = await firstImage(page)
    expect(moved).toEqual(cropped(20, 100, 80))
    for (const [name, expected] of [['undo', before], ['redo', moved]] as const) {
      expect(await page.evaluate(async command => window.__nerveEditorProbe?.univerAPI.executeCommand(`univer.command.${command}`), name)).toBe(true)
      await expect.poll(async () => (await firstImage(page)).data, { message: name }).toEqual(expected)
    }
    await saveAndWait(page)
    await reloadAndEnterEditing(page, 'steady')
    expect((await firstImage(page)).data).toEqual(moved)
  })

  test('US-M5-05 图片紧贴第一行，裁掉过的上边伸在表格外面：再打开裁剪框，在框里照样拖得动；点一下图片自己的把手，回车写进去的没有变形；撤销、重做各一步；保存重开一致', async ({ page }) => {
    const { documentId } = await prepareImageDocument(page)
    await openAndEnterEditing(page, documentId, 'steady')
    const origin = await canvasOrigin(page)
    const top = async (): Promise<number> => (await firstImage(page)).data.transform.top

    await test.step('裁掉上边 50，把留下的拖到第一行', async () => {
      const { rect } = await firstImage(page)
      await chooseFromImageMenu(page, '裁剪')
      await drag(page, { x: centerOf(rect).x, y: rect.y + 2 }, 0, 50)
      await page.keyboard.press('Enter')
      await expect.poll(async () => (await firstImage(page)).data.transform, { message: '裁掉了上边 50' }).toEqual(expect.objectContaining({ width: expect.closeTo(120, 0), height: expect.closeTo(30, 0) }))
      const cut = await firstImage(page)
      await selectAt(page, centerOf(cut.rect))
      await drag(page, centerOf(cut.rect), 0, 20 - cut.data.transform.top)
      await expect.poll(top, { message: '前提：紧贴第一行（列头高 20），整张从 -30 开始' }).toBeCloseTo(20, 0)
    })

    const { data: before, rect } = await firstImage(page)
    const kept = (cut: Required<NonNullable<Crop['srcRect']>>): unknown => expect.objectContaining({
      srcRect: Object.fromEntries(Object.entries(cut).map(([side, value]) => [side, expect.closeTo(value, 0)])),
      transform: expect.objectContaining({ left: expect.closeTo(before.transform.left, 0), top: expect.closeTo(before.transform.top, 0), width: expect.closeTo(120, 0), height: expect.closeTo(30, 0) }),
    })
    await chooseFromImageMenu(page, '裁剪')
    await drag(page, centerOf(rect), 0, 10)
    // 图片自己右下角的把手：整张往下挪了 10，下边在留下的那一块下面 10
    await drag(page, { x: rect.x + 120 + 1, y: origin.y + 20 + 30 + 10 + 1 }, 0, 0)
    await page.keyboard.press('Enter')
    const panned = kept({ left: 0, top: 40, right: 0, bottom: 10 })
    await expect.poll(async () => (await firstImage(page)).data, { message: '上边多露出 10，下边少 10' }).toEqual(panned)
    for (const [name, expected] of [['undo', before], ['redo', panned]] as const) {
      expect(await page.evaluate(async command => window.__nerveEditorProbe?.univerAPI.executeCommand(`univer.command.${command}`), name)).toBe(true)
      await expect.poll(async () => (await firstImage(page)).data, { message: name }).toEqual(expected)
    }
    const { data: after } = await firstImage(page)
    await saveAndWait(page)
    await reloadAndEnterEditing(page, 'steady')
    expect((await firstImage(page)).data).toEqual(after)
  })

  for (const { flip, axis, edge, side, own, keptOf } of [
    { flip: '水平翻转', axis: 'flipX', edge: 'left', side: '左边', own: 'right', keptOf: ({ x, y, width, height }: Rect): Rect => ({ x: x + 20, y, width: width - 20, height }) },
    { flip: '垂直翻转', axis: 'flipY', edge: 'top', side: '上边', own: 'bottom', keptOf: ({ x, y, width, height }: Rect): Rect => ({ x, y: y + 20, width, height: height - 20 }) },
  ] as const) {
    test(`US-M5-05 ${flip}过的图片：框掉画面${side} 20，留下的正是框里的那一块；保存重开一致（UR-094、DEF-118）`, async ({ page }) => {
      const { documentId } = await prepareImageDocument(page)
      await openAndEnterEditing(page, documentId, 'steady')
      const before = await firstImage(page)
      await chooseFromImageMenu(page, flip)
      await expect.poll(async () => (await firstImage(page)).data.transform, { message: `前提：${flip}了` }).toEqual(expect.objectContaining({ [axis]: true }))
      await deselect(page)
      const kept = keptOf(before.rect)
      const shown = await pixelsIn(page, kept)

      await openCrop(page, 20, edge)
      await page.keyboard.press('Enter')
      const expected = expect.objectContaining({
        srcRect: expect.objectContaining({ [edge]: expect.closeTo(0, 0), [own]: expect.closeTo(20, 0) }),
        transform: expect.objectContaining({ width: expect.closeTo(kept.width, 0), height: expect.closeTo(kept.height, 0), [axis]: true }),
      })
      await expect.poll(async () => (await firstImage(page)).data, { message: '裁剪范围按图片自己的上下左右记' }).toEqual(expected)
      await deselect(page)
      expect(differing(shown, await pixelsIn(page, kept)), '留下的那一块画面没有变').toBeLessThan(0.02)

      await saveAndWait(page)
      await reloadAndEnterEditing(page, 'steady')
      expect((await firstImage(page)).data).toEqual(expected)
    })
  }

  test('US-M5-05 翻转过的图片裁剪框开着时撤销翻转：框到了另一边，还框着图片上原来的那一块；退出编辑时照它写进去（UR-094、DEF-118）', async ({ page }) => {
    const { documentId } = await prepareImageDocument(page)
    await openAndEnterEditing(page, documentId, 'steady')
    const { rect } = await firstImage(page)
    await chooseFromImageMenu(page, '水平翻转')
    await expect.poll(async () => (await firstImage(page)).data.transform).toEqual(expect.objectContaining({ flipX: true }))
    await deselect(page)
    await openCrop(page, 20)
    await pressUniverShortcut(page, 'Z')
    await expect.poll(async () => (await firstImage(page)).data.transform, { message: '撤销了翻转' }).toEqual(expect.objectContaining({ flipX: false }))
    await exitEditButton(page).click()
    await waitForEditorAccess(page, 'read', 'steady')
    expect(drawingsIn((await savedContent(page, documentId)).text).first, '画面左边的 20 是图片自己的右边').toEqual(expect.objectContaining({
      srcRect: expect.objectContaining({ left: expect.closeTo(0, 0), right: expect.closeTo(20, 0) }),
      transform: expect.objectContaining({ width: expect.closeTo(rect.width - 20, 0), flipX: false }),
    }))
  })

  test('US-M5-05 裁剪过的图片不拖把手改大小：在右侧面板里填宽度，设成随单元格改大小之后改列宽，裁剪范围都跟着变；撤销、重做各一步；保存重开一致（DEF-119）', async ({ page }) => {
    const { documentId } = await prepareImageDocument(page)
    await openAndEnterEditing(page, documentId, 'steady')
    await openCrop(page, 20)
    await page.keyboard.press('Enter')
    await expect.poll(async () => (await firstImage(page)).data, { message: '前提：裁掉左边 20，剩下 100×80' }).toEqual(cropped(20, 100, 80))
    await chooseFromImageMenu(page, '编辑')
    const panel = page.locator('[data-u-comp="sidebar"]')
    const step = async (name: string, act: () => Promise<unknown>, before: unknown, after: unknown): Promise<void> => test.step(name, async () => {
      await act()
      await expect.poll(async () => (await firstImage(page)).data, { message: name }).toEqual(after)
      for (const [command, expected] of [['undo', before], ['redo', after]] as const) {
        expect(await page.evaluate(async id => window.__nerveEditorProbe?.univerAPI.executeCommand(`univer.command.${id}`), command)).toBe(true)
        await expect.poll(async () => (await firstImage(page)).data, { message: `${name}：${command}` }).toEqual(expected)
      }
    })

    await step('右侧面板里把宽度改成 150，比例锁着，高度变成 120', async () => {
      // 第一个是宽度
      await panel.locator('input').first().fill('150')
    }, cropped(20, 100, 80), cropped(30, 150, 120))

    await panel.getByText('与单元格一起移动和调整大小', { exact: true }).click()
    await expect.poll(async () => (await firstImage(page)).data, { message: '前提：随单元格改大小' }).toMatchObject({ anchorType: '1' })
    await step('图片开头的那一列加宽 50', async () => {
      const { column } = (await firstImage(page)).data.sheetTransform.from
      // 样本的列宽都是 80
      const params = { ranges: [{ startRow: 0, endRow: 0, startColumn: column, endColumn: column }], value: 130 }
      expect(await page.evaluate(async given => window.__nerveEditorProbe?.univerAPI.executeCommand('sheet.command.set-worksheet-col-width', given), params)).toBe(true)
    }, cropped(30, 150, 120), cropped(40, 200, 120))

    await saveAndWait(page)
    await reloadAndEnterEditing(page, 'steady')
    expect((await firstImage(page)).data).toEqual(cropped(40, 200, 120))
  })

  test('US-M5-05 裁剪过的图片设成随单元格改大小：横跨的几列隐藏再显示、隐藏再撤销，裁剪范围都还在；接着挪动，尺寸与裁剪范围都不变；保存重开一致（DEF-119）', async ({ page }) => {
    const { documentId } = await prepareImageDocument(page)
    await openAndEnterEditing(page, documentId, 'steady')
    await openCrop(page, 20)
    await page.keyboard.press('Enter')
    await expect.poll(async () => (await firstImage(page)).data, { message: '前提：裁掉左边 20，剩下 100×80' }).toEqual(cropped(20, 100, 80))
    await chooseFromImageMenu(page, '编辑')
    await page.locator('[data-u-comp="sidebar"]').getByText('与单元格一起移动和调整大小', { exact: true }).click()
    await expect.poll(async () => (await firstImage(page)).data, { message: '前提：随单元格改大小' }).toMatchObject({ anchorType: '1' })
    const { from, to } = (await firstImage(page)).data.sheetTransform
    const execute = async (command: string, params: object = {}): Promise<void> => {
      expect(await page.evaluate(async ([id, given]) => {
        const api = window.__nerveEditorProbe?.univerAPI
        const workbook = api?.getActiveWorkbook()
        return api?.executeCommand(id, { unitId: workbook?.getId(), subUnitId: workbook?.getActiveSheet().getSheetId(), ...given })
      }, [command, params] as const)).toBe(true)
    }
    const columns = { ranges: [{ startRow: 0, endRow: 0, startColumn: from.column, endColumn: to.column }] }
    for (const [name, back] of [
      ['再显示', async () => execute('sheet.command.set-col-visible-on-cols', columns)],
      ['撤销隐藏', async () => execute('univer.command.undo')],
    ] as const) {
      await test.step(`横跨的几列隐藏，${name}`, async () => {
        await execute('sheet.command.set-col-hidden', columns)
        await expect.poll(async () => (await firstImage(page)).data, { message: '隐藏了，裁剪范围不动' }).toEqual(cropped(20, 0, 80))
        await back()
        await expect.poll(async () => (await firstImage(page)).data, { message: name }).toEqual(cropped(20, 100, 80))
      })
    }

    // 拖完 SDK 从画布上读尺寸与裁剪范围写进数据
    await deselect(page)
    const before = await firstImage(page)
    await selectAt(page, centerOf(before.rect))
    await drag(page, centerOf(before.rect), 40, 30)
    await expect.poll(async () => (await firstImage(page)).data.transform.left, { message: '挪动了' }).toBeCloseTo(before.data.transform.left + 40, 0)
    expect((await firstImage(page)).data).toEqual(cropped(20, 100, 80))
    await saveAndWait(page)
    await reloadAndEnterEditing(page, 'steady')
    expect((await firstImage(page)).data).toEqual(cropped(20, 100, 80))
  })

  for (const { name, change, grab } of [
    // 放大到 1.5 倍再裁掉 30，撤销之后正好是 20
    { name: '放大', change: async (page: Page, { x, y, width, height }: Rect) => drag(page, { x: x + width + 1, y: y + height + 1 }, width / 2, height / 2), grab: 30 },
    { name: '挪动', change: async (page: Page, { x, y, width, height }: Rect) => drag(page, { x: x + width / 2, y: y + height / 2 }, 60, 40), grab: 20 },
  ]) {
    test(`US-M5-05 裁剪框开着时撤销图片的${name}：裁剪框还框着原来的那一块，回车写进去的正是它；按 Esc 图片在撤销之后该在的地方（DEF-115）`, async ({ page }) => {
      const { documentId } = await prepareImageDocument(page)
      await openAndEnterEditing(page, documentId, 'steady')
      const before = await firstImage(page)
      const center = centerOf(before.rect)
      const changeAndCrop = async (): Promise<void> => {
        await selectAt(page, center)
        await change(page, before.rect)
        await expect.poll(async () => (await firstImage(page)).data.transform, { message: `前提：${name}了` }).not.toEqual(before.data.transform)
        await openCrop(page, grab)
        await pressUniverShortcut(page, 'Z')
        await expect.poll(async () => (await firstImage(page)).data.transform, { message: `撤销了${name}` }).toEqual(before.data.transform)
      }

      await test.step('按 Esc', async () => {
        await changeAndCrop()
        await page.keyboard.press('Escape')
        await expectImageAt(page, { x: before.rect.x + 4, y: before.rect.y + 4 })
        expect((await firstImage(page)).data, '什么也没有裁').toEqual(before.data)
      })

      await test.step('按回车', async () => {
        await changeAndCrop()
        await page.keyboard.press('Enter')
        await expect.poll(async () => (await firstImage(page)).data, { message: '框里的那一块' }).toEqual(cropped(20, 100, 80))
      })

      await saveAndWait(page)
      await reloadAndEnterEditing(page, 'steady')
      expect((await firstImage(page)).data).toEqual(cropped(20, 100, 80))
    })
  }
})
