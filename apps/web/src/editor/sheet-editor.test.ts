// 表格编辑器以 E2E 为主（规范 §8.3）；这里只测 E2E 做不出来的部分：创建过程中出错时，已经创建的都要销毁（审查 B8）；
// 按打开方式组合的是哪些（M2-P3 设计 §3.1–§3.4：授权服务、插件档案、只读守卫在创建工作簿之前装上）；
// 只读时的编排（P3 审查 A3）：防火墙与变更检测用同一份判定的配置，创建工作簿之后设权限点，就绪时装界面的处理、清空撤销栈；
// 链接的改写（M3-P3 设计 §3.6）：阅读与编辑都在入口守卫之后、创建工作簿之前装上；
// 语言服务换成销毁之后不抛错的实现（internal-api 的 disposalSafeLocaleOverride，子类本身的行为由 locale-service.test.ts 测）；
// 打开自检（M3-P4 设计 §3.11）：jsdom 里真实的 Univer core 与档案的数据插件，模板与正常的快照通过，损坏的给出失败；两次核对的时机；
// 公式的模式（M3-P4 设计 §3.14）：生产只有 Worker 模式，测试构建里地址参数可以选主线程模式（不建 Worker、不等它的回报）；
// 主线程模式下销毁之前先停下正在算的一轮、等它结束（formula-round-stop.ts，创建失败的销毁同样），Worker 模式照旧立即销毁
import type { SessionResponse } from '@nerve-office/contracts'
import type { UnitModel } from '@univerjs/core'
import type { EditorAccess } from './editor-access.ts'
import type { PluginEntry } from './profile/plugin-entry.ts'
import type { ReadOnlyGuard } from './read-only/read-only-guard.ts'
import { profileResourceNames, sheetSnapshotFor } from '@nerve-office/contracts'
import { CommandType, LifecycleStages, Univer, UniverInstanceType } from '@univerjs/core'
import { FUniver } from '@univerjs/core/facade'
import { DeviceInputEventType, UniverRenderEnginePlugin } from '@univerjs/engine-render'
import { KeyCode } from '@univerjs/ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createChangeTracker } from './change-tracking/change-tracker.ts'
import { CsvOperationError } from './csv/csv-operation-error.ts'
import { createEditorUniver, EDITOR_ACCESS_ATTRIBUTE } from './editor-instance.ts'
import { ROUND_STOP_TIMEOUT_MS } from './formula-round-stop.ts'
import { FormulaWorkerError } from './formula-worker-failure.ts'
import { installRestrictedImageFunction } from './image-function/install-image-policy.ts'
import { imagePolicyReport } from './image-function/worker-report.ts'
import { installSystemImageInput } from './images/system-image-input.ts'
import { keepCropFrame } from './internal-api/common-ui.ts'
import { createResourceLoadGuard, disposalSafeLocaleOverride, IAuthzIoService, injectorOf } from './internal-api/common.ts'
import { FORMULA_PROTOCOL, WorkbookViewPermission } from './internal-api/index.ts'
import { createImageInputBridge, removeRowsAroundFiltered } from './internal-api/ui.ts'
import { dataPluginEntries, snapshotWithResources } from './profile/data-plugins.test-support.ts'
import { HYPERLINK_GUARDED_COMMANDS, installEntryGuards } from './profile/entry-guards.ts'
import { installImagePolicy } from './profile/image-policy.ts'
import { installLinkPolicy } from './profile/link-policy.ts'
import { pluginEntry } from './profile/plugin-entry.ts'
import { CHANGE_DETECTION_EXCLUDED_MUTATIONS, sheetPluginEntries } from './profile/sheet-profile.ts'
import { installReadOnlyGuard } from './read-only/read-only-guard.ts'
import { SheetEditorLoadError } from './sheet-editor-error.ts'
import { createSheetEditor } from './sheet-editor.ts'
import { installSheetInputPolicy } from './sheet-input-policy.ts'
import { readViewState, restoreViewState } from './view-state.ts'

vi.hoisted(() => {
  // jsdom 没有 Path2D：表格的界面包在模块求值时就创建它。这里不渲染
  globalThis.Path2D ??= class {} as unknown as typeof Path2D
})

vi.mock('./profile/sheet-profile.ts', async importOriginal => ({
  ...await importOriginal<typeof import('./profile/sheet-profile.ts')>(),
  sheetPluginEntries: vi.fn(),
}))

// 只读守卫与变更检测照常创建（记下调用的参数）；编排的用例换成记录调用顺序的守卫
vi.mock('./read-only/read-only-guard.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./read-only/read-only-guard.ts')>()
  return { ...actual, installReadOnlyGuard: vi.fn(actual.installReadOnlyGuard) }
})
vi.mock('./change-tracking/change-tracker.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./change-tracking/change-tracker.ts')>()
  return { ...actual, createChangeTracker: vi.fn(actual.createChangeTracker) }
})
// 入口守卫与链接的改写同样照常装上；装的先后由用例换成记录调用顺序的实现核对
vi.mock('./profile/entry-guards.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./profile/entry-guards.ts')>()
  return { ...actual, installEntryGuards: vi.fn(actual.installEntryGuards) }
})
vi.mock('./profile/link-policy.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./profile/link-policy.ts')>()
  return { ...actual, installLinkPolicy: vi.fn(actual.installLinkPolicy) }
})
vi.mock('./profile/image-policy.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./profile/image-policy.ts')>()
  return { ...actual, installImagePolicy: vi.fn(actual.installImagePolicy) }
})
// 没有注册插件时装不上 IMAGE() 的限制（没有函数服务）：编排的用例要走到就绪，这里当作装上了
vi.mock('./image-function/install-image-policy.ts', () => ({ installRestrictedImageFunction: vi.fn(() => true) }))
// 资源守卫照常创建；打开自检的时机由用例换成记录调用顺序的守卫核对
vi.mock('./internal-api/common.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./internal-api/common.ts')>()
  return { ...actual, createResourceLoadGuard: vi.fn(actual.createResourceLoadGuard) }
})
// 本文件只验证编辑器编排；焦点、真实命令与输入任务分别在对应模块测试。
const imageRuntime = vi.hoisted(() => ({ inputDispose: vi.fn(), inputCancel: vi.fn(), bridgeDispose: vi.fn() }))
vi.mock('./images/system-image-input.ts', () => ({
  installSystemImageInput: vi.fn(() => ({
    dispose: imageRuntime.inputDispose,
    cancel: imageRuntime.inputCancel,
    chooseFiles: vi.fn(),
    insertFiles: vi.fn(),
  })),
}))
// 筛选着删行怎么删由 internal-api/filtered-row-removal.test.ts 测；这里只核对何时装、何时撤
vi.mock('./internal-api/ui.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./internal-api/ui.ts')>()
  return { ...actual, createImageInputBridge: vi.fn(() => ({ dispose: imageRuntime.bridgeDispose })), installRichLinkShortcut: vi.fn(() => ({ dispose: vi.fn() })), removeRowsAroundFiltered: vi.fn(() => ({ dispose: vi.fn() })) }
})

// 裁剪框怎么跟着图片走由 internal-api/image-crop-frame.test.ts 测；这里只核对何时装、何时撤
vi.mock('./internal-api/common-ui.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./internal-api/common-ui.ts')>()
  return { ...actual, keepCropFrame: vi.fn(() => ({ dispose: vi.fn() })) }
})
// 视图状态的取出与恢复本身由 view-state.test.ts 测；这里只核对编排（何时恢复、交给谁）
vi.mock('./view-state.ts', () => ({ readViewState: vi.fn(() => undefined), restoreViewState: vi.fn(() => 'restored') }))
// 表格编辑器页的输入策略（M6-P3 S2 spec §9，DEF-097）：换成记录调用的替身，核对何时装、何时撤；归一本身由 sheet-input-policy.test.ts 测
const inputPolicy = vi.hoisted(() => ({ dispose: vi.fn(), settle: vi.fn() }))
vi.mock('./sheet-input-policy.ts', () => ({ installSheetInputPolicy: vi.fn(() => ({ dispose: inputPolicy.dispose, settle: inputPolicy.settle })) }))
// 创建 Univer 照常，只是记下调用（输入策略要装在它之前，M6-P3 S3 spec §6.3）
vi.mock('./editor-instance.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./editor-instance.ts')>()
  return { ...actual, createEditorUniver: vi.fn(actual.createEditorUniver) }
})

class FakeWorker extends EventTarget {
  static created: FakeWorker[] = []
  readonly terminate = vi.fn()

  constructor() {
    super()
    FakeWorker.created.push(this)
  }
}

function failingEntry(error: Error): PluginEntry {
  return {
    plugin: class {} as unknown as PluginEntry['plugin'],
    config: undefined,
    register: () => {
      throw error
    },
  }
}

