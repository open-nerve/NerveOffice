// 输入法事件归一（M6-P3 S2 spec §3，P3 设计 §3.3，US-M6-10，DEF-013）。
// WebKit 提交组字时先派发文字为最终文字的 compositionend，最后一次 compositionupdate 仍是拼音；SDK 1.0.1 的组字控制器（docs-ui 的
// DocIMEInputController._updateContent）见到“end 的文字与记下的不同”就走另一条路，按拼音的长度写撤销信息：撤销多删、重做插回拼音。
// Chrome 先派发文字为最终文字的 update，再派发文字相同的 end，SDK 走“文字相同即收尾”，历史完整。这里把 WebKit 的顺序归成 Chrome 的：
// - 拦下这份文档的隐藏输入框上、文字非空且与最后一次非空的 update 不同的 compositionend（stopImmediatePropagation：组合观察与 SDK 都收不到；
//   它不能取消，不调 preventDefault），立即在同一个元素上补发文字为最终文字的 compositionupdate，一个宏任务之后补发文字相同的 compositionend；
// - 补发的 end 必须在 SDK 记下补发的 update 的文字之后：SDK 在 ime-input 命令完成之后才记，命令一路只经过微任务（spec §1.1），
//   所以任何后来的事件到达时都已记下；又必须在后来的任何事件到达 SDK 之前：待发期间，补发时机的事件（FLUSH_EVENTS、任何元素上的组字事件、
//   页面变为隐藏）一到窗口的捕获阶段就先同步补发，再放行它；销毁时同样先补发；
// - 上一条假设原生的 compositionend 在顶层派发（调用栈为空，每个监听执行完都有微任务检查点）：输入法提交的文字经进程间通信、作为单独的
//   任务到达。脚本里同步嵌套派发的、文字不同的 end 不在此列（同一调用里随后的失焦会在 SDK 记下之前补发 end，按拼音的长度删字）；
//   浏览器因脚本移动焦点而当场提交组字时，用的是当前的组字文字（与最后一次 update 相同），原样放行，走不到这里（spec §1.1，S8 人工核对一项）；
// - 文字为空（取消组字）或相同（Chrome 的顺序）：原样放行。别的元素（页头、对话框里的输入框、SDK 的其他编辑器）上的组字原样放行；
// - 自己补发的事件记在 WeakSet 里，监听见到就放行，不靠 isTrusted（Chrome 的 compositionend 全是 untrusted）。
// 在窗口的捕获阶段监听：早于组合观察（document 的捕获阶段，composition-watch.ts）与 SDK（目标阶段），组合观察只看到补发的那次结束，
// “组字结束”正好在 SDK 收尾之时。交互屏障（features/document-editor/interaction-barrier.ts）同在窗口的捕获阶段，页面载入时装上、之后只切开关，
// 总是排在归一之前（M6-P3 S10，S3 独立审查 I-1）：挂着时原生的与补发的事件都到不了这里与 SDK。所以编辑模式开始切换、页面挂上屏障之前，
// 编辑器先调 settle 当即补发待发的 end（edit-mode.ts 的 setMode）；不然原生的 end 在挂上之前到达、补发的 end 排到了挂上之后被拦下，
// SDK 停在组字中，退出没成、留在编辑时它在下一次组字之前丢下键入（S2 独立审查 Minor 2）
// 出错时输入不能停下（P3 设计 §3.12）：每个监听都接住异常并上报，原事件照常放行；补发失败时把拦下的 end 原样补发一次，退回 SDK 的默认行为。
// 不记录输入的内容：上报只带异常本身
// 认哪些隐藏输入框由装配的一方给出（isDocInput）：文字文档是这份文档的（doc-input/input-policy.ts）；表格编辑器页是页面上全部 docs-ui
// 编辑器的（sheet-input-policy.ts，DEF-097、DEF-098：同一个组字控制器、同一个缺陷）。下文的“这份文档”指认得的隐藏输入框。两类编辑器共用，放在中性的
// editor/ime/（S2 独立审查 Minor 6；按键判定 shared/lib/ime-key.ts 平台的弹窗也用，放在共用的一侧）
// 接管点（M6-P3 S3 spec §3.4，可选，文字文档的 `/` 用，表格编辑器页不给）：SDK 在组字时读隐藏输入框的文字判定开不开它的 `/` 菜单
// （docs-ui 的段落菜单服务，compositionupdate 经 onInputBefore$；Chromium 派发 update 时输入框里还是上一次的组字文字）。
// - withholdUpdate：这份文档的输入框上、不是自己补发的 update 交给 SDK 之前问一次，回答 true 就拦下：SDK 收不到，也不记作它见过的文字；
// - claimEnd：文字非空的原生 end 交给 SDK 之前问一次（先于上面“相同就放行、不同就补发”的比较），回答 true 就接管提交：拦下原事件，
//   在同一个元素上补发文字为空的 end（SDK 按整次组字攒下的撤销信息撤回已写进正文的组字文字，不进历史，复位），再调用 commit，
//   由装配的一方写进提交的文字。补发空的 end 出错时把原来的 end 原样补发，退回 SDK 的默认行为（end 不触发 SDK 的菜单）；
// - 接管点出错时接住、上报，按没有接管走；commit 出错时上报（SDK 的组字已撤回，这次提交的文字没有写进正文）
// 撤回还没选定的组字（withdraw，停止输入时用：文字文档 M6-P5 S6，表格 S8）：组字中 SDK 已经把拼音写进文档，靠组字结束那次修改之后的捕获覆盖
// （计划书 §7.3）；编辑权交出、失去之后没有下一次捕获，拼音就留在文档里。补发文字为空的 end，与接管点同一条路：SDK 撤回写进去的文字、恢复组字之前的
// 选区，不进历史。
// 没有见到开始的组字：SDK 没有开始就不知道写在哪里，整段丢掉，所以先补发一次 compositionstart。两种情形：
// - 撤回了，浏览器不知道：离开没成、留在编辑时，同一次组字接着来，没有新的开始；
// - 交互屏障挂着时才开始的（正在存上再离开）：开始被它拦下，离开没成、留在编辑之后接着来（M6-P5 S8）

