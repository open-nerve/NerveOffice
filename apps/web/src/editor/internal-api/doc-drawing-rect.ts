// 文字文档里图片与文字在页面上的位置（只给测试构建的探针用，testing/doc-probe.ts 的 drawingRect、textIn）：
// - 图片（M6-P3 S4 spec §5.2）：拖动图片的 E2E 要知道从哪里按下，取消之后核对图片回到了原处。看的是画上去的图片对象，不是图片的数据——拖动时
//   对象跟着鼠标走，数据要等命令执行才变（S4 spec §4.3“取消之后请 SDK 重画”）。按 drawing 的键在这份文档的渲染单元的场景里取
//   （getDrawingShapeKeyByDrawingSearch，文字文档的 subUnitId 就是文档的 id；drawing-ui 的 renderImages 用同一个键建对象）；
// - 文字（M6-P4 S10 spec §7）：画布上的字读不出来，按排版结果算出每个字画在哪里，核对图片下面有没有字、一行有没有从中间断开；
// - 换算：场景坐标经主视口（docs-ui 的 VIEWPORT_KEY.VIEW_MAIN）的 getAbsoluteVector 换成画布上的坐标（减去滚动、乘上缩放，SDK 摆隐藏输入框用
//   同一个换算），再加上画布在页面上的位置。
// 都不抛出预期之内的“没有”：渲染服务、渲染单元、主视口、画布、排版结果或这张图片的对象不在时交回 undefined
import type { Univer } from '@univerjs/core'
import type { Documents, IDocumentSkeletonPage, IRender } from '@univerjs/engine-render'
import { DocSkeletonManagerService } from '@univerjs/docs'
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

/** 场景里的一块 */
interface SceneRect {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

function renderOf(univer: Univer, unitId: string): IRender | undefined {
  const injector = injectorOf(univer)
  return injector.has(IRenderManagerService) ? injector.get(IRenderManagerService).getRenderUnitById(unitId) ?? undefined : undefined
}

/** 场景里的一块换成页面上的；没有主视口、没有画布时为 undefined */
function onPage({ scene, engine }: IRender): ((rect: SceneRect) => DocDrawingRect) | undefined {
  const viewport = scene.getViewport(VIEWPORT_KEY.VIEW_MAIN)
  const canvas = engine.getCanvasElement()
  if (viewport === undefined || canvas === undefined || canvas === null)
    return undefined
  const box = canvas.getBoundingClientRect()
  return ({ left, top, width, height }) => {
    const start = viewport.getAbsoluteVector(Vector2.FromArray([left, top]))
    const end = viewport.getAbsoluteVector(Vector2.FromArray([left + width, top + height]))
    return { x: box.left + start.x, y: box.top + start.y, width: end.x - start.x, height: end.y - start.y }
  }
}

/** 这份文档里 drawingId 这张图片现在画在页面上的位置；不在时为 undefined */
export function docDrawingRect(univer: Univer, unitId: string, drawingId: string): DocDrawingRect | undefined {
  const render = renderOf(univer, unitId)
  const object = render?.scene.getObject(getDrawingShapeKeyByDrawingSearch({ unitId, subUnitId: unitId, drawingId }))
  return render === undefined || object === undefined || object === null ? undefined : onPage(render)?.(object)
}

/** 排出来的一行：文字（占位没有宽，不算；段落结尾也不算）与画着字的范围，以正文（页边距以内）的左上角为原点 */
export interface LaidOutLine {
  readonly text: string
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
  /** 每个字的左右两边 */
  readonly chars: readonly { readonly char: string, readonly left: number, readonly right: number }[]
}

/** 正文里排出来的各行（单元格里的不算） */
export function laidOutLines({ sections }: Pick<IDocumentSkeletonPage, 'sections'>): readonly LaidOutLine[] {
  return sections.flatMap(section => section.columns.flatMap(column => column.lines.map((line): LaidOutLine => {
    const chars = line.divides.flatMap(divide => divide.glyphGroup.filter(glyph => glyph.width > 0 && glyph.content !== '\r').map((glyph) => {
      const left = column.left + divide.left + divide.paddingLeft + glyph.left
      return { char: glyph.content, left, right: left + glyph.width }
    }))
    const top = section.top + line.top + line.marginTop + line.paddingTop
    return { text: chars.map(({ char }) => char).join(''), chars, left: chars[0]?.left ?? 0, right: chars.at(-1)?.right ?? 0, top, bottom: top + line.contentHeight }
  })))
}

/**
 * 画在页面上这个矩形里的字，一行接一行。字的左右露在外面不到半个的也算在里面，不到半个在里面的不算：一行的最后一个字，SDK 让它略微伸出去
 * （没有图片时在右边的页边也这样）。连续版式只有一页；没有排好时为 undefined
 */
export function docTextIn(univer: Univer, unitId: string, { x, y, width, height }: DocDrawingRect): string | undefined {
  const render = renderOf(univer, unitId)
  const place = render && onPage(render)
  const [page, ...rest] = render?.with(DocSkeletonManagerService).getSkeleton()?.getSkeletonData()?.pages ?? []
  if (render === undefined || place === undefined || page === undefined || rest.length > 0)
    return undefined
  const { docsLeft, docsTop } = (render.mainComponent as Documents).getOffsetConfig()
  return laidOutLines(page).flatMap(({ top, bottom, chars }) => chars.filter(({ left, right }) => {
    const box = place({ left: docsLeft + page.marginLeft + left, top: docsTop + page.marginTop + top, width: right - left, height: bottom - top })
    const middle = box.x + box.width / 2
    return middle > x && middle < x + width && box.y < y + height - 1 && box.y + box.height > y + 1
  })).map(({ char }) => char).join('')
}