beforeEach(() => {
  vi.stubGlobal('Worker', FakeWorker)
  FakeWorker.created = []
  vi.mocked(sheetPluginEntries).mockReset()
  vi.mocked(installReadOnlyGuard).mockClear()
  vi.mocked(createChangeTracker).mockClear()
  vi.mocked(installEntryGuards).mockClear()
  vi.mocked(installImagePolicy).mockClear()
  vi.mocked(installLinkPolicy).mockClear()
  vi.mocked(readViewState).mockClear()
  vi.mocked(restoreViewState).mockClear()
  vi.mocked(createResourceLoadGuard).mockClear()
  vi.mocked(installSystemImageInput).mockClear()
  vi.mocked(createImageInputBridge).mockClear()
  imageRuntime.inputDispose.mockClear()
  imageRuntime.inputCancel.mockClear()
  imageRuntime.bridgeDispose.mockClear()
  vi.mocked(keepCropFrame).mockClear()
  vi.mocked(removeRowsAroundFiltered).mockClear()
  vi.mocked(installSheetInputPolicy).mockClear()
  inputPolicy.dispose.mockClear()
  inputPolicy.settle.mockClear()
  vi.mocked(createEditorUniver).mockClear()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('创建表格编辑器的过程中出错（审查 B8）', () => {
  it('注册插件时出错：销毁 Univer、终止 Worker，抛出原来的错误', async () => {
    const univerDispose = vi.spyOn(Univer.prototype, 'dispose')
    const failure = new Error('插件注册出错')
    vi.mocked(sheetPluginEntries).mockReturnValue([failingEntry(failure)])

    await expect(createSheetEditor({ container: document.createElement('div'), snapshot: sheetSnapshotFor('unit-b8'), access: 'edit' })).rejects.toBe(failure)
    expect(univerDispose).toHaveBeenCalledOnce()
    expect(FakeWorker.created).toHaveLength(1)
    expect(FakeWorker.created[0]?.terminate).toHaveBeenCalledOnce()
  })

  it('销毁 Univer 时也出错：Worker 照样终止，销毁的错误上报，抛出的是原来的错误', async () => {
    const report = vi.fn()
    vi.stubGlobal('reportError', report)
    const disposeFailure = new Error('销毁出错')
    vi.spyOn(Univer.prototype, 'dispose').mockImplementation(() => {
      throw disposeFailure
    })
    const failure = new Error('插件注册出错')
    vi.mocked(sheetPluginEntries).mockReturnValue([failingEntry(failure)])

    await expect(createSheetEditor({ container: document.createElement('div'), snapshot: sheetSnapshotFor('unit-b8'), access: 'edit' })).rejects.toBe(failure)
    expect(FakeWorker.created[0]?.terminate).toHaveBeenCalledOnce()
    expect(report).toHaveBeenCalledExactlyOnceWith(disposeFailure)
  })

  it('快照读不出来：什么都不创建', async () => {
    await expect(createSheetEditor({ container: document.createElement('div'), snapshot: '{', access: 'edit' })).rejects.toThrow()
    expect(FakeWorker.created).toHaveLength(0)
  })
})

/**
 * 假的 Facade：记下每个事件当前的订阅数；createWorkbook 记下那时的订阅数后抛错（按创建失败处理，之后的步骤都不执行）。
 * 没有注册插件时真的 Facade 建不出来（它要取渲染服务），所以换掉 FUniver.newAPI，同时取出那个 Univer 实例里的授权服务
 * （失败之后 Univer 已经销毁，注入器不能再用）
 */
function fakeFacade(onCreate?: (dispatch: (event: object) => void) => void) {
  const active = new Map<string, number>()
  const commandListeners = new Set<(event: never) => void>()
  const recorded: { atCreateWorkbook?: Record<string, number>, authz?: IAuthzIoService } = {}
  const api = {
    // 事件名就是属性名（与 Facade 的 FEventName 相同）
    Event: new Proxy({}, { get: (_target, name) => String(name) }),
    addEvent: (name: string, listener: (event: never) => void) => {
      active.set(name, (active.get(name) ?? 0) + 1)
      if (name === 'BeforeCommandExecute')
        commandListeners.add(listener)
      return {
        dispose: () => {
          active.set(name, (active.get(name) ?? 0) - 1)
          commandListeners.delete(listener)
        },
      }
    },
    createWorkbook: () => {
      recorded.atCreateWorkbook = Object.fromEntries(active)
      onCreate?.((event) => {
        for (const listener of commandListeners)
          listener(event as never)
      })
      throw new Error('创建工作簿出错')
    },
  }
  vi.spyOn(FUniver, 'newAPI').mockImplementation((univer) => {
    recorded.authz = injectorOf(univer as Univer).get(IAuthzIoService)
    return api as unknown as FUniver
  })
  const subscribed = (): number => [...active.values()].reduce((sum, count) => sum + count, 0)
  return { recorded, subscribed }
}

async function createFailingAtWorkbook(access: EditorAccess): Promise<unknown> {
  vi.mocked(sheetPluginEntries).mockReturnValue([])
  return createSheetEditor({ container: document.createElement('div'), snapshot: sheetSnapshotFor('unit-p3'), access }).catch((error: unknown) => error)
}

describe('按打开方式创建（M2-P3 设计 §3.1–§3.4）', () => {
  it.each(['read', 'edit'] as const)('链接策略装好后，只有编辑实例开放入口（%s）', async (access) => {
    const events = HYPERLINK_GUARDED_COMMANDS.map(({ id }) => ({
      id,
      type: id.includes('.operation.') ? CommandType.OPERATION : CommandType.COMMAND,
      params: { link: { payload: '/spaces' }, payload: { payload: '/spaces' } },
      cancel: false,
    }))
    fakeFacade((dispatch) => {
      for (const event of events)
        dispatch(event)
    })
    await createFailingAtWorkbook(access)
    expect(events.map(event => [event.id, event.cancel])).toEqual(events.map(event => [event.id, access === 'read']))
  })

  it('插件档案拿到打开方式（界面的配置按它组合）', async () => {
    fakeFacade()
    await createFailingAtWorkbook('read')
    expect(vi.mocked(sheetPluginEntries)).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ access: 'read' }))
  })

  it.each([
    ['edit', true],
    ['read', false],
  ] as const)('授权服务按打开方式回答（%s：编辑 %s，查看总是允许）', async (access, canEdit) => {
    const { recorded } = fakeFacade()
    await createFailingAtWorkbook(access)
    const view = new WorkbookViewPermission('unit-p3').subType
    // UnitAction.Edit = 1
    const request = { objectID: 'unit-p3', objectType: 1, unitID: 'unit-p3', actions: [1, view] } as Parameters<IAuthzIoService['allowed']>[0]
    await expect(recorded.authz?.allowed(request)).resolves.toEqual([{ action: 1, allowed: canEdit }, { action: view, allowed: true }])
  })

  it('只读：在创建工作簿之前装上只读守卫（防火墙与撤销、重做的拦截）；之后出错时随其他资源一并销毁', async () => {
    const { recorded, subscribed } = fakeFacade()
    const error = await createFailingAtWorkbook('read')
    expect(error).toBeInstanceOf(SheetEditorLoadError)
    expect((error as SheetEditorLoadError).reason).toBe('create-failed')
    // 入口、图片、明确链接输入、自动链接清洗与只读守卫；图片另在专属撤销/重做事件预检完整记录。
    expect(recorded.atCreateWorkbook).toMatchObject({ BeforeCommandExecute: 5, BeforeUndo: 2, BeforeRedo: 2 })
    expect(subscribed()).toBe(0)
    expect(FakeWorker.created[0]?.terminate).toHaveBeenCalledOnce()
  })

  it('能编辑：不装只读守卫，图片仍预检撤销与重做', async () => {
    const { recorded, subscribed } = fakeFacade()
    await createFailingAtWorkbook('edit')
    expect(vi.mocked(installReadOnlyGuard)).not.toHaveBeenCalled()
    expect(recorded.atCreateWorkbook).toMatchObject({ BeforeCommandExecute: 4, BeforeUndo: 1, BeforeRedo: 1 })
    expect(subscribed()).toBe(0)
  })
})

/** Facade 的命令事件（CommandExecuted 送出的样子） */
interface FakeCommandEvent {
  readonly id: string
  readonly type: CommandType
  readonly params?: unknown
  readonly options?: Readonly<Record<string, unknown>> | undefined
}

/**
 * 能走到就绪的假 Facade：createWorkbook 记下"创建工作簿"，给出 id 对得上的工作簿；生命周期由用例推进（reach），
 * 到 Rendered 时记下"渲染完成"。命令由用例派发（fire，送给 CommandExecuted 的订阅者：变更检测的跟踪器、探针）；
 * syncExecuteCommand 记下调用，并像 SDK 一样执行完就送出 CommandExecuted
 */
function steppingFacade(log: string[], unitId: string) {
  const listeners = new Map<string, Set<(event: never) => void>>()
  const workbook = { getId: () => unitId, isCellEditing: vi.fn(() => false), abortEditingAsync: vi.fn(async () => true) }
  const subscribers = <T>(name: string): ((event: T) => void)[] => [...(listeners.get(name) ?? [])] as ((event: T) => void)[]
  const fire = (event: FakeCommandEvent): void => {
    for (const listener of subscribers<FakeCommandEvent>('CommandExecuted'))
      listener(event)
  }
  const api = {
    Event: new Proxy({}, { get: (_target, name) => String(name) }),
    addEvent: (name: string, listener: (event: never) => void) => {
      const named = listeners.get(name) ?? new Set()
      listeners.set(name, named)
      named.add(listener)
      return { dispose: () => named.delete(listener) }
    },
    createWorkbook: () => {
      log.push('createWorkbook')
      return workbook
    },
    syncExecuteCommand: vi.fn((id: string, params?: object, options?: Readonly<Record<string, unknown>>) => {
      fire({ id, type: CommandType.MUTATION, params, options })
      return true
    }),
  }
  let created: Univer | undefined
  vi.spyOn(FUniver, 'newAPI').mockImplementation((univer) => {
    created = univer as Univer
    return api as unknown as FUniver
  })
  return {
    /** createWorkbook 给出的工作簿 */
    workbook,
    /** 编辑器创建的 Univer 实例（FUniver.newAPI 收到的） */
    univer(): Univer {
      if (created === undefined)
        throw new Error('编辑器还没有创建 Univer')
      return created
    },
    reach(stage: LifecycleStages): void {
      if (stage === LifecycleStages.Rendered)
        log.push('rendered')
      for (const listener of subscribers<{ stage: LifecycleStages }>('LifeCycleChanged'))
        listener({ stage })
    },
    /** SDK 执行了一条命令（送给 CommandExecuted 的订阅者） */
    fire,
    /** Facade 的一个事件（送给它的订阅者，例如单元格编辑的 SheetEditStarted） */
    emit: (name: string, event: object): void => {
      for (const listener of subscribers<object>(name))
        listener(event)
    },
    /** 编辑器经 Facade 同步执行的命令 */
    syncExecuteCommand: api.syncExecuteCommand,
  }
}

/** 记录调用顺序的只读守卫 */
function recordingGuard(log: string[]): ReadOnlyGuard {
  return {
    applyWorksheetPoints: () => log.push('applyWorksheetPoints'),
    applyRenderedGuards: () => log.push('applyRenderedGuards'),
    clearUndoStack: () => log.push('clearUndoStack'),
    dispose: () => log.push('dispose'),
  }
}

