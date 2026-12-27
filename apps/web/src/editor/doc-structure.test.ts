// 文字文档正文里一个位置的判定（doc-structure.ts，M6-P3 S3 spec §5、S4 spec §4.1）：是否空段落、是否在表格里，按 doc@1 的控制符
import { DOC_TABLE_TOKENS } from '@nerve-office/contracts'
import { describe, expect, it } from 'vitest'
import { docPositionAt, isDocParagraphStart } from './doc-structure.ts'

const { tableStart, rowStart, cellStart, cellEnd, rowEnd, tableEnd } = DOC_TABLE_TOKENS
/** 内联图片（custom block） */
const IMAGE = '\b'

/**
 * 一份正文（下标在右边）：
 * 0-2 “ab” 段落；3 空段落；4-16 一张一行两格的表格（7 是空单元格里的空段落，11-12 是“x”）；17 表格之后的空段落；
 * 18-20 “c”加内联图片；21-22 只有内联图片；23 空段落；24 文末的分节符
 */
const BODY = [
  'ab\r',
  '\r',
  `${tableStart}${rowStart}${cellStart}\r\n${cellEnd}${cellStart}x\r\n${cellEnd}${rowEnd}${tableEnd}`,
  '\r',
  `c${IMAGE}\r`,
  `${IMAGE}\r`,
  '\r\n',
].join('')

describe('文字文档正文里一个位置的判定（S3 spec §5、S4 spec §4.1）', () => {
  it('样本的结构如注释所写', () => {
    expect(BODY.length).toBe(25)
    expect([BODY[3], BODY[7], BODY[17], BODY[23], BODY[24]]).toEqual(['\r', '\r', '\r', '\r', '\n'])
  })

  it.each([
    [3, '前面是段落结尾'],
    [17, '前面是表格结束'],
    [23, '文末的分节符之前'],
  ])('空段落、表格之外：偏移 %i（%s）', (offset) => {
    expect(docPositionAt(BODY, offset)).toEqual({ emptyParagraph: true, inTable: false })
  })

  it('空单元格里的空段落：空段落、在表格里', () => {
    expect(docPositionAt(BODY, 7)).toEqual({ emptyParagraph: true, inTable: true })
  })

  it('有字的单元格：行首与行尾都不是空段落，在表格里', () => {
    expect(docPositionAt(BODY, 11)).toEqual({ emptyParagraph: false, inTable: true })
    expect(docPositionAt(BODY, 12)).toEqual({ emptyParagraph: false, inTable: true })
  })

  // S4 spec §4.1：命令参数里的偏移可能落在控制符之间，按表格的内部算（与 SDK 判嵌套用的表格区间 startIndex < offset < endIndex 一致）
  it.each([
    [5, '表格开始之后、行开始之前'],
    [6, '行开始之后、单元格开始之前'],
    [9, '单元格的分节符之后、单元格结束之前'],
    [10, '两个单元格之间'],
    [15, '最后一个单元格结束之后、行结束之前'],
    [16, '行结束之后、表格结束之前'],
  ])('表格的内部、控制符之间也算在表格里：偏移 %i（%s）', (offset) => {
    expect(docPositionAt(BODY, offset)?.inTable).toBe(true)
  })

  it.each([
    [4, '表格开始之前'],
    [17, '表格结束之后'],
  ])('表格的边界之外不在表格里：偏移 %i（%s）', (offset) => {
    expect(docPositionAt(BODY, offset)?.inTable).toBe(false)
  })

  it('两张相邻的表格之间不在表格里；单元格里嵌套的表格结束之后仍在外层表格里', () => {
    const cell = (content: string): string => `${cellStart}${content}\r\n${cellEnd}`
    const table = (content: string): string => `${tableStart}${rowStart}${cell(content)}${rowEnd}${tableEnd}`
    // 0-8 第一张表格（一格“a”），9-17 第二张表格（一格“b”），18 文末的分节符
    const twoTables = `${table('a')}${table('b')}\n`
    expect(twoTables.length).toBe(19)
    expect([8, 9, 10].map(offset => docPositionAt(twoTables, offset)?.inTable)).toEqual([true, false, true])
    // 外层一格里先有一张一格的内层表格（3-10），之后是外层这一格自己的段落“c”（11）
    const nested = `${tableStart}${rowStart}${cellStart}${table('')}c\r\n${cellEnd}${rowEnd}${tableEnd}\n`
    expect(nested.slice(3, 11)).toBe(table(''))
    expect(docPositionAt(nested, 11)?.inTable).toBe(true)
  })

  it.each([
    [0, '行首'],
    [1, '行中'],
    [2, '行尾（段落结尾之前）'],
    [19, '内联图片之前'],
    [20, '内联图片之后'],
    [21, '只有内联图片的段落，图片之前'],
    [22, '只有内联图片的段落，图片之后'],
  ])('有内容的段落不是空段落：偏移 %i（%s）', (offset) => {
    expect(docPositionAt(BODY, offset)).toEqual({ emptyParagraph: false, inTable: false })
  })

  it('文档开头的空段落、分节符之后的空段落', () => {
    expect(docPositionAt('\r\n', 0)).toEqual({ emptyParagraph: true, inTable: false })
    expect(docPositionAt('a\r\n\r\n', 3)).toEqual({ emptyParagraph: true, inTable: false })
  })

  it('偏移在 0～长度之间（含两端）才判定；否则为 undefined', () => {
    expect(docPositionAt(BODY, BODY.length)).toEqual({ emptyParagraph: false, inTable: false })
    expect(docPositionAt(BODY, -1)).toBeUndefined()
    expect(docPositionAt(BODY, BODY.length + 1)).toBeUndefined()
    expect(docPositionAt(BODY, 1.5)).toBeUndefined()
    expect(docPositionAt(BODY, Number.NaN)).toBeUndefined()
  })
})

describe('一段的开头（插入图片单独成段时用，M6-P4 S4）', () => {
  it('文档开头、段落结尾与分节符之后、单元格的开头、表格之后都是；段落中间、图片之后不是', () => {
    const table = `${tableStart}${rowStart}${cellStart}格\r\n${cellEnd}${rowEnd}${tableEnd}`
    const text = `甲乙\r${table}\b丙\r\n`
    const cell = text.indexOf('格')
    const after = text.indexOf('\b')
    expect([0, 3, cell, after].map(offset => isDocParagraphStart(text, offset))).toEqual([true, true, true, true])
    expect([1, 2, cell + 1, after + 1, after + 2].map(offset => isDocParagraphStart(text, offset))).toEqual([false, false, false, false, false])
  })
})
