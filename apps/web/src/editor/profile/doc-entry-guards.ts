// 文字文档的入口守卫与过渡期守卫（M6-P2 S5 spec §5）：隐藏菜单不会停用命令与快捷键，本期不提供与以后的 Phase 才开放的命令
// 在执行前取消（Facade 的 BeforeCommandExecute：订阅者把 cancel 设为 true，命令不执行，也不进撤销栈），并说明原因。
// 与表格档案的守卫（entry-guards.ts）分开：不沿用表格对 doc.command.insert-doc-image 与 doc.command.inner-paste 按参数的拦截
// （文字文档的粘贴另由 doc-paste-policy.ts 只收纯文本）。
// 判定是纯函数（docGuardMessage：按打开方式给出要说的话）；说明由调用处显示（doc-editor.ts 经 Facade 的 showMessage）。
// 装的时机（doc-editor.ts）：创建文档之前，作为第一个执行前订阅者，销毁时才退订。Facade 在第一个订阅者出现时才向命令服务注册它的监听，
// 这样它排在 SDK 插件就绪时注册的监听之前（同表格 sheet-editor.ts 写明的不变量）。
// 出处是 1.0.1 安装包里 lib/es/index.js 的行号
import type { IDisposable } from '@univerjs/core'
import type { FUniver } from '@univerjs/core/facade'
import type { EditorAccess } from '../editor-access.ts'
import type { GuardedCommand } from './entry-guards.ts'
import { DOC_LATER_MESSAGE, DOC_READ_ONLY_MESSAGE, DOC_UNSUPPORTED_MESSAGE } from './doc-locale.ts'

/** 本期不提供的功能（M0 的 15 个，spikes/m0/src/harness/doc-policy.ts 的 UNSUPPORTED_DOC_COMMANDS，原样）：版式切换、页面设置、分隔符与分节、页眉页脚、形状 */
export const DOC_UNSUPPORTED_COMMANDS: readonly GuardedCommand[] = [
  { id: 'doc.command.switch-mode', source: 'docs-ui :10818（切换版式：改写 documentFlavor，平台只用 MODERN）' },
  { id: 'docs.command.page-setup', source: 'docs-ui :16170（页面设置的写入：改写纸张与 documentFlavor）' },
  { id: 'docs.operation.open-page-setting', source: 'docs-ui :16274（打开页面设置）' },
  { id: 'doc.command.insert-section-break', source: 'docs :2432（插入分节符）' },
  { id: 'doc.command.insert-column-break', source: 'docs :2477（插入分栏符）' },
  { id: 'docs.operation.insert-section-break', source: 'docs-ui :15905（菜单的插入分节符）' },
  { id: 'docs.operation.insert-column-break', source: 'docs-ui :15889（菜单的插入分栏符）' },
  { id: 'doc.command.update-section', source: 'docs :2372（改分节的设置）' },
  { id: 'doc.command.core-header-footer', source: 'docs-ui :14317（编辑页眉页脚）' },
  { id: 'doc.command.create-header-footer', source: 'docs :1714（创建页眉页脚）' },
  { id: 'doc.command.open-header-footer-panel', source: 'docs-ui :14362（打开页眉页脚面板）' },
  { id: 'doc.command.set-section-header-footer-link', source: 'docs :2109（页眉页脚链接到前一节）' },
  { id: 'sidebar.operation.doc-header-footer-panel', source: 'docs-ui :14295（页眉页脚的侧栏）' },
  { id: 'doc.command.insert-float-shape.rectangle', source: 'docs-drawing-ui :932（插入矩形：写入 SVG 的 data URL）' },
  { id: 'doc.command.insert-float-shape.ellipse', source: 'docs-drawing-ui :933（插入椭圆：写入 SVG 的 data URL）' },
]

/** 过渡期守卫的命令：在写明的 Phase 由正式的入口代替，到时从这张表里去掉（表格的 2 个在 M6-P3 S4 去掉，位置由表格守卫判定；链接的 3 个在 M6-P4 S3 去掉，平台接管了这些命令，doc-links/） */
export interface TransitionalCommand extends GuardedCommand {
  readonly opensIn: 'M6-P4'
}

export const DOC_TRANSITIONAL_COMMANDS: readonly TransitionalCommand[] = [
  { id: 'doc.command.insert-float-image', source: 'docs-drawing-ui :879（插入图片：选择文件、粘贴与拖入的图片文件都经过它）', opensIn: 'M6-P4' },
  { id: 'doc.command.insert-doc-image', source: 'docs-drawing :10（底层的插入图片，上面之外的调用方也经过它）', opensIn: 'M6-P4' },
]

/**
 * 只在编辑时有意义的界面操作：能编辑时照常执行，只读时取消并说明。它们自己不改文档，SDK 的文档权限与只读防火墙管不着；
 * 改文档的命令不用列，那两处会拦（并说同样的话）
 */
export const DOC_EDIT_ONLY_COMMANDS: readonly GuardedCommand[] = [
  { id: 'doc.operation.show-hyper-link-edit-popup', source: 'docs-hyper-link-ui :641（打开链接的对话框：平台接管之后在 doc-links/link-policy.ts。只读时功能区与右键菜单都没有，快捷键 Ctrl/Cmd+K 还在）' },
]

const UNSUPPORTED_IDS: ReadonlySet<string> = new Set(DOC_UNSUPPORTED_COMMANDS.map(guarded => guarded.id))
const TRANSITIONAL_IDS: ReadonlySet<string> = new Set(DOC_TRANSITIONAL_COMMANDS.map(guarded => guarded.id))
const EDIT_ONLY_IDS: ReadonlySet<string> = new Set(DOC_EDIT_ONLY_COMMANDS.map(guarded => guarded.id))

/**
 * 这条命令要不要取消，取消时说什么：不守卫的交回 undefined。只读时一律说只读（与 SDK 拒绝时的提示相同，doc-locale.ts）：
 * 查看者即使功能开放了也不能改，不说"以后开放"
 */
export function docGuardMessage(commandId: string, access: EditorAccess): string | undefined {
  const later = TRANSITIONAL_IDS.has(commandId)
  const unavailable = UNSUPPORTED_IDS.has(commandId) || later
  if (access === 'read')
    return unavailable || EDIT_ONLY_IDS.has(commandId) ? DOC_READ_ONLY_MESSAGE : undefined
  if (!unavailable)
    return undefined
  return later ? DOC_LATER_MESSAGE : DOC_UNSUPPORTED_MESSAGE
}

export interface DocEntryGuardOptions {
  /** 这次以什么方式打开：决定说明的说法 */
  readonly access: EditorAccess
  /** 取消之后说明原因（调用处显示：doc-editor.ts 经 Facade 的 showMessage） */
  readonly notify: (message: string) => void
}

/** 装上守卫：交回的 dispose 退订，可以重复调用 */
export function installDocEntryGuards(univerAPI: FUniver, options: DocEntryGuardOptions): IDisposable {
  return univerAPI.addEvent(univerAPI.Event.BeforeCommandExecute, (event) => {
    const message = docGuardMessage(event.id, options.access)
    if (message === undefined)
      return
    event.cancel = true
    options.notify(message)
  })
}
