import type { IDataValidationRule, IDisposable, IWorkbookData, Workbook } from '@univerjs/core'
import type * as FormulaUI from '@univerjs/sheets-formula-ui'
import type { ComponentType, Ref } from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { CommandType, DataValidationOperator, DataValidationType, DOCS_FORMULA_BAR_EDITOR_UNIT_ID_KEY, DOCS_NORMAL_EDITOR_UNIT_ID_KEY, EDITOR_ACTIVATED, FOCUSING_FX_BAR_EDITOR, FOCUSING_SHEET, ICommandService, IContextService, ILogService, IUndoRedoService, IUniverInstanceService, LocaleService, RedoCommand, UndoCommand, Univer, UniverInstanceType } from '@univerjs/core'
import { AddDataValidationMutation, DataValidationModel, DataValidatorRegistryService, RemoveDataValidationMutation, UpdateDataValidationMutation } from '@univerjs/data-validation'
import { LexerTreeBuilder } from '@univerjs/engine-formula'
import { SheetsSelectionsService } from '@univerjs/sheets'
import { BASE_FORMULA_INPUT_NAME, DataValidationCacheService, RemoveSheetDataValidationCommand, SheetDataValidationModel, UpdateSheetDataValidationOptionsCommand, UpdateSheetDataValidationRangeCommand, UpdateSheetDataValidationSettingCommand } from '@univerjs/sheets-data-validation'
import { UniverSheetsDataValidationUIPlugin } from '@univerjs/sheets-data-validation-ui'
import { ComponentManager, RediContext } from '@univerjs/ui'
import { useImperativeHandle, useRef } from 'react'
import { BehaviorSubject } from 'rxjs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { injectorOf } from './injector.ts'
import { PANEL_UNCOMMITTED_ATTRIBUTE, PANEL_UNCOMMITTED_EVENT } from './panel-debounces.ts'

// SDK 导入时创建下拉箭头的 Path2D；本组不绘制箭头，实际渲染由 E2E 覆盖。
vi.hoisted(() => vi.stubGlobal('Path2D', class {}))

// jsdom 无法画 RangeSelector 的画布。仅替换输入端口，详情组件、状态、队列、规则与命令仍取实际发布包。
vi.mock('@univerjs/sheets-formula-ui', async (importOriginal) => {
  const actual = await importOriginal<typeof FormulaUI>()
  return {
    ...actual,
    RangeSelector: ({ selectorRef, initialValue, onChange }: {
      selectorRef: Ref<unknown>
      initialValue: string
      onChange: (doc: unknown, value: string) => void
    }) => {
      const valueRef = useRef(initialValue)
      useImperativeHandle(selectorRef, () => ({ verify: () => true, getValue: () => valueRef.current, editor: { isFocus: () => false } }))
      return (
        <textarea
          aria-label="范围"
          defaultValue={initialValue}
          onChange={(event) => {
            valueRef.current = event.target.value
            onChange(null, event.target.value)
          }}
        />
      )
    },
  }
})

const cleanups: (() => void)[] = []
afterEach(() => {
  cleanups.splice(0).reverse().forEach(dispose => dispose())
  vi.restoreAllMocks()
  vi.useRealTimers()
})

