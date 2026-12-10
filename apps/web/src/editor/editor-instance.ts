// 两类编辑器共用的实例部件（M6-P2 S3，原在 sheet-editor.ts）：创建 Univer、容器上的打开方式标记与就绪的时限。
// 文字文档的编辑器也引用这里：这个文件与它引用的都只经不连带表格的内部 API 出口（internal-api/common.ts），文字文档的分块不带表格的包
import type { ILanguagePack } from '@univerjs/core'
import type { EditorAccess } from './editor-access.ts'
import type { createResourceLoadGuard } from './internal-api/common.ts'
import { LocaleType, LogLevel, Univer } from '@univerjs/core'
import { defaultTheme } from '@univerjs/themes'
import { editorIdentityOverride } from './identity/editor-authz-io.service.ts'
import { disposalSafeLocaleOverride } from './internal-api/common.ts'

/**
 * 容器上写着这一个编辑器的打开方式（读、写）：创建时写上，销毁时去掉。E2E 据此认出换上的是哪一个编辑器（模式切换一律重建，
 * 新旧两个先后用同一个容器）
 */
export const EDITOR_ACCESS_ATTRIBUTE = 'data-editor-access'

/** 创建之后到就绪的时限（表格：渲染与主线程的 IMAGE() 限制，公式 Worker 的握手另由它的生命周期监听识别；文字文档：渲染） */
export const READY_TIMEOUT_MS = 20_000

export interface EditorUniverOptions {
  readonly access: EditorAccess
  /** 界面语言：只用中文，各类编辑器按档案合并各自的语言包 */
  readonly locale: ILanguagePack
  /** 这个编辑器的资源守卫（一个 Univer 一个） */
  readonly resourceGuard: ReturnType<typeof createResourceLoadGuard>
}

/**
 * override：编辑器身份（授权服务按 access 回答）、销毁之后不抛错的语言服务（internal-api 的 disposalSafeLocaleOverride）与资源守卫
 * （资源管理服务只能在这里换掉：注入器构造时就被资源加载服务取走，internal-api 的 createResourceLoadGuard）。三者互不相干，
 * 都早于插件注册与 Facade 的订阅
 */
export function createEditorUniver(options: EditorUniverOptions): Univer {
  return new Univer({
    locale: LocaleType.ZH_CN,
    locales: { [LocaleType.ZH_CN]: options.locale },
    theme: defaultTheme,
    logLevel: LogLevel.WARN,
    // 核心注入器里换掉的三项：授权服务按打开方式回答（ADR-009）；语言服务销毁之后不抛错——SDK 有销毁之后才到点、还会调用它的计时器
    // （公式计算的进度），切换一律重建，旧的编辑器销毁之后到点就是一条没接住的页面异常（internal-api 的 disposalSafeLocaleOverride）；
    // 资源管理服务换成只观察的资源守卫（M3-P4 的打开自检，internal-api 的 createResourceLoadGuard）
    override: [...editorIdentityOverride(options.access), ...disposalSafeLocaleOverride(), ...options.resourceGuard.override],
  })
}
