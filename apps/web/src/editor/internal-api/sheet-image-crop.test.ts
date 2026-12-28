// 表格里裁剪过的图片，不拖把手而是别的办法改了大小（DEF-119）：真实的表格与图片插件、命令、撤销与行列变动
import type { Workbook } from '@univerjs/core'
import type { ISheetImage } from '@univerjs/sheets-drawing'
import { DrawingTypeEnum, ICommandService, ImageSourceType, IUniverInstanceService, LocaleType, RANGE_TYPE, RedoCommand, UndoCommand, Univer, UniverInstanceType } from '@univerjs/core'
import { IDrawingManagerService, UniverDrawingPlugin } from '@univerjs/drawing'
import { UniverRenderEnginePlugin } from '@univerjs/engine-render'
import { InsertColByRangeCommand, INTERCEPTOR_POINT, RemoveColByRangeCommand, SetColHiddenCommand, SetColWidthCommand, SetRowHeightCommand, SetRowHiddenCommand, SetSpecificColsVisibleCommand, SetSpecificRowsVisibleCommand, SetWorksheetRowAutoHeightMutation, SheetInterceptorService, SheetSkeletonService, UniverSheetsPlugin } from '@univerjs/sheets'
import { drawingPositionToTransform, ISheetDrawingService, SetSheetDrawingCommand, SheetDrawingAnchorType, UniverSheetsDrawingPlugin } from '@univerjs/sheets-drawing'
import { afterEach, describe, expect, it } from 'vitest'
import { editorIdentityOverride } from '../identity/editor-authz-io.service.ts'
import { SHEET_ZH_CN } from '../profile/locale.ts'
import { injectorOf } from './injector.ts'
import { scaleSheetImageCrops } from './sheet-image-crop.ts'

const BOOK = 'crop-book'
const SHEET = 'sheet'
const TARGET = { unitId: BOOK, subUnitId: SHEET }
const SEARCH = { ...TARGET, drawingId: 'image' }
/** 图片占着第 3～6 行、第 3～5 列，120×80；左边裁掉过 24，上边 8 */
const ANCHOR = { from: { row: 2, column: 2, rowOffset: 0, columnOffset: 0 }, to: { row: 6, column: 4, rowOffset: 0, columnOffset: 20 } }
const CROP = { left: 24, top: 8, right: 0, bottom: 0 }
const ALL = { startRow: 0, endRow: 19, startColumn: 0, endColumn: 9 }

const opened: { dispose: () => void }[] = []
afterEach(() => {
  for (const item of opened.splice(0))
    item.dispose()
})

/** 一张图片，placement 是它随不随单元格改变大小，srcRect 是裁剪范围 */
function setup(placement: SheetDrawingAnchorType, { srcRect = CROP, scaled = true }: { readonly srcRect?: typeof CROP | null, readonly scaled?: boolean } = {}) {
  const univer = new Univer({ locale: LocaleType.ZH_CN, locales: { [LocaleType.ZH_CN]: SHEET_ZH_CN }, override: editorIdentityOverride('edit') })
  opened.push(univer)
  univer.registerPlugin(UniverRenderEnginePlugin)
  univer.registerPlugin(UniverSheetsPlugin)
  univer.registerPlugin(UniverDrawingPlugin)
  univer.registerPlugin(UniverSheetsDrawingPlugin)
  const workbook = univer.createUnit<unknown, Workbook>(UniverInstanceType.UNIVER_SHEET, {
    id: BOOK,
    sheetOrder: [SHEET],
    sheets: { [SHEET]: { id: SHEET, name: 'Sheet', rowCount: 20, columnCount: 10, defaultRowHeight: 20, defaultColumnWidth: 50 } },
  })
  const injector = injectorOf(univer)
  injector.get(IUniverInstanceService).focusUnit(workbook.getUnitId())
  const skeleton = injector.get(SheetSkeletonService).getSkeletonParam(BOOK, SHEET)
  if (skeleton === undefined || skeleton === null)
    throw new Error('缺少真实工作表布局')
  skeleton.skeleton.calculate()
  const drawing: ISheetImage = {
    ...SEARCH,
    drawingType: DrawingTypeEnum.DRAWING_IMAGE,
    imageSourceType: ImageSourceType.URL,
    source: '/api/assets/11111111-1111-4111-8111-111111111111',
    anchorType: placement,
    srcRect,
    transform: drawingPositionToTransform(ANCHOR, skeleton),
    sheetTransform: structuredClone(ANCHOR),
    axisAlignSheetTransform: structuredClone(ANCHOR),
  }
  const services = [injector.get(ISheetDrawingService), injector.get(IDrawingManagerService)]
  for (const service of services)
    service.setDrawingData(BOOK, SHEET, { image: structuredClone(drawing) })
  if (scaled)
    opened.unshift(scaleSheetImageCrops(univer, BOOK))
  const commands = injector.get(ICommandService)
  const run = async (id: string, params?: object): Promise<void> => {
    expect(await commands.executeCommand(id, params)).toBe(true)
    // 行列变动之后，SDK 在微任务里再按格子核对一遍
    await new Promise(resolve => setTimeout(resolve, 0))
  }
  /** 两份图片数据里的尺寸与裁剪范围，应当一样 */
  const image = () => {
    const [first, second] = services.map(service => service.getDrawingByParam(SEARCH) as ISheetImage)
    const { srcRect: cut, transform } = first ?? {}
    expect(second).toMatchObject({ srcRect: cut, transform })
    return { width: transform?.width, height: transform?.height, crop: cut }
  }
  /** 筛掉这几行：筛选插件就是这样告诉表格的，不经过命令 */
  const filterOut = (rows: ReadonlySet<number>): void => {
    opened.unshift(injector.get(SheetInterceptorService).intercept(INTERCEPTOR_POINT.ROW_FILTERED, { handler: (filtered, { row }) => filtered === true || rows.has(row) }))
  }
  return { run, image, filterOut }
}

