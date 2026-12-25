// 粘贴清洗用到的 SDK 取值（paste-values.ts，M6-P4 S6 spec §4、§5）：核对 core 预设的编号与颜色名
import type { IDocumentData } from '@univerjs/core'
import { PRESET_LIST_TYPE } from '@univerjs/core'
import { expect, it } from 'vitest'
import { namedColor, orderedListType, PASTE_LIST_TYPES, pasteListType } from './paste-values.ts'

it('有名字的颜色；不是颜色的不认', () => {
  expect(['yellow', 'rebeccapurple', 'inherit', 'currentcolor', 'abc'].map(namedColor)).toEqual(['#ffff00', '#663399', undefined, undefined, undefined])
})

it('列表用的几种都在预设里', () => {
  for (const type of Object.values(PASTE_LIST_TYPES))
    expect(PRESET_LIST_TYPE).toHaveProperty(type)
})

it('有序列表：预设里这一级正好这样写的一种；没有的用默认的', () => {
  const dot = { suffix: '.', outline: false } as const
  expect(orderedListType({ glyph: 'decimal', ...dot }, 0)).toBe('ORDER_LIST')
  expect(orderedListType({ glyph: 'lower-alpha', ...dot }, 1)).toBe('ORDER_LIST')
  expect(orderedListType({ glyph: 'lower-alpha', ...dot }, 0)).toBe('ORDER_LIST_QUICK_3')
  expect(orderedListType({ glyph: 'upper-alpha', ...dot }, 0)).toBe('ORDER_LIST_3')
  expect(orderedListType({ glyph: 'decimal', suffix: ')', outline: false }, 0)).toBe('ORDER_LIST_1')
  expect(orderedListType({ glyph: 'decimal', suffix: '.', outline: true }, 1)).toBe('ORDER_LIST_2')
  expect(orderedListType({ glyph: 'upper-roman', ...dot }, 0)).toBe('ORDER_LIST')
})

it('片段里的编号种类：预设的照旧，自己定义的归成有序或无序，写坏的当无序', () => {
  const lists = { mine: { listType: 'mine', nestingLevel: [{ glyphType: 2, glyphFormat: '%1.' }] }, dots: { listType: 'dots', nestingLevel: [{ glyphSymbol: '●' }] } } as unknown as IDocumentData['lists']
  expect(['CHECK_LIST', 'ORDER_LIST_QUICK_5', 'mine', 'dots', 'unknown', 3, undefined].map(type => pasteListType(type, lists))).toEqual(['CHECK_LIST', 'ORDER_LIST', 'ORDER_LIST', 'BULLET_LIST', 'BULLET_LIST', 'BULLET_LIST', 'BULLET_LIST'])
})
