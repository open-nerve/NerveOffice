import type { IDisposable, IDocumentData } from '@univerjs/core'
import type { MockInstance } from 'vitest'
// 文字文档编辑器（M6-P2 S3 spec §5）：jsdom 里真实的 Univer core 与 doc@1 的数据插件（Docs、Drawing、DocsDrawing、DocsHyperLink；
// 界面与查找替换在 jsdom 里起不来），另加渲染引擎：docs 的插入文字命令要取渲染管理服务（不启动界面，也不画）。
// Facade 是真的，只有生命周期由用例推进（jsdom 里不渲染，到不了 Rendered）。
// 核对：M0 样本以编辑、只读建出，打开自检、捕获与修改序号；表格专属的成员按固定值回答；损坏的资源给出打开自检的失败；
// 不合格的快照什么都不建；就绪超时与 dispose 都把已建的销毁干净
import type { CreateDocEditorOptions } from './doc-editor.ts'
import type { DocProfileContext } from './profile/doc-profile.ts'
import { canonicalContentText, DOC_TABLE_TOKENS, DOC_TEMPLATE } from '@nerve-office/contracts'
import { BuildTextUtils, CommandType, ErrorService, ICommandService, IConfigService, JSONX, LifecycleStages, LocalUndoRedoService, OBJECT_PERMISSION_CONFIG_KEY, TextX, Univer } from '@univerjs/core'
import { FUniver } from '@univerjs/core/facade'
import { DocContentInsertService, DocSelectionManagerService } from '@univerjs/docs'
import { FDocument, FDocumentPermission } from '@univerjs/docs/facade'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import M0_DOC_ALL from '../../../../packages/contracts/src/documents/testdata/m0-doc-all.json' with { type: 'json' }
import { installDocBlockHandle } from './doc-block-handle.ts'
import { installDocContent } from './doc-content.ts'
import { DocEditorLoadError } from './doc-editor-error.ts'
import { createDocEditor } from './doc-editor.ts'
import { installDocInputPolicy } from './doc-input/input-policy.ts'
import { replaceSelectionParams } from './doc-input/replace-selection.ts'
import { linksOf, withBodyLink, withExtraSectionBreak, withHeaderFooter, withHeaderLink, withTraditionalFlavor } from './doc-normalize.test-support.ts'
import { normalizeDocSnapshot } from './doc-normalize.ts'
import { installDocTables } from './doc-tables/table-policy.ts'
import { readDocViewState, restoreDocViewStateWhenReady } from './doc-view-state.ts'
import { createEditorUniver, EDITOR_ACCESS_ATTRIBUTE, READY_TIMEOUT_MS } from './editor-instance.ts'
import { docImageCropOpen, docLayoutFailed, keepCaretOnLateFind } from './internal-api/common-ui.ts'
import { injectorOf } from './internal-api/common.ts'
import { installDocEntryGuards } from './profile/doc-entry-guards.ts'
import { DOC_READ_ONLY_MESSAGE, DOC_UNSUPPORTED_MESSAGE } from './profile/doc-locale.ts'
import { docPluginEntries } from './profile/doc-profile.ts'
import { DOC_REDRAW_DRAWINGS_COMMAND, installDocTableGuards } from './profile/doc-table-guards.ts'
import { failuresOf } from './profile/open-check.ts'
import { installDocReadOnlyGuard } from './read-only/doc-read-only.ts'

vi.hoisted(() => {
  // jsdom 没有 Path2D：界面包在模块求值时可能创建它。这里不渲染
  globalThis.Path2D ??= class {} as unknown as typeof Path2D
})

/** jsdom 里只注册 doc@1 的数据插件与渲染引擎（按档案的顺序与配置，图片服务照常交给 Drawing） */
const DATA_PLUGINS = new Set(['DOCS_PLUGIN', 'UNIVER_RENDER_ENGINE_PLUGIN', 'UNIVER_DRAWING_PLUGIN', 'DOC_DRAWING_PLUGIN', 'DOC_HYPER_LINK_PLUGIN'])

vi.mock('./profile/doc-profile.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./profile/doc-profile.ts')>()
  return {
    ...actual,
    docPluginEntries: vi.fn((context: DocProfileContext) => actual.docPluginEntries(context).filter(entry => DATA_PLUGINS.has(entry.plugin.pluginName))),
  }
})
// 入口守卫与只读守卫照常装上（记下调用）：装的先后由用例按调用的先后核对（同表格编辑器的单元测试）
vi.mock('./profile/doc-entry-guards.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./profile/doc-entry-guards.ts')>()
  return { ...actual, installDocEntryGuards: vi.fn(actual.installDocEntryGuards) }
})
// 表格守卫（M6-P3 S4）同样照常装上、记下调用：核对装的先后与交给它的读法，判定本身在 profile/doc-table-guards.test.ts
vi.mock('./profile/doc-table-guards.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./profile/doc-table-guards.ts')>()
  return { ...actual, installDocTableGuards: vi.fn(actual.installDocTableGuards) }
})
vi.mock('./read-only/doc-read-only.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./read-only/doc-read-only.ts')>()
  return { ...actual, installDocReadOnlyGuard: vi.fn(actual.installDocReadOnlyGuard) }
})
// 视图状态照常读（记下调用）；等主视口排好再恢复的那一步换成记录调用的替身：jsdom 里没有界面插件，主视口永远排不好，
// 也没有 requestAnimationFrame。等与恢复本身在 doc-view-state.test.ts，这里核对何时交给它、交给它的是什么
vi.mock('./doc-view-state.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./doc-view-state.ts')>()
  return { ...actual, readDocViewState: vi.fn(actual.readDocViewState), restoreDocViewStateWhenReady: vi.fn(async () => 'restored' as const) }
})
// 内容进来的几条路（doc-content.ts，M6-P4：粘贴、链接、图片、拖放）接在界面插件登记的命令、菜单与剪贴板服务上，jsdom 里没有：
// 这里只核对编排（何时装、何时收尾与摘掉）与交给它的读法，接线本身在 doc-content.test.ts
const docContent = vi.hoisted(() => ({ rendered: vi.fn(), settle: vi.fn(), dispose: vi.fn() }))
vi.mock('./doc-content.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./doc-content.ts')>()
  return { ...actual, installDocContent: vi.fn(() => ({ rendered: docContent.rendered, settle: docContent.settle, dispose: docContent.dispose })) }
})
// 表格的行列命令（doc-tables/，M6-P4 S11）同样接在界面插件登记的命令上：这里只核对编排，命令本身在 doc-tables/table-policy.test.ts
const docTables = vi.hoisted(() => ({ dispose: vi.fn() }))
vi.mock('./doc-tables/table-policy.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./doc-tables/table-policy.ts')>()
  return { ...actual, installDocTables: vi.fn(() => docTables.dispose) }
})
// 把手菜单里的命令（doc-block-handle.ts，M6-P6）：同样只核对编排，命令落在哪里在它自己的测试里
const blockHandle = vi.hoisted(() => ({ dispose: vi.fn() }))
vi.mock('./doc-block-handle.ts', () => ({ installDocBlockHandle: vi.fn(() => blockHandle.dispose) }))
// 输入策略（doc-input/input-policy.ts，M6-P3 S2、S3）认的隐藏输入框随文档的渲染单元建立，jsdom 里没有界面插件：这里只核对编排（何时装、装给哪份文档
// 与哪个窗口、何时接上文档、何时摘）与接上的接口，装配本身在 input-policy.test.ts，归一在 ime-normalize.test.ts，接管在 slash-input.test.ts
const inputPolicy = vi.hoisted(() => ({ dispose: vi.fn(), connect: vi.fn(), settle: vi.fn() }))
vi.mock('./doc-input/input-policy.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./doc-input/input-policy.ts')>()
  return { ...actual, installDocInputPolicy: vi.fn(() => ({ dispose: inputPolicy.dispose, connect: inputPolicy.connect, settle: inputPolicy.settle })) }
})
// SDK 排不排得出来：jsdom 里没有界面插件，照常都不算排不出来；用例里换成排不出来。查找的结果回来得晚那一层（M6-P5 S1）接在查找插件的服务上，
// jsdom 里同样没有：这里核对编排与交给它的判断，接线本身在 internal-api/doc-find.test.ts
const lateFind = vi.hoisted(() => ({ dispose: vi.fn() }))
vi.mock('./internal-api/common-ui.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./internal-api/common-ui.ts')>()
  return { ...actual, docImageCropOpen: vi.fn(actual.docImageCropOpen), docLayoutFailed: vi.fn(actual.docLayoutFailed), keepCaretOnLateFind: vi.fn(() => lateFind) }
})
// 建 Univer 照常，只是记下调用（输入策略要装在它之前，S3 spec §6.2）
vi.mock('./editor-instance.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./editor-instance.ts')>()
  return { ...actual, createEditorUniver: vi.fn(actual.createEditorUniver) }
})

