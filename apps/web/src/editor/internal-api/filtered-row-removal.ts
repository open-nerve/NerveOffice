// 筛选着删除一段连着的行（M6-P6，UR-098）：SDK 1.0.1 只删看得见的几段，通知各个插件时给的却是整段。它们按整段都删了去算：留下来的行上的批注、
// 数据验证、条件格式、合并与图片没有了，下面各行的数据验证、图片挪错行。这里换成由下往上逐段删，每一段各问一遍各个插件，给的是真正删掉的那几行；
// 合成一步撤销。上游 1.7.0 也是逐段来的，升级之后这一处可以去掉。
// 公式与筛选两个插件例外：它们自己会避开筛掉的行，照旧整段问一次，最上面一段删完了再写。逐段问的话，每删一段都把下面的公式改写一遍、把整张表算一遍，全进
// 撤销历史：两千行、看得见的零散成四百段时，要卡几十秒，多占几百 MB
import type { IAccessor, ICommandInfo, IDisposable, IMutationInfo, IRange, Univer } from '@univerjs/core'
import type { IRemoveRowByRangeCommandParams } from '@univerjs/sheets'
import { ICommandService, IUndoRedoService, IUniverInstanceService, RANGE_TYPE, sequenceExecute, sliceMatrixArray } from '@univerjs/core'
import { getSheetCommandTarget, getVisibleRanges, InsertRowMutation, RemoveRowByRangeCommand, RemoveRowCommand, RemoveRowMutation, SetRangeValuesMutation, SheetInterceptorService } from '@univerjs/sheets'
import { RemoveSheetsFilterMutation, SetSheetsFilterCriteriaMutation, SetSheetsFilterRangeMutation } from '@univerjs/sheets-filter'
import { UpdateFormulaController } from '@univerjs/sheets-formula'
import { replaceCommand } from './commands.ts'
import { injectorOf } from './injector.ts'

interface Changes {
  readonly undos: IMutationInfo[]
  readonly redos: IMutationInfo[]
}

/** 公式插件算“引用要怎么改”的私有方法：每条命令执行时都经它 */
interface FormulaUpdates {
  _getUpdateFormula: (command: ICommandInfo) => Changes
}

const FILTER_MUTATIONS: ReadonlySet<string> = new Set([SetSheetsFilterRangeMutation.id, SetSheetsFilterCriteriaMutation.id, RemoveSheetsFilterMutation.id])

/** 装上：创建表格之后调用，编辑时才要；随编辑器一起撤掉。菜单、快捷键与接口的删除行最后都执行这一条 */
export function removeRowsAroundFiltered(univer: Univer): IDisposable {
  const injector = injectorOf(univer)
  const formulas = injector.get(UpdateFormulaController) as unknown as FormulaUpdates
  if (typeof formulas._getUpdateFormula !== 'function')
    throw new Error('SDK 的 UpdateFormulaController 没有 _getUpdateFormula，筛选着删行时不能整段改写公式')
  return replaceCommand(univer, {
    id: RemoveRowByRangeCommand.id,
    type: 'command',
    handler: given => injector.invoke((accessor) => {
      const params = given as IRemoveRowByRangeCommandParams | undefined
      if (params === undefined)
        return false
      const { range, unitId, subUnitId } = params
      const spans = getVisibleRanges([range], accessor, unitId, subUnitId)
      const [first] = spans
      if (first === undefined)
        return false
      // 里面没有筛掉的行：照旧执行 SDK 自己的
      if (first.startRow === range.startRow && first.endRow === range.endRow)
        return RemoveRowByRangeCommand.handler(accessor, params) === true
      return removeSpans(accessor, formulas, params, spans.reverse())
    }),
  })
}

/** 逐段删；spans 由下往上：删掉下面的，上面几段的行号不变 */
function removeSpans(accessor: IAccessor, formulas: FormulaUpdates, params: IRemoveRowByRangeCommandParams, spans: readonly IRange[]): boolean {
  const { range, unitId, subUnitId } = params
  const sheet = getSheetCommandTarget(accessor.get(IUniverInstanceService), { unitId, subUnitId })
  if (sheet === null || sheet === undefined)
    return false
  const { worksheet } = sheet
  const commands = accessor.get(ICommandService)
  const plugins = accessor.get(SheetInterceptorService)
  const removal = (removed: IRange): ICommandInfo => ({ id: RemoveRowCommand.id, params: { ...params, range: removed } })
  const formula = formulas._getUpdateFormula(removal(range))
  const undos: IMutationInfo[] = []
  const redos: IMutationInfo[] = []
  formulas._getUpdateFormula = () => ({ undos: [], redos: [] })
  try {
    const ofFilter = ({ id }: IMutationInfo): boolean => FILTER_MUTATIONS.has(id)
    const others = ({ id }: IMutationInfo): boolean => !FILTER_MUTATIONS.has(id)
    // 整段问只为筛选。冻结的插件一被问到就当场重画冻结线，它只认整行的范围，所以这里不当作整行；逐段问的才是要它答的
    const whole = plugins.onCommandExecute(removal({ ...range, rangeType: RANGE_TYPE.NORMAL }))
    // 筛选的排在公式后面：往筛选范围下面紧挨着的一行写字，SDK 会把范围往下延长
    const last = [...formula.redos, ...whole.redos.filter(ofFilter)]
    for (const [index, span] of spans.entries()) {
      const { startRow, endRow } = span
      const removed = removal({ ...range, startRow, endRow })
      const rowInfo = sliceMatrixArray(startRow, endRow, worksheet.getRowManager().getRowData())
      const cellValue = worksheet.getCellMatrix().getSlice(startRow, endRow, 0, worksheet.getColumnCount() - 1).getMatrix()
      const asked = plugins.onCommandExecute(removed)
      const removing = [
        ...asked.preRedos ?? [],
        { id: RemoveRowMutation.id, params: { unitId, subUnitId, range: span } },
        ...asked.redos.filter(others),
        // 赶在问“执行之后”之前写：连标题行一起删时筛选没有了，筛掉的行露出来，图片的位置要照那时的行高算
        ...(index === spans.length - 1 ? last : []),
      ]
      if (!sequenceExecute(removing, commands).result)
        return false
      const after = plugins.afterCommandExecute(removed)
      sequenceExecute(after.redos, commands)
      redos.push(...removing, ...after.redos)
      undos.unshift(
        ...asked.preUndos ?? [],
        { id: InsertRowMutation.id, params: { unitId, subUnitId, range: span, rowInfo } },
        { id: SetRangeValuesMutation.id, params: { unitId, subUnitId, cellValue } },
        ...asked.undos.filter(others),
        ...after.undos,
      )
    }
    // 撤销时放在最后：行都放回去了，才照原来的位置写
    undos.push(...formula.undos, ...whole.undos.filter(ofFilter))
  }
  finally {
    // 露出类上原来的方法
    Reflect.deleteProperty(formulas, '_getUpdateFormula')
  }
  accessor.get(IUndoRedoService).pushUndoRedo({ unitID: unitId, undoMutations: undos, redoMutations: redos })
  return true
}
