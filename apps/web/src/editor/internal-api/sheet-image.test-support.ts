// 表格里一张浮动图片的单元测试共用的布置：真实的表格与图片插件、命令、撤销与行列变动，不要浏览器
import type { Univer, Workbook } from '@univerjs/core'
import type { ISheetImage, SheetDrawingAnchorType } from '@univerjs/sheets-drawing'
import { DrawingTypeEnum, ICommandService, ImageSourceType, IUniverInstanceService, LocaleType, RANGE_TYPE, Univer as UniverInstance, UniverInstanceType } from '@univerjs/core'
import { IDrawingManagerService, UniverDrawingPlugin } from '@univerjs/drawing'
import { UniverRenderEnginePlugin } from '@univerjs/engine-render'
import { INTERCEPTOR_POINT, SetSelectionsOperation, SheetInterceptorService, SheetSkeletonService, UniverSheetsPlugin } from '@univerjs/sheets'
import { drawingPositionToTransform, ISheetDrawingService, transformToAxisAlignPosition, UniverSheetsDrawingPlugin } from '@univerjs/sheets-drawing'
import { expect } from 'vitest'
import { editorIdentityOverride } from '../identity/editor-authz-io.service.ts'
import { SHEET_ZH_CN } from '../profile/locale.ts'
import { injectorOf } from './injector.ts'

export const BOOK = 'image-book'
export const SHEET = 'sheet'
export const TARGET = { unitId: BOOK, subUnitId: SHEET }
export const SEARCH = { ...TARGET, drawingId: 'image' }
/** 图片占着第 3～6 行、第 3～5 列，120×80 */
export const ANCHOR = { from: { row: 2, column: 2, rowOffset: 0, columnOffset: 0 }, to: { row: 6, column: 4, rowOffset: 0, columnOffset: 20 } }
/** 整张表：20 行（每行 20 像素）、10 列（每列 50 像素） */
export const ALL = { startRow: 0, endRow: 19, startColumn: 0, endColumn: 9 }

export interface SheetImageOptions {
  /** 随不随单元格改变大小 */
  readonly placement: SheetDrawingAnchorType
  readonly srcRect?: ISheetImage['srcRect']
  readonly anchor?: typeof ANCHOR
  readonly angle?: number
  /** 左右翻转 */
  readonly flipX?: boolean
  /** 有没有轴对齐的那一份格子：SDK 与平台插入的都有 */
  readonly axisAligned?: boolean
  /** 平台装在编辑器上的：建好表格与图片之后调用 */
  readonly install?: (univer: Univer) => { dispose: () => void }
}

export function openSheetImage({ placement, srcRect = null, anchor = ANCHOR, angle = 0, flipX, axisAligned = true, install }: SheetImageOptions) {
  const univer = new UniverInstance({ locale: LocaleType.ZH_CN, locales: { [LocaleType.ZH_CN]: SHEET_ZH_CN }, override: editorIdentityOverride('edit') })
  const opened: { dispose: () => void }[] = [univer]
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
  const turned = { angle, ...(flipX === undefined ? {} : { flipX }) }
  const transform = { ...drawingPositionToTransform(anchor, skeleton), ...turned }
  const { from, to } = transformToAxisAlignPosition(transform, skeleton.skeleton)
  const drawing: ISheetImage = {
    ...SEARCH,
    drawingType: DrawingTypeEnum.DRAWING_IMAGE,
    imageSourceType: ImageSourceType.URL,
    source: '/api/assets/11111111-1111-4111-8111-111111111111',
    anchorType: placement,
    srcRect,
    transform,
    sheetTransform: { ...structuredClone(anchor), ...turned },
    ...(axisAligned ? { axisAlignSheetTransform: { from, to } } : {}),
  } as ISheetImage
  const services = [injector.get(ISheetDrawingService), injector.get(IDrawingManagerService)]
  for (const service of services)
    service.setDrawingData(BOOK, SHEET, { image: structuredClone(drawing) })
  if (install !== undefined)
    opened.unshift(install(univer))
  const commands = injector.get(ICommandService)
  // 真实的表格里总有一格选中着：拖表头改行高列宽的命令没有选区时什么也不做
  const selectRange = (range: typeof ALL): void => {
    commands.syncExecuteCommand(SetSelectionsOperation.id, { ...TARGET, selections: [{ range: { rangeType: RANGE_TYPE.NORMAL, ...range }, primary: null, style: null }] })
  }
  selectRange({ startRow: 0, endRow: 0, startColumn: 9, endColumn: 9 })
  return {
    /** 执行一条命令；行列变动之后，SDK 在微任务里再按格子核对一遍 */
    run: async (id: string, params?: object): Promise<void> => {
      expect(await commands.executeCommand(id, params)).toBe(true)
      await new Promise(resolve => setTimeout(resolve, 0))
    },
    /** 选中命令要用的那几格：移动整行、插入与删除单元格都看当前的选区 */
    select: (params: object): void => {
      const range = 'fromRange' in params ? params.fromRange : 'range' in params ? params.range : undefined
      if (range !== undefined)
        selectRange(range as typeof ALL)
    },
    /** 图片现在的数据：两份服务里的应当一样 */
    image: (): ISheetImage => {
      const [first, second] = services.map(service => service.getDrawingByParam(SEARCH) as ISheetImage)
      if (first === undefined)
        throw new Error('图片不在了')
      expect(second).toMatchObject({ srcRect: first.srcRect, transform: first.transform, sheetTransform: first.sheetTransform })
      return first
    },
    /** 筛掉这几行：筛选插件就是这样告诉表格的，不经过命令 */
    filterOut: (rows: ReadonlySet<number>): void => {
      opened.unshift(injector.get(SheetInterceptorService).intercept(INTERCEPTOR_POINT.ROW_FILTERED, { handler: (filtered, { row }) => filtered === true || rows.has(row) }))
    },
    dispose: (): void => {
      for (const item of opened.splice(0))
        item.dispose()
    },
  }
}
