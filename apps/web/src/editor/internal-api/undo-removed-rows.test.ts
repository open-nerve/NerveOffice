// 删掉几行、几列再撤销（M6-P6，UR-099，core 的补丁）：改过的行高、列宽与隐藏回到原来的行、列上。SDK 1.0.1 记下它们时把没有改过的跳过、往前挤，
// 撤销时按次序放回去，就落到了别的行、列上。真实的表格插件、命令与撤销
import type { Workbook } from '@univerjs/core'
import { ICommandService, IUniverInstanceService, LocaleType, RANGE_TYPE, RedoCommand, UndoCommand, Univer, UniverInstanceType } from '@univerjs/core'
import { UniverRenderEnginePlugin } from '@univerjs/engine-render'
import { RemoveColByRangeCommand, RemoveRowByRangeCommand, SetSelectionsOperation, UniverSheetsPlugin } from '@univerjs/sheets'
import { afterEach, describe, expect, it } from 'vitest'
import { editorIdentityOverride } from '../identity/editor-authz-io.service.ts'
import { SHEET_ZH_CN } from '../profile/locale.ts'
import { injectorOf } from './injector.ts'

const BOOK = 'book'
const SHEET = 'sheet'
const TARGET = { unitId: BOOK, subUnitId: SHEET }
const opened: Univer[] = []

afterEach(() => {
  for (const univer of opened.splice(0))
    univer.dispose()
})

function open(layout: { readonly rowData?: Record<number, object>, readonly columnData?: Record<number, object> }) {
  const univer = new Univer({ locale: LocaleType.ZH_CN, locales: { [LocaleType.ZH_CN]: SHEET_ZH_CN }, override: editorIdentityOverride('edit') })
  opened.push(univer)
  univer.registerPlugin(UniverRenderEnginePlugin)
  univer.registerPlugin(UniverSheetsPlugin)
  const workbook = univer.createUnit<unknown, Workbook>(UniverInstanceType.UNIVER_SHEET, {
    id: BOOK,
    sheetOrder: [SHEET],
    sheets: { [SHEET]: { id: SHEET, name: 'Sheet', rowCount: 20, columnCount: 10, ...structuredClone(layout) } },
  })
  const injector = injectorOf(univer)
  injector.get(IUniverInstanceService).focusUnit(BOOK)
  const commands = injector.get(ICommandService)
  commands.syncExecuteCommand(SetSelectionsOperation.id, { ...TARGET, selections: [{ range: { startRow: 0, endRow: 0, startColumn: 0, endColumn: 0, rangeType: RANGE_TYPE.NORMAL }, primary: null, style: null }] })
  return {
    run: async (id: string, params?: object): Promise<void> => {
      expect(await commands.executeCommand(id, params)).toBe(true)
    },
    layout: () => {
      const { rowData, columnData } = structuredClone(workbook.getActiveSheet().getConfig())
      return { rowData, columnData }
    },
  }
}

const rows = (startRow: number, endRow: number) => ({ ...TARGET, range: { startRow, endRow, startColumn: 0, endColumn: 9, rangeType: RANGE_TYPE.ROW } })
const columns = (startColumn: number, endColumn: number) => ({ ...TARGET, range: { startRow: 0, endRow: 19, startColumn, endColumn, rangeType: RANGE_TYPE.COLUMN } })

describe('删掉几行、几列再撤销：行高、列宽与隐藏回到原来的地方', () => {
  it.each([
    ['只有最后一行改过高度', { rowData: { 6: { h: 50 } } }],
    ['当中一行改过高度', { rowData: { 5: { h: 50 } } }],
    ['头一行改过高度', { rowData: { 4: { h: 50 } } }],
    ['隔着改过两行，下面也有', { rowData: { 2: { h: 31 }, 4: { h: 40 }, 6: { h: 50 }, 9: { h: 60 } } }],
    ['最后一行隐藏着', { rowData: { 6: { hd: 1 } } }],
  ])('删掉第 5～7 行，%s', async (_name, layout) => {
    const f = open(layout)
    const before = f.layout()
    await f.run(RemoveRowByRangeCommand.id, rows(4, 6))
    const removed = f.layout()
    await f.run(UndoCommand.id)
    expect(f.layout()).toEqual(before)
    await f.run(RedoCommand.id)
    expect(f.layout()).toEqual(removed)
    await f.run(UndoCommand.id)
    expect(f.layout()).toEqual(before)
  })

  it.each([
    ['只有最后一列改过宽度', { columnData: { 6: { w: 41 } } }],
    ['隔着改过两列，右边也有', { columnData: { 1: { w: 31 }, 4: { w: 60 }, 6: { w: 41 }, 8: { w: 70 } } }],
    ['最后一列隐藏着', { columnData: { 6: { hd: 1 } } }],
  ])('删掉第 5～7 列，%s', async (_name, layout) => {
    const f = open(layout)
    const before = f.layout()
    await f.run(RemoveColByRangeCommand.id, columns(4, 6))
    const removed = f.layout()
    await f.run(UndoCommand.id)
    expect(f.layout()).toEqual(before)
    await f.run(RedoCommand.id)
    expect(f.layout()).toEqual(removed)
  })

  it('什么也没有改过：删掉再撤销，不添上东西', async () => {
    const f = open({})
    const before = f.layout()
    await f.run(RemoveRowByRangeCommand.id, rows(4, 6))
    await f.run(UndoCommand.id)
    expect(f.layout()).toEqual(before)
  })
})