const SAMPLE = JSON.stringify(M0_DOC_ALL)

/**
 * 真的 Facade，只把生命周期的订阅换成由用例推进的（与表格编辑器的单元测试同一个写法）。api() 交回编辑器建的那一个 Facade，
 * 用例经它对文档执行公开的编辑
 */
function steppedLifecycle() {
  const createApi = FUniver.newAPI.bind(FUniver)
  const listeners = new Set<(event: { stage: LifecycleStages }) => void>()
  let created: FUniver | undefined
  let createdUniver: Univer | undefined
  /** 编辑器的 Facade 上的订阅（addEvent 的调用记录）：用例核对订阅的先后 */
  let subscriptions: MockInstance<FUniver['addEvent']> | undefined
  const newApi = vi.spyOn(FUniver, 'newAPI').mockImplementation((univer) => {
    if (univer instanceof Univer)
      createdUniver = univer
    const api = createApi(univer)
    const add = api.addEvent.bind(api)
    subscriptions = vi.spyOn(api, 'addEvent').mockImplementation((name, callback) => {
      if (name !== api.Event.LifeCycleChanged)
        return add(name, callback)
      const listener = (event: { stage: LifecycleStages }): void => {
        callback(event)
      }
      listeners.add(listener)
      return { dispose: () => listeners.delete(listener) }
    })
    created = api
    return api
  })
  return {
    newApi,
    reach(stage: LifecycleStages): void {
      for (const listener of [...listeners])
        listener({ stage })
    },
    api(): FUniver {
      if (created === undefined)
        throw new Error('编辑器还没有建 Facade')
      return created
    },
    /** 编辑器的 Facade 上的订阅记录 */
    subscriptions(): MockInstance<FUniver['addEvent']> {
      if (subscriptions === undefined)
        throw new Error('编辑器还没有建 Facade')
      return subscriptions
    },
    /** 编辑器建的 Univer：用例经它的注入器核对 SDK 的配置 */
    univer(): Univer {
      if (createdUniver === undefined)
        throw new Error('编辑器还没有建 Univer')
      return createdUniver
    },
  }
}

type Stepped = ReturnType<typeof steppedLifecycle>

async function open(access: 'edit' | 'read', snapshot = SAMPLE, options: Partial<CreateDocEditorOptions> = {}): Promise<{ readonly editor: Awaited<ReturnType<typeof createDocEditor>>, readonly container: HTMLElement, readonly facade: Stepped }> {
  const facade = steppedLifecycle()
  const container = document.createElement('div')
  const creating = createDocEditor({ ...options, container, snapshot, access })
  facade.reach(LifecycleStages.Ready)
  facade.reach(LifecycleStages.Rendered)
  return { editor: await creating, container, facade }
}

/** 浏览器的 reportError（jsdom 里没有）：编辑器把意外的错误交给它（视图状态的读写不让重建失败），用例核对没有报告 */
const reported = vi.fn()

beforeEach(() => {
  vi.stubGlobal('reportError', reported)
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  reported.mockClear()
  vi.mocked(installDocEntryGuards).mockClear()
  vi.mocked(installDocReadOnlyGuard).mockClear()
  vi.mocked(installDocTableGuards).mockClear()
  vi.mocked(installDocContent).mockClear()
  docContent.rendered.mockClear()
  docContent.settle.mockClear()
  docContent.dispose.mockClear()
  vi.mocked(installDocTables).mockClear()
  docTables.dispose.mockClear()
  vi.mocked(installDocBlockHandle).mockClear()
  blockHandle.dispose.mockClear()
  vi.mocked(installDocInputPolicy).mockClear()
  inputPolicy.dispose.mockClear()
  inputPolicy.connect.mockClear()
  inputPolicy.settle.mockClear()
  vi.mocked(createEditorUniver).mockClear()
  vi.mocked(docLayoutFailed).mockClear()
  vi.mocked(keepCaretOnLateFind).mockClear()
  lateFind.dispose.mockClear()
  vi.mocked(readDocViewState).mockClear()
  vi.mocked(restoreDocViewStateWhenReady).mockClear()
})

/** 一次调用的先后（vitest 记下的全局顺序） */
function orderOf(mock: { readonly mock: { readonly invocationCallOrder: readonly number[] } }, index = 0): number {
  const order = mock.mock.invocationCallOrder[index]
  if (order === undefined)
    throw new Error(`没有第 ${index + 1} 次调用`)
  return order
}