const kept = (width: number, height: number) => ({ width, height, crop: { left: expect.closeTo(24 * width / 120) as number, top: expect.closeTo(8 * height / 80) as number, right: 0, bottom: 0 } })
/** 右侧面板里填的：sheets-drawing-ui 1.0.1 收到之后，没有填的几样按数据里的补齐，再执行 SetSheetDrawingCommand */
const panel = (transform: object, more: object = {}) => ({ unitId: BOOK, drawings: [{ ...SEARCH, drawingType: DrawingTypeEnum.DRAWING_IMAGE, transform: { left: 100, top: 40, width: 120, height: 80, ...transform }, ...more }] })

describe('裁剪过的图片，不拖把手改了大小：裁剪范围按同样的倍数跟着变', () => {
  it.each([
    ['右侧面板里填宽度', SheetDrawingAnchorType.Position, SetSheetDrawingCommand.id, panel({ width: 180 }), [180, 80]],
    ['右侧面板里填高度', SheetDrawingAnchorType.Position, SetSheetDrawingCommand.id, panel({ height: 40 }), [120, 40]],
    ['随单元格：改列宽', SheetDrawingAnchorType.Both, SetColWidthCommand.id, { ...TARGET, ranges: [{ ...ALL, startColumn: 3, endColumn: 3 }], value: 110 }, [180, 80]],
    ['随单元格：改行高', SheetDrawingAnchorType.Both, SetRowHeightCommand.id, { ...TARGET, ranges: [{ ...ALL, startRow: 3, endRow: 3 }], value: 60 }, [120, 120]],
    ['随单元格：中间插入一列', SheetDrawingAnchorType.Both, InsertColByRangeCommand.id, { ...TARGET, range: { ...ALL, startColumn: 3, endColumn: 3, rangeType: RANGE_TYPE.COLUMN } }, [170, 80]],
    ['随单元格：删掉中间一列', SheetDrawingAnchorType.Both, RemoveColByRangeCommand.id, { ...TARGET, range: { ...ALL, startColumn: 3, endColumn: 3, rangeType: RANGE_TYPE.COLUMN } }, [70, 80]],
  ] as const)('%s；撤销、重做各一步', async (_name, placement, id, params, [width, height]) => {
    const { run, image } = setup(placement)
    await run(id, params)
    expect(image()).toEqual(kept(width, height))
    await run(UndoCommand.id)
    expect(image()).toEqual(kept(120, 80))
    await run(RedoCommand.id)
    expect(image()).toEqual(kept(width, height))
  })

  it('随单元格：自动行高（不进撤销）；行高变回来，裁剪范围也变回来', async () => {
    const { run, image } = setup(SheetDrawingAnchorType.Both)
    const autoHeight = (height: number) => ({ ...TARGET, rowsAutoHeightInfo: [{ row: 3, autoHeight: height }] })
    await run(SetWorksheetRowAutoHeightMutation.id, autoHeight(60))
    expect(image()).toEqual(kept(120, 120))
    await run(SetWorksheetRowAutoHeightMutation.id, autoHeight(20))
    expect(image()).toEqual(kept(120, 80))
  })

  /** 图片横跨的几列、几行 */
  const COLUMNS = { ...TARGET, ranges: [{ ...ALL, startColumn: 2, endColumn: 4 }] }
  const ROWS = { ...TARGET, ranges: [{ ...ALL, startRow: 2, endRow: 6 }] }
  const hidden = (size: { readonly width?: number, readonly height?: number }) => ({ ...kept(120, 80), ...size })

  it.each([
    ['几列', SetColHiddenCommand.id, SetSpecificColsVisibleCommand.id, COLUMNS, { width: 0 }],
    ['几行', SetRowHiddenCommand.id, SetSpecificRowsVisibleCommand.id, ROWS, { height: 0 }],
  ] as const)('随单元格：横跨的%s全隐藏了，尺寸算成 0，裁剪范围不动；再显示、撤销隐藏之后都是原来的', async (_name, hide, show, params, size) => {
    const { run, image } = setup(SheetDrawingAnchorType.Both)
    await run(hide, params)
    expect(image()).toEqual(hidden(size))
    await run(show, params)
    expect(image()).toEqual(kept(120, 80))
    await run(hide, params)
    await run(UndoCommand.id)
    expect(image()).toEqual(kept(120, 80))
  })

  const MIDDLE = { ...TARGET, range: { ...ALL, startColumn: 3, endColumn: 3, rangeType: RANGE_TYPE.COLUMN } }

  it('随单元格：隐藏着的时候删掉中间一列，再显示出来，裁剪范围照新的宽度', async () => {
    const { run, image } = setup(SheetDrawingAnchorType.Both)
    await run(SetColHiddenCommand.id, COLUMNS)
    await run(RemoveColByRangeCommand.id, MIDDLE)
    expect(image()).toEqual(hidden({ width: 0 }))
    await run(SetSpecificColsVisibleCommand.id, { ...TARGET, ranges: [{ ...ALL, startColumn: 2, endColumn: 3 }] })
    expect(image()).toEqual(kept(70, 80))
  })

  it('随单元格：行全隐藏着，删掉中间一列：左右照新的宽度，上下不动；行再显示出来，都对', async () => {
    const { run, image } = setup(SheetDrawingAnchorType.Both)
    await run(SetRowHiddenCommand.id, ROWS)
    await run(RemoveColByRangeCommand.id, MIDDLE)
    expect(image()).toEqual({ ...kept(70, 80), height: 0 })
    await run(SetSpecificRowsVisibleCommand.id, ROWS)
    expect(image()).toEqual(kept(70, 80))
  })

  it('随单元格：横跨的行全被筛掉，别处的自动行高才让 SDK 重算；不筛了，行高再变一次，裁剪范围还是原来的', async () => {
    const { run, image, filterOut } = setup(SheetDrawingAnchorType.Both)
    const rows = new Set([2, 3, 4, 5, 6])
    const autoHeight = (height: number) => ({ ...TARGET, rowsAutoHeightInfo: [{ row: 0, autoHeight: height }] })
    filterOut(rows)
    await run(SetWorksheetRowAutoHeightMutation.id, autoHeight(30))
    expect(image()).toEqual(hidden({ height: 0 }))
    rows.clear()
    await run(SetWorksheetRowAutoHeightMutation.id, autoHeight(20))
    expect(image()).toEqual(kept(120, 80))
  })

  it('前提（不装的时候）：SDK 只写尺寸', async () => {
    const { run, image } = setup(SheetDrawingAnchorType.Position, { scaled: false })
    await run(SetSheetDrawingCommand.id, panel({ width: 180 }))
    expect(image()).toEqual({ width: 180, height: 80, crop: CROP })
  })
})

