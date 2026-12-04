// 文字文档的视图状态（M6-P2 S5 spec §10，P2 设计 §3.3；表格的是 view-state.ts，M3-P2 设计 §3.3）：阅读与编辑之间切换一律重建编辑器，
// 重建之前取出、重建之后恢复滚动位置与正文里的主选区，用户换了编辑器还在原来的地方。
// - 取出：Facade 没有读选区、读滚动的方法，经内部 API 的窄封装（internal-api 的 doc-view.ts，已登记）——docs 的选区服务里这份文档正文的
//   主选区，渲染的主视口的滚动位置（内容坐标）；
// - 时机：等主视口排好（SDK 的 isViewportReady）再恢复，不在“渲染完成”时同步做（同表格的那样）。渲染完成时画布刚挂到页面上、视口还没有
//   大小：这时设选区，Facade 先清掉选区、排到之后的帧再设，紧接着的滚动又把那一次取消，选区就丢了；滚动也被那时的范围夹住（第 4 批实测）。
//   每帧问一次，排好了马上恢复（通常几帧之内）；不挡编辑器的创建：页面在后台时浏览器不出帧，挡着就建不完。编辑器销毁时停下；
// - 等版面稳定：docs-ui 补丁（UR-044）之后渲染完成时视口就已排好，可页面这时还没接上编辑器、页头还是切换中的样子；接上之后页头变了，
//   容器跟着变了尺寸。恢复时视口比最终的高，靠近文末的目标滚不到（被夹到最远处，阅读时样本整篇放得下、夹到 0）。所以恢复之后还没到目标时，
//   每帧先让画布跟上容器（不等 SDK 自己的空闲回调）、再滚到目标，到了就停；用户滚动或改了选区（位置、选区不是恢复留下的）说明用户接手了，
//   也停；编辑器销毁时停；最多等 VIEWPORT_SETTLE_MAX_FRAMES 帧（目标真的到不了，例如内容变短了：停在最远处，不报告）；
// - 恢复：选区经公开的 Facade（docs-ui 的 FDocument.setSelection：设选区是操作，只读时照常；它顺带把选区滚进视口），滚动经主视口的
//   scrollToViewportPos（越界时视口自己夹到最远处）。先设选区、最后滚动：设选区之后 SDK 还会在下一帧把选区滚进视口，视口被别处滚动时
//   取消那一次（docs-ui 的 DocBackScrollRenderController），所以最后的滚动定下可见区域。
//   选区那一页还没排到时，Facade 同样推迟到之后的帧再设、被这次滚动取消。doc@1 不注册排版 Worker（ADR-028 §3），SDK 建好文档时就同步排完
//   全文，主视口排好时选区所在的页一定已经排好，走不到这条路。启用 Worker（doc@2）要复核这一点，长文档的 E2E 守着（M6-P2 S11，审查 B 的推测）；
// - 恢复不了的一项停在默认的样子（spec §10 的“退回文首”），另一项照常（同表格：选区那一步不影响滚动）：选区不在现在的正文里
//   （例如内容变短了）时不设；没有主视口时不滚。这些都在预期之内，不报告。取出与恢复都不抛出：意外出错时报告（浏览器的 reportError），
//   重建照常完成，编辑器照常可用。
// 只在阅读与编辑之间重建时用到（同表格）；会话层只转交，不读里面的内容

/** 正文里的一个选区：开始与结束的偏移（按 UTF-16 计，光标时两端相同） */
export interface DocSelectionOffsets {
  readonly start: number
  readonly end: number
}

/** 主视口的滚动位置（内容坐标） */
export interface DocScrollOffsets {
  readonly x: number
  readonly y: number
}

export interface DocViewState {
  /** 主视口滚到的位置 */
  readonly scroll: DocScrollOffsets
  /** 正文里的主选区；没有选区时为 undefined */
  readonly selection: DocSelectionOffsets | undefined
}

