// 筛选着删除一段连着的行，当中有筛掉的（M6-P6，UR-098）：只删看得见的，留下来的行上什么也不少，下面各行的东西跟着自己那一行；撤销、重做各一步。
// 真实的筛选、公式、批注、数据验证与图片插件，经同一条命令。条件格式跟着行走的一段在 SDK 的界面插件里，这里没有它，见
// E2E tests/e2e/specs/editor/filter-remove-rows.spec.ts
import type { ICellData, IUndoRedoItem, Workbook } from '@univerjs/core'
import type { IRemoveRowByRangeCommandParams, ISetRangeValuesMutationParams } from '@univerjs/sheets'
import type { ISheetImage } from '@univerjs/sheets-drawing'
import { DrawingTypeEnum, ICommandService, ImageSourceType, IResourceLoaderService, IUndoRedoService, IUniverInstanceService, LocaleType, RANGE_TYPE, RedoCommand, UndoCommand, Univer, UniverInstanceType } from '@univerjs/core'
import { UniverDataValidationPlugin } from '@univerjs/data-validation'
import { IDrawingManagerService, UniverDrawingPlugin } from '@univerjs/drawing'
import { UniverFormulaEnginePlugin } from '@univerjs/engine-formula'
import { UniverRenderEnginePlugin } from '@univerjs/engine-render'
import { AddWorksheetMergeMutation, RemoveRowByRangeCommand, RemoveRowCommand, SetRangeValuesMutation, SetSelectionsOperation, SheetInterceptorService, UniverSheetsPlugin } from '@univerjs/sheets'
import { AddSheetDataValidationCommand, UniverSheetsDataValidationPlugin } from '@univerjs/sheets-data-validation'
import { ISheetDrawingService, SheetDrawingAnchorType, UniverSheetsDrawingPlugin } from '@univerjs/sheets-drawing'
import { SetSheetFilterRangeCommand, SetSheetsFilterCriteriaCommand, SheetsFilterService, UniverSheetsFilterPlugin } from '@univerjs/sheets-filter'
import { UniverSheetsFormulaPlugin, UpdateFormulaController } from '@univerjs/sheets-formula'
import { SheetUpdateNoteCommand, UniverSheetsNotePlugin } from '@univerjs/sheets-note'
import { afterEach, describe, expect, it } from 'vitest'
import { editorIdentityOverride } from '../identity/editor-authz-io.service.ts'
import { SHEET_ZH_CN } from '../profile/locale.ts'
import { removeRowsAroundFiltered } from './filtered-row-removal.ts'
import { injectorOf } from './injector.ts'
import { disposalSafeLocaleOverride } from './locale-service.ts'

const BOOK = 'book'
const SHEET = 'sheet'
const TARGET = { unitId: BOOK, subUnitId: SHEET }
/** 第 1 行是标题；第 5～7 行要筛掉。第 6 行（筛掉、留着的）与第 12 行（在删掉的几行下面）上各有一样东西；每一行都有一个公式，指着自己这一行 */
const ROWS = 14
const FILTERED: ReadonlySet<number> = new Set([4, 5, 6])
const MARKED = [5, 11] as const
const FORMULA_COLUMN = 7
const opened: Univer[] = []

afterEach(() => {
  for (const univer of opened.splice(0))
    univer.dispose()
})

const cellsAt = (row: number, startColumn: number, endColumn = startColumn) => ({ startRow: row, endRow: row, startColumn, endColumn })
const rowsBetween = (startRow: number, endRow: number) => ({ startRow, endRow, startColumn: 0, endColumn: 9, rangeType: RANGE_TYPE.ROW })

function picture(drawingId: string, row: number, column: number, anchorType: SheetDrawingAnchorType): ISheetImage {
  const place = { from: { row, column, rowOffset: 0, columnOffset: 0 }, to: { row, column, rowOffset: 16, columnOffset: 40 } }
  return {
    ...TARGET,
    drawingId,
    drawingType: DrawingTypeEnum.DRAWING_IMAGE,
    imageSourceType: ImageSourceType.URL,
    source: '/api/assets/11111111-1111-4111-8111-111111111111',
    anchorType,
    transform: { left: 46 + column * 50, top: 20 + row * 20, width: 40, height: 16, angle: 0 },
    sheetTransform: { ...place, angle: 0 },
    axisAlignSheetTransform: place,
  }
}

