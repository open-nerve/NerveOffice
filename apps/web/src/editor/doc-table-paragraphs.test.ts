// 表格前后要有段落的规则（doc-table-paragraphs.ts，M6-P4 S2 spec §2）：编辑时的守卫与加载时的规范共用，按 doc@1 的控制符，只看 dataStream
import { DOC_TABLE_TOKENS } from '@nerve-office/contracts'
import { describe, expect, it } from 'vitest'
import { missingTableParagraphs } from './doc-table-paragraphs.ts'

const { tableStart, rowStart, cellStart, cellEnd, rowEnd, tableEnd } = DOC_TABLE_TOKENS

/** 一行一格的表格，格里是 content（默认空段落） */
function table(content = '\r\n'): string {
  return `${tableStart}${rowStart}${cellStart}${content}${cellEnd}${rowEnd}${tableEnd}`
}

const TABLE = table()

describe('表格前后缺的段落（S2 spec §2）', () => {
  it.each([
    ['没有表格', '甲\r乙\r\n'],
    ['空文档', '\r\n'],
    ['表格之前是段落结尾，之后是段落', `甲\r${TABLE}\r\n`],
    ['表格之后的段落里有文字', `甲\r${TABLE}乙\r\n`],
    ['正文开头就是表格', `${TABLE}\r\n`],
    ['两张表格之间有一个空段落', `甲\r${TABLE}\r${TABLE}\r\n`],
    ['两张表格之间的段落有文字', `甲\r${TABLE}乙\r${TABLE}\r\n`],
    ['嵌套的表格在单元格开头、后面有段落', `甲\r${table(`${TABLE}\r\n`)}\r\n`],
    ['分栏与块的控制符之后', `\x12\x13${TABLE}\r\x14\x15\x10${TABLE}\r\x11\r\n`],
  ])('不缺：%s', (_, dataStream) => {
    expect(missingTableParagraphs(dataStream)).toEqual([])
  })

  it.each([
    ['文字', '甲'],
    ['图片', '\b'],
    ['制表符', '甲\t'],
    ['空格', ' '],
  ])('表格之前的%s没有段落结尾：缺在表格开始之前', (_, text) => {
    expect(missingTableParagraphs(`${text}${TABLE}\r\n`)).toEqual([{ at: text.length, side: 'before' }])
  })

  it('两张表格紧挨着：缺在前一张之后，只算一处', () => {
    expect(missingTableParagraphs(`甲\r${TABLE}${TABLE}\r\n`)).toEqual([{ at: 2 + TABLE.length, side: 'after' }])
  })

  it('表格之后直接是文末的分节符、单元格的结束，或者正文就此结束：缺在表格之后', () => {
    expect(missingTableParagraphs(`甲\r${TABLE}\n`)).toEqual([{ at: 2 + TABLE.length, side: 'after' }])
    expect(missingTableParagraphs(`甲\r${TABLE}`)).toEqual([{ at: 2 + TABLE.length, side: 'after' }])
    const nested = `甲\r${table(TABLE)}\r\n`
    expect(missingTableParagraphs(nested)).toEqual([{ at: nested.indexOf(tableEnd) + 1, side: 'after' }])
  })

  it('几处都缺：按位置从前往后', () => {
    const dataStream = `甲${TABLE}${TABLE}乙${TABLE}\n`
    expect(missingTableParagraphs(dataStream)).toEqual([
      { at: 1, side: 'before' },
      { at: 1 + TABLE.length, side: 'after' },
      { at: 2 + TABLE.length * 2, side: 'before' },
      { at: 2 + TABLE.length * 3, side: 'after' },
    ])
  })
})