describe('只读时的编排（M2-P3 设计 §3.3，P3 审查 A3）', () => {
  it('名称查询只读 Facade、无捕获或命令；未知表、查询失败和销毁后均返回 undefined', async () => {
    const facade = steppingFacade([], 'unit-name')
    const byId = vi.fn((id: string) => id === 's' ? { getSheetName: (): string => '预算' } : null)
    Object.assign(facade.workbook, { getSheetBySheetId: byId })
    vi.mocked(sheetPluginEntries).mockReturnValue([])
    vi.mocked(installReadOnlyGuard).mockImplementationOnce(() => recordingGuard([]))
    const creating = createSheetEditor({ container: document.createElement('div'), snapshot: sheetSnapshotFor('unit-name'), access: 'read' })
    await reachReady(facade)
    const editor = await creating
    const capture = vi.spyOn(editor, 'capture')
    facade.syncExecuteCommand.mockClear()
    try {
      expect(editor.sheetName('s')).toBe('预算')
      expect(editor.sheetName('unknown')).toBeUndefined()
      byId.mockImplementationOnce(() => {
        throw new Error('retired')
      })
      expect(editor.sheetName('s')).toBeUndefined()
      byId.mockImplementationOnce(() => ({ getSheetName: () => null as unknown as string }))
      expect(editor.sheetName('s')).toBeUndefined()
      expect(capture).not.toHaveBeenCalled()
      expect(facade.syncExecuteCommand).not.toHaveBeenCalled()
      expect(editor.changeSeq()).toBe(0)
    }
    finally {
      await editor.dispose()
    }
    byId.mockClear()
    expect(editor.sheetName('s')).toBeUndefined()
    expect(byId).not.toHaveBeenCalled()
  })

  it('防火墙与变更检测拿到同一份判定的配置；创建工作簿之后设权限点；就绪时（渲染已经完成）装界面的处理、清空撤销栈', async () => {
    const log: string[] = []
    const facade = steppingFacade(log, 'unit-p3')
    vi.mocked(installReadOnlyGuard).mockImplementationOnce(() => {
      log.push('installReadOnlyGuard')
      return recordingGuard(log)
    })
    vi.mocked(sheetPluginEntries).mockReturnValue([])
    const creating = createSheetEditor({ container: document.createElement('div'), snapshot: sheetSnapshotFor('unit-p3'), access: 'read' })
    // 同步的部分：在创建工作簿之前装上守卫，创建之后设权限点
    expect(log).toEqual(['installReadOnlyGuard', 'createWorkbook', 'applyWorksheetPoints'])

    facade.reach(LifecycleStages.Ready)
    facade.reach(LifecycleStages.Rendered)
    await new Promise(resolve => setTimeout(resolve, 0))
    // Worker 还没回报：没有就绪，界面的处理与撤销栈都不动
    expect(log).toEqual(['installReadOnlyGuard', 'createWorkbook', 'applyWorksheetPoints', 'rendered'])
    FakeWorker.created[0]?.dispatchEvent(new MessageEvent('message', { data: imagePolicyReport(true) }))
    const editor = await creating
    expect(log).toEqual(['installReadOnlyGuard', 'createWorkbook', 'applyWorksheetPoints', 'rendered', 'applyRenderedGuards', 'clearUndoStack'])

    // 防火墙的条件与变更检测一致：两者拿到的是同一个配置对象（本文档的 unitId、排除名单）
    const guardConfig = vi.mocked(installReadOnlyGuard).mock.calls[0]?.[2]
    expect(guardConfig).toBe(vi.mocked(createChangeTracker).mock.calls[0]?.[2])
    expect(guardConfig).toEqual({ unitId: 'unit-p3', excludedMutationIds: CHANGE_DETECTION_EXCLUDED_MUTATIONS })

    await editor.dispose()
    expect(log.at(-1)).toBe('dispose')
  })
})

describe('链接的改写（M3-P3 设计 §3.6，DEF-021）', () => {
  it.each([
    ['edit', ['installEntryGuards', 'installImagePolicy', 'installLinkPolicy', 'createWorkbook']],
    ['read', ['installEntryGuards', 'installImagePolicy', 'installLinkPolicy', 'installReadOnlyGuard', 'createWorkbook', 'applyWorksheetPoints']],
  ] as const)('%s：在入口守卫之后、创建工作簿之前装上（打开过程中的写入也改写）；销毁时先于入口守卫卸下（入口守卫直到最后才退订）', async (access, beforeReady) => {
    const log: string[] = []
    const facade = steppingFacade(log, 'unit-p3')
    vi.mocked(installEntryGuards).mockImplementationOnce(() => {
      log.push('installEntryGuards')
      return { dispose: () => log.push('disposeEntryGuards') }
    })
    vi.mocked(installImagePolicy).mockImplementationOnce(() => {
      log.push('installImagePolicy')
      return { dispose: () => log.push('disposeImagePolicy'), prepareLegacyRemoval: () => undefined }
    })
    vi.mocked(installLinkPolicy).mockImplementationOnce(() => {
      log.push('installLinkPolicy')
      return { dispose: () => log.push('disposeLinkPolicy') }
    })
    if (access === 'read') {
      vi.mocked(installReadOnlyGuard).mockImplementationOnce(() => {
        log.push('installReadOnlyGuard')
        return recordingGuard(log)
      })
    }
    vi.mocked(sheetPluginEntries).mockReturnValue([])
    const creating = createSheetEditor({ container: document.createElement('div'), snapshot: sheetSnapshotFor('unit-p3'), access })
    expect(log).toEqual(beforeReady)
    expect(vi.mocked(installLinkPolicy)).toHaveBeenCalledOnce()
    await reachReady(facade)
    const editor = await creating
    await editor.dispose()
    expect(log.filter(step => step.startsWith('dispose') && step !== 'dispose')).toEqual(['disposeLinkPolicy', 'disposeImagePolicy', 'disposeEntryGuards'])
  })
})

describe('图片写入策略的拒绝走操作状态通道（M5R-M-10）', () => {
  it('rejected 变成“操作未完成”的编辑失败状态，不经图片显示失败通道；failed 仍报图片失败', async () => {
    const facade = steppingFacade([], 'unit-m10')
    vi.mocked(sheetPluginEntries).mockReturnValue([])
    const onImageFailure = vi.fn()
    const onImageOperation = vi.fn()
    const creating = createSheetEditor({ container: document.createElement('div'), snapshot: sheetSnapshotFor('unit-m10'), access: 'edit', onImageFailure, onImageOperation })
    const channels = vi.mocked(installImagePolicy).mock.calls.at(-1)?.[2]
    expect(channels).toBeDefined()
    channels!.rejected('write-limit')
    expect(onImageOperation).toHaveBeenCalledExactlyOnceWith({ kind: 'failed', operation: 'edit', reason: 'write-limit', completed: 0, total: 0 })
    expect(onImageFailure).not.toHaveBeenCalled()
    const failure = new Error('图片读取失败')
    channels!.failed(failure)
    expect(onImageFailure).toHaveBeenCalledExactlyOnceWith(failure)
    expect(onImageOperation).toHaveBeenCalledOnce()
    await reachReady(facade)
    const editor = await creating
    await editor.dispose()
  })
})

/** 走到就绪：推进生命周期、Worker 回报装好了 IMAGE() 的限制 */
async function reachReady(facade: Pick<ReturnType<typeof steppingFacade>, 'reach'>): Promise<void> {
  facade.reach(LifecycleStages.Ready)
  facade.reach(LifecycleStages.Rendered)
  await new Promise(resolve => setTimeout(resolve, 0))
  FakeWorker.created[0]?.dispatchEvent(new MessageEvent('message', { data: imagePolicyReport(true) }))
}

/** 编辑器的 Univer 里的语言服务：标识符取自依赖替换本身（internal-api 之外不直接引用 LocaleService，lint 拦着） */
function localeServiceOf(univer: Univer): { readonly t: (key: string) => string } {
  const identifier = disposalSafeLocaleOverride()[0]?.[0]
  if (identifier === undefined)
    throw new Error('依赖替换里没有语言服务')
  return injectorOf(univer).get(identifier) as { readonly t: (key: string) => string }
}

