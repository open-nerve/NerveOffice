// 文字文档的只读守卫（M6-P2 S5 spec §3；插件档案 v1 §5.2 的"本地权限点 + mutation 防火墙"）：以只读打开时装上。
// 照 M0 的组合方案（spikes/m0/src/harness/read-mode.ts 的 combined：整份文档设为只读 + 防火墙 + 撤销重做），按 1.0.1 调整；
// 与表格的只读守卫（read-only-guard.ts）同一个口径，不引用它：它连带表格的内部 API 出口与只读界面的处理。
// 1. mutation 防火墙：BeforeCommandExecute 上取消变更计数会认作修改的命令（同一个函数 isDocumentChange、同一份排除名单），
//    由此只读时变更计数会认作修改的一律取消。编辑器内部文档（其他单元）的写入、带 onlyLocal 等标记的、排除名单里的不拦。
//    被取消的命令不执行、不进撤销栈：Facade 抛出 CanceledError，命令服务接住，调用方拿到 false，不是页面错误。
//    另外取消只读时没有意义的界面操作（DOC_READ_ONLY_GUARDED_COMMANDS），并藏起查找面板里的"替换 / 高级查找"（advanced-find.ts）；
// 2. 撤销与重做：BeforeUndo、BeforeRedo 取消（重做直接重放 mutation）；clearUndoStack 清空这份文档的撤销栈；
// 3. 整份文档设为只读（applyDocumentReadOnly）：docs 的 FDocumentPermission.setReadOnly() 执行 doc.command.set-permission，
//    不配置 objectPermissionTypes 时只改本地权限点（core 的 ObjectPermissionService.setPoint 不支持这类对象时只加入或更新权限点），
//    不执行 mutation、不写 DOC_OBJECT_PERMISSION_PLUGIN（M0-P3 报告 §5.3；1.0.1 核对）。之后 docs 的 DocPermissionController
//    在执行前拒绝编辑类命令，经 ui 的 ErrorController 弹出提示（文字改成只读的说法：profile/doc-locale.ts）。
// 装的顺序（doc-editor.ts）：创建文档之前装上（与表格相同：防火墙与撤销拦截在打开的过程中也生效；Facade 在第一个订阅者出现时才向
// 命令服务注册执行前监听，docs 的 DocPermissionController 在文档插件就绪时、也就是创建文档的过程中才注册，排在它后面，所以 mutation
// 先由防火墙取消，SDK 不再报）→ 创建文档之后 applyDocumentReadOnly（set-permission 是命令、不是 mutation，防火墙不拦；M0 的写法是
// 先设只读再装防火墙，1.0.1 里不需要这个先后）→ 就绪时 clearUndoStack。
// 模式切换一律重建（M3-P2 设计 §3.1）：只在以只读创建时装上，随编辑器一起销毁；权限点随文档一起销毁，不恢复
import type { IDisposable, Univer } from '@univerjs/core'
import type { FUniver } from '@univerjs/core/facade'
import type { ChangeClassifierConfig } from '../change-tracking/change-classifier.ts'
import type { GuardedCommand } from '../profile/entry-guards.ts'
import { isDocumentChange } from '../change-tracking/change-classifier.ts'
import { toCommandRecord } from '../change-tracking/command-event.ts'
import { injectorOf, IUndoRedoService } from '../internal-api/common.ts'
import { hideAdvancedFind } from './advanced-find.ts'

/**
 * 只读时在执行前取消的界面操作（与表格的 READ_ONLY_GUARDED_COMMANDS 同一个口径，去掉表格专属的快速求和）：它们不改文档（防火墙管不着），
 * 但只读时打开的界面只会得到失败的提示，或者列出用不了的编辑功能
 */
export const DOC_READ_ONLY_GUARDED_COMMANDS: readonly GuardedCommand[] = [
  {
    id: 'ui.operation.open-replace-dialog',
    source: 'find-replace 1.0.1 的 lib/es/index.js:774（打开替换，或在查找面板里展开"替换 / 高级查找"；docs-find-replace 用同一个面板）。'
      + '替换会改内容：只读时写入被拦下，面板只会提示替换失败（与表格的 DEF-028 同一个口径）。查找照常；面板上的那个链接只读时藏起来（advanced-find.ts）',
  },
  {
    id: 'ui.operation.open-feature-search',
    source: 'ui 1.0.1 的 lib/es/index.js:1960（打开"搜索功能"面板，快捷键 Ctrl/Cmd+Shift+P）。面板的候选项直接取自菜单登记、不看界面上隐藏了什么，'
      + '只读时列出的都是编辑功能，执行时被拦下（UR-028，同表格）。代价：只读时没有"搜索功能"面板',
  },
]

const DOC_READ_ONLY_GUARDED_IDS: ReadonlySet<string> = new Set(DOC_READ_ONLY_GUARDED_COMMANDS.map(command => command.id))

/** 整份文档设为只读用到的 Facade：docs 的 FDocument 与它的 getPermission()（FDocumentPermission） */
export interface ReadOnlyDocument {
  readonly getId: () => string
  readonly getPermission: () => {
    readonly setReadOnly: () => Promise<void>
    readonly canEdit: () => boolean
  }
}

export interface DocReadOnlyGuard {
  /**
   * 创建文档之后调用：整份文档设为只读，等它完成。Facade 不看命令的结果（setReadOnly 照样兑现），所以设完再问一次，仍可编辑时报错：
   * 只靠防火墙时内容同样不变，但界面没有只读的提示、看起来像能编辑，按意外处理（编辑器加载失败）
   */
  readonly applyDocumentReadOnly: (document: ReadOnlyDocument) => Promise<void>
  /** 就绪时调用：清空这份文档的撤销栈（以只读创建时本来就空，照样清一次） */
  readonly clearUndoStack: () => void
  /** 移除订阅与查找面板的样式；权限点不恢复（随文档销毁）。可以重复调用 */
  readonly dispose: () => void
}

/** config 与变更计数的判定用同一份（本文档的 unitId、排除名单），防火墙的条件因此与它一致 */
export function installDocReadOnlyGuard(univer: Univer, univerAPI: FUniver, config: ChangeClassifierConfig): DocReadOnlyGuard {
  const { unitId } = config
  const subscriptions: IDisposable[] = [
    univerAPI.addEvent(univerAPI.Event.BeforeCommandExecute, (event) => {
      if (isDocumentChange(toCommandRecord(event), config) || DOC_READ_ONLY_GUARDED_IDS.has(event.id))
        event.cancel = true
    }),
    univerAPI.addEvent(univerAPI.Event.BeforeUndo, (event) => {
      event.cancel = true
    }),
    univerAPI.addEvent(univerAPI.Event.BeforeRedo, (event) => {
      event.cancel = true
    }),
  ]
  const showAdvancedFind: (() => void)[] = [hideAdvancedFind()]

  return {
    async applyDocumentReadOnly(document) {
      const id = document.getId()
      if (id !== unitId)
        throw new Error(`交来的文档 ${id} 不是这个只读守卫的文档 ${unitId}`)
      const permission = document.getPermission()
      await permission.setReadOnly()
      if (permission.canEdit())
        throw new Error(`文档 ${unitId} 设为只读之后仍可编辑：核对 SDK 的 doc.command.set-permission`)
    },
    clearUndoStack() {
      injectorOf(univer).get(IUndoRedoService).clearUndoRedo(unitId)
    },
    dispose() {
      for (const subscription of subscriptions.splice(0))
        subscription.dispose()
      for (const show of showAdvancedFind.splice(0))
        show()
    },
  }
}
