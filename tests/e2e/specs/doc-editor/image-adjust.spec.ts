// US-M6-05 图片的裁剪、旋转、绕排的细项与删除（M6-P6；独立审查复验 V1：入口一直看得见，之前没有用例）：
// - 裁剪：浮动工具栏的“裁剪”、侧栏的“开始裁剪”（可以先选比例）；拖裁剪框的边，回车或点别处写进去，Esc 取消。嵌入型的留在原处，浮动的
//   留下的那一块不挪地方。裁剪框还开着就退出编辑：照点别处那样写进去，不悄悄丢掉；页面重新居中（关上侧栏等）、撤销图片自己的缩放时，
//   裁剪框始终框着图片上的同一块（UR-088）；拖图片自己换的是框里露出哪一块，松手时什么也不写，之后页面再重新居中也不丢；整张伸到页面边线外面时照样
//   拖得动、不变形。锚点在单元格里的旧图片照样能裁剪；
// - 裁剪过的图片再缩放、拖动、换环绕方式：留下的还是那一块，存下的与画出来的一致（UR-083：SDK 改尺寸时不管裁剪范围，画布上的又自己多缩一次；
//   文档打开时一张图片也没有的，存下的裁剪范围也是错的，一缩放就跳掉一大块）；
// - 旋转：拖图片下面的手柄；
// - 左上角压在表格上的（表格上面的图片改成四周型就是这样）照样能缩放、旋转，往表格里拖仍然不行；
// - 左边的把手拖过页面左边线：停在边线上，右边不动；整张已经在页面外面的，照拖到的地方，宽度不成负数（UR-095）；
// - 侧栏“文字环绕”里的“自动换行”与“距正文”（四周型）：字真的跟着排；
// - 浮动工具栏的“删除”。
// 每一样都核对撤销、重做，保存、重新打开之后一致。文档是回归样本 doc-all 的收敛形态，视口 1280×1400。用到探针与测试构建：标签 @test-build
import type { Page } from '@playwright/test'
import type { DrawingData } from '../../support/doc-images.ts'
import type { DocDrawingRect } from '../../support/doc-probe.ts'
import { centerOf, clickAt, drawingRect, expectDrawingAt, openDoc, paragraphEnd, pressPointOf, QUIET_MS, stream, wait } from '../../support/doc-editing.ts'
import { expectSavedAndReopened, expectUiStep } from '../../support/doc-format.ts'
import { chooseWrapOption, docImages, drawingIn, expectCropPainted, expectImagePainted, imageOperation, imagePanel, imageToolbar, panelWrapOption, pasteFiles, plainImage, selectImage } from '../../support/doc-images.ts'
import { redoByShortcut, undoByShortcut } from '../../support/doc-ime.ts'
import { docMessages, recordDocMessages } from '../../support/doc-messages.ts'
import { docContentOf, docDrawingRect, docSnapshot, docTextIn, docUnitIdOf, executeDocCommand } from '../../support/doc-probe.ts'
import { convergedTemplate } from '../../support/doc-roundtrip.ts'
import { floatingImageInCellTemplate } from '../../support/doc-tables.ts'
import { expect, test } from '../../support/fixtures.ts'
import { EDITOR_TEST_TIMEOUT, exitEditButton, savedContent, waitForEditorAccess } from '../../support/sheet.ts'

// 打开编辑器的用例：整份 spec 放宽时限（support/sheet.ts 里有实测数字与理由）
test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

/** 样本里的嵌入型图片（120×80，rgba-text.png）与四周型的浮动图片（64×64） */
const INLINE = 'H2Qtn4'
const FLOAT = 'psivdm'
/** 表格守卫的说明（apps/web/src/editor/profile/doc-locale.ts 的 DOC_IMAGE_IN_TABLE_MESSAGE） */
const IMAGE_IN_TABLE = '表格里不能放图片。'

async function drag(page: Page, from: { readonly x: number, readonly y: number }, dx: number, dy: number): Promise<void> {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x + dx / 2, from.y + dy / 2, { steps: 5 })
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 5 })
  await page.mouse.up()
}

/** 浮动工具栏的按钮：第一个是环绕方式的下拉 */
function toolbarButton(page: Page, name: '编辑' | '裁剪' | '删除') {
  return imageToolbar(page).locator('button').nth({ 编辑: 1, 裁剪: 2, 删除: 3 }[name])
}

/** 从浮动工具栏打开裁剪框，把左边、上边各往里拖几像素；裁剪框留着 */
async function openCrop(page: Page, id: string, { left, top }: { readonly left: number, readonly top: number }): Promise<DocDrawingRect> {
  const rect = await drawingRect(page, id)
  await selectImage(page, id)
  await toolbarButton(page, '裁剪').click()
  await expect(imageToolbar(page), '裁剪时浮动工具栏收起').toHaveCount(0)
  // 抓在边的中间、往里 2 像素：裁剪框的把手压在边上
  await drag(page, { x: rect.x + 2, y: rect.y + rect.height / 2 }, left, 0)
  await drag(page, { x: rect.x + left + (rect.width - left) / 2, y: rect.y + 2 }, 0, top)
  return rect
}

/** 拖右下角的把手，图片要已经选中 */
async function dragCorner(page: Page, id: string, dx: number, dy: number): Promise<void> {
  const rect = await drawingRect(page, id)
  await drag(page, { x: rect.x + rect.width + 1, y: rect.y + rect.height + 1 }, dx, dy)
}

