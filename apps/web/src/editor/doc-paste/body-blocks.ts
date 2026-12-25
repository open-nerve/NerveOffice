// 文档片段变成块（M6-P4 S6 spec §4）：剪贴板服务交来的正文，不论是本平台复制的、别的网页伪造的，还是平台自己从 HTML 转出来的，写进文档之前
// 都在这里读一遍，再由 doc-fragment.ts 重新拼。以数据流为准，下标只用来找样式：
// - 只认段落、单元格、表格、图片的占位与普通文字；分栏、块、脚注等的标记去掉，里面的文字留下；单元格之外的分节符去掉；
// - 段落的样式与编号、文字样式、表格与图片的数据逐项清洗（clean-styles.ts），图片只收本平台的；
// - 链接的地址换成规范写法。地址不合法、而文字本身是一个合法的网址时用文字的（SDK 识别纯文本里的网址时，把整份文字写成了地址，UR-015）；
// - 没有数据的表格是从表格里复制的几格（SDK 按选中的每一行各拼一张），紧挨着的并成一张；只有一格的就是它的内容。
// 结构读不通（表格的标记不成对等）时交回 undefined，由调用方按纯文本粘贴
import type { IDocumentBody, IDocumentData, ITextStyle } from '@univerjs/core'
import type { PasteBlock, PasteCell, PasteContent, PasteInline, PasteParagraph } from './paste-blocks.ts'
import { DOC_TABLE_TOKENS, HYPERLINK_RANGE_TYPE } from '@nerve-office/contracts'
import { docLinkAddress } from '../link-address.ts'
import { cleanBullet, cleanDrawing, cleanParagraphStyle, cleanTable, cleanTextStyle, record } from './clean-styles.ts'
import { docTableSource } from './doc-fragment.ts'
import { EMPTY_PARAGRAPH, flattenPasteBlocks, mergesIntoTarget } from './paste-blocks.ts'

/** 片段：正文，连同它引用的表格、图片与编号的数据 */
export interface PasteFragment {
  readonly body: IDocumentBody
  readonly tableSource?: IDocumentData['tableSource'] | undefined
  readonly drawings?: Readonly<Record<string, unknown>> | undefined
  readonly lists?: IDocumentData['lists'] | undefined
}

export interface ReadFragmentOptions {
  /** 没有数据的表格建成多宽（像素） */
  readonly contentWidth: number
  /** 一张图片在这份文档里的数据；不是本平台的为 undefined */
  readonly image: (source: unknown, size: { readonly width: number, readonly height: number }) => object | undefined
}

export interface PasteReading {
  readonly content: PasteContent
  /** 没有带进来的图片有几张 */
  readonly lostImages: number
}

/** 正文里的一段：[start, end) */
interface Span<T> {
  readonly start: number
  readonly end: number
  readonly value: T
}

/** 按先后取出盖住某个位置的那一段；位置只往后走 */
class SpanReader<T> {
  private index = 0
  private readonly spans: readonly Span<T>[]

  constructor(spans: readonly Span<T>[]) {
    this.spans = spans
      .filter(({ start, end }) => Number.isInteger(start) && Number.isInteger(end) && start < end)
      .toSorted((a, b) => a.start - b.start)
  }

  /** at 处的取值，以及它（或者没有取值的这一截）到哪里为止 */
  at(position: number): { readonly value: T | undefined, readonly until: number } {
    while ((this.spans[this.index]?.end ?? Number.POSITIVE_INFINITY) <= position)
      this.index += 1
    const span = this.spans[this.index]
    if (span === undefined)
      return { value: undefined, until: Number.POSITIVE_INFINITY }
    return span.start <= position ? { value: span.value, until: span.end } : { value: undefined, until: span.start }
  }
}

/** 读到的一张表格；data 是片段里它的数据，没有时是从表格里复制的几格 */
interface ReadTable {
  readonly kind: 'table'
  readonly rows: PasteCell[][]
  readonly data: unknown
}

/** 正在读的一层：正文，或者一个单元格 */
interface Layer {
  readonly blocks: (PasteParagraph | ReadTable)[]
  inlines: PasteInline[]
}

/** 正在读的一张表格，state 是现在在哪里 */
interface OpenTable {
  readonly table: ReadTable
  state: 'table' | 'row' | 'cell'
}

