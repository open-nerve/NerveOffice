// CSS 取值的换算（css-values.ts，M6-P4 S6 spec §4）：纯函数
import { describe, expect, it } from 'vitest'
import { cleanColor, cleanFontFamily, contrastBetween, cssPixels, isDark, pointsOf } from './css-values.ts'

describe('颜色', () => {
  it.each([
    ['#abc', '#aabbcc'],
    ['#A1B2C3', '#a1b2c3'],
    ['rgb(1, 2, 3)', '#010203'],
    ['rgb(1 2 3)', '#010203'],
    ['rgb(100%, 0%, 0%)', '#ff0000'],
    ['yellow', '#ffff00'],
    ['Red', '#ff0000'],
    // Word、WPS 的系统颜色
    ['windowtext', '#000000'],
    // 半透明的按白底算
    ['rgba(0, 0, 0, 0.5)', '#808080'],
    ['rgb(0 0 0 / 50%)', '#808080'],
    ['#00000080', '#7f7f7f'],
  ])('%s → %s', (value, expected) => {
    expect(cleanColor(value)).toBe(expected)
  })

  it.each(['transparent', 'rgba(1, 2, 3, 0)', '#12345600', 'inherit', 'currentcolor', 'var(--x)', 'oklch(0.5 0.1 100)', 'red;background:url(x)', '"><img>', '', undefined, null, 5, { rgb: 'red' }])('%j 认不出：当作没有写', (value) => {
    expect(cleanColor(value)).toBeUndefined()
  })

  it('半透明的按它下面的颜色算；下面的颜色对不透明的没有影响', () => {
    expect(cleanColor('rgba(255, 255, 255, 0.1)', '#0d1117')).toBe('#25292e')
    expect(cleanColor('rgba(255, 255, 255, 0.1)')).toBe('#ffffff')
    expect(cleanColor('#abc', '#0d1117')).toBe('#aabbcc')
  })

  it.each([['#ffffff', 1], ['#000000', 21], ['#cccccc', 1.61], ['#c586c0', 2.79], ['#1f4e79', 8.66]])('%s 与白底的对比度是 %d，两边换过来一样', (color, expected) => {
    expect(contrastBetween(color, '#ffffff')).toBeCloseTo(expected, 1)
    expect(contrastBetween('#ffffff', color)).toBe(contrastBetween(color, '#ffffff'))
  })

  it('深色：白字在上面看得清', () => {
    expect(['#000000', '#1f4e79', '#767676', '#777777', '#ffa500', '#ffffff'].map(isDark)).toEqual([true, true, true, false, false, false])
  })
})

describe('字体', () => {
  it.each([
    ['宋体', '宋体'],
    ['"Times New Roman", serif', 'Times New Roman'],
    ['\'Microsoft YaHei\'', 'Microsoft YaHei'],
    // 系统字体的代称不是字体名，取后面第一个真的
    ['-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif', 'Segoe UI'],
    ['方正小标宋_GBK', '方正小标宋_GBK'],
    ['Arial, 宋体', 'Arial'],
  ])('%s → %s', (value, expected) => {
    expect(cleanFontFamily(value)).toBe(expected)
  })

  it.each(['sans-serif', 'inherit', 'var(--font)', '+mn-ea', 'a"onload="x', '<b>', '', undefined, 3])('%j：没有能用的', (value) => {
    expect(cleanFontFamily(value)).toBeUndefined()
  })
})

describe('长度', () => {
  it.each([
    ['12px', 12],
    ['21.0000pt', 28],
    ['2em', 32],
    ['150%', 24],
    ['1in', 96],
    ['2.54cm', 96],
    ['25.4mm', 96],
    ['1rem', 16],
    ['-18pt', -24],
    ['.5em', 8],
    ['0', 0],
  ])('%s 按 16 像素的字号是 %d 像素', (value, expected) => {
    expect(cssPixels(value, 16)).toBeCloseTo(expected, 6)
  })

  it.each(['', 'auto', 'normal', '5', 'calc(1px + 2px)', '1vw', 'x12px'])('%j 换不出来', (value) => {
    expect(cssPixels(value, 16)).toBeUndefined()
  })

  it('像素换成磅取到半磅：五号字是 10.5', () => {
    expect([14, 16, 13, 28].map(pointsOf)).toEqual([10.5, 12, 10, 21])
  })
})