/** 从右下角放大、缩小：宽、高各加这么多，比例不变（SDK 从角上拖时锁住比例） */
async function resize(page: Page, id: string, dx: number, dy: number): Promise<void> {
  await selectImage(page, id)
  await dragCorner(page, id, dx, dy)
}

/** 拖旋转的手柄，顺时针转二三十度：手柄的中心在图片下面约 41 像素，往左拖 */
async function rotate(page: Page, rect: DocDrawingRect): Promise<void> {
  await drag(page, { x: centerOf(rect).x, y: rect.y + rect.height + 41 }, -40, -10)
}

/**
 * 打开一份没有图片的文档，在第一段的末尾粘贴一张 rgba-text.png（48×32），放大到 120×80。拖完之后由 SDK 的哪一处先写，随文档打开时有没有图片
 * 而变（UR-083）：没有图片的，改前存下的裁剪范围是错的
 */
async function openWithPasted(page: Page): Promise<{ readonly documentId: string, readonly id: string }> {
  const documentId = await openDoc(page, 'adjust-new', convergedTemplate('minimal'))
  expect(docImages(await docSnapshot(page)), '前提：打开时没有图片').toEqual([])
  const at = (await stream(page)).indexOf('\r')
  await clickAt(page, at)
  await pasteFiles(page, ['rgba-text.png'])
  await expect(imageOperation(page)).toHaveText('粘贴已完成。已插入 1/1 张图片。')
  const id = docImages(await docSnapshot(page)).find(image => image.at === at)?.drawingId ?? ''
  await expectImagePainted(page, id)
  await wait(page, QUIET_MS)
  await resize(page, id, 72, 48)
  await expect.poll(async () => {
    const { width, height } = drawingIn(await docSnapshot(page), id).docTransform.size
    return [Math.round(width), Math.round(height)]
  }, { message: '前提：放大' }).toEqual([120, 80])
  await wait(page, QUIET_MS)
  return { documentId, id }
}

/** 裁剪范围与尺寸；拖动有小数，差不到半个像素 */
function near({ left = 0, top = 0, right = 0, bottom = 0 }: NonNullable<DrawingData['srcRect']>, width: number, height: number): Record<string, unknown> {
  const about = (value: number): unknown => expect.closeTo(value, 0)
  return { srcRect: { left: about(left), top: about(top), right: about(right), bottom: about(bottom) }, docTransform: { size: { width: about(width), height: about(height) } } }
}

/** 做一步，图片的数据成为 expected；画出来的正是留下的那一块；撤销、重做各一次，数据与画的都回得去、回得来 */
async function expectImageStep(page: Page, id: string, label: string, act: () => Promise<void>, expected: Record<string, unknown>, painted: (message: string) => Promise<void>): Promise<void> {
  await test.step(label, async () => {
    await wait(page, QUIET_MS)
    const before = await docSnapshot(page)
    const from = await drawingRect(page, id)
    await act()
    await expect.poll(async () => drawingIn(await docSnapshot(page), id), { message: label }).toMatchObject(expected)
    await wait(page, QUIET_MS)
    const after = await docSnapshot(page)
    const to = await drawingRect(page, id)
    await painted(`${label}：画出来的`)
    await undoByShortcut(page)
    expect(docContentOf(await docSnapshot(page)), `${label}：撤销`).toEqual(docContentOf(before))
    await expectDrawingAt(page, id, from, `${label}：撤销之后画回原处`)
    await painted(`${label}：撤销之后画出来的`)
    await redoByShortcut(page)
    expect(docContentOf(await docSnapshot(page)), `${label}：重做`).toEqual(docContentOf(after))
    await expectDrawingAt(page, id, to, `${label}：重做之后的地方`)
    await painted(`${label}：重做之后画出来的`)
    await wait(page, QUIET_MS)
  })
}

