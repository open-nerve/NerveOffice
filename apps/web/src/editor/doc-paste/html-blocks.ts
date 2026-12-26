// 网页的 HTML 变成块（M6-P4 S6 spec §5）。平台自己转换，不经 SDK 的转换器：它把 <em> 当粗体、丢掉 <br>、<del>、<h6> 与空行，按标签的嵌套给列表
// 编号，Word、WPS 的编号与链接会错位，多行代码块还会让整份文档存不了（设计 §2.4）。
// - 用 DOMParser 解析：脚本不执行，图片不加载；只读元素，不往页面上挂；
// - 块级元素、<br> 与保留空白时的换行分段；其余空白照网页的规矩并成一个，不间断空格写成普通空格；
// - 标题、列表、对齐、缩进与行距读成段落的样式，文字的样式见 html-style.ts，列表见 html-lists.ts，表格见 html-tables.ts；
// - 图片只收本平台的，表格的单元格里一张也不放；表情图片换成它的文字；占位图（一两个像素、数据很小的）不算。
// 出来的东西随后还要经过正文的清洗（body-blocks.ts），这里不重复查
import type { IParagraphStyle, ITableCell } from '@univerjs/core'
import type { PasteReading } from './body-blocks.ts'
import type { ListItem, ListLevel } from './html-lists.ts'
import type { OwnStyle, TextContext } from './html-style.ts'
import type { PasteBlock, PasteInline, PasteParagraph } from './paste-blocks.ts'
import type { PasteCleaning } from './paste-clean.ts'
import { docLinkAddress } from '../link-address.ts'
import { cssPixels } from './css-values.ts'
import { isPlaceholderImage } from './data-images.ts'
import { docTableSource } from './doc-fragment.ts'
import { HtmlLists } from './html-lists.ts'
import { DEFAULT_FONT_PX, inherits, isHidden, onKeptBackground, ownLength, ownStyle, PLAIN_TEXT_CONTEXT, runStyle, textContextOf } from './html-style.ts'
import { aroundCell, readHtmlTable, visibleRows } from './html-tables.ts'
import { EMPTY_PARAGRAPH, flattenPasteBlocks } from './paste-blocks.ts'

/** 连同里面的文字一起去掉的元素：不是正文，或者平台没有对应的内容 */
const DROPPED: ReadonlySet<string> = new Set(['head', 'title', 'style', 'script', 'noscript', 'template', 'svg', 'annotation', 'annotation-xml', 'iframe', 'frame', 'frameset', 'object', 'embed', 'audio', 'video', 'canvas', 'map', 'button', 'input', 'select', 'datalist', 'textarea', 'progress', 'meter', 'xml', 'rp'])
/** 自己另起一段的元素 */
const BLOCKS: ReadonlySet<string> = new Set(['address', 'article', 'aside', 'blockquote', 'body', 'center', 'dd', 'details', 'dialog', 'dir', 'div', 'dl', 'dt', 'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hgroup', 'legend', 'li', 'main', 'menu', 'nav', 'ol', 'p', 'pre', 'section', 'summary', 'ul'])
const BLOCK_DISPLAYS: ReadonlySet<string> = new Set(['block', 'flex', 'grid', 'list-item', 'table'])
const HEADING_TAG = /^h([1-6])$/
/** 网页的空白：不含不间断空格与全角空格 */
const WHITE_SPACE = /[ \t\r\n\f]+/g
/** 控制字符（制表符与换行除外）与字节顺序标记 */
// eslint-disable-next-line no-control-regex -- 要去掉的正是控制字符
const CONTROL = /[\u0000-\u0008\v\f\u000E-\u001F\u007F-\u009F\uFEFF]/g
const NBSP = /\u00A0/g
const EMOJI = /^\p{Extended_Pictographic}/u

