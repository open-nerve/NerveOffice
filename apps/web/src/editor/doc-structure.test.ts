// 文字文档正文里一个位置的判定（doc-structure.ts，M6-P3 S3 spec §5）：是否空段落、是否在单元格里，按 doc@1 的控制符
import { DOC_TABLE_TOKENS } from '@nerve-office/contracts'
import { describe, expect, it } from 'vitest'
import { docPositionAt } from './doc-structure.ts'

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

describe('文字文档正文里一个位置的判定（S3 spec §5）', () => {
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
