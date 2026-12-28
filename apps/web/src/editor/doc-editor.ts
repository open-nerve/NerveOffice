// 文字文档编辑器（M6-P2 S3，P2 设计 §3.3）：这份文字文档的快照在 Univer 里怎么编辑、怎么捕获。请求、保存状态与界面由编辑器页负责（S4 装配）。
// 写法照表格编辑器（sheet-editor.ts）：一页一份文档、整页加载与卸载；能不能编辑在创建时决定（access）；阅读与编辑之间一律重建。
// 顺序（S3 spec §3.2）：
// 1. 解析快照（不合格报 snapshot-invalid，什么都不建）；加载时的规范（doc-normalize.ts，S6：版式改为 MODERN、去掉页眉页脚与多余的分节符，
//    建文档之前做，阅读与编辑显示的都是规范后的内容，不经命令、不进撤销栈）；容器写上打开方式（editor-instance.ts 的 EDITOR_ACCESS_ATTRIBUTE），销毁时去掉；
// 2. 资源守卫（只看文字文档的 hook）与 Univer（editor-instance.ts：身份替换、销毁之后不抛错的语言服务、资源守卫；语言包 DOC_ZH_CN）。
//    编辑时在建 Univer 之前装上输入策略（doc-input/input-policy.ts：M6-P3 S2 输入法事件的归一，S3 `/` 的接管与平台菜单；测试构建里地址带
//    inputPolicy=off 时不装，testing/input-policy-switch.ts）：它在窗口的捕获阶段监听，要排在 SDK 的快捷键服务之前（S3 spec §1.3、§6.2）。
//    建 Univer 抛错时当即撤掉；建成之后登记它的销毁，先于 Univer 执行；
// 3. 本实例的图片服务（images/platform-image-io.ts：读取用页面交来的许可，没有许可时安全关闭，读取与上传都不进行）；
//    按 doc@1 档案注册插件（图片服务交给 Drawing；测试构建里经档案故障开关 testing/profile-fault.ts，地址点名的组不注册）；FUniver.newAPI；
// 4. 创建文档之前装上监听：入口守卫（profile/doc-entry-guards.ts，S5：第一个执行前订阅者，取消时说明）、
//    编辑时的表格守卫（profile/doc-table-guards.ts，M6-P3 S4：排在入口守卫之后；单元格里不嵌套表格、不把图片挪进去，取消时说明）、
//    表格前后的段落（profile/doc-table-paragraph-guard.ts，M6-P4 S2：正文的变更执行之前补上缺的段落，内容不从画面上消失）与浮动图片
//    旁边的删除键（profile/doc-anchor-delete.ts，同一步：先把光标挪过零宽的锚点），都只在编辑时；前一个只取消写坏正文末尾的变更、
//    只读时的只读守卫（read-only/doc-read-only.ts，S5：防火墙、撤销重做的拦截，与变更计数同一份判定）、
//    变更计数（change-tracking/change-counter.ts；编辑时规范改动了内容就从 1 起，随第一次捕获保存，阅读时只显示、从 0 起）、
//    生命周期（不装 IMAGE() 的限制：文字文档不注册公式引擎）、
//    组合输入（页面自己的界面里的不算），加载过程中的命令也看得到；
// 5. 取出快照里的资源（打开自检的"之前"一侧：SDK 会改动交给它的对象）；createDocument，核对 unitId；
// 6. 刚建好时第一次打开自检（profile/open-check.ts）；装上内容进来的几条路（doc-content.ts，M6-P4：粘贴、链接、图片、拖放；所属的插件
//    没有注册时不接管，A17）；编辑时接管表格的行列命令（doc-tables/table-policy.ts，M6-P4 S11）；输入策略接上文档（读正文与选区、按命令的 id 执行，S3 spec §6.2）；只读时整份文档设为只读（没设成报
//    read-only-failed）；等渲染完成（READY_TIMEOUT_MS），SDK 排不出来的报 layout-failed；只读时清空本文档的撤销栈；就绪之后再核对一次 hook
//    集合与加载问题；
// 7. 测试构建：装上探针（testing/doc-probe.ts，window.__nerveDocProbe）。探针、档案故障开关与输入策略开关都只能动态引入（lint），生产构建里这些分支与分块都被去掉。
// 任何一步失败都按相反的顺序销毁已经创建的一切并抛出（加载的各个阶段抛 DocEditorLoadError，带原因；其余意外的错误原样抛出），
// 页面显示"编辑器加载失败"。打开自检的失败不是加载失败：编辑器照常返回，结果在 openCheck 上，能不能编辑由编辑器页决定。
// 建好之后：重建时交来的视图状态（doc-view-state.ts，S5）等主视口排好再恢复选区与滚动位置，不挡创建、不让创建失败，编辑器销毁时停下。
// 接口对齐会话层的 ModeEditor（S4 由装配接上）：表格专属的成员（单元格编辑、公式收齐，ADR-027 §4 名字不改）按固定值回答；面板防抖与表格
// 共用 panel-debounce-watch.ts（SDK 右侧侧栏里段落设置的行距攒着还没写进文档的输入，M6-P2 的 Codex 合并前评审 CX2）。
// 视图状态（S5 spec §10）：阅读与编辑之间重建时，重建之前取出（viewState）、重建之后恢复正文里的主选区与主视口的滚动位置；
// 选区与滚动经内部 API 的窄封装读（internal-api 的 doc-view.ts），设选区经 Facade。
// 这个文件与它静态引用到的都不连带表格与公式的包（tools/src/lint/doc-editor-closure.test.ts 核对；S4 再按构建产物核对）
import type { Univer } from '@univerjs/core'
import type { FDocument } from '@univerjs/docs/facade'
import type { ChangeClassifierConfig } from './change-tracking/change-classifier.ts'
import type { ChangeCounter } from './change-tracking/change-counter.ts'
import type { CleanupStack } from './cleanup-stack.ts'
import type { CompositionWatch } from './composition-watch.ts'
import type { DocContent } from './doc-content.ts'
import type { DocInputPolicy } from './doc-input/input-policy.ts'
import type { DocViewAccess, DocViewState } from './doc-view-state.ts'
import type { DocumentSnapshot } from './document-snapshot.ts'
import type { EditorAccess } from './editor-access.ts'
import type { ImageInputState } from './images/image-input-state.ts'
import type { EditorImageAccess } from './images/platform-image-io.ts'
import type { EditorLifecycle, LifecycleWatch } from './lifecycle-watch.ts'
import type { PanelDebounceWatch } from './panel-debounce-watch.ts'
import type { OpenCheck } from './profile/open-check.ts'
import type { UncommittedInput } from './uncommitted-input.ts'
import { UniverInstanceType } from '@univerjs/core'
import { FUniver } from '@univerjs/core/facade'
import { withDeadline } from './async-tools.ts'
import { createChangeCounter } from './change-tracking/change-counter.ts'
import { createCleanupStack } from './cleanup-stack.ts'
import { watchComposition } from './composition-watch.ts'
import { installDocBlockHandle } from './doc-block-handle.ts'
import { installDocContent } from './doc-content.ts'
import { DocEditorLoadError } from './doc-editor-error.ts'
import { installDocInputPolicy } from './doc-input/input-policy.ts'
import { REPLACE_SELECTION_COMMAND, replaceSelectionParams, typingDefaultColor, typingStyleAt } from './doc-input/replace-selection.ts'
import { normalizeDocSnapshot } from './doc-normalize.ts'
import { installDocTables } from './doc-tables/table-policy.ts'
import { readDocViewState, restoreDocViewStateWhenReady } from './doc-view-state.ts'
import { parseDocumentSnapshot } from './document-snapshot.ts'
import { createEditorUniver, EDITOR_ACCESS_ATTRIBUTE, READY_TIMEOUT_MS } from './editor-instance.ts'
import { liveAssetPaths } from './images/live-asset-paths.ts'
import { createPlatformImageIo } from './images/platform-image-io.ts'
import { closeImagePreview, docImageCropOpen, docLayoutFailed, docMainSelection, docMainViewport, docTextSelections, invalidateImageRendering, isDocHiddenInput, keepCaretOnLateFind } from './internal-api/common-ui.ts'
import { clearDocInsertPosition, createResourceLoadGuard, docCellsSelected, peekDocInsertPosition } from './internal-api/common.ts'
import { watchLifecycle } from './lifecycle-watch.ts'
import { watchPanelDebounces } from './panel-debounce-watch.ts'
import { installDocAnchorDelete } from './profile/doc-anchor-delete.ts'
import { installDocEntryGuards } from './profile/doc-entry-guards.ts'
import { DOC_ZH_CN } from './profile/doc-locale.ts'
import { DOC_CHANGE_DETECTION_EXCLUDED_MUTATIONS, DOC_PLUGIN_GROUPS, DOC_PROFILE_ID, docPluginEntries } from './profile/doc-profile.ts'
import { DOC_REDRAW_DRAWINGS_COMMAND, installDocTableGuards } from './profile/doc-table-guards.ts'
import { installDocTableParagraphGuard } from './profile/doc-table-paragraph-guard.ts'
import { checkCreated, recheckReady } from './profile/open-check.ts'
import { installDocReadOnlyGuard } from './read-only/doc-read-only.ts'
// Facade 只引用用到的部分（包体积）：createDocument、FDocument.save 在 docs；docs-ui 给 FDocument 补上 setSelection（E2E 经探针用）；
// 入口守卫的说明用 ui 的 showMessage（同表格链接地址不合规的提示）
import '@univerjs/docs/facade'
import '@univerjs/docs-ui/facade'
import '@univerjs/ui/facade'
import './profile/doc-styles.ts'