test.describe('US-M6-05 裁剪图片', { tag: '@test-build' }, () => {
  test('US-M6-05 裁剪嵌入型的图片：裁掉左边与上边，回车写进去，留在原处，画出来的是留下的那一块；撤销重做；保存重开一致', async ({ page }) => {
    const documentId = await openDoc(page, 'adjust-crop')
    const painted = async (message: string): Promise<void> => expectCropPainted(page, INLINE, message)
    const rect = await drawingRect(page, INLINE)
    await expectImageStep(page, INLINE, '裁剪', async () => {
      await openCrop(page, INLINE, { left: 50, top: 10 })
      await page.keyboard.press('Enter')
    }, near({ left: 50, top: 10 }, 70, 70), painted)
    await expectDrawingAt(page, INLINE, rect, '左上角不动')
    await expectSavedAndReopened(page, documentId)
    expect(drawingIn(await docSnapshot(page), INLINE), '重开之后').toMatchObject(near({ left: 50, top: 10 }, 70, 70))
    await painted('重开之后画出来的')
  })

  test('US-M6-05 裁剪四周型的图片：留下的那一块不挪地方；撤销重做；保存重开一致', async ({ page }) => {
    const documentId = await openDoc(page, 'adjust-crop-float')
    const rect = await drawingRect(page, FLOAT)
    await expectImageStep(page, FLOAT, '裁剪', async () => {
      await openCrop(page, FLOAT, { left: 20, top: 16 })
      await page.keyboard.press('Enter')
    }, near({ left: 20, top: 16 }, 44, 48), async () => expectImagePainted(page, FLOAT))
    const kept = { x: rect.x + 20, y: rect.y + 16 }
    await expectDrawingAt(page, FLOAT, kept, '留下的那一块在原来的地方')
    await expectSavedAndReopened(page, documentId)
    expect(drawingIn(await docSnapshot(page), FLOAT), '重开之后').toMatchObject(near({ left: 20, top: 16 }, 44, 48))
    await expectImagePainted(page, FLOAT)
  })

  test('US-M6-05 裁剪时点一下别处写进去；按 Esc 取消，图片不变', async ({ page }) => {
    const documentId = await openDoc(page, 'adjust-crop-end')
    const painted = async (message: string): Promise<void> => expectCropPainted(page, INLINE, message)
    const before = await docSnapshot(page)
    await openCrop(page, INLINE, { left: 50, top: 10 })
    await page.keyboard.press('Escape')
    await wait(page, QUIET_MS)
    expect(docContentOf(await docSnapshot(page)), 'Esc：什么也没变').toEqual(docContentOf(before))
    await painted('Esc：画的还是整张')
    await expectImageStep(page, INLINE, '点别处', async () => {
      await openCrop(page, INLINE, { left: 50, top: 10 })
      await clickAt(page, (await stream(page)).indexOf('居中段落') + 1)
    }, near({ left: 50, top: 10 }, 70, 70), painted)
    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-05 侧栏的“开始裁剪”：先选 1:1，从两边各裁一样多；回车写进去；撤销重做；保存重开一致', async ({ page }) => {
    const documentId = await openDoc(page, 'adjust-crop-panel')
    await selectImage(page, INLINE)
    await toolbarButton(page, '编辑').click()
    await expect(imagePanel(page)).toBeVisible()
    await expectImageStep(page, INLINE, '1:1', async () => {
      await imagePanel(page).locator('[data-u-comp="select"]').filter({ hasText: '自由比例裁剪' }).click()
      await page.getByRole('menu').getByText('1:1', { exact: true }).click()
      await imagePanel(page).getByRole('button', { name: '开始裁剪' }).click()
      await page.keyboard.press('Enter')
    }, near({ left: 20, right: 20 }, 80, 80), async message => expectCropPainted(page, INLINE, message))
    await expectSavedAndReopened(page, documentId)
  })

  // 从侧栏点“开始裁剪”、拖过裁剪框之后，侧栏里就空了，多半会顺手关上它
  const closePanel = async (page: Page): Promise<void> => {
    await imagePanel(page).locator('header').getByRole('button').click()
    await expect(imagePanel(page)).toBeHidden()
  }
  const widen = (width: number) => async (page: Page): Promise<void> => page.setViewportSize({ width, height: 1400 })
  for (const [name, recenter, restore] of [
    ['关上侧栏', closePanel, async () => {}],
    ['窗口变窄', widen(1000), widen(1280)],
  ] as const) {
    test(`US-M6-05 裁剪框开着时${name}，页面重新居中：裁剪框跟着图片走，回车写进去的还是框里的那一块；按 Esc 取消时图片画在现在该在的地方；撤销重做；保存重开一致`, async ({ page }) => {
      const documentId = await openDoc(page, 'adjust-crop-recenter')
      /** 打开侧栏，从那里开始裁剪，左边往里拖 50；裁剪框开着，页面重新居中 */
      const cropThenRecenter = async (): Promise<void> => {
        await selectImage(page, INLINE)
        await toolbarButton(page, '编辑').click()
        await expect(imagePanel(page)).toBeVisible()
        await wait(page, QUIET_MS)
        const { x, y, height } = await drawingRect(page, INLINE)
        await imagePanel(page).getByRole('button', { name: '开始裁剪' }).click()
        await drag(page, { x: x + 2, y: y + height / 2 }, 50, 0)
        const neighbor = await drawingRect(page, FLOAT)
        await recenter(page)
        await expect.poll(async () => Math.abs((await drawingRect(page, FLOAT)).x - neighbor.x), { message: '前提：页面重新居中，图片都挪了地方' }).toBeGreaterThan(5)
        await wait(page, QUIET_MS)
      }
      /** 离旁边那张图片多远：旁边那张照排版画，不受裁剪影响 */
      const fromNeighbor = async (): Promise<number> => (await drawingRect(page, INLINE)).x - (await drawingRect(page, FLOAT)).x
      const [before, distance] = [await docSnapshot(page), await fromNeighbor()]

      await test.step('按 Esc 取消', async () => {
        await cropThenRecenter()
        await page.keyboard.press('Escape')
        await wait(page, QUIET_MS)
        expect(docContentOf(await docSnapshot(page)), '什么也没变').toEqual(docContentOf(before))
        expect(await fromNeighbor(), '图片在排版该在的地方').toBeCloseTo(distance, 0)
        // 选中框与把手也在那里：不重新点图片，从右下角拖得动
        await dragCorner(page, INLINE, 30, 20)
        await expect.poll(async () => drawingIn(await docSnapshot(page), INLINE), { message: '从右下角拖大' }).toMatchObject({ docTransform: { size: { width: expect.closeTo(150, 0), height: expect.closeTo(100, 0) } } })
        await wait(page, QUIET_MS)
        await undoByShortcut(page)
        expect(docContentOf(await docSnapshot(page)), '撤销拖大').toEqual(docContentOf(before))
        await restore(page)
        await wait(page, QUIET_MS)
        await expectCropPainted(page, INLINE, '画的还是整张')
      })

      await test.step('按回车写进去', async () => {
        await cropThenRecenter()
        await page.keyboard.press('Enter')
        await expect.poll(async () => drawingIn(await docSnapshot(page), INLINE), { message: '框里的那一块' }).toMatchObject(near({ left: 50 }, 70, 80))
        await wait(page, QUIET_MS)
        await restore(page)
        await wait(page, QUIET_MS)
        await expectCropPainted(page, INLINE, '画出来的')
        const after = await docSnapshot(page)
        await undoByShortcut(page)
        expect(docContentOf(await docSnapshot(page)), '撤销').toEqual(docContentOf(before))
        await expectCropPainted(page, INLINE, '撤销之后画出来的')
        await redoByShortcut(page)
        expect(docContentOf(await docSnapshot(page)), '重做').toEqual(docContentOf(after))
        await expectCropPainted(page, INLINE, '重做之后画出来的')
      })

      await expectSavedAndReopened(page, documentId)
      await expectCropPainted(page, INLINE, '重开之后画出来的')
    })
  }

  test('US-M6-05 裁剪框开着时放大图片自己，再关上侧栏让页面重新居中：放大的还在，回车写进去的是画面上看到的那一块；撤销重做；保存重开一致', async ({ page }) => {
    const documentId = await openDoc(page, 'adjust-crop-grown')
    await expectImageStep(page, INLINE, '裁掉左边 50，整张放大到 1.25 倍，关上侧栏', async () => {
      await selectImage(page, INLINE)
      await toolbarButton(page, '编辑').click()
      await expect(imagePanel(page)).toBeVisible()
      await wait(page, QUIET_MS)
      const { x, y, height } = await drawingRect(page, INLINE)
      await imagePanel(page).getByRole('button', { name: '开始裁剪' }).click()
      await drag(page, { x: x + 2, y: y + height / 2 }, 50, 0)
      // 图片自己左上角的把手：右下角不动，整张由 120×80 变成 150×100
      await drag(page, { x: x - 1, y: y - 1 }, -30, -20)
      const neighbor = await drawingRect(page, FLOAT)
      await closePanel(page)
      await expect.poll(async () => Math.abs((await drawingRect(page, FLOAT)).x - neighbor.x), { message: '前提：页面重新居中' }).toBeGreaterThan(5)
      await wait(page, QUIET_MS)
      await page.keyboard.press('Enter')
    }, near({ left: 80, top: 20 }, 70, 80), async message => expectCropPainted(page, INLINE, message))
    await expectSavedAndReopened(page, documentId)
    await expectCropPainted(page, INLINE, '重开之后画出来的')
  })

  test('US-M6-05 裁掉的左边比图片离页面左边还宽，整张伸到页面外面：再打开裁剪框，在框里照样拖得动；点一下图片自己的把手，回车写进去的没有变形；撤销重做；保存重开一致', async ({ page }) => {
    const documentId = await openDoc(page, 'adjust-crop-edge')
    const painted = async (message: string): Promise<void> => expectCropPainted(page, INLINE, message)
    await expectImageStep(page, INLINE, '先放大到两倍', async () => resize(page, INLINE, 120, 80), { docTransform: { size: { width: expect.closeTo(240, 0), height: expect.closeTo(160, 0) } } }, painted)
    await expectImageStep(page, INLINE, '裁掉左边 170', async () => {
      await openCrop(page, INLINE, { left: 170, top: 0 })
      await page.keyboard.press('Enter')
    }, near({ left: 170 }, 70, 160), painted)
    const rect = await drawingRect(page, INLINE)
    await expectImageStep(page, INLINE, '在框里往右拖 20，再点一下图片自己右下角的把手', async () => {
      await selectImage(page, INLINE)
      await toolbarButton(page, '裁剪').click()
      await expect(imageToolbar(page), '裁剪时浮动工具栏收起').toHaveCount(0)
      await drag(page, centerOf(rect), 20, 0)
      await drag(page, { x: rect.x + 70 + 20 + 1, y: rect.y + 160 + 1 }, 0, 0)
      await page.keyboard.press('Enter')
    }, near({ left: 150, right: 20 }, 70, 160), painted)
    await expectDrawingAt(page, INLINE, rect, '留下的那一块在原来的地方')
    await expectSavedAndReopened(page, documentId)
    await expectCropPainted(page, INLINE, '重开之后画出来的')
  })

  test('US-M6-05 裁剪框开着时缩放画布：照点别处那样写进去，是框里的那一块；一步撤销、重做', async ({ page }) => {
    await openDoc(page, 'adjust-crop-zoom')
    const before = await docSnapshot(page)
    const zoom = async (zoomRatio: number): Promise<void> => {
      expect(await executeDocCommand(page, 'doc.operation.set-zoom-ratio', { unitId: docUnitIdOf(before), zoomRatio })).toEqual({ result: true })
    }
    await openCrop(page, INLINE, { left: 50, top: 10 })
    await zoom(1.25)
    await expect.poll(async () => drawingIn(await docSnapshot(page), INLINE), { message: '框里的那一块' }).toMatchObject(near({ left: 50, top: 10 }, 70, 70))
    await wait(page, QUIET_MS)
    await zoom(1)
    await wait(page, QUIET_MS)
    await expectCropPainted(page, INLINE, '画出来的')
    const after = await docSnapshot(page)
    await undoByShortcut(page)
    expect(docContentOf(await docSnapshot(page)), '撤销').toEqual(docContentOf(before))
    await expectCropPainted(page, INLINE, '撤销之后画出来的')
    await redoByShortcut(page)
    expect(docContentOf(await docSnapshot(page)), '重做').toEqual(docContentOf(after))
    await expectCropPainted(page, INLINE, '重做之后画出来的')
  })

  test('US-M6-05 裁剪框开着时撤销图片的缩放：裁剪框跟着变小，还框着原来的那一块，回车写进去的正是它；撤销重做；保存重开一致', async ({ page }) => {
    const documentId = await openDoc(page, 'adjust-crop-undo')
    const before = await docSnapshot(page)
    await resize(page, INLINE, 60, 40)
    await expect.poll(async () => drawingIn(await docSnapshot(page), INLINE).docTransform.size, { message: '前提：放大到 1.5 倍' }).toEqual({ width: expect.closeTo(180, 0), height: expect.closeTo(120, 0) })
    await wait(page, QUIET_MS)
    await openCrop(page, INLINE, { left: 45, top: 0 })
    await undoByShortcut(page)
    expect(docContentOf(await docSnapshot(page)), '缩放撤销了').toEqual(docContentOf(before))
    await wait(page, QUIET_MS)
    await page.keyboard.press('Enter')
    await expect.poll(async () => drawingIn(await docSnapshot(page), INLINE), { message: '框里的那一块' }).toMatchObject(near({ left: 30 }, 90, 80))
    await wait(page, QUIET_MS)
    await expectCropPainted(page, INLINE, '画出来的')
    const after = await docSnapshot(page)
    await undoByShortcut(page)
    expect(docContentOf(await docSnapshot(page)), '撤销裁剪').toEqual(docContentOf(before))
    await expectCropPainted(page, INLINE, '撤销裁剪之后画出来的')
    await redoByShortcut(page)
    expect(docContentOf(await docSnapshot(page)), '重做').toEqual(docContentOf(after))
    await expectSavedAndReopened(page, documentId)
    await expectCropPainted(page, INLINE, '重开之后画出来的')
  })

  test('US-M6-05 锚点在单元格里的图片（旧数据）：裁剪时按 Esc 取消，图片不变，接着拖得大；回车照常写进去；撤销重做；保存重开一致', async ({ page }) => {
    const documentId = await openDoc(page, 'adjust-crop-cell', floatingImageInCellTemplate())
    const painted = async (): Promise<void> => expectImagePainted(page, FLOAT)
    const [before, rect] = [await docSnapshot(page), await drawingRect(page, FLOAT)]
    await openCrop(page, FLOAT, { left: 20, top: 0 })
    await page.keyboard.press('Escape')
    await wait(page, QUIET_MS)
    expect(docContentOf(await docSnapshot(page)), 'Esc：什么也没变').toEqual(docContentOf(before))
    await expectDrawingAt(page, FLOAT, rect, 'Esc：画在原处')
    // Esc 之后图片仍选中，把手在它的边上
    await expectImageStep(page, FLOAT, '从右下角拖大', async () => dragCorner(page, FLOAT, 32, 32), { docTransform: { size: { width: expect.closeTo(96, 0), height: expect.closeTo(96, 0) } } }, painted)
    await expectImageStep(page, FLOAT, '裁剪', async () => {
      await openCrop(page, FLOAT, { left: 20, top: 0 })
      await page.keyboard.press('Enter')
    }, near({ left: 20 }, 76, 96), painted)
    await expectSavedAndReopened(page, documentId)
    expect(drawingIn(await docSnapshot(page), FLOAT), '重开之后').toMatchObject(near({ left: 20 }, 76, 96))
    await painted()
  })

  test('US-M6-05 裁剪框还开着就退出编辑：照点别处那样写进去，存下的、画出来的都是裁剪过的', async ({ page }) => {
    const documentId = await openDoc(page, 'adjust-crop-exit')
    await openCrop(page, INLINE, { left: 50, top: 10 })
    await exitEditButton(page).click()
    await waitForEditorAccess(page, 'read', 'steady')
    expect(drawingIn((await savedContent(page, documentId)).text, INLINE), '服务器上的图片').toMatchObject(near({ left: 50, top: 10 }, 70, 70))
    await expectCropPainted(page, INLINE, '阅读时画出来的')
  })

  for (const { kind, id, cut, width, height, grow, expectPainted } of [
    { kind: '嵌入型', id: INLINE, cut: { left: 50, top: 10 }, width: 70, height: 70, grow: { width: 60, height: 40 }, expectPainted: expectCropPainted },
    { kind: '四周型', id: FLOAT, cut: { left: 20, top: 16 }, width: 44, height: 48, grow: { width: 16, height: 16 }, expectPainted: async (page: Page, id: string) => expectImagePainted(page, id) },
  ]) {
    test(`US-M6-05 裁剪过的${kind}图片再打开裁剪框，拖图片自己：框留在原地，松手时什么也不写；按 Esc 不变，回车写进去的正是框里露出的那一块，没有变形；转图片自己，裁剪框跟着转；撤销重做；保存重开一致`, async ({ page }) => {
      const documentId = await openDoc(page, 'adjust-crop-pan')
      const painted = async (message: string): Promise<void> => expectPainted(page, id, message)
      await recordDocMessages(page)
      await expectImageStep(page, id, '先裁一次', async () => {
        await openCrop(page, id, cut)
        await page.keyboard.press('Enter')
      }, near(cut, width, height), painted)
      const rect = await drawingRect(page, id)
      // 框里、离边上的把手远一点
      const inFrame = { x: rect.x + width * 3 / 4, y: rect.y + height / 2 }
      const reopenCrop = async (): Promise<void> => {
        await selectImage(page, id)
        await toolbarButton(page, '裁剪').click()
        await expect(imageToolbar(page), '裁剪时浮动工具栏收起').toHaveCount(0)
      }

      await test.step('在框里按住图片往下拖过下面的表格，再按 Esc：什么也不写，也不说表格里不能放图片', async () => {
        const before = await docSnapshot(page)
        await reopenCrop()
        await drag(page, inFrame, 0, 60)
        await wait(page, QUIET_MS)
        expect(docContentOf(await docSnapshot(page)), '松手时什么也不写').toEqual(docContentOf(before))
        await page.keyboard.press('Escape')
        await wait(page, QUIET_MS)
        expect(docContentOf(await docSnapshot(page)), 'Esc 之后').toEqual(docContentOf(before))
        await expectDrawingAt(page, id, rect, 'Esc 之后画在原处')
        await painted('Esc 之后画出来的')
        expect(await docMessages(page)).toEqual([])
      })

      const panned = { left: cut.left - 12, top: cut.top - 6, right: 12, bottom: 6 }
      await expectImageStep(page, id, '在框里拖图片', async () => {
        await reopenCrop()
        await drag(page, inFrame, 12, 6)
        await page.keyboard.press('Enter')
      }, near(panned, width, height), painted)
      await expectDrawingAt(page, id, rect, '留下的那一块在原来的地方')

      const grown = { ...panned, right: panned.right + grow.width, bottom: panned.bottom + grow.height }
      await expectImageStep(page, id, '拖图片自己右下角的把手放大', async () => {
        await reopenCrop()
        await drag(page, { x: rect.x + width + panned.right + 1, y: rect.y + height + panned.bottom + 1 }, grow.width, grow.height)
        await page.keyboard.press('Enter')
      }, near(grown, width, height), painted)
      await expectDrawingAt(page, id, rect, '留下的那一块在原来的地方')

      await test.step('转图片自己：当即写进数据，回车之后还是那一块', async () => {
        await reopenCrop()
        const whole = { x: rect.x - grown.left, y: rect.y - grown.top, width: width + grown.left + grown.right, height: height + grown.top + grown.bottom }
        await rotate(page, whole)
        const angle = async (): Promise<number> => drawingIn(await docSnapshot(page), id).docTransform.angle ?? 0
        await expect.poll(angle, { message: '当即写进数据' }).toBeGreaterThan(10)
        const turned = await angle()
        await page.keyboard.press('Enter')
        await wait(page, QUIET_MS)
        expect(drawingIn(await docSnapshot(page), id)).toMatchObject(near(grown, width, height))
        expect(await angle()).toBeCloseTo(turned, 1)
        await expectImagePainted(page, id)
      })

      const after = drawingIn(await docSnapshot(page), id)
      await expectSavedAndReopened(page, documentId)
      expect(drawingIn(await docSnapshot(page), id), '重开之后').toEqual(after)
      await expectImagePainted(page, id)
    })
  }

  // 打开时就有的那张在表格上面，改成四周型之后压在表格上：往下拖过表格
  for (const [kind, open, [dx, dy]] of [
    ['打开时就有的图片', async (page: Page) => ({ documentId: await openDoc(page, 'adjust-old'), id: INLINE as string }), [60, 140]],
    ['打开时没有图片、粘贴进来的第一张', openWithPasted, [60, 40]],
  ] as const) {
    test(`US-M6-05 裁剪过的图片接着缩放、换环绕方式、拖动、再裁剪（${kind}）：留下的始终是那一块，存下的与画出来的一致；撤销重做；保存重开一致`, async ({ page }) => {
      const { documentId, id } = await open(page)
      const painted = async (message: string): Promise<void> => expectCropPainted(page, id, message)
      const step = async (label: string, act: () => Promise<void>, expected: Record<string, unknown>): Promise<void> => expectImageStep(page, id, label, act, expected, painted)
      await painted('前提：整张')
      await step('裁掉左边 20', async () => {
        await openCrop(page, id, { left: 20, top: 0 })
        await page.keyboard.press('Enter')
      }, near({ left: 20 }, 100, 80))
      await step('放大到 1.6 倍', async () => resize(page, id, 60, 48), near({ left: 32 }, 160, 128))
      await step('换成四周型', async () => {
        await selectImage(page, id)
        await chooseWrapOption(page, '四周型')
      }, { ...near({ left: 32 }, 160, 128), layoutType: 3 })
      await step('缩小一半', async () => resize(page, id, -80, -64), near({ left: 16 }, 80, 64))
      await step('往右下拖', async () => {
        await selectImage(page, id)
        await drag(page, pressPointOf(await drawingRect(page, id)), dx, dy)
      }, near({ left: 16 }, 80, 64))
      await step('再裁掉上边 16', async () => {
        await openCrop(page, id, { left: 0, top: 16 })
        await page.keyboard.press('Enter')
      }, near({ left: 16, top: 16 }, 80, 48))
      await step('横着拉宽一倍', async () => {
        const rect = await drawingRect(page, id)
        await selectImage(page, id)
        // 右边中间的手柄从边上往外约 6 像素：往外 3 像素抓在它中间
        await drag(page, { x: rect.x + rect.width + 3, y: rect.y + rect.height / 2 }, 80, 0)
      }, near({ left: 32, top: 16 }, 160, 48))
      await expectSavedAndReopened(page, documentId)
      expect(drawingIn(await docSnapshot(page), id), '重开之后').toMatchObject(near({ left: 32, top: 16 }, 160, 48))
      await painted('重开之后画出来的')
    })
  }
})