/** requireFormula：条件值不能为空；为 'pair' 时另要求条件值 pair 必须与“忽略空值”关闭同时出现（只有合并后才成立的设置，S14 复验） */
function setup(kind: 'number' | 'custom' | 'bound' = 'number', requireFormula: boolean | 'pair' = false) {
  vi.useFakeTimers()
  const univer = new Univer()
  const injector = injectorOf(univer)
  const commands = injector.get(ICommandService)
  const instances = injector.get(IUniverInstanceService)
  const createWorkbook = (id = 'wb') => univer.createUnit<IWorkbookData, Workbook>(UniverInstanceType.UNIVER_SHEET, {
    id,
    sheetOrder: ['s1'],
    sheets: { s1: { id: 's1', name: 'Sheet1', rowCount: 10, columnCount: 10, cellData: {} } },
  })
  const workbook = createWorkbook()
  instances.focusUnit('wb')
  injector.get(IContextService).setContextValue(FOCUSING_SHEET, true)
  const data = new DataValidationModel(injector.get(ILogService))
  const validator = {
    id: 'decimal',
    type: 'decimal',
    operators: [DataValidationOperator.EQUAL, DataValidationOperator.GREATER_THAN],
    operatorNames: ['等于', '大于'],
    title: '数字',
    // 公式输入端口采用 SDK 的 BaseFormulaInput；custom 的实际画布另由公开 E2E 覆盖。
    formulaInput: BASE_FORMULA_INPUT_NAME,
    // 不合法时带上字段错误：详情面板在 showError 时把它显示在公式输入下方（M5R-I-05 的字段错误回归）
    validatorFormula: (rule: IDataValidationRule) => {
      if (requireFormula !== false && (rule.formula1 === undefined || rule.formula1 === ''))
        return { success: false, formula1: '请填写条件值' }
      if (requireFormula === 'pair' && rule.formula1 === 'pair' && rule.allowBlank !== false)
        return { success: false, formula1: 'pair 要求不忽略空值' }
      return { success: true }
    },
    normalizeFormula: () => ({}),
    validator: async () => true,
  }
  const integerValidator = { ...validator, id: 'whole', type: 'whole', title: '整数' }
  const customValidator = { ...validator, id: 'custom', type: 'custom', title: '自定义公式', operators: [], operatorNames: [], offsetFormulaByRange: true }
  const validators = [validator, integerValidator, customValidator]
  const registry = {
    getValidatorItem: (type: string) => validators.find(item => item.type === type),
    getValidatorsByScope: () => validators,
  }
  const cache = new DataValidationCacheService(commands, instances, data)
  const model = new SheetDataValidationModel(data, instances, registry as never, cache, { addRule() {}, removeRule() {} } as never, { addRule() {}, deleteByRuleId() {} } as never, commands)
  injector.add([DataValidationModel, { useValue: data }])
  injector.add([SheetDataValidationModel, { useValue: model }])
  injector.add([DataValidatorRegistryService, { useValue: registry as never }])
  injector.add([SheetsSelectionsService, { useValue: { getCurrentLastSelection: () => null } as never }])
  // 范围命令使用发布包的真实公式解析与位移，不能用手写替身证明引用保持。
  injector.add([LexerTreeBuilder])
  const history = injector.get(IUndoRedoService)
  const context = injector.get(IContextService)
  for (const command of [AddDataValidationMutation, RemoveDataValidationMutation, UpdateDataValidationMutation, UpdateSheetDataValidationSettingCommand, UpdateSheetDataValidationOptionsCommand, UpdateSheetDataValidationRangeCommand, RemoveSheetDataValidationCommand]) {
    if (!commands.hasCommand(command.id))
      commands.registerCommand(command)
  }
  const initial: IDataValidationRule = {
    uid: 'dv1',
    type: kind === 'custom' ? DataValidationType.CUSTOM : DataValidationType.DECIMAL,
    operator: DataValidationOperator.EQUAL,
    formula1: kind === 'custom' ? '=C3>5' : kind === 'bound' ? '=$A$1' : '100',
    allowBlank: true,
    errorStyle: 2,
    ranges: [{ startRow: 2, endRow: 2, startColumn: 2, endColumn: 2 }],
  }
  data.addRule('wb', 's1', initial, 'patched')
  const current = () => data.getRuleById('wb', 's1', 'dv1')!
  const activeRule$ = new BehaviorSubject({ unitId: 'wb', subUnitId: 's1', rule: current() })
  const panelOpen$ = new BehaviorSubject(true)
  const close = vi.fn()
  const panelService = {
    activeRule: activeRule$.value,
    activeRule$,
    open$: panelOpen$,
    setActiveRule: close,
    getFocusFormulaEditorActiveRuleSubUnitId: () => null,
  }
  // 通过实际插件登记取得真实面板组件和未公开的服务 token，不复制被测函数或添加测试专用 SDK 导出。
  const dependencies: unknown[][] = []
  const components = new ComponentManager(injector.get(ILogService))
  const registration = {
    add: (entry: unknown[]) => { dependencies.push(entry) },
    get: (token: unknown) => {
      const Controller = token as new (...args: unknown[]) => IDisposable
      if (Controller.name === 'ComponentsController') {
        const controller = new Controller(components, { register: () => ({ dispose() {} }) })
        cleanups.push(() => controller.dispose())
      }
      return {}
    },
  }
  const plugin = new UniverSheetsDataValidationUIPlugin({}, registration as never, { registerCommand() {} } as never, { setConfig() {} } as never)
  plugin.onStarting()
  const panelToken = dependencies.find(([token]) => typeof token === 'function' && token.name === 'DataValidationPanelService')![0]
  injector.add([panelToken as never, { useValue: panelService }])
  injector.add([ComponentManager, { useValue: components }])
  vi.spyOn(injector.get(LocaleService), 't').mockImplementation(key => ({
    'sheets-data-validation-ui.panel.allowBlank': '忽略空值',
    'sheets-data-validation-ui.panel.options': '高级设置',
    'sheets-data-validation-ui.panel.rejectInput': '拒绝输入',
    'sheets-data-validation-ui.panel.showWarning': '显示警告',
    'sheets-data-validation-ui.panel.done': '确认',
    'sheets-data-validation-ui.panel.formulaPlaceholder': '规则公式',
    'sheets-data-validation-ui.panel.removeRule': '删除规则',
  }[key] ?? key))
  const Panel = components.get('DataValidationPanel') as ComponentType
  expect(Panel, '发布包仍应通过 ComponentsController 登记面板').toBeDefined()
  const view = render(<RediContext value={{ injector }}><Panel /></RediContext>)
  cleanups.push(() => {
    view.unmount()
    plugin.dispose()
    model.dispose()
    cache.dispose()
    data.dispose()
    activeRule$.complete()
    panelOpen$.complete()
    univer.dispose()
  })
  const setting = () => fireEvent.click(screen.getByText('忽略空值'))
  const option = () => {
    fireEvent.click(screen.getByText('高级设置'))
    fireEvent.click(screen.getByText('拒绝输入'))
  }
  const tick = async (ms = 1001) => act(async () => vi.advanceTimersByTimeAsync(ms))
  return { current, setting, option, tick, commands, context, history, data, workbook, instances, createWorkbook, view, close, panelOpen$ }
}

