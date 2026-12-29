// 表格里的浮动图片锚着哪几个格子、放在哪里、多大（UR-096，sheets-drawing 与 sheets-drawing-ui 的补丁）：隐藏、筛选、改行高列宽、插入删除之后。
// 真实的表格与图片插件、命令、撤销与行列变动；打开与切换工作表在浏览器里核对（editor/image-cells.spec.ts）
import type { ISheetImage } from '@univerjs/sheets-drawing'
import type { SheetImageOptions } from './sheet-image.test-support.ts'
import { RANGE_TYPE, RedoCommand, UndoCommand } from '@univerjs/core'
import { DeleteRangeMoveUpCommand, DeltaColumnWidthCommand, DeltaRowHeightCommand, InsertColByRangeCommand, InsertRangeMoveDownCommand, InsertRowByRangeCommand, MoveRangeCommand, MoveRowsCommand, RemoveColByRangeCommand, RemoveRowByRangeCommand, SetColHiddenCommand, SetColWidthCommand, SetRowHeightCommand, SetRowHiddenCommand, SetSpecificColsVisibleCommand, SetSpecificRowsVisibleCommand, SetWorksheetRowAutoHeightMutation } from '@univerjs/sheets'
import { SheetDrawingAnchorType } from '@univerjs/sheets-drawing'
import { afterEach, describe, expect, it } from 'vitest'
import { ALL, ANCHOR, openSheetImage, TARGET } from './sheet-image.test-support.ts'

const opened: { dispose: () => void }[] = []
afterEach(() => {
  for (const item of opened.splice(0))
    item.dispose()
})
function open(placement: SheetDrawingAnchorType, options: Omit<SheetImageOptions, 'placement'> = {}) {
  const sheet = openSheetImage({ placement, ...options })
  opened.push(sheet)
  return sheet
}

const cols = (startColumn: number, endColumn: number) => ({ ...TARGET, ranges: [{ ...ALL, startColumn, endColumn }] })
const rows = (startRow: number, endRow: number) => ({ ...TARGET, ranges: [{ ...ALL, startRow, endRow }] })
const wholeCols = (startColumn: number, endColumn: number) => ({ ...TARGET, range: { ...ALL, startColumn, endColumn, rangeType: RANGE_TYPE.COLUMN } })
const wholeRows = (startRow: number, endRow: number) => ({ ...TARGET, range: { ...ALL, startRow, endRow, rangeType: RANGE_TYPE.ROW } })
const autoHeight = (row: number, height: number) => ({ ...TARGET, rowsAutoHeightInfo: [{ row, autoHeight: height }] })
/** 随便哪里来一次自动行高，SDK 就把图片都照格子放一遍 */
const REFRESH = [SetWorksheetRowAutoHeightMutation.id, autoHeight(0, 20)] as const

const AT = { left: 146, top: 60, width: 120, height: 80 }
function place({ transform, sheetTransform }: ISheetImage) {
  return { left: transform?.left, top: transform?.top, width: transform?.width, height: transform?.height, from: sheetTransform.from }
}

