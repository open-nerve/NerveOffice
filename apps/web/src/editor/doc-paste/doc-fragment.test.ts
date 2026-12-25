// 粘贴内容拼成正文片段（doc-fragment.ts，M6-P4 S6 spec §3）：下标与控制符逐项核对，结构用 SDK 自己的检查，表格的形状与 SDK 新建的对照
import type { ITableCell } from '@univerjs/core'
import type { PasteBlock, PasteParagraph } from './paste-blocks.ts'
import { describe, expect, it } from 'vitest'
import { buildDocFragment, docFragmentSound, docTableSource } from './doc-fragment.ts'

const paragraph = (text: string, rest: Partial<PasteParagraph> = {}): PasteParagraph => ({ kind: 'paragraph', inlines: text === '' ? [] : [{ kind: 'text', text }], ...rest })
function table(rows: readonly (readonly string[])[], cells: readonly (readonly ITableCell[])[] = []): PasteBlock {
  return {
    kind: 'table',
    rows: rows.map(row => row.map(text => [paragraph(text)])),
    source: docTableSource(cells.length === 0 ? rows.map(row => row.map(() => ({}))) : cells, Array.from<number>({ length: rows[0]?.length ?? 0 }).fill(100)),
  }
}

describe('拼成正文', () => {
  it('段落带样式与编号，每段一个 id；文字样式只在有样式的地方；最后一段可以没有结尾', () => {
    const { body } = buildDocFragment({
      open: true,
      blocks: [
        { kind: 'paragraph', style: { horizontalAlign: 2 }, inlines: [{ kind: 'text', text: '普通' }, { kind: 'text', text: '加粗', style: { bl: 1 } }, { kind: 'text', text: '', style: { it: 1 } }] },
        paragraph('一项', { bullet: { listType: 'BULLET_LIST', listId: 'list', nestingLevel: 1 } }),
        paragraph('尾'),
      ],
    })
    expect(body.dataStream).toBe('普通加粗\r一项\r尾')
    expect(body.textRuns).toEqual([{ st: 2, ed: 4, ts: { bl: 1 } }])
    expect(body.paragraphs).toEqual([
      { startIndex: 4, paragraphId: expect.any(String) as unknown, paragraphStyle: { horizontalAlign: 2 } },
      { startIndex: 7, paragraphId: expect.any(String) as unknown, bullet: { listType: 'BULLET_LIST', listId: 'list', nestingLevel: 1 } },
    ])
    expect(new Set(body.paragraphs?.map(item => item.paragraphId)).size).toBe(2)
    expect(docFragmentSound(body)).toBe(true)
  })

  it('标题每段一个新的 headingId；正文与没有样式的没有', () => {
    const { body } = buildDocFragment({ open: false, blocks: [paragraph('一', { style: { namedStyleType: 4 } }), paragraph('二', { style: { namedStyleType: 4 } }), paragraph('文', { style: { namedStyleType: 1 } }), paragraph('文')] })
    const ids = body.paragraphs?.map(item => item.paragraphStyle?.headingId)
    expect(ids).toEqual([expect.any(String) as unknown, expect.any(String) as unknown, undefined, undefined])
    expect(ids?.[0]).not.toBe(ids?.[1])
  })

  it('链接：相邻、地址相同的并成一个区间，隔着别的字或换了段就分开', () => {
    const link = 'https://example.com/'
    const { body } = buildDocFragment({
      open: false,
      blocks: [
        { kind: 'paragraph', inlines: [{ kind: 'text', text: '甲', link }, { kind: 'text', text: '乙', link, style: { bl: 1 } }, { kind: 'text', text: '丙' }, { kind: 'text', text: '丁', link }] },
        { kind: 'paragraph', inlines: [{ kind: 'text', text: '戊', link }] },
      ],
    })
    expect(body.customRanges?.map(({ startIndex, endIndex, rangeType, properties }) => [body.dataStream.slice(startIndex, endIndex + 1), rangeType, properties])).toEqual([
      ['甲乙', 0, { url: link }],
      ['丁', 0, { url: link }],
      ['戊', 0, { url: link }],
    ])
    expect(new Set(body.customRanges?.map(range => range.rangeId)).size).toBe(3)
  })

  it('图片：一个占位对一份数据，id 一致，先后照正文', () => {
    const { body, drawings, drawingsOrder } = buildDocFragment({ open: true, blocks: [{ kind: 'paragraph', inlines: [{ kind: 'image', drawing: { source: 'a' } }, { kind: 'text', text: '中' }, { kind: 'image', drawing: { source: 'b' } }] }] })
    expect(body.dataStream).toBe('\b中\b')
    expect(body.customBlocks?.map(block => block.startIndex)).toEqual([0, 2])
    expect(body.customBlocks?.map(block => drawings[block.blockId])).toEqual([{ source: 'a', drawingId: drawingsOrder[0] }, { source: 'b', drawingId: drawingsOrder[1] }])
  })

  it('表格：控制符、每格的分节符与 tables 的下标都对；前后可以直接是文字的段落', () => {
    const { body, tableSource } = buildDocFragment({ open: false, blocks: [paragraph('前'), table([['a', 'b'], ['c', '']]), paragraph('后')] })
    expect(body.dataStream).toBe('前\r\x1A\x1B\x1Ca\r\n\x1D\x1Cb\r\n\x1D\x0E\x1B\x1Cc\r\n\x1D\x1C\r\n\x1D\x0E\x0F后\r')
    expect(body.tables).toEqual([{ startIndex: 2, endIndex: body.dataStream.indexOf('\x0F') + 1, tableId: expect.any(String) as unknown }])
    expect(body.sectionBreaks?.map(({ startIndex }) => body.dataStream.charAt(startIndex))).toEqual(['\n', '\n', '\n', '\n'])
    expect(Object.keys(tableSource)).toEqual([body.tables?.[0]?.tableId])
    expect(docFragmentSound(body)).toBe(true)
  })
})

it('新表格的数据：列宽照给的，格子在 SDK 新建的一份上加，默认的内边距留着', () => {
  const source = docTableSource([[{ rowSpan: 1, columnSpan: 2 }, { rowSpan: 0, columnSpan: 0 }]], [100, 200])
  expect(source.tableColumns.map(({ size }) => size)).toEqual([{ type: 1, width: { v: 100 } }, { type: 1, width: { v: 200 } }])
  expect(source.size.width).toEqual({ v: 300 })
  expect(source.tableRows).toHaveLength(1)
  expect(source.tableRows[0]?.tableCells).toEqual([
    { margin: expect.objectContaining({ start: { v: 10 } }) as unknown, rowSpan: 1, columnSpan: 2 },
    { margin: expect.objectContaining({ start: { v: 10 } }) as unknown, rowSpan: 0, columnSpan: 0 },
  ])
})

it('结构不对的查得出来：表格的标记不成对、多出来的分节符', () => {
  expect(docFragmentSound({ dataStream: '\x1A\x1B\x1Ca\r\n\x1D\x0E' })).toBe(false)
  expect(docFragmentSound({ dataStream: 'a\r', paragraphs: [{ startIndex: 1, paragraphId: 'p' }] })).toBe(true)
})