test.describe('US-M6-05 旋转图片、绕排的细项与工具栏的删除', { tag: '@test-build' }, () => {
  for (const [kind, id] of [['嵌入型', INLINE], ['四周型', FLOAT]] as const) {
    test(`US-M6-05 旋转${kind}的图片：拖下面的手柄转过去，尺寸不变；撤销重做；保存重开一致`, async ({ page }) => {
      const documentId = await openDoc(page, 'adjust-rotate')
      const { size } = drawingIn(await docSnapshot(page), id).docTransform
      const rect = await drawingRect(page, id)
      await expectImageStep(page, id, '旋转', async () => {
        await selectImage(page, id)
        await rotate(page, rect)
        await expect.poll(async () => drawingIn(await docSnapshot(page), id).docTransform.angle ?? 0, { message: '转了二三十度' }).toBeGreaterThan(20)
      }, { docTransform: { size } }, async () => expectImagePainted(page, id))
      expect(drawingIn(await docSnapshot(page), id).docTransform.angle).toBeLessThan(45)
      await expectSavedAndReopened(page, documentId)
      await expectImagePainted(page, id)
    })
  }

  for (const [handle, dx, dy] of [['左边', -160, 0], ['左上角', -180, -120]] as const) {
    test(`US-M6-05 拖图片${handle}的把手越过页面左边线：停在边线上，右边不动，不会猛地变宽；撤销重做；保存重开一致（DEF-120）`, async ({ page }) => {
      const documentId = await openDoc(page, 'adjust-page-edge')
      const rect = await drawingRect(page, INLINE)
      // 样本里的浮动图片紧贴着页面的左边
      const width = rect.x + rect.width - (await drawingRect(page, FLOAT)).x
      await expectImageStep(page, INLINE, `拖${handle}`, async () => {
        await selectImage(page, INLINE)
        await drag(page, { x: rect.x - 1, y: dy === 0 ? rect.y + rect.height / 2 : rect.y - 1 }, dx, dy)
      }, { docTransform: { size: { width: expect.closeTo(width, 0) } } }, async () => expectImagePainted(page, INLINE))
      await expectSavedAndReopened(page, documentId)
      expect(drawingIn(await docSnapshot(page), INLINE).docTransform.size.width, '重开之后').toBeCloseTo(width, 0)
    })
  }

  test('US-M6-05 用方向键把图片整张挪到页面左边外面，再拖右边的把手：照拖到的地方变宽，不会变成负的，图片还点得中；撤销重做；保存重开一致（DEF-120）', async ({ page }) => {
    const documentId = await openDoc(page, 'adjust-outside')
    const start = await drawingRect(page, FLOAT)
    await selectImage(page, FLOAT)
    // 样本里 64×64 的浮动图片紧贴着页面的左边；方向键一次挪 2 像素
    for (let index = 0; index < 40; index++)
      await page.keyboard.press('ArrowLeft')
    const outside = { x: start.x - 80, y: start.y }
    await expectDrawingAt(page, FLOAT, outside, '前提：整张在页面左边外面')
    await expectImageStep(page, FLOAT, '拖右边的把手', async () => {
      await selectImage(page, FLOAT)
      await drag(page, { x: outside.x + start.width + 3, y: outside.y + start.height / 2 }, 10, 0)
    }, { docTransform: { size: { width: expect.closeTo(start.width + 10, 0), height: expect.closeTo(start.height, 0) } } }, async () => expectImagePainted(page, FLOAT))
    await selectImage(page, FLOAT)
    await expectSavedAndReopened(page, documentId)
    expect(drawingIn(await docSnapshot(page), FLOAT).docTransform.size.width, '重开之后').toBeCloseTo(start.width + 10, 0)
    await expectImagePainted(page, FLOAT)
  })

  test('US-M6-05 左上角压在表格上的四周型图片照样能缩放、旋转，占位留在原处；往表格里拖仍然不行并说明；撤销重做；保存重开一致', async ({ page }) => {
    const documentId = await openDoc(page, 'adjust-over-table')
    const image = async () => docImages(await docSnapshot(page)).find(({ drawingId }) => drawingId === INLINE)
    await selectImage(page, INLINE)
    await chooseWrapOption(page, '四周型')
    await expect.poll(async () => (await image())?.layoutType).toBe(3)
    await wait(page, QUIET_MS)
    const at = (await image())?.at
    await recordDocMessages(page)

    await test.step('前提：左上角压在表格上，拖一点点被取消，图片回到原处', async () => {
      const [before, rect] = [await docSnapshot(page), await drawingRect(page, INLINE)]
      await selectImage(page, INLINE)
      await drag(page, pressPointOf(rect), 12, 8)
      await expect.poll(async () => docMessages(page)).toEqual([IMAGE_IN_TABLE])
      await expectDrawingAt(page, INLINE, rect, '回到原处')
      expect(docContentOf(await docSnapshot(page))).toEqual(docContentOf(before))
    })

    const painted = async (): Promise<void> => expectImagePainted(page, INLINE)
    await expectImageStep(page, INLINE, '缩小', async () => resize(page, INLINE, -30, -20), { docTransform: { size: { width: expect.closeTo(90, 0), height: expect.closeTo(60, 0) } } }, painted)
    await expectImageStep(page, INLINE, '旋转', async () => {
      const rect = await drawingRect(page, INLINE)
      await selectImage(page, INLINE)
      await rotate(page, rect)
      await expect.poll(async () => drawingIn(await docSnapshot(page), INLINE).docTransform.angle ?? 0, { message: '转了二三十度' }).toBeGreaterThan(20)
    }, { layoutType: 3 }, painted)
    expect((await image())?.at, '占位留在原处').toBe(at)
    expect(await docMessages(page), '缩放、旋转时不说').toEqual([IMAGE_IN_TABLE])
    await expectSavedAndReopened(page, documentId)
    await painted()
  })

  /** 排成几行的字，每个字都不同：图片哪一边有字认得出 */
  const WORDS = Array.from({ length: 200 }, (_, index) => String.fromCodePoint(0x4E00 + index)).join('')
  /** 图片左右两边、与它一样高的两条（各 60 像素宽，离图片 4 像素） */
  const beside = ({ x, y, width, height }: DocDrawingRect) => ({
    left: { x: x - 64, y: y + 8, width: 60, height: height - 16 },
    right: { x: x + width + 4, y: y + 8, width: 60, height: height - 16 },
  })

  test('US-M6-05 四周型的“自动换行”与“距正文”：左侧、右侧时另一边没有字，两侧时都有；距离留得出来；各一步撤销重做；保存重开一致', async ({ page }) => {
    const documentId = await openDoc(page, 'adjust-wrap')
    const start = paragraphEnd(await stream(page), '五级标题') + 1
    await clickAt(page, start)
    await page.keyboard.insertText(WORDS)
    await wait(page, QUIET_MS)
    await clickAt(page, start + 60)
    await pasteFiles(page, [await plainImage(150, 90)])
    await expect(imageOperation(page)).toHaveText('粘贴已完成。已插入 1/1 张图片。')
    const id = docImages(await docSnapshot(page)).find(image => image.at === start + 60)?.drawingId ?? ''
    await expect.poll(async () => (await docDrawingRect(page, id))?.width, { message: '图片画出来了' }).toBe(150)
    await wait(page, QUIET_MS)
    await selectImage(page, id)
    await chooseWrapOption(page, '四周型')
    await expect.poll(async () => docImages(await docSnapshot(page)).find(image => image.drawingId === id)?.layoutType).toBe(3)
    await wait(page, QUIET_MS)
    /** 图片两边有没有字 */
    const sides = async (): Promise<readonly [boolean, boolean]> => {
      const { left, right } = beside(await drawingRect(page, id))
      return [await docTextIn(page, left) !== '', await docTextIn(page, right) !== '']
    }
    await expect.poll(sides, { message: '前提：两边都有字' }).toEqual([true, true])

    await selectImage(page, id)
    await toolbarButton(page, '编辑').click()
    /** 在侧栏里改一样，等 command 执行完，写进图片的是 expected；点功能区的撤销、重做各一步 */
    const change = async (label: string, act: () => Promise<void>, command: string, expected: Partial<DrawingData>): Promise<void> => test.step(label, async () => {
      await wait(page, QUIET_MS)
      const after = await expectUiStep(page, { label, act, command, check: () => {} })
      expect(drawingIn(after, id), label).toMatchObject(expected)
    })
    for (const [name, wrapText, expected] of [['左侧', 1, [true, false]], ['右侧', 2, [false, true]], ['两侧', 0, [true, true]]] as const) {
      await change(`自动换行：${name}`, async () => panelWrapOption(page, name).click(), 'doc.command.update-doc-drawing-wrap-text', { wrapText })
      await expect.poll(sides, { message: `${name}：哪边有字` }).toEqual(expected)
    }
    for (const [name, key] of [['上（px）', 'distT'], ['左（px）', 'distL'], ['下（px）', 'distB'], ['右（px）', 'distR']] as const)
      await change(`距正文：${name}`, async () => imagePanel(page).getByText(name, { exact: true }).locator('xpath=..').locator('input').fill('70'), 'doc.command.update-doc-drawing-distance', { [key]: 70 })
    await expect.poll(sides, { message: '左右各留 70 像素：紧挨着的两条里没有字' }).toEqual([false, false])
    await expectSavedAndReopened(page, documentId)
    expect(await sides(), '重开之后也留着').toEqual([false, false])
  })

  test('US-M6-05 浮动工具栏的“删除”：嵌入型与浮动的都删得掉；撤销回来、重做；保存重开一致', async ({ page }) => {
    const documentId = await openDoc(page, 'adjust-delete')
    for (const id of [INLINE, FLOAT]) {
      const before = await docSnapshot(page)
      const rect = await drawingRect(page, id)
      await selectImage(page, id)
      await toolbarButton(page, '删除').click()
      await expect.poll(async () => docImages(await docSnapshot(page)).map(image => image.drawingId), { message: '删掉了' }).not.toContain(id)
      const after = await docSnapshot(page)
      await wait(page, QUIET_MS)
      await undoByShortcut(page)
      expect(docContentOf(await docSnapshot(page)), '撤销').toEqual(docContentOf(before))
      await expectDrawingAt(page, id, rect, '撤销之后画回原处')
      await redoByShortcut(page)
      expect(docContentOf(await docSnapshot(page)), '重做').toEqual(docContentOf(after))
      await wait(page, QUIET_MS)
    }
    await expectSavedAndReopened(page, documentId)
  })
})