/** SDK 的 NamedStyleType：标题一是 4；只有五级，六级当五级 */
const HEADING_BASE = 3
const MAX_HEADING = 5
const TITLE = 2
const SUBTITLE = 3
/** SDK 的 HorizontalAlign；靠左是默认的，不写进文档，只在表头里与“没有写”分开 */
const LEFT = 1
const CENTER = 2
const ALIGNS: ReadonlyMap<string, number | undefined> = new Map(Object.entries({ 'center': CENTER, '-webkit-center': CENTER, 'right': 3, 'end': 3, '-webkit-right': 3, 'justify': 4, 'left': LEFT, '-webkit-left': LEFT, 'start': undefined }))
/** align 属性说的是自己放在哪里，不是里面的文字 */
const PLACED_BY_ALIGN: ReadonlySet<string> = new Set(['table', 'caption'])
/** 列表每一级缩进多少（SDK 预设的编号），同一项里后面的段落照它缩进 */
const LIST_INDENT = 21
/** 分割线：SDK 的样子（docs-ui 的 HorizontalLineCommand 与 generateParagraphs） */
const RULE_STYLE: IParagraphStyle = { borderBottom: { padding: 5, color: { rgb: '#CDD0D8' }, width: 1, dashStyle: 1 }, spaceBelow: { v: 10 } }
const MAX_INDENT = 400

/** 段落的上下文：从外层的块级元素往里传 */
interface BlockContext {
  /** SDK 的标题样式 */
  readonly heading: number | undefined
  readonly align: number | undefined
  /** 行距：倍数，或者固定的像素（按字号换成倍数） */
  readonly line: { readonly multiple: number } | { readonly pixels: number } | undefined
  /** 首行缩进，CSS 的原文（em 要等知道字号） */
  readonly firstLine: string
  readonly indent: number
  readonly list: ListLevel | undefined
  readonly item: ListItem | undefined
}

const PLAIN_BLOCK: BlockContext = { heading: undefined, align: undefined, line: undefined, firstLine: '', indent: 0, list: undefined, item: undefined }

function round(value: number, digits: number): number {
  return Math.round(value * 10 ** digits) / 10 ** digits
}

function headingOf(element: Element, style: OwnStyle): number | undefined {
  const [, tag] = HEADING_TAG.exec(element.localName) ?? []
  const [, named] = /(?:^|\s)MsoHeading([1-9])\b/i.exec(element.className) ?? []
  const role = element.getAttribute('role') === 'heading' ? element.getAttribute('aria-level') ?? '2' : undefined
  const [, outline] = /mso-outline-level:\s*([1-9])/i.exec(style.raw) ?? []
  const level = Number(tag ?? named ?? role ?? outline)
  if (level >= 1)
    return HEADING_BASE + Math.min(MAX_HEADING, Math.floor(level))
  return /(?:^|\s)MsoTitle\b/i.test(element.className) ? TITLE : /(?:^|\s)MsoSubtitle\b/i.test(element.className) ? SUBTITLE : undefined
}

/** 写明的对齐，CSS 的原文；没有写时为空串 */
function alignOf(element: Element, style: OwnStyle): string {
  const name = element.localName
  return style.get('text-align') || (name === 'center' ? 'center' : PLACED_BY_ALIGN.has(name) ? '' : (element.getAttribute('align') ?? '').toLowerCase())
}

/** Word、WPS 的表格：它们的网页按旧规矩（没有 doctype）显示，表格不沿用外面的对齐；居中的表格就写成外面包一个 align=center */
function isOfficeTable(table: Element, style: OwnStyle): boolean {
  return /(?:^|\s)Mso/.test(table.className) || style.raw.includes('mso-')
}

function lineOf(style: OwnStyle, fontPx: number | undefined): BlockContext['line'] {
  const own = style.get('line-height')
  if (/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(own))
    return { multiple: Number(own) }
  if (own.endsWith('%'))
    return { multiple: Number.parseFloat(own) / 100 }
  const pixels = cssPixels(own, fontPx ?? DEFAULT_FONT_PX)
  return pixels === undefined || pixels <= 0 ? undefined : { pixels }
}

/** 正在写的一段 */
interface OpenParagraph {
  readonly block: BlockContext
  readonly inlines: PasteInline[]
  /** 用到的最大字号（像素），换算行距与首行缩进用 */
  fontPx: number | undefined
  /** 最后一个字是可以并掉的空格 */
  trailingSpace: boolean
}