interface Opened {
  readonly rows?: number
  readonly filtered?: ReadonlySet<number>
  /** 筛选范围到哪一行为止；不写就到最后 */
  readonly filterEnd?: number
  /** 装不装平台的；不装就是 SDK 自己的命令，拿来对照 */
  readonly installed?: boolean
}

async function openFiltered({ rows = ROWS, filtered = FILTERED, filterEnd = rows - 1, installed = true }: Opened = {}) {
  // 语言服务同产品（UR-029）：关掉时还有一轮没算完的话，公式插件的进度计时器随后到点，SDK 自己的那个会抛出没人接住的异常
  const univer = new Univer({ locale: LocaleType.ZH_CN, locales: { [LocaleType.ZH_CN]: SHEET_ZH_CN }, override: [...editorIdentityOverride('edit'), ...disposalSafeLocaleOverride()] })
  opened.push(univer)
  for (const plugin of [UniverRenderEnginePlugin, UniverDrawingPlugin, UniverFormulaEnginePlugin, UniverSheetsPlugin, UniverSheetsFormulaPlugin, UniverSheetsFilterPlugin, UniverSheetsNotePlugin, UniverDataValidationPlugin, UniverSheetsDataValidationPlugin, UniverSheetsDrawingPlugin])
    univer.registerPlugin(plugin as typeof UniverSheetsPlugin)
  const workbook = univer.createUnit<unknown, Workbook>(UniverInstanceType.UNIVER_SHEET, {
    id: BOOK,
    sheetOrder: [SHEET],
    sheets: {
      [SHEET]: {
        id: SHEET,
        name: 'Sheet',
        rowCount: rows + 6,
        columnCount: 10,
        defaultRowHeight: 20,
        defaultColumnWidth: 50,
        cellData: Object.fromEntries(Array.from({ length: rows }, (_, row) => [row, { 0: { v: row === 0 ? '类别' : filtered.has(row) ? '乙' : '甲' }, 1: { v: `第${row + 1}行` }, [FORMULA_COLUMN]: { f: `=B${row + 1}` } }])),
      },
    },
  })
  const injector = injectorOf(univer)
  injector.get(IUniverInstanceService).focusUnit(BOOK)
  // 筛选、数据验证的控制器在下一个任务里就绪
  await new Promise(resolve => setTimeout(resolve, 20))
  if (installed)
    removeRowsAroundFiltered(univer)
  const commands = injector.get(ICommandService)
  const run = async (id: string, params?: object): Promise<void> => {
    expect(await commands.executeCommand(id, params), id).toBe(true)
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  const images = Object.fromEntries(MARKED.flatMap(row => [
    picture(`跟着第${row + 1}行的图片`, row, 4, SheetDrawingAnchorType.Position),
    picture(`随第${row + 1}行改大小的图片`, row, 6, SheetDrawingAnchorType.Both),
  ]).map(image => [image.drawingId, image]))
  for (const service of [injector.get(ISheetDrawingService), injector.get(IDrawingManagerService)]) {
    service.setDrawingData(BOOK, SHEET, structuredClone(images))
    service.setDrawingOrder(BOOK, SHEET, Object.keys(images))
  }
  for (const row of MARKED) {
    const name = `第${row + 1}行`
    await run(SheetUpdateNoteCommand.id, { ...TARGET, row, col: 2, note: { width: 100, height: 50, note: `${name}的批注`, id: `note-${row}` } })
    await run(AddSheetDataValidationCommand.id, { ...TARGET, rule: { uid: `${name}的数据验证`, type: 'whole', operator: 'between', formula1: '1', formula2: '9', ranges: [cellsAt(row, 3)] } })
    await run(AddWorksheetMergeMutation.id, { ...TARGET, ranges: [cellsAt(row, 8, 9)] })
  }
  await run(SetSelectionsOperation.id, { ...TARGET, selections: [{ range: cellsAt(0, 9), primary: null, style: null }] })
  const sheet = workbook.getActiveSheet()
  const label = (row: number): string => String(sheet.getCell(row, 1)?.v ?? '空行')
  const lastStep = (): IUndoRedoItem | undefined => (injector.get(IUndoRedoService) as unknown as { _undoStacks: Map<string, IUndoRedoItem[]> })._undoStacks.get(BOOK)?.at(-1)
  const filterRange = (): string => {
    const range = injector.get(SheetsFilterService).getFilterModel(BOOK, SHEET)?.getRange()
    return range === undefined ? '没有筛选' : `第${range.startRow + 1}～${range.endRow + 1}行`
  }
  const resource = (name: string): Record<string, unknown> => {
    const { resources } = injector.get(IResourceLoaderService).saveUnit(BOOK) as unknown as { resources: { name: string, data: string }[] }
    return JSON.parse(resources.find(item => item.name === name)?.data ?? '{}') as Record<string, unknown>
  }
  return {
    run,
    univer,
    filter: async (): Promise<void> => {
      await run(SetSheetFilterRangeCommand.id, { ...TARGET, range: { startRow: 0, endRow: filterEnd, startColumn: 0, endColumn: 0 } })
      await run(SetSheetsFilterCriteriaCommand.id, { ...TARGET, col: 0, criteria: { colId: 0, filters: { filters: ['甲'] } } })
      expect(Array.from({ length: rows }, (_, row) => row).filter(row => sheet.getRowFiltered(row))).toEqual([...filtered])
    },
    filterRange,
    /** 每张图片画在离表头多远的地方 */
    tops: (): Record<string, number | null | undefined> => Object.fromEntries(Object.values(injector.get(ISheetDrawingService).getDrawingData(BOOK, SHEET) as Record<string, ISheetImage>).map(({ drawingId, transform }) => [drawingId, transform?.top])),
    /** 之后删行时，各个插件被问到的是哪几行、是不是整行 */
    recordQuestions: (): string[] => {
      const asked: string[] = []
      injector.get(SheetInterceptorService).interceptCommand({
        getMutations: ({ id, params }) => {
          if (id === RemoveRowCommand.id) {
            const { startRow, endRow, rangeType } = (params as IRemoveRowByRangeCommandParams).range
            asked.push(`第${startRow + 1}～${endRow + 1}行${rangeType === RANGE_TYPE.ROW ? '，整行' : ''}`)
          }
          return { undos: [], redos: [] }
        },
      })
      return asked
    },
    /** 筛选的模型通知了几次：SDK 每通知一次，筛掉的行再变就多算一遍整张表 */
    countFilterNotices: (): (() => number) => {
      let notices = -1
      injector.get(SheetsFilterService).activeFilterModel$.subscribe(() => {
        notices += 1
      })
      return () => notices
    },
    /** 最近一步撤销历史里，写着公式的格子一共有几个 */
    formulasInHistory: (): number => {
      const { undoMutations = [], redoMutations = [] } = lastStep() ?? {}
      return [...undoMutations, ...redoMutations]
        .filter(({ id }) => id === SetRangeValuesMutation.id)
        .flatMap(({ params }) => Object.values(((params as ISetRangeValuesMutationParams).cellValue ?? {}) as Record<string, Record<string, ICellData | null>>))
        .flatMap(columns => Object.values(columns))
        .filter(cell => typeof cell?.f === 'string')
        .length
    },
    undoSteps: (): number => (injector.get(IUndoRedoService) as unknown as { _undoStacks: Map<string, unknown[]> })._undoStacks.get(BOOK)?.length ?? 0,
    /** 表里现在有哪几行 */
    rows: (): string[] => Array.from({ length: rows }, (_, row) => label(row)).filter(name => name !== '空行'),
    /** 每一行的公式指着哪一行 */
    formulas: (): string[] => Array.from({ length: rows }, (_, row) => sheet.getCellRaw(row, FORMULA_COLUMN)?.f).filter(formula => formula !== undefined && formula !== null).map(formula => label(Number(formula.slice(2)) - 1)),
    /** 各样东西现在在哪一行上：写着“谁的”，在“哪一行” */
    where: (): Record<string, string> => {
      const notes = Object.values((resource('SHEET_NOTE_PLUGIN')[SHEET] ?? {}) as Record<string, Record<string, { note: string, row: number }>>).flatMap(columns => Object.values(columns))
      const validations = (resource('SHEET_DATA_VALIDATION_PLUGIN')[SHEET] ?? []) as { uid: string, ranges: { startRow: number }[] }[]
      const drawings = injector.get(ISheetDrawingService).getDrawingData(BOOK, SHEET) as Record<string, ISheetImage>
      const found: [what: string, row: string][] = [
        ...notes.map(({ note, row }): [string, string] => [note, label(row)]),
        ...validations.map(({ uid, ranges }): [string, string] => [uid, ranges.map(({ startRow }) => label(startRow)).join()]),
        ...sheet.getMergeData().map(({ startRow }): [string, string] => [`${label(startRow)}的合并`, label(startRow)]),
        ...Object.values(drawings).map(({ drawingId, sheetTransform }): [string, string] => [drawingId, label(sheetTransform.from.row)]),
      ]
      return Object.fromEntries(found)
    },
  }
}

/** 每样东西都在自己那一行上 */
const HOME = Object.fromEntries(MARKED.flatMap((row) => {
  const name = `第${row + 1}行`
  return [`${name}的批注`, `${name}的数据验证`, `${name}的合并`, `跟着${name}的图片`, `随${name}改大小的图片`].map(what => [what, name])
}))
const without = (...gone: number[]): string[] => Array.from({ length: ROWS }, (_, row) => row + 1).filter(row => !gone.includes(row)).map(row => `第${row}行`)

describe('筛选着删除一段连着的行，当中有筛掉的', () => {
  it.each([
    ['按范围删', RemoveRowByRangeCommand.id],
    ['右键菜单的删除行', RemoveRowCommand.id],
  ])('%s：只删看得见的；留下来的行上什么也不少，下面的跟着自己那一行；撤销、重做各一步', async (_name, command) => {
    const f = await openFiltered()
    const settled = (rows: string[]): void => {
      expect(f.rows()).toEqual(rows)
      expect(f.where()).toEqual(HOME)
      expect(f.formulas(), '每一行的公式指着自己这一行').toEqual(rows)
    }
    settled(without())
    await f.filter()
    const steps = f.undoSteps()
    await f.run(command, { ...TARGET, range: rowsBetween(3, 7) })
    settled(without(4, 8))
    expect(f.undoSteps(), '合成一步').toBe(steps + 1)
    await f.run(UndoCommand.id)
    settled(without())
    await f.run(RedoCommand.id)
    settled(without(4, 8))
    // 之后照常删一行，公式照样跟着走
    await f.run(command, { ...TARGET, range: rowsBetween(1, 1) })
    settled(without(2, 4, 8))
  })

  it('几段都夹着筛掉的行、连同有东西的一行一起删：只有那一行的东西没有了，撤销都回来', async () => {
    const f = await openFiltered()
    await f.filter()
    await f.run(RemoveRowByRangeCommand.id, { ...TARGET, range: rowsBetween(2, 11) })
    expect(f.rows()).toEqual(without(3, 4, 8, 9, 10, 11, 12))
    expect(f.where()).toEqual(Object.fromEntries(Object.entries(HOME).filter(([what, row]) => row === '第6行' || what === '跟着第12行的图片').map(([what, row]) => [what, row === '第12行' ? '第13行' : row])))
    await f.run(UndoCommand.id)
    expect(f.rows()).toEqual(without())
    expect(f.where()).toEqual(HOME)
  })

  it('筛选范围下面紧挨着还有内容，跨过末尾一起删：撤销、重做之后筛选范围都不变长', async () => {
    const f = await openFiltered({ filtered: new Set([4, 5, 6, 9]), filterEnd: 9 })
    await f.filter()
    await f.run(RemoveRowByRangeCommand.id, { ...TARGET, range: rowsBetween(3, 11) })
    expect(f.rows()).toEqual(without(4, 8, 9, 11, 12))
    expect(f.filterRange()).toBe('第1～7行')
    await f.run(UndoCommand.id)
    expect(f.rows()).toEqual(without())
    expect(f.filterRange()).toBe('第1～10行')
    await f.run(RedoCommand.id)
    expect(f.filterRange()).toBe('第1～7行')
  })

  it('连筛选的标题行一起删：筛选去掉，筛掉的行露出来；图片画在自己那一行上，重做之后也是', async () => {
    const f = await openFiltered()
    await f.filter()
    const before = f.tops()
    await f.run(RemoveRowByRangeCommand.id, { ...TARGET, range: rowsBetween(0, 7) })
    const rows = without(1, 2, 3, 4, 8)
    const settled = (): void => {
      expect(f.filterRange()).toBe('没有筛选')
      expect(f.rows()).toEqual(rows)
      expect(f.where()).toEqual(HOME)
      // 表头高 20，每一行高 20
      expect(f.tops()).toEqual(Object.fromEntries(MARKED.flatMap((row) => {
        const name = `第${row + 1}行`
        const top = 20 + 20 * rows.indexOf(name)
        return [[`跟着${name}的图片`, top], [`随${name}改大小的图片`, top]]
      })))
    }
    settled()
    await f.run(UndoCommand.id)
    expect(f.filterRange()).toBe('第1～14行')
    expect(f.tops()).toEqual(before)
    await f.run(RedoCommand.id)
    settled()
  })

  it('逐段问各个插件时照原来的整行问（冻结只认整行）；为筛选整段问的那一次不算整行：冻结一被问到就当场重画', async () => {
    const f = await openFiltered()
    await f.filter()
    const asked = f.recordQuestions()
    await f.run(RemoveRowByRangeCommand.id, { ...TARGET, range: rowsBetween(3, 7) })
    expect(asked).toEqual(['第4～8行', '第8～8行，整行', '第4～4行，整行'])
  })

  it('看得见的行零散成很多段：公式与筛选仍旧整段算一次，撤销历史不膨胀，筛选的模型不多通知', async () => {
    const rows = 200
    const scattered = { rows, filtered: new Set(Array.from({ length: rows / 2 - 1 }, (_, index) => 2 * index + 2)) }
    const [sdk, ours] = await Promise.all([false, true].map(async (installed) => {
      const f = await openFiltered({ ...scattered, installed })
      await f.filter()
      const notices = f.countFilterNotices()
      await f.run(RemoveRowByRangeCommand.id, { ...TARGET, range: rowsBetween(1, rows - 1) })
      const removed = { rows: f.rows(), formulas: f.formulas(), filterRange: f.filterRange() }
      const formulasInHistory = f.formulasInHistory()
      await f.run(UndoCommand.id)
      expect(f.formulas()).toEqual(f.rows())
      expect(f.rows()).toHaveLength(rows)
      await f.run(RedoCommand.id)
      expect({ rows: f.rows(), formulas: f.formulas(), filterRange: f.filterRange() }).toEqual(removed)
      return { removed, formulasInHistory, notices: notices() }
    }))
    expect(ours?.removed.rows).toHaveLength(rows / 2)
    expect(ours, '与 SDK 自己的命令一样').toEqual(sdk)
  })

  it('整段都筛掉了：什么也不删', async () => {
    const f = await openFiltered()
    await f.filter()
    const steps = f.undoSteps()
    await expect(f.run(RemoveRowByRangeCommand.id, { ...TARGET, range: rowsBetween(4, 6) })).rejects.toThrow()
    expect(f.rows()).toEqual(without())
    expect(f.undoSteps()).toBe(steps)
  })

  it('没有筛选：照旧整段删', async () => {
    const f = await openFiltered()
    await f.run(RemoveRowByRangeCommand.id, { ...TARGET, range: rowsBetween(6, 7) })
    expect(f.rows()).toEqual(without(7, 8))
    expect(f.where()).toEqual(HOME)
    await f.run(UndoCommand.id)
    expect(f.where()).toEqual(HOME)
  })

  it('SDK 改写公式引用的那个方法不在了：装的时候就报错', async () => {
    const f = await openFiltered({ installed: false })
    Object.assign(injectorOf(f.univer).get(UpdateFormulaController), { _getUpdateFormula: undefined })
    expect(() => removeRowsAroundFiltered(f.univer)).toThrow('UpdateFormulaController')
  })
})
