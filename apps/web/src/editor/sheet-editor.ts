// 表格编辑器（P4 设计 §3.6.1、§3.6.3）：这份快照在 Univer 里怎么编辑、怎么捕获。请求、保存状态与界面由编辑器页负责。
// 一页一份文档、整页加载与卸载（计划书 §10.2）：同一个实例里不能创建两份 unitId 相同的文档，反复创建销毁也会泄漏内存。
// 能不能编辑在创建时决定（access，M2-P3 设计 §3.1）：只读的文档一开始就以只读创建，没有"就绪之后再设"的第二条路。
// 顺序：
// 1. 创建公式 Worker（模块 Worker），先挂上它的回报与错误的监听（主线程模式没有 Worker，M3-P4 设计 §3.14）；
// 2. 创建 Univer（editor-instance.ts，与文字文档的编辑器共用：身份替换，授权服务按 access 回答，ADR-009；语言服务换成销毁之后不抛错的
//    实现，internal-api 的 disposalSafeLocaleOverride；资源守卫：资源管理服务换成只观察的子类，M3-P4 的打开自检），
//    按档案注册插件（界面的配置按 access）；FUniver.newAPI。编辑时在创建 Univer 之前装上输入策略（sheet-input-policy.ts，M6-P3 S2 的 DEF-097：
//    单元格编辑器与编辑栏里的输入法事件归一）：它在窗口的捕获阶段监听，排在 SDK 的快捷键服务之前（S3 spec §1.3、§6.3）；
//    创建 Univer 抛错时当即撤掉，建成之后登记它的销毁、先于 Univer 执行；
// 3. 在创建工作簿之前挂上入口守卫、链接的改写（M3-P3）、只读守卫（只读时：防火墙与撤销拦截）、变更检测、单元格编辑与生命周期的监听，
//    加载过程中的命令也看得到、拦得住、改得到；更要紧的是执行前监听的先后，见 mount 里的不变量（M2-P6 复核 F3）；
// 4. 取出载入的快照里的资源（打开自检的"之前"）；createWorkbook，核对 unitId；刚返回时做打开自检的第一次核对（档案完整性、
//    加载问题、资源比较与序列化，profile/open-check.ts）；只读时把每张工作表的权限点设为只读（read-only/read-only-guard.ts）；
// 5. 等渲染完成（Rendered）、主线程到 Ready 后装上 IMAGE() 的限制、Worker 回报它那边也装上了；只读时装上渲染之后才有的界面处理
//    （冻结线、编辑栏的焦点）、清空撤销栈；打开自检再核对一次 hook 集合与之后的加载问题，才返回；
//    任何一步失败（包括创建 Univer、注册插件）都按相反的顺序销毁已经创建的一切并抛出，页面显示"编辑器加载失败"（审查 B8）。
//    打开自检的失败不是加载失败：编辑器照常返回，结果在 openCheck 上，能不能编辑由编辑器页决定（M3-P4 设计 §3.11 第 4 条）。
// 返回之前（就绪之前）不允许输入（M1 总设计 §6.6）由编辑器页的交互屏障保证（interaction-barrier.ts，Codex 评审 CX1）：
// 能编辑的文档从创建起就是可编辑的（授权服务一律允许），就绪之前的输入只能靠屏障拦住。
// 测试构建（vite build --mode e2e）另在就绪之后装上 E2E 的探针（testing/e2e-probe.ts），注册插件之前看档案故障开关
// （testing/profile-fault.ts，地址带 profileFault=<组> 时不注册这几组），地址参数还可以选主线程的公式模式（testing/formula-mode.ts）
// （M3-P4 设计 §3.14）；生产构建里没有这几步与 URL 开关。M4-P5 起页面可显式选择主线程模式作为退路。
// 模式切换一律重建（M3-P2 设计 §3.1）：编辑器页销毁旧的、以目标的 access 新建一个；重建之前取出视图状态（viewState），
// 新建时交回来，就绪之后恢复（view-state.ts）。容器上写着这一个编辑器的打开方式（data-editor-access，读 / 写），销毁时去掉。
// M3-P4（设计 §3.2、§3.4–§3.6、§3.10）：自动保存要的信号——公式的进度（变更检测的跟踪器）、组合输入（composition-watch.ts）、
// 面板的防抖（panel-debounce-watch.ts）；创建参数 recalculate：带"公式待更新"的文档进入编辑时强制全量重算（档案的表格公式插件以
// CalculationMode.FORCED 创建），收齐的跟踪器在看到它的触发命令之前不算收齐（formula-settle-tracker.ts）。
// 还没写进模型的输入（Codex 评审 CX4，M3-P6 设计 §3.13）：单元格编辑器里的与面板防抖中的合成一个状态交出（uncommitted-input.ts），
// 保存的状态机据此算未保存、页头与离开提示；SDK 的细节（单元格编辑器、面板的 DOM 标记与防抖时长）留在这里。
// 销毁（M3-P4 设计 §3.14）：主线程公式模式下有一轮公式正在算时，先停下它、等它结束再销毁（formula-round-stop.ts：否则旧的一轮在销毁之后
// 接着跑，把坏的语法树写进 engine-formula 模块级的缓存，之后新建的编辑器里公式得出 #NAME?）；创建失败的销毁同样如此。所以 dispose 交回
// Promise，编辑器槽位等它销毁完才在同一个容器里新建下一个。Worker 模式与没有在算时照旧立即销毁。
import type { Univer } from '@univerjs/core'
import type { CellEditingWatch } from './cell-editing-watch.ts'
import type { ChangeClassifierConfig } from './change-tracking/change-classifier.ts'
import type { ChangeTracker } from './change-tracking/change-tracker.ts'
import type { CleanupStack } from './cleanup-stack.ts'
import type { CompositionWatch } from './composition-watch.ts'
import type { SheetCsv } from './csv/sheet-csv.ts'
import type { EditorAccess } from './editor-access.ts'
import type { FormulaRound } from './formula-round-stop.ts'
import type { FormulaWorkerFailure } from './formula-worker-failure.ts'
import type { ImageInputState } from './images/image-input-state.ts'
import type { EditorImageAccess, PlatformImageIo } from './images/platform-image-io.ts'
import type { installSystemImageInput } from './images/system-image-input.ts'
import type { LifecycleWatch, SheetEditorLifecycle } from './lifecycle-watch.ts'
import type { PanelDebounceWatch } from './panel-debounce-watch.ts'
import type { OpenCheck } from './profile/open-check.ts'
import type { FormulaExecution, FormulaMode } from './profile/sheet-profile.ts'
import type { SheetInputPolicy } from './sheet-input-policy.ts'
import type { UncommittedInput, UncommittedInputWatch } from './uncommitted-input.ts'
import type { SheetViewState } from './view-state.ts'
import type { WorkbookSnapshot } from './workbook-snapshot.ts'
import { UniverInstanceType } from '@univerjs/core'
import { FUniver } from '@univerjs/core/facade'
import { deferred, pollUntil, withDeadline } from './async-tools.ts'
import { watchCellEditing } from './cell-editing-watch.ts'
import { createChangeTracker } from './change-tracking/change-tracker.ts'
import { createCleanupStack } from './cleanup-stack.ts'
import { watchComposition } from './composition-watch.ts'
import { createSheetCsv } from './csv/sheet-csv.ts'
import { createEditorUniver, EDITOR_ACCESS_ATTRIBUTE, READY_TIMEOUT_MS } from './editor-instance.ts'
import { ROUND_STOP_TIMEOUT_MS, stopRunningRound } from './formula-round-stop.ts'
import { FormulaWorkerError } from './formula-worker-failure.ts'
import { installRestrictedImageFunction } from './image-function/install-image-policy.ts'
import { watchWorkerImagePolicy } from './image-function/worker-image-policy.ts'
import { installEditorImageInput } from './images/editor-image-input.ts'
import { liveAssetPaths } from './images/live-asset-paths.ts'
import { createPlatformImageIo } from './images/platform-image-io.ts'
import { closeImagePreview, invalidateImageRendering, keepCropFrame } from './internal-api/common-ui.ts'
import { createResourceLoadGuard } from './internal-api/common.ts'
import { FORMULA_PROTOCOL } from './internal-api/index.ts'
import { installRichLinkShortcut, removeRowsAroundFiltered, scaleSheetImageCrops } from './internal-api/ui.ts'
import { watchLifecycle } from './lifecycle-watch.ts'
import { watchPanelDebounces } from './panel-debounce-watch.ts'
import { installEntryGuards } from './profile/entry-guards.ts'
import { installImagePolicy } from './profile/image-policy.ts'
import { installLinkInputPolicy } from './profile/link-input-policy.ts'
import { installLinkPolicy } from './profile/link-policy.ts'
import { SHEET_ZH_CN } from './profile/locale.ts'
import { checkCreated, recheckReady } from './profile/open-check.ts'
import { CHANGE_DETECTION_EXCLUDED_MUTATIONS, SHEET_PLUGIN_GROUPS, SHEET_PROFILE_ID, sheetPluginEntries } from './profile/sheet-profile.ts'
import { installReadOnlyGuard } from './read-only/read-only-guard.ts'
import { SheetEditorLoadError } from './sheet-editor-error.ts'
import { installSheetInputPolicy } from './sheet-input-policy.ts'
import { captureWorkbookData } from './snapshot-capture-form.ts'
import { watchUncommittedInput } from './uncommitted-input.ts'
import { readViewState, restoreViewState } from './view-state.ts'
import { parseWorkbookSnapshot } from './workbook-snapshot.ts'
// Facade 只引用用到的部分（包体积）：createWorkbook、getWorkbook、save 在 sheets，编辑中的单元格在 sheets-ui，链接固定提示用 ui.showMessage
import '@univerjs/sheets/facade'
import '@univerjs/sheets-ui/facade'
import '@univerjs/ui/facade'
import './profile/styles.ts'