describe('文字文档编辑器：jsdom 里真实的 Univer 与 doc@1 的数据插件', () => {
  it('以编辑建出 M0 样本：unitId 一致、容器写着 edit；打开自检通过；捕获与载入的内容一致；打开之后序号是 0，经 Facade 插入文字之后加一并通知', async () => {
    const cleared = vi.spyOn(LocalUndoRedoService.prototype, 'clearUndoRedo')
    const { editor, container, facade } = await open('edit')
    try {
      expect(editor.unitId).toBe('m0-doc-all')
      expect(container.getAttribute(EDITOR_ACCESS_ATTRIBUTE)).toBe('edit')
      expect(editor.openCheck).toEqual({ ok: true })
      // 能编辑时不装只读守卫：文档可编辑，撤销栈不清
      expect(facade.api().getDocument('m0-doc-all')?.getPermission().canEdit()).toBe(true)
      expect(cleared.mock.calls).not.toContainEqual(['m0-doc-all'])
      expect(canonicalContentText(editor.capture(), 'doc@1')).toBe(canonicalContentText(SAMPLE, 'doc@1'))
      expect(editor.changeSeq()).toBe(0)

      const changed = vi.fn()
      editor.onChange(changed)
      expect(facade.api().getDocument('m0-doc-all')?.insertText(0, '新')).toBe(true)
      expect(editor.changeSeq()).toBe(1)
      expect(changed).toHaveBeenCalledOnce()
      expect((JSON.parse(editor.capture()) as { body: { dataStream: string } }).body.dataStream.startsWith('新')).toBe(true)
    }
    finally {
      await editor.dispose()
    }
  })

  it('以只读建出：容器写着 read，打开自检通过；整份文档只读（SDK 的权限点），就绪时清空本文档的撤销栈', async () => {
    const cleared = vi.spyOn(LocalUndoRedoService.prototype, 'clearUndoRedo')
    const { editor, container, facade } = await open('read')
    try {
      expect(container.getAttribute(EDITOR_ACCESS_ATTRIBUTE)).toBe('read')
      expect(editor.openCheck).toEqual({ ok: true })
      expect(editor.changeSeq()).toBe(0)
      expect(facade.api().getDocument('m0-doc-all')?.getPermission().canEdit()).toBe(false)
      expect(cleared.mock.calls).toContainEqual(['m0-doc-all'])
    }
    finally {
      await editor.dispose()
    }
  })

  it('只读：经 Facade 的修改无效——命令由 SDK 的只读拒绝，mutation 由防火墙先取消（排在 SDK 的执行前监听之前，SDK 不再报），撤销重做也取消；内容与序号不变', async () => {
    const denied = vi.spyOn(ErrorService.prototype, 'emitPermissionDenied')
    const { editor, facade } = await open('read')
    try {
      const api = facade.api()
      expect(api.getDocument('m0-doc-all')?.insertText(0, '新')).toBe(false)
      expect(denied).toHaveBeenCalledOnce()
      expect(api.syncExecuteCommand('doc.mutation.rich-text-editing', { unitId: 'm0-doc-all', actions: [], textRanges: [] })).toBe(false)
      expect(denied).toHaveBeenCalledOnce()
      await expect(api.undo()).resolves.toBe(false)
      await expect(api.redo()).resolves.toBe(false)
      expect(canonicalContentText(editor.capture(), 'doc@1')).toBe(canonicalContentText(SAMPLE, 'doc@1'))
      expect(editor.changeSeq()).toBe(0)
    }
    finally {
      await editor.dispose()
    }
  })

  it('只读：SDK 的权限命令执行之后仍可编辑——报 read-only-failed，已建的都销毁（Univer 销毁一次），容器的标记去掉', async () => {
    // Facade 的 setReadOnly 不看命令的结果：换成什么都不做，模拟 SDK 改了这条命令
    vi.spyOn(FDocumentPermission.prototype, 'setReadOnly').mockResolvedValue(undefined)
    const dispose = vi.spyOn(Univer.prototype, 'dispose')
    const facade = steppedLifecycle()
    const container = document.createElement('div')
    const creating = createDocEditor({ container, snapshot: SAMPLE, access: 'read' }).catch((reason: unknown) => reason)
    facade.reach(LifecycleStages.Ready)
    facade.reach(LifecycleStages.Rendered)
    const error = await creating
    expect(error).toBeInstanceOf(DocEditorLoadError)
    expect((error as DocEditorLoadError).reason).toBe('read-only-failed')
    expect(String((error as DocEditorLoadError).cause)).toContain('仍可编辑')
    expect(dispose).toHaveBeenCalledOnce()
    expect(container.hasAttribute(EDITOR_ACCESS_ATTRIBUTE)).toBe(false)
  })

  it('只读不配置 objectPermissionTypes：设为只读只改本地权限点，DOC_OBJECT_PERMISSION_PLUGIN 照旧（S5 spec §3 第 6 条）', async () => {
    const { editor, facade } = await open('read')
    try {
      expect(injectorOf(facade.univer()).get(IConfigService).getConfig(OBJECT_PERMISSION_CONFIG_KEY)).toBeUndefined()
      const resources = (JSON.parse(editor.capture()) as { resources: { name: string, data: string }[] }).resources
      expect(resources.find(resource => resource.name === 'DOC_OBJECT_PERMISSION_PLUGIN')?.data).toBe('[]')
    }
    finally {
      await editor.dispose()
    }
  })

  it('表格专属的成员按固定值回答（ADR-027 §4）；生命周期随 SDK 到 steady 并通知；jsdom 里没有主视口，视图状态是 undefined', async () => {
    const { editor, facade } = await open('edit')
    try {
      expect(editor.isCellEditing()).toBe(false)
      await expect(editor.commitCellEditing()).resolves.toBe(true)
      await expect(editor.settleFormulas(0)).resolves.toBe('settled')
      expect(editor.formulasSettled()).toBe(true)
      expect(editor.uncommittedInput()).toBe('none')
      await expect(editor.settlePanels()).resolves.toBeUndefined()
      const quiet = vi.fn()
      editor.onFormulaProgress(quiet)()
      editor.onUncommittedInputChange(quiet)()
      expect(editor.composing()).toBe(false)
      expect(editor.viewState()).toBeUndefined()

      expect(editor.lifecycle()).toBe('rendered')
      const stages = vi.fn()
      editor.onLifecycle(stages)
      facade.reach(LifecycleStages.Steady)
      expect(editor.lifecycle()).toBe('steady')
      expect(stages.mock.calls).toEqual([['steady']])
      expect(quiet).not.toHaveBeenCalled()
    }
    finally {
      await editor.dispose()
    }
  })

  it('链接资源被截断：打开自检给出失败，编辑器照常交回（不是加载失败，能不能编辑由编辑器页决定）', async () => {
    const damaged = structuredClone(M0_DOC_ALL)
    const link = damaged.resources.find(resource => resource.name === 'DOC_HYPER_LINK_PLUGIN')
    if (link === undefined)
      throw new Error('样本里没有链接资源')
    link.data = link.data.slice(0, 30)
    const { editor } = await open('edit', JSON.stringify(damaged))
    try {
      // 1.0.1 实测只有 parse-threw：载入失败之后链接 hook 的输出没有变空，所以没有 resource-emptied（表格截断的筛选两项都有）
      expect(editor.openCheck).toEqual({ ok: false, failures: [{ kind: 'parse-threw', resource: 'DOC_HYPER_LINK_PLUGIN', error: 'SyntaxError' }] })
    }
    finally {
      await editor.dispose()
    }
  })

  it('不合格的快照：报 snapshot-invalid，什么都不建（没有 Facade，容器上没有标记）', async () => {
    const facade = steppedLifecycle()
    const container = document.createElement('div')
    const error: unknown = await createDocEditor({ container, snapshot: JSON.stringify({ id: 'doc-1' }), access: 'edit' }).catch((reason: unknown) => reason)
    expect(error).toBeInstanceOf(DocEditorLoadError)
    expect((error as DocEditorLoadError).reason).toBe('snapshot-invalid')
    expect(facade.newApi).not.toHaveBeenCalled()
    expect(container.hasAttribute(EDITOR_ACCESS_ATTRIBUTE)).toBe(false)
  })

  it('到时限还没渲染完成：报 ready-timeout；已建的都销毁（Univer 销毁一次），容器的标记去掉', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const facade = steppedLifecycle()
    const dispose = vi.spyOn(Univer.prototype, 'dispose')
    const container = document.createElement('div')
    const creating = createDocEditor({ container, snapshot: SAMPLE, access: 'edit' }).catch((reason: unknown) => reason)
    facade.reach(LifecycleStages.Ready)
    await vi.advanceTimersByTimeAsync(READY_TIMEOUT_MS - 1)
    expect(container.getAttribute(EDITOR_ACCESS_ATTRIBUTE)).toBe('edit')
    await vi.advanceTimersByTimeAsync(1)
    const error = await creating
    expect(error).toBeInstanceOf(DocEditorLoadError)
    expect((error as DocEditorLoadError).reason).toBe('ready-timeout')
    expect(dispose).toHaveBeenCalledOnce()
    expect(container.hasAttribute(EDITOR_ACCESS_ATTRIBUTE)).toBe(false)
  })

  it('SDK 排不出这份文档（画面是空白，生命周期照样走到渲染完成）：报 layout-failed；已建的都销毁，容器的标记去掉', async () => {
    const dispose = vi.spyOn(Univer.prototype, 'dispose')
    vi.mocked(docLayoutFailed).mockReturnValueOnce(true)
    const facade = steppedLifecycle()
    const container = document.createElement('div')
    const creating = createDocEditor({ container, snapshot: SAMPLE, access: 'edit' }).catch((error: unknown) => error)
    facade.reach(LifecycleStages.Ready)
    facade.reach(LifecycleStages.Rendered)
    const error = await creating
    expect(error).toBeInstanceOf(DocEditorLoadError)
    expect((error as DocEditorLoadError).reason).toBe('layout-failed')
    expect(vi.mocked(docLayoutFailed).mock.calls).toEqual([[facade.univer(), M0_DOC_ALL.id]])
    expect(docContent.rendered).not.toHaveBeenCalled()
    expect(dispose).toHaveBeenCalledOnce()
    expect(container.hasAttribute(EDITOR_ACCESS_ATTRIBUTE)).toBe(false)
  })

  it('dispose 可以重复调用，等的是同一次销毁（Univer 只销毁一次）；销毁之后不能再捕获，容器的标记去掉', async () => {
    const { editor, container } = await open('edit')
    const dispose = vi.spyOn(Univer.prototype, 'dispose')
    await Promise.all([editor.dispose(), editor.dispose()])
    await editor.dispose()
    expect(dispose).toHaveBeenCalledOnce()
    expect(() => editor.capture()).toThrow('文字文档编辑器已经销毁')
    expect(container.hasAttribute(EDITOR_ACCESS_ATTRIBUTE)).toBe(false)
  })
})

