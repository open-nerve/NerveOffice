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
// - 键盘焦点：ui 的 ILayoutService.focus 按文档调用 docs-ui 登记的处理，聚焦这份文档的隐藏输入框（UR-049 的补丁用的同一个入口）。
// 都不抛出预期之内的“没有”：服务、渲染单元或视口不在时交回 undefined
import type { Univer } from '@univerjs/core'
import { DocSelectionManagerService } from '@univerjs/docs'
import { DocBackScrollRenderController, VIEWPORT_KEY } from '@univerjs/docs-ui'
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