describe('表格编辑器页的输入策略（M6-P3 S2 spec §9，DEF-097：单元格编辑器与编辑栏里的输入法事件归一；S3 spec §6.3）', () => {
  async function open(access: EditorAccess): Promise<Awaited<ReturnType<typeof createSheetEditor>>> {
    const facade = steppingFacade([], 'unit-p3')
    vi.mocked(sheetPluginEntries).mockReturnValue([])
    const creating = createSheetEditor({ container: document.createElement('div'), snapshot: sheetSnapshotFor('unit-p3'), access })
    await reachReady(facade)
    return creating
  }

  it('编辑时：创建 Univer 之前装上（监听排在 SDK 的快捷键服务之前），给编辑器所在的窗口', async () => {
    const editor = await open('edit')
    try {
      expect(installSheetInputPolicy).toHaveBeenCalledExactlyOnceWith({ view: window })
      expect(createEditorUniver).toHaveBeenCalledOnce()
      expect(vi.mocked(installSheetInputPolicy).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(createEditorUniver).mock.invocationCallOrder[0] ?? 0)
    }
    finally {
      await editor.dispose()
    }
  })

  it('创建 Univer 抛错：当即撤掉，原样抛出；Worker 照样终止', async () => {
    const failure = new Error('创建 Univer 出错')
    vi.mocked(createEditorUniver).mockImplementationOnce(() => {
      throw failure
    })
    vi.mocked(sheetPluginEntries).mockReturnValue([])
    await expect(createSheetEditor({ container: document.createElement('div'), snapshot: sheetSnapshotFor('unit-p3'), access: 'edit' })).rejects.toBe(failure)
    expect(inputPolicy.dispose).toHaveBeenCalledOnce()
    expect(FakeWorker.created[0]?.terminate).toHaveBeenCalledOnce()
  })

  it('阅读时：不装（阅读时不能输入）', async () => {
    // 只读守卫换成记录调用的替身（步进的 Facade 没有真实的工作簿，同“只读时的编排”）
    vi.mocked(installReadOnlyGuard).mockImplementationOnce(() => recordingGuard([]))
    const editor = await open('read')
    try {
      expect(installSheetInputPolicy).not.toHaveBeenCalled()
    }
    finally {
      await editor.dispose()
    }
  })

  it('收尾输入（M6-P3 S10，S3 独立审查 I-1：编辑模式开始切换、页面挂上交互屏障之前）：交给输入策略的收尾；销毁之后什么也不做', async () => {
    const editor = await open('edit')
    try {
      editor.settleInput()
      expect(inputPolicy.settle).toHaveBeenCalledOnce()
    }
    finally {
      await editor.dispose()
    }
    editor.settleInput()
    expect(inputPolicy.settle).toHaveBeenCalledOnce()
  })

  it('收尾输入时，这次编辑由拼音打开、撤回之后里面什么也没有：放弃这次编辑，同按 Esc（M6-P5 S8，DEF-107）；里面有字的不放弃；放弃失败时上报，不抛出', async () => {
    const facade = steppingFacade([], 'unit-p3')
    vi.mocked(sheetPluginEntries).mockReturnValue([])
    const reported = vi.fn<(error: unknown) => void>()
    vi.stubGlobal('reportError', reported)
    const creating = createSheetEditor({ container: document.createElement('div'), snapshot: sheetSnapshotFor('unit-p3'), access: 'edit' })
    await reachReady(facade)
    const editor = await creating
    const abort = facade.workbook.abortEditingAsync
    const changing = (text: string): void => facade.emit('SheetEditChanging', { workbook: facade.workbook, value: { getData: () => ({ body: { dataStream: `${text}\r\n` } }) } })
    try {
      // 选中单元格、直接打拼音
      document.body.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
      facade.emit('SheetEditStarted', { workbook: facade.workbook, eventType: DeviceInputEventType.Keyboard, keycode: 0 })
      changing('ni')
      editor.settleInput()
      expect(abort, '里面有字').not.toHaveBeenCalled()
      // 撤回的是输入策略，SDK 据此去掉拼音；之后才判断
      inputPolicy.settle.mockImplementationOnce(() => changing(''))
      editor.settleInput()
      expect(abort).toHaveBeenCalledOnce()
      const failure = new Error('放弃时出错')
      abort.mockRejectedValueOnce(failure)
      editor.settleInput()
      await vi.waitFor(() => expect(reported).toHaveBeenCalledExactlyOnceWith(failure))
      facade.emit('SheetEditEnded', { workbook: facade.workbook, isConfirm: false })
      abort.mockClear()
      editor.settleInput()
      expect(abort, '已经关上').not.toHaveBeenCalled()
    }
    finally {
      await editor.dispose()
    }
  })

  it('收尾输入时取消还没做完的图片操作（M6-P4 S4）：切换里最后一次捕获之后才插进来的图片会悄悄丢掉；销毁之后不再取消', async () => {
    const editor = await open('edit')
    try {
      expect(imageRuntime.inputCancel).not.toHaveBeenCalled()
      editor.settleInput()
      expect(imageRuntime.inputCancel).toHaveBeenCalledOnce()
    }
    finally {
      await editor.dispose()
    }
    editor.settleInput()
    expect(imageRuntime.inputCancel).toHaveBeenCalledOnce()
  })

  it('收尾输入时关上还开着的裁剪框，照按回车那样写进去（DEF-113）：没有开着时 SDK 什么也不做；销毁之后不再执行', async () => {
    const facade = steppingFacade([], 'unit-p3')
    vi.mocked(sheetPluginEntries).mockReturnValue([])
    const creating = createSheetEditor({ container: document.createElement('div'), snapshot: sheetSnapshotFor('unit-p3'), access: 'edit' })
    await reachReady(facade)
    const editor = await creating
    const closed = (): unknown[] => facade.syncExecuteCommand.mock.calls.filter(([id]) => id === 'sheet.operation.close-image-crop')
    try {
      expect(closed()).toEqual([])
      editor.settleInput()
      expect(closed(), '没有写取消').toEqual([['sheet.operation.close-image-crop']])
    }
    finally {
      await editor.dispose()
    }
    editor.settleInput()
    expect(closed()).toHaveLength(1)
  })

  it('编辑时让裁剪框跟着图片走（DEF-115）：渲染完成之后才装，图片的数据改了、位置重新算过都管；随编辑器撤掉', async () => {
    const log: string[] = []
    vi.mocked(keepCropFrame).mockImplementationOnce(() => {
      log.push('keepCropFrame')
      return { dispose: () => log.push('dispose') }
    })
    const facade = steppingFacade(log, 'unit-p3')
    vi.mocked(sheetPluginEntries).mockReturnValue([])
    const creating = createSheetEditor({ container: document.createElement('div'), snapshot: sheetSnapshotFor('unit-p3'), access: 'edit' })
    await reachReady(facade)
    const editor = await creating
    expect(log).toEqual(['createWorkbook', 'rendered', 'keepCropFrame'])
    expect(keepCropFrame).toHaveBeenCalledExactlyOnceWith(facade.univer(), 'unit-p3', ['refreshTransform$', 'update$'])
    await editor.dispose()
    expect(log.at(-1)).toBe('dispose')
  })

  it('编辑时接管筛选着删行的命令（UR-098）：工作簿建好之后才装，随编辑器撤掉', async () => {
    const log: string[] = []
    vi.mocked(removeRowsAroundFiltered).mockImplementationOnce(() => {
      log.push('removeRowsAroundFiltered')
      return { dispose: () => log.push('dispose') }
    })
    const facade = steppingFacade(log, 'unit-p3')
    vi.mocked(sheetPluginEntries).mockReturnValue([])
    const creating = createSheetEditor({ container: document.createElement('div'), snapshot: sheetSnapshotFor('unit-p3'), access: 'edit' })
    await reachReady(facade)
    const editor = await creating
    expect(log).toEqual(['createWorkbook', 'rendered', 'removeRowsAroundFiltered'])
    expect(removeRowsAroundFiltered).toHaveBeenCalledExactlyOnceWith(facade.univer())
    await editor.dispose()
    expect(log.at(-1)).toBe('dispose')
  })

  it('阅读时收尾输入什么也不做（没有输入策略）', async () => {
    vi.mocked(installReadOnlyGuard).mockImplementationOnce(() => recordingGuard([]))
    const editor = await open('read')
    try {
      expect(() => editor.settleInput()).not.toThrow()
      expect(inputPolicy.settle).not.toHaveBeenCalled()
      expect(keepCropFrame, '也没有裁剪框').not.toHaveBeenCalled()
      expect(removeRowsAroundFiltered, '也不接管命令').not.toHaveBeenCalled()
    }
    finally {
      await editor.dispose()
    }
  })

  it('销毁时撤掉，先于 Univer 销毁（待发的 compositionend 先补发给还在的 SDK）', async () => {
    const editor = await open('edit')
    const univerDispose = vi.spyOn(Univer.prototype, 'dispose')
    expect(inputPolicy.dispose).not.toHaveBeenCalled()
    await editor.dispose()
    expect(inputPolicy.dispose).toHaveBeenCalledOnce()
    expect(inputPolicy.dispose.mock.invocationCallOrder[0]).toBeLessThan(univerDispose.mock.invocationCallOrder[0] ?? 0)
  })

  it('创建的过程中出错（创建工作簿时）：随其他资源一并撤掉', async () => {
    fakeFacade()
    expect(await createFailingAtWorkbook('edit')).toBeInstanceOf(SheetEditorLoadError)
    expect(installSheetInputPolicy).toHaveBeenCalledOnce()
    expect(inputPolicy.dispose).toHaveBeenCalledOnce()
  })
})

describe('销毁之后的语言服务（internal-api 的 disposalSafeLocaleOverride）', () => {
  // sheets-formula 的进度计时器在计算开始 1 秒后调用它（取"正在分析公式..."），编辑器销毁时不清（main 16f8a1d 的 CI 上的页面异常）
  const ANALYZING = 'sheets-formula.progress.analyzing'

  it('编辑器的 Univer 用的是销毁之后不抛错的语言服务：销毁之前照常翻译，销毁之后 t() 交回键本身', async () => {
    const facade = steppingFacade([], 'unit-l1')
    vi.mocked(sheetPluginEntries).mockReturnValue([])
    const creating = createSheetEditor({ container: document.createElement('div'), snapshot: sheetSnapshotFor('unit-l1'), access: 'edit' })
    await reachReady(facade)
    const editor = await creating
    const locale = localeServiceOf(facade.univer())
    expect(locale.t(ANALYZING)).toBe('正在分析公式...')
    await editor.dispose()
    expect(locale.t(ANALYZING)).toBe(ANALYZING)
  })
})

describe('模式切换一律重建（M3-P2 设计 §3.1、§3.3）', () => {
  const STATE = { sheetId: 'sheet-2', topLeft: { row: 40, column: 3 }, selection: undefined }

  it('容器上写着这一个编辑器的打开方式，销毁时去掉；创建失败时同样去掉', async () => {
    const container = document.createElement('div')
    const facade = steppingFacade([], 'unit-p2')
    vi.mocked(installReadOnlyGuard).mockImplementationOnce(() => recordingGuard([]))
    vi.mocked(sheetPluginEntries).mockReturnValue([])
    const creating = createSheetEditor({ container, snapshot: sheetSnapshotFor('unit-p2'), access: 'read' })
    expect(container.getAttribute(EDITOR_ACCESS_ATTRIBUTE)).toBe('read')
    await reachReady(facade)
    const editor = await creating
    expect(container.getAttribute(EDITOR_ACCESS_ATTRIBUTE)).toBe('read')
    await editor.dispose()
    expect(container.hasAttribute(EDITOR_ACCESS_ATTRIBUTE)).toBe(false)

    fakeFacade()
    const failing = document.createElement('div')
    await createSheetEditor({ container: failing, snapshot: sheetSnapshotFor('unit-p2'), access: 'edit' }).catch(() => undefined)
    expect(failing.hasAttribute(EDITOR_ACCESS_ATTRIBUTE)).toBe(false)
  })

  it('给了重建之前的视图状态：就绪之后（渲染完成）恢复到这个工作簿上，然后才返回', async () => {
    const log: string[] = []
    const facade = steppingFacade(log, 'unit-p2')
    vi.mocked(restoreViewState).mockImplementationOnce(() => {
      log.push('restoreViewState')
      return 'restored'
    })
    vi.mocked(sheetPluginEntries).mockReturnValue([])
    const creating = createSheetEditor({ container: document.createElement('div'), snapshot: sheetSnapshotFor('unit-p2'), access: 'edit', viewState: STATE })
    expect(log).toEqual(['createWorkbook'])
    await reachReady(facade)
    const editor = await creating
    expect(log).toEqual(['createWorkbook', 'rendered', 'restoreViewState'])
    expect(vi.mocked(restoreViewState)).toHaveBeenCalledExactlyOnceWith(facade.workbook, STATE)
    await editor.dispose()
  })

  it('没有给视图状态：不恢复（默认视图）', async () => {
    const facade = steppingFacade([], 'unit-p2')
    vi.mocked(sheetPluginEntries).mockReturnValue([])
    const creating = createSheetEditor({ container: document.createElement('div'), snapshot: sheetSnapshotFor('unit-p2'), access: 'edit' })
    await reachReady(facade)
    const editor = await creating
    expect(vi.mocked(restoreViewState)).not.toHaveBeenCalled()
    await editor.dispose()
  })

  it('viewState()：取这个工作簿现在的视图状态；销毁之后为 undefined', async () => {
    const facade = steppingFacade([], 'unit-p2')
    vi.mocked(sheetPluginEntries).mockReturnValue([])
    vi.mocked(readViewState).mockReturnValue(STATE)
    const creating = createSheetEditor({ container: document.createElement('div'), snapshot: sheetSnapshotFor('unit-p2'), access: 'edit' })
    await reachReady(facade)
    const editor = await creating
    expect(editor.viewState()).toEqual(STATE)
    expect(vi.mocked(readViewState)).toHaveBeenCalledExactlyOnceWith(facade.workbook)
    await editor.dispose()
    expect(editor.viewState()).toBeUndefined()
    expect(vi.mocked(readViewState)).toHaveBeenCalledOnce()
  })
})

