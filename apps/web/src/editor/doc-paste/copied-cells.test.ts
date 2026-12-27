// 从文字文档复制出去的内容（copied-cells.ts，M6-P4 S6 spec §6）
import type { IDocumentBody, IDocumentData } from '@univerjs/core'
import { describe, expect, it } from 'vitest'
import { prepareCopiedHtml, shiftCopiedCells } from './copied-cells.ts'

const PREFIX = '\x1A\x1B\x1C'
const SUFFIX = '\x1D\x0E\x0F'
const document = (body: IDocumentBody): IDocumentData => ({ id: 'copy', documentStyle: {}, body })
const link = (startIndex: number, endIndex: number) => ({ startIndex, endIndex, rangeId: `r${startIndex}`, rangeType: 0, properties: { url: 'https://example.com/' } })
/** 几格拼成的一份（docs-ui 1.0.1）：文字样式与段落已经后移三位，链接、图片与分节符没有 */
function slice(text: string): IDocumentBody {
  return {
    dataStream: `${PREFIX}${text}\b\r\n${SUFFIX}`,
    textRuns: [{ st: PREFIX.length, ed: PREFIX.length + text.length, ts: { bl: 1 } }],
    paragraphs: [{ startIndex: PREFIX.length + text.length + 1, paragraphId: 'p' }],
    customRanges: [link(0, text.length - 1)],
    customBlocks: [{ startIndex: text.length, blockId: 'd' }],
    sectionBreaks: [{ startIndex: text.length + 2, sectionId: 's' }],
  }
}

/** 接成一份：下标按前面几份的长度后移（SDK 的 appendDocBodySlice） */
function joined(sources: readonly IDocumentBody[]): Partial<IDocumentData> {
  const body: Required<Pick<IDocumentBody, 'dataStream' | 'customRanges' | 'customBlocks' | 'sectionBreaks'>> = { dataStream: '', customRanges: [], customBlocks: [], sectionBreaks: [] }
  for (const source of sources) {
    const offset = body.dataStream.length
    body.dataStream += source.dataStream
    body.customRanges.push(...(source.customRanges ?? []).map(item => ({ ...item, startIndex: item.startIndex + offset, endIndex: item.endIndex + offset })))
    body.customBlocks.push(...(source.customBlocks ?? []).map(item => ({ ...item, startIndex: item.startIndex + offset })))
    body.sectionBreaks.push(...(source.sectionBreaks ?? []).map(item => ({ ...item, startIndex: item.startIndex + offset })))
  }
  return { body }
}

/** 链接盖住的字、图片与分节符所在的字符 */
function placed(data: Partial<IDocumentData>): unknown {
  const { dataStream = '', customRanges = [], customBlocks = [], sectionBreaks = [] } = data.body ?? {}
  return {
    links: customRanges.map(({ startIndex, endIndex }) => dataStream.slice(startIndex, endIndex + 1)),
    images: customBlocks.map(({ startIndex }) => dataStream[startIndex]),
    breaks: sectionBreaks.map(({ startIndex }) => dataStream[startIndex]),
  }
}

describe('复制表格里的几格', () => {
  it('没有后移的下标补上：链接、图片与分节符落在原来的字上', () => {
    const plain: IDocumentBody = { dataStream: '前面\r', customRanges: [link(0, 1)] }
    const sources = [plain, slice('甲乙'), slice('丙'), plain]
    const fixed = shiftCopiedCells(joined(sources), sources.map(document))
    expect(placed(fixed)).toEqual({ links: ['前面', '甲乙', '丙', '前面'], images: ['\b', '\b'], breaks: ['\n', '\n'] })
  })

  it('不改传入的正文；没有几格的、整张表格的原样交回', () => {
    const cells = joined([slice('甲')])
    const before = structuredClone(cells)
    shiftCopiedCells(cells, [document(slice('甲'))])
    expect(cells).toEqual(before)
    const table: IDocumentBody = { ...slice('甲'), tables: [{ startIndex: 0, endIndex: 9, tableId: 't' }] }
    for (const source of [table, { dataStream: '字\r' }]) {
      const data = joined([source])
      expect(shiftCopiedCells(data, [document(source)])).toBe(data)
    }
    expect(shiftCopiedCells({}, [])).toEqual({})
  })
})

describe('复制成 HTML 之前', () => {
  it('几格拼成的小表：没有后移的下标补上（SDK 先写 HTML，之后才交给复制的钩子）；整张表格的、普通的一段不动', () => {
    expect(placed(prepareCopiedHtml(document(slice('甲乙'))))).toEqual({ links: ['甲乙'], images: ['\b'], breaks: ['\n'] })
    const table: IDocumentBody = { ...slice('甲乙'), customRanges: [link(3, 4)], tables: [{ startIndex: 0, endIndex: 9, tableId: 't' }] }
    expect(placed(prepareCopiedHtml(document(table)))).toMatchObject({ links: ['甲乙'] })
    expect(placed(prepareCopiedHtml(document({ dataStream: '前面\r', customRanges: [link(0, 1)] })))).toMatchObject({ links: ['前面'] })
  })

  it('字体名去掉引号，颜色换成规范的写法，地址里的 & 转义（UR-014）', () => {
    const data = prepareCopiedHtml({
      ...document({
        dataStream: 'ab\r\n',
        textRuns: [{ st: 0, ed: 1, ts: { ff: '"PingFang SC", serif', cl: { rgb: 'rgb(255, 0, 0)' }, bg: { rgb: 'x" onload="y' } } }, { st: 1, ed: 2 }],
        paragraphs: [{ startIndex: 2, paragraphId: 'p', paragraphStyle: { textStyle: { ff: '\'Arial\'' } } }],
        customRanges: [{ ...link(0, 0), properties: { url: 'https://example.com/?a=1&b=2' } }, { ...link(1, 1), properties: {} }],
      }),
      tableSource: { t: { tableRows: [{ tableCells: [{ backgroundColor: { rgb: 'YELLOW' }, borderTop: { color: { rgb: 'windowtext' } } }] }] } as never },
    })
    expect(data.body?.textRuns?.[0]?.ts).toEqual({ ff: 'PingFang SC', cl: { rgb: '#ff0000' }, bg: { rgb: undefined } })
    expect(data.body?.paragraphs?.[0]?.paragraphStyle?.textStyle).toEqual({ ff: 'Arial' })
    expect(data.body?.customRanges?.map(range => range.properties)).toEqual([{ url: 'https://example.com/?a=1&amp;b=2' }, {}])
    expect(data.tableSource?.t?.tableRows[0]?.tableCells[0]).toMatchObject({ backgroundColor: { rgb: '#ffff00' }, borderTop: { color: { rgb: '#000000' } } })
  })
})
