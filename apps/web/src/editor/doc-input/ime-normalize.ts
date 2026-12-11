// 输入法事件归一（M6-P3 S2 spec §3，P3 设计 §3.3，US-M6-10，DEF-013）。
// WebKit 提交组字时先派发文字为最终文字的 compositionend，最后一次 compositionupdate 仍是拼音；SDK 1.0.1 的组字控制器（docs-ui 的
// DocIMEInputController._updateContent）见到“end 的文字与记下的不同”就走另一条路，按拼音的长度写撤销信息：撤销多删、重做插回拼音。
// Chrome 先派发文字为最终文字的 update，再派发文字相同的 end，SDK 走“文字相同即收尾”，历史完整。这里把 WebKit 的顺序归成 Chrome 的：
// - 拦下这份文档的隐藏输入框上、文字非空且与最后一次非空的 update 不同的 compositionend（stopImmediatePropagation：组合观察与 SDK 都收不到；
//   它不能取消，不调 preventDefault），立即在同一个元素上补发文字为最终文字的 compositionupdate，一个宏任务之后补发文字相同的 compositionend；
// - 补发的 end 必须在 SDK 记下补发的 update 的文字之后：SDK 在 ime-input 命令完成之后才记，命令一路只经过微任务（spec §1.1），
//   所以任何后来的事件到达时都已记下；又必须在后来的任何事件到达 SDK 之前：待发期间，补发时机的事件（FLUSH_EVENTS、任何元素上的组字事件、
//   页面变为隐藏）一到窗口的捕获阶段就先同步补发，再放行它；销毁时同样先补发；
// - 文字为空（取消组字）或相同（Chrome 的顺序）：原样放行。别的元素（页头、对话框里的输入框、SDK 的其他编辑器）上的组字原样放行；
// - 自己补发的事件记在 WeakSet 里，监听见到就放行，不靠 isTrusted（Chrome 的 compositionend 全是 untrusted）。
// 在窗口的捕获阶段监听：早于组合观察（document 的捕获阶段，composition-watch.ts）与 SDK（目标阶段）。交互屏障同在窗口的捕获阶段，
// 挂着时由它拦下（原生的与补发的一样），那时也不能输入。组合观察只看到补发的那次结束，“组字结束”正好在 SDK 收尾之时。
// 出错时输入不能停下（P3 设计 §3.12）：每个监听都接住异常并上报，原事件照常放行；补发失败时把拦下的 end 原样补发一次，退回 SDK 的默认行为。
// 不记录输入的内容：上报只带异常本身
// 认哪些隐藏输入框由装配的一方给出（isDocInput）：文字文档是这份文档的（input-policy.ts）；表格编辑器页是单元格编辑器与编辑栏的
// （sheet-input-policy.ts，DEF-097：同一个组字控制器、同一个缺陷）。下文的“这份文档”指认得的隐藏输入框

/** 待发期间先补发、再放行的事件：不论目标在哪里（组字事件与页面隐藏另行处理） */
const FLUSH_EVENTS = ['keydown', 'keyup', 'beforeinput', 'input', 'pointerdown', 'mousedown', 'paste', 'cut', 'drop', 'blur', 'focusout', 'pagehide'] as const
const COMPOSITION_EVENTS = ['compositionstart', 'compositionupdate', 'compositionend'] as const

export interface ImeNormalizeOptions {
  /** 认得的隐藏输入框（internal-api 的 isDocHiddenInput）：文字文档的这份文档，或表格编辑器页的单元格编辑器与编辑栏 */
  readonly isDocInput: (target: EventTarget | null) => boolean
  /** 排一个宏任务、交回取消它的函数（默认 setTimeout 0）：测试换成假的计时器 */
  readonly schedule?: (run: () => void) => () => void
  /** 监听里接住的异常（默认 reportError） */
  readonly report?: (error: unknown) => void
}

export interface ImeNormalizer {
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
  /** 自己补发的事件 */
  const ours = new WeakSet<Event>()
  /** 这份文档的隐藏输入框上这次组字最后一次非空的 update 的文字（SDK 也忽略空的 update） */
  let lastUpdate = ''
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

  const supply = (target: EventTarget, type: 'compositionupdate' | 'compositionend', data: string): void => {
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

  const onComposition = (event: Event): void => guarded(() => {
    if (ours.has(event))
      return
    flush()
    if (!(event instanceof CompositionEvent) || !options.isDocInput(event.target))
      return
    const { data, target } = event
    if (event.type === 'compositionstart') {
      lastUpdate = ''
      return
    }
    if (event.type === 'compositionupdate') {
      if (data !== '')
        lastUpdate = data
      return
    }
    const last = lastUpdate
    lastUpdate = ''
    if (data !== '' && data !== last && target !== null)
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