describe('UR-033：实际数据验证详情组件的连续编辑', () => {
  it.each([false, true])('不同种更新都执行（反序：%s）', async (reverse) => {
    const h = setup()
    if (reverse) {
      h.option()
      h.setting()
    }
    else {
      h.setting()
      h.option()
    }
    expect(h.current()).toMatchObject({ allowBlank: true, errorStyle: 2 })
    await h.tick()
    expect(h.current()).toMatchObject({ allowBlank: false, errorStyle: 1 })
  })

  it('同种连续编辑仍合并为最后一次，边界前不提前写入', async () => {
    const h = setup()
    h.setting()
    h.setting()
    h.setting()
    await h.tick(999)
    expect(h.current().allowBlank).toBe(true)
    await h.tick(2)
    expect(h.current().allowBlank).toBe(false)
  })

  it('确认同步提交，随后卸载及计时器到点不重复执行', async () => {
    const h = setup()
    h.setting()
    fireEvent.click(screen.getByText('确认'))
    expect(h.current().allowBlank).toBe(false)
    expect(h.close).toHaveBeenCalledWith(null)
    const rule = h.current()
    h.view.unmount()
    await h.tick()
    expect(h.current()).toBe(rule)
  })

  it('直接关闭详情在原实例还活跃时提交', () => {
    const h = setup()
    h.setting()
    h.view.unmount()
    expect(h.current().allowBlank).toBe(false)
  })

  it('侧边栏已关闭但详情暂未卸载时就提交，不能等隐藏后的清理或计时器', () => {
    const h = setup()
    h.setting()
    act(() => h.panelOpen$.next(false))
    expect(h.current().allowBlank).toBe(false)
    expect(screen.getByText('忽略空值')).toBeInTheDocument()
  })

  it('工作簿退役后不会把旧输入提交到同 id 新工作簿', async () => {
    const h = setup()
    h.setting()
    act(() => {
      h.instances.disposeUnit('wb')
      h.createWorkbook()
    })
    await h.tick()
    expect(h.current().allowBlank).toBe(true)
  })

  it('范围与设置连续输入均写入实际模型', async () => {
    const h = setup()
    fireEvent.change(screen.getByLabelText('范围'), { target: { value: 'C3:C4' } })
    h.setting()
    await h.tick()
    expect(h.current()).toMatchObject({ allowBlank: false, ranges: [{ startRow: 2, endRow: 3, startColumn: 2, endColumn: 2 }] })
  })

  it.each(['C\r\nC4\nC\nC', 'C0', 'ZZZ4'])('无效范围 %j 不能删除原规则，确认保持面板开启，改正后可以提交', async (value) => {
    const h = setup()
    const initial = h.current()
    fireEvent.change(screen.getByLabelText('范围'), { target: { value } })
    await h.tick()
    expect(h.current()).toEqual(initial)
    fireEvent.click(screen.getByText('确认'))
    expect(h.close).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('范围'), { target: { value: 'C3:C4' } })
    fireEvent.click(screen.getByText('确认'))
    expect(h.current().ranges).toEqual([{ startRow: 2, endRow: 3, startColumn: 2, endColumn: 2 }])
    expect(h.close).toHaveBeenCalledWith(null)
  })

  it('合法整列范围沿 SDK rangeType 处理，不能因开放的行坐标而误拒绝', async () => {
    const h = setup()
    fireEvent.change(screen.getByLabelText('范围'), { target: { value: 'C:C' } })
    await h.tick()
    expect(h.current().ranges).toEqual([{ startRow: 0, endRow: 9, startColumn: 2, endColumn: 2 }])
    fireEvent.click(screen.getByText('确认'))
    expect(h.close).toHaveBeenCalledWith(null)
  })

  it('撤销与重做之前取消未提交的旧选项，之后的计时器不能覆盖历史结果', async () => {
    const h = setup()
    h.setting()
    await h.tick()
    h.option()
    await act(async () => {
      expect(await h.commands.executeCommand(UndoCommand.id)).toBe(true)
    })
    await h.tick()
    expect(h.current()).toMatchObject({ allowBlank: true, errorStyle: 2 })
    await act(async () => {
      expect(await h.commands.executeCommand(RedoCommand.id)).toBe(true)
    })
    await h.tick()
    expect(h.current()).toMatchObject({ allowBlank: false, errorStyle: 2 })
  })

  it.each([false, true])('范围撤销后确认不复活已撤销输入（立即确认：%s）', async (immediate) => {
    const h = setup()
    fireEvent.change(screen.getByLabelText('范围'), { target: { value: 'C3:C4' } })
    await h.tick()
    await act(async () => {
      expect(await h.commands.executeCommand(UndoCommand.id)).toBe(true)
    })
    if (!immediate)
      await h.tick(21)
    expect.soft(screen.getByLabelText('范围')).toHaveValue('C3')
    fireEvent.click(screen.getByText('确认'))
    expect(h.current().ranges).toEqual([{ startRow: 2, endRow: 2, startColumn: 2, endColumn: 2 }])
    expect(h.close).toHaveBeenCalledWith(null)
  })

  it('范围重做刷新正文，确认保留重做后的范围', async () => {
    const h = setup()
    fireEvent.change(screen.getByLabelText('范围'), { target: { value: 'C3:C4' } })
    await h.tick()
    await act(async () => {
      expect(await h.commands.executeCommand(UndoCommand.id)).toBe(true)
    })
    await h.tick(21)
    fireEvent.change(screen.getByLabelText('范围'), { target: { value: 'C0' } })
    await act(async () => {
      expect(await h.commands.executeCommand(RedoCommand.id)).toBe(true)
    })
    expect.soft(screen.getByLabelText('范围')).toHaveValue('C3:C4')
    fireEvent.click(screen.getByText('确认'))
    expect(h.current().ranges).toEqual([{ startRow: 2, endRow: 3, startColumn: 2, endColumn: 2 }])
    expect(h.close).toHaveBeenCalledWith(null)
  })

  it.each(['custom', 'bound'] as const)('%s 规则移动范围后修改设置，不覆盖实际命令的公式结果', async (kind) => {
    const h = setup(kind)
    fireEvent.change(screen.getByLabelText('范围'), { target: { value: 'D4' } })
    h.setting()
    await h.tick()
    const formula1 = kind === 'custom' ? '=D4>5' : '=$A$1'
    expect(h.current()).toMatchObject({ formula1, allowBlank: false, ranges: [{ startRow: 3, endRow: 3, startColumn: 3, endColumn: 3 }] })
    h.setting()
    await h.tick()
    expect(h.current()).toMatchObject({ formula1, allowBlank: true })
    fireEvent.click(screen.getByText('确认'))
    expect(h.current().formula1).toBe(formula1)
  })

  it('自定义公式范围先独立提交，再改设置仍保留平移结果', async () => {
    const h = setup('custom')
    fireEvent.change(screen.getByLabelText('范围'), { target: { value: 'D4' } })
    await h.tick()
    expect(h.current().formula1).toBe('=D4>5')
    h.setting()
    await h.tick()
    expect(h.current()).toMatchObject({ formula1: '=D4>5', allowBlank: false })
  })

  it('设置、范围、设置不跨范围合并，显式公式修改按输入顺序平移', async () => {
    const h = setup('custom')
    fireEvent.change(screen.getByPlaceholderText('规则公式'), { target: { value: '=C3>7' } })
    fireEvent.change(screen.getByLabelText('范围'), { target: { value: 'D4' } })
    h.setting()
    await h.tick()
    expect(h.current()).toMatchObject({ formula1: '=D4>7', allowBlank: false })
    expect(screen.getByPlaceholderText('规则公式')).toHaveValue('=D4>7')
    await act(async () => {
      expect(await h.commands.executeCommand(UndoCommand.id)).toBe(true)
    })
    expect(h.current()).toMatchObject({ formula1: '=D4>7', allowBlank: true })
    await act(async () => {
      expect(await h.commands.executeCommand(UndoCommand.id)).toBe(true)
    })
    expect(h.current()).toMatchObject({ formula1: '=C3>7', ranges: [{ startRow: 2, endRow: 2, startColumn: 2, endColumn: 2 }] })
    await act(async () => {
      expect(await h.commands.executeCommand(RedoCommand.id)).toBe(true)
    })
    expect(screen.getByPlaceholderText('规则公式')).toHaveValue('=D4>7')
    fireEvent.click(screen.getByText('确认'))
    expect(h.current().formula1).toBe('=D4>7')
  })

  it('先移动范围再显式修改公式，以用户随后输入的公式为准', async () => {
    const h = setup('custom')
    h.setting()
    fireEvent.change(screen.getByLabelText('范围'), { target: { value: 'D4' } })
    fireEvent.change(screen.getByPlaceholderText('规则公式'), { target: { value: '=D4>9' } })
    await h.tick()
    expect(h.current()).toMatchObject({ formula1: '=D4>9', allowBlank: false })
    expect(screen.getByPlaceholderText('规则公式')).toHaveValue('=D4>9')
  })

  it('范围命令拒绝后设置不能越过它执行，明确重试仍按原顺序完成', async () => {
    const h = setup('custom')
    fireEvent.change(screen.getByLabelText('范围'), { target: { value: 'D4' } })
    h.setting()
    vi.spyOn(h.commands, 'syncExecuteCommand').mockReturnValueOnce(false)
    await h.tick()
    expect(h.current()).toMatchObject({ formula1: '=C3>5', allowBlank: true })
    fireEvent.click(screen.getByText('确认'))
    expect(h.current()).toMatchObject({ formula1: '=D4>5', allowBlank: false })
    expect(h.close).toHaveBeenCalledWith(null)
  })

  it('删除先提交当前输入，撤销删除恢复最后编辑的规则', async () => {
    const h = setup()
    h.setting()
    await act(async () => fireEvent.click(screen.getByText('删除规则')))
    expect(h.current()).toBeUndefined()
    await act(async () => {
      expect(await h.commands.executeCommand(UndoCommand.id)).toBe(true)
    })
    expect(h.current()?.allowBlank).toBe(false)
    await h.tick()
    expect(h.current()?.allowBlank).toBe(false)
  })

  it('外部删除再添加同 id 规则时，旧输入不能写入新规则', async () => {
    const h = setup()
    h.setting()
    act(() => {
      h.data.removeRule('wb', 's1', 'dv1', 'patched')
      h.data.addRule('wb', 's1', { uid: 'dv1', type: DataValidationType.DECIMAL, formula1: '200', allowBlank: true, ranges: [] }, 'patched')
    })
    await h.tick()
    expect(h.current()).toMatchObject({ allowBlank: true, formula1: '200' })
  })

  it('命令拒绝时不关闭详情，下一次确认仍可提交原来的输入', () => {
    const h = setup()
    vi.spyOn(h.commands, 'syncExecuteCommand').mockReturnValueOnce(false)
    h.setting()
    fireEvent.click(screen.getByText('确认'))
    expect(h.current().allowBlank).toBe(true)
    expect(h.close).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('确认'))
    expect(h.current().allowBlank).toBe(false)
    expect(h.close).toHaveBeenCalledWith(null)
  })

  it('删除前提交被拒绝时保留详情和规则，重试删除后的撤销仍恢复最新输入', async () => {
    const h = setup()
    vi.spyOn(h.commands, 'syncExecuteCommand').mockReturnValueOnce(false)
    h.setting()
    await act(async () => fireEvent.click(screen.getByText('删除规则')))
    expect(h.current()?.allowBlank).toBe(true)
    expect(h.close).not.toHaveBeenCalled()
    await act(async () => fireEvent.click(screen.getByText('删除规则')))
    expect(h.current()).toBeUndefined()
    await act(async () => {
      expect(await h.commands.executeCommand(UndoCommand.id)).toBe(true)
    })
    expect(h.current()?.allowBlank).toBe(false)
  })

  it('切换类型前提交被拒绝时不覆盖旧输入，重试切换会一同提交', async () => {
    const h = setup()
    vi.spyOn(h.commands, 'syncExecuteCommand').mockReturnValueOnce(false)
    h.setting()
    const chooseInteger = async () => {
      fireEvent.pointerDown(screen.getByText('数字'), { button: 0, ctrlKey: false })
      await h.tick(1)
      fireEvent.click(screen.getByRole('menuitemradio', { name: '整数' }))
    }
    await chooseInteger()
    expect(h.current()).toMatchObject({ type: 'decimal', allowBlank: true })
    await chooseInteger()
    expect(h.current()).toMatchObject({ type: 'whole', allowBlank: false })
  })

  it.each([
    { label: '整数', type: 'whole', formula1: '5' },
    { label: '自定义公式', type: 'custom', formula1: '=C3>7' },
  ])('新 $label 的空公式尚不能提交，补公式后应一同应用所选类型', async ({ label, type, formula1 }) => {
    const h = setup('number', true)
    fireEvent.pointerDown(screen.getByText('数字'), { button: 0, ctrlKey: false })
    await h.tick(1)
    fireEvent.click(screen.getByRole('menuitemradio', { name: label }))
    await h.tick(1)
    expect(h.current()).toMatchObject({ type: 'decimal', formula1: '100' })
    fireEvent.change(screen.getByPlaceholderText('规则公式'), { target: { value: formula1 } })
    await h.tick()
    expect(h.current()).toMatchObject({ type, formula1 })
    fireEvent.click(screen.getByText('确认'))
    expect(h.close).toHaveBeenCalledWith(null)
  })

  it('尚未生效的新类型、公式、范围、设置按顺序提交，不能再用类型草稿覆盖平移结果', async () => {
    const h = setup('number', true)
    fireEvent.pointerDown(screen.getByText('数字'), { button: 0, ctrlKey: false })
    await h.tick(1)
    fireEvent.click(screen.getByRole('menuitemradio', { name: '自定义公式' }))
    await h.tick(1)
    expect(h.current().type).toBe('decimal')
    fireEvent.change(screen.getByPlaceholderText('规则公式'), { target: { value: '=C3>7' } })
    fireEvent.change(screen.getByLabelText('范围'), { target: { value: 'D4' } })
    h.setting()
    await h.tick()
    expect(h.current()).toMatchObject({ type: 'custom', formula1: '=D4>7', allowBlank: false })
    expect(h.current().operator).toBeUndefined()
    expect(screen.getByPlaceholderText('规则公式')).toHaveValue('=D4>7')
  })

  it.each(['范围', '高级设置'])('新类型等待补公式时，先提交%s不能丢失所选类型', async (part) => {
    const h = setup('number', true)
    fireEvent.pointerDown(screen.getByText('数字'), { button: 0, ctrlKey: false })
    await h.tick(1)
    fireEvent.click(screen.getByRole('menuitemradio', { name: '自定义公式' }))
    await h.tick(1)
    if (part === '范围')
      fireEvent.change(screen.getByLabelText('范围'), { target: { value: 'D4' } })
    else
      h.option()
    await h.tick()
    expect(h.current().type).toBe('decimal')
    expect(screen.getByText('自定义公式')).toBeVisible()
    fireEvent.change(screen.getByPlaceholderText('规则公式'), { target: { value: '=D4>7' } })
    await h.tick()
    expect(h.current()).toMatchObject({ type: 'custom', formula1: '=D4>7' })
    if (part === '范围')
      expect(h.current().ranges).toEqual([{ startRow: 3, endRow: 3, startColumn: 3, endColumn: 3 }])
    else
      expect(h.current().errorStyle).toBe(1)
  })

  it('真实执行异常保留原错误和未执行的输入，重试可以完成', async () => {
    const h = setup()
    const error = new Error('validation-command-failed')
    vi.spyOn(h.commands, 'syncExecuteCommand').mockImplementationOnce(() => {
      throw error
    })
    h.setting()
    h.option()
    await expect(h.tick()).rejects.toBe(error)
    expect(h.current()).toMatchObject({ allowBlank: true, errorStyle: 2 })
    fireEvent.click(screen.getByText('确认'))
    expect(h.current()).toMatchObject({ allowBlank: false, errorStyle: 1 })
    expect(h.close).toHaveBeenCalledWith(null)
  })

  it('其他单元的撤销不取消本规则的未提交输入', async () => {
    const h = setup()
    h.setting()
    act(() => {
      h.createWorkbook('other')
      h.instances.focusUnit('other')
    })
    await act(async () => {
      expect(await h.commands.executeCommand(UndoCommand.id)).toBe(false)
    })
    await h.tick()
    expect(h.current().allowBlank).toBe(false)
  })
})