/** 待发期间先补发、再放行的事件：不论目标在哪里（组字事件与页面隐藏另行处理） */
const FLUSH_EVENTS = ['keydown', 'keyup', 'beforeinput', 'input', 'pointerdown', 'mousedown', 'paste', 'cut', 'drop', 'blur', 'focusout', 'pagehide'] as const
const COMPOSITION_EVENTS = ['compositionstart', 'compositionupdate', 'compositionend'] as const

/** 归一的接管点（S3 spec §3.4）：都由装配的一方给出 */
export interface ImeTakeover {
  /** 这份文档的输入框上、不是自己补发的 compositionupdate 交给 SDK 之前问一次：true 就拦下（SDK 收不到，也不记作它见过的文字） */
  readonly withholdUpdate: (event: CompositionEvent) => boolean
  /** 这份文档的输入框上、文字非空的原生 compositionend 交给 SDK 之前问一次：true 就接管提交 */
  readonly claimEnd: (data: string) => boolean
  /** 接管之后、SDK 已撤回组字时调用：写进提交的文字；target 是这份文档的输入框 */
  readonly commit: (data: string, target: EventTarget) => void
}

export interface ImeNormalizeOptions {
  /** 认得的隐藏输入框：文字文档的这份文档（internal-api 的 isDocHiddenInput），或表格编辑器页上全部 docs-ui 编辑器的（isAnyDocHiddenInput） */
  readonly isDocInput: (target: EventTarget | null) => boolean
  /** 排一个宏任务、交回取消它的函数（默认 setTimeout 0）：测试换成假的计时器 */
  readonly schedule?: (run: () => void) => () => void
  /** 监听里接住的异常（默认 reportError） */
  readonly report?: (error: unknown) => void
  /** 接管点（文字文档的 `/`）；不给时只有归一 */
  readonly takeover?: ImeTakeover
}

export interface ImeNormalizer {
  /**
   * 收尾（M6-P3 S10）：有待发的 compositionend 当即补发，监听不动；没有待发时什么也不做（组字中也不动）；可以重复调用。
   * 编辑器开始切换、交互屏障拦下输入之前调用：屏障排在这里的监听之前，挂着时补发的事件同样到不了 SDK
   */
  readonly settle: () => void
  /**
   * 收尾，并撤回还没选定的组字（见文件头）：有待发的 compositionend 照 settle 补发；认得的输入框上还在组字的，SDK 撤回写进去的文字。
   * 监听不动；没有在组字时同 settle；可以重复调用。交回撤回了没有
   */
  readonly withdraw: () => boolean
  /** 有待发的 compositionend 先补发，再撤掉监听；可以重复调用 */
  readonly dispose: () => void
}

function nextMacrotask(run: () => void): () => void {
  const timer = setTimeout(run, 0)
  return () => clearTimeout(timer)
}

/** 待发的 compositionend */
interface PendingEnd {
  readonly target: EventTarget
  readonly data: string
  readonly cancel: () => void
}

