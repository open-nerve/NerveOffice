// 探针的快捷键清单（只在测试构建里）：表格的探针（e2e-probe.ts）与文字文档的探针（doc-probe.ts）共用，M6-P2 S5 从 e2e-probe.ts 挪出来。
// 快捷键服务（internal-api 的 IShortcutService，已登记）的 getAllShortcuts 列出 SDK 当前注册的全部快捷键（Facade 的 FShortcut 只能派发，
// 列不出来），只读的快捷键回归逐个按遍（M2-P6 复核 F1、F2 之后）。只引用不连带表格的出口：文字文档的探针分块不带表格的包
import type { Univer } from '@univerjs/core'
import { IShortcutService } from '../internal-api/common-ui.ts'
import { injectorOf } from '../internal-api/common.ts'

type ShortcutItem = ReturnType<IShortcutService['getAllShortcuts']>[number]

/**
 * SDK 注册的一个快捷键（快捷键服务 getAllShortcuts 的一项，只取 E2E 用到的字段）。绑定是 KeyCode 与修饰键（MetaKeys）的组合；
 * SDK 按页面的平台取其一：苹果的平台先看 mac，Windows 先看 win，Linux 先看 linux，都没有时用 binding（ui 的 shortcut.service.ts 的
 * _getBindingFromItem）。E2E 按同样的规则算出这个页面上要按的组合（tests/e2e/support/keyboard.ts）
 */
export interface ProbeShortcut {
  /** 按下时执行的命令 */
  readonly id: string
  readonly binding: number | undefined
  readonly mac: number | undefined
  readonly win: number | undefined
  readonly linux: number | undefined
  /** 同一个组合有几项时，先看优先级高的 */
  readonly priority: number
  /** 有没有前提条件：有的话只在满足时派发（例如单元格编辑器开着） */
  readonly conditional: boolean
}

export function toProbeShortcut(item: ShortcutItem): ProbeShortcut {
  return {
    id: item.id,
    binding: item.binding,
    mac: item.mac,
    win: item.win,
    linux: item.linux,
    priority: item.priority ?? 0,
    conditional: item.preconditions !== undefined || item.eventPreconditions !== undefined,
  }
}

/** SDK 当前注册的全部快捷键（每次调用时重新读取） */
export function registeredShortcuts(univer: Univer): readonly ProbeShortcut[] {
  return injectorOf(univer).get(IShortcutService).getAllShortcuts().map(toProbeShortcut)
}
