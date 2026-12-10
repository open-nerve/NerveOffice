// 撤销与重做取哪个单元的撤销栈（M6-P2 S11，需求方 2026-12-05 定的诊断）：托管 Mac #15 的 Chromium 上，条件格式“公式”一份在 A1 按撤销
// 没有生效，trace 里看不出当时 Univer 的焦点在哪个单元。SDK 的撤销服务（core 的 services/undoredo/undoredo.service.ts 的 _getFocusedUnitId）
// 按三个上下文键与聚焦的单元选撤销栈：表格聚焦时单元格编辑器开着取它的、编辑栏开着取编辑栏的，否则（以及表格不算聚焦时）取聚焦的单元。
// 这里照同样的判断读出来，连同给定单元的撤销栈与重做栈的条数。只读，不改变编辑器的状态；只给测试构建的探针用（失败时的诊断附件），
// 生产构建里没有引用它的代码。判断与 SDK 一致由单元测试核对（在读出的单元里放一条，SDK 的 pitchTopUndoElement 取到的就是它）
import type { Univer } from '@univerjs/core'
import { DOCS_FORMULA_BAR_EDITOR_UNIT_ID_KEY, DOCS_NORMAL_EDITOR_UNIT_ID_KEY, EDITOR_ACTIVATED, FOCUSING_FX_BAR_EDITOR, FOCUSING_SHEET, IContextService, IUndoRedoService, IUniverInstanceService } from '@univerjs/core'
import { injectorOf } from './injector.ts'

export interface UndoFocus {
  /** 聚焦的单元（IUniverInstanceService.getFocusedUnit）；没有时为 null */
  readonly focusedUnit: string | null
  /** 三个上下文键：表格聚焦、单元格（或编辑栏）的编辑器开着、编辑栏聚焦 */
  readonly focusingSheet: boolean
  readonly editorActivated: boolean
  readonly fxBarEditor: boolean
  /** 撤销与重做取这个单元的撤销栈（与 SDK 的判断相同）；空串是没有聚焦的单元 */
  readonly undoUnit: string
  /** 给定单元（unitId）的撤销栈与重做栈的条数 */
  readonly history: { readonly undos: number, readonly redos: number }
}

export function undoFocusOf(univer: Univer, unitId: string): UndoFocus {
  const injector = injectorOf(univer)
  const context = injector.get(IContextService)
  const focusedUnit = injector.get(IUniverInstanceService).getFocusedUnit()?.getUnitId() ?? null
  const focusingSheet = Boolean(context.getContextValue(FOCUSING_SHEET))
  const editorActivated = Boolean(context.getContextValue(EDITOR_ACTIVATED))
  const fxBarEditor = Boolean(context.getContextValue(FOCUSING_FX_BAR_EDITOR))
  const editorUnit = fxBarEditor ? DOCS_FORMULA_BAR_EDITOR_UNIT_ID_KEY : DOCS_NORMAL_EDITOR_UNIT_ID_KEY
  const undoUnit = focusingSheet && editorActivated ? editorUnit : (focusedUnit ?? '')
  const { undos, redos } = injector.get(IUndoRedoService).getUndoRedoStatus(unitId)
  return { focusedUnit, focusingSheet, editorActivated, fxBarEditor, undoUnit, history: { undos, redos } }
}
