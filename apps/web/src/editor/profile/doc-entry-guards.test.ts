// 文字文档的入口守卫与过渡期守卫（M6-P2 S5 spec §5）：清单原样、写明出处；判定是纯函数（按打开方式给出要说的话），
// 装上之后取消并交给调用处说明。假的 Facade 同表格入口守卫的单元测试；真实 SDK 上的编排在 doc-editor.test.ts
import type { FUniver } from '@univerjs/core/facade'
import type { CommandEvent } from '../change-tracking/command-event.ts'
import { CommandType } from '@univerjs/core'
import { describe, expect, it, vi } from 'vitest'
import { DOC_EDIT_ONLY_COMMANDS, DOC_TRANSITIONAL_COMMANDS, DOC_UNSUPPORTED_COMMANDS, docGuardMessage, installDocEntryGuards } from './doc-entry-guards.ts'
import { DOC_LATER_MESSAGE, DOC_READ_ONLY_MESSAGE, DOC_UNSUPPORTED_MESSAGE } from './doc-locale.ts'

function fakeFacade() {
  const listeners = new Set<(event: CommandEvent) => void>()
  const api = {
    Event: { BeforeCommandExecute: 'BeforeCommandExecute' },
    addEvent: vi.fn((name: string, listener: (event: CommandEvent) => void) => {
      if (name !== 'BeforeCommandExecute')
        throw new Error(`入口守卫只订阅 BeforeCommandExecute，不订阅 ${name}`)
      listeners.add(listener)
      return { dispose: () => listeners.delete(listener) }
    }),
  }
  const fire = (event: CommandEvent): CommandEvent => {
    for (const listener of listeners)
      listener(event)
    return event
  }
  return { api: api as unknown as FUniver, fire, listenerCount: () => listeners.size }
}

const command = (id: string): CommandEvent => ({ id, type: CommandType.COMMAND, params: undefined })

describe('文字文档不支持的命令（M0 的 15 个，spikes/m0/src/harness/doc-policy.ts 的 UNSUPPORTED_DOC_COMMANDS）', () => {
  it('原样、同样的顺序，每一项写明出处', () => {
    expect(DOC_UNSUPPORTED_COMMANDS.map(guarded => guarded.id)).toEqual([
      'doc.command.switch-mode',
      'docs.command.page-setup',
      'docs.operation.open-page-setting',
      'doc.command.insert-section-break',
      'doc.command.insert-column-break',
      'docs.operation.insert-section-break',
      'docs.operation.insert-column-break',
      'doc.command.update-section',
      'doc.command.core-header-footer',
      'doc.command.create-header-footer',
      'doc.command.open-header-footer-panel',
      'doc.command.set-section-header-footer-link',
      'sidebar.operation.doc-header-footer-panel',
      'doc.command.insert-float-shape.rectangle',
      'doc.command.insert-float-shape.ellipse',
    ])
    expect(DOC_UNSUPPORTED_COMMANDS.filter(guarded => guarded.source.trim() === '')).toEqual([])
  })
})

describe('文字文档过渡期守卫的命令（每项写明开放的 Phase）', () => {
  it('图片到 M6-P4（表格在 M6-P3 S4、链接在 M6-P4 S3 开放，已去掉：表格的位置由表格守卫判定，链接的命令由平台接管）', () => {
    expect(DOC_TRANSITIONAL_COMMANDS.map(guarded => [guarded.id, guarded.opensIn])).toEqual([
      ['doc.command.insert-float-image', 'M6-P4'],
      ['doc.command.insert-doc-image', 'M6-P4'],
    ])
    expect(DOC_TRANSITIONAL_COMMANDS.filter(guarded => guarded.source.trim() === '')).toEqual([])
  })

  it('只在编辑时有意义的界面操作：打开链接的对话框（写入的命令由 SDK 的文档权限与只读防火墙拦）', () => {
    expect(DOC_EDIT_ONLY_COMMANDS.map(guarded => guarded.id)).toEqual(['doc.operation.show-hyper-link-edit-popup'])
    expect(DOC_EDIT_ONLY_COMMANDS.filter(guarded => guarded.source.trim() === '')).toEqual([])
  })

  it('三张表互不重叠，合起来没有重复', () => {
    const all = [...DOC_UNSUPPORTED_COMMANDS, ...DOC_TRANSITIONAL_COMMANDS, ...DOC_EDIT_ONLY_COMMANDS].map(guarded => guarded.id)
    expect(new Set(all).size).toBe(all.length)
  })
})