export interface DocEditor {
  readonly unitId: string
  /** 本地修改序号：检测到本文档的修改时加一 */
  readonly changeSeq: () => number
  readonly onChange: (listener: () => void) => () => void
  readonly lifecycle: () => EditorLifecycle
  readonly onLifecycle: (listener: (stage: EditorLifecycle) => void) => () => void
  /** 表格专属（单元格编辑器）：文字文档没有，恒为假 */
  readonly isCellEditing: () => boolean
  /**
   * 还没写进模型的输入：SDK 右侧侧栏展开时的改动（这里攒着再写的是段落设置的行距）到防抖到点之前是 pending，按侧栏里最长的 300 ms 等
   * （panel-debounce-watch.ts、internal-api 的 PANEL_DEBOUNCES，Codex 合并前评审 CX2）；没有单元格编辑器，不会是 open；销毁之后是 none
   */
  readonly uncommittedInput: () => UncommittedInput
  /** 上面的变了：开始与到点各通知一次 */
  readonly onUncommittedInputChange: (listener: () => void) => () => void
  /** 表格专属：没有要提交的单元格，立即交回 true */
  readonly commitCellEditing: () => Promise<boolean>
  /** 表格专属：没有公式，立即交回 settled */
  readonly settleFormulas: (timeoutMs: number) => Promise<'settled' | 'timeout'>
  /** 表格专属：恒为真 */
  readonly formulasSettled: () => boolean
  /** 表格专属：不发通知 */
  readonly onFormulaProgress: (listener: () => void) => () => void
  /** 正在组合输入（输入法组字，composition-watch.ts）：组字中自动保存不捕获（计划书 §7.3） */
  readonly composing: () => boolean
  /** 组字开始或结束 */
  readonly onCompositionChange: (listener: () => void) => () => void
  /** 等调用这一刻侧栏里防抖中的改动写进模型（同表格，panel-debounce-watch.ts 的 settled）：退出编辑、失去编辑权与按保存的捕获之前用 */
  readonly settlePanels: () => Promise<void>
  /**
   * 收尾输入（M6-P3 S10，S3 独立审查 I-1）：编辑模式开始切换（退出编辑、失去编辑权等）、页面挂上交互屏障之前调用。输入策略当即补发待发的
   * 组字结束、撤回还没选定的组字、关上平台的 `/` 菜单（doc-input/input-policy.ts 的 settle）；还没做完的图片插入当即取消（M6-P4 S4 spec §3）：切换里最后一次
   * 捕获之后还要等释放编辑权，这时插进来的不会保存。阅读时与销毁之后什么也不做
   */
  readonly settleInput: () => void
  /** 捕获：JSON.stringify(save())。规范化与内容哈希由会话层按页面上报的档案处理（M6-P1）；销毁之后抛错 */
  readonly capture: () => string
  /**
   * 现在的视图状态（正文里的主选区与主视口的滚动位置），重建时交给下一个；没有主视口或已经销毁时为 undefined（doc-view-state.ts）。
   * 创建时交来的视图状态还没恢复完（主视口还没排好）时交回那一份：连着切换时不丢
   */
  readonly viewState: () => DocViewState | undefined
  /** 打开自检的结果：创建文档时的核对与就绪之后的再核对合在一起，createDocEditor 返回时就定了、之后不变 */
  readonly openCheck: OpenCheck
  /** 销毁实例；交回的 Promise 在销毁完之后兑现，从不失败；可以重复调用（等的是同一次销毁）。容器上的打开方式随之去掉 */
  readonly dispose: () => Promise<void>
}