describe('默认设置（随单元格移动、不改大小）的图片：只认起头的格子与自己的宽高', () => {
  /** 名称、命令、参数，图片这时在哪里、起头的格子是哪个 */
  const CHANGES = [
    ['拖宽左边的一列', DeltaColumnWidthCommand.id, { deltaX: 30, anchorCol: 1 }, { left: 176 }, {}],
    ['拖宽横跨的一列', DeltaColumnWidthCommand.id, { deltaX: 30, anchorCol: 3 }, {}, {}],
    ['拖高上面的一行', DeltaRowHeightCommand.id, { deltaY: 15, anchorRow: 1 }, { top: 75 }, {}],
    ['拖高横跨的一行', DeltaRowHeightCommand.id, { deltaY: 15, anchorRow: 3 }, {}, {}],
    ['一起改几列，图片从当中一列起', SetColWidthCommand.id, { ...cols(1, 3), value: 80 }, { left: 176 }, {}],
    ['一起改几行，图片从当中一行起', SetRowHeightCommand.id, { ...rows(1, 3), value: 35 }, { top: 75 }, {}],
    ['隐藏左边的两列', SetColHiddenCommand.id, cols(0, 1), { left: 46 }, {}],
    ['隐藏横跨的第一列', SetColHiddenCommand.id, cols(2, 2), {}, {}],
    ['隐藏横跨的全部列', SetColHiddenCommand.id, cols(2, 4), {}, {}],
    ['隐藏上面的两行', SetRowHiddenCommand.id, rows(0, 1), { top: 20 }, {}],
    ['隐藏横跨的全部行', SetRowHiddenCommand.id, rows(2, 6), {}, {}],
    ['在上面插入一行', InsertRowByRangeCommand.id, wholeRows(1, 1), { top: 80 }, { row: 3 }],
    ['在当中插入一行', InsertRowByRangeCommand.id, wholeRows(4, 4), {}, {}],
    ['在左边插入两列', InsertColByRangeCommand.id, wholeCols(1, 2), { left: 246 }, { column: 4 }],
    ['在当中插入一列', InsertColByRangeCommand.id, wholeCols(3, 3), {}, {}],
    ['删掉上面的一行', RemoveRowByRangeCommand.id, wholeRows(1, 1), { top: 40 }, { row: 1 }],
    ['删掉横跨的前两行', RemoveRowByRangeCommand.id, wholeRows(2, 3), {}, {}],
    ['删掉上面一行连同横跨的第一行', RemoveRowByRangeCommand.id, wholeRows(1, 2), { top: 40 }, { row: 1 }],
    ['删掉当中的一行', RemoveRowByRangeCommand.id, wholeRows(4, 4), {}, {}],
    ['删掉左边的一列', RemoveColByRangeCommand.id, wholeCols(0, 0), { left: 96 }, { column: 1 }],
    ['删掉左边一列连同横跨的第一列', RemoveColByRangeCommand.id, wholeCols(1, 2), { left: 96 }, { column: 1 }],
    ['删掉当中的一列', RemoveColByRangeCommand.id, wholeCols(3, 3), {}, {}],
  ] as const
  /** 横跨的行里筛掉哪几行 */
  const FILTERS = [
    ['没有筛选', []],
    ['横跨的行全被筛掉', [2, 3, 4, 5, 6]],
    ['横跨的前两行被筛掉', [2, 3]],
  ] as const

  describe.each(FILTERS)('%s', (_filter, hidden) => {
    it.each(CHANGES)('%s：大小不变，还在自己那一格；撤销、重做各一步；筛选清掉之后都对', async (_name, id, params, at, cell) => {
      const { run, image, filterOut } = open(SheetDrawingAnchorType.Position)
      const filtered = new Set<number>(hidden)
      filterOut(filtered)
      const moved = { ...AT, ...at, from: { ...ANCHOR.from, ...cell } }
      const size = { width: 120, height: 80 }
      await run(id, params)
      expect(place(image()), '改过之后').toMatchObject({ ...size, from: moved.from })
      await run(UndoCommand.id)
      expect(place(image()), '撤销之后').toMatchObject({ ...size, from: ANCHOR.from })
      await run(RedoCommand.id)
      expect(place(image()), '重做之后').toMatchObject({ ...size, from: moved.from })
      filtered.clear()
      await run(...REFRESH)
      expect(place(image()), '清掉筛选').toEqual(moved)
      const { sheetTransform, axisAlignSheetTransform } = image()
      expect(axisAlignSheetTransform).toMatchObject({ from: sheetTransform.from, to: sheetTransform.to })
      // 筛选着记下的那一步，撤销时放回的是筛选着的位置：SDK 筛选时不重新摆图片，到下一次刷新才跟上
      await run(UndoCommand.id)
      await run(...REFRESH)
      expect(place(image()), '再撤销').toEqual({ ...AT, from: ANCHOR.from })
      expect(image().sheetTransform.to, '末尾的格子').toEqual(ANCHOR.to)
    })

    it.each([
      ['上面的一行', 1, { top: 75 }],
      ['横跨的一行', 3, {}],
    ] as const)('自动行高（不进撤销）：%s变高，行高变回来，图片都在原来那一格', async (_name, row, at) => {
      const { run, image, filterOut } = open(SheetDrawingAnchorType.Position)
      const filtered = new Set<number>(hidden)
      filterOut(filtered)
      await run(SetWorksheetRowAutoHeightMutation.id, autoHeight(row, 35))
      expect(place(image())).toMatchObject({ width: 120, height: 80, from: ANCHOR.from })
      filtered.clear()
      await run(...REFRESH)
      expect(place(image())).toEqual({ ...AT, ...at, from: ANCHOR.from })
      await run(SetWorksheetRowAutoHeightMutation.id, autoHeight(row, 20))
      expect(place(image())).toEqual({ ...AT, from: ANCHOR.from })
      expect(image().sheetTransform.to).toEqual(ANCHOR.to)
    })
  })

  it.each([
    ['横跨的行连同上下各一行都删掉', RemoveRowByRangeCommand.id, wholeRows(1, 7), { top: 40 }, { row: 1 }],
    ['横跨的列连同左右各一列都删掉', RemoveColByRangeCommand.id, wholeCols(1, 5), { left: 96 }, { column: 1 }],
    ['在当中插入十行', InsertRowByRangeCommand.id, wholeRows(4, 13), {}, {}],
  ] as const)('%s：挪到删掉的地方，大小不变；撤销回来', async (_name, id, params, at, cell) => {
    const { run, image } = open(SheetDrawingAnchorType.Position)
    await run(id, params)
    expect(place(image())).toEqual({ ...AT, ...at, from: { ...ANCHOR.from, ...cell } })
    await run(UndoCommand.id)
    expect(place(image())).toEqual({ ...AT, from: ANCHOR.from })
  })

  it('从图片上面一行起，下面的行全部删掉：起头的格子不超出表格', async () => {
    const { run, image } = open(SheetDrawingAnchorType.Position)
    await run(RemoveRowByRangeCommand.id, wholeRows(1, 19))
    expect(image().sheetTransform.from.row).toBe(0)
    expect(place(image())).toMatchObject({ width: 120, height: 80 })
    await run(UndoCommand.id)
    expect(place(image())).toEqual({ ...AT, from: ANCHOR.from })
  })

  it.each([
    ['左边的两列', 'column', [[0, 1]]],
    ['横跨的第一列', 'column', [[2, 2]]],
    ['横跨的全部列', 'column', [[2, 4]]],
    ['一次两段', 'column', [[0, 0], [2, 3]]],
    ['上面一行连同横跨的第一行', 'row', [[1, 2]]],
    ['横跨的全部行', 'row', [[2, 6]]],
  ] as const)('隐藏%s（%s）再显示，回到原来的地方', async (_name, axis, spans) => {
    const { run, image } = open(SheetDrawingAnchorType.Position)
    const [hide, show] = axis === 'column' ? [SetColHiddenCommand.id, SetSpecificColsVisibleCommand.id] : [SetRowHiddenCommand.id, SetSpecificRowsVisibleCommand.id]
    const params = { ...TARGET, ranges: spans.flatMap(([from, to]) => (axis === 'column' ? cols(from, to) : rows(from, to)).ranges) }
    await run(hide, params)
    await run(show, params)
    expect(place(image())).toEqual({ ...AT, from: ANCHOR.from })
  })

  it('横着放（转了 90°）的图片：照没有转过的左上角锚着，轴对齐的格子另算', async () => {
    const { run, image } = open(SheetDrawingAnchorType.Position, { angle: 90 })
    const before = image()
    await run(DeltaColumnWidthCommand.id, { deltaX: 30, anchorCol: 1 })
    expect(place(image())).toEqual({ ...AT, left: 176, from: ANCHOR.from })
    expect(image().transform?.angle).toBe(90)
    await run(UndoCommand.id)
    expect(image()).toEqual(before)
  })
})

