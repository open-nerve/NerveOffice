// US-M5-05 浮动图片跟着它锚着的格子：筛选、隐藏行列、拖表头改列宽、自动行高、插入行之后，图片还在自己那一行旁边，大小照它的设置（DEF-121、UR-096）。
// 默认设置的图片随单元格移动、不改大小；另一种随单元格移动、也改大小。撤销、重做，切换工作表与保存重开也核对。
// 转过、翻转过的图片，行列变了角度与翻转都留着；裁剪过的，重开时大小重新量过，露出来的还是那一块（DEF-122）。
// 用到探针（只在测试构建里）：标签 @test-build
import type { Page } from '@playwright/test'
import { cellRect, nameBox, probeSnapshot, runFacade, setCellValue } from '../../support/editor-probe.ts'
import { expect, test } from '../../support/fixtures.ts'
import { drawingsIn, expectImagePixels, prepareImageDocument } from '../../support/image-editor.ts'
import { canvasOrigin } from '../../support/read-only-checks.ts'
import { EDITOR_TEST_TIMEOUT, openAndEnterEditing, reloadAndEnterEditing, saveAndWait, sheetTab } from '../../support/sheet.ts'

// 打开编辑器的用例：整份 spec 放宽时限（support/sheet.ts 里有实测数字与理由）
test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

/** 样本：两张 120×80 的图片，第一张从 C3 起，第二张从 F3 起，各占五行；行高 20，列宽 80 */
const SIZE = { width: 120, height: 80 }

/** 图片现在在哪里、多大，起头锚着哪一格 */
async function placeOf(page: Page, id: 'first' | 'second') {
  const image = drawingsIn(await probeSnapshot(page))[id]
  if (image === undefined)
    throw new Error(`没有图片 ${id}`)
  const { left, top, width, height } = image.transform
  const { row, column } = image.sheetTransform.from
  return { left, top, width, height, row, column }
}

/** 图片的左上角正在这一格的左上角 */
async function besideCell(page: Page, a1: string, size: { readonly width: number, readonly height: number }) {
  const { startX, startY } = await cellRect(page, a1)
  const [, letters = '', digits = ''] = /^([A-Z])(\d+)$/.exec(a1) ?? []
  return { left: startX, top: startY, ...size, row: Number(digits) - 1, column: letters.charCodeAt(0) - 65 }
}

async function command(page: Page, id: string, params: object = {}): Promise<void> {
  expect(await page.evaluate(async ([name, given]) => {
    const workbook = window.__nerveEditorProbe?.univerAPI.getActiveWorkbook()
    return window.__nerveEditorProbe?.univerAPI.executeCommand(name, { unitId: workbook?.getId(), subUnitId: workbook?.getActiveSheet().getSheetId(), ...given })
  }, [id, params] as const)).toBe(true)
}

/** 拖这一列右边的边线 */
async function dragColumnEdge(page: Page, a1: string, by: number): Promise<void> {
  const { x, y } = await canvasOrigin(page)
  const edge = x + (await cellRect(page, a1)).endX
  await page.mouse.move(edge - 1, y + 10)
  await page.mouse.down()
  await page.mouse.move(edge + by / 2, y + 10, { steps: 5 })
  await page.mouse.move(edge + by, y + 10, { steps: 5 })
  await page.mouse.up()
}

/** 筛掉第 from～to 行（A 列里写上“乙”的） */
async function filterOut(page: Page, from: number, to: number): Promise<void> {
  for (let row = 1; row <= 9; row++)
    await setCellValue(page, `A${row}`, row === 1 ? '类别' : row >= from && row <= to ? '乙' : '甲')
  expect(await runFacade(page, ({ sheet }) => {
    const range = sheet.getRange('A1:A9') as unknown as { createFilter: () => { setColumnFilterCriteria: (column: number, criteria: object) => void } }
    range.createFilter().setColumnFilterCriteria(0, { colId: 0, filters: { filters: ['甲'] } })
  })).toEqual({})
  await expect.poll(async () => rowHeight(page, from), { message: `第 ${from} 行筛掉了` }).toBe(0)
}

/** 清掉筛选，等第 row 行显示出来 */
async function clearFilter(page: Page, row: number): Promise<void> {
  expect(await runFacade(page, ({ sheet }) => {
    (sheet as unknown as { getFilter: () => { removeFilterCriteria: () => void } }).getFilter().removeFilterCriteria()
  })).toEqual({})
  await expect.poll(async () => rowHeight(page, row), { message: '清掉了筛选' }).toBeGreaterThan(0)
}

async function rowHeight(page: Page, row: number): Promise<number> {
  const { startY, endY } = await cellRect(page, `A${row}`)
  return endY - startY
}

