// 文字文档的分节符（doc-sections.ts，M6-P2 S6 spec §3.5、S9 spec §3.1）：服务端规则 doc-section-break 与客户端加载时的规范共用
import { describe, expect, it } from 'vitest'
import { analyzeDocSectionBreaks, DOC_MODERN_FLAVOR, DOC_TABLE_TOKENS, docSectionBreaksAllowed } from './doc-sections.ts'
import M0_DOC_ALL from './testdata/m0-doc-all.json' with { type: 'json' }

const { tableStart: TS, rowStart: RS, cellStart: CS, cellEnd: CE, rowEnd: RE, tableEnd: TE } = DOC_TABLE_TOKENS

/** 一张 SDK 写法的表格：每个单元格一个空段落与一个分节符（\r\n） */
function table(...rows: readonly (readonly string[])[]): string {
  return `${TS}${rows.map(cells => `${RS}${cells.map(text => `${CS}${text}\r\n${CE}`).join('')}${RE}`).join('')}${TE}`
}

/** 开头一段文字，中间一张一格的表格，文末的段落与分节符 */
const TABLE_STREAM = `前言\r${table(['格'])}\r后记\r\n`
const CELL_BREAK = TABLE_STREAM.indexOf('\n')
const END = TABLE_STREAM.length - 1

function wellFormed(dataStream: string): boolean {
  return analyzeDocSectionBreaks({ dataStream }).tablesWellFormed
}

describe('表格控制符的结构（口径同 SDK 的结构校验器）', () => {
  it('SDK 写法的表格对：几行几列、单元格里嵌套的表格、没有行的空表格（SDK 也放行）', () => {
    expect(wellFormed(TABLE_STREAM)).toBe(true)
    expect(wellFormed(`${table(['一', '二'], ['三', '四'])}\r\n`)).toBe(true)
    expect(wellFormed(`${TS}${RS}${CS}${table(['内'])}\r\n${CE}${RE}${TE}\r\n`)).toBe(true)
    expect(wellFormed(`${TS}${TE}\r\n`)).toBe(true)
  })

  it('不对：行不在表格里、单元格不在行里、嵌套的表格不在单元格里、关闭的先后不对、没有关闭', () => {
    expect(wellFormed(`${RS}${CS}格\r\n${CE}${RE}\r\n`)).toBe(false)
    expect(wellFormed(`${TS}${CS}格\r\n${CE}${TE}\r\n`)).toBe(false)
    expect(wellFormed(`${TS}${RS}${RS}${CS}格\r\n${CE}${RE}${TE}\r\n`)).toBe(false)
    expect(wellFormed(`${TS}${table(['内'])}${TE}\r\n`)).toBe(false)
    expect(wellFormed(`${TS}${RS}${CS}格\r\n${RE}${CE}${TE}\r\n`)).toBe(false)
    expect(wellFormed(`${TS}${RS}${CS}格\r\n${CE}${TE}\r\n`)).toBe(false)
    expect(wellFormed(`${CE}${RE}${TE}\r\n`)).toBe(false)
    expect(wellFormed(`${TS}${RS}${CS}格\r\n${CE}${RE}\r\n`)).toBe(false)
  })

  it('不对：单元格里没有段落结尾或没有分节符', () => {
    expect(wellFormed(`${TS}${RS}${CS}${CE}${RE}${TE}\r\n`)).toBe(false)
    expect(wellFormed(`${TS}${RS}${CS}格\r${CE}${RE}${TE}\r\n`)).toBe(false)
    expect(wellFormed(`${TS}${RS}${CS}格\n${CE}${RE}${TE}\r\n`)).toBe(false)
  })
})

describe('单元格之外的分节符', () => {
  it('数 dataStream 里的字符：没有条目的也算；表格里、单元格之外的也算；单元格里的（含嵌套表格的单元格）不算', () => {
    expect(analyzeDocSectionBreaks({ dataStream: TABLE_STREAM }).outside).toEqual([END])
    expect(analyzeDocSectionBreaks({ dataStream: '前\r\n后\r\n' }).outside).toEqual([2, 5])
    expect(analyzeDocSectionBreaks({ dataStream: `${TS}\r\n${TE}\r\n` }).outside).toEqual([2, 5])
    const nested = `${TS}${RS}${CS}${table(['内'])}\r\n${CE}${RE}${TE}\r\n`
    expect(analyzeDocSectionBreaks({ dataStream: nested }).outside).toEqual([nested.length - 1])
  })

  it('正文不是对象、dataStream 不是字符串时什么也没有', () => {
    expect(analyzeDocSectionBreaks(undefined)).toEqual({ tablesWellFormed: true, outside: [], kinds: [] })
    expect(analyzeDocSectionBreaks({ dataStream: 1, sectionBreaks: [{ startIndex: 0 }] })).toEqual({ tablesWellFormed: true, outside: [], kinds: ['malformed'] })
  })
})

