// 文字文档的只读守卫（M6-P2 S5 spec §3）：假的 Facade（与表格只读守卫的单元测试同一个写法），由用例模拟 SDK 在执行前同步派发；
// 整份文档的只读与撤销栈用假的文档与服务。真实 SDK 上的效果（权限点、SDK 的拒绝、订阅的先后、资源）在 doc-editor.test.ts 核对
import type { Univer } from '@univerjs/core'
import type { FUniver } from '@univerjs/core/facade'
import type { CommandEvent } from '../change-tracking/command-event.ts'
import type { DocReadOnlyGuard, ReadOnlyDocument } from './doc-read-only.ts'
import { CommandType } from '@univerjs/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { classifyCommand, EXCLUDED_EXECUTION_OPTIONS } from '../change-tracking/change-classifier.ts'
import { toCommandRecord } from '../change-tracking/command-event.ts'
import { FIND_ADVANCED_LINK_SELECTOR, IUndoRedoService } from '../internal-api/common.ts'
import { DOC_READ_ONLY_GUARDED_COMMANDS, installDocReadOnlyGuard as install } from './doc-read-only.ts'

/** 装上的守卫在每个用例之后销毁：查找面板的样式挂在页面上，不能留给下一个用例 */
const installed: DocReadOnlyGuard[] = []

function installDocReadOnlyGuard(...args: Parameters<typeof install>): DocReadOnlyGuard {
  const guard = install(...args)
  installed.push(guard)
  return guard
}

afterEach(() => {
  for (const guard of installed.splice(0))
    guard.dispose()
  document.body.replaceChildren()
})

const UNIT = 'doc-1'
const config = { unitId: UNIT, excludedMutationIds: ['doc.operation.clear-drawing-transformer'] }

/** 假的 Facade：记下 BeforeCommandExecute、BeforeUndo、BeforeRedo 的订阅者，由测试模拟 SDK 在执行前同步派发 */
function fakeFacade() {
  const listeners = new Map<string, Set<(event: CommandEvent) => void>>()
  const api = {
    Event: { BeforeCommandExecute: 'BeforeCommandExecute', BeforeUndo: 'BeforeUndo', BeforeRedo: 'BeforeRedo' },
    addEvent: vi.fn((name: string, listener: (event: CommandEvent) => void) => {
      const subscribed = listeners.get(name) ?? new Set()
      listeners.set(name, subscribed)
      subscribed.add(listener)
      return { dispose: () => subscribed.delete(listener) }
    }),
  }
  const fire = (name: string, event: CommandEvent): CommandEvent => {
    for (const listener of listeners.get(name) ?? [])
      listener(event)
    return event
  }
  const listenerCount = (): number => [...listeners.values()].reduce((count, subscribed) => count + subscribed.size, 0)
  return { api: api as unknown as FUniver, fire, listenerCount }
}

/** 假的撤销栈：守卫只取它 */
function fakeServices() {
  const undoRedo = { clearUndoRedo: vi.fn<(unitId: string) => void>() }
  const univer = {
    __getInjector: () => ({
      get: (id: unknown) => {
        if (id === IUndoRedoService)
          return undoRedo
        throw new Error('文字文档的只读守卫只取撤销栈')
      },
    }),
  } as unknown as Univer
  return { univer, undoRedo }
}

/** 假的文档：getPermission() 的 setReadOnly 由用例决定何时完成、完成之后是否真的不可编辑 */
function fakeDocument(id = UNIT, options: { readonly applies?: boolean } = {}) {
  let editable = true
  let finish: () => void = () => {}
  const setReadOnly = vi.fn(async () => new Promise<void>((resolve) => {
    finish = () => {
      if (options.applies ?? true)
        editable = false
      resolve()
    }
  }))
  const document: ReadOnlyDocument = { getId: () => id, getPermission: () => ({ setReadOnly, canEdit: () => editable }) }
  return { document, setReadOnly, finish: () => finish() }
}

const edit: CommandEvent = { id: 'doc.mutation.rich-text-editing', type: CommandType.MUTATION, params: { unitId: UNIT, actions: [] } }
const undo: CommandEvent = { id: 'univer.command.undo', type: CommandType.COMMAND, params: undefined }
const redo: CommandEvent = { id: 'univer.command.redo', type: CommandType.COMMAND, params: undefined }

