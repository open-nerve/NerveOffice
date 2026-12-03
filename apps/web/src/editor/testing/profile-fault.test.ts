import type { PluginEntry } from '../profile/plugin-entry.ts'
import { describe, expect, it, vi } from 'vitest'
import { DOC_PLUGIN_GROUPS, docPluginEntries } from '../profile/doc-profile.ts'
import { SHEET_PLUGIN_GROUPS, sheetPluginEntries } from '../profile/sheet-profile.ts'
import { faultyGroups, pluginEntriesUnderFault, PROFILE_FAULT_PARAM } from './profile-fault.ts'

vi.hoisted(() => {
  // jsdom 没有 Path2D：档案里的界面包在模块求值时就创建它。这里只展开档案，不运行 Univer
  globalThis.Path2D ??= class {} as unknown as typeof Path2D
})

const context = { container: document.createElement('div'), formula: { kind: 'worker' as const, worker: {} as Worker }, access: 'edit' as const }
const docContext = { container: document.createElement('div'), access: 'edit' as const }

function names(entries: readonly PluginEntry[]): string[] {
  return entries.map(entry => entry.plugin.pluginName)
}

describe('测试构建的档案故障开关（M3-P4 设计 §3.14）：表格', () => {
  it('没有这个参数：交回档案的注册本身（插件与顺序完全相同）', () => {
    expect(faultyGroups('', SHEET_PLUGIN_GROUPS)).toEqual(new Set())
    expect(faultyGroups('?edit=new', SHEET_PLUGIN_GROUPS)).toEqual(new Set())
    expect(pluginEntriesUnderFault('?edit=new', SHEET_PLUGIN_GROUPS, sheetPluginEntries)).toBe(sheetPluginEntries)
  })

  it('点名的组不注册，其余照档案的顺序；可以点好几组', () => {
    const without = (ids: readonly string[]): string[] => names(SHEET_PLUGIN_GROUPS.filter(group => !ids.includes(group.id)).flatMap(group => group.plugins(context)))
    const under = (search: string): string[] => names(pluginEntriesUnderFault(search, SHEET_PLUGIN_GROUPS, sheetPluginEntries)(context))
    expect(under(`?${PROFILE_FAULT_PARAM}=note`)).toEqual(without(['note']))
    expect(under(`?edit=new&${PROFILE_FAULT_PARAM}=cf&${PROFILE_FAULT_PARAM}=filter`)).toEqual(without(['cf', 'filter']))
    expect(under(`?${PROFILE_FAULT_PARAM}=note`)).not.toContain('SHEET_NOTE_PLUGIN')
  })

  it('认不出的组名直接报错（写错了的用例不会悄悄地什么也不缺）', () => {
    expect(() => faultyGroups(`?${PROFILE_FAULT_PARAM}=notes`, SHEET_PLUGIN_GROUPS)).toThrow(/档案没有的插件组：notes/)
    expect(() => pluginEntriesUnderFault(`?${PROFILE_FAULT_PARAM}=`, SHEET_PLUGIN_GROUPS, sheetPluginEntries)).toThrow(/档案没有的插件组/)
  })
})

describe('测试构建的档案故障开关：文字文档（M6-P2 S9 spec §5.3，A17）', () => {
  it('没有这个参数：交回 doc@1 的注册本身', () => {
    expect(pluginEntriesUnderFault('', DOC_PLUGIN_GROUPS, docPluginEntries)).toBe(docPluginEntries)
  })

  it('按 doc@1 的组跳过：drawing 不注册图片的四个插件，hyperlink 不注册链接的两个，其余照档案的顺序', () => {
    const all = names(docPluginEntries(docContext))
    const under = (search: string): string[] => names(pluginEntriesUnderFault(search, DOC_PLUGIN_GROUPS, docPluginEntries)(docContext))
    const groupNames = (id: string): string[] => names(DOC_PLUGIN_GROUPS.find(group => group.id === id)?.plugins(docContext) ?? [])
    expect(groupNames('drawing')).toHaveLength(4)
    expect(groupNames('hyperlink')).toHaveLength(2)
    expect(under(`?${PROFILE_FAULT_PARAM}=drawing`)).toEqual(all.filter(name => !groupNames('drawing').includes(name)))
    expect(under(`?${PROFILE_FAULT_PARAM}=hyperlink`)).toEqual(all.filter(name => !groupNames('hyperlink').includes(name)))
  })

  it('组名按交来的档案认：表格的组名在文字文档里认不出，报错并列出 doc@1 的组', () => {
    expect(() => faultyGroups(`?${PROFILE_FAULT_PARAM}=note`, DOC_PLUGIN_GROUPS)).toThrow(/档案没有的插件组：note；档案的组是 core、drawing、hyperlink、find-replace/)
  })
})