describe('随单元格改大小的图片：两头的格子都不变，大小与位置照格子算', () => {
  /** 隐藏的是哪几行、哪几列，图片这时在哪里、多大 */
  const HIDDEN = [
    ['左边的两列', 'column', [[0, 1]], { left: 46 }],
    ['左边的一列', 'column', [[1, 1]], { left: 96 }],
    ['上面的两行', 'row', [[0, 1]], { top: 20 }],
    ['左边一列连同横跨的第一列', 'column', [[1, 2]], { left: 96, width: 70 }],
    ['横跨的第一列', 'column', [[2, 2]], { width: 70 }],
    ['横跨的中间一列', 'column', [[3, 3]], { width: 70 }],
    // 右边锚在这一列的第 20 像素：SDK 照样加上这 20
    ['横跨的最后一列', 'column', [[4, 4]], {}],
    ['横跨的全部列', 'column', [[2, 4]], { width: 0 }],
    ['横跨的前两行', 'row', [[2, 3]], { height: 40 }],
    ['横跨的全部行', 'row', [[2, 5]], { height: 0 }],
    ['右边的列', 'column', [[6, 7]], {}],
    ['一次两段', 'column', [[0, 0], [3, 3]], { left: 96, width: 70 }],
  ] as const

  it.each(HIDDEN)('隐藏%s（%s）；再显示、撤销隐藏、撤销再重做，都回得来', async (_name, axis, spans, at) => {
    const { run, image } = open(SheetDrawingAnchorType.Both)
    const [hide, show] = axis === 'column' ? [SetColHiddenCommand.id, SetSpecificColsVisibleCommand.id] : [SetRowHiddenCommand.id, SetSpecificRowsVisibleCommand.id]
    const params = { ...TARGET, ranges: spans.flatMap(([from, to]) => (axis === 'column' ? cols(from, to) : rows(from, to)).ranges) }
    const before = image()
    const hidden = { ...AT, ...at, from: ANCHOR.from }
    expect(place(before), '前提').toEqual({ ...AT, from: ANCHOR.from })
    await run(hide, params)
    expect(place(image()), '隐藏').toEqual(hidden)
    await run(show, params)
    expect(image(), '再显示').toEqual(before)
    await run(UndoCommand.id)
    expect(place(image()), '撤销显示').toEqual(hidden)
    await run(UndoCommand.id)
    expect(image(), '撤销隐藏').toEqual(before)
    await run(RedoCommand.id)
    expect(place(image()), '重做隐藏').toEqual(hidden)
  })

  it('横跨的几列隐藏，先显示中间一列，再全部显示', async () => {
    const { run, image } = open(SheetDrawingAnchorType.Both)
    await run(SetColHiddenCommand.id, cols(2, 4))
    await run(SetSpecificColsVisibleCommand.id, cols(3, 3))
    expect(place(image())).toEqual({ ...AT, width: 70, from: ANCHOR.from })
    await run(SetSpecificColsVisibleCommand.id, cols(2, 4))
    expect(place(image())).toEqual({ ...AT, from: ANCHOR.from })
  })

  it('左上角落在格子当中的，隐藏它起头的那一列再显示', async () => {
    const { run, image } = open(SheetDrawingAnchorType.Both, { anchor: { from: { row: 2, column: 2, rowOffset: 8, columnOffset: 30 }, to: { row: 5, column: 4, rowOffset: 10, columnOffset: 20 } } })
    const before = image()
    await run(SetColHiddenCommand.id, cols(2, 2))
    await run(SetSpecificColsVisibleCommand.id, cols(2, 2))
    expect(image()).toEqual(before)
  })

  it.each([
    ['在上面插入一行', InsertRowByRangeCommand.id, wholeRows(1, 1), { from: 3, to: 7 }],
    ['在上面删掉一行', RemoveRowByRangeCommand.id, wholeRows(1, 1), { from: 1, to: 5 }],
  ] as const)('横跨的行全隐藏着，%s：两头的格子一起挪，再显示出来大小不变', async (_name, id, params, { from, to }) => {
    const { run, image } = open(SheetDrawingAnchorType.Both)
    await run(SetRowHiddenCommand.id, rows(2, 6))
    await run(id, params)
    expect(image().sheetTransform).toMatchObject({ from: { ...ANCHOR.from, row: from }, to: { ...ANCHOR.to, row: to } })
    await run(SetSpecificRowsVisibleCommand.id, rows(from, to))
    expect(place(image())).toMatchObject({ width: 120, height: 80 })
  })
})