describe('文字文档编辑器：守卫与粘贴的处理（M6-P2 S5 spec §3、§5、§6）', () => {
  it.each(['edit', 'read'] as const)('装的先后（access = %s）：入口守卫是创建文档之前的第一个执行前订阅者，只读守卫在它之后，内容进来的几条路在创建文档之后', async (access) => {
    const createDocument = vi.spyOn(FUniver.prototype, 'createDocument')
    const { editor, facade } = await open(access)
    try {
      const api = facade.api()
      const addEvent = facade.subscriptions()
      const beforeSubscriptions = addEvent.mock.calls
        .map((call, index) => ({ name: call[0], order: orderOf(addEvent, index) }))
        .filter(call => call.name === api.Event.BeforeCommandExecute)
      const entryGuard = orderOf(vi.mocked(installDocEntryGuards))
      const created = orderOf(createDocument)
      // 第一个执行前订阅发生在装入口守卫的那一次调用里，早于其他任何执行前订阅与创建文档
      expect(beforeSubscriptions[0]?.order).toBeGreaterThan(entryGuard)
      expect(beforeSubscriptions[0]?.order).toBeLessThan(created)
      if (access === 'read') {
        expect(beforeSubscriptions[0]?.order).toBeLessThan(orderOf(vi.mocked(installDocReadOnlyGuard)))
        expect(orderOf(vi.mocked(installDocReadOnlyGuard))).toBeLessThan(created)
      }
      else {
        expect(installDocReadOnlyGuard).not.toHaveBeenCalled()
      }
      expect(installDocContent).toHaveBeenCalledOnce()
      expect(orderOf(vi.mocked(installDocContent))).toBeGreaterThan(created)
      expect(vi.mocked(installDocEntryGuards).mock.calls[0]?.[1].access).toBe(access)
    }
    finally {
      await editor.dispose()
    }
  })

  it.each(['edit', 'read'] as const)('内容进来的几条路（M6-P4）：交给它打开方式、容器、现读的正文与快照、页面的许可与两个回调；销毁先于 Univer（%s）', async (access) => {
    const imageAccess = { current: () => undefined, subscribe: () => () => {} }
    const onImageOperation = vi.fn()
    const onImageOperationFailure = vi.fn()
    const { editor, container, facade } = await open(access, SAMPLE, { imageAccess, onImageOperation, onImageOperationFailure })
    const univerDispose = vi.spyOn(Univer.prototype, 'dispose')
    const shown = vi.spyOn(FUniver.prototype, 'showMessage').mockReturnThis()
    try {
      const [univer, api, options] = vi.mocked(installDocContent).mock.calls[0] ?? []
      expect(univer).toBe(facade.univer())
      expect(api).toBe(facade.api())
      expect(options).toMatchObject({ unitId: 'm0-doc-all', access, container, origin: location.origin, identity: imageAccess, changed: onImageOperation, failed: onImageOperationFailure })
      const document = facade.api().getDocument('m0-doc-all')
      const body = document?.getBody()
      expect(options?.body()).toBe(body)
      expect(options?.snapshot()).toBe(document?.getDocumentDataModel().getSnapshot())
      // 样本里“加粗”两个字是粗体：在它们中间键入的字也是，另带 SDK 的默认颜色
      expect(options?.typingStyle((body?.dataStream.indexOf('加粗') ?? 0) + 1)).toMatchObject({ bl: 1, cl: { rgb: expect.any(String) as string } })
      expect(options?.io.upload).toBeTypeOf('function')
      expect(options?.composition.composing()).toBe(false)
      const select = vi.spyOn(FDocument.prototype, 'setSelection').mockReturnThis()
      options?.placeCaret(3)
      expect(select).toHaveBeenCalledExactlyOnceWith(3, 3)
      options?.notify('说明')
      expect(shown.mock.calls).toEqual([[{ content: '说明' }]])
      expect(docContent.dispose).not.toHaveBeenCalled()
    }
    finally {
      await editor.dispose()
    }
    expect(docContent.dispose).toHaveBeenCalledOnce()
    expect(orderOf(docContent.dispose)).toBeLessThan(orderOf(univerDispose))
  })

  it.each(['edit', 'read'] as const)('查找的结果回来得晚（M6-P5 S1，DEF-106）：建好文档之后装上，销毁先于 Univer；焦点在这份文档的隐藏输入框里，才算已经回到正文（%s）', async (access) => {
    const createDocument = vi.spyOn(FUniver.prototype, 'createDocument')
    const { editor, container, facade } = await open(access)
    const univerDispose = vi.spyOn(Univer.prototype, 'dispose')
    document.body.append(container)
    try {
      expect(orderOf(vi.mocked(keepCaretOnLateFind))).toBeGreaterThan(orderOf(createDocument))
      const [univer, inBody] = vi.mocked(keepCaretOnLateFind).mock.calls[0] ?? []
      expect(univer).toBe(facade.univer())
      const hiddenInput = (unitId: string): HTMLElement => {
        const element = document.createElement('div')
        element.id = `__editor_${unitId}`
        element.dataset.uComp = 'editor'
        element.tabIndex = -1
        return element
      }
      const input = hiddenInput('m0-doc-all')
      const another = hiddenInput('another')
      const find = document.createElement('input')
      container.append(input, another, find)
      expect(inBody?.(), '焦点不在任何地方').toBe(false)
      for (const [element, expected] of [[input, true], [find, false], [another, false]] as const) {
        element.focus()
        expect(document.activeElement).toBe(element)
        expect(inBody?.(), element.outerHTML).toBe(expected)
      }
      expect(lateFind.dispose).not.toHaveBeenCalled()
    }
    finally {
      await editor.dispose()
      container.remove()
    }
    expect(lateFind.dispose).toHaveBeenCalledOnce()
    expect(orderOf(lateFind.dispose)).toBeLessThan(orderOf(univerDispose))
  })

  it.each(['edit', 'read'] as const)('SDK 的界面渲染完成时才登记菜单、订阅图片的通知（M6-P6）：渲染完成之后告诉内容那一块，一次（%s）', async (access) => {
    const facade = steppedLifecycle()
    const creating = createDocEditor({ container: document.createElement('div'), snapshot: SAMPLE, access })
    facade.reach(LifecycleStages.Ready)
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(installDocContent, '前提：装上了').toHaveBeenCalledOnce()
    expect(docContent.rendered, '还没有渲染完成').not.toHaveBeenCalled()
    facade.reach(LifecycleStages.Rendered)
    const editor = await creating
    expect(docContent.rendered).toHaveBeenCalledOnce()
    await editor.dispose()
  })

  it('表格的行列命令（M6-P4 S11）：编辑时在创建文档之后接管，交给它现读的快照与设选区的办法；销毁时撤掉，先于 Univer', async () => {
    const createDocument = vi.spyOn(FUniver.prototype, 'createDocument')
    const { editor, facade } = await open('edit')
    const univerDispose = vi.spyOn(Univer.prototype, 'dispose')
    try {
      expect(installDocTables).toHaveBeenCalledOnce()
      expect(orderOf(vi.mocked(installDocTables))).toBeGreaterThan(orderOf(createDocument))
      const [univer, api, options] = vi.mocked(installDocTables).mock.calls[0] ?? []
      expect(univer).toBe(facade.univer())
      expect(api).toBe(facade.api())
      expect(options?.unitId).toBe('m0-doc-all')
      expect(options?.snapshot()).toBe(facade.api().getDocument('m0-doc-all')?.getDocumentDataModel().getSnapshot())
      const select = vi.spyOn(FDocument.prototype, 'setSelection').mockReturnThis()
      options?.select(3, 5)
      expect(select).toHaveBeenCalledExactlyOnceWith(3, 5)
      expect(docTables.dispose).not.toHaveBeenCalled()
    }
    finally {
      await editor.dispose()
    }
    expect(docTables.dispose).toHaveBeenCalledOnce()
    expect(orderOf(docTables.dispose)).toBeLessThan(orderOf(univerDispose))
  })

  it('把手菜单里的命令（M6-P6）：编辑时在创建文档之后装给这份文档；销毁时撤掉，先于 Univer', async () => {
    const createDocument = vi.spyOn(FUniver.prototype, 'createDocument')
    const { editor, facade } = await open('edit')
    const univerDispose = vi.spyOn(Univer.prototype, 'dispose')
    try {
      expect(installDocBlockHandle).toHaveBeenCalledExactlyOnceWith(facade.univer(), facade.api(), { unitId: 'm0-doc-all', body: expect.any(Function) as unknown })
      expect(orderOf(vi.mocked(installDocBlockHandle))).toBeGreaterThan(orderOf(createDocument))
      expect(blockHandle.dispose).not.toHaveBeenCalled()
    }
    finally {
      await editor.dispose()
    }
    expect(blockHandle.dispose).toHaveBeenCalledOnce()
    expect(orderOf(blockHandle.dispose)).toBeLessThan(orderOf(univerDispose))
  })

  it('阅读时不接管表格的行列命令，也不管把手', async () => {
    const { editor } = await open('read')
    await editor.dispose()
    expect(installDocTables).not.toHaveBeenCalled()
    expect(installDocBlockHandle).not.toHaveBeenCalled()
  })

  // 接管要改 SDK 登记的命令与菜单，插件不在就没有，接管会抛错：文档打不开，用户看不到“没有完整载入、已阻止编辑”的说明（A17，open-check.spec.ts）
  it.each(['DOC_HYPER_LINK_PLUGIN', 'DOC_DRAWING_PLUGIN'] as const)('缺了插件时照常打开、由打开自检报出；内容进来的几条路知道它没有注册（%s）', async (missing) => {
    const entries = vi.mocked(docPluginEntries).getMockImplementation()
    vi.mocked(docPluginEntries).mockImplementationOnce(context => (entries?.(context) ?? []).filter(entry => entry.plugin.pluginName !== missing))
    const { editor } = await open('edit')
    try {
      expect(failuresOf(editor.openCheck)).toContainEqual({ kind: 'profile-missing-hook', resource: missing })
      const registered = vi.mocked(installDocContent).mock.calls[0]?.[2].registered
      expect((['DOC_HYPER_LINK_PLUGIN', 'DOC_DRAWING_PLUGIN'] as const).filter(resource => registered?.(resource) === false)).toEqual([missing])
    }
    finally {
      await editor.dispose()
    }
  })

  it('能编辑：守卫的命令在执行前取消，经 Facade 的提示说明不支持；内容与序号不变', async () => {
    const shown = vi.spyOn(FUniver.prototype, 'showMessage').mockImplementation(function (this: FUniver) {
      return this
    })
    const { editor, facade } = await open('edit')
    try {
      await expect(facade.api().executeCommand('doc.command.insert-section-break', { unitId: 'm0-doc-all' })).resolves.toBe(false)
      expect(shown.mock.calls).toEqual([[{ content: DOC_UNSUPPORTED_MESSAGE }]])
      expect(canonicalContentText(editor.capture(), 'doc@1')).toBe(canonicalContentText(SAMPLE, 'doc@1'))
      expect(editor.changeSeq()).toBe(0)
    }
    finally {
      await editor.dispose()
    }
  })

  it('只读：守卫的命令由入口守卫先取消，说只读的说法，SDK 不再报', async () => {
    const shown = vi.spyOn(FUniver.prototype, 'showMessage').mockImplementation(function (this: FUniver) {
      return this
    })
    const denied = vi.spyOn(ErrorService.prototype, 'emitPermissionDenied')
    const { editor, facade } = await open('read')
    try {
      await expect(facade.api().executeCommand('doc.command.insert-section-break', { unitId: 'm0-doc-all' })).resolves.toBe(false)
      expect(shown.mock.calls).toEqual([[{ content: DOC_READ_ONLY_MESSAGE }]])
      expect(denied).not.toHaveBeenCalled()
    }
    finally {
      await editor.dispose()
    }
  })

  it('编辑时装表格守卫（M6-P3 S4 spec §4.3）：紧接着入口守卫，是第二个执行前订阅者，早于创建文档；销毁时退订', async () => {
    const createDocument = vi.spyOn(FUniver.prototype, 'createDocument')
    const { editor, facade } = await open('edit')
    const api = facade.api()
    const addEvent = facade.subscriptions()
    const beforeSubscriptions = addEvent.mock.calls
      .map((call, index) => ({ name: call[0], order: orderOf(addEvent, index) }))
      .filter(call => call.name === api.Event.BeforeCommandExecute)
    const tableGuards = orderOf(vi.mocked(installDocTableGuards))
    expect(installDocTableGuards).toHaveBeenCalledOnce()
    expect(vi.mocked(installDocTableGuards).mock.calls[0]?.[0]).toBe(api)
    expect(beforeSubscriptions[0]?.order).toBeLessThan(tableGuards)
    expect(beforeSubscriptions[1]?.order).toBeGreaterThan(tableGuards)
    expect(beforeSubscriptions[1]?.order).toBeLessThan(orderOf(createDocument))
    const installed = vi.mocked(installDocTableGuards).mock.results[0]?.value as IDisposable
    const dispose = vi.spyOn(installed, 'dispose')
    await editor.dispose()
    expect(dispose).toHaveBeenCalledOnce()
  })

  it('只读时不装表格守卫', async () => {
    const { editor } = await open('read')
    expect(installDocTableGuards).not.toHaveBeenCalled()
    await editor.dispose()
  })

  it('表格守卫判定时现读这份文档：正文、正文里的主选区、段落菜单设下的插入位置（只看不取，清掉之后没有）、图片的裁剪框；说明经 Facade 的提示', async () => {
    const shown = vi.spyOn(FUniver.prototype, 'showMessage').mockImplementation(function (this: FUniver) {
      return this
    })
    const { editor, facade } = await open('edit')
    try {
      const options = vi.mocked(installDocTableGuards).mock.calls[0]?.[1]
      expect(options?.unitId).toBe('m0-doc-all')
      expect(options?.body()?.dataStream).toBe((JSON.parse(editor.capture()) as IDocumentData).body?.dataStream)
      vi.spyOn(DocSelectionManagerService.prototype, 'getTextRanges').mockReturnValue([{ startOffset: 4, endOffset: 4, collapsed: true, isActive: true, segmentId: '' }] as never)
      expect(options?.selectionStart()).toBe(4)
      injectorOf(facade.univer()).get(DocContentInsertService).setInsertRange({ unitId: 'm0-doc-all', startOffset: 7, endOffset: 7, segmentId: '' })
      expect(options?.insertPosition.peek()).toEqual({ start: 7, segmentId: '' })
      expect(options?.insertPosition.peek()).toEqual({ start: 7, segmentId: '' })
      options?.insertPosition.clear()
      expect(options?.insertPosition.peek()).toBeUndefined()
      expect(options?.cropping('a')).toBe(false)
      vi.mocked(docImageCropOpen).mockReturnValueOnce(true)
      expect(options?.cropping('a')).toBe(true)
      expect(docImageCropOpen).toHaveBeenLastCalledWith(facade.univer(), 'm0-doc-all', ['a'])
      options?.notify('说明')
      expect(shown.mock.calls).toEqual([[{ content: '说明' }]])
    }
    finally {
      await editor.dispose()
    }
  })

  it('表格前后的段落（M6-P4 S2 spec §3）：真实的 SDK 执行变更，表格之前的段落结尾被删掉时当即补上', async () => {
    const { editor, facade } = await open('edit')
    const bodyNow = (): NonNullable<IDocumentData['body']> => (JSON.parse(editor.capture()) as Required<IDocumentData>).body
    try {
      const before = bodyNow()
      const table = before.dataStream.indexOf(DOC_TABLE_TOKENS.tableStart)
      expect(before.dataStream.charAt(table - 1), '前提：表格之前是段落结尾').toBe('\r')
      const textX = new TextX()
      textX.push(...BuildTextUtils.selection.delete([{ startOffset: table - 2, endOffset: table, collapsed: false }], before, 0, null, true))
      await facade.api().executeCommand('doc.mutation.rich-text-editing', {
        unitId: 'm0-doc-all',
        actions: JSONX.getInstance().editOp(textX.serialize(), ['body']),
        textRanges: [{ startOffset: table - 2, endOffset: table - 2, collapsed: true }],
      })
      const after = bodyNow()
      expect(after.dataStream).toBe(`${before.dataStream.slice(0, table - 2)}\r${before.dataStream.slice(table)}`)
      // 撤销一步还原由 doc-table-paragraph-guard.test.ts 与 E2E 核对（jsdom 里 SDK 没有登记撤销命令）
      expect(after.paragraphs?.some(paragraph => paragraph.startIndex === table - 2)).toBe(true)
    }
    finally {
      await editor.dispose()
    }
  })

  it.each(['edit', 'read'] as const)('浮动图片旁边的删除键（M6-P4 S2 spec §4）：删除命令执行之前，光标已经挪到锚点的另一边；只读时不挪（%s）', async (access) => {
    const placed: number[] = []
    vi.spyOn(FDocument.prototype, 'setSelection').mockImplementation((start) => {
      placed.push(start)
    })
    const { editor, facade } = await open(access)
    try {
      const { body, drawings } = JSON.parse(editor.capture()) as IDocumentData
      const anchor = body?.customBlocks?.find(block => drawings?.[block.blockId]?.layoutType !== 0)?.startIndex
      if (anchor === undefined)
        throw new Error('样本里没有浮动图片')
      vi.spyOn(DocSelectionManagerService.prototype, 'getTextRanges').mockReturnValue([{ startOffset: anchor, endOffset: anchor, collapsed: true, isActive: true, segmentId: '' }] as never)
      placed.length = 0
      // jsdom 里没有注册 docs-ui：删除命令用替身，看它执行时光标挪过了没有
      const seen: number[][] = []
      const registration = injectorOf(facade.univer()).get(ICommandService).registerCommand({
        id: 'doc.command.delete-right',
        type: CommandType.COMMAND,
        handler: () => {
          seen.push([...placed])
          return true
        },
      })
      await facade.api().executeCommand('doc.command.delete-right')
      registration.dispose()
      expect(seen).toEqual(access === 'edit' ? [[anchor + 1]] : [[]])
    }
    finally {
      await editor.dispose()
    }
  })

  it('表格守卫请 SDK 重画图片：执行这份文档的重画命令（只带 needRefreshDrawings），成功时不报；命令失败（命令不在，同 SDK 升级之后改了名）不抛出，交给 reportError（S9 审查 C Minor-1）', async () => {
    const { editor, facade } = await open('edit')
    try {
      const redraw = vi.mocked(installDocTableGuards).mock.calls[0]?.[1].redrawDrawings
      // jsdom 里没有注册 docs-drawing-ui：重画的命令不在
      expect(() => redraw?.()).not.toThrow()
      await vi.waitFor(() => expect(reported).toHaveBeenCalledTimes(1))
      expect(String(reported.mock.calls[0]?.[0])).toContain(`"${DOC_REDRAW_DRAWINGS_COMMAND}" is not registered`)
      reported.mockClear()
      const executed: unknown[] = []
      const registration = injectorOf(facade.univer()).get(ICommandService).registerCommand({
        id: DOC_REDRAW_DRAWINGS_COMMAND,
        type: CommandType.COMMAND,
        handler: (_accessor, params) => {
          executed.push(params)
          return true
        },
      })
      try {
        redraw?.()
        await vi.waitFor(() => expect(executed).toEqual([{ unitId: 'm0-doc-all', needRefreshDrawings: true }]))
        await new Promise(resolve => setTimeout(resolve, 0))
        expect(reported).not.toHaveBeenCalled()
      }
      finally {
        registration.dispose()
      }
    }
    finally {
      await editor.dispose()
    }
  })

  it('销毁时摘掉内容进来的几条路', async () => {
    const { editor } = await open('edit')
    expect(docContent.dispose).not.toHaveBeenCalled()
    await editor.dispose()
    expect(docContent.dispose).toHaveBeenCalledOnce()
  })

  it('加载失败（到时限还没渲染完成）时同样摘掉内容进来的几条路', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const facade = steppedLifecycle()
    const creating = createDocEditor({ container: document.createElement('div'), snapshot: SAMPLE, access: 'edit' }).catch((reason: unknown) => reason)
    facade.reach(LifecycleStages.Ready)
    await vi.advanceTimersByTimeAsync(READY_TIMEOUT_MS)
    expect(await creating).toBeInstanceOf(DocEditorLoadError)
    expect(docContent.dispose).toHaveBeenCalledOnce()
  })
})