/** 读写视图状态用到的：这份文档的选区与主视口（文字文档编辑器用内部 API 与 Facade 组装，单元测试给假的） */
export interface DocViewAccess {
  /** 主视口排好了（画布有了大小、文档的位置算好了）；没有主视口时为假 */
  readonly ready: () => boolean
  /** 正文里的主选区；没有时为 undefined */
  readonly selection: () => DocSelectionOffsets | undefined
  /** 主视口的滚动位置；没有主视口（还没渲染）时为 undefined */
  readonly scroll: () => DocScrollOffsets | undefined
  /** 设选区 */
  readonly select: (selection: DocSelectionOffsets) => void
  /** 主视口滚到这里（越界时夹到最远处）；没有主视口时什么也不做 */
  readonly scrollTo: (position: DocScrollOffsets) => void
  /** 画布现在就跟上容器的尺寸（容器没变时什么也不做）；没有主视口时什么也不做 */
  readonly fitContainer: () => void
  /** 现在正文的长度（dataStream 的长度，按 UTF-16 计） */
  readonly bodyLength: () => number
}

/** 取出现在的视图状态：没有主视口时没有（不报告）；意外出错时报告并交回 undefined（重建之后是默认视图） */
export function readDocViewState(view: DocViewAccess, report: (error: unknown) => void = reportError): DocViewState | undefined {
  try {
    const scroll = view.scroll()
    if (scroll === undefined)
      return undefined
    return { scroll, selection: view.selection() }
  }
  catch (error) {
    report(new Error('取出视图状态时出错，重建之后是默认视图', { cause: error }))
    return undefined
  }
}

/**
 * 选区在现在的正文里：两端是整数，0 ≤ start ≤ end，end 不超过正文最后的段落标记之前（正文以段落的结尾 \r 与节的结尾 \n 收尾，
 * 光标最远在那个 \r 之前，偏移是长度减 2）
 */
function fits(selection: DocSelectionOffsets, bodyLength: number): boolean {
  const { start, end } = selection
  return Number.isInteger(start) && Number.isInteger(end) && start >= 0 && start <= end && end <= bodyLength - 2
}

/** 恢复一步：意外出错时报告（说明这一步停在哪里），交回这一步是否没有出错 */
function attempt(step: () => void, failure: string, report: (error: unknown) => void): boolean {
  try {
    step()
    return true
  }
  catch (error) {
    report(new Error(failure, { cause: error }))
    return false
  }
}

/**
 * 恢复视图状态（编辑器就绪之后）：先设选区，再滚动，两步各自接住自己的错误。选区不在现在的正文里时不设、滚动位置不是有限的数时不滚，
 * 都不报告。交回恢复的结果（单元测试与排查用）：有一步意外出错（已报告）时是 failed，另一步照常做完
 */
export function restoreDocViewState(view: DocViewAccess, state: DocViewState, report: (error: unknown) => void = reportError): 'restored' | 'failed' {
  const selected = attempt(() => {
    const { selection } = state
    if (selection !== undefined && fits(selection, view.bodyLength()))
      view.select(selection)
  }, '恢复视图状态时出错（选区），选区停在默认的位置', report)
  const scrolled = attempt(() => {
    const { scroll } = state
    if (Number.isFinite(scroll.x) && Number.isFinite(scroll.y))
      view.scrollTo(scroll)
  }, '恢复视图状态时出错（滚动位置），停在文首', report)
  return selected && scrolled ? 'restored' : 'failed'
}

/** 等主视口排好最多等这么多帧（约 5 秒；页面在后台时浏览器不出帧，不算在内）。SDK 自己等它时最多 6000 帧（docs-ui 的 MAX_SELECTION_SCROLL_RETRY_FRAMES） */
export const VIEWPORT_READY_MAX_FRAMES = 300