export interface SheetEditor {
  readonly unitId: string
  /** 有界 CSV 适配：公开显示数据/单次插表；会话、租约与在线条件由宿主在执行前再次核对。 */
  readonly csv: SheetCsv
  /** 只读名称查询，不捕获快照、不切表；未知表或销毁期间返回 undefined。 */
  readonly sheetName: (sheetId: string) => string | undefined
  /** 本实例在哪里计算；运行中不能原地切换，页面须按原权限重建。 */
  readonly formulaMode: FormulaMode
  /** 本实例 Worker 的首个故障；主线程模式一直为 undefined。订阅后读取，补齐接线前的窗口。 */
  readonly workerFailure: () => FormulaWorkerFailure | undefined
  /** 首错发生时通知，不回放；销毁后不再通知。 */
  readonly onWorkerFailure: (listener: (failure: FormulaWorkerFailure) => void) => () => void
  /** 本地修改序号：检测到本文档的修改时加一（P4 设计 §3.6.5） */
  readonly changeSeq: () => number
  readonly onChange: (listener: () => void) => () => void
  readonly lifecycle: () => SheetEditorLifecycle
  readonly onLifecycle: (listener: (stage: SheetEditorLifecycle) => void) => () => void
  /**
   * 单元格编辑器开着（单元格或编辑栏里正在编辑，还没提交或放弃）：提交与捕获的准备据此决定先不先提交（commitCellEditing）。
   * 有没有没保存的输入看 uncommittedInput
   */
  readonly isCellEditing: () => boolean
  /**
   * 用户的输入还没写进模型（uncommitted-input.ts，Codex 评审 CX4）：单元格编辑器里改动了还没提交的、批注浮层与数据验证面板里按 SDK 的
   * 防抖还没写进去的是 pending；单元格编辑器只是打开是 open。保存的状态机据此算未保存、页头与离开提示，写进模型之后由修改序号接着算
   */
  readonly uncommittedInput: () => UncommittedInput
  /** 有没有还没写进模型的输入（pending）变了：开始与结束各通知一次 */
  readonly onUncommittedInputChange: (listener: () => void) => () => void
  /**
   * 提交正在编辑的单元格（等同回车，选区随之下移），返回时这次的提交已经写进工作簿（跨工作表的提交也等到写入）；
   * 提交之后仍在编辑时返回 false。
   * 数据验证拒绝输入时，SDK 先关掉编辑器、写入后回滚并弹出它自己的提示：返回 true，快照里是回滚后的内容，与界面一致
   */
  readonly commitCellEditing: () => Promise<boolean>
  /** 等公式收齐（P4 设计 §3.6.6），最多等 timeoutMs */
  readonly settleFormulas: (timeoutMs: number) => Promise<'settled' | 'timeout'>
  /**
   * 公式收齐了没有（formula-settle-tracker.ts 的三个条件；以强制全量重算创建时，看到它的触发命令之前不算，M3-P4）：
   * 自动保存按它决定捕获带不带"公式待更新"、什么时候补存
   */
  readonly formulasSettled: () => boolean
  /** 公式的进度变了（收齐与否可能变了）：在 SDK 执行命令的过程中同步调用，监听者只记下、之后再做 */
  readonly onFormulaProgress: (listener: () => void) => () => void
  /** 正在组合输入（输入法组字，composition-watch.ts）：组字中自动保存不捕获（计划书 §7.3） */
  readonly composing: () => boolean
  /** 组字开始或结束（组字的元素失焦、页面隐藏时的复位也算结束） */
  readonly onCompositionChange: (listener: () => void) => () => void
  /**
   * 等面板里防抖中的改动写进模型（批注浮层 300 ms、数据验证面板 1 秒，panel-debounce-watch.ts）：这些面板开着时有过输入，就等到
   * SDK 的防抖到点（调用这一刻的到点，之后的输入不跟着等）；没有时立即兑现。退出编辑、交出、按保存与失去编辑权的捕获之前等它
   * （M3-P4 设计 §3.4）。从不失败
   */
  readonly settlePanels: () => Promise<void>
  /**
   * 收尾输入（M6-P3 S10，S3 独立审查 I-1）：编辑模式开始切换（退出编辑、失去编辑权等）、页面挂上交互屏障之前调用。输入策略当即补发
   * 单元格编辑器与编辑栏里待发的组字结束，撤回还没选定的拼音（sheet-input-policy.ts 的 settle；阅读时没有输入策略）；整次编辑里只打过拼音的，
   * 放弃这次编辑（M6-P5 S8，DEF-107）；还没做完的图片操作取消（M6-P4 S4：切换里最后一次捕获之后才插进来的图片会悄悄丢掉）。销毁之后什么也不做
   */
  readonly settleInput: () => void
  /** 捕获：JSON.stringify(save())；捕获前不调用 Facade 的读取方法（它们可能改动模型） */
  readonly capture: () => string
  /**
   * 现在的视图状态（当前工作表、左上角可见的行列、主选区）：重建之前取出，交给新的编辑器恢复（M3-P2 设计 §3.3）。
   * 取不出来（Facade 出错，已报告）或已经销毁时为 undefined
   */
  readonly viewState: () => SheetViewState | undefined
  /**
   * 打开自检的结果（M3-P4 设计 §3.11）：创建工作簿时的核对（档案完整性、资源的加载、资源比较与序列化）与就绪之后的再核对合在一起，
   * createSheetEditor 返回时就定了、之后不变。失败时这份文档的数据没有完整载入（或者编辑器没有完整载入）：适配层只报告，
   * 能不能编辑由编辑器页决定——失败的可编辑编辑器整个丢弃、以只读重建，绝不保存（ADR-015 的"能不能编辑在创建时决定"）
   */
  readonly openCheck: OpenCheck
  /**
   * 销毁实例、终止 Worker；调用之后编辑器就不能再用了。交回的 Promise 在真正销毁完之后兑现，从不失败；可以重复调用（等的是同一次销毁）。
   * 主线程公式模式下有一轮公式正在算时，先停下它、等它结束再销毁（M3-P4 设计 §3.14，至多一个让出间隔）：同一个容器里新建下一个编辑器
   * 之前要等它（编辑器槽位）。Worker 模式、没有在算时，调用的这一刻就销毁完
   */
  readonly dispose: () => Promise<void>
}

