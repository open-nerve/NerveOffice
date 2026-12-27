// 链接的变更（doc-link-edit.ts，M6-P4 S3 spec §3.3）：用 core 真实的 JSONX 执行与撤销
import type { ICustomRange, IDocumentBody, IDocumentData, JSONXActions } from '@univerjs/core'
import { BooleanNumber, CustomRangeType, JSONX } from '@univerjs/core'
import { describe, expect, it } from 'vitest'
import { linkDocText, replaceWithDocLink } from './doc-link-edit.ts'

const URL_A = 'https://example.com/a'
const URL_B = 'https://example.com/b'

function link(rangeId: string, start: number, end: number, url = URL_A): ICustomRange {
  return { rangeId, rangeType: CustomRangeType.HYPERLINK, startIndex: start, endIndex: end - 1, properties: { url } }
}

/** 一份文档：正文、几条链接与文字样式；段落、分节符按正文推出 */
function documentOf(dataStream: string, customRanges: ICustomRange[] = [], textRuns: IDocumentBody['textRuns'] = []): IDocumentData {
  const paragraphs = [...dataStream].flatMap((char, index) => char === '\r' ? [{ startIndex: index, paragraphId: `p${index}` }] : [])
  return { id: 'doc-1', documentStyle: {}, body: { dataStream, textRuns, customRanges, paragraphs, sectionBreaks: [{ startIndex: dataStream.length - 1, sectionId: 's' }] } }
}

/** 执行一次变更；同时核对撤销回到原样 */
function apply(data: IDocumentData, actions: JSONXActions): IDocumentBody {
  const after = JSONX.apply(structuredClone(data), actions) as unknown as IDocumentData
  const undone = JSONX.apply(structuredClone(after), JSONX.invertWithDoc(actions, data)) as unknown as IDocumentData
  expect(undone.body?.dataStream, '撤销：文字').toBe(data.body?.dataStream)
  expect(addressesOf(undone.body), '撤销：每个字指向的地址').toEqual(addressesOf(data.body))
  expect(undone.body?.textRuns ?? [], '撤销：样式').toEqual(data.body?.textRuns ?? [])
  if (after.body === undefined)
    throw new Error('没有正文')
  return after.body
}

/** 链接：[开头, 末尾之后, 地址] */
function rangesOf(body: IDocumentBody | undefined): [number, number, string][] {
  return (body?.customRanges ?? []).map(range => [range.startIndex, range.endIndex + 1, String(range.properties?.url)])
}

/** 每个字指向的地址（没有链接的是空串）。撤销按它核对：连着的几截地址相同时，SDK 放回来会并成一截（mergeContinuousRanges），盖着的字不变 */
function addressesOf(body: IDocumentBody | undefined): string[] {
  const ranges = rangesOf(body)
  return [...body?.dataStream ?? ''].map((_, index) => ranges.find(([start, end]) => index >= start && index < end)?.[2] ?? '')
}

describe('给文字写上或去掉链接，文字与样式不动', () => {
  const BOLD = { st: 1, ed: 3, ts: { bl: BooleanNumber.TRUE } }

  it('没有链接的几个字：加上一条，样式不变', () => {
    const body = apply(documentOf('一二三四五\r\n', [], [BOLD]), linkDocText([{ start: 1, end: 4 }], URL_A))
    expect(rangesOf(body)).toEqual([[1, 4, URL_A]])
    expect(body.dataStream).toBe('一二三四五\r\n')
    expect(body.textRuns).toEqual([BOLD])
  })

  it('只换选中的部分：旧链接没选中的部分留着原来的地址', () => {
    const body = apply(documentOf('一二三四五\r\n', [link('a', 0, 4)]), linkDocText([{ start: 2, end: 5 }], URL_B))
    expect(rangesOf(body)).toEqual([[0, 2, URL_A], [2, 5, URL_B]])
  })

  it('改整条链接的地址：仍是一条，id 换新的', () => {
    const body = apply(documentOf('一二三四五\r\n', [link('a', 1, 4)]), linkDocText([{ start: 1, end: 4 }], URL_B))
    expect(rangesOf(body)).toEqual([[1, 4, URL_B]])
    expect(body.customRanges?.[0]?.rangeId).toMatch(/^[\w-]+$/)
  })

  it('跨段的几截：同一个 id，SDK 按先后编成 id、id$1；段落结尾不带链接', () => {
    const body = apply(documentOf('一二\r三四\r\n'), linkDocText([{ start: 1, end: 2 }, { start: 3, end: 5 }], URL_A))
    expect(rangesOf(body)).toEqual([[1, 2, URL_A], [3, 5, URL_A]])
    const [first, second] = body.customRanges ?? []
    expect(second?.rangeId).toBe(`${first?.rangeId}$1`)
  })

  it('去掉：整条连着的几截一起去掉（SDK 自己的“取消链接”只去掉第一截）；只去掉一部分时，外面的留着', () => {
    const pieces = [link('a', 1, 2), link('a', 2, 3), link('a', 3, 4)]
    expect(rangesOf(apply(documentOf('一二三四五\r\n', pieces), linkDocText([{ start: 1, end: 4 }], undefined)))).toEqual([])
    expect(rangesOf(apply(documentOf('一二三四五\r\n', [link('a', 0, 5)]), linkDocText([{ start: 1, end: 3 }], undefined)))).toEqual([[0, 1, URL_A], [3, 5, URL_A]])
  })
})

describe('换成带链接的文字', () => {
  const RED = { cl: { rgb: '#FF0000' } }

  it('在光标处插入：后面的字、链接与样式随之后移；样式照给的', () => {
    const body = apply(documentOf('一二三\r\n', [link('a', 2, 3)], [{ st: 2, ed: 3, ts: RED }]), replaceWithDocLink({ start: 1, end: 1 }, { text: '链接', url: URL_B, style: { bl: BooleanNumber.TRUE } }))
    expect(body.dataStream).toBe('一链接二三\r\n')
    expect(rangesOf(body)).toEqual([[1, 3, URL_B], [4, 5, URL_A]])
    expect(body.textRuns).toEqual([{ st: 1, ed: 3, ts: { bl: BooleanNumber.TRUE } }, { st: 4, ed: 5, ts: RED }])
  })

  it('正文开头插入；没有给样式时不写', () => {
    const body = apply(documentOf('\r\n'), replaceWithDocLink({ start: 0, end: 0 }, { text: 'a b', url: URL_A }))
    expect(body.dataStream).toBe('a b\r\n')
    expect(rangesOf(body)).toEqual([[0, 3, URL_A]])
    expect(body.textRuns).toEqual([])
  })

  it('换掉旧链接的文字与地址：旧的整条去掉，两边的字不变', () => {
    const body = apply(documentOf('一旧链接二\r\n', [link('a', 1, 4)], [{ st: 1, ed: 4, ts: RED }]), replaceWithDocLink({ start: 1, end: 4 }, { text: '新', url: URL_B, style: RED }))
    expect(body.dataStream).toBe('一新二\r\n')
    expect(rangesOf(body)).toEqual([[1, 2, URL_B]])
    expect(body.textRuns).toEqual([{ st: 1, ed: 2, ts: RED }])
  })
})
