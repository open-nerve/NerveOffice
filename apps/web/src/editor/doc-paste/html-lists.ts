// 网页里的列表（M6-P4 S6 spec §5）：每一项给出 SDK 的编号（种类、列表的 id、层级、必要时的起始编号）。两种来源：
// - ol、ul、li：层级按嵌套；中间隔着正文又接着编号的（后一个 ol 的 start 正好接上），用同一个列表接着编；
// - Word、WPS 的段落：style 里的 mso-list:l0 level2 lfo1。层级取 level，同一个 l、lfo 是同一个列表；编号的写法从标记文字看
//   （网页里只有显示出来的“1.”“l”“§”，编号的定义在样式表里）。
// 起始编号（startNumber）只在接不上时写：SDK 在带着它的一项后面按回车，会把它一起抄给下一项，编号重复
import type { IBullet } from '@univerjs/core'
import type { Numbering } from '../internal-api/common.ts'
import type { OwnStyle } from './html-style.ts'
import { orderedListType, PASTE_LIST_TYPES } from '../internal-api/common.ts'

/** SDK 预设的编号有 9 级 */
const MAX_LEVEL = 8

/** 一项：编号只给它的第一段，后面的段落缩进到文字的位置 */
export interface ListItem {
  readonly level: number
  /** 第一段的编号，取一次算一项；没有编号的列表（list-style: none）为 undefined */
  readonly bullet: () => IBullet | undefined
}

/** 一个列表编到了哪里：与 SDK 排版时数的一样，每一级各数各的，回到上一级之后下面几级从头数；还没有项的上一级当成已经有一项 */
class ListNumbers {
  readonly id = crypto.randomUUID().slice(0, 8)
  /** 每一级上一项的编号的写法：分辨 i. 是字母还是罗马数字 */
  readonly glyphs: Numbering['glyph'][] = []
  private readonly counts: number[] = []

  /** 这一级的下一项不写起始编号时会编成几 */
  next(level: number): number {
    return (this.counts[level] ?? 0) + 1
  }

  /** 数进一项；number 省略时接着编 */
  take(level: number, listType: string, number = this.next(level)): IBullet {
    const restarts = number !== this.next(level)
    this.counts.length = Math.min(this.counts.length, level + 1)
    this.glyphs.length = Math.min(this.glyphs.length, level + 1)
    for (let upper = 0; upper < level; upper += 1)
      this.counts[upper] ??= 1
    this.counts[level] = number
    return { listType, listId: this.id, nestingLevel: level, ...(restarts ? { startNumber: number - 1 } : {}) }
  }
}

/** ol、ul 的一层 */
export interface ListLevel {
  readonly numbers: ListNumbers
  readonly level: number
  readonly listType: string
  readonly ordered: boolean
  readonly marked: boolean
  /** 下一项的编号 */
  next: number
}

const DECIMAL: Numbering = { glyph: 'decimal', suffix: '.', outline: false }
const TYPE_GLYPHS: ReadonlyMap<string, Numbering['glyph']> = new Map(Object.entries({ 'a': 'lower-alpha', 'A': 'upper-alpha', 'i': 'lower-roman', 'I': 'upper-roman', 'lower-alpha': 'lower-alpha', 'lower-latin': 'lower-alpha', 'upper-alpha': 'upper-alpha', 'upper-latin': 'upper-alpha', 'lower-roman': 'lower-roman', 'upper-roman': 'upper-roman' }))

/** 属性里的非负整数 */
function numberAttribute(element: Element, name: string): number | undefined {
  const value = Number.parseInt(element.getAttribute(name) ?? '', 10)
  return Number.isInteger(value) && value >= 0 && value < 100_000 ? value : undefined
}

export class HtmlLists {
  /** 上一个不在别的列表里的 ol：后面的 ol 接得上时接着编 */
  private last: ListNumbers | undefined
  private readonly word = new Map<string, ListNumbers>()

  /** 进入一个 ol 或 ul */
  open(element: Element, style: OwnStyle, outer: ListLevel | undefined): ListLevel {
    const ordered = element.localName === 'ol'
    const level = outer === undefined ? 0 : Math.min(MAX_LEVEL, outer.level + 1)
    const next = (ordered ? numberAttribute(element, 'start') : undefined) ?? 1
    const marker = style.get('list-style-type') || (style.get('list-style').split(' ')[0] ?? '')
    const glyph = TYPE_GLYPHS.get(marker) ?? TYPE_GLYPHS.get(element.getAttribute('type') ?? '')
    const continued = outer === undefined && ordered && next > 1 && this.last?.next(0) === next ? this.last : undefined
    const numbers = outer?.numbers ?? continued ?? new ListNumbers()
    if (outer === undefined && ordered)
      this.last = numbers
    return {
      numbers,
      level,
      // 没写或写成十进制的，各级用默认的那一种（1. a. i.）
      listType: ordered ? orderedListType(glyph === undefined ? DECIMAL : { ...DECIMAL, glyph }, glyph === undefined ? 0 : level) : PASTE_LIST_TYPES.bullet,
      ordered,
      marked: marker !== 'none',
      next,
    }
  }