describe('不该动的时候不动', () => {
  it('拖把手、确定裁剪：命令里带着裁剪范围，照写', async () => {
    const { run, image } = setup(SheetDrawingAnchorType.Position)
    const srcRect = { left: 48, top: 16, right: 4, bottom: 0 }
    await run(SetSheetDrawingCommand.id, panel({ width: 240, height: 160 }, { srcRect }))
    expect(image()).toEqual({ width: 240, height: 160, crop: srcRect })
  })

  it('只挪位置、只转角度：裁剪范围不变', async () => {
    const { run, image } = setup(SheetDrawingAnchorType.Position)
    await run(SetSheetDrawingCommand.id, panel({ left: 10, top: 10 }))
    await run(SetSheetDrawingCommand.id, panel({ angle: 30 }))
    expect(image()).toEqual(kept(120, 80))
  })

  it('没有裁剪过的图片：不添上裁剪范围', async () => {
    const { run, image } = setup(SheetDrawingAnchorType.Both, { srcRect: null })
    await run(SetSheetDrawingCommand.id, panel({ width: 180 }))
    await run(SetColWidthCommand.id, { ...TARGET, ranges: [{ ...ALL, startColumn: 3, endColumn: 3 }], value: 110 })
    expect(image()).toMatchObject({ crop: null })
  })
})
