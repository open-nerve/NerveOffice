// 由嵌入型改成浮动时，图片留在画面上原来的水平位置（M6-P4 S4 spec §6.3，UR-057；doc-images/image-policy.ts 用）。改环绕方式的命令执行之前，
// docs-drawing-ui 1.0.1 按排版结果换算位置（DocDrawingAddRemoveController 的 _preserveWrappingStylePosition 与 resolveDrawingAnchorOffsets）：
// 以页面为准的竖直位置加上了页边距，水平位置漏了。嵌入型图片的 aLeft 从正文的左边量，浮动图片以页面为准的位置从页面的左边量
// （_collectDrawingPosition），漏掉之后图片往左跳一个页边距（67 像素）。这里排在 SDK 的监听之后，按同一份排版结果重写水平位置：
// 写的是绝对的值，SDK 以后改好了也不会多加一次。竖直位置照 SDK 算的。
// 图片只在正文里直接排着（平台不让图片进表格、没有页眉页脚），别处找不到的不动
import type { DocumentDataModel, IDisposable, Univer } from '@univerjs/core'
import { ICommandService, IUniverInstanceService, ObjectRelativeFromH, PositionedObjectLayoutType, UniverInstanceType } from '@univerjs/core'
import { DocSkeletonManagerService } from '@univerjs/docs'
import { IRenderManagerService } from '@univerjs/engine-render'
import { injectorOf } from './injector.ts'

/** 改环绕方式（docs-drawing 1.0.1 的 UpdateDocDrawingWrappingStyleCommand） */
const WRAPPING_STYLE_COMMAND = 'doc.command.update-doc-drawing-wrapping-style'

interface WrapParams {
  readonly unitId?: string
  /** SDK 的监听把换算好的位置写在这里（整个数组换成新的），命令照它写进文档 */
  drawings?: readonly {
    readonly drawingId: string
    readonly docTransform?: { readonly positionH: { readonly relativeFrom: ObjectRelativeFromH, readonly posOffset?: number } }
  }[]
}

/** 装上：插件启动之后（创建文档之后）调用，这样才排在 SDK 的监听后面 */
export function keepImageLeftOnWrap(univer: Univer, unitId: string): IDisposable {
  const injector = injectorOf(univer)

  /** 这张图片现在离所在那一页的左边多远；没有直接排在正文里时为 undefined */
  const leftInPage = (drawingId: string): number | undefined => {
    const skeleton = injector.get(IRenderManagerService).getRenderUnitById(unitId)?.with(DocSkeletonManagerService).getSkeleton()
    const page = skeleton?.getSkeletonData()?.pages.find(({ skeDrawings }) => skeDrawings.has(drawingId))
    const drawing = page?.skeDrawings.get(drawingId)
    return page === undefined || drawing === undefined ? undefined : page.marginLeft + drawing.aLeft
  }

  return injector.get(ICommandService).beforeCommandExecuted(({ id, params }) => {
    if (id !== WRAPPING_STYLE_COMMAND)
      return
    const wrap = params as WrapParams
    if (wrap.unitId !== unitId)
      return
    const before = injector.get(IUniverInstanceService).getUnit<DocumentDataModel>(unitId, UniverInstanceType.UNIVER_DOC)?.getSnapshot().drawings
    wrap.drawings = wrap.drawings?.map((drawing) => {
      const { drawingId, docTransform } = drawing
      if (before?.[drawingId]?.layoutType !== PositionedObjectLayoutType.INLINE || docTransform?.positionH.relativeFrom !== ObjectRelativeFromH.PAGE)
        return drawing
      const posOffset = leftInPage(drawingId)
      return posOffset === undefined ? drawing : { ...drawing, docTransform: { ...docTransform, positionH: { ...docTransform.positionH, posOffset } } }
    })
  })
}