describe('文字文档编辑器：输入策略（M6-P3 S2 spec §2、§5.1，S3 spec §6.2）', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    history.replaceState(null, '', '/')
  })

  /** 测试构建里先引入测试的模块（档案故障开关、输入策略开关）才开始创建：等挂上粘贴的处理（等渲染完成之前的一步）再推进生命周期 */
  async function openInTestBuild(access: 'edit' | 'read'): Promise<Awaited<ReturnType<typeof createDocEditor>>> {
    const facade = steppedLifecycle()
    const creating = createDocEditor({ container: document.createElement('div'), snapshot: SAMPLE, access })
    await vi.waitFor(() => expect(installDocContent).toHaveBeenCalledOnce())
    facade.reach(LifecycleStages.Ready)
    facade.reach(LifecycleStages.Rendered)
    return creating
  }

  it('编辑时：建 Univer 之前装上（监听排在 SDK 的快捷键服务之前），给这份文档（unitId）与编辑器所在的窗口', async () => {
    const { editor } = await open('edit')
    try {
      expect(installDocInputPolicy).toHaveBeenCalledExactlyOnceWith({ unitId: 'm0-doc-all', view: window })
      expect(orderOf(vi.mocked(installDocInputPolicy))).toBeLessThan(orderOf(vi.mocked(createEditorUniver)))
    }
    finally {
      await editor.dispose()
    }
  })

  it('建 Univer 抛错：当即撤掉，原样抛出', async () => {
    const error = new Error('建 Univer 出错')
    vi.mocked(createEditorUniver).mockImplementationOnce(() => {
      throw error
    })
    const container = document.createElement('div')
    const reason = await createDocEditor({ container, snapshot: SAMPLE, access: 'edit' }).catch((thrown: unknown) => thrown)
    expect(reason).toBe(error)
    expect(inputPolicy.dispose).toHaveBeenCalledOnce()
    expect(inputPolicy.connect).not.toHaveBeenCalled()
    expect(container.hasAttribute(EDITOR_ACCESS_ATTRIBUTE)).toBe(false)
  })

  it('创建文档之后、渲染完成之前接上文档：接口现读正文与正文里的主选区，经 Facade 按命令的 id 执行', async () => {
    const createDocument = vi.spyOn(FUniver.prototype, 'createDocument')
    const facade = steppedLifecycle()
    const creating = createDocEditor({ container: document.createElement('div'), snapshot: SAMPLE, access: 'edit' })
    // 还没推进到渲染完成：已经接上
    expect(inputPolicy.connect).toHaveBeenCalledOnce()
    expect(orderOf(inputPolicy.connect)).toBeGreaterThan(orderOf(createDocument))
    facade.reach(LifecycleStages.Ready)
    facade.reach(LifecycleStages.Rendered)
    const editor = await creating
    try {
      const port = inputPolicy.connect.mock.calls[0]?.[0] as import('./doc-input/slash-input.ts').SlashDocument
      const fDocument = facade.api().getActiveDocument()
      expect(port.dataStream()).toBe(fDocument?.getBody().dataStream)
      // 正文改了：现读到的是新的
      await facade.api().executeCommand('doc.command.insert-text', { unitId: 'm0-doc-all', body: { dataStream: 'Q' }, range: { startOffset: 0, endOffset: 0, collapsed: true }, segmentId: '' })
      expect(port.dataStream()?.startsWith('Q')).toBe(true)
      // 选区：经选区服务现读，页眉页脚里的不算（docMainSelection）
      const ranges = vi.spyOn(DocSelectionManagerService.prototype, 'getTextRanges').mockReturnValue([{ startOffset: 4, endOffset: 4, collapsed: true, isActive: true, segmentId: '' }] as never)
      expect(port.selection()).toEqual({ start: 4, end: 4, more: false })
      // 另外还选着别的：几段文字、几个单元格
      ranges.mockReturnValue([{ startOffset: 0, endOffset: 0, collapsed: true, segmentId: '' }, { startOffset: 1, endOffset: 1, collapsed: true, isActive: true, segmentId: '' }] as never)
      expect(port.selection()).toEqual({ start: 1, end: 1, more: true })
      ranges.mockReturnValue([{ startOffset: 4, endOffset: 4, collapsed: true, isActive: true, segmentId: '' }] as never)
      const cells = vi.spyOn(DocSelectionManagerService.prototype, 'getRectRanges').mockReturnValue([{}] as never)
      expect(port.selection()).toEqual({ start: 4, end: 4, more: true })
      cells.mockRestore()
      ranges.mockReturnValue([] as never)
      expect(port.selection()).toBeUndefined()
      // 执行：交给 Facade 的 executeCommand，交回它的结果
      const execute = vi.spyOn(facade.api(), 'executeCommand').mockResolvedValue(true)
      await expect(port.execute('doc.command.h1-heading', { probe: 1 })).resolves.toBe(true)
      expect(execute).toHaveBeenCalledExactlyOnceWith('doc.command.h1-heading', { probe: 1 })
    }
    finally {
      await editor.dispose()
    }
  })

  it('接上的接口换掉选区：按现读的正文与主选区照键入的取法算参数（默认颜色取主题的 gray.900），经 Facade 执行 replace-selection、交回它的结果；取不到主选区时不执行、交回 false（S3 独立审查 M-1）', async () => {
    const { editor, facade } = await open('edit')
    try {
      const port = inputPolicy.connect.mock.calls[0]?.[0] as import('./doc-input/slash-input.ts').SlashDocument
      const body = facade.api().getActiveDocument()?.getBody()
      expect(body, '取得到正文').toBeDefined()
      const ranges = vi.spyOn(DocSelectionManagerService.prototype, 'getTextRanges').mockReturnValue([{ startOffset: 30, endOffset: 33, collapsed: false, isActive: true, segmentId: '' }] as never)
      const execute = vi.spyOn(facade.api(), 'executeCommand').mockResolvedValue(true)
      await expect(port.replaceSelection('/')).resolves.toBe(true)
      const expected = body === undefined ? undefined : replaceSelectionParams({ unitId: 'm0-doc-all', body, selection: { start: 30, end: 33 }, text: '/', defaultColor: { rgb: facade.api().getCurrentTheme().gray[900] } })
      expect(execute).toHaveBeenCalledExactlyOnceWith('doc.command.replace-selection', expected)
      expect(expected?.body.textRuns, '前提：样本里第一个字加粗，样式里有默认颜色').toEqual([{ st: 0, ed: 1, ts: { cl: { rgb: facade.api().getCurrentTheme().gray[900] }, bl: 1 } }])
      ranges.mockReturnValue([] as never)
      await expect(port.replaceSelection('/')).resolves.toBe(false)
      expect(execute).toHaveBeenCalledOnce()
    }
    finally {
      await editor.dispose()
    }
  })

  it('接上的接口取不到正文时交回 undefined（不抛出）', async () => {
    const { editor } = await open('edit')
    try {
      const port = inputPolicy.connect.mock.calls[0]?.[0] as import('./doc-input/slash-input.ts').SlashDocument
      vi.spyOn(FDocument.prototype, 'getBody').mockImplementation(() => {
        throw new Error('取不到正文')
      })
      expect(port.dataStream()).toBeUndefined()
    }
    finally {
      await editor.dispose()
    }
  })

  it('阅读时：不装（阅读时不能输入）', async () => {
    const { editor } = await open('read')
    try {
      expect(installDocInputPolicy).not.toHaveBeenCalled()
    }
    finally {
      await editor.dispose()
    }
  })

  it('收尾输入（M6-P3 S10，S3 独立审查 I-1：编辑模式开始切换、页面挂上交互屏障之前）：交给输入策略与图片的收尾（M6-P4 S4 取消还没做完的插入，M6-P6 把还开着的裁剪框写进去）；销毁之后什么也不做', async () => {
    const { editor } = await open('edit')
    try {
      editor.settleInput()
      expect(inputPolicy.settle).toHaveBeenCalledOnce()
      expect(docContent.settle).toHaveBeenCalledOnce()
    }
    finally {
      await editor.dispose()
    }
    editor.settleInput()
    expect(inputPolicy.settle).toHaveBeenCalledOnce()
    expect(docContent.settle).toHaveBeenCalledOnce()
  })

  it('阅读时收尾输入什么也不做（没有输入策略）', async () => {
    const { editor } = await open('read')
    try {
      expect(() => editor.settleInput()).not.toThrow()
      expect(inputPolicy.settle).not.toHaveBeenCalled()
    }
    finally {
      await editor.dispose()
    }
  })

  it('销毁时撤掉，先于 Univer 销毁（待发的 compositionend 先补发给还在的 SDK）', async () => {
    const { editor } = await open('edit')
    const univerDispose = vi.spyOn(Univer.prototype, 'dispose')
    expect(inputPolicy.dispose).not.toHaveBeenCalled()
    await editor.dispose()
    expect(inputPolicy.dispose).toHaveBeenCalledOnce()
    expect(orderOf(inputPolicy.dispose)).toBeLessThan(orderOf(univerDispose))
  })

  it('加载失败（到时限还没渲染完成）时同样撤掉', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const facade = steppedLifecycle()
    const creating = createDocEditor({ container: document.createElement('div'), snapshot: SAMPLE, access: 'edit' }).catch((reason: unknown) => reason)
    facade.reach(LifecycleStages.Ready)
    await vi.advanceTimersByTimeAsync(READY_TIMEOUT_MS)
    expect(await creating).toBeInstanceOf(DocEditorLoadError)
    expect(inputPolicy.dispose).toHaveBeenCalledOnce()
  })

  it('测试构建、地址不带 inputPolicy：编辑时照常装上', async () => {
    vi.stubEnv('MODE', 'e2e')
    history.replaceState(null, '', '/documents/doc-1')
    const editor = await openInTestBuild('edit')
    try {
      expect(installDocInputPolicy).toHaveBeenCalledExactlyOnceWith({ unitId: 'm0-doc-all', view: window })
    }
    finally {
      await editor.dispose()
    }
  })

  it('测试构建、地址带 inputPolicy=off：编辑时也不装（SDK 1.0.1 默认行为的对照用例）', async () => {
    vi.stubEnv('MODE', 'e2e')
    history.replaceState(null, '', '/documents/doc-1?inputPolicy=off')
    const editor = await openInTestBuild('edit')
    try {
      expect(installDocInputPolicy).not.toHaveBeenCalled()
    }
    finally {
      await editor.dispose()
    }
  })

  it('测试构建、inputPolicy 的取值认不出：创建失败，报错写明开关；什么都不建（没有 Facade，容器上没有标记）', async () => {
    vi.stubEnv('MODE', 'e2e')
    history.replaceState(null, '', '/documents/doc-1?inputPolicy=on')
    const newApi = vi.spyOn(FUniver, 'newAPI')
    const container = document.createElement('div')
    const error = await createDocEditor({ container, snapshot: SAMPLE, access: 'edit' }).catch((reason: unknown) => reason)
    expect(String(error)).toContain('输入策略开关（inputPolicy）的取值认不出：“on”')
    expect(newApi).not.toHaveBeenCalled()
    expect(container.hasAttribute(EDITOR_ACCESS_ATTRIBUTE)).toBe(false)
    expect(installDocInputPolicy).not.toHaveBeenCalled()
  })
})