describe('随单元格改大小的图片：在当中插入、删到末尾', () => {
  it.each([
    ['插入一行', 1, 100],
    ['插入三行（比图片剩下的多）', 3, 140],
    ['插入十行', 10, 280],
  ])('在当中%s：跟着变高；撤销回来', async (_name, count, height) => {
    const { run, image } = open(SheetDrawingAnchorType.Both)
    await run(InsertRowByRangeCommand.id, wholeRows(4, 3 + count))
    expect(place(image())).toEqual({ ...AT, height, from: ANCHOR.from })
    await run(UndoCommand.id)
    expect(place(image())).toEqual({ ...AT, from: ANCHOR.from })
  })

  it.each([
    ['列', SetColHiddenCommand.id, cols(3, 3), RemoveColByRangeCommand.id, wholeCols(4, 4), SetSpecificColsVisibleCommand.id, { width: 100 }],
    ['行', SetRowHiddenCommand.id, rows(4, 4), RemoveRowByRangeCommand.id, wholeRows(5, 8), SetSpecificRowsVisibleCommand.id, { height: 60 }],
  ] as const)('前一%s隐藏着，删掉图片的末尾，再显示出来：大小是剩下的几格', async (_name, hide, hidden, remove, removed, show, size) => {
    const { run, image } = open(SheetDrawingAnchorType.Both)
    await run(hide, hidden)
    await run(remove, removed)
    await run(show, hidden)
    expect(place(image())).toEqual({ ...AT, ...size, from: ANCHOR.from })
  })
})