/** 在 view（编辑器所在的窗口）上装上归一 */
export function normalizeImeEvents(view: Window, options: ImeNormalizeOptions): ImeNormalizer {
  const schedule = options.schedule ?? nextMacrotask
  const report = options.report ?? ((error: unknown) => reportError(error))
  const { takeover } = options
  /** 自己补发的事件 */
  const ours = new WeakSet<Event>()
  /** 这份文档的隐藏输入框上这次组字最后一次非空的 update 的文字（SDK 也忽略空的 update） */
  let lastUpdate = ''
  /** 正在组字的输入框（认得的）；没有组字、已经撤回、没有见到开始时为 undefined */
  let composing: EventTarget | undefined
  let pending: PendingEnd | undefined
  let disposed = false

  const guarded = (run: () => void): void => {
    try {
      run()
    }
    catch (error) {
      report(error)
    }
  }

  const supply = (target: EventTarget, type: 'compositionstart' | 'compositionupdate' | 'compositionend', data: string): void => {
    const event = new CompositionEvent(type, { data, bubbles: true, composed: true })
    ours.add(event)
    target.dispatchEvent(event)
  }

  /** 补发待发的 compositionend（没有时什么也不做）：先清掉待发，补发时再到来的事件不会再补一次 */
  const flush = (): void => {
    const current = pending
    if (current === undefined)
      return
    pending = undefined
    current.cancel()
    supply(current.target, 'compositionend', current.data)
  }

  /**
   * WebKit 的顺序：拦下原来的 end，补发 update，排上补发的 end。补发 update 失败（它没有送到）时把 end 原样补发，退回 SDK 的默认行为；
   * update 已送到、只是计时器没排上时不能当即补发 end（SDK 还没记下文字，会按拼音的长度删字），留给下一个补发时机的事件或销毁
   */
  const replaceEnd = (event: Event, target: EventTarget, data: string): void => {
    event.stopImmediatePropagation()
    let supplied = false
    try {
      supply(target, 'compositionupdate', data)
      supplied = true
      pending = { target, data, cancel: schedule(() => guarded(flush)) }
    }
    catch (error) {
      report(error)
      if (supplied)
        pending = { target, data, cancel: () => {} }
      else
        supply(target, 'compositionend', data)
    }
  }

  /** 问一个接管点：出错时上报，当作没有接管 */
  const asks = (question: () => boolean): boolean => {
    try {
      return question()
    }
    catch (error) {
      report(error)
      return false
    }
  }

  /** 接管提交：拦下原来的 end，补发文字为空的 end 让 SDK 撤回组字，再交给 commit；补发失败时把原来的 end 原样补发 */
  const takeOverEnd = (event: Event, target: EventTarget, data: string, commit: ImeTakeover['commit']): void => {
    event.stopImmediatePropagation()
    try {
      supply(target, 'compositionend', '')
    }
    catch (error) {
      report(error)
      supply(target, 'compositionend', data)
      return
    }
    guarded(() => commit(data, target))
  }

  const onComposition = (event: Event): void => guarded(() => {
    if (ours.has(event))
      return
    flush()
    if (!(event instanceof CompositionEvent) || !options.isDocInput(event.target))
      return
    const { data, target } = event
    if (target === null)
      return
    if (event.type === 'compositionstart') {
      lastUpdate = ''
      composing = target
      return
    }
    if (composing === undefined && data !== '') {
      supply(target, 'compositionstart', '')
      composing = target
    }
    if (event.type === 'compositionupdate') {
      if (takeover !== undefined && asks(() => takeover.withholdUpdate(event))) {
        event.stopImmediatePropagation()
        return
      }
      if (data !== '')
        lastUpdate = data
      return
    }
    const last = lastUpdate
    lastUpdate = ''
    composing = undefined
    if (data === '')
      return
    if (takeover !== undefined && asks(() => takeover.claimEnd(data)))
      takeOverEnd(event, target, data, takeover.commit)
    else if (data !== last)
      replaceEnd(event, target, data)
  })

  const onFlushEvent = (event: Event): void => guarded(() => {
    if (!ours.has(event))
      flush()
  })

  const onVisibility = (): void => guarded(() => {
    if (view.document.visibilityState === 'hidden')
      flush()
  })

  const listeners: readonly (readonly [string, (event: Event) => void])[] = [
    ...COMPOSITION_EVENTS.map(type => [type, onComposition] as const),
    ...FLUSH_EVENTS.map(type => [type, onFlushEvent] as const),
    ['visibilitychange', onVisibility],
  ]
  for (const [type, listener] of listeners)
    view.addEventListener(type, listener, { capture: true })

  return {
    settle: () => guarded(flush),
    withdraw: () => {
      let withdrew = false
      guarded(() => {
        flush()
        const target = composing
        if (target === undefined)
          return
        composing = undefined
        lastUpdate = ''
        withdrew = true
        supply(target, 'compositionend', '')
      })
      return withdrew
    },
    dispose() {
      if (disposed)
        return
      disposed = true
      guarded(flush)
      for (const [type, listener] of listeners)
        view.removeEventListener(type, listener, { capture: true })
    },
  }
}