describe('文字文档编辑器：侧栏面板的防抖（Codex 合并前评审 CX2）', () => {
  // docs-ui 的段落设置把行距攒 16 毫秒才写进文档（在 SDK 的右侧侧栏里，关上侧栏只藏起来；侧栏按其中最长的 300 毫秒等，那是表格图片侧栏的
  // 变换面板）：这段时间退出编辑或失去编辑权，捕获的是写进之前的内容。编辑器与表格共用面板的防抖（panel-debounce-watch.ts），这里核对接线

  /** SDK 的右侧侧栏（ui 的 Sidebar 的 DOM 标记），里面一个输入框 */
  function sidebar(expanded: boolean): { readonly element: HTMLElement, readonly input: HTMLInputElement } {
    const element = document.createElement('section')
    element.dataset.uComp = 'sidebar'
    element.setAttribute('aria-expanded', String(expanded))
    const input = document.createElement('input')
    element.append(input)
    document.body.append(element)
    return { element, input }
  }

  function typeInto(element: Element): void {
    element.dispatchEvent(new InputEvent('input', { bubbles: true }))
  }

  it('没有展开的侧栏：输入不算，settlePanels 立即兑现', async () => {
    const { editor } = await open('edit')
    const collapsed = sidebar(false)
    try {
      typeInto(collapsed.input)
      expect(editor.uncommittedInput()).toBe('none')
      const started = performance.now()
      await editor.settlePanels()
      expect(performance.now() - started).toBeLessThan(100)
    }
    finally {
      collapsed.element.remove()
      await editor.dispose()
    }
  })

  it('侧栏展开时键入：到 SDK 的防抖到点之前算还没写进模型的输入（开始与到点各通知一次），settlePanels 等到点；页头里的不算；销毁之后是 none、不再通知', async () => {
    const chrome = document.createElement('header')
    const field = document.createElement('input')
    chrome.append(field)
    document.body.append(chrome)
    const expanded = sidebar(true)
    const facade = steppedLifecycle()
    const creating = createDocEditor({ container: document.createElement('div'), snapshot: SAMPLE, access: 'edit', pageUi: chrome })
    facade.reach(LifecycleStages.Ready)
    facade.reach(LifecycleStages.Rendered)
    const editor = await creating
    try {
      const listener = vi.fn()
      editor.onUncommittedInputChange(listener)
      typeInto(field)
      expect(editor.uncommittedInput()).toBe('none')
      typeInto(expanded.input)
      expect(editor.uncommittedInput()).toBe('pending')
      expect(listener).toHaveBeenCalledOnce()
      const started = performance.now()
      await editor.settlePanels()
      expect(performance.now() - started).toBeGreaterThanOrEqual(250)
      expect(editor.uncommittedInput()).toBe('none')
      expect(listener).toHaveBeenCalledTimes(2)
      typeInto(expanded.input)
      expect(editor.uncommittedInput()).toBe('pending')
      expect(listener).toHaveBeenCalledTimes(3)
      await editor.dispose()
      expect(editor.uncommittedInput()).toBe('none')
      typeInto(expanded.input)
      expect(listener).toHaveBeenCalledTimes(3)
    }
    finally {
      await editor.dispose()
      expanded.element.remove()
      chrome.remove()
    }
  })
})