describe('自动保存要的信号与强制全量重算（M3-P4 设计 §3.2、§3.4–§3.6、§3.10）', () => {
  it.each([
    [true, true],
    [false, false],
    [undefined, false],
  ] as const)('recalculate = %s：档案的上下文与收齐的跟踪器都拿到它（强制重算 = %s）', async (recalculate, forced) => {
    const facade = steppingFacade([], 'unit-p4')
    vi.mocked(sheetPluginEntries).mockReturnValue([])
    const creating = createSheetEditor({ container: document.createElement('div'), snapshot: sheetSnapshotFor('unit-p4'), access: 'edit', recalculate })
    await reachReady(facade)
    const editor = await creating
    expect(vi.mocked(sheetPluginEntries)).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ recalculate: forced }))
    expect(vi.mocked(createChangeTracker)).toHaveBeenCalledExactlyOnceWith(expect.anything(), expect.anything(), expect.anything(), { forcedRound: forced })
    // 档案里没有公式插件，触发命令不会来：要求了强制重算时一直不算收齐
    expect(editor.formulasSettled()).toBe(!forced)
    await editor.dispose()
  })

  it('组合输入：容器所在的页面上的组字（页头里的除外）；销毁之后不再算', async () => {
    const facade = steppingFacade([], 'unit-p4')
    vi.mocked(sheetPluginEntries).mockReturnValue([])
    const chrome = document.createElement('header')
    const field = document.createElement('input')
    chrome.append(field)
    const container = document.createElement('div')
    const input = document.createElement('textarea')
    container.append(input)
    document.body.append(chrome, container)
    const creating = createSheetEditor({ container, snapshot: sheetSnapshotFor('unit-p4'), access: 'edit', pageUi: chrome })
    await reachReady(facade)
    const editor = await creating
    const listener = vi.fn()
    editor.onCompositionChange(listener)
    field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    expect(editor.composing()).toBe(false)
    input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    expect(editor.composing()).toBe(true)
    expect(listener).toHaveBeenCalledOnce()
    await editor.dispose()
    expect(editor.composing()).toBe(false)
    input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
    expect(listener).toHaveBeenCalledOnce()
    chrome.remove()
    container.remove()
  })

  it('面板的防抖：没有面板开着时立即兑现；批注浮层开着时键入，等它的防抖到点', async () => {
    const facade = steppingFacade([], 'unit-p4')
    vi.mocked(sheetPluginEntries).mockReturnValue([])
    const container = document.createElement('div')
    document.body.append(container)
    const creating = createSheetEditor({ container, snapshot: sheetSnapshotFor('unit-p4'), access: 'edit' })
    await reachReady(facade)
    const editor = await creating
    await editor.settlePanels()
    const note = document.createElement('textarea')
    note.dataset.uComp = 'note-textarea'
    document.body.append(note)
    note.dispatchEvent(new InputEvent('input', { bubbles: true }))
    const started = performance.now()
    await editor.settlePanels()
    expect(performance.now() - started).toBeGreaterThanOrEqual(250)
    await editor.dispose()
    note.remove()
    container.remove()
  })

  it('还没写进模型的输入（Codex 评审 CX4）：单元格编辑器里的与面板防抖中的合成一个状态——各自开始与结束都通知，只是打开单元格编辑器是 open；销毁之后是 none', async () => {
    const facade = steppingFacade([], 'unit-cx4')
    vi.mocked(sheetPluginEntries).mockReturnValue([])
    const container = document.createElement('div')
    document.body.append(container)
    const creating = createSheetEditor({ container, snapshot: sheetSnapshotFor('unit-cx4'), access: 'edit' })
    await reachReady(facade)
    const editor = await creating
    const listener = vi.fn()
    editor.onUncommittedInputChange(listener)
    expect(editor.uncommittedInput()).toBe('none')
    // 单元格编辑器：键入字符开始编辑是 pending，按 Esc 放弃回到 none；只是打开（工作簿说正在编辑）是 open，不通知
    facade.emit('SheetEditStarted', { workbook: facade.workbook, eventType: DeviceInputEventType.Keyboard, keycode: KeyCode.A })
    expect(editor.uncommittedInput()).toBe('pending')
    facade.emit('SheetEditEnded', { workbook: facade.workbook, isConfirm: false })
    expect(editor.uncommittedInput()).toBe('none')
    expect(listener).toHaveBeenCalledTimes(2)
    facade.workbook.isCellEditing.mockReturnValue(true)
    expect(editor.uncommittedInput()).toBe('open')
    facade.workbook.isCellEditing.mockReturnValue(false)
    expect(listener).toHaveBeenCalledTimes(2)
    // 面板：批注浮层开着时键入是 pending，SDK 的防抖到点之后回到 none
    const note = document.createElement('textarea')
    note.dataset.uComp = 'note-textarea'
    document.body.append(note)
    note.dispatchEvent(new InputEvent('input', { bubbles: true }))
    expect(editor.uncommittedInput()).toBe('pending')
    expect(listener).toHaveBeenCalledTimes(3)
    await editor.settlePanels()
    expect(editor.uncommittedInput()).toBe('none')
    expect(listener).toHaveBeenCalledTimes(4)
    note.dispatchEvent(new InputEvent('input', { bubbles: true }))
    expect(editor.uncommittedInput()).toBe('pending')
    // 销毁之后一律是 none：工作簿这时还说正在编辑也不算（编辑器已经不在了）
    facade.workbook.isCellEditing.mockReturnValue(true)
    await editor.dispose()
    expect(editor.uncommittedInput()).toBe('none')
    note.remove()
    container.remove()
  })

  it('公式进度转交变更检测的真实信号，退订之后不再通知', async () => {
    const facade = steppingFacade([], 'unit-p4')
    vi.mocked(sheetPluginEntries).mockReturnValue([])
    const creating = createSheetEditor({ container: document.createElement('div'), snapshot: sheetSnapshotFor('unit-p4'), access: 'edit' })
    await reachReady(facade)
    const editor = await creating
    const progress = vi.fn()
    const unwatch = editor.onFormulaProgress(progress)
    facade.fire({ id: FORMULA_PROTOCOL.startMutationId, type: CommandType.MUTATION, params: {}, options: { onlyLocal: true } })
    expect(progress).toHaveBeenCalledOnce()
    expect(editor.formulasSettled()).toBe(false)
    unwatch()
    facade.fire({ id: FORMULA_PROTOCOL.notificationMutationId, type: CommandType.MUTATION, params: { functionsExecutedState: FORMULA_PROTOCOL.completedStates[1] }, options: { onlyLocal: true } })
    expect(progress).toHaveBeenCalledOnce()
    await editor.dispose()
    expect(editor.formulasSettled()).toBe(false)
  })
})

/**
 * 真实插件下的假 Facade：createWorkbook 用这个 Univer 建表格单元（档案的数据插件照常注册资源 hook、加载资源），
 * 记下"创建工作簿"；生命周期由用例推进（与 steppingFacade 相同）
 */
function realUnitFacade(log: string[]) {
  const lifecycle = new Set<(event: { stage: LifecycleStages }) => void>()
  vi.spyOn(FUniver, 'newAPI').mockImplementation(univer => ({
    Event: new Proxy({}, { get: (_target, name) => String(name) }),
    addEvent: (name: string, listener: (event: { stage: LifecycleStages }) => void) => {
      if (name === 'LifeCycleChanged')
        lifecycle.add(listener)
      return { dispose: () => lifecycle.delete(listener) }
    },
    createWorkbook: (data: object) => {
      log.push('createWorkbook')
      const unit = (univer as Univer).createUnit<object, UnitModel>(UniverInstanceType.UNIVER_SHEET, data)
      return { getId: () => unit.getUnitId() }
    },
  }) as unknown as FUniver)
  return {
    reach(stage: LifecycleStages): void {
      if (stage === LifecycleStages.Rendered)
        log.push('rendered')
      for (const listener of [...lifecycle])
        listener({ stage })
    },
  }
}

/** CSV 接线使用真实 Facade/命令；只补 jsdom 没有的渲染生命周期，并可送入公式进度事件。 */
function csvReadyFacade() {
  const createApi = FUniver.newAPI.bind(FUniver)
  const lifecycle = new Set<(event: { stage: LifecycleStages }) => void>()
  const commands = new Set<(event: FakeCommandEvent) => void>()
  vi.spyOn(FUniver, 'newAPI').mockImplementation((univer) => {
    const api = createApi(univer)
    const add = api.addEvent.bind(api)
    vi.spyOn(api, 'addEvent').mockImplementation((name, callback) => {
      if (name === api.Event.LifeCycleChanged) {
        const listener = (event: { stage: LifecycleStages }): void => {
          callback(event)
        }
        lifecycle.add(listener)
        return { dispose: () => lifecycle.delete(listener) }
      }
      const subscription = add(name, callback)
      if (name !== api.Event.CommandExecuted)
        return subscription
      const listener = (event: FakeCommandEvent): void => {
        callback(event as never)
      }
      commands.add(listener)
      return {
        dispose: () => {
          commands.delete(listener)
          subscription.dispose()
        },
      }
    })
    return api
  })
  return {
    reach: (stage: LifecycleStages): void => { lifecycle.forEach(listener => listener({ stage })) },
    fire: (event: FakeCommandEvent): void => { commands.forEach(listener => listener(event)) },
  }
}

describe('正式编辑器的 CSV 能力与生命周期', () => {
  async function create(access: EditorAccess) {
    // sheets-ui Facade 初始化需要真实 RenderManager；不启动 UI 插件或 canvas 渲染。
    vi.mocked(sheetPluginEntries).mockReturnValue([pluginEntry(UniverRenderEnginePlugin), ...dataPluginEntries()])
    // DOM 只读守卫的渲染部分由原只读故事负责；CSV 自己仍必须拒绝只读插入。
    if (access === 'read')
      vi.mocked(installReadOnlyGuard).mockImplementationOnce(() => recordingGuard([]))
    const facade = csvReadyFacade()
    const creating = createSheetEditor({ container: document.createElement('div'), snapshot: sheetSnapshotFor('csv-editor'), access })
    const [editor] = await Promise.all([creating, reachReady(facade)])
    try {
      expect(editor.openCheck).toEqual({ ok: true })
      // 此文件的 Worker 是受控替身；用原进度协议完成空模板的初始轮，不冒充真实 Worker 计算证据。
      facade.fire({ id: FORMULA_PROTOCOL.startMutationId, type: CommandType.MUTATION, params: {}, options: { onlyLocal: true } })
      facade.fire({ id: FORMULA_PROTOCOL.notificationMutationId, type: CommandType.MUTATION, params: { functionsExecutedState: FORMULA_PROTOCOL.completedStates[1] }, options: { onlyLocal: true } })
      expect(await editor.settleFormulas(2000)).toBe('settled')
    }
    catch (error) {
      await editor.dispose()
      throw error
    }
    return { editor, facade }
  }

  it.each(['read', 'edit'] as const)('%s 可读取，旧 csv 在 dispose 开始后不能读写', async (access) => {
    const { editor } = await create(access)
    try {
      expect(editor.csv.sheets()).toEqual([{ id: 'sheet-1', name: '工作表1', active: true }])
      expect(editor.csv.read('sheet-1')).toEqual([[{ text: '', kind: 'text' }]])
      if (access === 'read')
        expect(() => editor.csv.insert({ rows: [['no']], rowCount: 1, columnCount: 1 })).toThrow(new CsvOperationError('read-only'))
      const csv = editor.csv
      const retiring = editor.dispose()
      expect(() => csv.sheets()).toThrow(new CsvOperationError('unavailable'))
      expect(() => csv.read('sheet-1')).toThrow(new CsvOperationError('unavailable'))
      expect(() => csv.insert({ rows: [['late']], rowCount: 1, columnCount: 1 })).toThrow(new CsvOperationError('unavailable'))
      await retiring
    }
    finally {
      await editor.dispose()
    }
  })

  it('真实插表触发正式 onChange，capture 包含完整的显式类型内容', async () => {
    const { editor } = await create('edit')
    try {
      const changed = vi.fn()
      editor.onChange(changed)
      const before = editor.changeSeq()
      const id = editor.csv.insert({ rows: [['001', '12']], rowCount: 1, columnCount: 2 })
      expect(changed).toHaveBeenCalledOnce()
      expect(editor.changeSeq()).toBe(before + 1)
      expect(JSON.parse(editor.capture())).toMatchObject({
        sheetOrder: ['sheet-1', id],
        sheets: { [id]: { cellData: { 0: { 0: { v: '001', t: 1 }, 1: { v: 12, t: 2 } } } } },
      })
    }
    finally {
      await editor.dispose()
    }
  })

  it('公式进度实际接到 CSV 的就绪条件：正在计算拒绝，结束后可读', async () => {
    const { editor, facade } = await create('edit')
    try {
      facade.fire({ id: FORMULA_PROTOCOL.startMutationId, type: CommandType.MUTATION, params: {}, options: { onlyLocal: true } })
      expect(editor.formulasSettled()).toBe(false)
      expect(() => editor.csv.read('sheet-1')).toThrow(new CsvOperationError('formula-pending'))
      facade.fire({ id: FORMULA_PROTOCOL.notificationMutationId, type: CommandType.MUTATION, params: { functionsExecutedState: FORMULA_PROTOCOL.completedStates[1] }, options: { onlyLocal: true } })
      expect(editor.formulasSettled()).toBe(true)
      expect(editor.csv.read('sheet-1')).toEqual([[{ text: '', kind: 'text' }]])
    }
    finally {
      await editor.dispose()
    }
  })

  it('Worker 首错之后旧 CSV 能力不可再操作', async () => {
    const { editor } = await create('edit')
    try {
      const csv = editor.csv
      expect(csv.sheets()).toHaveLength(1)
      FakeWorker.created[0]?.dispatchEvent(new ErrorEvent('error', { message: 'worker failed' }))
      expect(editor.workerFailure()).toBeDefined()
      expect(() => csv.read('sheet-1')).toThrow(new CsvOperationError('unavailable'))
      expect(() => csv.insert({ rows: [['late']], rowCount: 1, columnCount: 1 })).toThrow(new CsvOperationError('unavailable'))
    }
    finally {
      await editor.dispose()
    }
  })
})