export interface CreateSheetEditorOptions {
  /** 页面原会话与图片权限复核信号；未提供时图片读取/上传安全关闭。 */
  readonly imageAccess?: EditorImageAccess
  /** 图片失败由页面聚合提示；不回显原始来源或文件内容，也不作为全表加载失败。 */
  readonly onImageFailure?: (error: unknown) => void
  /** 输入操作与图片显示分别反馈；系统剪贴板失败不触发图片加载重试。 */
  readonly onImageOperation?: (state: ImageInputState) => void
  readonly onImageOperationFailure?: (error: unknown) => void
  /** 编辑器挂载的容器 */
  readonly container: HTMLElement
  /** 快照的 JSON 文本（服务端下发的原文） */
  readonly snapshot: string
  /**
   * 这次以什么方式打开（编辑器页按服务端的 permissions.canEdit 决定）。只读时：授权服务只允许查看与复制，
   * 装上只读守卫，界面没有工具栏、右键菜单、底栏菜单与新增工作表按钮（M2-P3 设计 §3.2–§3.4）
   */
  readonly access: EditorAccess
  /** M4-P5 的生产退路；不给时默认 Worker（测试构建保留原 URL 选择）。显式参数优先，不读取生产 URL。 */
  readonly formulaMode?: FormulaMode
  /** 重建之前的编辑器给出的视图状态：就绪之后恢复；恢复不了（工作表已经不在等）就是默认视图，不影响编辑器可用 */
  readonly viewState?: SheetViewState | undefined
  /**
   * 打开时强制全量重算（M3-P4 设计 §3.5 第 3 条：带"公式待更新"的文档进入编辑）：档案的表格公式插件以 CalculationMode.FORCED 创建；
   * 收齐的跟踪器看到它的触发命令之前不算收齐，自动保存等它算完再补存。重算的写回带 onlyLocal，不算修改
   */
  readonly recalculate?: boolean
  /**
   * 页面自己的界面（编辑器页的页头）：组合输入与面板防抖的输入目标在它里面的不算（那里的输入不进表格）；不给时都算
   */
  readonly pageUi?: Node | undefined
}

