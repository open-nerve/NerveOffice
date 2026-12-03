// 文字文档的分节符与表格区间（doc-sections.ts，M6-P2 S6 spec §3.5）：服务端规则 doc-section-break 与客户端加载时的规范共用
import { describe, expect, it } from 'vitest'
import { classifyDocSectionBreaks, DOC_MODERN_FLAVOR, DOC_TABLE_END, DOC_TABLE_START, docSectionBreaksAllowed, docTableIntervals, isInsideDocTable } from './doc-sections.ts'
import M0_DOC_ALL from './testdata/m0-doc-all.json' with { type: 'json' }

/** 一段 dataStream：开头一段文字，中间一张一格的表格，文末的段落与分节符（\r\n） */
const TABLE_STREAM = `前言\r${DOC_TABLE_START}\x1B\x1C格\r\n\x1D\x0E${DOC_TABLE_END}\r后记\r\n`
/** 上面那张表格：起点是表格开始，终点的前一位是表格结束 */
const TABLE = { startIndex: 3, endIndex: TABLE_STREAM.indexOf(DOC_TABLE_END) + 1 }
const CELL_BREAK = TABLE_STREAM.indexOf('\n')
const END = TABLE_STREAM.length - 1

describe('表格的区间', () => {
  it('写法对、两端落在表格控制符上的表格：区间是 [起点, 终点]', () => {
    expect(docTableIntervals([TABLE], TABLE_STREAM)).toEqual([[TABLE.startIndex, TABLE.endIndex]])
  })

  it('两端不落在控制符上、写法不对的表格不算（伪造一个区间不能把分节符算进表格，P1 审查 A 的 M-1）', () => {
    expect(docTableIntervals([{ startIndex: 0, endIndex: END }], TABLE_STREAM)).toEqual([])
    expect(docTableIntervals([{ startIndex: '3', endIndex: TABLE.endIndex }, null, { startIndex: 5, endIndex: 2 }], TABLE_STREAM)).toEqual([])
  })

  it('按起点排序、合并重叠的（嵌套的表格取外层的终点）；在不在表格里按合并后的区间判', () => {
    const stream = `${DOC_TABLE_START}a${DOC_TABLE_START}b${DOC_TABLE_END}c${DOC_TABLE_END}d`
    const intervals = docTableIntervals([{ startIndex: 2, endIndex: 5 }, { startIndex: 0, endIndex: 7 }], stream)
    expect(intervals).toEqual([[0, 7]])
    expect([isInsideDocTable(intervals, 0), isInsideDocTable(intervals, 7), isInsideDocTable(intervals, 8)]).toEqual([true, true, false])
    expect(isInsideDocTable([], 0)).toBe(false)
  })
})

describe('分节符的归类与是否允许（服务端的 doc-section-break）', () => {
  it('表格里的、在文末的、多余的、写法不对的，按条目的先后各归一类', () => {
    const body = {
      dataStream: TABLE_STREAM,
      tables: [TABLE],
      sectionBreaks: [{ startIndex: CELL_BREAK }, { startIndex: 1 }, null, { startIndex: '9' }, { startIndex: END }, { startIndex: END + 5 }],
    }
    expect(classifyDocSectionBreaks(body)).toEqual(['table', 'extra', 'malformed', 'malformed', 'end', 'extra'])
  })

  it('允许：没有表格之外的；或者表格之外只有文末一个', () => {
    expect(docSectionBreaksAllowed({ dataStream: TABLE_STREAM, tables: [TABLE], sectionBreaks: [{ startIndex: CELL_BREAK }] })).toBe(true)
    expect(docSectionBreaksAllowed({ dataStream: TABLE_STREAM, tables: [TABLE], sectionBreaks: [{ startIndex: CELL_BREAK }, { startIndex: END }] })).toBe(true)
    expect(docSectionBreaksAllowed({ dataStream: 'a\r\n' })).toBe(true)
  })

  it('不允许：表格之外多于一个（文末的也算在内）、唯一一个不在文末、写法不对的', () => {
    expect(docSectionBreaksAllowed({ dataStream: TABLE_STREAM, tables: [TABLE], sectionBreaks: [{ startIndex: 1 }, { startIndex: END }] })).toBe(false)
    expect(docSectionBreaksAllowed({ dataStream: TABLE_STREAM, sectionBreaks: [{ startIndex: END }, { startIndex: END }] })).toBe(false)
    expect(docSectionBreaksAllowed({ dataStream: TABLE_STREAM, sectionBreaks: [{ startIndex: 1 }] })).toBe(false)
    expect(docSectionBreaksAllowed({ dataStream: TABLE_STREAM, sectionBreaks: [{}] })).toBe(false)
    // 表格写法不对时，单元格里的分节符按表格之外算
    expect(docSectionBreaksAllowed({ dataStream: TABLE_STREAM, tables: [{ startIndex: 0, endIndex: END }], sectionBreaks: [{ startIndex: CELL_BREAK }] })).toBe(false)
  })

  it('M0 的样本（一张表格、每格一个分节符、文末的没有条目）：都在表格里，允许；版式是 MODERN', () => {
    const { body, documentStyle } = M0_DOC_ALL
    expect(classifyDocSectionBreaks(body).every(kind => kind === 'table')).toBe(true)
    expect(docSectionBreaksAllowed(body)).toBe(true)
    expect(documentStyle.documentFlavor).toBe(DOC_MODERN_FLAVOR)
  })
})