export interface CreateDocEditorOptions {
  /** 编辑器挂载的容器 */
  readonly container: HTMLElement
  /** 快照的 JSON 文本（服务端下发的原文） */
  readonly snapshot: string
  /** 这次以什么方式打开（编辑器页按服务端的 permissions.canEdit 决定）：只读时授权服务只允许查看与复制，界面没有工具栏与右键菜单 */
  readonly access: EditorAccess
  /** 页面原会话与图片权限复核信号；未提供时图片读取与上传安全关闭 */
  readonly imageAccess?: EditorImageAccess
  /** 图片失败由页面聚合提示；不回显原始来源或文件内容，也不作为加载失败 */
  readonly onImageFailure?: (error: unknown) => void
  /** 插入图片的进展与结果（只在编辑时有），由页面说给用户 */
  readonly onImageOperation?: (state: ImageInputState) => void
  /** 插入图片失败的原因：页面据此复核会话 */
  readonly onImageOperationFailure?: (error: unknown) => void
  /** 页面自己的界面（编辑器页的页头）：组合输入的目标在它里面的不算；不给时都算 */
  readonly pageUi?: Node | undefined
  /** 重建之前取出的视图状态：建好之后、主视口排好时恢复（不挡创建；出错时报告、停在默认视图，不让创建失败） */
  readonly viewState?: DocViewState | undefined
}