/** 公式收齐每 20 ms 判断一次（P4 设计 §3.6.6） */
const SETTLE_POLL_INTERVAL_MS = 20
/** 关上图片的裁剪框、把裁剪写进去，同按回车；没有开着时什么也不做（drawing-ui 1.0.1） */
const CLOSE_IMAGE_CROP = 'sheet.operation.close-image-crop'

function createWorkbook(univerAPI: FUniver, snapshot: WorkbookSnapshot): ReturnType<FUniver['createWorkbook']> {
  let workbook: ReturnType<FUniver['createWorkbook']>
  try {
    workbook = univerAPI.createWorkbook(snapshot.data)
  }
  catch (error) {
    throw new SheetEditorLoadError('create-failed', '用快照创建工作簿时出错', { cause: error })
  }
  if (workbook.getId() !== snapshot.unitId)
    throw new SheetEditorLoadError('unit-mismatch', `创建出的工作簿 ${workbook.getId()} 与快照的 id ${snapshot.unitId} 不同`)
  return workbook
}

type Workbook = ReturnType<FUniver['createWorkbook']>

interface MountedEditor {
  readonly imageInput: ReturnType<typeof installSystemImageInput> | undefined
  readonly univer: Univer
  readonly univerAPI: FUniver
  readonly workbook: Workbook
  readonly changes: ChangeTracker
  readonly cellEditing: CellEditingWatch
  readonly lifecycle: LifecycleWatch
  readonly composition: CompositionWatch
  readonly panels: PanelDebounceWatch
  /** 还没写进模型的输入：单元格编辑器与面板的防抖合成的一个状态 */
  readonly input: UncommittedInputWatch
  readonly openCheck: OpenCheck
  /** 公式在哪里计算（测试构建的探针报告它，页面自检据此核对选中的模式确实生效） */
  readonly formulaMode: FormulaMode
  readonly formula: FormulaHost
  /** 输入策略（只在编辑时装）：收尾输入用 */
  readonly inputPolicy: Pick<SheetInputPolicy, 'settle'> | undefined
}

/** 公式由谁执行，以及就绪要等的那一方：Worker 模式等 Worker 回报装好了 IMAGE() 的限制，主线程模式没有 Worker、不用等 */
interface FormulaHost {
  readonly execution: FormulaExecution
  /** Worker 那边装好了 IMAGE() 的限制（主线程模式立即完成；主线程的那一份由生命周期的监听装，两种模式相同） */
  readonly ready: Promise<void>
  readonly failure: () => FormulaWorkerFailure | undefined
  readonly onFailure: (listener: (failure: FormulaWorkerFailure) => void) => () => void
}

/** 按公式的模式准备执行公式的一方；创建的东西在 cleanup 里登记销毁 */
function createFormulaHost(mode: FormulaMode, cleanup: CleanupStack): FormulaHost {
  if (mode === 'main-thread')
    return { execution: { kind: 'main-thread' }, ready: Promise.resolve(), failure: () => undefined, onFailure: () => () => {} }
  // 静态的 new Worker(new URL(...)) 才会被打包成同源的 Worker 脚本；传地址给插件会建出经典 Worker（rpc/src/plugin.ts:86）
  let worker: Worker
  try {
    worker = new Worker(new URL('./workers/formula.worker.ts', import.meta.url), { type: 'module', name: 'nerve-formula' })
  }
  catch (cause) {
    throw new FormulaWorkerError('create', { cause })
  }
  // 传入的 Worker 由我们终止（插件只终止它自己创建的，rpc/src/plugin.ts:71-78）
  cleanup.defer(() => worker.terminate())
  const imagePolicy = watchWorkerImagePolicy(worker)
  cleanup.defer(imagePolicy.dispose)
  return { execution: { kind: 'worker', worker }, ready: imagePolicy.installed, failure: imagePolicy.failure, onFailure: imagePolicy.onFailure }
}

/**
 * 主线程模式下销毁之前要停下的公式计算（formula-round-stop.ts）：mount 建好变更检测之后填上——之后的步骤出错（编辑器加载失败）时
 * 同样先停下再销毁；Worker 模式一直为空
 */
interface FormulaRoundRef {
  round: FormulaRound | undefined
  images: PlatformImageIo | undefined
  imageInput: { dispose: () => void } | undefined
}

/**
 * 这个编辑器的一轮公式计算：在不在算、进度的信号取自变更检测的跟踪器；停下是执行停止的 mutation，与 SDK 的触发服务停下一轮同一个写法
 * （engine-formula 的 formula-calculation-trigger.service.ts：带 onlyLocal，不算修改，只读的防火墙也不取消它）。同步执行：执行完时
 * 运行时的停止标记已经设上
 */
function formulaRoundOf(univerAPI: FUniver, changes: ChangeTracker): FormulaRound {
  return {
    running: changes.formulaRoundRunning,
    onProgress: changes.onFormulaProgress,
    stop: () => {
      univerAPI.syncExecuteCommand(FORMULA_PROTOCOL.stopMutationId, {}, { onlyLocal: true })
    },
  }
}

/**
 * 销毁已经创建的一切（创建失败与 dispose 都经这里）：主线程模式下有一轮公式正在算时，先停下它、等它结束（formula-round-stop.ts），
 * 再按创建的相反顺序销毁；没有在算时调用的这一刻就销毁完。从不失败：停不下、到了时限都照样销毁，交给浏览器的错误报告
 * （之后同一页里新建的编辑器里公式的结果可能不对，要让人看得见）
 */
