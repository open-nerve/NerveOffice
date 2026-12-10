// 测试构建的页面自检的挂接（M3-P2 设计 §3.5，真实 Safari 的复核）：表格的启动装配（start.tsx 的 kit，M6-P1 S8c）只在测试构建里动态引入这里，
// 会话层的组装处在地址带 selftest 时、载入之前挂上它（生产构建里 MODE 是 production，那个分支与这个分块都被去掉，门禁 artifacts 核对）。
// M6-P2 S10（spec §2）：kit 按地址里的场景认领——表格认得的场景（selftest-report.ts 的 SELFTEST_SCENARIOS 与 crash-recovery）才交回这里的挂接
// （selftestWatchOf），文字文档的场景由文字文档的挂接认领。与类型无关的部分（生命周期、页面日志、放行离开提示、等 steady）搬到会话层的
// testing/selftest-page.ts，两类共用，行为不变；这里留下表格的场景要的准备（交接、刷新、崩溃与本机保存）、交接与请求编辑要看的视图、发件箱的复核。
// 它只用页面的通用部分（视图、订阅、进入编辑），类型取会话层通用的（S8 spec §3.3）。
// 页面开始载入时就挂上页面错误与可见性的收集，订阅页面的状态；到 steady（或载入失败、等不到就绪）之后，才动态引入编辑器的自检模块
// （editor/testing/selftest.ts），由它跑完检查、把结果带到地址里的 next。
import type { SelftestHost, SelftestPageView } from '../../editor/testing/selftest.ts'
import type { EditModeState, EditorPage, EditorPageElements, LeaseLoss, SelftestWatch } from '../document-editor/index.ts'
import type { PageLog, SelftestLifetime } from '../document-editor/testing/selftest-page.ts'
import { documentIdFromPagePath } from '@nerve-office/contracts'
import { DEAF_HOLDER_SCENARIO, isSelftestScenario } from '../../editor/testing/selftest-report.ts'
import { allowLeaveForReport, selftestLifetime, watchPage, watchUntilSteady } from '../document-editor/testing/selftest-page.ts'

/** 崩溃恢复的自检（M4-P1）：不在 SELFTEST_SCENARIOS 里，挂接另走 watchCrashSelftest */
const CRASH_RECOVERY_SCENARIO = 'crash-recovery'

/** 表格认领的场景：SELFTEST_SCENARIOS 与崩溃恢复（M6-P2 S10 spec §2.1） */
export function claimsSelftestScenario(scenario: string): boolean {
  return isSelftestScenario(scenario) || scenario === CRASH_RECOVERY_SCENARIO
}

/** 表格认得这个场景时交回挂接，不认得时 undefined（kit 的 selftest 加载器用它认领） */
export function selftestWatchOf(scenario: string): SelftestWatch | undefined {
  return claimsSelftestScenario(scenario) ? watchForSelftest : undefined
}

/**
 * 要在编辑时跑的场景（地址里 selftest 的值）：M3-P2 起打开即阅读，到了阅读的 steady 之后先进入编辑（与页头的"编辑"同一个入口），
 * 到了编辑的 steady 再跑自检。enter-exit 在阅读时开始，场景里自己点页头的"编辑""退出编辑"（S5），按 host.view 等页面的状态变化。
 * 捕获时机的复核（M3-P4 S1）都在编辑时跑；交接的复核（M3-P5）里正在编辑的 A（takeover-holder）在编辑时跑，另开的 B 与刷新的那一步在阅读时开始；
 * 请求编辑的两条路（M3-P6）里被暂停的持有者（paused-holder）在编辑时跑，请求方（request-waiter）在阅读时开始。
 * 真实浏览器的前置复核（M4-P1 S1）里捕获成本（capture-cost）与公式冻结（perf-baseline）在编辑时跑（生产的捕获与公式计算都在编辑时），
 * 存储与 Worker 的探针（storage、key-transfer、storage-quota、worker-stall）与生产发件箱的两项（outbox-stall、outbox-pipeline）用不着编辑器，
 * 在阅读时跑
 */