describe('文字文档编辑器：视图状态（M6-P2 S5 spec §10）', () => {
  /** 重建之前取出的视图状态：样本正文里的两个字与一段滚动 */
  const VIEW = { scroll: { x: 0, y: 240 }, selection: { start: 2, end: 4 } }

  it('重建时交来的视图状态：渲染完成之后交给“等主视口排好再恢复”，不挡创建；读写经这份文档（设选区经 Facade），编辑器销毁之后停下', async () => {
    const select = vi.spyOn(FDocument.prototype, 'setSelection')
    vi.mocked(restoreDocViewStateWhenReady).mockImplementationOnce(async () => new Promise(() => {}))
    const facade = steppedLifecycle()
    const creating = createDocEditor({ container: document.createElement('div'), snapshot: SAMPLE, access: 'edit', viewState: VIEW })
    facade.reach(LifecycleStages.Ready)
    await Promise.resolve()
    expect(restoreDocViewStateWhenReady).not.toHaveBeenCalled()
    facade.reach(LifecycleStages.Rendered)
    // 等主视口排好那一步一直没完（替身不兑现）：编辑器照样建好交回
    const editor = await creating
    expect(restoreDocViewStateWhenReady).toHaveBeenCalledOnce()
    const [view, state, options] = vi.mocked(restoreDocViewStateWhenReady).mock.calls[0] ?? []
    expect(state).toBe(VIEW)
    expect(options?.cancelled()).toBe(false)
    view?.select({ start: 2, end: 4 })
    expect(select).toHaveBeenCalledExactlyOnceWith(2, 4)
    expect(view?.bodyLength()).toBe(M0_DOC_ALL.body.dataStream.length)
    // jsdom 里没有界面插件：没有主视口（排不好），也没有选区
    expect(view?.ready()).toBe(false)
    expect(view?.scroll()).toBeUndefined()
    expect(view?.selection()).toBeUndefined()
    expect(() => view?.fitContainer()).not.toThrow()
    await editor.dispose()
    expect(options?.cancelled()).toBe(true)
    expect(reported).not.toHaveBeenCalled()
  })

  it('没有交来视图状态（打开时）：不恢复', async () => {
    const { editor } = await open('read')
    try {
      expect(restoreDocViewStateWhenReady).not.toHaveBeenCalled()
    }
    finally {
      await editor.dispose()
    }
  })

  it('还没恢复时又要取出（连着切换）：交回交来的那一份，不丢；恢复做完之后照常现读', async () => {
    let finish: (result: 'restored') => void = () => {}
    vi.mocked(restoreDocViewStateWhenReady).mockImplementationOnce(async () => new Promise((resolve) => {
      finish = resolve
    }))
    const facade = steppedLifecycle()
    const creating = createDocEditor({ container: document.createElement('div'), snapshot: SAMPLE, access: 'read', viewState: VIEW })
    facade.reach(LifecycleStages.Ready)
    facade.reach(LifecycleStages.Rendered)
    const editor = await creating
    try {
      expect(editor.viewState()).toBe(VIEW)
      expect(readDocViewState).not.toHaveBeenCalled()
      finish('restored')
      await Promise.resolve()
      await Promise.resolve()
      // jsdom 里没有主视口：现读得到 undefined
      expect(editor.viewState()).toBeUndefined()
      expect(readDocViewState).toHaveBeenCalledOnce()
    }
    finally {
      await editor.dispose()
    }
  })

  it('取出视图状态经同一份读法（jsdom 里没有主视口，交回 undefined）；销毁之后不再取，交回 undefined', async () => {
    const { editor } = await open('edit')
    expect(editor.viewState()).toBeUndefined()
    expect(readDocViewState).toHaveBeenCalledOnce()
    await editor.dispose()
    expect(editor.viewState()).toBeUndefined()
    expect(readDocViewState).toHaveBeenCalledOnce()
    expect(reported).not.toHaveBeenCalled()
  })
})