async function tearDown(cleanup: CleanupStack, retirement: FormulaRoundRef): Promise<void> {
  // 撤权/销毁的旧图片必须当场清掉，不能等正在运行的主线程公式退出。
  retirement.imageInput?.dispose()
  retirement.images?.dispose()
  const round = retirement.round
  if (round?.running() === true) {
    try {
      if (await stopRunningRound(round) === 'timeout')
        reportError(new Error(`主线程模式下销毁编辑器之前，正在算的一轮公式 ${ROUND_STOP_TIMEOUT_MS / 1000} 秒没有停下：之后同一页里新建的编辑器，公式的结果可能不对`))
    }
    catch (error) {
      reportError(error)
    }
  }
  cleanup.run()
}

/**
 * 引入测试构建的模块（档案故障、公式模式、探针）：没引入成（分块没下载下来，多半是整页跳转取消了还在路上的加载）按编辑器建不起来处理，
 * 页面据此认出它是加载失败、页面开始离开之后不上报（M3-P5 收尾 E1，features/document-editor/start.tsx 的 loadFailureReporter；M6-P1 S8c 起表格的 kit 以 isLoadFailure 认出它）。
 * 只在测试构建的分支里用到，生产构建里随那些分支一起去掉
 */
async function importTesting<T>(load: () => Promise<T>): Promise<T> {
  try {
    return await load()
  }
  catch (error) {
    throw new SheetEditorLoadError('testing-module-failed', '测试构建的模块没能引入', { cause: error })
  }
}