interface MountedDocEditor {
  readonly univer: Univer
  readonly univerAPI: FUniver
  readonly fDocument: FDocument
  readonly changes: ChangeCounter
  readonly lifecycle: LifecycleWatch
  readonly composition: CompositionWatch
  readonly panels: PanelDebounceWatch
  readonly openCheck: OpenCheck
  /** 输入策略（只在编辑时装）与内容进来的几条路：收尾输入用 */
  readonly inputPolicy: Pick<DocInputPolicy, 'settle'> | undefined
  readonly content: Pick<DocContent, 'settle'>
}

function createDocument(univerAPI: FUniver, snapshot: DocumentSnapshot): FDocument {
  let fDocument: FDocument
  try {
    fDocument = univerAPI.createDocument(snapshot.data)
  }
  catch (error) {
    throw new DocEditorLoadError('create-failed', '用快照创建文档时出错', { cause: error })
  }
  if (fDocument.getId() !== snapshot.unitId)
    throw new DocEditorLoadError('unit-mismatch', `创建出的文档 ${fDocument.getId()} 与快照的 id ${snapshot.unitId} 不同`)
  return fDocument
}

/**
 * 引入测试构建的模块（档案故障开关、探针）：没引入成（分块没下载下来，多半是整页跳转取消了还在路上的加载）按编辑器建不起来处理，页面据此认出它是加载失败
 * （与表格的 importTesting 相同）。只在测试构建的分支里用到，生产构建里随那个分支一起去掉
 */
async function importTesting<T>(load: () => Promise<T>): Promise<T> {
  try {
    return await load()
  }
  catch (error) {
    throw new DocEditorLoadError('testing-module-failed', '测试构建的模块没能引入', { cause: error })
  }
}