  /** ol、ul 里的一个 li；checked 是任务列表的勾选 */
  item(list: ListLevel, element: Element, checked: boolean | undefined): ListItem {
    const value = numberAttribute(element, 'value')
    return {
      level: list.level,
      bullet: () => {
        if (!list.marked && checked === undefined)
          return undefined
        const number = value ?? list.next
        list.next = number + 1
        if (checked !== undefined)
          return list.numbers.take(list.level, checked ? PASTE_LIST_TYPES.checked : PASTE_LIST_TYPES.unchecked)
        return list.numbers.take(list.level, list.listType, list.ordered ? number : undefined)
      },
    }
  }

  /** Word、WPS 的一段：不是列表时为 undefined；编号的写法 SDK 没有时（一、（一）①），交回标记文字，由调用方当正文留下 */
  wordItem(style: OwnStyle, marker: string): ListItem | string | undefined {
    const match = /mso-list:\s*(l\d+)\s+level(\d+)\s+(lfo\d+)/i.exec(style.raw)
    if (match === null)
      return undefined
    const level = Math.min(MAX_LEVEL, Math.max(1, Number(match[2])) - 1)
    const key = `${match[1]} ${match[3]}`.toLowerCase()
    const numbers = this.word.get(key) ?? new ListNumbers()
    this.word.set(key, numbers)
    const text = marker.replace(/\s+/g, '')
    const read = readMarker(text, numbers.glyphs[level])
    if (read === undefined)
      return text
    return {
      level,
      bullet: () => {
        if (read === 'symbol')
          return numbers.take(level, PASTE_LIST_TYPES.bullet)
        const bullet = numbers.take(level, orderedListType(read.numbering, level), read.value)
        numbers.glyphs[level] = read.numbering.glyph
        return bullet
      },
    }
  }
}

type Marker = 'symbol' | { readonly numbering: Numbering, readonly value: number }

const ROMAN: Readonly<Record<string, number>> = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 }

function romanValue(text: string): number {
  return Array.from(text.toLowerCase(), char => ROMAN[char] ?? 0)
    .reduce((total, value, index, all) => total + (value < (all[index + 1] ?? 0) ? -value : value), 0)
}

/**
 * Word、WPS 显示出来的标记（去掉空白）：编号的写法与数字；符号（·、§、o，或 Wingdings 字体里的 l、n、Ø 等单个字符）是项目符号；
 * SDK 没有的编号（中文数字、带圈数字、“第一章”）为 undefined
 */
function readMarker(marker: string, previous: Numbering['glyph'] | undefined): Marker | undefined {
  const outline = /^\d+(?:\.\d+)*\.(\d+)\.?$/.exec(marker)
  if (outline !== null)
    return { numbering: { glyph: 'decimal', suffix: '.', outline: true }, value: Number(outline[1]) }
  const [, body = '', end] = /^[（(]?(\d+|[a-z]+)([.．、)）])?$/i.exec(marker) ?? []
  const suffix = end === ')' || end === '）' ? ')' as const : '.' as const
  if (/^\d+$/.test(body))
    return { numbering: { glyph: 'decimal', suffix, outline: false }, value: Number(body) }
  if (body === '' || end === undefined)
    return Array.from(marker).length <= 1 && !/[\p{Script=Han}\p{No}]/u.test(marker) ? 'symbol' : undefined
  const upper = body === body.toUpperCase()
  if (/^[ivxlcdm]+$/i.test(body) && (body.length > 1 || previous?.endsWith('roman') === true || (previous === undefined && /^i$/i.test(body))))
    return { numbering: { glyph: upper ? 'upper-roman' : 'lower-roman', suffix, outline: false }, value: romanValue(body) }
  return body.length === 1
    ? { numbering: { glyph: upper ? 'upper-alpha' : 'lower-alpha', suffix, outline: false }, value: body.toLowerCase().charCodeAt(0) - 96 }
    : undefined
}
