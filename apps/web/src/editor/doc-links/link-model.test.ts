// 正文里的链接（M6-P4 S3 spec §3.1）：认出一条链接（几截合成一条）、按选区判断插入、加上还是编辑
import type { LinkBody } from './link-model.ts'
import { HYPERLINK_RANGE_TYPE } from '@nerve-office/contracts'
import { describe, expect, it } from 'vitest'
import { docLinks, docLinkTarget, editTarget, findDocLink, linkText } from './link-model.ts'

const URL_A = 'https://example.com/a'
const URL_B = 'https://example.com/b'

/** 一段链接区间：[start, end) */
function range(rangeId: string, start: number, end: number, url: unknown = URL_A, rangeType = HYPERLINK_RANGE_TYPE) {
  return { rangeId, rangeType, startIndex: start, endIndex: end - 1, properties: url === undefined ? undefined : { url } }
}

/** “前面的字链接文字后面的字”：3～7 是链接 a */
const TEXT = '前面的链接文字后面\r第二段\r\n'
const ONE: LinkBody = { dataStream: TEXT, customRanges: [range('a', 3, 7)] }
const LINK_A = { id: 'a', url: URL_A, start: 3, end: 7 }

describe('正文里的链接', () => {
  it('按先后交出；别的种类的区间不算；地址不是字符串时为空串', () => {
    const body: LinkBody = { dataStream: TEXT, customRanges: [range('b', 11, 13, URL_B), range('c', 0, 2, URL_A, 2), range('a', 3, 7), range('d', 8, 9, 5)] }
    expect(docLinks(body)).toEqual([LINK_A, { id: 'd', url: '', start: 8, end: 9 }, { id: 'b', url: URL_B, start: 11, end: 13 }])
    expect(docLinks({ dataStream: TEXT })).toEqual([])
  })

  it('给链接中间的字改过格式之后是连着的几截：合成一条；不相连、id 或地址不同的不合', () => {
    expect(docLinks({ dataStream: TEXT, customRanges: [range('a', 3, 4), range('a', 4, 6), range('a', 6, 7)] })).toEqual([LINK_A])
    expect(docLinks({ dataStream: TEXT, customRanges: [range('a', 3, 4), range('a', 5, 7)] })).toHaveLength(2)
    expect(docLinks({ dataStream: TEXT, customRanges: [range('a', 3, 5), range('b', 5, 7)] })).toHaveLength(2)
    expect(docLinks({ dataStream: TEXT, customRanges: [range('a', 3, 5), range('a', 5, 7, URL_B)] })).toHaveLength(2)
  })

  it('按 id 找：给了开头时先找含着它的那一条，找不到就取第一条；没有这个 id 时为 undefined', () => {
    const body: LinkBody = { dataStream: TEXT, customRanges: [range('a', 0, 2), range('a', 3, 5), range('a', 5, 7)] }
    expect(findDocLink(body, 'a')).toEqual({ id: 'a', url: URL_A, start: 0, end: 2 })
    expect(findDocLink(body, 'a', 5)).toEqual({ id: 'a', url: URL_A, start: 3, end: 7 })
    expect(findDocLink(body, 'a', 20)).toEqual({ id: 'a', url: URL_A, start: 0, end: 2 })
    expect(findDocLink(body, 'b')).toBeUndefined()
    expect(findDocLink(body, undefined)).toBeUndefined()
  })
})

describe('按选区判断要做什么', () => {
  it('光标在链接里：编辑它；光标在链接的开头、末尾，或者在别处：在光标处插入', () => {
    for (const at of [4, 5, 6])
      expect(docLinkTarget(ONE, [{ start: at, end: at }]), `${at}`).toEqual({ kind: 'edit', link: LINK_A, text: '链接文字' })
    for (const at of [0, 3, 7, 9])
      expect(docLinkTarget(ONE, [{ start: at, end: at }]), `${at}`).toEqual({ kind: 'insert', at })
  })

  it('选区整个在一条链接里（含正好盖住它）：编辑它；伸到外面：给选中的字加上，先填碰到的链接的地址', () => {
    for (const selection of [{ start: 3, end: 7 }, { start: 4, end: 5 }, { start: 3, end: 4 }])
      expect(docLinkTarget(ONE, [selection]), JSON.stringify(selection)).toEqual({ kind: 'edit', link: LINK_A, text: '链接文字' })
    expect(docLinkTarget(ONE, [{ start: 2, end: 5 }])).toEqual({ kind: 'cover', spans: [{ start: 2, end: 5 }], address: URL_A, caret: 5 })
    expect(docLinkTarget(ONE, [{ start: 0, end: 3 }]), '只挨着、没有碰到').toEqual({ kind: 'cover', spans: [{ start: 0, end: 3 }], address: '', caret: 3 })
  })

  it('选中的字跨段：每段各加一截，段落结尾不带链接；几个选区一起加，不论交来的先后', () => {
    expect(docLinkTarget(ONE, [{ start: 7, end: 12 }])).toEqual({ kind: 'cover', spans: [{ start: 7, end: 9 }, { start: 10, end: 12 }], address: '', caret: 12 })
    expect(docLinkTarget(ONE, [{ start: 10, end: 13 }, { start: 0, end: 2 }])).toEqual({ kind: 'cover', spans: [{ start: 0, end: 2 }, { start: 10, end: 13 }], address: '', caret: 13 })
  })

  it('选中的几截里只有空白的不要；图片的占位不带链接；一个能带链接的字也没有时为 undefined', () => {
    const body: LinkBody = { dataStream: '甲\b乙\r  \r\t\r丙\r\n' }
    expect(docLinkTarget(body, [{ start: 0, end: 10 }])).toEqual({ kind: 'cover', spans: [{ start: 0, end: 1 }, { start: 2, end: 3 }, { start: 9, end: 10 }], address: '', caret: 10 })
    expect(docLinkTarget(body, [{ start: 1, end: 2 }]), '只有图片').toBeUndefined()
    expect(docLinkTarget(body, [{ start: 3, end: 8 }]), '只有空白的两段').toBeUndefined()
  })

  it('有选中文字时不看只是光标的选区；没有任何文字选区（例如选中几个单元格）时为 undefined', () => {
    expect(docLinkTarget(ONE, [{ start: 5, end: 5 }, { start: 0, end: 2 }])).toEqual({ kind: 'cover', spans: [{ start: 0, end: 2 }], address: '', caret: 2 })
    expect(docLinkTarget(ONE, [])).toBeUndefined()
  })

  it('链接里有换段或图片：文字不能放进单行的输入框，只能改地址', () => {
    const body: LinkBody = { dataStream: '甲\r乙\b丙\r\n', customRanges: [range('a', 0, 3), range('b', 3, 5)] }
    expect(editTarget(body, { id: 'a', url: URL_A, start: 0, end: 3 })).toEqual({ kind: 'edit', link: { id: 'a', url: URL_A, start: 0, end: 3 }, text: undefined })
    expect(docLinkTarget(body, [{ start: 4, end: 4 }])).toMatchObject({ kind: 'edit', text: undefined })
  })
})

describe('填进输入框的文字', () => {
  it('制表符换成空格，别的控制字符去掉（在正文里它们是结构），其余原样', () => {
    expect(linkText('一\t二')).toBe('一 二')
    expect(linkText(' a\u0000b\rc\nd\u0008\u001A\u007F ')).toBe(' abcd ')
    expect(linkText('😀 ok')).toBe('😀 ok')
  })
})
