// 浮动图片的位置与绕排（M6-P4 S10 spec §4）。SDK 1.0.1 在连续版式里几处的算法不一致：以页面为准的位置，绕排时错开一个页边距，每拖一次又偏一次；
// 段落的起点，拖动时与排版时算的不是同一处；衬于、浮于文字的图片改了位置不重新排版。平台只写一种位置（水平以页边距为准、竖直以占位所在的
// 段落为准，internal-api/doc-image-edit.ts），接在三处：
// - 改环绕方式：接管 SDK 的命令。改成浮动时图片留在画面上原来的地方，占位挪到段首（占位在一段中间时，SDK 从它那里另起一行）；
// - 拖动、缩放、旋转：SDK 的命令执行之前，按画布上图片现在的位置重写它带的位置。写的是绝对的值，SDK 以后改好了也不会多加一次；
// - 正文每变一次：图片的数据比排版新就重新排一次。撤销、重做也走变更，图片停在画布左上角的问题（UR-058）随之没有。
// 一段里有几张浮动图片时，占位在段首一个挨一个，新来的排在后面：上下型的从同一段里前一张上下型的下面往下算，排在前面会把别的推走
import type { ICustomBlock, Univer } from '@univerjs/core'
import type { FUniver } from '@univerjs/core/facade'
import { createCleanupStack } from '../cleanup-stack.ts'
import { isDocParagraphStart } from '../doc-structure.ts'
import { docImageLayout, relayoutChangedImages } from '../internal-api/common-ui.ts'
import { afterCommand, changeDocImages, DOC_IMAGE_WRAPS, floatingImagePosition, flushDocHistory, isDocImageWrapStyle, replaceCommand } from '../internal-api/common.ts'

/** 改环绕方式（docs-drawing 1.0.1，浮动工具栏与侧栏都走它）、拖动与缩放浮动图片（docs-drawing-ui） */
const WRAP = 'doc.command.update-doc-drawing-wrapping-style'
const DROP = 'doc.command.transform-non-inline-drawing'
const MUTATION = 'doc.mutation.rich-text-editing'
/** SDK 的 PositionedObjectLayoutType.INLINE、WRAP_TOP_AND_BOTTOM，ObjectRelativeFromV.PARAGRAPH，BooleanNumber.TRUE */
const INLINE = 0
const TOP_AND_BOTTOM = 6
const FROM_PARAGRAPH = 1
const BEHIND = 1
/** 位置差得比这还少就不改写：换算带来的误差 */
const SAME = 0.01

type Target = Parameters<typeof changeDocImages>[0]
type DocImageChange = Parameters<typeof changeDocImages>[1][number]
type DocImageWrapStyle = keyof typeof DOC_IMAGE_WRAPS

export interface FloatingImagesOptions {
  readonly unitId: string
  /** 现在的快照；编辑器正在销毁时为 undefined */
  readonly snapshot: () => Target | undefined
}

interface DropParams {
  readonly unitId?: string
  readonly drawing?: { readonly drawingId: string }
  /** 占位要搬到的偏移：松手处那一段的开头 */
  offset?: number
  docTransform?: { readonly positionV: { readonly relativeFrom?: number } }
}

/** 正文里 at 所在的那一段：开头与结尾（\r）的偏移 */
function paragraphAt(dataStream: string, at: number): { readonly start: number, readonly end: number } {
  let start = at
  while (!isDocParagraphStart(dataStream, start))
    start -= 1
  return { start, end: dataStream.indexOf('\r', at) }
}

/** blocks（按先后）里从 start 起一个挨一个的有几个 */
function leadingCount(blocks: readonly ICustomBlock[], start: number): number {
  const gap = blocks.findIndex((block, index) => block.startIndex !== start + index)
  return gap < 0 ? blocks.length : gap
}

/** 同一段里，这张上下型的图片后面的一张从哪里算起，from 是它自己的（engine-render：图片的底加下方的间距；留着衬于文字的标记的不往下推） */
function belowImage({ drawings }: Target, drawingId: string, bottom: number | undefined, from: number): number {
  const { behindDoc, distB = 0 } = drawings?.[drawingId] ?? {}
  return bottom === undefined || behindDoc === BEHIND ? from : Math.max(from, bottom + distB)
}