/** 改一张图片的数据：给出的几样并进现在的 */
async function editImage(page: Page, id: 'first' | 'second', edit: (image: ReturnType<typeof drawingsIn>[string]) => object): Promise<void> {
  const snapshot = await probeSnapshot(page)
  const { id: unitId } = JSON.parse(snapshot) as { id: string }
  await command(page, 'sheet.command.set-sheet-image', { unitId, drawings: [{ unitId, subUnitId: 'images', drawingId: id, ...edit(drawingsIn(snapshot)[id]!) }] })
}

const columns = (startColumn: number, endColumn: number) => ({ ranges: [{ startRow: 0, endRow: 0, startColumn, endColumn }] })

test.describe('US-M5-05 浮动图片跟着单元格', { tag: '@test-build' }, () => {
  test('US-M5-05 拖表头加宽图片横跨的一列：默认设置的大小不变，随单元格改大小的跟着变宽；撤销、重做各一步；保存重开一致', async ({ page }) => {
    const { documentId } = await prepareImageDocument(page, { secondAnchor: '1' })
    await openAndEnterEditing(page, documentId, 'steady')
    await dragColumnEdge(page, 'C1', 40)
    await expect.poll(async () => (await cellRect(page, 'C3')).endX, { message: '这一列真的变宽了' }).toBeGreaterThan(290)
    expect(await placeOf(page, 'first')).toEqual(await besideCell(page, 'C3', SIZE))
    expect(await placeOf(page, 'second')).toEqual(await besideCell(page, 'F3', SIZE))
    await dragColumnEdge(page, 'F1', 40)
    const wide = async () => (await cellRect(page, 'F3')).endX - (await cellRect(page, 'F3')).startX
    await expect.poll(wide, { message: '第二张起头的一列也变宽了' }).toBeGreaterThan(110)
    const second = await besideCell(page, 'F3', { ...SIZE, width: await wide() + 40 })
    expect(await placeOf(page, 'second')).toEqual(second)
    await command(page, 'univer.command.undo')
    expect(await placeOf(page, 'second')).toEqual(await besideCell(page, 'F3', SIZE))
    await command(page, 'univer.command.redo')
    expect(await placeOf(page, 'second')).toEqual(second)
    await saveAndWait(page)
    await reloadAndEnterEditing(page, 'steady')
    expect(await placeOf(page, 'first')).toEqual(await besideCell(page, 'C3', SIZE))
    expect(await placeOf(page, 'second')).toEqual(second)
    await expectImagePixels(page, 'C3')
    await expectImagePixels(page, 'F3')
  })

  test('US-M5-05 隐藏左边的列、图片横跨的列，再显示出来：两种设置的图片都回到原来的样子；撤销隐藏也一样；保存重开一致', async ({ page }) => {
    const { documentId } = await prepareImageDocument(page, { secondAnchor: '1' })
    await openAndEnterEditing(page, documentId, 'steady')
    const original = { first: await besideCell(page, 'C3', SIZE), second: await besideCell(page, 'F3', SIZE) }
    const both = async () => ({ first: await placeOf(page, 'first'), second: await placeOf(page, 'second') })
    expect(await both(), '前提').toEqual(original)
    for (const [name, params] of [['左边的两列', columns(0, 1)], ['横跨的几列', columns(2, 6)]] as const) {
      await test.step(name, async () => {
        await command(page, 'sheet.command.set-col-hidden', params)
        await command(page, 'sheet.command.set-col-visible-on-cols', params)
        expect(await both(), '再显示').toEqual(original)
        await command(page, 'univer.command.undo')
        await command(page, 'univer.command.undo')
        expect(await both(), '撤销隐藏').toEqual(original)
      })
    }
    // 撤销之后没有要保存的改动：留下一处再存
    await command(page, 'sheet.command.set-col-hidden', columns(0, 1))
    await command(page, 'sheet.command.set-col-visible-on-cols', columns(0, 1))
    await saveAndWait(page)
    await reloadAndEnterEditing(page, 'steady')
    expect(await both()).toEqual(original)
    await expectImagePixels(page, 'C3')
    await expectImagePixels(page, 'F3')
  })

  /** 筛选着的时候做了什么，之后图片起头的那一格 */
  const WHILE_FILTERED: readonly (readonly [string, (page: Page) => Promise<void>, string])[] = [
    ['拖宽 A 列', async page => dragColumnEdge(page, 'A1', 40), 'C3'],
    ['上面一行键入三行字', async (page) => {
      await nameBox(page).fill('B2')
      await nameBox(page).press('Enter')
      await page.keyboard.type('one')
      await page.keyboard.press('Alt+Enter')
      await page.keyboard.type('two')
      await page.keyboard.press('Alt+Enter')
      await page.keyboard.type('three')
      await page.keyboard.press('Enter')
      await expect.poll(async () => {
        const { startY, endY } = await cellRect(page, 'B2')
        return endY - startY
      }, { message: '这一行自动变高' }).toBeGreaterThan(30)
    }, 'C3'],
    ['在上面插入一行', async page => command(page, 'sheet.command.insert-row-by-range', { range: { startRow: 1, endRow: 1, startColumn: 0, endColumn: 14, rangeType: 1 }, direction: 0 }), 'C4'],
    ['切到别的工作表再切回来，拖宽 A 列', async (page) => {
      await sheetTab(page, '切表对照').click()
      await expect(sheetTab(page, '切表对照')).toHaveAttribute('aria-selected', 'true')
      await sheetTab(page, '图片复核').click()
      await expect(sheetTab(page, '图片复核')).toHaveAttribute('aria-selected', 'true')
      await dragColumnEdge(page, 'A1', 40)
    }, 'C3'],
    ['保存重开，拖宽 A 列', async (page) => {
      await saveAndWait(page)
      await reloadAndEnterEditing(page, 'steady')
      await dragColumnEdge(page, 'A1', 40)
    }, 'C3'],
  ]
  for (const [name, act, cell] of WHILE_FILTERED) {
    test(`US-M5-05 图片所在的行被筛掉，${name}；清掉筛选、保存重开：默认设置的图片还在自己那一行旁边，大小不变`, async ({ page }) => {
      const { documentId } = await prepareImageDocument(page)
      await openAndEnterEditing(page, documentId, 'steady')
      // 图片横跨第 3～7 行，正好是要筛掉的
      await filterOut(page, 3, 7)
      await act(page)
      await clearFilter(page, Number(cell.slice(1)))
      expect(await placeOf(page, 'first')).toMatchObject({ ...SIZE, row: (await besideCell(page, cell, SIZE)).row, column: 2 })
      await saveAndWait(page)
      await reloadAndEnterEditing(page, 'steady')
      expect(await placeOf(page, 'first')).toEqual(await besideCell(page, cell, SIZE))
      await expectImagePixels(page, cell)
    })
  }

  test('US-M5-05 随单元格改大小、裁剪过的图片，筛掉它横跨的几行、保存重开；清掉筛选，露出来的还是那一块（DEF-122）', async ({ page }) => {
    const { documentId } = await prepareImageDocument(page, { secondAnchor: '1' })
    await openAndEnterEditing(page, documentId, 'steady')
    await editImage(page, 'second', () => ({ srcRect: { left: 0, top: 20, right: 0, bottom: 8 } }))
    await filterOut(page, 4, 6)
    await saveAndWait(page)
    await reloadAndEnterEditing(page, 'steady')
    const crop = async () => {
      const { transform, srcRect } = drawingsIn(await probeSnapshot(page)).second as unknown as { transform: { height: number }, srcRect: { top: number, bottom: number } }
      return { height: transform.height, top: srcRect.top, bottom: srcRect.bottom }
    }
    expect(await crop(), '筛选着重开：只剩一行高，裁剪范围同样倍数').toEqual({ height: 20, top: 5, bottom: 2 })
    await clearFilter(page, 4)
    // 筛选变了 SDK 不重新摆图片，等上面的行来一次自动行高才照格子重新量
    await command(page, 'sheet.mutation.set-worksheet-row-auto-height', { rowsAutoHeightInfo: [{ row: 0, autoHeight: 20 }] })
    await expect.poll(crop).toEqual({ height: 80, top: 20, bottom: 8 })
  })

  test('US-M5-05 转过、左右翻转过的图片，删掉上面一行、左边一列：角度与翻转都留着；撤销、保存重开一致', async ({ page }) => {
    const { documentId } = await prepareImageDocument(page, { secondAnchor: '1' })
    await openAndEnterEditing(page, documentId, 'steady')
    const turn = { angle: 30, flipX: true }
    const turned = async () => Object.values(drawingsIn(await probeSnapshot(page))).map(({ transform, sheetTransform }) => ({ ...transform, row: sheetTransform.from.row, column: sheetTransform.from.column }))
    for (const id of ['first', 'second'] as const)
      await editImage(page, id, ({ transform, sheetTransform }) => ({ transform: { ...transform, ...turn }, sheetTransform: { ...sheetTransform, ...turn } }))
    const before = await turned()
    const after = [expect.objectContaining({ ...SIZE, ...turn, row: 1, column: 1 }), expect.objectContaining({ ...SIZE, ...turn, row: 1, column: 4 })]
    await command(page, 'sheet.command.remove-row-by-range', { range: { startRow: 0, endRow: 0, startColumn: 0, endColumn: 14, rangeType: 1 } })
    await command(page, 'sheet.command.remove-col-by-range', { range: { startRow: 0, endRow: 38, startColumn: 0, endColumn: 0, rangeType: 2 } })
    expect(await turned()).toEqual(after)
    await command(page, 'univer.command.undo')
    await command(page, 'univer.command.undo')
    expect(await turned(), '撤销两步').toEqual(before)
    await command(page, 'univer.command.redo')
    await command(page, 'univer.command.redo')
    await saveAndWait(page)
    await reloadAndEnterEditing(page, 'steady')
    expect(await turned(), '保存重开').toEqual(after)
  })
})