describe('分节符条目的归类', () => {
  it('单元格里的、文末的、多余的、重复的、写法不对的，按条目的先后各归一类', () => {
    const body = {
      dataStream: `前\r\n${TABLE_STREAM}`,
      sectionBreaks: [{ startIndex: CELL_BREAK + 3 }, { startIndex: 2 }, null, { startIndex: '9' }, { startIndex: 0 }, { startIndex: END + 3 }, { startIndex: END + 3 }, { startIndex: END + 9 }, { startIndex: CELL_BREAK + 3 }],
    }
    expect(analyzeDocSectionBreaks(body).kinds).toEqual(['cell', 'extra', 'malformed', 'malformed', 'malformed', 'end', 'duplicate', 'malformed', 'duplicate'])
  })
})

describe('是否允许（规则 doc-section-break）', () => {
  it('允许：结构对，单元格之外只有文末一个分节符；文末的有没有条目都行，条目不要求 sectionId', () => {
    expect(docSectionBreaksAllowed({ dataStream: TABLE_STREAM, sectionBreaks: [{ startIndex: CELL_BREAK }] })).toBe(true)
    expect(docSectionBreaksAllowed({ dataStream: TABLE_STREAM, sectionBreaks: [{ startIndex: CELL_BREAK }, { startIndex: END }] })).toBe(true)
    expect(docSectionBreaksAllowed({ dataStream: TABLE_STREAM })).toBe(true)
    expect(docSectionBreaksAllowed({ dataStream: 'a\r\n', sectionBreaks: [{ startIndex: 2, sectionId: 'x' }] })).toBe(true)
  })

  it('不允许：DEF-089 的三种', () => {
    // ① tables 写一个从第一张表的开始到第二张表的结束的区间，盖住两表之间的正文与它的分节符
    const between = `${table(['一'])}\r中间\r\n${table(['二'])}\r\n`
    const covered = between.indexOf('\n', between.indexOf('中间'))
    expect(docSectionBreaksAllowed({ dataStream: between, tables: [{ startIndex: 0, endIndex: between.lastIndexOf(TE) + 1 }], sectionBreaks: [{ startIndex: covered }] })).toBe(false)
    // ② 正文里自造一对不带行与单元格的表格控制符，分节符放在里面
    const fake = `前\r${TS}\r\n${TE}\r\n`
    expect(docSectionBreaksAllowed({ dataStream: fake, tables: [{ startIndex: 2, endIndex: 6 }], sectionBreaks: [{ startIndex: 4 }] })).toBe(false)
    // ③ dataStream 里没有条目的分节符
    expect(docSectionBreaksAllowed({ dataStream: '前\r\n后\r\n', sectionBreaks: [{ startIndex: 5 }] })).toBe(false)
  })

  it('不允许：结构不对、文末不是分节符、没有分节符、条目重复（文末的也不行）或写法不对', () => {
    expect(docSectionBreaksAllowed({ dataStream: `${TS}${RS}${CS}格\r${CE}${RE}${TE}\r\n` })).toBe(false)
    expect(docSectionBreaksAllowed({ dataStream: 'a\r\nb\r' })).toBe(false)
    expect(docSectionBreaksAllowed({ dataStream: 'a\r' })).toBe(false)
    expect(docSectionBreaksAllowed({ dataStream: 'a\r\n', sectionBreaks: [{ startIndex: 2 }, { startIndex: 2 }] })).toBe(false)
    expect(docSectionBreaksAllowed({ dataStream: 'a\r\n', sectionBreaks: [{ startIndex: 1 }] })).toBe(false)
    expect(docSectionBreaksAllowed({ dataStream: 'a\r\n', sectionBreaks: [{}] })).toBe(false)
  })

  it('M0 的样本（一张表格、每格一个分节符、文末的没有条目）：条目都在单元格里，允许；版式是 MODERN', () => {
    const { body, documentStyle } = M0_DOC_ALL
    const analysis = analyzeDocSectionBreaks(body)
    expect(analysis.tablesWellFormed).toBe(true)
    expect(analysis.outside).toEqual([body.dataStream.length - 1])
    expect(analysis.kinds.every(kind => kind === 'cell')).toBe(true)
    expect(docSectionBreaksAllowed(body)).toBe(true)
    expect(documentStyle.documentFlavor).toBe(DOC_MODERN_FLAVOR)
  })
})
