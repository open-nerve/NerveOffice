// 测试构建的档案故障开关（M3-P4 设计 §3.14，US-M3-15 的"档案不全"；M6-P2 S9 起文字文档也用，A17，@test-build）：编辑器页的地址带
// profileFault=<组>（可以带几个）时，这几组插件不注册，复现"插件没有完整载入"——打开自检据此报 profile-missing-hook。只在测试构建里：
// 两类编辑器（sheet-editor.ts、doc-editor.ts）在 e2e 分支里、注册插件之前动态引入它（任何一次创建都看地址，阅读、编辑与各种重建一致）；
// 生产构建里没有它（门禁 artifacts 按来源认出 editor/testing/）。
// 组由调用方按自己的档案交来（profile/sheet-profile.ts 的 SHEET_PLUGIN_GROUPS、profile/doc-profile.ts 的 DOC_PLUGIN_GROUPS）：这个文件不引用
// 任何档案，文字文档的分块不因它带上表格的包（tools/src/lint/doc-editor-closure.test.ts 核对）。认不出的组名直接报错，写错了的用例不会悄悄地
// 什么也不缺
import type { PluginEntry, ProfilePluginGroup } from '../profile/plugin-entry.ts'

/** 地址里的参数名 */
export const PROFILE_FAULT_PARAM = 'profileFault'

/** 地址的查询串里要跳过的插件组（按交来的档案的组认）；没有这个参数时为空。认不出的组名抛错 */
export function faultyGroups(search: string, groups: readonly { readonly id: string }[]): ReadonlySet<string> {
  const requested = new URLSearchParams(search).getAll(PROFILE_FAULT_PARAM)
  const known = new Set(groups.map(group => group.id))
  const unknown = requested.filter(id => !known.has(id))
  if (unknown.length > 0)
    throw new Error(`档案故障开关（${PROFILE_FAULT_PARAM}）里有档案没有的插件组：${unknown.join('、')}；档案的组是 ${[...known].join('、')}`)
  return new Set(requested)
}

/** 按档案注册插件，只是跳过地址里点名的组（顺序与档案相同；没有点名时交回档案的注册 entries 本身） */
export function pluginEntriesUnderFault<Context, Resource extends string>(
  search: string,
  groups: readonly ProfilePluginGroup<Context, Resource>[],
  entries: (context: Context) => PluginEntry[],
): (context: Context) => PluginEntry[] {
  const skipped = faultyGroups(search, groups)
  if (skipped.size === 0)
    return entries
  return context => groups.filter(group => !skipped.has(group.id)).flatMap(group => group.plugins(context))
}
