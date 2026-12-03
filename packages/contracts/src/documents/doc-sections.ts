// 文字文档（doc@1）的分节符与表格区间（M6-P2 S6 spec §3.5）：服务端的规则 doc-section-break（apps/api 的 snapshot-doc-rules.ts）与
// 客户端加载时的规范（apps/web 的 editor/doc-normalize.ts）共用这一份判定，两边才不会一个规范、一个拒收。纯函数、不抛出，遍历一律迭代。
// 原则同 M3：只拒绝有证据会出问题的内容。表格的区间只核对两端；两端都落在控制符上但不是一对的区间、正文里自造的一对控制符，以及 dataStream 里
// 没有记录的分节符，P2 定稿 doc@1 时按控制符的完整结构判定（DEF-089），规范随这里一起变

/** Univer 的 DocumentFlavor.MODERN（无分页的版式）：doc@1 只收这一种 */
export const DOC_MODERN_FLAVOR = 2

/**
 * Univer 的 DataStreamTreeTokenType 里表格开始与表格结束的控制符。SDK 写表格时（docs-ui 的 buildDocTableInsertBody），区间的起点是表格开始，
 * 终点是表格结束之后的那个段落结尾 \r
 */
export const DOC_TABLE_START = '\x1A'
export const DOC_TABLE_END = '\x0F'

/**
 * 一个分节符条目归哪一类：
 * - table：在表格里（表格的每个单元格各有一个，是正常结构）；
 * - end：在表格之外、下标是 dataStream 的最后一位（文末，至多一个）；
 * - extra：在表格之外、不在文末（多余的）；
 * - malformed：写法不对（条目不是对象，或下标不是非负整数），按表格之外算（它的位置不可能是文末）
 */
export type DocSectionBreakKind = 'table' | 'end' | 'extra' | 'malformed'

function record(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** dataStream 里的下标：非负整数 */
function isIndex(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

/** 正文里的一个列表：不是数组时是空的（结构的检查另行要求在时是数组） */
function listOf(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value as readonly unknown[] : []
}

/**
 * 表格占据的区间（含两端）：写法对、而且两端落在 dataStream 的表格控制符上的表格（起点是表格开始，终点的前一位是表格结束），按起点排序之后
 * 合并成不相交、递增的区间（嵌套的表格取外层的终点）。只看 tables 的话，伪造一个区间就能把任意分节符算成表格里的（P1 审查 A 的 M-1）
 */
export function docTableIntervals(tables: readonly unknown[], dataStream: string): readonly (readonly [number, number])[] {
  const intervals: [number, number][] = []
  for (const table of tables) {
    if (record(table) && isIndex(table.startIndex) && isIndex(table.endIndex) && table.startIndex <= table.endIndex
      && dataStream[table.startIndex] === DOC_TABLE_START && dataStream[table.endIndex - 1] === DOC_TABLE_END) {
      intervals.push([table.startIndex, table.endIndex])
    }
  }
  intervals.sort((a, b) => a[0] - b[0])
  const merged: [number, number][] = []
  for (const [start, end] of intervals) {
    const last = merged.at(-1)
    if (last !== undefined && start <= last[1])
      last[1] = Math.max(last[1], end)
    else
      merged.push([start, end])
  }
  return merged
}

/** index 落在某个表格的区间里：二分找最后一个起点不大于 index 的区间 */
export function isInsideDocTable(intervals: readonly (readonly [number, number])[], index: number): boolean {
  let low = 0
  let high = intervals.length - 1
  let candidate: readonly [number, number] | undefined
  while (low <= high) {
    const middle = (low + high) >>> 1
    const interval = intervals[middle]
    if (interval === undefined)
      break
    if (interval[0] <= index) {
      candidate = interval
      low = middle + 1
    }
    else {
      high = middle - 1
    }
  }
  return candidate !== undefined && index <= candidate[1]
}

/** 正文里每个分节符条目归哪一类（与 sectionBreaks 的先后一一对应）；正文不是对象时没有条目 */
export function classifyDocSectionBreaks(body: unknown): readonly DocSectionBreakKind[] {
  if (!record(body))
    return []
  const dataStream = typeof body.dataStream === 'string' ? body.dataStream : ''
  const end = dataStream.length - 1
  const intervals = docTableIntervals(listOf(body.tables), dataStream)
  return listOf(body.sectionBreaks).map((sectionBreak): DocSectionBreakKind => {
    const index = record(sectionBreak) ? sectionBreak.startIndex : undefined
    if (!isIndex(index))
      return 'malformed'
    if (isInsideDocTable(intervals, index))
      return 'table'
    return index === end ? 'end' : 'extra'
  })
}

/** 规则 doc-section-break：表格之外的分节符至多一个，有的话在文末 */
export function docSectionBreaksAllowed(body: unknown): boolean {
  const outside = classifyDocSectionBreaks(body).filter(kind => kind !== 'table')
  return outside.length === 0 || (outside.length === 1 && outside[0] === 'end')
}