/** 一层内容：正文，或者一个单元格 */
class BlockWriter {
  readonly blocks: PasteBlock[] = []
  private open: OpenParagraph | undefined
  /** 已经写出过编号的列表项：后面的段落只缩进 */
  private readonly marked = new WeakSet<ListItem>()

  /** 并空白的文字：行首的、接在空格后面的去掉 */
  collapsed(data: string, context: TextContext, block: BlockContext): void {
    const text = data.replace(WHITE_SPACE, ' ')
    this.write(text.startsWith(' ') && this.open?.trailingSpace !== false ? text.slice(1) : text, context, block, text.endsWith(' '))
  }

  /** 原样的文字：里面没有换行 */
  exact(data: string, context: TextContext, block: BlockContext): void {
    this.write(data, context, block, false)
  }

  image(drawing: object, block: BlockContext): void {
    this.paragraph(block).inlines.push({ kind: 'image', drawing })
  }

  /** 换行：结束现在这一行；没有内容时是一个空行 */
  breakLine(block: BlockContext): void {
    this.paragraph(block)
    this.endParagraph()
  }

  rule(): void {
    this.endParagraph()
    this.blocks.push({ ...EMPTY_PARAGRAPH, style: RULE_STYLE })
  }

  /** 列表项里什么都没有：编号照样占一行 */
  emptyItem(block: BlockContext): void {
    if (block.item !== undefined && !this.marked.has(block.item))
      this.breakLine(block)
  }

  append(blocks: readonly PasteBlock[]): void {
    this.endParagraph()
    this.blocks.push(...blocks)
  }

  endParagraph(): void {
    const { open } = this
    if (open === undefined)
      return
    this.open = undefined
    const last = open.inlines.at(-1)
    if (open.trailingSpace && last?.kind === 'text')
      open.inlines.splice(-1, 1, ...(last.text === ' ' ? [] : [{ ...last, text: last.text.slice(0, -1) }]))
    // 只有空格的一段（Word、WPS 的空行是一个不间断空格）就是空段落
    const blank = open.inlines.every(inline => inline.kind === 'text' && inline.text.trim() === '')
    this.blocks.push({ kind: 'paragraph', inlines: blank ? [] : open.inlines, ...this.format(open, blank) })
  }

  private paragraph(block: BlockContext): OpenParagraph {
    this.open ??= { block, inlines: [], fontPx: undefined, trailingSpace: true }
    return this.open
  }

  private write(data: string, context: TextContext, block: BlockContext, trailingSpace: boolean): void {
    const text = data.replace(CONTROL, '')
    if (text === '')
      return
    const open = this.paragraph(block)
    open.trailingSpace = trailingSpace
    if (context.fontPx !== undefined && !context.script)
      open.fontPx = Math.max(open.fontPx ?? 0, context.fontPx)
    open.inlines.push({ kind: 'text', text: text.replace(NBSP, ' '), style: runStyle(context, block.heading !== undefined), link: context.link })
  }

  /** 段落的样式与编号 */
  private format({ block, fontPx = DEFAULT_FONT_PX }: OpenParagraph, blank: boolean): Pick<PasteParagraph, 'style' | 'bullet'> {
    const { item, line } = block
    let bullet: PasteParagraph['bullet']
    let indent = Math.min(MAX_INDENT, block.indent)
    let firstLine = cssPixels(block.firstLine, fontPx) ?? 0
    if (item !== undefined) {
      const first = !this.marked.has(item)
      this.marked.add(item)
      bullet = first ? item.bullet() : undefined
      indent = first ? 0 : LIST_INDENT * (item.level + 1)
      firstLine = 0
    }
    const heading = blank ? undefined : block.heading
    const multiple = line === undefined || heading !== undefined ? undefined : round('multiple' in line ? line.multiple : line.pixels / fontPx, 2)
    const style: IParagraphStyle = {
      ...(heading === undefined ? {} : { namedStyleType: heading }),
      ...(block.align === undefined || block.align === LEFT ? {} : { horizontalAlign: block.align }),
      ...(multiple === undefined || multiple < 0.5 || multiple > 5 ? {} : { lineSpacing: multiple }),
      ...(indent > 0 ? { indentStart: { v: round(indent, 1) } } : {}),
      ...(firstLine > 0 && firstLine <= MAX_INDENT ? { indentFirstLine: { v: round(firstLine, 1) } } : {}),
      ...(firstLine < 0 && -firstLine <= indent ? { hanging: { v: round(-firstLine, 1) } } : {}),
    }
    return { style: Object.keys(style).length === 0 ? undefined : style, bullet }
  }
}

