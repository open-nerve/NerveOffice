// 选区不折叠时照 SDK 键入的做法换掉整个选区（replace-selection.ts，M6-P3 S3 spec §3.5，S3 独立审查 M-1）：命令的参数——文字的样式、
// 链接与修饰照键入的取法，按活动选区算
import type { ReplaceSelectionInput, ReplaceSelectionParams } from './replace-selection.ts'
import { describe, expect, it } from 'vitest'
import { REPLACE_SELECTION_COMMAND, replaceSelectionParams, typingDefaultColor } from './replace-selection.ts'

const LINK = { startIndex: 2, endIndex: 5, rangeId: 'L1', rangeType: 0 }
const COMMENT = { startIndex: 4, endIndex: 7, id: 'C1', type: 0 }
/** “abcdefgh”一段：a～c 加粗，d～f 斜体；c～f 是链接，e～h 带批注的修饰 */
const BODY = {
  dataStream: 'abcdefgh\r\n',
  textRuns: [{ st: 0, ed: 3, ts: { bl: 1 } }, { st: 3, ed: 6, ts: { it: 1 } }],
  paragraphs: [{ startIndex: 8 }],
  customRanges: [LINK],
  customDecorations: [COMMENT],
}
const GRAY = { rgb: '#1e222b' }

/** 默认：BODY、文字 `/`、默认颜色 GRAY；overrides 里写明的（包括写明的 undefined）盖过默认 */
function params(selection: { start: number, end: number }, overrides: Partial<ReplaceSelectionInput> = {}): ReplaceSelectionParams {
  return replaceSelectionParams({ unitId: 'doc-1', body: BODY, selection, text: '/', defaultColor: GRAY, ...overrides })
}

