// 档案里的一个插件：插件类、配置，以及按这份配置注册的方法。
// 配置原样留在条目上，单元测试据此核对影响数据的配置（插件档案 v1 §1、§4）
import type { Plugin, PluginCtor, Univer } from '@univerjs/core'

export interface PluginEntry {
  readonly plugin: PluginCtor<Plugin>
  readonly config: unknown
  readonly register: (univer: Univer) => void
}

/** 配置的类型取自插件的构造参数，与 `Univer.registerPlugin` 的检查相同。 */
export function pluginEntry<T extends PluginCtor<Plugin>>(plugin: T, config?: ConstructorParameters<T>[0]): PluginEntry {
  return {
    plugin,
    config,
    register: univer => univer.registerPlugin(plugin, config),
  }
}

/**
 * 档案里的一组插件（表格 sheet@1 与文字文档 doc@1 的组形状相同，上下文与资源名按档案）：组名、这一组写进快照的资源名
 * （插件档案 v1 §3，contracts 的白名单里的名称；运行时以注册的资源 hook 为准，打开自检核对）与按上下文给出的插件
 */
export interface ProfilePluginGroup<Context, Resource extends string> {
  readonly id: string
  readonly resources: readonly Resource[]
  readonly plugins: (context: Context) => readonly PluginEntry[]
}
