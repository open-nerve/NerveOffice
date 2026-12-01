// 文字文档编辑器（M6-P2 S3 spec §5）：jsdom 里真实的 Univer core 与 doc@1 的数据插件（Docs、Drawing、DocsDrawing、DocsHyperLink；
// 界面与查找替换在 jsdom 里起不来），另加渲染引擎：docs 的插入文字命令要取渲染管理服务（不启动界面，也不画）。
// Facade 是真的，只有生命周期由用例推进（jsdom 里不渲染，到不了 Rendered）。
// 核对：M0 样本以编辑、只读建出，打开自检、捕获与修改序号；表格专属的成员按固定值回答；损坏的资源给出打开自检的失败；
// 不合格的快照什么都不建；就绪超时与 dispose 都把已建的销毁干净
import type { DocProfileContext } from './profile/doc-profile.ts'
import { canonicalContentText } from '@nerve-office/contracts'
import { ErrorService, IConfigService, LifecycleStages, LocalUndoRedoService, OBJECT_PERMISSION_CONFIG_KEY, Univer } from '@univerjs/core'
import { FUniver } from '@univerjs/core/facade'
import { FDocumentPermission } from '@univerjs/docs/facade'
import { afterEach, describe, expect, it, vi } from 'vitest'
import M0_DOC_ALL from '../../../../packages/contracts/src/documents/testdata/m0-doc-all.json' with { type: 'json' }
import { DocEditorLoadError } from './doc-editor-error.ts'
import { createDocEditor } from './doc-editor.ts'
import { EDITOR_ACCESS_ATTRIBUTE, READY_TIMEOUT_MS } from './editor-instance.ts'
import { injectorOf } from './internal-api/common.ts'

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
  const newApi = vi.spyOn(FUniver, 'newAPI').mockImplementation((univer) => {
    if (univer instanceof Univer)
      createdUniver = univer
    const api = createApi(univer)
    const add = api.addEvent.bind(api)
    vi.spyOn(api, 'addEvent').mockImplementation((name, callback) => {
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
    /** 编辑器建的 Univer：用例经它的注入器核对 SDK 的配置 */
    univer(): Univer {
      if (createdUniver === undefined)
        throw new Error('编辑器还没有建 Univer')
      return createdUniver
    },
  }
}

type Stepped = ReturnType<typeof steppedLifecycle>

async function open(access: 'edit' | 'read', snapshot = SAMPLE): Promise<{ readonly editor: Awaited<ReturnType<typeof createDocEditor>>, readonly container: HTMLElement, readonly facade: Stepped }> {
  const facade = steppedLifecycle()
  const container = document.createElement('div')
  const creating = createDocEditor({ container, snapshot, access })
  facade.reach(LifecycleStages.Ready)
  facade.reach(LifecycleStages.Rendered)
  return { editor: await creating, container, facade }
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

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

  it('表格专属的成员按固定值回答（ADR-027 §4）；生命周期随 SDK 到 steady 并通知；视图状态在 S5，现在是 undefined', async () => {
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