export interface RestoreWhenReadyOptions {
  /** 编辑器已经销毁：停下，不再恢复 */
  readonly cancelled: () => boolean
  /** 等下一帧（默认是浏览器的 requestAnimationFrame；单元测试给假的） */
  readonly nextFrame?: () => Promise<void>
  readonly report?: (error: unknown) => void
}

async function animationFrame(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => resolve())
  })
}

/**
 * 恢复之后等版面稳定最多等这么多帧（约 3 秒，与 SDK 从渲染完成到 steady 的 3 秒相当；页面在后台时浏览器不出帧，不算在内）。
 * 页面接上编辑器、改好页头通常在几帧之内
 */
export const VIEWPORT_SETTLE_MAX_FRAMES = 180

/** 两个滚动位置在半个像素以内（视口按设备像素取整） */
function near(a: DocScrollOffsets, b: DocScrollOffsets): boolean {
  return Math.abs(a.x - b.x) <= 0.5 && Math.abs(a.y - b.y) <= 0.5
}

function sameSelection(a: DocSelectionOffsets | undefined, b: DocSelectionOffsets | undefined): boolean {
  return a?.start === b?.start && a?.end === b?.end
}

/**
 * 恢复之后等版面稳定（见文件头）：滚动还没到目标时，每帧先让画布跟上容器、再滚到目标；到了、用户接手（位置或选区不是上一次留下的）、
 * 编辑器销毁或等满 VIEWPORT_SETTLE_MAX_FRAMES 帧时停。意外出错时报告，停在当时的位置
 */
async function settleScroll(view: DocViewAccess, target: DocScrollOffsets, cancelled: () => boolean, nextFrame: () => Promise<void>, report: (error: unknown) => void): Promise<'restored' | 'failed' | 'cancelled'> {
  try {
    let left = view.scroll()
    const selection = view.selection()
    for (let waited = 0; left !== undefined && !near(left, target) && waited < VIEWPORT_SETTLE_MAX_FRAMES; waited += 1) {
      await nextFrame()
      if (cancelled())
        return 'cancelled'
      const now = view.scroll()
      if (now === undefined || !near(now, left) || !sameSelection(view.selection(), selection))
        return 'restored'
      view.fitContainer()
      view.scrollTo(target)
      left = view.scroll()
    }
    return 'restored'
  }
  catch (error) {
    report(new Error('恢复视图状态时出错（等版面稳定），停在当时的位置', { cause: error }))
    return 'failed'
  }
}

/**
 * 等主视口排好再恢复视图状态（restoreDocViewState），之后等版面稳定（settleScroll）：每帧问一次，排好了马上恢复。编辑器销毁了（cancelled）
 * 就停下，交回 cancelled；等满 VIEWPORT_READY_MAX_FRAMES 帧还没排好、或者问的时候意外出错：报告，不恢复（停在默认视图）。不抛出
 */
export async function restoreDocViewStateWhenReady(view: DocViewAccess, state: DocViewState, options: RestoreWhenReadyOptions): Promise<'restored' | 'failed' | 'not-ready' | 'cancelled'> {
  const { cancelled, nextFrame = animationFrame, report = reportError } = options
  for (let waited = 0; ; waited += 1) {
    if (cancelled())
      return 'cancelled'
    let ready: boolean
    try {
      ready = view.ready()
    }
    catch (error) {
      report(new Error('恢复视图状态时出错（等主视口排好），停在默认视图', { cause: error }))
      return 'failed'
    }
    if (ready) {
      const restored = restoreDocViewState(view, state, report)
      const { scroll } = state
      if (restored !== 'restored' || !Number.isFinite(scroll.x) || !Number.isFinite(scroll.y))
        return restored
      return settleScroll(view, scroll, cancelled, nextFrame, report)
    }
    if (waited >= VIEWPORT_READY_MAX_FRAMES) {
      report(new Error(`主视口等了 ${VIEWPORT_READY_MAX_FRAMES} 帧还没有排好，视图状态没有恢复，停在默认视图`))
      return 'not-ready'
    }
    await nextFrame()
  }
}