describe('replaceSelectionParams', () => {
  it('命令是 SDK 键入时替换选区用的那一条', () => {
    expect(REPLACE_SELECTION_COMMAND).toBe('doc.command.replace-selection')
  })

  it('这份文档的正文（segmentId 为空）；样式是默认颜色并上选区第一个字所在的文字段', () => {
    expect(params({ start: 1, end: 2 })).toEqual({
      unitId: 'doc-1',
      segmentId: '',
      body: { dataStream: '/', textRuns: [{ st: 0, ed: 1, ts: { cl: GRAY, bl: 1 } }], customRanges: [], customDecorations: [] },
    })
  })

  it('第一个字恰在文字段的起点：取它所在的那一段；不在任何文字段里：只有默认颜色；没有默认颜色时样式为空', () => {
    expect(params({ start: 3, end: 4 }).body.textRuns).toEqual([{ st: 0, ed: 1, ts: { cl: GRAY, it: 1 } }])
    expect(params({ start: 6, end: 8 }).body.textRuns).toEqual([{ st: 0, ed: 1, ts: { cl: GRAY } }])
    expect(params({ start: 6, end: 8 }, { defaultColor: undefined }).body.textRuns).toEqual([{ st: 0, ed: 1, ts: {} }])
  })

  it('文字段自带颜色时盖过默认颜色；重叠的文字段照 SDK 的合法，靠前的一段盖过靠后的', () => {
    const body = { ...BODY, textRuns: [{ st: 0, ed: 4, ts: { bl: 1, cl: { rgb: '#a00' } } }, { st: 2, ed: 6, ts: { it: 1, cl: { rgb: '#0a0' } } }] }
    expect(params({ start: 3, end: 5 }, { body }).body.textRuns).toEqual([{ st: 0, ed: 1, ts: { cl: { rgb: '#a00' }, it: 1, bl: 1 } }])
  })

  it('选区从段落标记上开始：取下一段第一个字的样式（SDK 在段落开头往后取一个字）', () => {
    const body = {
      dataStream: 'ab\rcd\r\n',
      textRuns: [{ st: 0, ed: 2, ts: { bl: 1 } }, { st: 2, ed: 3, ts: { fs: 9 } }, { st: 3, ed: 5, ts: { it: 1 } }],
      paragraphs: [{ startIndex: 2 }, { startIndex: 5 }],
    }
    expect(params({ start: 2, end: 4 }, { body }).body.textRuns).toEqual([{ st: 0, ed: 1, ts: { cl: GRAY, it: 1 } }])
  })

  it('当前的那一段折叠着（全选几个空段落）：就在它那里取，不往后挪一个字', () => {
    const body = {
      dataStream: '\r\rcd\r\n',
      textRuns: [{ st: 2, ed: 4, ts: { it: 1 } }],
      paragraphs: [{ startIndex: 0 }, { startIndex: 1, paragraphStyle: { textStyle: { fs: 20 } } }, { startIndex: 4 }],
    }
    expect(params({ start: 1, end: 1 }, { body }).body.textRuns).toEqual([{ st: 0, ed: 1, ts: { cl: GRAY, fs: 20 } }])
  })

  it('下一段是空段落：段落的文字样式、段落标记处的文字段与段落标记的样式依次并上', () => {
    const body = {
      dataStream: 'ab\r\rcd\r\n',
      textRuns: [{ st: 0, ed: 2, ts: { bl: 1 } }, { st: 3, ed: 4, ts: { it: 1, fs: 12 } }],
      paragraphs: [{ startIndex: 2 }, { startIndex: 3, paragraphStyle: { textStyle: { fs: 20, ul: { s: 1 } }, paragraphMarkTextStyle: { bl: 1 } } }, { startIndex: 6 }],
    }
    expect(params({ start: 2, end: 5 }, { body }).body.textRuns).toEqual([{ st: 0, ed: 1, ts: { cl: GRAY, fs: 12, ul: { s: 1 }, it: 1, bl: 1 } }])
  })

  it('段落开头的结构标记（表格、行与单元格的起始）跳过：从单元格里第一个字之前开始的选区，取单元格里第一个字的样式', () => {
    const body = {
      dataStream: 'a\r\u001A\u001B\u001Cb\r\n\u001D\u000E\u000F\r\n',
      textRuns: [{ st: 4, ed: 5, ts: { fs: 8 } }, { st: 5, ed: 6, ts: { it: 1 } }],
      paragraphs: [{ startIndex: 1 }, { startIndex: 6 }, { startIndex: 11 }],
    }
    expect(params({ start: 4, end: 6 }, { body }).body.textRuns).toEqual([{ st: 0, ed: 1, ts: { cl: GRAY, it: 1 } }])
  })

  it('链接：活动选区的末端落在链接里（在链接的起点之后、终点或之前）时带上它；整体实体不带', () => {
    expect(params({ start: 3, end: 5 }).body.customRanges).toEqual([{ ...LINK, startIndex: 0, endIndex: 0 }])
    expect(params({ start: 0, end: 2 }).body.customRanges).toEqual([])
    expect(params({ start: 3, end: 6 }).body.customRanges).toEqual([])
    expect(params({ start: 3, end: 5 }, { body: { ...BODY, customRanges: [{ ...LINK, wholeEntity: true }] } }).body.customRanges).toEqual([])
  })

  it('修饰：覆盖活动选区末端的都带上', () => {
    expect(params({ start: 1, end: 5 }).body.customDecorations).toEqual([{ ...COMMENT, startIndex: 0, endIndex: 0 }])
    expect(params({ start: 1, end: 4 }).body.customDecorations).toEqual([])
  })

  it('多个字：文字段、链接与修饰都覆盖整段文字', () => {
    expect(params({ start: 3, end: 5 }, { text: 'ab' }).body).toEqual({
      dataStream: 'ab',
      textRuns: [{ st: 0, ed: 2, ts: { cl: GRAY, it: 1 } }],
      customRanges: [{ ...LINK, startIndex: 0, endIndex: 1 }],
      customDecorations: [{ ...COMMENT, startIndex: 0, endIndex: 1 }],
    })
  })

  it('没有文字段、段落、链接与修饰的正文：只有默认颜色', () => {
    expect(params({ start: 0, end: 2 }, { body: { dataStream: 'ab\r\n' } }).body).toEqual({ dataStream: '/', textRuns: [{ st: 0, ed: 1, ts: { cl: GRAY } }], customRanges: [], customDecorations: [] })
  })

  it('不改动传进来的正文与默认颜色', () => {
    const body = structuredClone(BODY)
    const color = { rgb: '#123456' }
    const ts = params({ start: 3, end: 5 }, { body, defaultColor: color }).body.textRuns[0]?.ts as { readonly cl?: object } | undefined
    expect(body).toEqual(BODY)
    expect(ts).toEqual({ cl: { rgb: '#123456' }, it: 1 })
    expect(ts?.cl, '默认颜色拷贝一份（同 SDK）').not.toBe(color)
  })
})

describe('typingDefaultColor', () => {
  it('文档样式里写了文字颜色就用它（写的是空也算），否则用主题的 gray.900；文字样式是 null 同没有；主题里也没有时为 undefined', () => {
    expect(typingDefaultColor({ cl: { rgb: '#333' } }, '#1e222b')).toEqual({ rgb: '#333' })
    expect(typingDefaultColor({ cl: undefined }, '#1e222b')).toBeUndefined()
    expect(typingDefaultColor({ bl: 1 }, '#1e222b')).toEqual({ rgb: '#1e222b' })
    expect(typingDefaultColor(undefined, '#1e222b')).toEqual({ rgb: '#1e222b' })
    expect(typingDefaultColor(null, '#1e222b')).toEqual({ rgb: '#1e222b' })
    expect(typingDefaultColor(undefined, undefined)).toBeUndefined()
  })
})