/** 真实的资源守卫（被 vi.mock 包了一层的那一个的原样） */
const { createResourceLoadGuard: realResourceGuard } = await vi.importActual<typeof import('./internal-api/common.ts')>('./internal-api/common.ts')

/** 记下打开自检取事实的时机的资源守卫：其余照常；readyHookNames 给出时，第二次取 hook 名换成它（就绪之后 hook 集合变了） */
function recordingResourceGuard(log: string[], readyHookNames?: readonly string[]): void {
  vi.mocked(createResourceLoadGuard).mockImplementationOnce(() => {
    const guard = realResourceGuard(UniverInstanceType.UNIVER_SHEET)
    let asked = 0
    return {
      ...guard,
      hookNames: () => {
        asked += 1
        log.push('hookNames')
        return asked > 1 && readyHookNames !== undefined ? readyHookNames : guard.hookNames()
      },
      captureResources: (unitId) => {
        log.push('captureResources')
        return guard.captureResources(unitId)
      },
    }
  })
}

describe('打开自检（M3-P4 设计 §3.11）：jsdom 里真实的 Univer core 与档案的数据插件', () => {
  beforeEach(() => {
    vi.mocked(sheetPluginEntries).mockReturnValue(dataPluginEntries())
  })

  it.each([
    ['edit', '模板', sheetSnapshotFor('unit-oc')],
    ['edit', '六项内容资源都非空的快照', snapshotWithResources('unit-oc')],
    ['read', '模板', sheetSnapshotFor('unit-oc')],
    ['read', '六项内容资源都非空的快照', snapshotWithResources('unit-oc')],
  ] as const)('%s：%s 的 openCheck 通过（无误报）', async (access, _name, snapshot) => {
    const facade = realUnitFacade([])
    if (access === 'read')
      vi.mocked(installReadOnlyGuard).mockImplementationOnce(() => recordingGuard([]))
    const creating = createSheetEditor({ container: document.createElement('div'), snapshot, access })
    await reachReady(facade)
    const editor = await creating
    expect(editor.openCheck).toEqual({ ok: true })
    await editor.dispose()
  })

  it('截断的筛选：openCheck 给出 parse-threw（SyntaxError）与 resource-emptied；编辑器照常返回（不是加载失败，能不能编辑由编辑器页决定）', async () => {
    const facade = realUnitFacade([])
    const filter = (JSON.parse(snapshotWithResources('unit-oc')) as { resources: { name: string, data: string }[] }).resources.find(item => item.name === 'SHEET_FILTER_PLUGIN')?.data ?? ''
    const creating = createSheetEditor({ container: document.createElement('div'), snapshot: snapshotWithResources('unit-oc', { SHEET_FILTER_PLUGIN: filter.slice(0, 30) }), access: 'edit' })
    await reachReady(facade)
    const editor = await creating
    expect(editor.openCheck).toEqual({ ok: false, failures: [
      { kind: 'parse-threw', resource: 'SHEET_FILTER_PLUGIN', error: 'SyntaxError' },
      { kind: 'resource-emptied', resource: 'SHEET_FILTER_PLUGIN' },
    ] })
    expect(() => editor.csv.sheets()).toThrow(new CsvOperationError('unavailable'))
    expect(() => editor.csv.insert({ rows: [['no']], rowCount: 1, columnCount: 1 })).toThrow(new CsvOperationError('unavailable'))
    await editor.dispose()
  })

  it('第一次核对在 createWorkbook 刚返回时（只读守卫设权限点之前），就绪之后再核对一次 hook 集合', async () => {
    const log: string[] = []
    const facade = realUnitFacade(log)
    recordingResourceGuard(log)
    vi.mocked(installReadOnlyGuard).mockImplementationOnce(() => recordingGuard(log))
    const creating = createSheetEditor({ container: document.createElement('div'), snapshot: sheetSnapshotFor('unit-oc'), access: 'read' })
    expect(log).toEqual(['createWorkbook', 'hookNames', 'captureResources', 'applyWorksheetPoints'])
    await reachReady(facade)
    const editor = await creating
    expect(log).toEqual(['createWorkbook', 'hookNames', 'captureResources', 'applyWorksheetPoints', 'rendered', 'applyRenderedGuards', 'clearUndoStack', 'hookNames'])
    expect(editor.openCheck).toEqual({ ok: true })
    await editor.dispose()
  })

  it('就绪之后 hook 集合少了一个：openCheck 带上 profile-missing-hook（再核对接在结果上）', async () => {
    const facade = realUnitFacade([])
    recordingResourceGuard([], profileResourceNames('sheet@1').filter(name => name !== 'SHEET_NOTE_PLUGIN'))
    const creating = createSheetEditor({ container: document.createElement('div'), snapshot: sheetSnapshotFor('unit-oc'), access: 'edit' })
    await reachReady(facade)
    const editor = await creating
    expect(editor.openCheck).toEqual({ ok: false, failures: [{ kind: 'profile-missing-hook', resource: 'SHEET_NOTE_PLUGIN' }] })
    await editor.dispose()
  })

  it('比较的"之前"一侧是载入的原样：SDK 改动交给 createWorkbook 的对象（这里在建出单元之后往里写进一项资源）不影响结果', async () => {
    const lifecycle = new Set<(event: { stage: LifecycleStages }) => void>()
    vi.spyOn(FUniver, 'newAPI').mockImplementation(univer => ({
      Event: new Proxy({}, { get: (_target, name) => String(name) }),
      addEvent: (name: string, listener: (event: { stage: LifecycleStages }) => void) => {
        if (name === 'LifeCycleChanged')
          lifecycle.add(listener)
        return { dispose: () => lifecycle.delete(listener) }
      },
      createWorkbook: (data: { resources: { name: string, data: string }[] }) => {
        const unit = (univer as Univer).createUnit<object, UnitModel>(UniverInstanceType.UNIVER_SHEET, data)
        const note = data.resources.find(item => item.name === 'SHEET_NOTE_PLUGIN')
        if (note !== undefined)
          note.data = '{"sheet-1":{"0":{"0":{"note":"SDK 写进来的"}}}}'
        return { getId: () => unit.getUnitId() }
      },
    }) as unknown as FUniver)
    const creating = createSheetEditor({ container: document.createElement('div'), snapshot: sheetSnapshotFor('unit-oc'), access: 'edit' })
    await reachReady({
      reach: (stage) => {
        for (const listener of [...lifecycle])
          listener({ stage })
      },
    })
    const editor = await creating
    expect(editor.openCheck).toEqual({ ok: true })
    await editor.dispose()
  })

  it('打开自检取不到事实（资源守卫没有生效）：按加载失败处理，已经创建的都销毁', async () => {
    realUnitFacade([])
    const failure = new Error('资源守卫没有生效')
    vi.mocked(createResourceLoadGuard).mockImplementationOnce(() => ({
      ...realResourceGuard(UniverInstanceType.UNIVER_SHEET),
      hookNames: () => {
        throw failure
      },
    }))
    const univerDispose = vi.spyOn(Univer.prototype, 'dispose')
    await expect(createSheetEditor({ container: document.createElement('div'), snapshot: sheetSnapshotFor('unit-oc'), access: 'edit' })).rejects.toBe(failure)
    expect(univerDispose).toHaveBeenCalledOnce()
    expect(FakeWorker.created[0]?.terminate).toHaveBeenCalledOnce()
  })
})

