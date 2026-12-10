// 撤销取哪个单元的撤销栈（undo-focus.ts，M6-P2 S11 的诊断）：核对读出的单元与 SDK 自己选的一致（升级时先跑）——在读出的那个单元里放一条，
// SDK 的 pitchTopUndoElement（与撤销、重做同一个选法）取到的就是它；以及三个上下文键、聚焦的单元与撤销栈的条数照实读出
import type { IUndoRedoItem } from '@univerjs/core'
import { DOCS_FORMULA_BAR_EDITOR_UNIT_ID_KEY, DOCS_NORMAL_EDITOR_UNIT_ID_KEY, EDITOR_ACTIVATED, FOCUSING_FX_BAR_EDITOR, FOCUSING_SHEET, IContextService, IUndoRedoService, IUniverInstanceService, Univer, UniverInstanceType } from '@univerjs/core'
import { afterEach, describe, expect, it } from 'vitest'
import { injectorOf } from './injector.ts'
import { undoFocusOf } from './undo-focus.ts'

const WORKBOOK = 'workbook-1'
/** 侧栏里的公式输入框那样的另一个文档单元 */
const PANEL_DOC = 'panel-formula-editor'

const univers: Univer[] = []

afterEach(() => {
  for (const univer of univers.splice(0))
    univer.dispose()
})

function setup() {
  const univer = new Univer()
  univers.push(univer)
  univer.createUnit(UniverInstanceType.UNIVER_SHEET, { id: WORKBOOK, sheetOrder: [], sheets: {} })
  univer.createUnit(UniverInstanceType.UNIVER_DOC, { id: PANEL_DOC, body: { dataStream: '\r\n', paragraphs: [{ startIndex: 0 }] } })
  const injector = injectorOf(univer)
  const instances = injector.get(IUniverInstanceService)
  const context = injector.get(IContextService)
  const history = injector.get(IUndoRedoService)
  const push = (unitID: string): IUndoRedoItem => {
    const item: IUndoRedoItem = { unitID, undoMutations: [], redoMutations: [] }
    history.pushUndoRedo(item)
    return item
  }
  return { univer, instances, context, history, push }
}

describe('undoFocusOf：撤销取哪个单元的撤销栈', () => {
  it.each([
    ['表格聚焦、没有在编辑单元格', { sheet: true, editor: false, fx: false }, WORKBOOK],
    ['表格聚焦、单元格编辑器开着', { sheet: true, editor: true, fx: false }, DOCS_NORMAL_EDITOR_UNIT_ID_KEY],
    ['表格聚焦、编辑栏开着', { sheet: true, editor: true, fx: true }, DOCS_FORMULA_BAR_EDITOR_UNIT_ID_KEY],
    ['表格聚焦、编辑栏聚焦但编辑器没开着：按聚焦的单元', { sheet: true, editor: false, fx: true }, WORKBOOK],
    ['表格不算聚焦（例如侧栏的输入框刚拿过焦点）：按聚焦的单元', { sheet: false, editor: true, fx: true }, WORKBOOK],
  ])('%s：读出的单元与 SDK 的撤销选的一致', (_case, keys, expected) => {
    const h = setup()
    h.instances.focusUnit(WORKBOOK)
    h.context.setContextValue(FOCUSING_SHEET, keys.sheet)
    h.context.setContextValue(EDITOR_ACTIVATED, keys.editor)
    h.context.setContextValue(FOCUSING_FX_BAR_EDITOR, keys.fx)
    const focus = undoFocusOf(h.univer, WORKBOOK)
    expect(focus).toMatchObject({ focusedUnit: WORKBOOK, focusingSheet: keys.sheet, editorActivated: keys.editor, fxBarEditor: keys.fx, undoUnit: expected })
    const item = h.push(focus.undoUnit)
    expect(h.history.pitchTopUndoElement()).toBe(item)
  })

  it('聚焦的是另一个文档单元：撤销取它的撤销栈，表格的条数照实读出（不因读取而改变）', () => {
    const h = setup()
    h.push(WORKBOOK)
    h.push(WORKBOOK)
    h.instances.focusUnit(PANEL_DOC)
    const focus = undoFocusOf(h.univer, WORKBOOK)
    expect(focus).toEqual({ focusedUnit: PANEL_DOC, focusingSheet: false, editorActivated: false, fxBarEditor: false, undoUnit: PANEL_DOC, history: { undos: 2, redos: 0 } })
    expect(h.history.pitchTopUndoElement()).toBeNull()
    expect(undoFocusOf(h.univer, WORKBOOK).history).toEqual({ undos: 2, redos: 0 })
  })

  it('没有聚焦的单元：撤销取不到撤销栈（空串），聚焦的单元为 null', () => {
    const h = setup()
    h.push(WORKBOOK)
    h.instances.focusUnit(null)
    const focus = undoFocusOf(h.univer, WORKBOOK)
    expect(focus).toMatchObject({ focusedUnit: null, undoUnit: '', history: { undos: 1, redos: 0 } })
    expect(h.history.pitchTopUndoElement()).toBeNull()
  })
})
