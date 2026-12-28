// 图片插在哪里（M6-P4 S4 spec §4）：开始时从选区或段落把手设下的位置算出来，上传期间跟着正文的变更换算，插入那一刻再定。
// 判定都是纯函数，只看 dataStream；换算用 SDK 公开的 transformDocumentTextRanges（internal-api 的 docOffsetAfter）
import { docPositionAt, isDocParagraphStart } from '../doc-structure.ts'
import { docOffsetAfter } from '../internal-api/common.ts'

const PARAGRAPH = '\r'
/** 普通文字（码位不小于空格）与制表符：不含段落结尾、图片的占位与表格等结构的标记 */
const PLAIN_TEXT = /^[\t\u0020-\uFFFF]+$/

/** 正文里的一个选区：[start, end)，光标时两端相同 */
export interface DocImageSelection {
  readonly start: number
  readonly end: number
}

/** 开始时的位置 */
export interface DocImagePlace {
  /** 正文里的偏移 */
  readonly at: number
  /** 从 at 往后要一起换掉的字数：选中的只有一段之内的文字时才有 */
  readonly replaced: number
  /** 单独成段 */
  readonly ownParagraph: boolean
}

/** 不能插的原因：最后落在表格里（含选中了几个单元格）、没有光标 */
export type DocImagePlaceProblem = 'in-table' | 'no-place'

/** 插入那一刻的位置 */
export interface DocImageSpot extends DocImagePlace {
  /** 选区还是开始时的那一个：光标跟到图片后面；不是时光标留在用户放的地方 */
  readonly follow: boolean
}

export interface DocImagePlaceSource {
  readonly dataStream: string
  /** 段落把手设下的位置（所指段落的末尾之后）；没有时看选区 */
  readonly insertPosition: number | undefined
  /** 正文里的文字选区，当前的排在最前 */
  readonly selections: readonly DocImageSelection[]
  /** 选中了几个单元格；从表格外面选进去时，外面的一段另在 selections 里 */
  readonly cellsSelected: boolean
}

/** 图片插在哪里，不能插时是原因 */
export function docImagePlace(source: DocImagePlaceSource): DocImagePlace | DocImagePlaceProblem {
  const place = placeOf(source)
  if (place === undefined)
    return source.cellsSelected ? 'in-table' : 'no-place'
  return docImagePlaceInTable(source.dataStream, place) ? 'in-table' : place
}

export function docImagePlaceInTable(dataStream: string, { at }: Pick<DocImagePlace, 'at'>): boolean {
  return docPositionAt(dataStream, at)?.inTable === true
}

function placeOf({ dataStream, insertPosition, selections, cellsSelected }: DocImagePlaceSource): DocImagePlace | undefined {
  if (insertPosition !== undefined) {
    // 所指的段落是空的：插在它里面；有内容：在它下面单独成段
    return docPositionAt(dataStream, insertPosition - 1)?.emptyParagraph === true
      ? { at: insertPosition - 1, replaced: 0, ownParagraph: false }
      : { at: insertPosition, replaced: 0, ownParagraph: true }
  }
  const [selection, ...others] = selections
  if (selection === undefined)
    return undefined
  const { start } = selection
  // 选区末尾带着段落结尾时不算进来：换掉文字时段落留着，不换时图片留在这一段、不跑到下一段去
  const end = selection.end > start && dataStream.charAt(selection.end - 1) === PARAGRAPH ? selection.end - 1 : selection.end
  // 另外还选着别的（单元格、别处的文字）时不换：只删掉其中一截，剩下的还在
  return others.length === 0 && !cellsSelected && PLAIN_TEXT.test(dataStream.slice(start, end))
    ? { at: start, replaced: end - start, ownParagraph: false }
    : { at: end, replaced: 0, ownParagraph: false }
}

export interface DocImagePlaceTracking {
  /** 现在的正文；编辑器正在销毁时为 undefined */
  readonly dataStream: () => string | undefined
  readonly selections: () => readonly DocImageSelection[]
  /** 正文每变一次通知一次，带着那次变更；交回退订 */
  readonly onEdit: (listener: (actions: unknown) => void) => () => void
}

export interface DocImagePlaceTracker {
  /** 现在插在哪里 */
  readonly spot: () => DocImageSpot
  /** 插进了一张，caret 是它后面的偏移：下一张接着它，同在一段。follow 是插它时的：光标没跟过来的，之后的也不跟 */
  readonly inserted: (caret: number, follow: boolean) => void
  readonly stop: () => void
}

/** 正文是某个样子时，位置与开始时的选区在哪里 */
interface Tracked {
  readonly at: number
  /** 要换掉的文字的末尾；不换时与 at 相同 */
  readonly end: number
  readonly followed: readonly DocImageSelection[] | undefined
}

/** 之前的样子最多记这么多个 */
const REMEMBERED = 20

/**
 * 跟着正文的变更走，直到 stop。盖住位置的一截被删掉、换掉之后，位置只能落在删掉的地方；撤销了、没贴成退回去了，正文又变回原来的样子时，只照变更
 * 换算会落到那一截的头上。所以删掉之前记下正文的样子与那时的位置，变回来就照那时的放
 */
export function trackDocImagePlace(place: DocImagePlace, { dataStream, selections, onEdit }: DocImagePlaceTracking): DocImagePlaceTracker {
  const textAt = (start: number, end: number): string | undefined => dataStream()?.slice(start, end)
  const same = (one: readonly DocImageSelection[], other: readonly DocImageSelection[]): boolean =>
    one.length === other.length && one.every((item, index) => item.start === other[index]?.start && item.end === other[index].end)
  let tracked: Tracked = { at: place.at, end: place.at + place.replaced, followed: selections() }
  let { ownParagraph } = place
  let text = textAt(tracked.at, tracked.end)
  let stream = dataStream()
  const remembered = new Map<string, Tracked>()
  const stop = onEdit((actions) => {
    const after = (offset: number): number => docOffsetAfter(actions, offset)
    // 位置前面或后面的那个字没有了：删掉的一截挨着它，或者盖住了它
    const lost = [tracked.at, tracked.end].some(offset => [offset - 1, offset + 1].some(beside => after(beside) === after(offset)))
    if (lost && stream !== undefined && remembered.size < REMEMBERED)
      remembered.set(stream, tracked)
    stream = dataStream()
    tracked = remembered.get(stream ?? '') ?? {
      // 正好在插入位置打的字排在图片后面：图片放在开始时光标所在的地方
      at: after(tracked.at),
      end: after(tracked.end),
      // 选区也换算：按旧的偏移比，移走之后正好停在同一个偏移上会算成没动过
      followed: tracked.followed?.map(({ start, end }) => ({ start: after(start), end: after(end) })),
    }
  })
  return {
    spot() {
      const { at, end, followed } = tracked
      const follow = followed !== undefined && same(followed, selections())
      if (end > at)
        return follow && textAt(at, end) === text ? { at, replaced: end - at, ownParagraph: false, follow } : { at: end, replaced: 0, ownParagraph: false, follow }
      // 所指的段落可能与后面的合并了：这时不再是一段的开头，单独成段会把它拆开
      return { at, replaced: 0, ownParagraph: ownParagraph && isDocParagraphStart(dataStream() ?? '', at), follow }
    },
    inserted(caret, follow) {
      tracked = { at: caret, end: caret, followed: follow ? [{ start: caret, end: caret }] : undefined }
      text = ''
      ownParagraph = false
      // 下一张接着这一张，之前的样子不再管用
      remembered.clear()
    },
    stop,
  }
}
