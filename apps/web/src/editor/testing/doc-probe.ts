// 文字文档的 E2E 探针（M6-P2 S3 spec §4）：只在测试构建里（vite build --mode e2e），由 createDocEditor 在就绪之后动态引入并装上，
// 用法与表格的探针（e2e-probe.ts）相同。生产构建里那个分支与这个分块都被去掉（门禁 artifacts 按构建产物核对，S4 接上页面之后）。
// 挂在 window.__nerveDocProbe：与表格的 __nerveEditorProbe 同名而类型不同时，web 与 E2E 两份 tsconfig 都报 TS2717，表格的 spec 又直接读它
// （spec §6）。内容：Univer 实例、Facade 与这份文档（FDocument，E2E 经它执行公开的编辑）、内存里的快照（与编辑器的捕获相同）、
// 本地修改序号、打开自检的结果与装上之后的命令日志（./command-log.ts，与表格的探针共用）。
// M6-P2 S5 另加（spec §9）：
// - 已注册的菜单项（./menu-registry.ts）与快捷键（./probe-shortcuts.ts，与表格的探针共用）：隐藏清单的 id 是否真实存在、只读时的快捷键回归；
// - 这一页的隐藏与守卫的清单（policy）：与编辑器装的是同一份（profile/doc-ui-config.ts、doc-entry-guards.ts、read-only/doc-read-only.ts），
//   E2E 引用不到它们（它们引用 SDK 与语言包），经这里取，核对每一项在运行时存在、确实生效；
// - 视图状态（spec §10）：屏幕上现在的选区与滚动位置（doc-view-state.ts 的取出），E2E 核对重建之后确实恢复了。不用编辑器交给会话层的
//   viewState：恢复完成之前那里交回待恢复的一份（连着切换时不丢），恢复没成也看不出来；
// - 主视口排好了没有（SDK 自己的判断 isViewportReady：画布有了大小、正文的位置算好了）：E2E 核对交互屏障一撤掉正文就已排好，
//   不再空白一阵（UR-044，docs-ui 补丁）；
// - docs-drawing 的 Facade（插入图片，只读入口清单的图片一项用）：编辑器自己不引用它。它只往 FDocument 上加方法、不注册插件与服务，
//   随探针在就绪之后加载，已有的文档对象同样拿得到这些方法（同表格的 probe-facades.ts）。
// M6-P2 S10 另加 SDK 挂着的右键菜单（contextMenus，同表格的探针）：页面自检核对只读时不挂正文的右键菜单、能编辑时挂上。
// M6-P3 S10 另加 SDK 自己的 `/` 菜单请求（slashMenuRequests）：slash.spec.ts 按请求数判断 SDK 开没开 `/` 菜单，不靠等几帧看菜单在不在。
// M6-P3 S4 另加图片画在页面上的位置（drawingRect）：tables.spec.ts 从那里拖动图片，表格守卫取消之后核对图片回到了原处。
// 只引用文字文档与共用的部分，不连带表格的包
import type { Univer } from '@univerjs/core'
import type { FUniver } from '@univerjs/core/facade'
import type { FDocument } from '@univerjs/docs/facade'
import type { DocViewState } from '../doc-view-state.ts'
import type { OpenCheck } from '../profile/open-check.ts'
import type { ProbeCommand } from './command-log.ts'
import type { ProbeMenuItem } from './menu-registry.ts'
import type { ProbeShortcut } from './probe-shortcuts.ts'
import { contextMenuHosts, docDrawingRect, watchDocSlashMenuRequests } from '../internal-api/common-ui.ts'
import { DOC_EDIT_ONLY_COMMANDS, DOC_TRANSITIONAL_COMMANDS, DOC_UNSUPPORTED_COMMANDS } from '../profile/doc-entry-guards.ts'
import { DOC_HIDDEN_MENU_ITEMS } from '../profile/doc-ui-config.ts'
import { DOC_READ_ONLY_GUARDED_COMMANDS } from '../read-only/doc-read-only.ts'
import { startCommandLog } from './command-log.ts'
import { registeredMenus } from './menu-registry.ts'
import { registeredShortcuts } from './probe-shortcuts.ts'
import '@univerjs/docs-drawing/facade'

/** 这一页的隐藏与守卫的清单（id），与编辑器装的是同一份 */
export interface DocProbePolicy {
  /** 隐藏的菜单项：M0 的 30 项、3 个右键子菜单父项与过渡期的各项（profile/doc-ui-config.ts） */
  readonly hiddenMenus: readonly string[]
  /** 不支持的命令：M0 的 15 个（profile/doc-entry-guards.ts） */
  readonly unsupportedCommands: readonly string[]
  /** 过渡期守卫的命令（同上） */
  readonly transitionalCommands: readonly string[]
  /** 只在编辑时有意义、只读时取消并说明的命令（同上，M6-P4 S3） */
  readonly editOnlyCommands: readonly string[]
  /** 只读时另外取消的命令（read-only/doc-read-only.ts） */
  readonly readOnlyCommands: readonly string[]
}

