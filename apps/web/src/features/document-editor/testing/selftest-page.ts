// 页面自检的挂接里与类型无关的部分（M6-P2 S10 spec §2.2）：从表格的挂接（features/sheet-editor/selftest-hook.ts）原样搬来，两类文档的挂接共用，
// 行为不变。只在测试构建里：两类文档的挂接在 kit 认领了地址里的场景时才被动态引入，它们静态引用这里（门禁 artifacts 按来源核对，生产构建里不能有）。
// - 挂接的生命周期：挂上的东西按逆序归还；异步准备晚到的资源在登记时立即释放；
// - 页面日志：从挂上起收集没接住的异常、没处理的拒绝、console.error（照常转给原来的）与可见性，浏览器的 ResizeObserver 通知另记；
// - 自检整页跳走交回结果的那一刻放行离开提示；
// - 等 steady：要在编辑时跑的场景先进入编辑（只进一次），进入有了结果之后再等；载入失败、90 秒等不到、开始就在后台时同样交出，说明原因；
//   第一次载入时容器第一次到 ready、steady 的时刻同步记下（M4-P1 S1 的首屏）。
// 只用会话层的类型，不引用编辑器的适配层：交出的页面状态与 editor/testing/selftest-report.ts 的 SelftestPage 结构相同，由挂接拼成自检要的 host
import type { EditorPage, EditorPageLoad } from '../editor-page.ts'

/** 等页面到 steady 最多等多久（编辑器的就绪时限是 20 秒，steady 在渲染完成之后 3 秒；留出余量） */
const STEADY_TIMEOUT_MS = 90_000

/**
 * 页面开始时在后台（document.visibilityState 是 hidden）：等这么久还是隐藏的，就不等 steady，直接交给自检说明原因。
 * Safari 不给隐藏的标签页动画帧，几秒之后连计时器也停了（2026-10-04 本机 Safari 27.0 实测：open -g 在后台打开的标签页一开始就是 hidden，
 * 动画帧 0 帧，计时器约 6 秒之后不再触发），编辑器画不出来、自检做不完；趁计时器还在走把原因交回去，驱动脚本不必等到超时
 */
const HIDDEN_GRACE_MS = 2_000

/**
 * 浏览器按 ResizeObserver 规范报告的"这一帧还有没送达的尺寸变化通知"：不是应用的错误（与 E2E 的 support/page-errors.ts 同一个判断，
 * 那里写着原委），记进 ignoredNotices
 */
const RESIZE_OBSERVER_LOOP_NOTICE = /^ResizeObserver loop (?:completed with undelivered notifications\.?|limit exceeded)$/

/** 本挂接的资源按逆序归还；异步准备晚到的资源在登记时立即释放。 */
export function selftestLifetime(signal?: AbortSignal) {
  let stopped = signal?.aborted ?? false
  const cleanups: (() => void)[] = []
  const stop = (): void => {
    if (stopped)
      return
    stopped = true
    signal?.removeEventListener('abort', stop)
    for (const cleanup of cleanups.splice(0).reverse())
      cleanup()
  }
  signal?.addEventListener('abort', stop, { once: true })
  return {
    stopped: () => stopped,
    stop,
    keep: (cleanup: () => void): void => {
      if (stopped)
        cleanup()
      else
        cleanups.push(cleanup)
    },
  }
}

export type SelftestLifetime = ReturnType<typeof selftestLifetime>

export function describeValue(value: unknown): string {
  if (value instanceof Error)
    return `${value.name}: ${value.message}`
  if (typeof value === 'string')
    return value
  try {
    return JSON.stringify(value) ?? String(value)
  }
  catch {
    return String(value)
  }
}

export interface PageLog {
  readonly pageErrors: string[]
  readonly consoleErrors: string[]
  readonly ignoredNotices: string[]
  readonly visibility: string[]
}

/** 收集异常、拒绝、console.error 与页面可见性；取消挂接时归还监听和仍由本挂接拥有的包装。 */
export function watchPage(target: Window, lifetime: SelftestLifetime): PageLog {
  const log: PageLog = { pageErrors: [], consoleErrors: [], ignoredNotices: [], visibility: [`${new Date().toISOString()} ${target.document.visibilityState}`] }
  const onError = (event: ErrorEvent): void => {
    const text = event.error instanceof Error ? describeValue(event.error) : event.message
    ;(RESIZE_OBSERVER_LOOP_NOTICE.test(event.message) ? log.ignoredNotices : log.pageErrors).push(text)
  }
  target.addEventListener('error', onError)
  const onRejection = (event: PromiseRejectionEvent): void => {
    log.pageErrors.push(`没有处理的拒绝 ${describeValue(event.reason)}`)
  }
  target.addEventListener('unhandledrejection', onRejection)
  // 自检要收集页面里 console.error 的调用（M3-P2 设计 §3.5）：包装它，照常转给原来的
  /* eslint-disable no-console -- 见上一行：只在测试构建的自检里包装 console.error */
  const original = console.error
  const wrapped = (...args: unknown[]): void => {
    if (!lifetime.stopped())
      log.consoleErrors.push(args.map(describeValue).join(' '))
    original.apply(console, args)
  }
  console.error = wrapped
  lifetime.keep(() => {
    if (console.error === wrapped)
      console.error = original
  })
  /* eslint-enable no-console */
  const onVisibility = (): void => {
    log.visibility.push(`${new Date().toISOString()} ${target.document.visibilityState}`)
  }
  target.document.addEventListener('visibilitychange', onVisibility)
  lifetime.keep(() => {
    target.removeEventListener('error', onError)
    target.removeEventListener('unhandledrejection', onRejection)
    target.document.removeEventListener('visibilitychange', onVisibility)
  })
  return log
}

