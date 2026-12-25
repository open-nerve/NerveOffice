// 网页元素的样式（M6-P4 S6 spec §5）：只看标签与元素自己的 style 属性，不解析样式表。浏览器复制时已经把算好的样式写进 style；Word、WPS 的样式表里
// 与内容有关的（标题、编号）另从类名与 mso- 开头的写法认。mso- 的写法浏览器不认、不在 element.style 里，从属性的原文取
import type { ITextStyle } from '@univerjs/core'
import { cleanColor, cleanFontFamily, cssPixels, pointsOf } from './css-values.ts'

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

export function ownStyle(element: Element): OwnStyle {
  const raw = element.getAttribute('style')
  if (raw === null || !('style' in element))
    return NO_STYLE
  const { style } = element as HTMLElement
  return { raw, get: property => style.getPropertyValue(property).trim().toLowerCase(), fontFamily: style.fontFamily }
}

/** 这个元素连同里面的都不显示 */
export function isHidden(element: Element, style: OwnStyle): boolean {
  return element.hasAttribute('hidden') || style.get('display') === 'none' || /mso-hide:\s*all/i.test(style.raw)
}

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
}

export const PLAIN_TEXT_CONTEXT: TextContext = { style: {}, fontPx: undefined, link: undefined, spaces: 'collapse', script: false }

/** 没有写字号时按它算 em 与行距：文档默认的 11 磅 */
export const DEFAULT_FONT_PX = 11 * 96 / 72

const BOLD_TAGS: ReadonlySet<string> = new Set(['b', 'strong', 'th'])
const ITALIC_TAGS: ReadonlySet<string> = new Set(['i', 'em', 'cite', 'dfn', 'var', 'address'])
const UNDERLINE_TAGS: ReadonlySet<string> = new Set(['u', 'ins'])
const STRIKE_TAGS: ReadonlySet<string> = new Set(['s', 'strike', 'del'])
const MARK_COLOR = '#ffff00'
const BLACK = '#000000'
const WHITE = '#ffffff'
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

/** 在外层的上下文上换掉这个元素自己写的；block 为真时背景色不算文字的底色 */
export function textContextOf(element: Element, style: OwnStyle, outer: TextContext, { block, link }: { readonly block: boolean, readonly link: string | undefined }): TextContext {
  const name = element.localName
  const text: ITextStyle = { ...outer.style }
  // 粗细与斜体按写明的样式，没写才看标签：Google 文档用 font-weight 为 normal 的 b 包住全部内容
  const weight = style.get('font-weight')
  if (weight === '' ? BOLD_TAGS.has(name) : weight === 'bold' || weight === 'bolder' || Number(weight) >= 600)
    text.bl = 1
  else if (weight === 'normal' || weight === 'lighter' || Number(weight) > 0)
    delete text.bl
  const slant = style.get('font-style')
  if (slant === '' ? ITALIC_TAGS.has(name) : slant !== 'normal')
    text.it = 1
  else if (slant === 'normal')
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
  const color = cleanColor(style.get('color') || (name === 'font' ? element.getAttribute('color') : ''))
  if (color === BLACK)
    delete text.cl
  else if (color !== undefined)
    text.cl = { rgb: color }
  const background = style.get('background-color')
  const highlight = cleanColor(background)
  if (!block && (highlight === WHITE || background === 'transparent'))
    delete text.bg
  else if (!block && highlight !== undefined)
    text.bg = { rgb: highlight }
  else if (name === 'mark')
    text.bg = { rgb: MARK_COLOR }
  const script = outer.script || text.va !== undefined
  return {
    style: text,
    fontPx: script ? outer.fontPx : fontPxOf(element, style, outer.fontPx),
    link: link ?? outer.link,
    spaces: spacesOf(name, style, outer.spaces),
    script,
  }
}

function spacesOf(name: string, style: OwnStyle, outer: TextContext['spaces']): TextContext['spaces'] {
  const own = style.get('white-space') || style.get('white-space-collapse')
  if (own === '')
    return name === 'pre' ? 'keep' : outer
  if (own === 'pre-line' || own === 'preserve-breaks')
    return 'lines'
  return own.startsWith('pre') || own === 'break-spaces' ? 'keep' : 'collapse'
}

/** 写进文档的样式：标题的字号与粗细归标题自己的样式，链接的颜色与下划线归链接自己的 */
export function runStyle({ style, fontPx, link, script }: TextContext, heading: boolean): ITextStyle {
  const { bl, ul, cl, ...rest } = style
  return {
    ...rest,
    ...(bl === undefined || heading ? {} : { bl }),
    ...(ul === undefined || link !== undefined ? {} : { ul }),
    ...(cl === undefined || link !== undefined ? {} : { cl }),
    ...(fontPx === undefined || heading || script ? {} : { fs: pointsOf(fontPx) }),
  }
}
