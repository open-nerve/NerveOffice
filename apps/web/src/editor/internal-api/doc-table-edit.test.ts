// 增删行列写成一次变更（doc-table-edit.ts，M6-P4 S11 spec §4）：在真实的 core 上执行，看执行之后的正文与表格、撤销之后与原来相同。
// 与 SDK 自己的命令逐项对照、有合并的格子的各种情形在 doc-tables/
import type { IDocumentBody, IDocumentData, JSONXActions } from '@univerjs/core'
import { DOC_TABLE_TOKENS } from '@nerve-office/contracts'
import { JSONX } from '@univerjs/core'
import { describe, expect, it } from 'vitest'
import { copyDocContent, docContentIds, editDocTable, emptyDocCells } from './doc-table-edit.ts'

const { tableStart, rowStart, cellStart, cellEnd, rowEnd, tableEnd } = DOC_TABLE_TOKENS
/** 一张一行两列的表格：甲、乙各一格 */
const TABLE = `${tableStart}${rowStart}${cellStart}甲\r\n${cellEnd}${cellStart}乙\r\n${cellEnd}${rowEnd}${tableEnd}`

function snapshot(): IDocumentData {
  const dataStream = `${TABLE}下\r\n`
  const at = (char: string): number[] => [...dataStream].flatMap((item, index) => item === char ? [index] : [])
  return {
    id: 'doc',
    documentStyle: {},
    tableSource: { t: { tableRows: [{ tableCells: [{ rowSpan: 1 }, {}] }], tableColumns: [{ size: { width: { v: 100 } } }, { size: { width: { v: 200 } } }] } } as never,
    body: {
      dataStream,
      paragraphs: at('\r').map(startIndex => ({ startIndex, paragraphId: `p${startIndex}` })),
      sectionBreaks: at('\n').map(startIndex => ({ startIndex, sectionId: `s${startIndex}` })),
      tables: [{ startIndex: 0, endIndex: TABLE.length, tableId: 't' }],
    },
  }
}

function bodyOf({ body }: IDocumentData): IDocumentBody {
  if (body === undefined)
    throw new Error('没有正文')
  return body
}

function apply(data: IDocumentData, actions: JSONXActions): IDocumentData {
  return JSONX.apply(data, actions) as unknown as IDocumentData
}

describe('一次变更', () => {
  it('正文的几处改动按先后排，同一处既去掉又换上时先插后删；表格的属性依次改；撤销之后与原来相同', () => {
    const data = snapshot()
    const first = data.body?.dataStream.indexOf('甲') ?? 0
    const second = data.body?.dataStream.indexOf('乙') ?? 0
    const actions = editDocTable('t', [
      { at: first, removed: 1, inserted: { dataStream: '一二' } },
      { at: second + 1, removed: 0, inserted: { dataStream: '三' } },
      { at: TABLE.length, removed: 1 },
    ], [
      { kind: 'replace', path: ['tableRows', 0, 'tableCells', 0], old: { rowSpan: 1 }, value: { columnSpan: 2 } },
      { kind: 'insert', path: ['tableColumns', 1], value: { size: { width: { v: 50 } } } },
      { kind: 'remove', path: ['tableRows', 0, 'tableCells', 1] },
    ])
    const undo = JSONX.invertWithDoc(actions, structuredClone(data))
    const changed = apply(structuredClone(data), actions)
    expect(changed.body?.dataStream).toBe(`${TABLE.replace('甲', '一二').replace('乙', '乙三')}\r\n`)
    expect(changed.tableSource?.t).toMatchObject({ tableRows: [{ tableCells: [{ columnSpan: 2 }] }], tableColumns: [{ size: { width: { v: 100 } } }, { size: { width: { v: 50 } } }, { size: { width: { v: 200 } } }] })
    expect(changed.tableSource?.t?.tableRows[0]?.tableCells).toHaveLength(1)
    const restored = apply(changed, undo)
    expect(restored.body?.dataStream).toBe(data.body?.dataStream)
    expect(restored.tableSource).toEqual(data.tableSource)
  })
})