describe('M5R-I-05：非法的中间设置被后续合法输入覆盖后，待办不再卡住', () => {
  const formula = (value: string) => fireEvent.change(screen.getByPlaceholderText('规则公式'), { target: { value } })
  const range = (value: string) => fireEvent.change(screen.getByLabelText('范围'), { target: { value } })
  const marked = () => document.querySelector(`[data-u-comp="data-validation-detail"][${PANEL_UNCOMMITTED_ATTRIBUTE}]`) !== null
  const C3_C4 = [{ startRow: 2, endRow: 3, startColumn: 2, endColumn: 2 }]

  it.each([
    { name: '范围', other: () => range('C3:C4'), expected: { ranges: C3_C4 } },
    { name: '选项', other: (h: ReturnType<typeof setup>) => h.option(), expected: { errorStyle: 1 } },
  ])('清空条件 → 改$name → 改正条件，确认后都写入并关闭', ({ other, expected }) => {
    const h = setup('number', true)
    formula('')
    other(h)
    formula('5')
    fireEvent.click(screen.getByText('确认'))
    expect(h.current()).toMatchObject({ formula1: '5', ...expected })
    expect(h.close).toHaveBeenCalledWith(null)
    expect(marked()).toBe(false)
  })

  it('同样的序列直接卸载：改正后的条件与范围都不丢', () => {
    const h = setup('number', true)
    formula('')
    range('C3:C4')
    formula('5')
    h.view.unmount()
    expect(h.current()).toMatchObject({ formula1: '5', ranges: C3_C4 })
  })

  it('不合法的设置后接不同种类与另一项设置：其他输入先生效，不合法的字段留待改正，改正后一并写入', async () => {
    const h = setup('number', true)
    formula('')
    h.option()
    h.setting()
    await h.tick()
    expect(h.current()).toMatchObject({ formula1: '100', errorStyle: 1, allowBlank: true })
    formula('5')
    await h.tick()
    expect(h.current()).toMatchObject({ formula1: '5', errorStyle: 1, allowBlank: false })
    expect(marked()).toBe(false)
  })

  it('防抖到点时提交被拒：在字段上显示错误并标记有未提交的输入，改正提交后标记消失', async () => {
    const h = setup('number', true)
    const changes = vi.fn()
    document.addEventListener(PANEL_UNCOMMITTED_EVENT, changes)
    cleanups.push(() => document.removeEventListener(PANEL_UNCOMMITTED_EVENT, changes))
    formula('')
    await h.tick()
    expect(h.current().formula1).toBe('100')
    expect(screen.getByText('请填写条件值')).toBeInTheDocument()
    expect(marked()).toBe(true)
    expect(changes).toHaveBeenCalledTimes(1)
    formula('5')
    await h.tick()
    expect(h.current().formula1).toBe('5')
    expect(marked()).toBe(false)
    expect(changes.mock.calls.map(([event]) => (event as CustomEvent<{ uncommitted: boolean }>).detail.uncommitted)).toEqual([true, false])
  })

  it.each([
    { name: '范围', other: () => range('C3:C4'), expected: { ranges: C3_C4 } },
    { name: '选项', other: (h: ReturnType<typeof setup>) => h.option(), expected: { errorStyle: 1 } },
  ])('清空条件 → 改$name → 关面板（没有改正）：$name照常写入，只丢不合法的条件（S14 审查 E1）', async ({ other, expected }) => {
    const h = setup('number', true)
    const changes: boolean[] = []
    const listener = (event: Event) => changes.push((event as CustomEvent<{ uncommitted: boolean }>).detail.uncommitted)
    document.addEventListener(PANEL_UNCOMMITTED_EVENT, listener)
    cleanups.push(() => document.removeEventListener(PANEL_UNCOMMITTED_EVENT, listener))
    formula('')
    other(h)
    await h.tick()
    // 面板开着时被拒的条件留在待办、等用户改正，其后的修改按原顺序排在它后面
    expect(h.current().formula1).toBe('100')
    expect(marked()).toBe(true)
    act(() => h.panelOpen$.next(false))
    h.view.unmount()
    expect(h.current()).toMatchObject({ formula1: '100', ...expected })
    expect(changes).toEqual([true, false])
  })

  it('清空条件 → 改选项 → 改“忽略空值” → 卸载（没有改正）：选项与另一项设置照常写入，只丢不合法的条件（S14 复验）', () => {
    // 卸载时被拒的设置直接丢掉，不并入后面的设置——并入会把空条件带进后面合法的设置、连带丢掉它
    const h = setup('number', true)
    formula('')
    h.option()
    h.setting()
    h.view.unmount()
    expect(h.current()).toMatchObject({ formula1: '100', errorStyle: 1, allowBlank: false })
  })

  it('同样的序列先关面板再卸载：关面板时的提交已把空条件并入后一项设置，卸载时仍只丢空条件（S14 复验）', () => {
    const h = setup('number', true)
    formula('')
    h.option()
    h.setting()
    act(() => h.panelOpen$.next(false))
    h.view.unmount()
    expect(h.current()).toMatchObject({ formula1: '100', errorStyle: 1, allowBlank: false })
  })

  it('只有与后一项设置合并才成立的设置：卸载时照常合并、完整提交（S14 复验）', () => {
    // 条件值 pair 要求同时关闭“忽略空值”：第一段单独提交会被拒，与后面一段合并后才成立
    const h = setup('number', 'pair')
    formula('pair')
    h.option()
    h.setting()
    h.view.unmount()
    expect(h.current()).toMatchObject({ formula1: 'pair', errorStyle: 1, allowBlank: false })
  })

  it('连续两次设置输入合成一项：卸载时只丢不合法的那一段，合法的那一段照常提交（S14 复验）', () => {
    const h = setup('number', true)
    formula('')
    h.setting()
    h.view.unmount()
    expect(h.current()).toMatchObject({ formula1: '100', allowBlank: false })
  })

  it('清空条件值 → 改运算符 → 关面板并卸载：条件字段整组丢掉，原条件不变，不拼出用户没设过的“大于 100”（S14 复验第三轮）', async () => {
    const h = setup('number', true)
    formula('')
    fireEvent.pointerDown(screen.getByText('等于'), { button: 0, ctrlKey: false })
    await h.tick(1)
    fireEvent.click(screen.getByRole('menuitemradio', { name: '大于' }))
    act(() => h.panelOpen$.next(false))
    h.view.unmount()
    expect(h.current()).toMatchObject({ operator: DataValidationOperator.EQUAL, formula1: '100', allowBlank: true })
  })

  it('同样的序列再改“忽略空值”：条件字段整组丢掉，独立的“忽略空值”照常提交（S14 复验第三轮）', async () => {
    const h = setup('number', true)
    formula('')
    fireEvent.pointerDown(screen.getByText('等于'), { button: 0, ctrlKey: false })
    await h.tick(1)
    fireEvent.click(screen.getByRole('menuitemradio', { name: '大于' }))
    h.setting()
    act(() => h.panelOpen$.next(false))
    h.view.unmount()
    expect(h.current()).toMatchObject({ operator: DataValidationOperator.EQUAL, formula1: '100', allowBlank: false })
  })

  it('切换类型（还没补条件）→ 改“忽略空值” → 卸载：以类型草稿为底再试仍不成立，整项丢掉，原规则不变（S14 复验第四轮）', async () => {
    const h = setup('number', true)
    fireEvent.pointerDown(screen.getByText('数字'), { button: 0, ctrlKey: false })
    await h.tick(1)
    fireEvent.click(screen.getByRole('menuitemradio', { name: '整数' }))
    await h.tick(1)
    h.setting()
    h.view.unmount()
    expect(h.current()).toMatchObject({ type: 'decimal', operator: DataValidationOperator.EQUAL, formula1: '100', allowBlank: true })
  })

  it('清空条件 → 改范围 → 没等防抖到点就卸载：范围照常写入（S14 审查 E1）', () => {
    const h = setup('number', true)
    formula('')
    range('C3:C4')
    h.view.unmount()
    expect(h.current()).toMatchObject({ formula1: '100', ranges: C3_C4 })
  })

  it('防抖到点时提交被拒：在同一个计时器回调里就通知平台，不等重新渲染（S14 审查 E5）', () => {
    setup('number', true)
    const changes: boolean[] = []
    const listener = (event: Event) => changes.push((event as CustomEvent<{ uncommitted: boolean }>).detail.uncommitted)
    document.addEventListener(PANEL_UNCOMMITTED_EVENT, listener)
    cleanups.push(() => document.removeEventListener(PANEL_UNCOMMITTED_EVENT, listener))
    formula('')
    act(() => {
      vi.advanceTimersByTime(1001)
      // act 的回调里 React 还没有重新渲染：平台的计时器只比 SDK 的晚 20 毫秒，通知必须在 SDK 的计时器回调里同步发出
      expect(changes).toEqual([true])
    })
  })

  it('卸载时仍有提交不了的输入：已提交的范围保留，只丢不合法的那一项，撤下标记并通知平台', async () => {
    const h = setup('number', true)
    const changes = vi.fn()
    document.addEventListener(PANEL_UNCOMMITTED_EVENT, changes)
    cleanups.push(() => document.removeEventListener(PANEL_UNCOMMITTED_EVENT, changes))
    range('C3:C4')
    formula('')
    await h.tick()
    expect(h.current()).toMatchObject({ formula1: '100', ranges: C3_C4 })
    expect(marked()).toBe(true)
    h.view.unmount()
    expect(h.current()).toMatchObject({ formula1: '100', ranges: C3_C4 })
    expect(marked()).toBe(false)
    expect(changes.mock.calls.map(([event]) => (event as CustomEvent<{ uncommitted: boolean }>).detail.uncommitted)).toEqual([true, false])
  })
})