/** 装上：插件启动之后（创建文档之后）调用，这样才排在 SDK 的监听后面。交回的函数撤掉 */
export function installFloatingImages(univer: Univer, univerAPI: FUniver, { unitId, snapshot }: FloatingImagesOptions): () => void {
  const cleanup = createCleanupStack()

  /** 一段里的浮动图片的占位，按先后；typeOf 给出环绕方式 */
  const floatsIn = ({ body }: Target, { start, end }: { readonly start: number, readonly end: number }, typeOf: (id: string) => number): ICustomBlock[] => (body?.customBlocks ?? [])
    .filter(({ startIndex, blockId }) => startIndex >= start && startIndex < end && typeOf(blockId) !== INLINE)
    .toSorted((a, b) => a.startIndex - b.startIndex)

  /** 改环绕方式要改的：这几张，连同同一段里要跟着改写的浮动图片 */
  const wrapping = (target: Target, wrap: DocImageWrapStyle, ids: readonly string[]): readonly DocImageChange[] => {
    const { dataStream = '', customBlocks = [] } = target.body ?? {}
    const layout = docImageLayout(univer, unitId)
    const typeOf = (id: string): number => ids.includes(id) ? DOC_IMAGE_WRAPS[wrap].layoutType : target.drawings?.[id]?.layoutType ?? INLINE
    const paragraphs = new Map(customBlocks.filter(block => ids.includes(block.blockId)).map(({ startIndex }) => {
      const paragraph = paragraphAt(dataStream, startIndex)
      return [paragraph.start, paragraph]
    }))
    const placed = [...paragraphs.values()].flatMap((paragraph): DocImageChange[] => {
      const top = layout?.paragraphTop(paragraph.end)
      if (layout === undefined || top === undefined)
        return []
      const floats = floatsIn(target, paragraph, typeOf)
      const leading = leadingCount(floats, paragraph.start)
      let below = top
      return floats.flatMap(({ blockId: drawingId }, index) => {
        const box = layout.box(drawingId)
        const stacked = typeOf(drawingId) === TOP_AND_BOTTOM
        const place = box === undefined ? undefined : layout.place(box, stacked ? below : top)
        if (stacked)
          below = belowImage(target, drawingId, box?.bottom, below)
        const moved = index < leading ? {} : { moveTo: paragraph.start + leading }
        const { relativeFrom, posOffset = 0 } = target.drawings?.[drawingId]?.docTransform.positionV ?? {}
        // 不是要改的：只在它从别处算起了的时候改写位置
        const pushed = stacked && relativeFrom === FROM_PARAGRAPH && Math.abs(posOffset - (place?.y ?? posOffset)) > SAME
        return [{ drawingId, ...moved, ...(place !== undefined && (ids.includes(drawingId) || pushed) ? { place } : {}) }]
      })
    })
    const rest = ids.filter(id => placed.every(change => change.drawingId !== id)).map(drawingId => ({ drawingId }))
    return [...placed, ...rest].map(change => ids.includes(change.drawingId) ? { ...change, wrap } : change)
  }

  const wrapped = replaceCommand(univer, {
    id: WRAP,
    type: 'command',
    handler: (params) => {
      const { unitId: unit, wrappingStyle: style, drawings = [] } = (params ?? {}) as { readonly unitId?: string, readonly wrappingStyle?: unknown, readonly drawings?: readonly { readonly drawingId: string }[] }
      const target = snapshot()
      if (unit !== unitId || target === undefined || !isDocImageWrapStyle(style))
        return false
      const actions = changeDocImages(target, wrapping(target, style, drawings.map(drawing => drawing.drawingId)))
      if (actions === null)
        return true
      flushDocHistory(univer, unitId)
      return Boolean(univerAPI.syncExecuteCommand(MUTATION, { unitId, segmentId: '', actions, textRanges: null }))
    },
  })
  cleanup.defer(() => wrapped.dispose())

  const dropping = univerAPI.addEvent(univerAPI.Event.BeforeCommandExecute, ({ id, params }) => {
    const drop = (params ?? {}) as DropParams
    const target = snapshot()
    if (id !== DROP || drop.unitId !== unitId || drop.drawing === undefined || drop.offset === undefined || drop.docTransform === undefined || target?.body === undefined)
      return
    const { drawingId } = drop.drawing
    const layout = docImageLayout(univer, unitId)
    const box = layout?.drawn(drawingId)
    const paragraph = paragraphAt(target.body.dataStream, drop.offset)
    const top = layout?.paragraphTop(paragraph.end)
    if (layout === undefined || box === undefined || top === undefined)
      return
    const typeOf = (image: string): number => target.drawings?.[image]?.layoutType ?? INLINE
    const stacked = (image: string): boolean => typeOf(image) === TOP_AND_BOTTOM
    const floats = floatsIn(target, paragraph, typeOf)
    const leading = floats.slice(0, leadingCount(floats, paragraph.start)).map(block => block.blockId)
    const before = leading.includes(drawingId) ? leading.slice(0, leading.indexOf(drawingId)) : leading
    drop.offset = paragraph.start + before.length
    const base = stacked(drawingId) ? before.filter(stacked).reduce((from, image) => belowImage(target, image, layout.box(image)?.bottom, from), top) : top
    const { positionH, positionV } = floatingImagePosition(layout.place(box, base))
    // 竖直不以段落为准的（别处来的旧数据）照 SDK 算的
    drop.docTransform = { ...drop.docTransform, ...{ positionH }, ...(drop.docTransform.positionV.relativeFrom === FROM_PARAGRAPH ? { positionV } : {}) }
  })
  cleanup.defer(() => dropping.dispose())

  const edited = afterCommand(univer, MUTATION, (params) => {
    if ((params as { readonly unitId?: string } | undefined)?.unitId === unitId)
      relayoutChangedImages(univer, unitId)
  })
  cleanup.defer(() => edited.dispose())
  return cleanup.run
}