/** 按顺序创建、等到就绪；每创建一样就在 cleanup 里登记它的销毁，失败时由调用方统一销毁（主线程模式下先停下 rounds 里的那一轮） */
async function mount(options: CreateSheetEditorOptions, snapshot: WorkbookSnapshot, formulaMode: FormulaMode, cleanup: CleanupStack, rounds: FormulaRoundRef): Promise<MountedEditor> {
  // 测试构建：档案故障开关（M3-P4 设计 §3.14，testing/profile-fault.ts）。注册哪些插件必须在注册之前决定，所以在创建任何东西之前引入；
  // 生产构建里 MODE 是 production，这个分支与开关的分块都被去掉（门禁 artifacts 按来源核对）。只能动态引入（lint，与探针同一个理由）
  const pluginEntries = import.meta.env.MODE === 'e2e'
    ? (await importTesting(async () => import('./testing/profile-fault.ts'))).pluginEntriesUnderFault(location.search, SHEET_PLUGIN_GROUPS, sheetPluginEntries)
    : sheetPluginEntries
  const { container, access } = options
  const recalculate = options.recalculate === true
  container.setAttribute(EDITOR_ACCESS_ATTRIBUTE, access)
  cleanup.defer(() => container.removeAttribute(EDITOR_ACCESS_ATTRIBUTE))
  const formula = createFormulaHost(formulaMode, cleanup)

  // 资源守卫（打开自检，M3-P4 设计 §3.11 第 1 条）：一个编辑器一个，随 Univer 一起销毁（它就是 Univer 里的资源管理服务）
  const resourceGuard = createResourceLoadGuard(UniverInstanceType.UNIVER_SHEET)
  // 输入策略（sheet-input-policy.ts，M6-P3 S2 spec §9，DEF-097）：只在编辑时装（阅读时不能输入）。在编辑器所在窗口的捕获阶段监听、按 id 现查
  // 两个编辑器的隐藏输入框，不需要它们已经建好；装在创建 Univer 之前，监听排在 SDK 的快捷键服务（构造时在窗口的捕获阶段监听 keydown）之前
  // （S3 spec §1.3、§6.3）
  const inputPolicy = access === 'edit' ? installSheetInputPolicy({ view: container.ownerDocument.defaultView ?? window }) : undefined
  let univer: Univer
  try {
    univer = createEditorUniver({ access, locale: SHEET_ZH_CN, resourceGuard })
  }
  catch (error) {
    inputPolicy?.dispose()
    throw error
  }
  cleanup.defer(() => univer.dispose())
  // 排在 Univer 的销毁之后登记、先于它执行（cleanup 按相反的顺序）：待发的 compositionend 先补发给还在的 SDK
  if (inputPolicy !== undefined)
    cleanup.defer(() => inputPolicy.dispose())
  // 图片刷新只重读文档里仍引用的来源（M5R-M-11）：工作簿建好之前没有文档，全部重读；取不到（例如正在销毁）时同样全部重读
  let liveWorkbook: { readonly save: () => unknown } | undefined
  const liveSources = (): ReadonlySet<string> | undefined => {
    try {
      return liveWorkbook === undefined ? undefined : liveAssetPaths(liveWorkbook.save(), location.origin)
    }
    catch {
      return undefined
    }
  }
  const images = createPlatformImageIo({
    access,
    identity: options.imageAccess ?? { current: () => undefined, subscribe: () => () => {} },
    origin: location.origin,
    changed: () => invalidateImageRendering(univer),
    invalidated: () => closeImagePreview(univer),
    failed: options.onImageFailure ?? (() => {}),
    liveSources,
  })
  rounds.images = images
  cleanup.defer(images.dispose)
  for (const entry of pluginEntries({ container, formula: formula.execution, access, recalculate, imageOverride: images.override }))
    entry.register(univer)
  const univerAPI = FUniver.newAPI(univer)
  // 不变量（M2-P6 复核 F3）：Facade 的执行前事件（BeforeCommandExecute）在创建工作簿之前就要有订阅者，而且直到销毁都不能减到零。
  // - Facade 在第一个订阅者出现时才向命令服务注册它自己的执行前监听，最后一个订阅者退订时撤掉，再有订阅者时重新注册、排到最后
  //   （core 的 facade/f-event-registry.ts:66-104，1.0.1 的 lib/es/facade.js:965-1002；f-univer.ts:217-272）；
  //   命令服务按注册的先后调用执行前监听。
  // - 表格插件在 createWorkbook 里同步进入 Ready（core 的 univer.ts:208-229，第一次创建表格单元时启动表格的插件并进入 Ready），
  //   sheets-formula 的 UpdateFormulaController 这时注册自己的执行前监听：每条 SetRangeValuesMutation 执行之前，它先同步执行一条
  //   带 onlyLocal、fromFormula 的嵌套 mutation，把公式写进单元格（read-only/read-only-guard.ts 的第 1 条）。
  // - 只读的防火墙是 Facade 事件的订阅者：Facade 的监听排在 UpdateFormulaController 的前面，防火墙才能在嵌套的写入发生之前取消触发它的
  //   那条 mutation；排在后面时，写公式的 mutation 照样改掉单元格，而且它带 onlyLocal，变更检测也看不见。
  // 入口守卫最先订阅、销毁时才退订，Facade 的监听由它占住 SDK 之前的位置：只读守卫自己先装还是后装都不影响这一点。
  // 只读守卫只在创建编辑器时装上、随编辑器销毁：阅读与编辑之间的切换一律重建编辑器（M3-P2 设计 §3.1），运行中不装也不撤；
  // 将来要在运行中装上、撤下它，有入口守卫占着，订阅者也不会减到零。改动这里的顺序（例如把这些订阅挪到创建工作簿之后，
  // 或者入口守卫中途退订）都会破坏它：E2E read-only.spec.ts 的用例"经 Facade 直接执行写公式的 mutation"核对（被取消、单元格不变）
  let managedImageInput = false
  let managedLinkInput = false
  const guards = installEntryGuards(univerAPI, () => managedImageInput, () => managedLinkInput && access === 'edit')
  cleanup.defer(() => guards.dispose())
  const linkInput = installLinkInputPolicy(univerAPI)
  managedLinkInput = true
  cleanup.defer(() => {
    managedLinkInput = false
    linkInput.dispose()
  })
  // 图片先整批验证，再允许后续链接改写；任何拒绝都发生在 SDK 生成撤销或写模型之前。
  const imageOwner = options.imageAccess?.owner ?? options.imageAccess?.current()?.user.id
  // 写入策略的拒绝走操作状态，不置“图片暂时无法显示”，也不让“重新加载图片”假装重试（M5R-M-10）
  const imageWrites = installImagePolicy(univer, univerAPI, {
    failed: options.onImageFailure ?? (error => reportError(error)),
    rejected: reason => options.onImageOperation?.({ kind: 'failed', operation: 'edit', reason, completed: 0, total: 0 }),
  }, {
    unitId: snapshot.unitId,
    canEdit: () => access === 'edit' && imageOwner !== undefined && options.imageAccess?.current()?.user.id === imageOwner,
  })
  cleanup.defer(() => imageWrites.dispose())
  // 链接的改写（profile/link-policy.ts，M3-P3 设计 §3.6，DEF-021）：阅读与编辑都装，订阅在入口守卫之后，不改变上面的不变量
  // （入口守卫仍是第一个订阅者、直到销毁才退订；改写器随编辑器销毁，先于入口守卫退订）。在创建工作簿之前装上：
  // 打开过程中的写入（公式的初次计算写回的 HYPERLINK() 结果）同样经过它。它与只读的防火墙互不影响：Facade 先调完全部订阅者再看取消
  const links = installLinkPolicy(univerAPI)
  cleanup.defer(() => links.dispose())
  // 变更检测与只读的防火墙用同一份判定的配置：只读时，变更检测会认作修改的一律取消（M2-P3 设计 §3.3）
  const classifier: ChangeClassifierConfig = { unitId: snapshot.unitId, excludedMutationIds: CHANGE_DETECTION_EXCLUDED_MUTATIONS }
  const readOnly = access === 'read' ? installReadOnlyGuard(univer, univerAPI, classifier) : undefined
  if (readOnly !== undefined)
    cleanup.defer(readOnly.dispose)
  const changes = createChangeTracker(univer, univerAPI, classifier, { forcedRound: recalculate })
  cleanup.defer(changes.dispose)
  // 主线程模式：从这时起销毁之前都要先停下正在算的一轮（计算要到创建工作簿之后才开始；跟踪器从这里起看得到每一轮）
  if (formula.execution.kind === 'main-thread')
    rounds.round = formulaRoundOf(univerAPI, changes)
  // 组合输入与面板的防抖（M3-P4）：只看页面上的 DOM 事件，与 SDK 无关；随编辑器销毁
  const composition = watchComposition(container.ownerDocument, { ignoreWithin: options.pageUi })
  cleanup.defer(composition.dispose)
  const cellEditing = watchCellEditing(univerAPI, snapshot.unitId, changes.onChange, composition.composing)
  cleanup.defer(cellEditing.dispose)
  const lifecycle = watchLifecycle({ univerAPI, installImagePolicy: async () => installRestrictedImageFunction(univer, location.origin) })
  cleanup.defer(lifecycle.dispose)
  const panels = watchPanelDebounces(container.ownerDocument, { ignoreWithin: options.pageUi })
  cleanup.defer(panels.dispose)

  // 打开自检的"之前"一侧（M3-P4 设计 §3.11 第 3 条）：SDK 会改动交给 createWorkbook 的对象，先把载入的快照里的资源取出一份
  const resourcesBefore = structuredClone(snapshot.data.resources)
  const workbook = createWorkbook(univerAPI, snapshot)
  liveWorkbook = workbook
  // 还没写进模型的输入（Codex 评审 CX4）：单元格编辑器里的与面板防抖中的合成一个状态；单元格编辑器开着与否问工作簿，所以在它之后建
  const input = watchUncommittedInput({ cellEditorOpen: () => workbook.isCellEditing(), cellInput: cellEditing, panelInput: panels })
  cleanup.defer(input.dispose)
  // createWorkbook() 刚返回：表格的十个资源 hook 都已注册并加载完（6 个在 Starting 经 loadResources，4 个在 Ready 经晚注册），
  // 这时还没有渲染、没有公式的写回、也不可能有用户输入，资源比较最纯；只捕获资源（逐个 hook 的 toJson），与文档大小无关
  const created = checkCreated({
    profile: SHEET_PROFILE_ID,
    hookNames: resourceGuard.hookNames(),
    loadFailures: resourceGuard.loadFailures(),
    resourcesBefore,
    captured: resourceGuard.captureResources(snapshot.unitId),
  })
  // 工作表的权限点在创建工作簿时由 SDK 加入（初值允许），所以在这之后设
  readOnly?.applyWorksheetPoints()
  // Worker 的成功回报比整个编辑器就绪早；在这段间隙报错时，已兑现的 ready 不会再失败，必须另等故障信号。
  const failed = deferred<never>()
  const stopWatchingFailure = formula.onFailure(reason => failed.reject(new FormulaWorkerError(reason)))
  const observedFailure = formula.failure()
  if (observedFailure !== undefined)
    failed.reject(new FormulaWorkerError(observedFailure))
  try {
    await withDeadline(
      Promise.race([Promise.all([lifecycle.rendered, lifecycle.imagePolicyInstalled, formula.ready]), failed.promise]),
      READY_TIMEOUT_MS,
      () => new SheetEditorLoadError('ready-timeout', `${READY_TIMEOUT_MS / 1000} 秒内没有全部就绪（渲染、主线程与 Worker 的 IMAGE() 限制）`),
    )
  }
  finally {
    stopWatchingFailure()
  }
  // M4-P5：成功之后继续监听 Worker 错误，随整个实例销毁，不能在握手成功时撤掉。
  readOnly?.applyRenderedGuards()
  readOnly?.clearUndoStack()
  // 就绪之后再核对一次 hook 集合与这之前记下的加载问题：防 SDK 把注册挪到更晚（1.0.1 里两次的 hook 集合相同）
  const openCheck = recheckReady(created, { profile: SHEET_PROFILE_ID, hookNames: resourceGuard.hookNames(), loadFailures: resourceGuard.loadFailures() })
  const linkShortcut = installRichLinkShortcut(univer, () => managedLinkInput && access === 'edit')
  cleanup.defer(() => linkShortcut.dispose())
  const imageRuntime = installEditorImageInput({
    univer,
    unitId: snapshot.unitId,
    container,
    access,
    identity: options.imageAccess ?? { current: () => undefined, subscribe: () => () => {} },
    io: images,
    changed: options.onImageOperation ?? (() => {}),
    failed: options.onImageOperationFailure ?? (() => {}),
  })
  const imageInput = imageRuntime.input
  managedImageInput = true
  const retireImageInput = (): void => {
    managedImageInput = false
    imageRuntime.dispose()
  }
  rounds.imageInput = { dispose: retireImageInput }
  cleanup.defer(retireImageInput)
  // 裁剪框开着时撤销、重做图片自己的缩放与挪动，SDK 只重摆图片：让裁剪框跟着它，始终框着图片上的同一块（DEF-115、UR-088，与文字文档共用）
  if (access === 'edit') {
    const cropFrame = keepCropFrame(univer, snapshot.unitId, ['refreshTransform$', 'update$'])
    cleanup.defer(() => cropFrame.dispose())
    // 裁剪过的图片在右侧面板里填宽高、随单元格改大小，SDK 只写尺寸：裁剪范围按同样的倍数跟着变（DEF-119）
    const cropRanges = scaleSheetImageCrops(univer, snapshot.unitId)
    cleanup.defer(() => cropRanges.dispose())
    // 筛选着删行：SDK 只删看得见的，却告诉各个插件整段都删了，留下来的行上的批注、数据验证、合并与图片跟着没了（UR-098）
    const rowRemoval = removeRowsAroundFiltered(univer)
    cleanup.defer(() => rowRemoval.dispose())
  }
  if (import.meta.env.MODE === 'e2e') {
    const { installImageInputControl } = await importTesting(async () => import('./testing/image-input-control.ts'))
    const control = installImageInputControl({ container, pageUi: options.pageUi, input: imageInput })
    if (control !== undefined)
      cleanup.defer(control.dispose)
  }
  return { univer, univerAPI, workbook, changes, cellEditing, lifecycle, composition, panels, input, openCheck, formulaMode, formula, imageInput, inputPolicy }
}