describe('转过、翻转过的图片：行列怎么变，角度与翻转都留着', () => {
  const cells = (startRow: number, endRow: number) => ({ ...TARGET, range: { startRow, endRow, startColumn: 1, endColumn: 6, rangeType: RANGE_TYPE.NORMAL } })
  const CHANGES = [
    ['上面插入一行', InsertRowByRangeCommand.id, wholeRows(1, 1)],
    ['上面删掉一行', RemoveRowByRangeCommand.id, wholeRows(1, 1)],
    ['左边插入一列', InsertColByRangeCommand.id, wholeCols(1, 1)],
    ['左边删掉一列', RemoveColByRangeCommand.id, wholeCols(0, 0)],
    ['当中插入一行', InsertRowByRangeCommand.id, wholeRows(4, 4)],
    ['当中删掉一行', RemoveRowByRangeCommand.id, wholeRows(4, 4)],
    ['删掉起头一行', RemoveRowByRangeCommand.id, wholeRows(2, 2)],
    ['删掉末尾几行', RemoveRowByRangeCommand.id, wholeRows(5, 7)],
    ['删掉起头一列', RemoveColByRangeCommand.id, wholeCols(2, 2)],
    ['删掉末尾一列', RemoveColByRangeCommand.id, wholeCols(4, 4)],
    ['插入单元格并下移', InsertRangeMoveDownCommand.id, cells(0, 0)],
    ['删除单元格并上移', DeleteRangeMoveUpCommand.id, cells(0, 0)],
    ['整行换位置', MoveRowsCommand.id, { ...TARGET, fromRange: wholeRows(2, 6).range, toRange: wholeRows(12, 16).range }],
    ['拖宽左边的一列', DeltaColumnWidthCommand.id, { deltaX: 30, anchorCol: 1 }],
    ['隐藏上面一行', SetRowHiddenCommand.id, rows(1, 1)],
  ] as const
  describe.each([['默认设置', SheetDrawingAnchorType.Position], ['随单元格改大小', SheetDrawingAnchorType.Both]] as const)('%s', (_placement, placement) => {
    it.each(CHANGES)('%s', async (_name, id, params) => {
      const { run, image, select } = open(placement, { angle: 30, flipX: true })
      const before = image()
      select(params)
      await run(id, params)
      const { transform, sheetTransform } = image()
      expect([transform?.angle, transform?.flipX, sheetTransform.angle, sheetTransform.flipX]).toEqual([30, true, 30, true])
      await run(UndoCommand.id)
      expect(image().transform).toEqual(before.transform)
      expect(image().sheetTransform).toEqual(before.sheetTransform)
    })
  })
})