/** 网页里没有浮动图片，用不上页边距 */
type HtmlOptions = Pick<PasteCleaning, 'contentWidth' | 'image' | 'intoCell'>

export interface HtmlReading extends PasteReading {
  /** 单元格里不能放，去掉了几张图片 */
  readonly cellImages: number
}

/** 正在读的内容最后落在哪里：正文；单元格；拆成文字的表格，它的内容随段落进正文 */
type Place = 'body' | 'cell' | 'taken-apart'

class HtmlReader {
  lostImages = 0
  cellImages = 0
  /** 要放进正文的图片，不论收不收 */
  readonly images: HTMLImageElement[] = []
  private readonly lists = new HtmlLists()
  private readonly options: HtmlOptions
  private writer = new BlockWriter()
  private place: Place

  constructor(options: HtmlOptions) {
    this.options = options
    this.place = options.intoCell() ? 'cell' : 'body'
  }

  read(root: Element, text: TextContext, block: BlockContext): readonly PasteBlock[] {
    const outer = this.writer
    this.writer = new BlockWriter()
    this.children(root, text, block)
    this.writer.endParagraph()
    const { blocks } = this.writer
    this.writer = outer
    return blocks
  }

  private children(parent: Element, text: TextContext, block: BlockContext): void {
    for (const node of parent.childNodes) {
      if (node.nodeType === Node.TEXT_NODE)
        this.text((node as Text).data, text, block)
      else if (node.nodeType === Node.ELEMENT_NODE)
        this.element(node as Element, text, block)
    }
  }

  private text(data: string, context: TextContext, block: BlockContext): void {
    if (context.spaces === 'collapse') {
      this.writer.collapsed(data, context, block)
      return
    }
    for (const [index, line] of data.split(/\r\n|[\r\n]/).entries()) {
      if (index > 0)
        this.writer.breakLine(block)
      if (context.spaces === 'lines')
        this.writer.collapsed(line, context, block)
      else
        this.writer.exact(line, context, block)
    }
  }

  private element(element: Element, text: TextContext, block: BlockContext): void {
    const name = element.localName
    const style = ownStyle(element)
    if (DROPPED.has(name) || isHidden(element, style) || /mso-list:\s*ignore|mso-element:\s*comment/i.test(style.raw))
      return
    if (name === 'br') {
      if (!element.classList.contains('Apple-interchange-newline'))
        this.writer.breakLine(block)
      return
    }
    if (name === 'hr') {
      this.writer.rule()
      return
    }
    if (name === 'img') {
      this.image(element as HTMLImageElement, text, block)
      return
    }
    const tabs = Number(/mso-tab-count:\s*(\d+)/i.exec(style.raw)?.[1] ?? 0)
    if (tabs > 0) {
      this.writer.exact('\t'.repeat(Math.min(tabs, 20)), text, block)
      return
    }
    const own = style.get('display')
    // 写明了随文字排的（导航里的 li 等）不另起一段；标题仍是标题
    const isBlock = BLOCK_DISPLAYS.has(own) || (BLOCKS.has(name) && (own !== 'inline' || HEADING_TAG.test(name)))
    const link = name === 'a' ? docLinkAddress(element.getAttribute('href')) ?? undefined : undefined
    // 表格的底色归它的格子（html-tables.ts），不是文字的底色
    const inner = textContextOf(element, style, text, { block: isBlock || name === 'table', link })
    if (name === 'table') {
      const outer = isOfficeTable(element, style) ? { ...block, align: undefined } : block
      this.table(element as HTMLTableElement, inner, { ...outer, ...this.paragraphFormat(element, style, inner, outer) })
      return
    }
    if (!isBlock) {
      this.children(element, inner, block)
      return
    }
    this.block(element, style, inner, block)
  }