describe('空格子的正文', () => {
  const body: IDocumentBody = { dataStream: '', paragraphs: [{ startIndex: 0, paragraphId: 'p' }], sectionBreaks: [{ startIndex: 0, sectionId: 's' }] }

  it('一行：前后带行的标记，每格一段带着给的样式，后面是分节符；id 都不同', () => {
    const style = { horizontalAlign: 2 }
    const cells = emptyDocCells(docContentIds(body), [style, undefined], true)
    expect(cells.dataStream).toBe(`${rowStart}${cellStart}\r\n${cellEnd}${cellStart}\r\n${cellEnd}${rowEnd}`)
    expect(cells.paragraphs?.map(({ paragraphId, ...paragraph }) => paragraph)).toEqual([{ startIndex: 2, paragraphStyle: { horizontalAlign: 2 } }, { startIndex: 6 }])
    expect(cells.paragraphs?.[0]?.paragraphStyle, '样式是拷贝的').not.toBe(style)
    expect(cells.sectionBreaks?.map(({ startIndex }) => startIndex)).toEqual([3, 7])
    expect(new Set(['p', ...cells.paragraphs?.map(({ paragraphId }) => paragraphId) ?? []]).size).toBe(3)
    expect(new Set(['s', ...cells.sectionBreaks?.map(({ sectionId }) => sectionId) ?? []]).size).toBe(3)
  })

  it('造一个记一个：几处共用同一份 id，彼此也不相同', () => {
    const ids = docContentIds(body)
    const made = [emptyDocCells(ids, [undefined], false), emptyDocCells(ids, [undefined], false)]
    expect([...ids.paragraphs]).toEqual(['p', ...made.map(cell => cell.paragraphs?.[0]?.paragraphId)])
    expect([...ids.sections]).toEqual(['s', ...made.map(cell => cell.sectionBreaks?.[0]?.sectionId)])
  })

  it('一格：没有行的标记', () => {
    const cell = emptyDocCells(docContentIds(body), [undefined], false)
    expect(cell.dataStream).toBe(`${cellStart}\r\n${cellEnd}`)
    expect(cell.paragraphs).toMatchObject([{ startIndex: 1 }])
    expect(cell.sectionBreaks).toMatchObject([{ startIndex: 2 }])
  })
})

describe('拷一份内容挪到别处', () => {
  it('文字、样式、链接与段落照旧，段落与链接的 id 换新的；包着这一段的表格不带', () => {
    const data = snapshot()
    const body = bodyOf(data)
    const at = body.dataStream.indexOf('甲')
    body.textRuns = [{ st: at, ed: at + 1, ts: { bl: 1 } }]
    body.customRanges = [{ rangeId: 'link', rangeType: 0, startIndex: at, endIndex: at, properties: { url: 'https://example.com/' } }]
    const copy = copyDocContent(body, at, at + 2, docContentIds(body))
    expect(copy.dataStream).toBe('甲\r')
    expect(copy.textRuns).toEqual([{ st: 0, ed: 1, ts: { bl: 1 } }])
    expect(copy.customRanges).toMatchObject([{ startIndex: 0, endIndex: 0, properties: { url: 'https://example.com/' } }])
    expect(copy.customRanges?.[0]?.rangeId).not.toBe('link')
    expect(copy.paragraphs).toMatchObject([{ startIndex: 1 }])
    expect(body.paragraphs?.map(({ paragraphId }) => paragraphId)).not.toContain(copy.paragraphs?.[0]?.paragraphId)
    expect(copy.tables ?? []).toEqual([])
    expect(copy.sectionBreaks ?? []).toEqual([])
    expect(body.customRanges[0]?.rangeId, '原来的不动').toBe('link')
  })
})
