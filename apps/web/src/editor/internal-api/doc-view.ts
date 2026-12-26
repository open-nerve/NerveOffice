// 文字文档的视图状态要读写的两处（M6-P2 S5 spec §10；ED/doc-view-state.ts 用），M6-P4 S3 起另有全部文字选区与键盘焦点（doc-links/ 用）：
// Facade 没有读选区、读写滚动的方法（docs-ui 的 FDocument 只有设选区）。只交出用到的窄接口，不把服务交出去：
// - 正文里的主选区：docs 的选区服务（DocSelectionManagerService）按这份文档取（unitId 与 subUnitId 都是文档的 id），取标为当前的一个，没有时取第一个；
//   在页眉页脚里的不算（segmentId 不为空；平台的 MODERN 版式没有页眉页脚）；
// - 主视口（docs-ui 的 VIEWPORT_KEY.VIEW_MAIN）：这份文档的渲染单元的场景里取，读 viewportScrollX/Y（内容坐标），写 scrollToViewportPos
//   （越界时视口自己夹到最远处）。没有渲染单元（例如 jsdom 里没注册界面插件）时没有主视口。
//   排好了没有问渲染单元里 docs-ui 的回滚控制器（DocBackScrollRenderController.isViewportReady：画布有了大小、文档的位置算好了），
//   Facade 设选区用的是同一个判断：“渲染完成”时画布刚挂到页面上，视口还没排好（M6-P2 S5 第 4 批实测）。
//   让画布跟上容器：渲染单元的引擎按容器调整一次尺寸（engine-render 的 Engine.resize：读容器的尺寸，没变时什么也不做）。
//   引擎自己跟容器要经 ResizeObserver 与不带超时的 requestIdleCallback，页面忙时晚约 1 秒；恢复视图状态时页面正改页头，等不起
//   （doc-view-state.ts 的“等版面稳定”）；
// - 键盘焦点：ui 的 ILayoutService.focus 按文档调用 docs-ui 登记的处理，聚焦这份文档的隐藏输入框（UR-049 的补丁用的同一个入口）；
// - 把光标放到页面上的一点（M6-P4 S5，拖放图片用）：docs-ui 的选区渲染服务按画布上的坐标放（SDK 自己在触屏上点一下正文时用的同一个调用），
//   换算、取最近的一行都由它做；选中的图片一并取消选中，也同它的做法；
// - 光标看不看得见（M6-P4 S4，插入图片时决定画面要不要跟过去）：选区渲染服务里当前选区的位置（内容坐标，SDK 摆隐藏输入框用的同一个），与主视口
//   露出来的一块比；
// - 正文的宽（M6-P4 S6，粘贴的表格与图片按它缩）：排版结果里第一页的页宽减去两边。文档样式里的页边距与它不同，SDK 新建表格时用的也是排版结果；
// - 排不排得出来（同一步）：SDK 建渲染单元时就排版，抛出来的错误只成了页面错误，生命周期照样走到渲染完成，画面是一片空白。
// 都不抛出预期之内的“没有”：服务、渲染单元或视口不在时交回 undefined
import type { Univer } from '@univerjs/core'
import { DocSelectionManagerService, DocSkeletonManagerService } from '@univerjs/docs'
import { DocBackScrollRenderController, DocSelectionRenderService, DocsRenderService, VIEWPORT_KEY } from '@univerjs/docs-ui'
import { IRenderManagerService } from '@univerjs/engine-render'
import { ILayoutService } from '@univerjs/ui'
import { injectorOf } from './injector.ts'

/** 正文里的一个选区：开始与结束的偏移（按 UTF-16 计，光标时两端相同） */
export interface DocTextSelection {
  readonly start: number
  readonly end: number
}

/** 主视口的滚动位置（内容坐标） */
export interface DocScrollPosition {
  readonly x: number
  readonly y: number
}

/** 这份文档的主视口：排好了没有，读与写滚动位置 */
export interface DocMainViewport {
  /** 排好了（每次调用时现问）；渲染单元里没有回滚控制器（不是 docs-ui 建的）时当作排好了 */
  readonly ready: () => boolean
  /** 当时的位置（每次调用时现读） */
  readonly position: () => DocScrollPosition
  readonly scrollTo: (position: DocScrollPosition) => void
  /** 画布现在就跟上容器的尺寸（容器没变时什么也不做） */
  readonly fitContainer: () => void
}

/**
 * 这份文档正文里的主选区：没有选区、选区服务不在，或者选区在页眉页脚里时为 undefined。
 * 取 isActive 的那一个，没有才退回第一个。SDK 的建表格只认 isActive 的（getActiveTextRange），没有时本来就不插入；表格守卫按第一个判定，
 * 至多多说明一次（M6-P3 S4 独立审查 O-1，记下、不改）
 */
export function docMainSelection(univer: Univer, unitId: string): DocTextSelection | undefined {
  const injector = injectorOf(univer)
  if (!injector.has(DocSelectionManagerService))
    return undefined
  const ranges = injector.get(DocSelectionManagerService).getTextRanges({ unitId, subUnitId: unitId }) ?? []
  const range = ranges.find(item => item.isActive) ?? ranges[0]
  if (range === undefined || (range.segmentId ?? '') !== '')
    return undefined
  return { start: range.startOffset, end: range.endOffset }
}

/**
 * 这份文档正文里的全部文字选区，当前的（isActive）排在最前；页眉页脚里的不算。没有选区、选区服务不在，或者选中的是几个单元格
 * （矩形选区，不是文字选区）时是空的
 */