// DEF-175。工作簿仍是聚焦单元，但 SDK 按上下文把撤销和重做派给两个独立的文本编辑器。
describe('数据验证面板不跟随其他编辑框的历史', () => {
  function editing(fx: boolean, requireFormula = false) {
    const h = setup('number', requireFormula)
    h.context.setContextValue(EDITOR_ACTIVATED, true)
    h.context.setContextValue(FOCUSING_FX_BAR_EDITOR, fx)
    const unitID = fx ? DOCS_FORMULA_BAR_EDITOR_UNIT_ID_KEY : DOCS_NORMAL_EDITOR_UNIT_ID_KEY
    const mutation = { id: 'test.mutation.editor-history', params: {} }
    h.commands.registerCommand({ id: mutation.id, type: CommandType.MUTATION, handler: () => true })
    h.history.pushUndoRedo({ unitID, undoMutations: [mutation], redoMutations: [mutation] })
    expect(h.history.pitchTopUndoElement()?.unitID).toBe(unitID)
    return h
  }

  for (const [label, fx] of [['单元格', false], ['编辑栏', true]] as const) {
    it(`${label}撤销和重做期间保留原输入框和待提交的值，计时到点照常写入`, async () => {
      const h = editing(fx)
      const input = screen.getByPlaceholderText('规则公式')
      for (const [id, value] of [[UndoCommand.id, '123'], [RedoCommand.id, '456']] as const) {
        fireEvent.change(input, { target: { value } })
        await act(async () => {
          expect(await h.commands.executeCommand(id)).toBe(true)
        })
        expect(screen.getByPlaceholderText('规则公式')).toBe(input)
        expect(input).toHaveValue(value)
        await h.tick()
        expect(h.current().formula1).toBe(value)
      }
    })

    it(`${label}的历史不清除提交被拒的输入、字段错误与未提交标记`, async () => {
      const h = editing(fx, true)
      const changes = vi.fn()
      document.addEventListener(PANEL_UNCOMMITTED_EVENT, changes)
      cleanups.push(() => document.removeEventListener(PANEL_UNCOMMITTED_EVENT, changes))
      fireEvent.change(screen.getByPlaceholderText('规则公式'), { target: { value: '' } })
      await h.tick()
      const panel = document.querySelector('[data-u-comp="data-validation-detail"]')
      expect(panel).toHaveAttribute(PANEL_UNCOMMITTED_ATTRIBUTE)
      for (const id of [UndoCommand.id, RedoCommand.id]) {
        await act(async () => {
          expect(await h.commands.executeCommand(id)).toBe(true)
        })
        expect(screen.getByPlaceholderText('规则公式')).toHaveValue('')
        expect(screen.getByText('请填写条件值')).toBeInTheDocument()
        expect(panel).toHaveAttribute(PANEL_UNCOMMITTED_ATTRIBUTE)
        expect(changes).toHaveBeenCalledTimes(1)
      }
    })
  }

  it('同步撤销夹在另一次撤销的前后通知之间，只有工作簿的命令更新面板', async () => {
    const h = setup()
    fireEvent.change(screen.getByPlaceholderText('规则公式'), { target: { value: '150' } })
    await h.tick()
    const input = screen.getByPlaceholderText('规则公式')
    await act(async () => {
      const workbookUndo = h.commands.executeCommand(UndoCommand.id)
      h.context.setContextValue(EDITOR_ACTIVATED, true)
      // 单元格没有历史。这次同步命令的结束通知不能取走工作簿那次尚未完成的登记。
      expect(h.commands.syncExecuteCommand(UndoCommand.id)).toBe(false)
      expect(await workbookUndo).toBe(true)
    })
    expect(screen.getByPlaceholderText('规则公式')).not.toBe(input)
    expect(screen.getByPlaceholderText('规则公式')).toHaveValue('100')
  })

  it.each([[false, true], [true, false]])('单独一个上下文键为真仍使用工作簿历史（表格聚焦 %s、编辑器激活 %s）', async (sheet, active) => {
    const h = setup()
    h.setting()
    await h.tick()
    h.option()
    h.context.setContextValue(FOCUSING_SHEET, sheet)
    h.context.setContextValue(EDITOR_ACTIVATED, active)
    h.context.setContextValue(FOCUSING_FX_BAR_EDITOR, true)
    act(() => {
      expect(h.commands.syncExecuteCommand(UndoCommand.id)).toBe(true)
    })
    await h.tick()
    expect(h.current()).toMatchObject({ allowBlank: true, errorStyle: 2 })
  })

  it('编辑栏撤销后、命令结束通知前回到工作表，不重建面板', async () => {
    const h = editing(true)
    const input = screen.getByPlaceholderText('规则公式')
    fireEvent.change(input, { target: { value: '789' } })
    await act(async () => {
      const pending = h.commands.executeCommand(UndoCommand.id)
      h.context.setContextValue(EDITOR_ACTIVATED, false)
      expect(await pending).toBe(true)
    })
    expect(screen.getByPlaceholderText('规则公式')).toBe(input)
    await h.tick()
    expect(h.current().formula1).toBe('789')
  })

  it('工作簿撤销后、命令结束通知前进入单元格，仍按历史刷新面板', async () => {
    const h = setup()
    fireEvent.change(screen.getByPlaceholderText('规则公式'), { target: { value: '150' } })
    await h.tick()
    expect(h.current().formula1).toBe('150')
    fireEvent.change(screen.getByPlaceholderText('规则公式'), { target: { value: '200' } })
    await act(async () => {
      const pending = h.commands.executeCommand(UndoCommand.id)
      h.context.setContextValue(EDITOR_ACTIVATED, true)
      expect(await pending).toBe(true)
    })
    expect(screen.getByPlaceholderText('规则公式')).toHaveValue('100')
    await h.tick()
    expect(h.current().formula1).toBe('100')
  })
})