describe('文字文档编辑器：加载时的规范（M6-P2 S6 spec §4）', () => {
  const BASE = M0_DOC_ALL as Partial<IDocumentData>

  /** 打开之后立即捕获的快照与期望的逐键相同（各个顶层键的 JSON 一样，spec §2 的“逐字节相同”） */
  function expectSameSnapshot(captured: string, expected: object): void {
    const actual = JSON.parse(captured) as Record<string, unknown>
    const want = expected as Record<string, unknown>
    const keys = [...new Set([...Object.keys(actual), ...Object.keys(want)])].sort()
    expect(keys.filter(key => JSON.stringify(actual[key]) !== JSON.stringify(want[key]))).toEqual([])
  }

  for (const [name, make] of [
    ['旧的分页版式', () => withTraditionalFlavor(BASE)],
    ['带页眉页脚', () => withHeaderFooter(BASE)],
    ['多余的分节符', () => withExtraSectionBreak(BASE)],
  ] as const) {
    it(`${name}：用规范后的快照建文档，打开之后立即捕获与规范的结果相同（真实 SDK）；编辑时变更计数从 1 起，随第一次捕获保存`, async () => {
      const broken = make()
      const { editor } = await open('edit', JSON.stringify(broken))
      try {
        expectSameSnapshot(editor.capture(), normalizeDocSnapshot(broken).data)
        expect(editor.changeSeq()).toBe(1)
      }
      finally {
        await editor.dispose()
      }
    })
  }

  // Codex 合并前评审 CX3：规范删掉了链接区间而链接资源里还留着那一条时，SDK 加载之后的链接资源比交给它的少（docs-hyper-link 按区间重写），
  // 打开自检把“只剩这一条”的判为资源被清空（文档不能编辑），捕获的也与规范的结果不同
  for (const [name, make] of [
    ['链接只落在多余的分节符上', () => withBodyLink(withExtraSectionBreak(BASE), 'on-break', BASE.body!.paragraphs![0]!.startIndex + 1, BASE.body!.paragraphs![0]!.startIndex + 1)],
    ['页眉里的链接', () => withHeaderLink(withHeaderFooter(BASE), 'in-header')],
  ] as const) {
    it(`${name}：规范连同链接资源的条目一起去掉；打开自检通过（真实的链接 hook），打开之后立即捕获与规范的结果相同`, async () => {
      const broken = make()
      const { editor } = await open('edit', JSON.stringify(broken))
      try {
        expect(editor.openCheck).toEqual({ ok: true })
        expectSameSnapshot(editor.capture(), normalizeDocSnapshot(broken).data)
      }
      finally {
        await editor.dispose()
      }
    })
  }

  it('文档里只有这一个链接、落在多余的分节符上（Codex 的反例）：打开自检通过，链接资源与正文一样为空', async () => {
    const minimal = structuredClone(DOC_TEMPLATE) as unknown as Partial<IDocumentData>
    minimal.body = {
      dataStream: '甲\r\n乙\r\n',
      paragraphs: [{ startIndex: 1, paragraphId: 'p1' }, { startIndex: 4, paragraphId: 'p2' }],
      sectionBreaks: [{ startIndex: 2, sectionId: 's1' }, { startIndex: 5, sectionId: 's2' }],
    }
    const broken = withBodyLink(minimal, 'link1', 2, 2)
    const { editor } = await open('edit', JSON.stringify(broken))
    try {
      expect(editor.openCheck).toEqual({ ok: true })
      expect(linksOf(JSON.parse(editor.capture()) as Partial<IDocumentData>)).toEqual([])
    }
    finally {
      await editor.dispose()
    }
  })

  it('阅读时：同样显示规范后的内容，变更计数从 0 起（只显示、不保存）', async () => {
    const broken = withTraditionalFlavor(withHeaderFooter(withExtraSectionBreak(BASE)))
    const { editor } = await open('read', JSON.stringify(broken))
    try {
      expectSameSnapshot(editor.capture(), normalizeDocSnapshot(broken).data)
      expect(editor.changeSeq()).toBe(0)
    }
    finally {
      await editor.dispose()
    }
  })

  it('已经合规（M0 样本）：编辑时变更计数照旧从 0 起', async () => {
    const { editor } = await open('edit')
    try {
      expect(editor.changeSeq()).toBe(0)
    }
    finally {
      await editor.dispose()
    }
  })
})
