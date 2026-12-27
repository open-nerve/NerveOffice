// 网页元素的样式（M6-P4 S6 spec §5）：只看标签与元素自己的 style 属性，不解析样式表。浏览器复制时已经把算好的样式写进 style；Word、WPS 的样式表里
// 与内容有关的（标题、编号）另从类名与 mso- 开头的写法认。mso- 的写法浏览器不认、不在 element.style 里，从属性的原文取
import type { ITextStyle } from '@univerjs/core'
import { cleanColor, cleanFontFamily, contrastBetween, cssPixels, isDark, LEGIBLE, pointsOf, WHITE } from './css-values.ts'

/** 一个元素自己写的样式 */
export interface OwnStyle {
  /** style 属性的原文 */
  readonly raw: string
  /** 一项 CSS 的取值（小写、去掉首尾空白），没有时为空串 */
  readonly get: (property: string) => string
  /** 字体，保留大小写 */
  readonly fontFamily: string
}

const NO_STYLE: OwnStyle = { raw: '', get: () => '', fontFamily: '' }
/** 离开网页就算不出来的（var()，Safari 复制时原样留下），或者写明退回浏览器自己的样式的（revert）：当作没有写，看标签 */
const UNKNOWN_VALUE = /\bvar\(|^revert(?:-layer)?$/

export function ownStyle(element: Element): OwnStyle {
  const raw = element.getAttribute('style')
  if (raw === null || !('style' in element))
    return NO_STYLE
  const { style } = element as HTMLElement
  const get = (property: string): string => {
    const value = style.getPropertyValue(property).trim().toLowerCase()
    return UNKNOWN_VALUE.test(value) ? '' : value
  }
  return { raw, get, fontFamily: style.fontFamily }
}

/** 这一项沿用外层：没有写，或者写明 inherit、unset。网页的样式表常写 font: inherit，浏览器复制时照样带过来 */
export function inherits(value: string): boolean {
  return value === '' || value === 'inherit' || value === 'unset'
}

/** 没有写字号时按它算 em 与行距：文档默认的 11 磅 */
export const DEFAULT_FONT_PX = 11 * 96 / 72

/** 这个元素连同里面的都不显示 */
export function isHidden(element: Element, style: OwnStyle): boolean {
  return element.hasAttribute('hidden') || style.get('display') === 'none' || /mso-hide:\s*all/i.test(style.raw)
}

/** 元素写明的宽或高（像素）：先看 style，再看属性（没有单位的是像素），最后是 SDK 复制图片时自己的写法。百分比、auto 与没写的为 undefined */
export function ownLength(element: Element, style: OwnStyle, name: 'width' | 'height'): number | undefined {
  return [style.get(name), element.getAttribute(name) ?? '', element.getAttribute(`data-doc-transform-${name}`) ?? '']
    .map(value => value.trim())
    .filter(value => !value.endsWith('%'))
    .map(value => cssPixels(/^\d+(?:\.\d+)?$/.test(value) ? `${value}px` : value, DEFAULT_FONT_PX))
    .find(pixels => pixels !== undefined && pixels >= 0)
}

/** 能写 bgcolor 属性的元素 */
const BGCOLOR_TAGS: ReadonlySet<string> = new Set(['table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th'])

/** 元素自己写的底色，CSS 的原文；没有写时为空串 */
export function ownBackground(element: Element, style: OwnStyle): string {
  return style.get('background-color') || (BGCOLOR_TAGS.has(element.localName) ? element.getAttribute('bgcolor') ?? '' : '')
}

/**
 * 文字颜色与白底的对比度至少要这么多才写进文档：块的底色不带进来，深色网页上的白字、浅灰字贴过来会看不清。
 * plain 只挡几乎是白色的；lostDark 用在深色底的块里
 */
const CONTRAST = { plain: 1.2, lostDark: LEGIBLE } as const

/** 文字的上下文：从外层元素往里传，每一层换掉自己写了的 */
export interface TextContext {
  /** 不含字号 */
  readonly style: ITextStyle
  /** 字号（像素）；没有写过时为 undefined，用文档默认的 */
  readonly fontPx: number | undefined
  /** 链接的规范地址 */
  readonly link: string | undefined
  /** 空白：并成一个、并成一个但留住换行（pre-line）、原样（pre、pre-wrap） */
  readonly spaces: 'collapse' | 'lines' | 'keep'
  /** 在上下标里：字号由 SDK 缩小，不再叠加 */
  readonly script: boolean
  /** 文字颜色与白底的对比度低于它时不写颜色（CONTRAST） */
  readonly contrast: number
  /** 所在的单元格跟着表格进来的底色：文字的颜色照原样，里面的块另有的底色写成文字的底色 */
  readonly cell: string | undefined
}

export const PLAIN_TEXT_CONTEXT: TextContext = { style: {}, fontPx: undefined, link: undefined, spaces: 'collapse', script: false, contrast: CONTRAST.plain, cell: undefined }

/** 底色跟着表格进来的单元格里 */
export function onKeptBackground(context: TextContext, cell: string): TextContext {
  return { ...context, cell }
}

const BOLD_TAGS: ReadonlySet<string> = new Set(['b', 'strong', 'th'])
const ITALIC_TAGS: ReadonlySet<string> = new Set(['i', 'em', 'cite', 'dfn', 'var', 'address'])
const UNDERLINE_TAGS: ReadonlySet<string> = new Set(['u', 'ins'])
const STRIKE_TAGS: ReadonlySet<string> = new Set(['s', 'strike', 'del'])
const MARK_COLOR = '#ffff00'
const BLACK = '#000000'
/** SDK 的 BaselineOffset */
const SUBSCRIPT = 2
const SUPERSCRIPT = 3
/** font 标签的 size 1～7（像素） */
const FONT_SIZES = [10, 13, 16, 18, 24, 32, 48] as const
const FONT_KEYWORDS: Readonly<Record<string, number>> = { 'xx-small': 9, 'x-small': 10, 'small': 13, 'medium': 16, 'large': 18, 'x-large': 24, 'xx-large': 32 }

function fontPxOf(element: Element, style: OwnStyle, inherited: number | undefined): number | undefined {
  const own = style.get('font-size')
  const pixels = own === ''
    ? element.localName === 'font' ? FONT_SIZES[Number(element.getAttribute('size')) - 1] : undefined
    : FONT_KEYWORDS[own] ?? cssPixels(own, inherited ?? DEFAULT_FONT_PX)
  return pixels !== undefined && pixels >= 2 && pixels <= 500 ? pixels : inherited
}

/** 在外层的上下文上换掉这个元素自己写的；block 为真时背景色不算文字的底色，除非落在留着底色的单元格里 */
export function textContextOf(element: Element, style: OwnStyle, outer: TextContext, { block, link }: { readonly block: boolean, readonly link: string | undefined }): TextContext {
  const name = element.localName
  const text: ITextStyle = { ...outer.style }
  // 粗细与斜体按写明的样式，没写才看标签：Google 文档用 font-weight 为 normal 的 b 包住全部内容；写明 inherit 的沿用外层
  const weight = style.get('font-weight')
  if (weight === '' ? BOLD_TAGS.has(name) : weight === 'bold' || weight === 'bolder' || Number(weight) >= 600)
    text.bl = 1
  else if (weight === 'normal' || weight === 'initial' || weight === 'lighter' || Number(weight) > 0)
    delete text.bl
  const slant = style.get('font-style')
  if (slant === '' ? ITALIC_TAGS.has(name) : slant === 'italic' || slant.startsWith('oblique'))
    text.it = 1
  else if (slant === 'normal' || slant === 'initial')
    delete text.it
  // 画线不继承、里层也取消不了外层的，只加不减
  const lines = style.get('text-decoration-line') || style.get('text-decoration')
  if (UNDERLINE_TAGS.has(name) || lines.includes('underline'))
    text.ul = { s: 1 }
  if (STRIKE_TAGS.has(name) || lines.includes('line-through'))
    text.st = { s: 1 }
  const raised = style.get('vertical-align')
  if (name === 'sup' || raised === 'super')
    text.va = SUPERSCRIPT
  else if (name === 'sub' || raised === 'sub')
    text.va = SUBSCRIPT
  const family = cleanFontFamily(style.fontFamily || (name === 'font' ? element.getAttribute('face') : ''))
  if (family !== undefined)
    text.ff = family
  const color = cleanColor(style.get('color') || (name === 'font' ? element.getAttribute('color') : ''), outer.cell)
  if (color === BLACK)
    delete text.cl
  else if (color !== undefined)
    text.cl = { rgb: color }
  // 透明的与认不出的不动：底色不继承，透出来的就是外层写下的那一层
  const background = ownBackground(element, style)
  const highlight = cleanColor(background, outer.cell)
  const onText = !block || outer.cell !== undefined
  if (onText && highlight === (outer.cell ?? WHITE))
    delete text.bg
  else if (onText && highlight !== undefined)
    text.bg = { rgb: highlight }
  else if (background === '' && name === 'mark')
    text.bg = { rgb: MARK_COLOR }
  const script = outer.script || text.va !== undefined
  return {
    style: text,
    fontPx: script ? outer.fontPx : fontPxOf(element, style, outer.fontPx),
    link: link ?? outer.link,
    spaces: spacesOf(name, style, outer.spaces),
    script,
    contrast: !block || highlight === undefined ? outer.contrast : isDark(highlight) ? CONTRAST.lostDark : CONTRAST.plain,
    cell: outer.cell,
  }
}

function spacesOf(name: string, style: OwnStyle, outer: TextContext['spaces']): TextContext['spaces'] {
  const own = style.get('white-space') || style.get('white-space-collapse')
  if (inherits(own))
    return own === '' && name === 'pre' ? 'keep' : outer
  if (own === 'pre-line' || own === 'preserve-breaks')
    return 'lines'
  return own.startsWith('pre') || own === 'break-spaces' ? 'keep' : 'collapse'
}

/** 文字自己的底色留不留：链接的字总是它自己的蓝色，只留浅的（做成按钮的链接是深底白字）；别的字与底色太接近、底色又深时不留 */
function keepsHighlight(highlight: string, color: string, link: string | undefined): boolean {
  return link === undefined ? !isDark(highlight) || contrastBetween(color, highlight) >= LEGIBLE : contrastBetween(highlight, WHITE) < LEGIBLE
}

/** 写进文档的样式：标题的字号与粗细归标题自己的样式，链接的颜色与下划线归链接自己的；看不清的颜色不要（浅色的底留着，字用默认的黑色） */
export function runStyle({ style, fontPx, link, script, contrast, cell }: TextContext, heading: boolean): ITextStyle {
  const { bl, ul, cl, bg, ...rest } = style
  const color = cl?.rgb ?? BLACK
  const highlight = bg?.rgb ?? undefined
  const kept = highlight !== undefined && keepsHighlight(highlight, color, link)
  const below = kept ? highlight : cell
  const legible = below === undefined ? contrastBetween(color, WHITE) >= contrast : isDark(below) || contrastBetween(color, below) >= LEGIBLE
  return {
    ...rest,
    ...(kept ? { bg } : {}),
    ...(bl === undefined || heading ? {} : { bl }),
    ...(ul === undefined || link !== undefined ? {} : { ul }),
    ...(cl === undefined || link !== undefined || !legible ? {} : { cl }),
    ...(fontPx === undefined || heading || script ? {} : { fs: pointsOf(fontPx) }),
  }
}