/** 按顺序创建、等到就绪；每创建一样就在 cleanup 里登记它的销毁，失败时由调用方统一销毁 */
async function mount(options: CreateDocEditorOptions, snapshot: DocumentSnapshot, normalized: boolean, cleanup: CleanupStack): Promise<MountedDocEditor> {
  // 测试构建：档案故障开关（testing/profile-fault.ts，同表格；M6-P2 S9，A17）。注册哪些插件必须在注册之前决定，所以在创建任何东西之前引入；
  // 生产构建里 MODE 是 production，这个分支与开关的分块都被去掉（门禁 artifacts 按来源核对）。只能动态引入（lint，与探针同一个理由）
  const pluginEntries = import.meta.env.MODE === 'e2e'
    ? (await importTesting(async () => import('./testing/profile-fault.ts'))).pluginEntriesUnderFault(location.search, DOC_PLUGIN_GROUPS, docPluginEntries)
    : docPluginEntries
  // 测试构建：输入策略的开关（testing/input-policy-switch.ts，M6-P3 S2）：地址带 inputPolicy=off 时编辑也不装，给 SDK 默认行为的对照用例。
  // 同上，在创建任何东西之前看地址（写错了的取值在这里就报错，什么都不建），生产构建里这个分支与开关的分块都被去掉
  const inputPolicyOn = import.meta.env.MODE === 'e2e'
    ? (await importTesting(async () => import('./testing/input-policy-switch.ts'))).inputPolicyEnabled(location.search)
    : true
  const { container, access } = options
  container.setAttribute(EDITOR_ACCESS_ATTRIBUTE, access)
  cleanup.defer(() => container.removeAttribute(EDITOR_ACCESS_ATTRIBUTE))

  // 资源守卫（打开自检）：一个编辑器一个，随 Univer 一起销毁（它就是 Univer 里的资源管理服务）
  const resourceGuard = createResourceLoadGuard(UniverInstanceType.UNIVER_DOC)
  // 输入策略（doc-input/input-policy.ts，M6-P3 S2、S3）：只在编辑时装（阅读时不能输入）。在编辑器所在窗口的捕获阶段监听、按 id 现查这份文档的
  // 隐藏输入框，不需要它已经建好；装在建 Univer 之前，监听排在 SDK 的快捷键服务（构造时在窗口的捕获阶段监听 keydown）之前（S3 spec §1.3）
  const inputPolicy = access === 'edit' && inputPolicyOn
    ? installDocInputPolicy({ unitId: snapshot.unitId, view: container.ownerDocument.defaultView ?? window })
    : undefined
  let univer: Univer
  try {
    univer = createEditorUniver({ access, locale: DOC_ZH_CN, resourceGuard })
  }
  catch (error) {
    inputPolicy?.dispose()
    throw error
  }
  cleanup.defer(() => univer.dispose())
  // 排在 Univer 的销毁之后登记、先于它执行（cleanup 按相反的顺序）：待发的 compositionend 先补发给还在的 SDK
  if (inputPolicy !== undefined)
    cleanup.defer(() => inputPolicy.dispose())
  // 图片刷新只重读文档里仍引用的来源（M5R-M-11）：文档建好之前没有，全部重读；取不到（例如正在销毁）时同样全部重读
  let liveDocument: FDocument | undefined
  const liveSources = (): ReadonlySet<string> | undefined => {
    try {
      return liveDocument === undefined ? undefined : liveAssetPaths(liveDocument.save(), location.origin)
    }
    catch {
      return undefined
    }
  }
  const identity: EditorImageAccess = options.imageAccess ?? { current: () => undefined, subscribe: () => () => {} }
  const images = createPlatformImageIo({
    access,
    identity,
    origin: location.origin,
    changed: () => invalidateImageRendering(univer),
    invalidated: () => closeImagePreview(univer),
    failed: options.onImageFailure ?? (() => {}),
    liveSources,
  })
  cleanup.defer(images.dispose)
  for (const entry of pluginEntries({ container, access, imageOverride: images.override }))
    entry.register(univer)
  const univerAPI = FUniver.newAPI(univer)

  /** 现在的正文（Facade 的 getBody 交回正文本身，不拷贝）：文档还没建好、正在销毁时为 undefined */
  const body = (): ReturnType<FDocument['getBody']> | undefined => {
    try {
      return liveDocument?.getBody()
    }
    catch {
      return undefined
    }
  }
  /** 现在的快照（同样不拷贝；正文之外还要看图片数据的用它） */
  const liveSnapshot = (): ReturnType<ReturnType<FDocument['getDocumentDataModel']>['getSnapshot']> | undefined => {
    try {
      return liveDocument?.getDocumentDataModel().getSnapshot()
    }
    catch {
      return undefined
    }
  }
  /** 把光标放到正文的这个偏移：经 Facade，当即生效 */
  const placeCaret = (offset: number): void => {
    liveDocument?.setSelection(offset, offset)
  }

  /**
   * 请 SDK 把这份文档的图片重画一遍（拖动内联图片的那条命令只带 needRefreshDrawings，那一路不改文档）。失败交给 reportError（S9 审查 C
   * Minor-1：例如 SDK 升级之后这条命令改了名，图片会停在不对的地方）；编辑器销毁之后 SDK 的命令服务不执行、交回 false
   */
  const redrawDrawings = (): void => {
    univerAPI.executeCommand(DOC_REDRAW_DRAWINGS_COMMAND, { unitId: snapshot.unitId, needRefreshDrawings: true }).catch((error: unknown) => reportError(error))
  }

  // 入口守卫（profile/doc-entry-guards.ts）最先订阅、销毁时才退订：Facade 在第一个执行前订阅者出现时才向命令服务注册它的监听，
  // 由此排在 SDK 插件就绪时注册的监听之前（同表格 sheet-editor.ts 写明的不变量）。取消之后经 Facade 的提示说明原因
  const guards = installDocEntryGuards(univerAPI, { access, notify: message => univerAPI.showMessage({ content: message }) })
  cleanup.defer(() => guards.dispose())
  // 表格守卫（profile/doc-table-guards.ts，M6-P3 S4 spec §4.3）：只在编辑时装，紧接着入口守卫订阅（入口守卫已取消的不再判）。判定时现读正文
  // （文档建好之前为 undefined，放行）、正文里的主选区、段落菜单设下的插入位置（只看不取）与图片的裁剪框开着没有；取消之后同样经 Facade 的提示说明；
  // 拖动图片被取消时请 SDK 重画图片，图片回到原处
  if (access === 'edit') {
    const tableGuards = installDocTableGuards(univerAPI, {
      unitId: snapshot.unitId,
      body,
      selectionStart: () => docMainSelection(univer, snapshot.unitId)?.start,
      insertPosition: { peek: () => peekDocInsertPosition(univer, snapshot.unitId), clear: () => clearDocInsertPosition(univer) },
      cropping: drawingId => docImageCropOpen(univer, snapshot.unitId, [drawingId]),
      notify: message => univerAPI.showMessage({ content: message }),
      redrawDrawings,
    })
    cleanup.defer(() => tableGuards.dispose())
    // 表格前后的段落与浮动图片旁边的删除键（M6-P4 S2）：都在命令执行之前改它要用的参数或光标，不取消
    const tableParagraphs = installDocTableParagraphGuard(univerAPI, { unitId: snapshot.unitId, body })
    cleanup.defer(() => tableParagraphs.dispose())
    const anchorDelete = installDocAnchorDelete(univerAPI, {
      body,
      drawings: () => liveSnapshot()?.drawings,
      selection: () => docMainSelection(univer, snapshot.unitId),
      placeCaret,
    })
    cleanup.defer(() => anchorDelete.dispose())
  }
  // 变更计数与只读的防火墙用同一份判定的配置：只读时，变更计数会认作修改的一律取消（同表格，M2-P3 设计 §3.3）
  const classifier: ChangeClassifierConfig = { unitId: snapshot.unitId, excludedMutationIds: DOC_CHANGE_DETECTION_EXCLUDED_MUTATIONS }
  // 只读守卫（read-only/doc-read-only.ts）在创建文档之前装上：防火墙与撤销拦截在打开的过程中也生效；Facade 的执行前监听由此排在
  // docs 的 DocPermissionController 之前（它在创建文档的过程中才注册），本文档的 mutation 先由防火墙取消
  const readOnly = access === 'read' ? installDocReadOnlyGuard(univer, univerAPI, classifier) : undefined
  if (readOnly !== undefined)
    cleanup.defer(readOnly.dispose)
  // 创建文档之前装上：加载过程中执行的命令也看得到
  // 编辑时加载的规范改动了内容：从 1 起计，随第一次捕获保存（S6 spec §4）；阅读时只显示
  const changes = createChangeCounter(univerAPI, classifier, { initialSeq: access === 'edit' && normalized ? 1 : 0 })
  cleanup.defer(changes.dispose)
  const lifecycle = watchLifecycle({ univerAPI })
  cleanup.defer(lifecycle.dispose)
  // 组合输入与面板的防抖（同表格，Codex 合并前评审 CX2）：只看页面上的 DOM 事件，与 SDK 无关；随编辑器销毁
  const composition = watchComposition(container.ownerDocument, { ignoreWithin: options.pageUi })
  cleanup.defer(composition.dispose)
  const panels = watchPanelDebounces(container.ownerDocument, { ignoreWithin: options.pageUi })
  cleanup.defer(panels.dispose)

  // 打开自检的"之前"一侧：SDK 会改动交给 createDocument 的对象，先把载入的快照里的资源取出一份
  const resourcesBefore = structuredClone(snapshot.data.resources)
  const fDocument = createDocument(univerAPI, snapshot)
  liveDocument = fDocument
  // createDocument() 刚返回：文字文档的资源 hook 都已注册并加载完，还没有渲染、也不可能有用户输入，资源比较最纯
  const created = checkCreated({
    profile: DOC_PROFILE_ID,
    hookNames: resourceGuard.hookNames(),
    loadFailures: resourceGuard.loadFailures(),
    resourcesBefore,
    captured: resourceGuard.captureResources(snapshot.unitId),
  })
  /** SDK 键入时给文字的默认颜色（replace-selection.ts）：照文档样式与主题现算 */
  const defaultColor = (): object | undefined => typingDefaultColor(fDocument.getDocumentDataModel().getDocumentStyle().textStyle, univerAPI.getCurrentTheme().gray[900])
  // 内容进来的几条路（doc-content.ts）：图片服务与页面的许可是上面那一份，插入图片的进展与结果交给页面说明。登记在图片服务与 Univer 之后，
  // 销毁时先取消还没做完的
  const content = installDocContent(univer, univerAPI, {
    unitId: snapshot.unitId,
    access,
    container,
    origin: location.origin,
    registered: resource => resourceGuard.hookNames().includes(resource),
    body,
    snapshot: liveSnapshot,
    typingStyle: offset => typingStyleAt(fDocument.getBody(), offset, defaultColor()),
    placeCaret,
    redraw: redrawDrawings,
    identity,
    io: images,
    composition,
    changed: options.onImageOperation ?? (() => {}),
    failed: options.onImageOperationFailure ?? (() => {}),
    notify: message => univerAPI.showMessage({ content: message }),
  })
  cleanup.defer(content.dispose)
  // 查找的结果回来时光标已经在正文里：只标出来，不把光标带走（M6-P5 S1，DEF-106）。点进正文、拖选时，按下的那一刻焦点就在隐藏输入框里
  const lateFind = keepCaretOnLateFind(univer, () => isDocHiddenInput(container.ownerDocument.activeElement, snapshot.unitId))
  cleanup.defer(() => lateFind.dispose())
  // 表格的行列命令（doc-tables/，M6-P4 S11）：合并的格子跟着行列变大变小，Tab 走过看得见的格子
  if (access === 'edit') {
    cleanup.defer(installDocTables(univer, univerAPI, {
      unitId: snapshot.unitId,
      snapshot: liveSnapshot,
      select: (start, end) => {
        fDocument.setSelection(start, end)
      },
    }))
    // 段落与表格左侧的把手（M6-P6）：菜单里选的命令落在把手对着的那一块上，不看光标在哪里
    cleanup.defer(installDocBlockHandle(univer, univerAPI, { unitId: snapshot.unitId, body }))
  }
  // 输入策略接上文档（S3 spec §6.2）：`/` 的接管现读正文与正文里的主选区，经 Facade 按命令的 id 执行
  // （入口守卫与只读防火墙照常看得到）。选中了内容时照键入换掉整个选区（S3 独立审查 M-1）：参数按现读的正文、主选区、文档样式与主题算
  // （replace-selection.ts），同样经 Facade 执行
  inputPolicy?.connect({
    dataStream: () => body()?.dataStream,
    selection: () => {
      const selection = docMainSelection(univer, snapshot.unitId)
      return selection === undefined ? undefined : { ...selection, more: docTextSelections(univer, snapshot.unitId).length > 1 || docCellsSelected(univer, snapshot.unitId) }
    },
    execute: async (id, params) => univerAPI.executeCommand(id, params),
    replaceSelection: async (text) => {
      const selection = docMainSelection(univer, snapshot.unitId)
      if (selection === undefined)
        return false
      return univerAPI.executeCommand(REPLACE_SELECTION_COMMAND, replaceSelectionParams({ unitId: snapshot.unitId, body: fDocument.getBody(), selection, text, defaultColor: defaultColor() }))
    },
  })
  // 整份文档设为只读：只改本地权限点、不写资源，放在资源比较之后（比较的仍是刚创建时的样子）
  if (readOnly !== undefined) {
    try {
      await readOnly.applyDocumentReadOnly(fDocument)
    }
    catch (error) {
      throw new DocEditorLoadError('read-only-failed', '整份文档没能设为只读', { cause: error })
    }
  }
  await withDeadline(lifecycle.rendered, READY_TIMEOUT_MS, () => new DocEditorLoadError('ready-timeout', `${READY_TIMEOUT_MS / 1000} 秒内没有渲染完成`))
  // 排不出来时画面是一片空白，页头却写着已保存、还能进入编辑：当作加载失败，页面给出从历史恢复的入口
  if (docLayoutFailed(univer, snapshot.unitId))
    throw new DocEditorLoadError('layout-failed', '文档排不出来')
  content.rendered()
  // 就绪时清空本文档的撤销栈（以只读创建时本来就空，照样清一次）
  readOnly?.clearUndoStack()
  // 就绪之后再核对一次 hook 集合与这之前记下的加载问题：防 SDK 把注册挪到更晚
  const openCheck = recheckReady(created, { profile: DOC_PROFILE_ID, hookNames: resourceGuard.hookNames(), loadFailures: resourceGuard.loadFailures() })
  return { univer, univerAPI, fDocument, changes, lifecycle, composition, panels, openCheck, inputPolicy, content }
}