describe('没有轴对齐那一份格子的图片', () => {
  it.each([
    ['默认设置', SheetDrawingAnchorType.Position, InsertRowByRangeCommand.id],
    ['默认设置', SheetDrawingAnchorType.Position, RemoveRowByRangeCommand.id],
    ['随单元格改大小', SheetDrawingAnchorType.Both, InsertRowByRangeCommand.id],
    ['随单元格改大小', SheetDrawingAnchorType.Both, RemoveRowByRangeCommand.id],
  ] as const)('%s（%s）：%s 之后撤销，别处来一次自动行高，再重做、撤销都做得成；不给它补上那一份', async (_name, placement, id) => {
    const { run, image } = open(placement, { axisAligned: false })
    await run(id, wholeRows(1, 1))
    const moved = place(image())
    await run(UndoCommand.id)
    await run(...REFRESH)
    await run(RedoCommand.id)
    expect(place(image())).toEqual(moved)
    await run(...REFRESH)
    await run(UndoCommand.id)
    expect(place(image())).toEqual({ ...AT, from: ANCHOR.from })
    expect(image()).not.toHaveProperty('axisAlignSheetTransform')
  })
})

describe('轴对齐的那一份格子（1.0.1 不看它，上游 1.7.0 起先认它）', () => {
  const MOVE = { fromUnitId: TARGET.unitId, fromSubUnitId: TARGET.subUnitId, toUnitId: TARGET.unitId, toSubUnitId: TARGET.subUnitId, fromRange: { startRow: 1, endRow: 7, startColumn: 1, endColumn: 6 }, toRange: { startRow: 4, endRow: 10, startColumn: 1, endColumn: 6 } }

  it.each([
    ['在上面插入一行', InsertRowByRangeCommand.id, wholeRows(1, 1), 3],
    ['删掉上面一行', RemoveRowByRangeCommand.id, wholeRows(0, 0), 1],
    ['删掉横跨的第一行', RemoveRowByRangeCommand.id, wholeRows(2, 2), 2],
    ['连同下面的格子一起移动', MoveRangeCommand.id, MOVE, 5],
  ] as const)('随单元格改大小的图片，%s：两份格子一起变，撤销也一起回来', async (_name, id, params, row) => {
    const { run, image } = open(SheetDrawingAnchorType.Both)
    const same = () => {
      const { sheetTransform, axisAlignSheetTransform } = image()
      expect({ from: axisAlignSheetTransform.from, to: axisAlignSheetTransform.to }).toEqual({ from: sheetTransform.from, to: sheetTransform.to })
      return sheetTransform.from.row
    }
    await run(id, params)
    expect(same()).toBe(row)
    await run(UndoCommand.id)
    expect(same()).toBe(ANCHOR.from.row)
  })
})

describe('不随单元格移动的图片', () => {
  it('隐藏左边两列、拖宽左边一列：位置与大小不变，锚着的格子照画面换一个；撤销回到原来的格子', async () => {
    const { run, image } = open(SheetDrawingAnchorType.None)
    await run(SetColHiddenCommand.id, cols(0, 1))
    expect(place(image())).toEqual({ ...AT, from: { ...ANCHOR.from, column: 4 } })
    await run(UndoCommand.id)
    expect(place(image())).toEqual({ ...AT, from: ANCHOR.from })
    await run(DeltaColumnWidthCommand.id, { deltaX: 30, anchorCol: 1 })
    expect(place(image())).toEqual({ ...AT, from: { ...ANCHOR.from, column: 1, columnOffset: 50 } })
    await run(UndoCommand.id)
    expect(place(image())).toEqual({ ...AT, from: ANCHOR.from })
  })
})