const { tableStart, tableEnd, rowStart, rowEnd, cellStart, cellEnd } = DOC_TABLE_TOKENS
/** 换段的字符：段落结尾；分栏、分页的标记与两种 Unicode 换行按换段算（纯文本里的软换行是 \v） */
const PARAGRAPH_ENDS: ReadonlySet<string> = new Set(['\r', '\v', '\f', '\u2028', '\u2029'])
/** 一截普通文字：到控制字符（制表符除外）、Unicode 换行或字节顺序标记为止 */
// eslint-disable-next-line no-control-regex -- 要避开的正是控制字符
const TEXT = /[^\u0000-\u0008\u000A-\u001F\u007F-\u009F\u2028\u2029\uFEFF]+/y

function linkSpans(body: IDocumentBody): Span<string>[] {
  return (body.customRanges ?? []).flatMap(({ rangeType, startIndex, endIndex, properties }) => {
    if (rangeType !== HYPERLINK_RANGE_TYPE)
      return []
    const url = docLinkAddress(properties?.url) ?? docLinkAddress(body.dataStream.slice(startIndex, endIndex + 1))
    return url === null ? [] : [{ start: startIndex, end: endIndex + 1, value: url }]
  })
}

function styleSpans(body: IDocumentBody): Span<ITextStyle>[] {
  return (body.textRuns ?? []).flatMap(({ st, ed, ts }) => {
    const style = cleanTextStyle(ts)
    return style === undefined ? [] : [{ start: st, end: ed, value: style }]
  })
}

class FragmentReader {
  lostImages = 0
  readonly root: Layer = { blocks: [], inlines: [] }
  private readonly layers: Layer[] = [this.root]
  private readonly tables: OpenTable[] = []
  private readonly paragraphs: ReadonlyMap<number, NonNullable<IDocumentBody['paragraphs']>[number]>
  private readonly images: ReadonlyMap<number, string>
  private readonly tableIds: ReadonlyMap<number, string>
  private readonly styles: SpanReader<ITextStyle>
  private readonly links: SpanReader<string>
  private readonly fragment: PasteFragment
  private readonly image: ReadFragmentOptions['image']

  constructor(fragment: PasteFragment, image: ReadFragmentOptions['image']) {
    const { body } = fragment
    this.fragment = fragment
    this.image = image
    this.paragraphs = new Map((body.paragraphs ?? []).map(paragraph => [paragraph.startIndex, paragraph]))
    this.images = new Map((body.customBlocks ?? []).map(block => [block.startIndex, block.blockId]))
    this.tableIds = new Map((body.tables ?? []).map(table => [table.startIndex, table.tableId]))
    this.styles = new SpanReader(styleSpans(body))
    this.links = new SpanReader(linkSpans(body))
  }

  /** 读完整份；结构读不通时交回 false */
  read(): boolean {
    const { dataStream } = this.fragment.body
    for (let index = 0; index < dataStream.length;) {
      TEXT.lastIndex = index
      const text = TEXT.exec(dataStream)?.[0]
      if (text !== undefined) {
        this.readText(text, index)
        index += text.length
        continue
      }
      const char = dataStream.charAt(index)
      if (PARAGRAPH_ENDS.has(char))
        this.endParagraph(index)
      else if (char === '\b')
        this.readImage(index)
      else if (!this.readTableToken(char, index))
        return false
      index += 1
    }
    return this.tables.length === 0
  }

  endParagraph(index: number): void {
    const source = this.paragraphs.get(index)
    this.layer.blocks.push({
      kind: 'paragraph',
      inlines: this.layer.inlines,
      style: cleanParagraphStyle(source?.paragraphStyle),
      bullet: cleanBullet(source?.bullet, this.fragment.lists),
    })
    this.layer.inlines = []
  }

  private get layer(): Layer {
    return this.layers.at(-1) ?? this.root
  }

  /** 没有段落结尾就到了表格或单元格的边上：补成一段 */
  private settleParagraph(): void {
    if (this.layer.inlines.length > 0)
      this.endParagraph(-1)
  }

  private readText(text: string, start: number): void {
    const end = start + text.length
    for (let at = start; at < end;) {
      const style = this.styles.at(at)
      const link = this.links.at(at)
      const until = Math.min(style.until, link.until, end)
      this.layer.inlines.push({ kind: 'text', text: text.slice(at - start, until - start), style: style.value, link: link.value })
      at = until
    }
  }