/**
 * 自检交回结果时整页跳走：捕获时机的场景在编辑时改了内容、没有保存，编辑器页的离开提示（page-guards.ts 的 beforeunload）会拦这次跳转。
 * 浏览器只在这一页有过可信的用户操作时才弹"确定离开"的对话框（合成的事件不算），而一旦弹出，对话框是模态的，页面停住、结果交不回去：
 * 2026-10-05 第一次 S1 运行就卡在 change-detection 交回结果的那一刻（Safari 的日志里跳转刚开始、窗口随即失去活动状态，之后再没有心跳
 * 与请求；最小的探针页只有合成事件时 Safari 27 不弹，那一页之前可能有人点过窗口，复核报告 F1）。所以自检自己跳走的那一刻（allowLeave 之后）
 * 在捕获阶段先于页面的监听拦下这个事件，离开提示不生效；别的时候照常（DOM 规范：目标上捕获阶段的监听先于冒泡阶段的）
 */
export function allowLeaveForReport(target: Window, lifetime: SelftestLifetime): () => void {
  let leaving = false
  const onLeave = (event: BeforeUnloadEvent): void => {
    if (leaving)
      event.stopImmediatePropagation()
  }
  target.addEventListener('beforeunload', onLeave, { capture: true })
  lifetime.keep(() => target.removeEventListener('beforeunload', onLeave, { capture: true }))
  return () => {
    leaving = true
  }
}

/** 载入失败时的说明 */
function failureOf(load: EditorPageLoad): string {
  return 'error' in load ? `${load.kind}：${describeValue(load.error)}` : load.kind
}

/** 自检开始时页面的状态（与 editor/testing/selftest-report.ts 的 SelftestPage 结构相同） */
export interface SelftestPageState {
  readonly state: 'ready' | 'failed' | 'timeout' | 'hidden'
  readonly readOnly?: boolean
  readonly detail?: string
}

/**
 * 编辑器页第一次载入（打开即阅读）时容器第一次到 ready、steady 的时刻：performance.now()，还没到时是 null
 * （与 editor/testing/selftest-session.ts 的 SelftestFirstLoad 结构相同）
 */
export interface FirstLoadMarks {
  readonly ready: number | null
  readonly steady: number | null
}

/**
 * 等页面就绪，然后调用 begin（只调用一次）：到 steady（阅读或编辑）时按只读与否交出 ready；载入失败、90 秒等不到 steady、开始时在后台且
 * 2 秒之后还隐藏时，交出原因。editing 为真的场景：到阅读的 steady 之后先进入编辑（与页头的"编辑"同一个入口），只进一次；进入有了结果
 * （进入了编辑，或者被占用、不能编辑而留在阅读）之后再看：进入了就等编辑的 steady，留在阅读就照样交出，自检按只读打开说明。
 * begin 拿到第一次载入的时刻的读取（订阅在载入之前，之后进入编辑重建时不改）
 */
export function watchUntilSteady(page: EditorPage, editing: boolean, begin: (state: SelftestPageState, firstLoad: () => FirstLoadMarks) => void, lifetime: SelftestLifetime): void {
  let started = false
  const firstLoad: { ready: number | null, steady: number | null } = { ready: null, steady: null }
  let unsubscribe: (() => void) | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let hiddenTimer: ReturnType<typeof setTimeout> | undefined
  const start = (state: SelftestPageState): void => {
    if (started || lifetime.stopped())
      return
    started = true
    unsubscribe?.()
    clearTimeout(timer)
    clearTimeout(hiddenTimer)
    begin(state, () => ({ ...firstLoad }))
  }
  let entering: 'no' | 'requested' | 'settled' = editing ? 'no' : 'settled'
  const onChange = (): void => {
    if (lifetime.stopped())
      return
    const { load, mode, surface } = page.view()
    if (firstLoad.ready === null && (surface === 'ready' || surface === 'steady'))
      firstLoad.ready = performance.now()
    if (firstLoad.steady === null && surface === 'steady')
      firstLoad.steady = performance.now()
    if (load.kind === 'ready' && surface === 'steady' && (mode?.kind === 'reading' || mode?.kind === 'editing')) {
      if (mode.kind === 'reading' && entering !== 'settled') {
        if (entering === 'no') {
          entering = 'requested'
          const settle = (): void => {
            entering = 'settled'
            onChange()
          }
          void page.enterEditing().then(settle, settle)
        }
        return
      }
      start({ state: 'ready', readOnly: mode.kind === 'reading' })
    }
    else if (load.kind !== 'loading' && load.kind !== 'ready') {
      start({ state: 'failed', detail: failureOf(load) })
    }
  }
  unsubscribe = page.subscribe(onChange)
  lifetime.keep(() => unsubscribe?.())
  timer = setTimeout(() => start({ state: 'timeout', detail: `${STEADY_TIMEOUT_MS / 1000} 秒内没有到 steady（${page.view().load.kind}）` }), STEADY_TIMEOUT_MS)
  lifetime.keep(() => clearTimeout(timer))
  if (document.visibilityState === 'hidden') {
    hiddenTimer = setTimeout(() => {
      if (document.visibilityState === 'hidden')
        start({ state: 'hidden', detail: '页面在后台（document.visibilityState 是 hidden）：浏览器暂停了隐藏页面的动画帧与计时器，编辑器画不出来，自检做不了。让浏览器的窗口露出来再跑' })
    }, HIDDEN_GRACE_MS)
    lifetime.keep(() => clearTimeout(hiddenTimer))
  }
  onChange()
}
