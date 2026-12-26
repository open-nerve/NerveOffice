// 选中的图片（M6-P4 S4 spec §6.1、§6.5；doc-images/ 与同目录的 doc-image-keys.ts 用）：SDK 把它记在两处，图片服务里是哪几张、画面的 Transformer 里是
// 控制框。取消选中照 SDK 自己的写法（docs-drawing-ui 在图片被删时用的 clearSelectedObjects）：浮动工具栏随之收起，图片服务里的由 SDK 在下一个
// 微任务里清掉。文字选区不动
import type { Univer } from '@univerjs/core'
import { IDrawingManagerService } from '@univerjs/drawing'
import { IRenderManagerService } from '@univerjs/engine-render'
import { injectorOf } from './injector.ts'

/** 这份文档里选中的图片的 id；没有选中的、图片的服务不在时是空的 */
export function selectedDocImages(univer: Univer, unitId: string): readonly string[] {
  const injector = injectorOf(univer)
  return injector.has(IDrawingManagerService)
    ? injector.get(IDrawingManagerService).getFocusDrawings().filter(drawing => drawing.unitId === unitId).map(drawing => drawing.drawingId)
    : []
}

/** 取消选中图片；没有选中的、没有渲染单元时什么也不做 */
export function deselectDocImages(univer: Univer, unitId: string): void {
  const injector = injectorOf(univer)
  if (injector.has(IRenderManagerService))
    injector.get(IRenderManagerService).getRenderUnitById(unitId)?.scene.getTransformer()?.clearSelectedObjects()
}
