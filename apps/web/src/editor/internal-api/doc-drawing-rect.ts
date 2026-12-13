// 文字文档里一张图片在页面上的位置（M6-P3 S4 spec §5.2；只给测试构建的探针用，testing/doc-probe.ts 的 drawingRect）：
// 拖动图片的 E2E 要知道从哪里按下，取消之后核对图片回到了原处。看的是画上去的图片对象，不是图片的数据——拖动时对象跟着鼠标走，
// 数据要等命令执行才变（S4 spec §4.3“取消之后请 SDK 重画”）。
// - 对象：这份文档的渲染单元的场景里，按 drawing 的键取（getDrawingShapeKeyByDrawingSearch，文字文档的 subUnitId 就是文档的 id；
//   drawing-ui 的 renderImages 用同一个键建对象）；
// - 换算：对象的 left、top、width、height 是场景坐标，经主视口（docs-ui 的 VIEWPORT_KEY.VIEW_MAIN）的 getAbsoluteVector 换成画布上的坐标
//   （减去滚动、乘上缩放，SDK 摆隐藏输入框用同一个换算），再加上画布在页面上的位置。
// 都不抛出预期之内的“没有”：渲染服务、渲染单元、主视口、画布或这张图片的对象不在时交回 undefined
import type { Univer } from '@univerjs/core'
import { VIEWPORT_KEY } from '@univerjs/docs-ui'
import { getDrawingShapeKeyByDrawingSearch } from '@univerjs/drawing'
import { IRenderManagerService, Vector2 } from '@univerjs/engine-render'
import { injectorOf } from './injector.ts'

/** 页面上的一个矩形（CSS 像素，相对视口的左上角） */
export interface DocDrawingRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** 这份文档里 drawingId 这张图片现在画在页面上的位置；不在时为 undefined */
export function docDrawingRect(univer: Univer, unitId: string, drawingId: string): DocDrawingRect | undefined {
  const injector = injectorOf(univer)
  if (!injector.has(IRenderManagerService))
    return undefined
  const render = injector.get(IRenderManagerService).getRenderUnitById(unitId)
  const viewport = render?.scene.getViewport(VIEWPORT_KEY.VIEW_MAIN)
  const object = render?.scene.getObject(getDrawingShapeKeyByDrawingSearch({ unitId, subUnitId: unitId, drawingId }))
  const canvas = render?.engine.getCanvasElement()
  if (viewport === undefined || object === undefined || object === null || canvas === undefined || canvas === null)
    return undefined
  const start = viewport.getAbsoluteVector(Vector2.FromArray([object.left, object.top]))
  const end = viewport.getAbsoluteVector(Vector2.FromArray([object.left + object.width, object.top + object.height]))
  const box = canvas.getBoundingClientRect()
  return { x: box.left + start.x, y: box.top + start.y, width: end.x - start.x, height: end.y - start.y }
}
