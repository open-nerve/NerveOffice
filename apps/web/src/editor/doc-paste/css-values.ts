// CSS 的取值换成 SDK 的（M6-P4 S6 spec §4）：颜色、字体、长度。网页给的与本平台片段里的都经过它，写进文档的只有认识的写法；
// 纯函数，认不出的一律为 undefined、由调用方当作没有写
import { namedColor } from '../internal-api/common.ts'

/** 96 像素是 72 磅 */
const PX_PER_PT = 96 / 72
const HEX = /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/
const RGB = /^rgba?\(\s*([\d.]+%?)[\s,]+([\d.]+%?)[\s,]+([\d.]+%?)(?:[\s,/]+([\d.]+%?))?\s*\)$/
export const WHITE = '#ffffff'
/** Word 与 WPS 的边框、文字常写这个系统颜色 */
const WINDOW_TEXT = 'windowtext'

function hexChannels(text: string): readonly number[] | undefined {
  if (!HEX.test(text))
    return undefined
  const digits = text.slice(1)
  const pairs = digits.length <= 4 ? Array.from(digits, digit => digit + digit) : digits.match(/../g) ?? []
  const [red = 0, green = 0, blue = 0, alpha = 255] = pairs.map(pair => Number.parseInt(pair, 16))
  return [red, green, blue, alpha / 255]
}

function rgbChannels(text: string): readonly number[] | undefined {
  const match = RGB.exec(text)
  if (match === null)
    return undefined
  const channel = (value: string | undefined): number => value?.endsWith('%') === true ? Number.parseFloat(value) * 2.55 : Number(value)
  const alpha = match[4]
  return [channel(match[1]), channel(match[2]), channel(match[3]), alpha === undefined ? 1 : alpha.endsWith('%') ? Number.parseFloat(alpha) / 100 : Number(alpha)]
}

/**
 * 颜色换成 #rrggbb：半透明的按它下面的颜色（默认白底）算成不透明的；全透明的、认不出的（var()、oklch()、inherit 等）为 undefined。
 * SDK 的 ColorKit 遇到认不出的 rgb() 写法会抛错，写进文档的颜色都要先经过这里
 */
export function cleanColor(value: unknown, under: string = WHITE): string | undefined {
  if (typeof value !== 'string')
    return undefined
  const text = value.trim().toLowerCase()
  if (text === WINDOW_TEXT)
    return '#000000'
  const channels = hexChannels(text) ?? rgbChannels(text)
  if (channels === undefined)
    return /^[a-z]+$/.test(text) && text !== 'transparent' ? namedColor(text) : undefined
  if (channels.some(channel => !Number.isFinite(channel)))
    return undefined
  const alpha = Math.min(1, channels[3] ?? 1)
  if (alpha <= 0)
    return undefined
  const below = hexChannels(under) ?? []
  const mixed = channels.slice(0, 3).map((channel, index) => {
    const base = below[index] ?? 255
    return Math.round(base - alpha * (base - Math.min(255, channel)))
  })
  return `#${mixed.map(channel => channel.toString(16).padStart(2, '0')).join('')}`
}

/** 文字的颜色与它下面的底色的对比度至少要这么多，否则看不清 */
export const LEGIBLE = 2

function luminance(color: string): number {
  const [red = 0, green = 0, blue = 0] = (hexChannels(color) ?? []).map((channel) => {
    const value = channel / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}

/** 两个 #rrggbb 颜色的对比度（WCAG 的算法）：同色是 1，黑与白是 21 */
export function contrastBetween(one: string, other: string): number {
  const [a, b] = [luminance(one) + 0.05, luminance(other) + 0.05]
  return Math.max(a, b) / Math.min(a, b)
}

/** 与白底的对比度到这么多的底色算深色（白字在上面看得清） */
export function isDark(background: string): boolean {
  return contrastBetween(background, WHITE) >= 4.5
}

/** 不是字体名：CSS 的通用字体与系统字体的代称 */
const GENERIC_FONTS: ReadonlySet<string> = new Set([
  'serif',
  'sans-serif',
  'monospace',
  'cursive',
  'fantasy',
  'math',
  'emoji',
  'fangsong',
  'system-ui',
  'ui-serif',
  'ui-sans-serif',
  'ui-monospace',
  'ui-rounded',
  '-apple-system',
  'blinkmacsystemfont',
  'inherit',
  'initial',
  'unset',
  'revert',
  'revert-layer',
])
/** 字体名：字母、数字（含中文）开头，不含引号、尖括号与 CSS 的符号；var(--x) 这样的函数不算 */
const FONT_NAME = /^(?![a-z-]+\()[\p{L}\p{N}][\p{L}\p{N}\p{M} ._()-]{0,63}$/iu

/** 一串字体里第一个真的字体名，去掉引号 */
export function cleanFontFamily(value: unknown): string | undefined {
  if (typeof value !== 'string')
    return undefined
  return value.split(',')
    .map(name => name.trim().replace(/^(["'])(.*)\1$/, '$2').trim())
    .find(name => FONT_NAME.test(name) && !GENERIC_FONTS.has(name.toLowerCase()))
}

/** 长度换成像素；em 与百分比按 fontPx 算。没有单位的数字只认 0 */
export function cssPixels(value: string, fontPx: number): number | undefined {
  const match = /^(-?(?:\d+(?:\.\d*)?|\.\d+)(?:e-?\d+)?)(px|pt|pc|in|cm|mm|q|em|rem|%)?$/i.exec(value.trim())
  if (match === null)
    return undefined
  const amount = Number(match[1])
  switch (match[2]?.toLowerCase()) {
    case undefined: return amount === 0 ? 0 : undefined
    case 'px': return amount
    case 'pt': return amount * PX_PER_PT
    case 'pc': return amount * 16
    case 'in': return amount * 96
    case 'cm': return amount * 96 / 2.54
    case 'mm': return amount * 96 / 25.4
    case 'q': return amount * 96 / 101.6
    case 'rem': return amount * 16
    case '%': return amount * fontPx / 100
    default: return amount * fontPx
  }
}

/** 像素换成磅，取到半磅（五号字是 10.5 磅） */
export function pointsOf(pixels: number): number {
  return Math.round(pixels / PX_PER_PT * 2) / 2
}

export function pixelsOf(points: number): number {
  return points * PX_PER_PT
}