export function docTextSelections(univer: Univer, unitId: string): DocTextSelection[] {
  const injector = injectorOf(univer)
  if (!injector.has(DocSelectionManagerService))
    return []
  const ranges = injector.get(DocSelectionManagerService).getTextRanges({ unitId, subUnitId: unitId }) ?? []
  return ranges
    .filter(range => (range.segmentId ?? '') === '')
    .toSorted((a, b) => Number(b.isActive ?? false) - Number(a.isActive ?? false))
    .map(range => ({ start: range.startOffset, end: range.endOffset }))
}

/** 把键盘焦点放回这份文档的隐藏输入框（打开对话框之前用，关上时才有地方还）；界面插件不在时什么也不做 */
export function focusDoc(univer: Univer, unitId: string): void {
  const injector = injectorOf(univer)
  if (injector.has(ILayoutService))
    injector.get(ILayoutService).focus(unitId)
}

/**
 * 把光标放到页面上的这一点（指针与拖放事件的 clientX、clientY），当即生效；不在文字上时取最近的一行，选中的图片取消选中。键盘焦点一般也回到
 * 这份文档，但 SDK 会避让正在用的输入框：一定要回来时，调用方另用 focusDoc。
 * 这一点不在正文的画布上、或者没有渲染单元时什么也不做，交回 false
 */
export function placeDocCaretAt(univer: Univer, unitId: string, { clientX, clientY }: { readonly clientX: number, readonly clientY: number }): boolean {
  const injector = injectorOf(univer)
  const render = injector.has(IRenderManagerService) ? injector.get(IRenderManagerService).getRenderUnitById(unitId) : undefined
  if (render === undefined || render === null)
    return false
  const { left, top, right, bottom } = render.engine.getCanvasElement().getBoundingClientRect()
  if (clientX < left || clientX >= right || clientY < top || clientY >= bottom)
    return false
  render.scene.getTransformer()?.clearSelectedObjects()
  render.with(DocSelectionRenderService).setCursorManually(clientX - left, clientY - top, true, true, { strict: false })
  return true
}

/** 光标下端的这么高是接着打字的地方（内容坐标，约一行字） */
const TYPING_HEIGHT = 20

/**
 * 光标（选中了内容时是它的第一行）在画面里露出来没有，看的是它的下端：跟在图片后面的光标与图片一样高，滚开之后往往还露着上半截。
 * 读不出来时（没有选区、还没排好、渲染单元不在）当作看得见，由 SDK 照旧处理
 */
export function docCaretInView(univer: Univer, unitId: string): boolean {
  const injector = injectorOf(univer)
  const render = injector.has(IRenderManagerService) ? injector.get(IRenderManagerService).getRenderUnitById(unitId) : undefined
  const caret = render?.with(DocSelectionRenderService).getActiveTextRange()?.getAbsolutePosition()
  const shown = render?.scene.getViewport(VIEWPORT_KEY.VIEW_MAIN)?.calcViewportInfo().viewBound
  if (caret === undefined || shown === undefined)
    return true
  const { left, top, width, height } = caret
  const bottom = top + height
  return bottom > shown.top && bottom - Math.min(height, TYPING_HEIGHT) < shown.bottom && left + width > shown.left && left < shown.right
}

/** 正文的宽与左边的页边距（像素） */
export interface DocTextArea {
  readonly width: number
  readonly marginLeft: number
}

/** 排版结果的第一页；还没有排版、渲染单元不在时为 undefined */
function firstPage(univer: Univer, unitId: string) {
  const injector = injectorOf(univer)
  const render = injector.has(IRenderManagerService) ? injector.get(IRenderManagerService).getRenderUnitById(unitId) : undefined
  return render?.with(DocSkeletonManagerService).getSkeleton()?.getSkeletonData()?.pages[0]
}

/** SDK 排不出这份文档：渲染完成之后问。没有注册界面插件（不画）时不算 */
export function docLayoutFailed(univer: Univer, unitId: string): boolean {
  return injectorOf(univer).has(DocsRenderService) && firstPage(univer, unitId) === undefined
}

/** 按现在的排版；还没有排版、渲染单元不在时为 undefined */
export function docTextArea(univer: Univer, unitId: string): DocTextArea | undefined {
  const page = firstPage(univer, unitId)
  if (page === undefined)
    return undefined
  const { pageWidth, marginLeft, marginRight } = page
  const width = pageWidth - marginLeft - marginRight
  return Number.isFinite(width) && width > 0 ? { width, marginLeft } : undefined
}

/** 这份文档的主视口：渲染服务、渲染单元或主视口不在时为 undefined */
export function docMainViewport(univer: Univer, unitId: string): DocMainViewport | undefined {
  const injector = injectorOf(univer)
  if (!injector.has(IRenderManagerService))
    return undefined
  const render = injector.get(IRenderManagerService).getRenderUnitById(unitId)
  const viewport = render?.scene.getViewport(VIEWPORT_KEY.VIEW_MAIN)
  if (render === undefined || render === null || viewport === undefined)
    return undefined
  return {
    ready: () => render.getInjector?.().has(DocBackScrollRenderController) === true ? render.with(DocBackScrollRenderController).isViewportReady() : true,
    position: () => ({ x: viewport.viewportScrollX, y: viewport.viewportScrollY }),
    scrollTo: (position) => {
      viewport.scrollToViewportPos({ viewportScrollX: position.x, viewportScrollY: position.y })
    },
    fitContainer: () => {
      render.engine.resize()
    },
  }
}
