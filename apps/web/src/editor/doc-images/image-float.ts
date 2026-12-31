// 浮动图片的位置与绕排（M6-P4 S10 spec §4）。SDK 1.0.1 在连续版式里几处的算法不一致：以页面为准的位置，绕排时错开一个页边距，每拖一次又偏一次；
// 竖直方向从哪里算起，拖动时与排版时不是同一处；衬于、浮于文字的图片改了位置不重新排版。平台只写一种位置（水平以页边距为准、竖直以占位所在的
// 段落为准，internal-api/doc-image-edit.ts），接在几处：
// - 改环绕方式：接管 SDK 的命令。改成浮动时图片留在画面上原来的地方，占位挪到段首（占位在一段中间时，SDK 从它那里另起一行）；
// - 拖动、缩放、旋转：SDK 的命令执行之前，按画布上图片现在的位置重写它带的位置。写的是绝对的值，SDK 以后改好了也不会多加一次；
// - 这两处改完都量一遍，竖直差多少补多少（settle）；同一段里别的浮动图片也留在原处；
// - 图片的数据每变一次，画面当即跟上：数据比排版新就重新排，SDK 排过的请它把图片重画一遍。撤销、重做、方向键都走变更，不另外管（UR-058）。
// 一段里有几张浮动图片时，占位在段首一个挨一个，新来的排在后面
import type { ICustomBlock, Univer } from '@univerjs/core'
import type { FUniver } from '@univerjs/core/facade'
import { createCleanupStack } from '../cleanup-stack.ts'
import { isDocParagraphStart } from '../doc-structure.ts'
import { docImageLayout, relayoutChangedImages } from '../internal-api/common-ui.ts'
import { afterCommand, changeDocImages, changesDocImages, DOC_IMAGE_WRAPS, floatingImagePosition, flushDocHistory, isDocImageWrapStyle, isPlacedFloating, replaceCommand } from '../internal-api/common.ts'

/** 改环绕方式（docs-drawing 1.0.1，浮动工具栏与侧栏都走它）、拖动与缩放浮动图片（docs-drawing-ui） */
const WRAP = 'doc.command.update-doc-drawing-wrapping-style'
const DROP = 'doc.command.transform-non-inline-drawing'
const MUTATION = 'doc.mutation.rich-text-editing'
/** SDK 的 PositionedObjectLayoutType.INLINE，ObjectRelativeFromV.PARAGRAPH */
const INLINE = 0
const FROM_PARAGRAPH = 1
/** 竖直差得比这还少就不补，看不出来：占位自己的一行高 0.01，前面有几张图片就差几个，另有换算的误差 */
const SAME = 0.05
/** 每张补一次之外，再多给几次：自己把自己推下去的一次补不准（settle） */
const EXTRA_ROUNDS = 3

type Target = Parameters<typeof changeDocImages>[0]
type DocImageChange = Parameters<typeof changeDocImages>[1][number]
type DocImageWrapStyle = keyof typeof DOC_IMAGE_WRAPS
/** 给出一张图片的环绕方式 */
type TypeOf = (drawingId: string) => number
/** 图片离占位所在的段落的起点多远（竖直），按图片的 id */
type Distances = Map<string, number>

/** 一段的开头与结尾（\r）的偏移 */
interface Paragraph {
  readonly start: number
  readonly end: number
}

export interface FloatingImagesOptions {
  readonly unitId: string
  /** 现在的快照；编辑器正在销毁时为 undefined */
  readonly snapshot: () => Target | undefined
  /** 请 SDK 把图片重画一遍 */
  readonly redraw: () => void
}

interface DropParams {
  readonly unitId?: string
  readonly drawing?: { readonly drawingId: string }
  /** 占位要搬到的偏移：松手处那一段的开头 */
  offset?: number
  docTransform?: { readonly positionV: { readonly relativeFrom?: number, readonly posOffset?: number } }
}

function typesIn({ drawings }: Target): TypeOf {
  return drawingId => drawings?.[drawingId]?.layoutType ?? INLINE
}

/** 正文里 at 所在的那一段 */
function paragraphAt(dataStream: string, at: number): Paragraph {
  let start = at
  while (!isDocParagraphStart(dataStream, start))
    start -= 1
  return { start, end: dataStream.indexOf('\r', at) }
}

/**
 * 拖动、缩放之后占位该在哪一段。at 是 SDK 给的，在离图片左上角最近的一行所在的那一段里。图片单独占一段时，这一段压得看不见，SDK 认到的是下面第一个
 * 看得见的段落。搬过去的话，原来的一段空出一行，下面的连同图片都往下；前面紧挨着表格时，还要多下去一张表格的高度（UR-090）。这时留在自己的一段里
 */