  private block(element: Element, style: OwnStyle, text: TextContext, outer: BlockContext): void {
    this.writer.endParagraph()
    const name = element.localName
    let block: BlockContext = { ...outer, ...this.paragraphFormat(element, style, text, outer) }
    let marker = ''
    if (name === 'ol' || name === 'ul' || name === 'menu' || name === 'dir') {
      block = { ...block, list: this.lists.open(element, style, outer.list), item: undefined, indent: 0, firstLine: '' }
    }
    else if (name === 'li' && outer.list !== undefined) {
      block = { ...block, item: this.lists.item(outer.list, element, checkedOf(element)) }
    }
    else if (/mso-list:/i.test(style.raw)) {
      const item = this.lists.wordItem(style, markerOf(element))
      if (typeof item === 'string')
        marker = item
      else
        block = { ...block, item }
    }
    if (marker !== '')
      this.writer.exact(marker, text, block)
    this.children(element, text, block)
    if (name === 'li' && element.querySelector('ol, ul') === null)
      this.writer.emptyItem(block)
    this.writer.endParagraph()
  }

  private paragraphFormat(element: Element, style: OwnStyle, { fontPx }: TextContext, outer: BlockContext): Pick<BlockContext, 'heading' | 'align' | 'line' | 'firstLine' | 'indent'> {
    const align = alignOf(element, style)
    const margin = cssPixels(style.get('margin-left'), fontPx ?? DEFAULT_FONT_PX) ?? 0
    const firstLine = style.get('text-indent')
    return {
      heading: headingOf(element, style) ?? outer.heading,
      align: ALIGNS.has(align) ? ALIGNS.get(align) : outer.align,
      line: lineOf(style, fontPx) ?? outer.line,
      firstLine: inherits(firstLine) ? outer.firstLine : firstLine,
      indent: outer.indent + Math.max(0, margin),
    }
  }

  private table(element: HTMLTableElement, text: TextContext, block: BlockContext): void {
    const inCell: BlockContext = { ...PLAIN_BLOCK, align: block.align }
    if (element.caption !== null)
      this.writer.append(this.caption(element.caption, text, inCell))
    const table = readHtmlTable(element, this.options.contentWidth)
    // 只有一格：就是它的内容（从表格软件复制一格，剪贴板里也是一张表），底色不带进来
    const alone = table?.rows.length === 1 && table.rows[0]?.length === 1
    const outer = this.place
    // 单元格里、拆开的表格里再套着的表格都拆成文字，图片放不放看最外面的那一张
    if (outer === 'body')
      this.place = table === undefined || alone ? 'taken-apart' : 'cell'
    if (table === undefined) {
      this.writer.append(visibleRows(element).flatMap(({ cells }) => flattenPasteBlocks([{ kind: 'table', rows: [cells.map(cell => this.cell(cell, text, inCell))] }])))
    }
    else {
      // 底色只跟着放进正文的表格进来。别的都要拆成文字，不带底色：看不看得清由文字自己的颜色与底色定（html-style.ts）
      const kept = outer === 'body' && !alone
      const cells = kept ? table.rows : table.rows.map(row => row.map(({ element: cell, data }) => ({ element: cell, data: withoutBackground(data) })))
      const rows = cells.map(row => row.map(({ element: cell, data }) => cell === undefined ? [EMPTY_PARAGRAPH] : this.cell(cell, text, inCell, data.backgroundColor?.rgb ?? undefined)))
      this.writer.append(alone ? rows.flat(2) : [{ kind: 'table', rows, source: docTableSource(cells.map(row => row.map(({ data }) => data)), table.columns) }])
    }
    this.place = outer
  }

  /** 表名：在表格上面成一段，没写对齐时居中 */
  private caption(caption: HTMLTableCaptionElement, outerText: TextContext, outer: BlockContext): readonly PasteBlock[] {
    const style = ownStyle(caption)
    if (isHidden(caption, style))
      return []
    const text = textContextOf(caption, style, outerText, { block: true, link: undefined })
    return this.read(caption, text, { ...outer, ...this.paragraphFormat(caption, style, text, { ...outer, align: CENTER }) })
  }