describe('文字文档的只读守卫：mutation 防火墙（与变更计数同一个判定）', () => {
  it('本文档的修改被取消：参数里的 unitId 是本文档，或者没有 unitId', () => {
    const facade = fakeFacade()
    installDocReadOnlyGuard(fakeServices().univer, facade.api, config)
    expect(facade.fire('BeforeCommandExecute', { ...edit }).cancel).toBe(true)
    expect(facade.fire('BeforeCommandExecute', { ...edit, id: 'doc.mutation.rename-doc', params: { unitId: UNIT, name: '新名字' } }).cancel).toBe(true)
    expect(facade.fire('BeforeCommandExecute', { ...edit, params: undefined }).cancel).toBe(true)
  })

  it.each([
    ...EXCLUDED_EXECUTION_OPTIONS.map(option => [`带 ${option} 标记的 mutation`, { ...edit, options: { [option]: true } }] as const),
    ['其他单元的 mutation：编辑器内部文档（例如链接与查找的输入框）', { ...edit, params: { unitId: '__INTERNAL_EDITOR__DOCS_NORMAL', actions: [] } }],
    ['排除名单里的 mutation：只清除界面上的图片变换框', { id: 'doc.operation.clear-drawing-transformer', type: CommandType.MUTATION, params: [UNIT] }],
    ['命令：它执行的 mutation 各自经过防火墙；整份文档的只读也是命令（doc.command.set-permission）', { id: 'doc.command.set-permission', type: CommandType.COMMAND, params: { unitId: UNIT, objectId: UNIT, action: 1, value: false } }],
    ['操作：选区、滚动等只改视图', { id: 'doc.operation.set-selections', type: CommandType.OPERATION, params: { unitId: UNIT } }],
  ] as const)('不取消%s', (_case, event) => {
    const facade = fakeFacade()
    installDocReadOnlyGuard(fakeServices().univer, facade.api, config)
    expect(facade.fire('BeforeCommandExecute', { ...event }).cancel).toBeUndefined()
  })

  it('不变量：取消的正好是变更计数认作修改的（classifyCommand 为 change），另加清单里的界面操作', () => {
    const samples: CommandEvent[] = [
      edit,
      { ...edit, params: {} },
      { ...edit, params: { unitId: 42 } },
      { ...edit, params: { unitId: 'doc-2' } },
      { ...edit, options: { onlyLocal: false, trigger: 'x' } },
      ...EXCLUDED_EXECUTION_OPTIONS.map(option => ({ ...edit, options: { [option]: true } })),
      { id: 'doc.operation.clear-drawing-transformer', type: CommandType.MUTATION, params: [UNIT] },
      { id: 'doc.command.insert-text', type: CommandType.COMMAND, params: { unitId: UNIT } },
      { id: 'doc.operation.set-selections', type: CommandType.OPERATION, params: { unitId: UNIT } },
    ]
    const facade = fakeFacade()
    installDocReadOnlyGuard(fakeServices().univer, facade.api, config)
    for (const sample of samples) {
      const verdict = classifyCommand(toCommandRecord(sample), config)
      expect(facade.fire('BeforeCommandExecute', { ...sample }).cancel === true, `${sample.id}：${verdict}`).toBe(verdict === 'change')
    }
  })
})

describe('文字文档的只读守卫：只读时没有意义的界面操作（同表格，UR-028、DEF-028）', () => {
  it('打开替换与"搜索功能"面板在执行前取消；打开查找、快捷键面板与选区照常', () => {
    const facade = fakeFacade()
    installDocReadOnlyGuard(fakeServices().univer, facade.api, config)
    for (const id of ['ui.operation.open-replace-dialog', 'ui.operation.open-feature-search'])
      expect(facade.fire('BeforeCommandExecute', { id, type: CommandType.OPERATION, params: undefined }).cancel, id).toBe(true)
    for (const id of ['ui.operation.open-find-dialog', 'base-ui.operation.toggle-shortcut-panel', 'doc.operation.set-selections'])
      expect(facade.fire('BeforeCommandExecute', { id, type: CommandType.OPERATION, params: undefined }).cancel, id).toBeUndefined()
  })

  it('清单的每一项写明来源与原因，id 不重复；没有表格专属的快速求和', () => {
    const ids = DOC_READ_ONLY_GUARDED_COMMANDS.map(command => command.id)
    expect(ids).toEqual(['ui.operation.open-replace-dialog', 'ui.operation.open-feature-search'])
    expect(DOC_READ_ONLY_GUARDED_COMMANDS.every(command => command.source.trim() !== '')).toBe(true)
  })

  it('装上守卫：查找面板里"替换 / 高级查找"所在的那一块藏起来；销毁之后照常', () => {
    const dialog = document.createElement('div')
    dialog.innerHTML = '<div data-u-comp="find-replace-dialog"><div><input></div><div class="advanced"><a>替换 / 高级查找</a></div></div>'
    document.body.append(dialog)
    const advanced = dialog.querySelector<HTMLElement>('.advanced')
    const search = dialog.querySelector<HTMLElement>('[data-u-comp="find-replace-dialog"] > div')
    if (advanced === null || search === null || !advanced.matches(FIND_ADVANCED_LINK_SELECTOR))
      throw new Error('没有造出查找面板')
    const guard = installDocReadOnlyGuard(fakeServices().univer, fakeFacade().api, config)
    expect(getComputedStyle(advanced).display).toBe('none')
    expect(getComputedStyle(search).display).not.toBe('none')
    guard.dispose()
    expect(getComputedStyle(advanced).display).not.toBe('none')
  })
})