describe('公式 Worker 的完整生命周期（M4-P5 S1）', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
    history.replaceState(null, '', '/')
    delete window.__nerveEditorProbe
  })

  it('Worker 构造抛错：给出 create 原因，未创建 Univer，撤掉容器标记', async () => {
    const cause = new Error('系统拒绝创建 Worker')
    vi.stubGlobal('Worker', class {
      constructor() {
        throw cause
      }
    })
    const container = document.createElement('div')
    const createUniver = vi.spyOn(FUniver, 'newAPI')
    const error: unknown = await createSheetEditor({ container, snapshot: sheetSnapshotFor('unit-f5'), access: 'edit' }).catch((error: unknown) => error)
    expect(error).toMatchObject({ reason: 'worker-failed', failure: 'create', cause })
    expect(error).toBeInstanceOf(FormulaWorkerError)
    expect(createUniver).not.toHaveBeenCalled()
    expect(container.hasAttribute(EDITOR_ACCESS_ATTRIBUTE)).toBe(false)
  })

  it.each(['production', 'e2e'])('%s：显式主线程参数优先于 URL，完全不创建 Worker', async (mode) => {
    vi.stubEnv('MODE', mode)
    history.replaceState(null, '', '/documents/doc-1?formula=worker')
    const log: string[] = []
    const facade = steppingFacade(log, 'unit-f5')
    vi.mocked(sheetPluginEntries).mockReturnValue([])
    const creating = createSheetEditor({ container: document.createElement('div'), snapshot: sheetSnapshotFor('unit-f5'), access: 'edit', formulaMode: 'main-thread' })
    await vi.waitFor(() => expect(log).toEqual(['createWorkbook']))
    await reachReady(facade)
    const editor = await creating
    try {
      expect(FakeWorker.created).toHaveLength(0)
      expect(editor.formulaMode).toBe('main-thread')
      expect(vi.mocked(sheetPluginEntries)).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ formula: { kind: 'main-thread' } }))
      expect(editor.workerFailure()).toBeUndefined()
      const failed = vi.fn()
      const unwatch = editor.onWorkerFailure(failed)
      unwatch()
      expect(failed).not.toHaveBeenCalled()
    }
    finally {
      await editor.dispose()
    }
  })

  it.each(['error', 'messageerror'] as const)('已经返回编辑器后收到 %s：公式不算收齐，故障与进度订阅都通知一次', async (type) => {
    const facade = steppingFacade([], 'unit-f5')
    vi.mocked(sheetPluginEntries).mockReturnValue([])
    const creating = createSheetEditor({ container: document.createElement('div'), snapshot: sheetSnapshotFor('unit-f5'), access: 'edit' })
    await reachReady(facade)
    const editor = await creating
    try {
      expect(editor.formulasSettled()).toBe(true)
      const progress = vi.fn()
      const stopProgress = editor.onFormulaProgress(progress)
      const failure = vi.fn()
      editor.onWorkerFailure(failure)
      FakeWorker.created[0]?.dispatchEvent(new Event(type, { cancelable: true }))
      expect(editor.formulasSettled()).toBe(false)
      expect(await editor.settleFormulas(0)).toBe('timeout')
      expect(editor.formulaMode).toBe('worker')
      expect(editor.workerFailure()).toBe(`${type}-after-ready`)
      expect(progress).toHaveBeenCalledOnce()
      expect(failure).toHaveBeenCalledExactlyOnceWith(`${type}-after-ready`)
      const late = vi.fn()
      editor.onWorkerFailure(late)
      FakeWorker.created[0]?.dispatchEvent(new Event(type, { cancelable: true }))
      expect(late).not.toHaveBeenCalled()
      expect(progress).toHaveBeenCalledOnce()
      stopProgress()
    }
    finally {
      await editor.dispose()
    }
  })

  it('故障及进度订阅均可取消，不能靠销毁恰好清理来掩盖退订遗漏', async () => {
    const facade = steppingFacade([], 'unit-f5')
    vi.mocked(sheetPluginEntries).mockReturnValue([])
    const creating = createSheetEditor({ container: document.createElement('div'), snapshot: sheetSnapshotFor('unit-f5'), access: 'edit' })
    await reachReady(facade)
    const editor = await creating
    const failure = vi.fn()
    const progress = vi.fn()
    const stopFailure = editor.onWorkerFailure(failure)
    const stopProgress = editor.onFormulaProgress(progress)
    stopFailure()
    stopProgress()
    FakeWorker.created[0]?.dispatchEvent(new Event('error', { cancelable: true }))
    expect(editor.workerFailure()).toBe('error-after-ready')
    expect(failure).not.toHaveBeenCalled()
    expect(progress).not.toHaveBeenCalled()
    await editor.dispose()
  })

  it('正常销毁后旧 Worker 不能报告新的故障', async () => {
    const facade = steppingFacade([], 'unit-f5')
    vi.mocked(sheetPluginEntries).mockReturnValue([])
    const creating = createSheetEditor({ container: document.createElement('div'), snapshot: sheetSnapshotFor('unit-f5'), access: 'edit' })
    await reachReady(facade)
    const editor = await creating
    const failure = vi.fn()
    editor.onWorkerFailure(failure)
    await editor.dispose()
    FakeWorker.created[0]?.dispatchEvent(new Event('error', { cancelable: true }))
    expect(editor.workerFailure()).toBeUndefined()
    expect(failure).not.toHaveBeenCalled()
  })

  it('Worker 已握手但 create 返回前出错：失败并清理，不能交出健康实例', async () => {
    const facade = steppingFacade([], 'unit-f5')
    vi.mocked(sheetPluginEntries).mockReturnValue([])
    vi.mocked(restoreViewState).mockImplementationOnce(() => {
      FakeWorker.created[0]?.dispatchEvent(new Event('error', { cancelable: true }))
      return 'restored'
    })
    const container = document.createElement('div')
    const creating = createSheetEditor({ container, snapshot: sheetSnapshotFor('unit-f5'), access: 'edit', viewState: { sheetId: 'sheet-1', topLeft: { row: 0, column: 0 }, selection: undefined } }).then(async (editor) => {
      await editor.dispose()
      return { kind: 'unexpectedly-created' }
    }, (error: unknown) => error)
    await reachReady(facade)
    expect(await creating).toMatchObject({ failure: 'error-after-ready', reason: 'worker-failed' })
    expect(FakeWorker.created[0]?.terminate).toHaveBeenCalledOnce()
    expect(container.hasAttribute(EDITOR_ACCESS_ATTRIBUTE)).toBe(false)
  })

  it('Worker 握手后、主线程尚未渲染时出错：立即给出 Worker 原因，不能等成普通渲染超时', async () => {
    vi.useFakeTimers()
    steppingFacade([], 'unit-f5')
    vi.mocked(sheetPluginEntries).mockReturnValue([])
    let failure: unknown
    const creating = createSheetEditor({ container: document.createElement('div'), snapshot: sheetSnapshotFor('unit-f5'), access: 'edit' }).catch((error: unknown) => {
      failure = error
    })
    FakeWorker.created[0]?.dispatchEvent(new MessageEvent('message', { data: imagePolicyReport(true) }))
    FakeWorker.created[0]?.dispatchEvent(new Event('error', { cancelable: true }))
    await vi.advanceTimersByTimeAsync(0)
    try {
      expect(failure).toMatchObject({ reason: 'worker-failed', failure: 'error-after-ready' })
      expect(FakeWorker.created[0]?.terminate).toHaveBeenCalledOnce()
    }
    finally {
      await vi.advanceTimersByTimeAsync(20_000)
      await creating
    }
  })

  it('握手超时的结构化原因穿过挂载，20 秒后终止 Worker 并销毁实例', async () => {
    vi.useFakeTimers()
    const facade = steppingFacade([], 'unit-f5')
    vi.mocked(sheetPluginEntries).mockReturnValue([])
    const dispose = vi.spyOn(Univer.prototype, 'dispose')
    let failure: unknown
    const creating = createSheetEditor({ container: document.createElement('div'), snapshot: sheetSnapshotFor('unit-f5'), access: 'edit' }).catch((error: unknown) => {
      failure = error
    })
    facade.reach(LifecycleStages.Ready)
    facade.reach(LifecycleStages.Rendered)
    await vi.advanceTimersByTimeAsync(19_999)
    expect(failure).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1)
    await creating
    expect(failure).toMatchObject({ reason: 'worker-failed', failure: 'ready-timeout' })
    expect(dispose).toHaveBeenCalledOnce()
    expect(FakeWorker.created[0]?.terminate).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('Worker 已成功、主线程没有渲染：保持普通 ready-timeout，不错误选择 Worker 退路', async () => {
    vi.useFakeTimers()
    const facade = steppingFacade([], 'unit-f5')
    vi.mocked(sheetPluginEntries).mockReturnValue([])
    const creating = createSheetEditor({ container: document.createElement('div'), snapshot: sheetSnapshotFor('unit-f5'), access: 'edit' }).catch((error: unknown) => error)
    facade.reach(LifecycleStages.Ready)
    FakeWorker.created[0]?.dispatchEvent(new MessageEvent('message', { data: imagePolicyReport(true) }))
    await vi.advanceTimersByTimeAsync(20_000)
    const error = await creating
    expect(error).toMatchObject({ reason: 'ready-timeout' })
    expect(error).not.toBeInstanceOf(FormulaWorkerError)
  })

  it('主线程 IMAGE 安装失败仍是普通加载失败，不能被 Worker 退路掩盖', async () => {
    const facade = steppingFacade([], 'unit-f5')
    vi.mocked(sheetPluginEntries).mockReturnValue([])
    vi.mocked(installRestrictedImageFunction).mockResolvedValueOnce(false)
    const creating = createSheetEditor({ container: document.createElement('div'), snapshot: sheetSnapshotFor('unit-f5'), access: 'edit' }).catch((error: unknown) => error)
    await reachReady(facade)
    const error = await creating
    expect(error).toMatchObject({ reason: 'image-policy-failed' })
    expect(error).not.toBeInstanceOf(FormulaWorkerError)
  })

  it('插件同步抛错且 Worker 同时失败：原异常不被替换，也不遗留启动期限', async () => {
    vi.useFakeTimers()
    const original = new Error('插件注册失败')
    const entry = failingEntry(original)
    vi.mocked(sheetPluginEntries).mockReturnValue([{
      ...entry,
      register: () => {
        FakeWorker.created[0]?.dispatchEvent(new Event('error', { cancelable: true }))
        entry.register({} as Univer)
      },
    }])
    await expect(createSheetEditor({ container: document.createElement('div'), snapshot: sheetSnapshotFor('unit-f5'), access: 'edit' })).rejects.toBe(original)
    expect(FakeWorker.created[0]?.terminate).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('公式在哪里计算（M3-P4 设计 §3.14）', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    history.replaceState(null, '', '/')
    delete window.__nerveEditorProbe
  })

  it('不是测试构建（MODE 不是 e2e）：只有 Worker 模式，地址里带 formula=main 也照样建 Worker、等它回报', async () => {
    history.replaceState(null, '', '/documents/doc-1?formula=main')
    const facade = steppingFacade([], 'unit-f')
    vi.mocked(sheetPluginEntries).mockReturnValue([])
    const creating = createSheetEditor({ container: document.createElement('div'), snapshot: sheetSnapshotFor('unit-f'), access: 'edit' })
    expect(FakeWorker.created).toHaveLength(1)
    expect(vi.mocked(sheetPluginEntries)).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ formula: { kind: 'worker', worker: FakeWorker.created[0] } }))
    await reachReady(facade)
    const editor = await creating
    await editor.dispose()
    expect(FakeWorker.created[0]?.terminate).toHaveBeenCalledOnce()
  })

  it('测试构建、地址带 formula=main：以主线程模式创建——不建 Worker、不等 Worker 的回报，档案拿到 main-thread，探针报告它', async () => {
    vi.stubEnv('MODE', 'e2e')
    history.replaceState(null, '', '/documents/doc-1?formula=main')
    const log: string[] = []
    const facade = steppingFacade(log, 'unit-f')
    vi.mocked(sheetPluginEntries).mockReturnValue([])
    const creating = createSheetEditor({ container: document.createElement('div'), snapshot: sheetSnapshotFor('unit-f'), access: 'edit' })
    // 测试构建先载入开关的分块，再开始挂载
    await vi.waitFor(() => expect(log).toEqual(['createWorkbook']))
    expect(FakeWorker.created).toHaveLength(0)
    expect(vi.mocked(sheetPluginEntries)).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ formula: { kind: 'main-thread' } }))
    facade.reach(LifecycleStages.Ready)
    facade.reach(LifecycleStages.Rendered)
    const editor = await creating
    expect(window.__nerveEditorProbe?.formulaMode).toBe('main-thread')
    await editor.dispose()
  })

  it('测试构建、地址不带 formula：照常是 Worker 模式（探针报告 worker）', async () => {
    vi.stubEnv('MODE', 'e2e')
    history.replaceState(null, '', '/documents/doc-1')
    const log: string[] = []
    const facade = steppingFacade(log, 'unit-f')
    vi.mocked(sheetPluginEntries).mockReturnValue([])
    const creating = createSheetEditor({ container: document.createElement('div'), snapshot: sheetSnapshotFor('unit-f'), access: 'edit' })
    await vi.waitFor(() => expect(log).toEqual(['createWorkbook']))
    expect(FakeWorker.created).toHaveLength(1)
    await reachReady(facade)
    const editor = await creating
    expect(window.__nerveEditorProbe?.formulaMode).toBe('worker')
    await editor.dispose()
  })
})

