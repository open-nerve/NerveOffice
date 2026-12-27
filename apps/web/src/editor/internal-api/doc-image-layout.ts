// 图片在正文里的位置（M6-P4 S10 spec §4；doc-images/image-float.ts 用）：从排版结果、从画布读，换成数据里的写法；数据比排版新时重新排。
// 用到的都是 1.0.1 排版结果的内部形状，doc-image-layout.test.ts 钉住它们，SDK 升级之后先看这里：
// - aLeft 一般从正文的左边量；以页面为准的浮动图片，连续版式里是从页面的左边量的（docs-drawing-ui 画的时候也这样当）；
// - 以页边距为准的水平位置，连续版式里比“离正文左边多远”再少一个页边距：engine-render 的 getPositionHorizon 加了一次，画的时候又加一次。
//   绕排、画、拖动、方向键都按这一种，彼此一致；
// - 段落的起点取上一行的底，量图片离它多远用。多数时候引擎也从这里算起；例外（列表项里上下型的图片、有段前距的段落里排在四周型后面的……）
//   由 image-float.ts 改完再量、再补。前面是表格或上下型的图片时，这一段的第一行被推下去，与它不是一回事；引擎自己记着起点的那张表
//   （drawingAnchor）也靠不住：为了绕排回头重排一次，就把它清空，只剩重排过的各段。
// 渲染单元、排版结果不在，或者分了页（连续版式只有一页）时都没有布局
import type { DocumentDataModel, Univer } from '@univerjs/core'
import type { Documents } from '@univerjs/engine-render'
import type { FloatingImagePlace } from './doc-image-edit.ts'
import { IUniverInstanceService, ObjectRelativeFromH, PositionedObjectLayoutType, UniverInstanceType } from '@univerjs/core'
import { DocSkeletonManagerService } from '@univerjs/docs'
import { DocRenderController } from '@univerjs/docs-ui'
import { getDrawingShapeKeyByDrawingSearch } from '@univerjs/drawing'
import { IRenderManagerService } from '@univerjs/engine-render'
import { injectorOf } from './injector.ts'

/** 一张图片占着的地方，以正文（页边距以内）的左上角为原点 */
export interface DocImageBox {
  readonly left: number
  readonly top: number
  readonly bottom: number
}

/** 一份文档现在的排版里与浮动图片有关的几样 */
export interface DocImageLayout {
  /** 排版结果里的一张图片（嵌入型的也有）；不是直接排在正文里的（锚点在单元格里）为 undefined */
  readonly box: (drawingId: string) => DocImageBox | undefined
  /** 画布上的一张图片：拖动、缩放之后，命令还没有执行时，已经在新的地方 */
  readonly drawn: (drawingId: string) => DocImageBox | undefined
  /** 一段的起点（段落按结尾的偏移认）；不是直接排在正文里的为 undefined */
  readonly paragraphTop: (paragraphEnd: number) => number | undefined
  /** 换成数据里的写法：base 是竖直位置从哪里算起 */
  readonly place: (box: DocImageBox, base: number) => FloatingImagePlace
}

/** 渲染单元与它现在的排版结果 */
function laidOut(univer: Univer, unitId: string) {
  const injector = injectorOf(univer)
  const render = injector.has(IRenderManagerService) ? injector.get(IRenderManagerService).getRenderUnitById(unitId) : undefined
  const pages = render?.with(DocSkeletonManagerService).getSkeleton()?.getSkeletonData()?.pages
  return render === undefined || render === null || pages === undefined ? undefined : { render, pages }
}

export function docImageLayout(univer: Univer, unitId: string): DocImageLayout | undefined {
  const { render, pages: [page, ...rest] = [] } = laidOut(univer, unitId) ?? {}
  if (render === undefined || page === undefined || rest.length > 0)
    return undefined
  const { marginLeft, marginTop, sections, skeDrawings } = page
  return {
    box: (drawingId) => {
      const drawing = skeDrawings.get(drawingId)
      if (drawing === undefined)
        return undefined
      const { aLeft, aTop, height, drawingOrigin: { layoutType, docTransform } } = drawing
      const fromPage = layoutType !== PositionedObjectLayoutType.INLINE && docTransform.positionH.relativeFrom === ObjectRelativeFromH.PAGE
      return { left: fromPage ? aLeft - marginLeft : aLeft, top: aTop, bottom: aTop + height }
    },
    drawn: (drawingId) => {
      const object = render.scene.getObject(getDrawingShapeKeyByDrawingSearch({ unitId, subUnitId: unitId, drawingId }))
      if (object === undefined || object === null)
        return undefined
      const { docsLeft, docsTop } = (render.mainComponent as Documents).getOffsetConfig()
      const top = object.top - docsTop - marginTop
      return { left: object.left - docsLeft - marginLeft, top, bottom: top + object.height }
    },
    paragraphTop: (paragraphEnd) => {
      for (const section of sections) {
        for (const { lines } of section.columns) {
          const first = lines.findIndex(line => line.paragraphIndex === paragraphEnd)
          if (first < 0)
            continue
          const before = lines[first - 1]
          return section.top + (before === undefined ? 0 : before.top + before.lineHeight)
        }
      }
      return undefined
    },
    place: ({ left, top }, base) => ({ x: left - marginLeft, y: top - base }),
  }
}

/** 排版时用的图片数据已经不是现在的，就重新排一次，交回排了没有：SDK 自己排过的，两边是同一个对象 */
export function relayoutChangedImages(univer: Univer, unitId: string): boolean {
  const { render, pages } = laidOut(univer, unitId) ?? {}
  const drawings = injectorOf(univer).get(IUniverInstanceService).getUnit<DocumentDataModel>(unitId, UniverInstanceType.UNIVER_DOC)?.getSnapshot().drawings ?? {}
  const changed = pages?.some(({ skeDrawings }) => [...skeDrawings.values()].some(({ drawingId, drawingOrigin }) => drawings[drawingId] !== undefined && drawings[drawingId] !== drawingOrigin))
  if (render === undefined || changed !== true)
    return false
  render.with(DocRenderController).reRender(unitId)
  return true
}