  private readImage(index: number): void {
    const drawing = record(this.fragment.drawings?.[this.images.get(index) ?? ''])
    const { width, height } = record(record(drawing.docTransform).size ?? drawing.transform)
    // 只有图片（DrawingTypeEnum.DRAWING_IMAGE 为 0）；形状、图表等平台没有
    const base = drawing.drawingType === 0 && typeof width === 'number' && typeof height === 'number' && width > 0 && height > 0
      ? this.image(drawing.source, { width, height })
      : undefined
    if (base === undefined) {
      this.lostImages += 1
      return
    }
    // 比正文宽的由平台按比例缩小了
    const fitted = record(record(record(base).docTransform).size).width
    this.layer.inlines.push({ kind: 'image', drawing: cleanDrawing(drawing, base, typeof fitted === 'number' && typeof width === 'number' ? fitted / width : 1) })
  }

  /** 表格的标记；不成对时交回 false。别的标记不认识，放过 */
  private readTableToken(token: string, index: number): boolean {
    const open = this.tables.at(-1)
    /** 只能从这一处走到下一处 */
    const step = (from: OpenTable['state'], to: OpenTable['state']): boolean => {
      if (open?.state !== from)
        return false
      open.state = to
      return true
    }
    switch (token) {
      case tableStart: {
        if (open !== undefined && open.state !== 'cell')
          return false
        this.settleParagraph()
        const id = this.tableIds.get(index)
        this.tables.push({ table: { kind: 'table', rows: [], data: id === undefined ? undefined : this.fragment.tableSource?.[id] }, state: 'table' })
        return true
      }
      case rowStart:
        open?.table.rows.push([])
        return step('table', 'row')
      case cellStart:
        this.layers.push({ blocks: [], inlines: [] })
        return step('row', 'cell')
      case cellEnd: {
        this.settleParagraph()
        const paragraphs = flattenPasteBlocks(this.layer.blocks)
        this.layers.pop()
        open?.table.rows.at(-1)?.push(paragraphs.length === 0 ? [EMPTY_PARAGRAPH] : paragraphs)
        return step('cell', 'row')
      }
      case rowEnd:
        return step('row', 'table')
      case tableEnd:
        if (open?.state !== 'table')
          return false
        this.tables.pop()
        this.layer.blocks.push({ ...open.table, rows: open.table.rows.filter(row => row.length > 0) })
        return true
      default:
        return true
    }
  }
}

/** 每行的格数补成一样多 */
function evenRows(rows: readonly (readonly PasteCell[])[]): readonly (readonly PasteCell[])[] {
  const columns = Math.max(...rows.map(row => row.length))
  return rows.map(row => [...row, ...Array.from({ length: columns - row.length }, (): PasteCell => [EMPTY_PARAGRAPH])])
}

/** 紧挨着的几张没有数据的表格并成一张；没有行的去掉 */
function joinCopiedCells(blocks: Layer['blocks']): Layer['blocks'] {
  const joined: Layer['blocks'] = []
  for (const block of blocks) {
    const last = joined.at(-1)
    if (block.kind === 'table' && block.data === undefined && last?.kind === 'table' && last.data === undefined)
      last.rows.push(...block.rows)
    else if (block.kind === 'paragraph' || block.rows.length > 0)
      joined.push(block)
  }
  return joined
}

function tableOf({ rows, data }: ReadTable, contentWidth: number): PasteBlock {
  const even = evenRows(rows)
  const columns = even[0]?.length ?? 1
  const blank = docTableSource(even.map(row => row.map(() => ({}))), Array.from<number>({ length: columns }).fill(contentWidth / columns))
  return { kind: 'table', rows: even, source: cleanTable(data, blank) }
}

export function readPasteFragment(fragment: PasteFragment, { contentWidth, image }: ReadFragmentOptions): PasteReading | undefined {
  const reader = new FragmentReader(fragment, image)
  if (!reader.read())
    return undefined
  const { root, lostImages } = reader
  const open = root.inlines.length > 0
  if (open)
    reader.endParagraph(-1)
  const blocks = joinCopiedCells(root.blocks)
  const [only] = blocks
  // 复制的只有一格：就是它的内容
  if (blocks.length === 1 && only?.kind === 'table' && only.data === undefined && only.rows.length === 1 && only.rows[0]?.length === 1) {
    const [cell = []] = only.rows[0]
    return { content: { blocks: cell, open: mergesIntoTarget(cell) }, lostImages }
  }
  return { content: { blocks: blocks.map(block => block.kind === 'paragraph' ? block : tableOf(block, contentWidth)), open }, lostImages }
}