const EDITING_SCENARIOS: ReadonlySet<string> = new Set(['edit-chrome', 'environment', 'change-detection', 'formula-timing', 'auto-height', 'large-copy', 'composition', 'hidden-save', 'takeover-holder', 'takeover-holder-deaf', 'paused-holder', 'paused-local-holder', 'capture-cost', 'perf-baseline', 'local-save-online', 'local-save-offline'])

/** 交接频道的名字前缀（same-browser.ts 的 nerve-office:doc:<documentId>） */
const HANDOVER_CHANNEL_PREFIX = 'nerve-office:doc:'

/**
 * 交接的复核里收不到交接频道消息的 A（takeover-holder-deaf，M3-P5）：这一页的 BroadcastChannel 换成不挂交接频道的 message 监听的子类（别的频道照常），
 * 模拟被暂停、冻结、卡住的标签页——与 E2E 的 support/sheet.ts 的 deafenHandover 同一个办法。要在编辑器页第一次打开交接频道之前装上：频道在建编辑模式时
 * 就打开（tab-handover.ts 订阅交接请求；same-browser.ts 第一次收发时才打开，组装处每次打开时才取全局的 BroadcastChannel），那时载入的会话、详情与内容
 * 都已回来——组装处在测试构建、地址带 selftest 时等这里挂上之后才开始载入（start.tsx，审查 B8），不靠分块与请求谁先回来
 */
export function deafenHandoverChannel(scope: { BroadcastChannel: typeof BroadcastChannel } = globalThis): () => void {
  const Original = scope.BroadcastChannel
  const DeafChannel = class extends Original {
    override addEventListener<K extends keyof BroadcastChannelEventMap>(type: K, listener: (this: BroadcastChannel, event: BroadcastChannelEventMap[K]) => unknown, options?: boolean | AddEventListenerOptions): void
    override addEventListener(type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions): void
    override addEventListener(type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions): void {
      if (type === 'message' && this.name.startsWith(HANDOVER_CHANNEL_PREFIX))
        return
      super.addEventListener(type, listener, options)
    }
  }
  scope.BroadcastChannel = DeafChannel
  return () => {
    if (scope.BroadcastChannel === DeafChannel)
      scope.BroadcastChannel = Original
  }
}

/**
 * 失去编辑权的原因的写法（交给自检）：种类，被接管的另带在哪里（taken-over:this-browser、taken-over:elsewhere），续上时别处正在编辑的另带是谁
 * （held:other 是别人、held:self 是自己在别的标签页或设备上、held:unknown 是不知道，M3-P6）
 */
function lossOf(loss: LeaseLoss): string {
  if (loss.kind === 'taken-over')
    return `${loss.kind}:${loss.where}`
  if (loss.kind === 'held')
    return `${loss.kind}:${loss.holder === undefined ? 'unknown' : loss.holder.sameUser ? 'self' : 'other'}`
  return loss.kind
}

/**
 * 交接的复核（M3-P5，editor/testing/selftest-handover.ts）与请求编辑的复核（M3-P6，selftest-request.ts）要看的那一部分状态：阅读时"在此编辑"的进展、
 * 持有者是自己时那个页面在哪里、上一次操作留下的说明（另存为副本成功之后回到阅读的，另带建好的副本）、请求方这一侧的进展（granted 另带在等什么）；
 * 编辑与离开编辑时持有者这一侧在等回应的请求是谁发的、离开的原因；失去编辑权时的原因、有没有没保存的修改、另存为副本的进展与建好的副本。
 * 别的状态没有这些
 */
