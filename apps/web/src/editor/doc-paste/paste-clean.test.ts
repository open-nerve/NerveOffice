// 粘贴的内容写进文档之前的清洗（paste-clean.ts，M6-P4 S6 spec §4）
import type { IDocumentBody, IDocumentData } from '@univerjs/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as docFragment from './doc-fragment.ts'
import { cleanPaste, newPasteReport } from './paste-clean.ts'

vi.mock('./doc-fragment.ts', async importOriginal => ({ ...await importOriginal<typeof docFragment>() }))

const ASSET = '/api/assets/0a0a0a0a-0000-4000-8000-000000000000'
const cell = (text: string): string => `\x1C${text}\r\n\x1D`
const TABLE = `\x1A\x1B${cell('a')}${cell('b')}\x0E\x0F`

interface Given {
  readonly data?: Partial<IDocumentData>
  readonly intoCell?: boolean
}

function clean(body: IDocumentBody, { data = {}, intoCell = false }: Given = {}) {
  const report = newPasteReport()
  const cleaned = cleanPaste(body, data, {
    contentWidth: 600,
    marginLeft: 60,
    image: (source, size) => source === ASSET ? { source, docTransform: { size } } : undefined,
    intoCell: () => intoCell,
  }, report)
  return { body: cleaned, data, report }
}
const image = (source: string) => ({ drawingType: 0, source, docTransform: { size: { width: 10, height: 10 } } })

afterEach(() => {
  vi.restoreAllMocks()
})

describe('写进文档之前的清洗', () => {
  it('正文与随它的表格、图片换成重新拼的一份；编号的定义、脚注、页眉页脚去掉', () => {
    const data = {
      tableSource: { old: {} },
      drawings: { d: image(ASSET) },
      drawingsOrder: ['d'],
      lists: { x: {} },
      notes: {},
      headers: {},
      footers: {},
      documentStyle: { marginTop: 1 },
    } as unknown as Partial<IDocumentData>
    const { body, report } = clean({ dataStream: `甲\b\x10\r${TABLE}`, customBlocks: [{ startIndex: 1, blockId: 'd' }] }, { data })
    expect(body.dataStream).toBe(`甲\b\r${TABLE}`)
    expect(docFragment.docFragmentSound(body)).toBe(true)
    expect(Object.keys(data)).toEqual(['documentStyle', 'tableSource', 'drawings', 'drawingsOrder'])
    expect(Object.keys(data.tableSource ?? {})).toEqual([body.tables?.[0]?.tableId])
    expect(data.drawingsOrder).toEqual([body.customBlocks?.[0]?.blockId])
    expect(data.drawings).toMatchObject({ [data.drawingsOrder?.[0] ?? '']: { source: ASSET } })
    expect(report).toEqual(newPasteReport())
  })

  it('不是本平台的图片去掉，记下几张', () => {
    const { body, report } = clean({ dataStream: '甲\b\b\r', customBlocks: [{ startIndex: 1, blockId: 'd' }, { startIndex: 2, blockId: 'e' }] }, { data: { drawings: { d: image('https://third.example/a.png') } as never } })
    expect(body.dataStream).toBe('甲\r')
    expect(report).toEqual({ ...newPasteReport(), images: 2 })
  })

  it('粘进单元格：表格拆成文字，图片去掉，最后一段并进去；各记一笔', () => {
    const { body, data, report } = clean({ dataStream: `甲\b\r${TABLE}`, customBlocks: [{ startIndex: 1, blockId: 'd' }] }, { intoCell: true, data: { drawings: { d: image(ASSET) } as never } })
    expect(body.dataStream).toBe('甲\ra\tb')
    expect(data).toMatchObject({ tableSource: {}, drawings: {}, drawingsOrder: [] })
    expect(report).toEqual({ ...newPasteReport(), cellImages: 1, cellTables: true })
  })

  it('整张表格贴进正文：格子里的图片去掉、记下几张，外面的留着；只有图片的表格去掉之后什么也不剩', () => {
    const drawings = { d: image(ASSET) } as never
    const block = (startIndex: number) => ({ startIndex, blockId: 'd' })
    const table = (...cells: string[]): string => `\x1A\x1B${cells.map(cell).join('')}\x0E\x0F`
    const { body, data, report } = clean({ dataStream: `甲\b\r${table('a\b', '\b\b')}`, customBlocks: [block(1), block(7), block(12), block(13)] }, { data: { drawings } })
    expect(body.dataStream).toBe(`甲\b\r${table('a', '')}`)
    expect(data.drawingsOrder).toHaveLength(1)
    expect(report).toEqual({ ...newPasteReport(), cellImages: 3 })
    const only = table('\b', '\b')
    expect(clean({ dataStream: only, customBlocks: [block(only.indexOf('\b')), block(only.lastIndexOf('\b'))] }, { data: { drawings } })).toMatchObject({ body: { dataStream: '' }, report: { cellImages: 2, empty: true } })
  })

  it('结构读不通：按纯文本，记下来', () => {
    const { body, report } = clean({ dataStream: `甲\r\x1A\x1B\x1C乙\r\n`, paragraphs: [{ startIndex: 1, paragraphId: 'p', paragraphStyle: { horizontalAlign: 2 } }, { startIndex: 6, paragraphId: 'q' }] })
    expect(body.dataStream).toBe('甲\r乙\r')
    expect(body.paragraphs?.map(paragraph => paragraph.paragraphStyle)).toEqual([undefined, undefined])
    expect(report).toEqual({ ...newPasteReport(), plain: true })
  })

  it('拼出来过不了 SDK 的结构检查：同样按纯文本，不把坏的写进文档', () => {
    vi.spyOn(docFragment, 'docFragmentSound').mockReturnValue(false)
    const { body, data, report } = clean({ dataStream: `甲\r${TABLE}` })
    expect(body.dataStream).toBe('甲\ra\rb\r')
    expect(data.tableSource).toEqual({})
    expect(report.plain).toBe(true)
  })

  it('什么也不剩时记下来，正文为空', () => {
    const { body, report } = clean({ dataStream: '\b', customBlocks: [{ startIndex: 0, blockId: 'd' }] })
    expect(body.dataStream).toBe('')
    expect(report).toEqual({ ...newPasteReport(), images: 1, empty: true })
  })

  it('图片去掉之后只剩空段落：同样是什么也不剩；本来就是空行的照粘', () => {
    const images: IDocumentBody = { dataStream: '\b\r\r\b\r', customBlocks: [{ startIndex: 0, blockId: 'd' }, { startIndex: 3, blockId: 'e' }] }
    expect(clean(images)).toMatchObject({ body: { dataStream: '' }, report: { images: 2, empty: true } })
    const own = { drawings: { d: image(ASSET), e: image(ASSET) } as never }
    expect(clean(images, { intoCell: true, data: own })).toMatchObject({ body: { dataStream: '' }, report: { cellImages: 2, empty: true } })
    expect(clean({ dataStream: '\r\r' })).toMatchObject({ body: { dataStream: '\r\r' }, report: { empty: false } })
  })
})