/** 编辑器装的清单（只取 id） */
const POLICY: DocProbePolicy = {
  hiddenMenus: DOC_HIDDEN_MENU_ITEMS.map(item => item.id),
  unsupportedCommands: DOC_UNSUPPORTED_COMMANDS.map(command => command.id),
  transitionalCommands: DOC_TRANSITIONAL_COMMANDS.map(command => command.id),
  editOnlyCommands: DOC_EDIT_ONLY_COMMANDS.map(command => command.id),
  readOnlyCommands: DOC_READ_ONLY_GUARDED_COMMANDS.map(command => command.id),
}

export interface DocEditorProbe {
  readonly univer: Univer
  /** 编辑器的 Facade */
  readonly univerAPI: FUniver
  /** 这份文档：E2E 经它执行公开的编辑 */
  readonly document: FDocument
  /** 内存里的快照，与编辑器的捕获相同（JSON.stringify(save())） */
  readonly snapshot: () => string
  /** 编辑器的本地修改序号（变更计数，与保存读的是同一个） */
  readonly changeSeq: () => number
  /** 这个编辑器的打开自检的结果（与 DocEditor.openCheck 相同） */
  readonly openCheck: OpenCheck
  /** 装上探针之后的命令日志：序号大于 after 的各条（默认全部） */
  readonly commands: (after?: number) => readonly ProbeCommand[]
  /** SDK 当前注册的全部快捷键（每次调用时重新读取） */
  readonly shortcuts: () => readonly ProbeShortcut[]
  /** 已注册的菜单项：功能区、右键菜单与浮动工具栏，展开子菜单（每次调用时重新读取） */
  readonly menus: () => readonly ProbeMenuItem[]
  /**
   * SDK 现在挂着的右键菜单（internal-api 的 contextMenuHosts，右键菜单宿主服务里登记的 hostId；每次调用时重新读取）：正文的右键菜单是
   * desktop-context-menu，只读档案（contextMenu: false）不挂，能编辑时挂上。页面自检按它判定，不靠等几帧看菜单出没出现（M6-P2 S10）
   */
  readonly contextMenus: () => readonly string[]
  /**
   * 装上探针之后这份文档的 SDK 发出的 `/` 菜单请求的次数（internal-api 的 watchDocSlashMenuRequests；每次调用时现读）。SDK 判定要开它的
   * `/` 菜单时同步发出请求，菜单之后可能来不及渲染、或者渲染之后很快被关上，所以 E2E 按请求数判断 SDK 开没开菜单（M6-P3 S10）。
   * 装上时数不了（没有渲染服务或这份文档的渲染单元）就在这里抛出原因，不当作 0
   */
  readonly slashMenuRequests: () => number
  /**
   * 这份文档里一张图片现在画在页面上的位置（internal-api 的 docDrawingRect；每次调用时现读）：看的是画上去的对象，拖动时跟着鼠标走，
   * 不是图片的数据。没有这张图片的对象时为 undefined（M6-P3 S4）
   */
  readonly drawingRect: (drawingId: string) => ReturnType<typeof docDrawingRect>
  /** 这一页的隐藏与守卫的清单 */
  readonly policy: DocProbePolicy
  /** 屏幕上现在的视图状态（每次调用时现读；不同于 DocEditor.viewState，恢复完成之前也不交回待恢复的那一份） */
  readonly viewState: () => DocViewState | undefined
  /** 主视口排好了没有（每次调用时现问 SDK）；没有主视口时为假 */
  readonly viewportReady: () => boolean
}

declare global {
  interface Window {
    /** 只在测试构建里有 */
    __nerveDocProbe?: DocEditorProbe
  }
}

export interface DocProbeTarget {
  readonly univer: Univer
  readonly univerAPI: FUniver
  readonly document: FDocument
  readonly changeSeq: () => number
  readonly openCheck: OpenCheck
  readonly viewState: () => DocViewState | undefined
  readonly viewportReady: () => boolean
}

/** 装上探针，返回移除它的函数（编辑器销毁时调用：退订命令事件；已经换成别的探针时不动 window 上的那个） */
export function installDocProbe({ univer, univerAPI, document, changeSeq, openCheck, viewState, viewportReady }: DocProbeTarget): () => void {
  const log = startCommandLog(univerAPI, changeSeq)
  const slashRequests = watchSlashMenuRequests(univer, document)
  const probe: DocEditorProbe = {
    univer,
    univerAPI,
    document,
    snapshot: () => JSON.stringify(document.save()),
    changeSeq,
    openCheck,
    commands: log.commands,
    shortcuts: () => registeredShortcuts(univer),
    menus: () => registeredMenus(univer),
    contextMenus: () => contextMenuHosts(univer),
    slashMenuRequests: () => slashRequests.count(),
    drawingRect: drawingId => docDrawingRect(univer, document.getId(), drawingId),
    policy: POLICY,
    viewState,
    viewportReady,
  }
  window.__nerveDocProbe = probe
  return () => {
    log.dispose()
    slashRequests.dispose()
    if (window.__nerveDocProbe === probe)
      delete window.__nerveDocProbe
  }
}

/** 开始数这份文档的 SDK 发出的 `/` 菜单请求；数不了时装探针照常，读的时候抛出原因 */
function watchSlashMenuRequests(univer: Univer, document: FDocument): { readonly count: () => number, readonly dispose: () => void } {
  try {
    return watchDocSlashMenuRequests(univer, document.getId())
  }
  catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    return {
      count: () => {
        throw new Error(`数不了 SDK 的 \`/\` 菜单请求：${reason}`)
      },
      dispose: () => {},
    }
  }
}