  /** 一格的内容；background 是它跟着表格进来的底色 */
  private cell(cell: HTMLTableCellElement, outerText: TextContext, outer: BlockContext, background?: string): readonly PasteParagraph[] {
    let text = outerText
    let block = outer
    for (const element of [...aroundCell(cell), cell]) {
      const style = ownStyle(element)
      text = textContextOf(element, style, text, { block: true, link: undefined })
      block = { ...block, ...this.paragraphFormat(element, style, text, block) }
    }
    // 表头的格子，一路都没有写对齐时居中
    const align = block.align ?? (cell.localName === 'th' && alignOf(cell, ownStyle(cell)) === '' ? CENTER : undefined)
    const paragraphs = flattenPasteBlocks(this.read(cell, background === undefined ? text : onKeptBackground(text, background), { ...block, align }))
    return paragraphs.length === 0 ? [EMPTY_PARAGRAPH] : paragraphs
  }

  private image(element: HTMLImageElement, text: TextContext, block: BlockContext): void {
    const alt = element.getAttribute('alt') ?? ''
    if (EMOJI.test(alt) && alt.length <= 16) {
      this.writer.exact(alt, text, block)
      return
    }
    const style = ownStyle(element)
    const width = ownLength(element, style, 'width')
    const height = ownLength(element, style, 'height')
    const source = element.getAttribute('src')
    if ([width, height].some(side => side !== undefined && side <= 2) || isPlaceholderImage(source))
      return
    if (this.place === 'cell') {
      this.cellImages += 1
      return
    }
    this.images.push(element)
    const drawing = width !== undefined && height !== undefined ? this.options.image(source, { width, height }) : undefined
    if (drawing === undefined)
      this.lostImages += 1
    else
      this.writer.image(drawing, block)
  }
}

function withoutBackground({ backgroundColor: _lost, ...data }: ITableCell): ITableCell {
  return data
}

/** 任务列表的一项：第一个元素是复选框 */
function checkedOf(item: Element): boolean | undefined {
  const box = item.querySelector(':scope > input[type="checkbox"], :scope > label > input[type="checkbox"], :scope > p > input[type="checkbox"]')
  return box === null ? undefined : box.hasAttribute('checked')
}

/** Word、WPS 写在列表项开头的标记文字 */
function markerOf(paragraph: Element): string {
  return [...paragraph.querySelectorAll('[style*="mso-list"]')]
    .filter(element => /mso-list:\s*ignore/i.test(element.getAttribute('style') ?? ''))
    .map(element => element.textContent)
    .join('')
}

/** 只有一段普通文字：没有结尾，并进目标所在的那一段，段落的样式也用那一段的 */
function plainPhrase(blocks: readonly PasteBlock[]): PasteParagraph | undefined {
  const [only] = blocks
  if (blocks.length !== 1 || only?.kind !== 'paragraph' || only.bullet !== undefined)
    return undefined
  const { lineSpacing: _lineSpacing, ...rest } = only.style ?? {}
  return Object.keys(rest).length === 0 ? { kind: 'paragraph', inlines: only.inlines } : undefined
}

/** 转换时会放进正文的图片，不论收不收：不显示的、占位的、换成文字的、单元格里的都不算 */
export function imagesForBody(root: Element, intoCell: boolean): readonly HTMLImageElement[] {
  const reader = new HtmlReader({ contentWidth: 1, image: () => undefined, intoCell: () => intoCell })
  reader.read(root, PLAIN_TEXT_CONTEXT, PLAIN_BLOCK)
  return reader.images
}

export function readPasteHtml(html: string, options: HtmlOptions): HtmlReading {
  const { body } = new DOMParser().parseFromString(html, 'text/html')
  const reader = new HtmlReader(options)
  const blocks = reader.read(body, PLAIN_TEXT_CONTEXT, PLAIN_BLOCK)
  const phrase = plainPhrase(blocks)
  const { lostImages, cellImages } = reader
  return { content: phrase === undefined ? { blocks, open: false } : { blocks: [phrase], open: true }, lostImages, cellImages }
}