/**
 * 未显式给定时的公式模式：生产默认 Worker。测试构建里地址参数可以选主线程模式（testing/formula-mode.ts，M3-P4 设计 §3.14，
 * US-M3-03 的两种模式）：生产构建里 MODE 是 production，这个分支与开关的分块都被去掉（门禁 artifacts 按模块来源核对）
 */
async function formulaModeOf(): Promise<FormulaMode> {
  if (import.meta.env.MODE === 'e2e') {
    const { formulaModeFromSearch } = await importTesting(async () => import('./testing/formula-mode.ts'))
    return formulaModeFromSearch(window.location.search)
  }
  return 'worker'
}

export async function createSheetEditor(options: CreateSheetEditorOptions): Promise<SheetEditor> {
  const snapshot = parseWorkbookSnapshot(options.snapshot)
  // 在开始挂载之前定下（测试构建里要等开关的分块载入）：挂载的同步部分不被拆开，测试构建的切换计时照旧（switch-timing.ts 的 sync-end）。
  // 显式选择优先；生产默认不等，也不引入测试构建的 URL 开关。
  const formulaMode = options.formulaMode ?? (import.meta.env.MODE === 'e2e' ? await formulaModeOf() : 'worker')
  const cleanup = createCleanupStack()
  const rounds: FormulaRoundRef = { round: undefined, images: undefined, imageInput: undefined }
  let mounted: MountedEditor
  try {
    mounted = await mount(options, snapshot, formulaMode, cleanup, rounds)
    // 重建之前的视图状态：就绪之后恢复（出错时 restoreViewState 报告、停在默认视图，不让创建失败）
    if (options.viewState !== undefined)
      restoreViewState(mounted.workbook, options.viewState)
    // 测试构建：就绪之后装上 E2E 的探针（M2-P3 设计 §3.7）。生产构建里 MODE 是 production，这个分支与探针的分块都被去掉，
    // 门禁 artifacts 核对生产产物里没有它。只能这样动态引入：静态引入时探针本身被摇树去掉，它补上的 Facade（probe-facades.ts）
    // 却留在生产构建里，门禁认不出（lint 拦下，M2-P6 复核 F5）
    if (import.meta.env.MODE === 'e2e') {
      const { installEditorProbe } = await importTesting(async () => import('./testing/e2e-probe.ts'))
      cleanup.defer(installEditorProbe(mounted))
    }
    // Worker 已握手之后、恢复视图或载入测试探针期间仍可能失败；不能把已经失效的实例交给页面。
    const failure = mounted.formula.failure()
    if (failure !== undefined)
      throw new FormulaWorkerError(failure)
  }
  catch (error) {
    await tearDown(cleanup, rounds)
    throw error
  }
  const { univer, univerAPI, workbook, changes, cellEditing, lifecycle, composition, panels, input, openCheck, formula, imageInput, inputPolicy } = mounted

  let disposed = false
  /** 这一次销毁（第一次调用 dispose 时开始）：重复调用等的都是它，不再销毁一次 */
  let disposal: Promise<void> | undefined
  const dispose = async (): Promise<void> => {
    if (disposal === undefined) {
      disposed = true
      disposal = tearDown(cleanup, rounds)
    }
    return disposal
  }

  const usable = (): void => {
    if (disposed)
      throw new Error('表格编辑器已经销毁')
  }

  const formulasSettled = (): boolean => !disposed && formula.failure() === undefined && changes.formulasSettled()
  const csv = createSheetCsv({
    univer: mounted.univer,
    workbook,
    univerAPI,
    canRead: () => !disposed && openCheck.ok && formula.failure() === undefined,
    canWrite: () => options.access === 'edit',
    formulasSettled,
    newId: () => crypto.randomUUID(),
    reportError: error => reportError(error),
  })

  return {
    unitId: snapshot.unitId,
    csv,
    sheetName(sheetId) {
      if (disposed)
        return undefined
      try {
        const name: unknown = workbook.getSheetBySheetId(sheetId)?.getSheetName()
        return typeof name === 'string' ? name : undefined
      }
      catch {
        return undefined
      }
    },
    formulaMode,
    workerFailure: formula.failure,
    onWorkerFailure: formula.onFailure,
    changeSeq: changes.changeSeq,
    onChange: changes.onChange,
    // 就绪时一定已经渲染完成
    lifecycle: () => lifecycle.current() ?? 'rendered',
    onLifecycle: lifecycle.onChange,
    isCellEditing: () => !disposed && workbook.isCellEditing(),
    uncommittedInput: () => disposed ? 'none' : input.current(),
    onUncommittedInputChange: input.onChange,
    async commitCellEditing() {
      usable()
      if (!workbook.isCellEditing())
        return true
      // 与按回车相同：SetCellEditVisibleOperation（keycode 为 ENTER）之后再等一个宏任务（sheets-ui 的 f-workbook.ts:265-281）
      await workbook.endEditingAsync(true)
      if (workbook.isCellEditing())
        return false
      // 跨工作表的提交在 SDK 里先切表（4 毫秒的定时器）再写入，一个宏任务不够：等单元格编辑的跟踪认出这次的写入，
      // 保存的捕获里才有这次的提交（第二轮复验）
      await cellEditing.settled()
      return true
    },
    async settleFormulas(timeoutMs) {
      usable()
      const settled = await pollUntil(() => formula.failure() !== undefined || changes.formulasSettled(), { timeoutMs, intervalMs: SETTLE_POLL_INTERVAL_MS })
      return settled && formula.failure() === undefined ? 'settled' : 'timeout'
    },
    formulasSettled,
    onFormulaProgress(listener) {
      if (disposed)
        return () => {}
      const stopProgress = changes.onFormulaProgress(listener)
      const stopFailure = formula.onFailure(listener)
      return () => {
        stopProgress()
        stopFailure()
      }
    },
    composing: () => !disposed && composition.composing(),
    onCompositionChange: composition.onChange,
    settlePanels: async () => panels.settled(),
    settleInput: () => {
      if (disposed)
        return
      inputPolicy?.settle()
      // 选中单元格直接打拼音，SDK 一打开编辑器就清空了原有的内容：拼音都撤回、取消了，随后的提交会把它换成空的，放弃这次编辑（同按 Esc）
      if (cellEditing.emptyAfterComposing())
        void workbook.abortEditingAsync().catch((error: unknown) => reportError(error))
      // 还没做完的图片操作一并取消（M6-P4 S4）：切换里最后一次捕获之后还要等释放编辑权，这时才插进来的图片会悄悄丢掉
      imageInput?.cancel()
      // 还开着的裁剪框关上、写进去，同按回车（DEF-113）：不写的话，以只读重建时刚裁的就没了，没有任何提示。没有开着时 SDK 什么也不做
      if (options.access === 'edit')
        univerAPI.syncExecuteCommand(CLOSE_IMAGE_CROP)
    },
    capture() {
      usable()
      // 多格数组公式锚点不带缓存值，重开时由 WHEN_EMPTY 定向重算、恢复溢出结果（M5R-I-07，snapshot-capture-form.ts）
      return captureWorkbookData(univer, workbook.save())
    },
    viewState: () => disposed ? undefined : readViewState(workbook),
    openCheck,
    dispose,
  }
}