export function landingParagraph({ body }: Target, at: number, drawingId: string, typeOf: TypeOf): Paragraph {
  const { dataStream = '', customBlocks = [] } = body ?? {}
  const landing = paragraphAt(dataStream, at)
  const anchor = customBlocks.find(({ blockId }) => blockId === drawingId)
  if (anchor === undefined || anchor.startIndex >= landing.start)
    return landing
  const own = paragraphAt(dataStream, anchor.startIndex)
  // 从自己的一段到它，每一段里都只有浮动图片的占位，中间也没有别的（自己的一段在单元格里时，还有表格的结尾）
  const texts = dataStream.slice(own.start, landing.start).split('\r')
  const hidden = texts.pop() === '' && texts.every(text => text !== '' && text.replaceAll('\b', '') === '')
  const inline = customBlocks.some(({ startIndex, blockId }) => startIndex >= own.start && startIndex < landing.start && typeOf(blockId) === INLINE)
  return hidden && !inline ? own : landing
}

/** 这几张图片的占位所在的段落，一段只算一次 */
function paragraphsOf({ body }: Target, ids: readonly string[]): readonly Paragraph[] {
  const { dataStream = '', customBlocks = [] } = body ?? {}
  return [...new Map(customBlocks.filter(block => ids.includes(block.blockId)).map(({ startIndex }) => {
    const paragraph = paragraphAt(dataStream, startIndex)
    return [paragraph.start, paragraph]
  })).values()]
}

/** 一段里的浮动图片的占位，按先后 */
function floatsIn({ body }: Target, { start, end }: Paragraph, typeOf: TypeOf): readonly ICustomBlock[] {
  return (body?.customBlocks ?? []).filter(({ startIndex, blockId }) => startIndex >= start && startIndex < end && typeOf(blockId) !== INLINE).toSorted((a, b) => a.startIndex - b.startIndex)
}

/** blocks（按先后）里从 start 起一个挨一个的有几个 */
function leadingCount(blocks: readonly ICustomBlock[], start: number): number {
  const gap = blocks.findIndex((block, index) => block.startIndex !== start + index)
  return gap < 0 ? blocks.length : gap
}