/**
 * 读写视图状态用到的（doc-view-state.ts）：正文里的主选区与主视口经内部 API 的窄封装（每次调用时现取：视口随渲染单元在），
 * 设选区与正文的长度经 Facade（docs-ui 的 FDocument.setSelection 顺带把选区滚进视口）
 */
function docViewAccess(univer: Univer, fDocument: FDocument): DocViewAccess {
  const unitId = fDocument.getId()
  return {
    selection: () => docMainSelection(univer, unitId),
    scroll: () => docMainViewport(univer, unitId)?.position(),
    ready: () => docMainViewport(univer, unitId)?.ready() ?? false,
    select: ({ start, end }) => {
      fDocument.setSelection(start, end)
    },
    scrollTo: (position) => {
      docMainViewport(univer, unitId)?.scrollTo(position)
    },
    fitContainer: () => {
      docMainViewport(univer, unitId)?.fitContainer()
    },
    bodyLength: () => fDocument.getBody().dataStream.length,
  }
}

export async function createDocEditor(options: CreateDocEditorOptions): Promise<DocEditor> {
  const parsed = parseDocumentSnapshot(options.snapshot)
  // 加载时的规范（S6 spec §3、§4）：用规范后的快照建文档
  const normalization = normalizeDocSnapshot(parsed.data)
  const snapshot: DocumentSnapshot = { unitId: parsed.unitId, data: normalization.data }
  const cleanup = createCleanupStack()
  let mounted: MountedDocEditor
  let view: DocViewAccess
  try {
    mounted = await mount(options, snapshot, normalization.changed, cleanup)
    view = docViewAccess(mounted.univer, mounted.fDocument)
    // 测试构建：就绪之后装上 E2E 的探针。生产构建里 MODE 是 production，这个分支与探针的分块都被去掉；只能这样动态引入（lint）。
    // 探针的视图状态读屏幕上的现状（不是下面交给会话层的那个读法：恢复完成之前它交回待恢复的一份），E2E 才看得出恢复成没成
    if (import.meta.env.MODE === 'e2e') {
      const { installDocProbe } = await importTesting(async () => import('./testing/doc-probe.ts'))
      const { univer, univerAPI, fDocument, changes, openCheck } = mounted
      cleanup.defer(installDocProbe({ univer, univerAPI, document: fDocument, changeSeq: changes.changeSeq, openCheck, viewState: () => readDocViewState(view), viewportReady: () => view.ready() }))
    }
  }
  catch (error) {
    cleanup.run()
    throw error
  }
  const { fDocument, changes, lifecycle, composition, panels, openCheck, inputPolicy, content } = mounted

  let disposed = false
  /** 这一次销毁（第一次调用 dispose 时完成）：重复调用交回的都是它 */
  let disposal: Promise<void> | undefined
  const dispose = async (): Promise<void> => {
    if (disposal === undefined) {
      disposed = true
      cleanup.run()
      disposal = Promise.resolve()
    }
    return disposal
  }
  const noNotices = (): (() => void) => () => {}

  // 重建之前的视图状态：等主视口排好再恢复（doc-view-state.ts：不抛出，意外的错误报告；编辑器销毁时停下）。恢复之前又要取出时
  // （连着切换），交回交来的这一份，不丢
  let pendingView = options.viewState
  if (pendingView !== undefined) {
    void restoreDocViewStateWhenReady(view, pendingView, { cancelled: () => disposed }).then(() => {
      pendingView = undefined
    })
  }

  return {
    unitId: snapshot.unitId,
    changeSeq: changes.changeSeq,
    onChange: changes.onChange,
    // 就绪时一定已经渲染完成
    lifecycle: () => lifecycle.current() ?? 'rendered',
    onLifecycle: lifecycle.onChange,
    isCellEditing: () => false,
    uncommittedInput: () => !disposed && panels.pending() ? 'pending' : 'none',
    onUncommittedInputChange: panels.onChange,
    commitCellEditing: async () => true,
    settleFormulas: async () => 'settled',
    formulasSettled: () => true,
    onFormulaProgress: noNotices,
    composing: () => !disposed && composition.composing(),
    onCompositionChange: composition.onChange,
    settlePanels: async () => panels.settled(),
    settleInput: () => {
      if (disposed)
        return
      inputPolicy?.settle()
      content.settle()
    },
    capture() {
      if (disposed)
        throw new Error('文字文档编辑器已经销毁')
      return JSON.stringify(fDocument.save())
    },
    viewState: () => disposed ? undefined : (pendingView ?? readDocViewState(view)),
    openCheck,
    dispose,
  }
}