describe('文字文档的只读守卫：撤销与重做', () => {
  it('撤销与重做都被取消', () => {
    const facade = fakeFacade()
    installDocReadOnlyGuard(fakeServices().univer, facade.api, config)
    expect(facade.fire('BeforeUndo', { ...undo }).cancel).toBe(true)
    expect(facade.fire('BeforeRedo', { ...redo }).cancel).toBe(true)
  })

  it('清空的是本文档的撤销栈', () => {
    const services = fakeServices()
    const guard = installDocReadOnlyGuard(services.univer, fakeFacade().api, config)
    expect(services.undoRedo.clearUndoRedo).not.toHaveBeenCalled()
    guard.clearUndoStack()
    expect(services.undoRedo.clearUndoRedo).toHaveBeenCalledExactlyOnceWith(UNIT)
  })
})

describe('文字文档的只读守卫：整份文档设为只读', () => {
  it('经 Facade 的文档权限设为只读，等它完成才兑现', async () => {
    const guard = installDocReadOnlyGuard(fakeServices().univer, fakeFacade().api, config)
    const target = fakeDocument()
    let settled = false
    const applying = guard.applyDocumentReadOnly(target.document).then(() => {
      settled = true
    })
    await Promise.resolve()
    expect(target.setReadOnly).toHaveBeenCalledOnce()
    expect(settled).toBe(false)
    target.finish()
    await applying
    expect(settled).toBe(true)
    expect(target.document.getPermission().canEdit()).toBe(false)
  })

  it('设完仍可编辑：报错，不当作已经只读（Facade 不看命令的结果）', async () => {
    const guard = installDocReadOnlyGuard(fakeServices().univer, fakeFacade().api, config)
    const target = fakeDocument(UNIT, { applies: false })
    const applying = guard.applyDocumentReadOnly(target.document)
    await Promise.resolve()
    target.finish()
    await expect(applying).rejects.toThrow('仍可编辑')
  })

  it('交来的不是这份文档：报错，不设', async () => {
    const guard = installDocReadOnlyGuard(fakeServices().univer, fakeFacade().api, config)
    const target = fakeDocument('doc-2')
    const applying = guard.applyDocumentReadOnly(target.document)
    // 没核对就设下去的话，让它完成：用例按断言失败，不靠等到超时
    await Promise.resolve()
    target.finish()
    await expect(applying).rejects.toThrow('doc-2')
    expect(target.setReadOnly).not.toHaveBeenCalled()
  })
})

describe('文字文档的只读守卫的销毁', () => {
  it('移除全部订阅：之后修改、界面操作、撤销与重做都不再取消；可以重复销毁', () => {
    const facade = fakeFacade()
    const guard = installDocReadOnlyGuard(fakeServices().univer, facade.api, config)
    expect(facade.listenerCount()).toBe(3)
    guard.dispose()
    guard.dispose()
    expect(facade.listenerCount()).toBe(0)
    expect(facade.fire('BeforeCommandExecute', { ...edit }).cancel).toBeUndefined()
    expect(facade.fire('BeforeCommandExecute', { id: 'ui.operation.open-feature-search', type: CommandType.OPERATION, params: undefined }).cancel).toBeUndefined()
    expect(facade.fire('BeforeUndo', { ...undo }).cancel).toBeUndefined()
    expect(facade.fire('BeforeRedo', { ...redo }).cancel).toBeUndefined()
  })
})