describe('文字文档入口守卫的判定（纯函数）', () => {
  it('能编辑时：不支持的说"文字文档暂不支持这项功能。"，过渡期的说"这项功能将在后续版本开放。"', () => {
    expect(DOC_UNSUPPORTED_MESSAGE).toBe('文字文档暂不支持这项功能。')
    expect(DOC_LATER_MESSAGE).toBe('这项功能将在后续版本开放。')
    for (const guarded of DOC_UNSUPPORTED_COMMANDS)
      expect(docGuardMessage(guarded.id, 'edit'), guarded.id).toBe(DOC_UNSUPPORTED_MESSAGE)
    for (const guarded of DOC_TRANSITIONAL_COMMANDS)
      expect(docGuardMessage(guarded.id, 'edit'), guarded.id).toBe(DOC_LATER_MESSAGE)
  })

  it('能编辑时：只在编辑时有意义的照常执行', () => {
    for (const guarded of DOC_EDIT_ONLY_COMMANDS)
      expect(docGuardMessage(guarded.id, 'edit'), guarded.id).toBeUndefined()
  })

  it('只读时：一律是只读的说法（与 SDK 拒绝时的提示相同），不说"以后开放"', () => {
    expect(DOC_READ_ONLY_MESSAGE).toBe('这份文档只能查看，不能修改。')
    for (const guarded of [...DOC_UNSUPPORTED_COMMANDS, ...DOC_TRANSITIONAL_COMMANDS, ...DOC_EDIT_ONLY_COMMANDS])
      expect(docGuardMessage(guarded.id, 'read'), guarded.id).toBe(DOC_READ_ONLY_MESSAGE)
  })

  it.each(['edit', 'read'] as const)('别的命令不拦（access = %s）：键入、写入与取消链接、粘贴、设为只读', (access) => {
    for (const id of ['doc.command.insert-text', 'docs.command.add-hyper-link', 'docs.command.update-hyper-link', 'docs.command.delete-hyper-link', 'doc.operation.click-hyper-link', 'doc.command.inner-paste', 'doc.command.set-permission', 'doc.menu.table'])
      expect(docGuardMessage(id, access), id).toBeUndefined()
  })
})

describe('装上的文字文档入口守卫', () => {
  it('在执行前取消守卫的命令，把要说的话交给调用处；别的命令不动、不说', () => {
    const facade = fakeFacade()
    const notify = vi.fn<(message: string) => void>()
    installDocEntryGuards(facade.api, { access: 'edit', notify })
    expect(facade.fire(command('doc.command.insert-section-break')).cancel).toBe(true)
    expect(facade.fire(command('doc.command.insert-doc-image')).cancel).toBe(true)
    expect(facade.fire(command('doc.command.insert-text')).cancel).toBeUndefined()
    expect(facade.fire(command('doc.command.create-table')).cancel, '表格已开放（M6-P3 S4），位置由表格守卫判定').toBeUndefined()
    expect(notify.mock.calls).toEqual([[DOC_UNSUPPORTED_MESSAGE], [DOC_LATER_MESSAGE]])
  })

  it('只读时说只读的说法', () => {
    const facade = fakeFacade()
    const notify = vi.fn<(message: string) => void>()
    installDocEntryGuards(facade.api, { access: 'read', notify })
    expect(facade.fire(command('doc.operation.show-hyper-link-edit-popup')).cancel).toBe(true)
    expect(notify.mock.calls).toEqual([[DOC_READ_ONLY_MESSAGE]])
  })

  it('销毁之后退订：不再取消、不再说；可以重复销毁', () => {
    const facade = fakeFacade()
    const notify = vi.fn<(message: string) => void>()
    const guard = installDocEntryGuards(facade.api, { access: 'edit', notify })
    expect(facade.listenerCount()).toBe(1)
    guard.dispose()
    guard.dispose()
    expect(facade.listenerCount()).toBe(0)
    expect(facade.fire(command('doc.command.insert-section-break')).cancel).toBeUndefined()
    expect(notify).not.toHaveBeenCalled()
  })
})