describe('主线程模式下销毁之前停下正在算的一轮（M3-P4 设计 §3.14，S1 复核的 F2）', () => {
  const START: FakeCommandEvent = { id: FORMULA_PROTOCOL.startMutationId, type: CommandType.MUTATION, params: {}, options: { onlyLocal: true } }
  /** 计算中的进度通知：不是这一轮结束 */
  const PROGRESS: FakeCommandEvent = { id: FORMULA_PROTOCOL.notificationMutationId, type: CommandType.MUTATION, params: { stageInfo: { stage: 4 } }, options: { onlyLocal: true } }
  /** 这一轮结束的通知：被停下（completedStates 的第一项是 STOP_EXECUTION）、算完（第二项是 SUCCESS） */
  const STOPPED: FakeCommandEvent = { id: FORMULA_PROTOCOL.notificationMutationId, type: CommandType.MUTATION, params: { functionsExecutedState: FORMULA_PROTOCOL.completedStates[0] }, options: { onlyLocal: true } }
  const COMPLETED: FakeCommandEvent = { id: FORMULA_PROTOCOL.notificationMutationId, type: CommandType.MUTATION, params: { functionsExecutedState: FORMULA_PROTOCOL.completedStates[1] }, options: { onlyLocal: true } }

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
    history.replaceState(null, '', '/')
    delete window.__nerveEditorProbe
  })

  /** 主线程模式：测试构建、地址带 formula=main（testing/formula-mode.ts） */
  function chooseMainThread(): void {
    vi.stubEnv('MODE', 'e2e')
    history.replaceState(null, '', '/documents/doc-1?formula=main')
  }

  /** 以 mode 创建、走到就绪；之后才盯着 Univer 的销毁 */
  async function createdIn(mode: 'worker' | 'main-thread', identitySession?: SessionResponse) {
    if (mode === 'main-thread')
      chooseMainThread()
    const log: string[] = []
    const facade = steppingFacade(log, 'unit-s')
    vi.mocked(sheetPluginEntries).mockReturnValue([])
    const container = document.createElement('div')
    const imageListeners = new Set<() => void>()
    const imageAccess = {
      current: vi.fn(() => identitySession),
      subscribe: (listener: () => void) => {
        imageListeners.add(listener)
        return () => {
          imageListeners.delete(listener)
        }
      },
    }
    const creating = createSheetEditor({ container, snapshot: sheetSnapshotFor('unit-s'), access: 'edit', imageAccess })
    await vi.waitFor(() => expect(log).toEqual(['createWorkbook']))
    await reachReady(facade)
    const editor = await creating
    return { editor, facade, container, imageListeners, imageAccess, univerDispose: vi.spyOn(Univer.prototype, 'dispose') }
  }

  it('普通生产页面不带测试开关也安装图片输入，销毁释放同一实例', async () => {
    vi.stubEnv('MODE', 'production')
    history.replaceState(null, '', '/documents/doc-1')
    const { editor, container } = await createdIn('worker')
    try {
      expect(installSystemImageInput).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ container }))
      expect(createImageInputBridge).toHaveBeenCalledOnce()
      // 未取得身份时即使页面为编辑态也不能上传或导出；不能用测试模式放宽。
      const options = vi.mocked(createImageInputBridge).mock.calls[0]![2]
      expect(options.available('insert')).toBe(false)
      expect(options.available('copy')).toBe(false)
    }
    finally {
      await editor.dispose()
    }
    expect(imageRuntime.inputDispose).toHaveBeenCalledOnce()
    expect(imageRuntime.bridgeDispose).toHaveBeenCalledOnce()
  })

  it('正式输入绑定创建者：离线、许可暂停或换账号立即拒绝，原身份恢复才可再次操作', async () => {
    const original: SessionResponse = {
      user: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', username: 'image-owner', displayName: '测试者', systemRole: 'member' },
      personalSpace: { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', name: '测试空间' },
      csrfToken: 'test-only',
      features: { localDraftsEnabled: true },
    }
    const { editor, imageAccess } = await createdIn('worker', original)
    try {
      const { available } = vi.mocked(createImageInputBridge).mock.calls[0]![2]
      expect(available('insert')).toBe(true)
      expect(available('copy')).toBe(true)
      const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
      expect(available('insert')).toBe(false)
      expect(available('copy')).toBe(false)
      online.mockReturnValue(true)
      imageAccess.current.mockReturnValue(undefined)
      expect(available('insert')).toBe(false)
      imageAccess.current.mockReturnValue({ ...original, user: { ...original.user, id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' } })
      expect(available('copy')).toBe(false)
      imageAccess.current.mockReturnValue(original)
      expect(available('insert')).toBe(true)
    }
    finally {
      await editor.dispose()
    }
  })

  it('正式输入安装失败时回收桥接与编辑器，不交回半就绪实例', async () => {
    const failure = new Error('input installation failed')
    const univerDispose = vi.spyOn(Univer.prototype, 'dispose')
    vi.mocked(installSystemImageInput).mockImplementationOnce(() => {
      throw failure
    })
    await expect(createdIn('worker')).rejects.toBe(failure)
    expect(imageRuntime.bridgeDispose).toHaveBeenCalledOnce()
    expect(imageRuntime.inputDispose).not.toHaveBeenCalled()
    expect(univerDispose).toHaveBeenCalledOnce()
    expect(FakeWorker.created[0]?.terminate).toHaveBeenCalledOnce()
  })

  it('等待主线程公式退出之前已经退役图片实例和身份订阅', async () => {
    const { editor, facade, imageListeners, univerDispose } = await createdIn('main-thread')
    expect(imageListeners.size).toBe(1)
    facade.fire(START)
    const disposal = editor.dispose()
    try {
      expect(imageListeners.size).toBe(0)
      expect(imageRuntime.inputDispose).toHaveBeenCalledOnce()
      expect(imageRuntime.bridgeDispose).toHaveBeenCalledOnce()
      expect(univerDispose).not.toHaveBeenCalled()
    }
    finally {
      facade.fire(STOPPED)
      await disposal
    }
  })

  it('一轮在算：先同步执行停止的 mutation（onlyLocal），收到这一轮结束的通知之前不销毁（计算中的进度通知不算）；dispose 交回的 Promise 在销毁完时兑现，重复调用等的是同一次销毁', async () => {
    const { editor, facade, container, univerDispose } = await createdIn('main-thread')
    facade.fire(START)
    const disposal = editor.dispose()
    const again = editor.dispose()
    expect(facade.syncExecuteCommand).toHaveBeenCalledExactlyOnceWith(FORMULA_PROTOCOL.stopMutationId, {}, { onlyLocal: true })
    // 调用之后就不能再用了（等着销毁的这段时间里也是）
    expect(() => editor.capture()).toThrow('表格编辑器已经销毁')
    facade.fire(PROGRESS)
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(univerDispose).not.toHaveBeenCalled()
    expect(container.getAttribute(EDITOR_ACCESS_ATTRIBUTE)).toBe('edit')
    facade.fire(STOPPED)
    await disposal
    await again
    expect(univerDispose).toHaveBeenCalledOnce()
    expect(container.hasAttribute(EDITOR_ACCESS_ATTRIBUTE)).toBe(false)
  })

  it('没有在算（这一轮已经结束）：调用的这一刻就销毁完，不执行停止的 mutation', async () => {
    const { editor, facade, univerDispose } = await createdIn('main-thread')
    facade.fire(START)
    facade.fire(COMPLETED)
    const disposal = editor.dispose()
    expect(univerDispose).toHaveBeenCalledOnce()
    expect(facade.syncExecuteCommand).not.toHaveBeenCalled()
    await disposal
  })

  it('Worker 模式：一轮在算也照旧立即销毁（语法树的缓存在 Worker 里，随它终止），不执行停止的 mutation', async () => {
    const { editor, facade, univerDispose } = await createdIn('worker')
    facade.fire(START)
    const disposal = editor.dispose()
    expect(univerDispose).toHaveBeenCalledOnce()
    expect(FakeWorker.created[0]?.terminate).toHaveBeenCalledOnce()
    expect(facade.syncExecuteCommand).not.toHaveBeenCalled()
    await disposal
  })

  it('到了时限还没结束：照样销毁，报告页面错误（之后同一页里新建的编辑器，公式的结果可能不对）', async () => {
    const report = vi.fn()
    vi.stubGlobal('reportError', report)
    const { editor, facade, univerDispose } = await createdIn('main-thread')
    vi.useFakeTimers()
    facade.fire(START)
    const disposal = editor.dispose()
    await vi.advanceTimersByTimeAsync(ROUND_STOP_TIMEOUT_MS - 1)
    expect(univerDispose).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await disposal
    expect(univerDispose).toHaveBeenCalledOnce()
    expect(report).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: expect.stringContaining('没有停下') as unknown }))
  })

  it('创建的过程中出错时一轮在算：同样先停下、等它结束再销毁，然后抛出原来的错误', async () => {
    chooseMainThread()
    const log: string[] = []
    const facade = steppingFacade(log, 'unit-s')
    vi.mocked(sheetPluginEntries).mockReturnValue([])
    const failure = new Error('就绪之后的一步出错')
    vi.mocked(restoreViewState).mockImplementationOnce(() => {
      throw failure
    })
    const univerDispose = vi.spyOn(Univer.prototype, 'dispose')
    const creating = createSheetEditor({ container: document.createElement('div'), snapshot: sheetSnapshotFor('unit-s'), access: 'edit', viewState: { sheetId: 'sheet-1', topLeft: { row: 0, column: 0 }, selection: undefined } })
      .catch((error: unknown) => error)
    await vi.waitFor(() => expect(log).toEqual(['createWorkbook']))
    facade.fire(START)
    await reachReady(facade)
    await vi.waitFor(() => expect(facade.syncExecuteCommand).toHaveBeenCalledExactlyOnceWith(FORMULA_PROTOCOL.stopMutationId, {}, { onlyLocal: true }))
    expect(univerDispose).not.toHaveBeenCalled()
    facade.fire(STOPPED)
    expect(await creating).toBe(failure)
    expect(univerDispose).toHaveBeenCalledOnce()
  })
})