export function handoverViewOf(mode: EditModeState | undefined): Partial<SelftestPageView> {
  if (mode === undefined)
    return {}
  switch (mode.kind) {
    case 'reading':
      // 另存为副本成功之后按最新的内容重建为阅读：说明里带着建好的副本
      return {
        takeover: mode.takeover?.kind,
        selfHolder: mode.selfHolder,
        notice: mode.notice?.kind,
        copyDocumentId: mode.notice?.kind === 'copied' ? mode.notice.document.id : undefined,
        request: mode.request?.kind,
        requestUntil: mode.request?.kind === 'granted' ? mode.request.until : undefined,
      }
    case 'editing':
      return { incoming: mode.request?.requester.id }
    case 'exiting':
      return { incoming: mode.request?.requester.id, leaving: mode.cause }
    case 'losing':
      return { loss: lossOf(mode.loss) }
    case 'lost':
      return { loss: lossOf(mode.loss), unsaved: mode.unsaved, copy: mode.copy.kind, copyDocumentId: mode.copy.kind === 'done' ? mode.copy.document.id : undefined }
    case 'opening':
    case 'entering':
    case 'failed':
    case 'unavailable':
      return {}
  }
}

/** 刷新恢复发生在 steady 前；从 load 前观察，不等待指纹计算、不读取令牌、不改变请求。 */
function watchReloadSaves(documentId: string, lifetime: SelftestLifetime): NonNullable<SelftestHost['reloadSaves']> {
  const marks: ReturnType<NonNullable<SelftestHost['reloadSaves']>>[number][] = []
  // eslint-disable-next-line ts/unbound-method -- 保存身份用于归还；实际调用只用下方绑定 window 的函数
  const original = window.fetch
  const originalFetch = original.bind(window)
  const wrapped: typeof window.fetch = async (input, init) => {
    const request = input instanceof Request ? input : undefined
    const url = new URL(request?.url ?? String(input), location.href)
    if (lifetime.stopped() || (init?.method ?? request?.method ?? 'GET').toUpperCase() !== 'PUT' || url.pathname !== `/api/documents/${documentId}/content`)
      return originalFetch(input, init)
    let bodyHash: Promise<string>
    try {
      const bytes = init?.body === undefined && request !== undefined ? request.clone().arrayBuffer() : new Response(init?.body).arrayBuffer()
      bodyHash = bytes.then(async bytes => crypto.subtle.digest('SHA-256', bytes))
        .then(hash => [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join(''))
        .catch(() => 'unavailable')
    }
    catch {
      bodyHash = Promise.resolve('unavailable')
    }
    // 测试构建不引入 editing 契约的运行时代码，避免分块重复初始化 zod；单测以契约常量验证头名。
    const mark: (typeof marks)[number] = { wall: Date.now(), query: url.searchParams.toString(), bodyHash, hasLease: new Headers(init?.headers ?? request?.headers).has('x-edit-lease') }
    marks.push(mark)
    try {
      const response = await originalFetch(input, init)
      mark.status = response.status
      return response
    }
    catch (error) {
      mark.status = 'failed'
      throw error
    }
  }
  window.fetch = wrapped
  lifetime.keep(() => {
    if (window.fetch === wrapped)
      window.fetch = original
  })
  return () => marks
}

/** 地址带 selftest 时（会话层的 start.tsx 判断）：等页面到 steady，然后跑自检 */
export function watchForSelftest(page: EditorPage, elements: EditorPageElements, reloadDiagnostics?: () => unknown, signal?: AbortSignal): void | Promise<void> {
  const lifetime = selftestLifetime(signal)
  if (lifetime.stopped())
    return
  const startedAt = new Date().toISOString()
  const documentId = documentIdFromPagePath(window.location.pathname)
  const scenario = new URLSearchParams(window.location.search).get('selftest') ?? ''
  if (scenario === DEAF_HOLDER_SCENARIO)
    lifetime.keep(deafenHandoverChannel())
  const reloadSaves = documentId !== undefined && scenario === 'refresh-save' ? watchReloadSaves(documentId, lifetime) : undefined
  const log = watchPage(window, lifetime)
  const prepared = async (work: Promise<void>): Promise<void> => work.catch((error: unknown) => {
    lifetime.stop()
    throw error
  })
  if (scenario === CRASH_RECOVERY_SCENARIO) {
    return prepared(import('../../editor/testing/selftest.ts').then(async ({ watchCrashSelftest }) => {
      if (lifetime.stopped())
        return
      await watchCrashSelftest({
        documentId: documentId ?? '',
        chrome: elements.chrome,
        view: () => ({ mode: page.view().mode?.kind, surface: page.view().surface, save: page.view().save?.status }),
        pageErrors: () => [...log.pageErrors, ...log.consoleErrors],
        recovered: () => page.view().recovery?.stage === 'restored',
        subscribe: listener => page.subscribe(listener),
        diagnostics: reloadDiagnostics,
      })
    }))
  }
  const watch = (localPause?: SelftestHost['localPause'], localSave?: SelftestHost['localSave']): void => {
    if (!lifetime.stopped())
      watchScenario(page, elements, { scenario, startedAt, documentId, log, reloadSaves, localPause, localSave }, lifetime)
  }
  if (scenario === 'paused-local-holder') {
    return prepared(import('../../editor/testing/selftest.ts').then(async ({ prepareLocalPauseSelftest }) => {
      if (lifetime.stopped())
        return
      const localPause = await prepareLocalPauseSelftest(documentId ?? '')
      lifetime.keep(() => localPause.dispose())
      watch(localPause)
    }))
  }
  if (scenario === 'local-save-online' || scenario === 'local-save-offline') {
    return prepared(import('../../editor/testing/selftest.ts').then(async ({ prepareLocalSaveSelftest }) => {
      if (lifetime.stopped())
        return
      const localSave = await prepareLocalSaveSelftest(documentId ?? '')
      lifetime.keep(() => localSave.dispose())
      watch(undefined, localSave)
    }))
  }
  watch()
}

function watchScenario(page: EditorPage, elements: EditorPageElements, setup: {
  readonly scenario: string
  readonly startedAt: string
  readonly documentId: string | undefined
  readonly log: PageLog
  readonly reloadSaves: ReturnType<typeof watchReloadSaves> | undefined
  readonly localPause: SelftestHost['localPause']
  readonly localSave: SelftestHost['localSave']
}, lifetime: SelftestLifetime): void {
  const { scenario, startedAt, documentId, log, reloadSaves, localPause, localSave } = setup
  const allowLeave = allowLeaveForReport(window, lifetime)
  // 打开即阅读：要在编辑时跑的场景先进入编辑，只进一次；到了就绪（或载入失败、等不到、开始就在后台）再交给自检（会话层的 watchUntilSteady）
  watchUntilSteady(page, EDITING_SCENARIOS.has(scenario), (state, firstLoad) => {
    const host: SelftestHost = {
      documentId: documentId ?? '',
      surface: elements.surface,
      chrome: elements.chrome,
      startedAt,
      page: state,
      view: () => {
        const { mode, surface, save } = page.view()
        return { mode: mode?.kind, surface, save: save?.status, ...handoverViewOf(mode) }
      },
      subscribe: listener => page.subscribe(listener),
      visibility: () => log.visibility,
      allowLeave,
      pageErrors: () => log.pageErrors,
      consoleErrors: () => log.consoleErrors,
      ignoredNotices: () => log.ignoredNotices,
      firstLoad,
      reloadSaves,
      localPause,
      localSave,
      // 生产的发件箱（M4-P1 的复核）：用到的场景才引入（document-editor/outbox/testing/ 只在测试构建里、只能动态引入）
      outboxReview: async () => (await import('../document-editor/outbox/testing/outbox-review-probe.ts')).createOutboxReview(),
    }
    void import('../../editor/testing/selftest.ts').then(async ({ runSelftestAndReport }) => {
      if (!lifetime.stopped())
        await runSelftestAndReport(host)
    })
  }, lifetime)
}