/** 装上：插件启动之后（创建文档之后）调用，这样才排在 SDK 的监听后面。交回的函数撤掉 */
export function installFloatingImages(univer: Univer, univerAPI: FUniver, { unitId, snapshot, redraw }: FloatingImagesOptions): () => void {
  const cleanup = createCleanupStack()

  /** 执行一次变更；debounce 让挨着的几次合成一步撤销 */
  const edit = (actions: ReturnType<typeof changeDocImages>): boolean => Boolean(univerAPI.syncExecuteCommand(MUTATION, { unitId, segmentId: '', actions, textRanges: null, debounce: true }))

  /** 这几段里的浮动图片现在离段落的起点多远；typeOf 按改完之后算哪些是浮动的 */
  const distancesIn = (target: Target, paragraphs: readonly Paragraph[], typeOf: TypeOf): Distances => {
    const layout = docImageLayout(univer, unitId)
    return new Map(paragraphs.flatMap(paragraph => floatsIn(target, paragraph, typeOf).flatMap(({ blockId }): [string, number][] => {
      const [top, box] = [layout?.paragraphTop(paragraph.end), layout?.box(blockId)]
      return top === undefined || box === undefined ? [] : [[blockId, box.top - top]]
    })))
  }

  /**
   * 改完之后量一遍，竖直差多少补多少，与刚才的修改合成一步撤销。引擎从哪里算起随段落的样子变：前面有没有表格与上下型的图片、有没有编号与段前距、
   * 同一段里前面还有哪些浮动图片，都不一样，照它的规则算不全，量出来的才准。
   * - 一段里一次只补最前面错了的一张：后面的可能从它的下面算起，它对了后面的也就对了；
   * - 列表项里字比编号大、或者第一行另有嵌入型的图片时，引擎把编号那一行推到上下型的图片自己的下面，数据改 1、图片动不止 1。同一张接着补时，
   *   按上一次的结果估计。有的位置引擎给不出来，补够次数就停在附近
   */
  const settle = (wanted: Distances): void => {
    let last = new Map<string, { readonly offset: number, readonly distance: number }>()
    for (let round = 0; round < wanted.size + EXTRA_ROUNDS; round += 1) {
      const target = snapshot()
      if (target === undefined)
        return
      const now: typeof last = new Map()
      const corrections = paragraphsOf(target, [...wanted.keys()]).flatMap((paragraph): DocImageChange[] => {
        for (const [drawingId, distance] of distancesIn(target, [paragraph], typesIn(target))) {
          const { relativeFrom, posOffset: offset = 0 } = target.drawings?.[drawingId]?.docTransform.positionV ?? {}
          const down = (wanted.get(drawingId) ?? distance) - distance
          if (relativeFrom !== FROM_PARAGRAPH || Math.abs(down) <= SAME)
            continue
          now.set(drawingId, { offset, distance })
          const before = last.get(drawingId)
          const ratio = before === undefined || before.offset === offset ? 1 : (distance - before.distance) / (offset - before.offset)
          return [{ drawingId, down: down / Math.max(ratio, 1) }]
        }
        return []
      })
      last = now
      const actions = changeDocImages(target, corrections)
      if (actions === null || !edit(actions))
        return
    }
  }

  /** 改环绕方式要改的：这几张，连同同一段里占位要跟着挪的浮动图片 */
  const wrapping = (target: Target, wrap: DocImageWrapStyle, ids: readonly string[], typeOf: TypeOf): readonly DocImageChange[] => {
    const layout = docImageLayout(univer, unitId)
    const placed = paragraphsOf(target, ids).flatMap((paragraph): DocImageChange[] => {
      const top = layout?.paragraphTop(paragraph.end)
      if (layout === undefined || top === undefined)
        return []
      const floats = floatsIn(target, paragraph, typeOf)
      const leading = leadingCount(floats, paragraph.start)
      return floats.map(({ blockId: drawingId }, index) => {
        const drawing = target.drawings?.[drawingId]
        const box = layout.box(drawingId)
        // 已经是平台的写法的先不动，改完再量：再选一次现在的环绕方式，就什么也不改
        const place = ids.includes(drawingId) && drawing !== undefined && !isPlacedFloating(drawing) && box !== undefined ? { place: layout.place(box, top) } : {}
        return { drawingId, ...(index < leading ? {} : { moveTo: paragraph.start + leading }), ...place }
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
      const ids = drawings.map(drawing => drawing.drawingId)
      const typeOf: TypeOf = id => ids.includes(id) ? DOC_IMAGE_WRAPS[style].layoutType : typesIn(target)(id)
      const actions = changeDocImages(target, wrapping(target, style, ids, typeOf))
      if (actions === null)
        return true
      const wanted = distancesIn(target, paragraphsOf(target, ids), typeOf)
      flushDocHistory(univer, unitId)
      const done = edit(actions)
      if (done)
        settle(wanted)
      flushDocHistory(univer, unitId)
      return done
    },
  })
  cleanup.defer(() => wrapped.dispose())

  /** 正在执行的一次拖动：命令的参数，改完之后各张图片应当离段落的起点多远 */
  let dropping: { readonly params: DropParams, readonly wanted: Distances } | undefined
  const beforeDrop = univerAPI.addEvent(univerAPI.Event.BeforeCommandExecute, ({ id, params }) => {
    const drop = (params ?? {}) as DropParams
    const target = snapshot()
    if (id !== DROP || drop.unitId !== unitId || drop.drawing === undefined || drop.offset === undefined || drop.docTransform === undefined || target?.body === undefined)
      return
    const { drawingId } = drop.drawing
    const layout = docImageLayout(univer, unitId)
    const box = layout?.drawn(drawingId)
    const paragraph = landingParagraph(target, drop.offset, drawingId, typesIn(target))
    const top = layout?.paragraphTop(paragraph.end)
    if (layout === undefined || box === undefined || top === undefined)
      return
    const floats = floatsIn(target, paragraph, typesIn(target))
    const leading = floats.slice(0, leadingCount(floats, paragraph.start)).map(block => block.blockId)
    drop.offset = paragraph.start + (leading.includes(drawingId) ? leading.indexOf(drawingId) : leading.length)
    const { positionH, positionV } = floatingImagePosition(layout.place(box, top))
    // 竖直不以段落为准的（别处来的旧数据）照 SDK 算的
    drop.docTransform = { ...drop.docTransform, ...{ positionH }, ...(drop.docTransform.positionV.relativeFrom === FROM_PARAGRAPH ? { positionV } : {}) }
    dropping = { params: drop, wanted: distancesIn(target, [...paragraphsOf(target, [drawingId]), paragraph], typesIn(target)).set(drawingId, box.top - top) }
  })
  cleanup.defer(() => beforeDrop.dispose())
  const afterDrop = afterCommand(univer, DROP, (params) => {
    const drop = dropping
    dropping = undefined
    if (drop === undefined || drop.params !== params)
      return
    // 命令没有做成，数据还是原来的，不补
    const written = snapshot()?.drawings?.[drop.params.drawing?.drawingId ?? '']?.docTransform.positionV
    if (written !== undefined && written.posOffset === drop.params.docTransform?.positionV.posOffset)
      settle(drop.wanted)
  })
  cleanup.defer(() => afterDrop.dispose())

  const edited = afterCommand(univer, MUTATION, (params) => {
    const { unitId: unit, actions } = (params ?? {}) as { readonly unitId?: string, readonly actions?: unknown }
    if (unit === unitId && changesDocImages(actions) && !relayoutChangedImages(univer, unitId))
      redraw()
  })
  cleanup.defer(() => edited.dispose())
  return cleanup.run
}
