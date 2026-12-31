// 性能实测用的文字文档样本（doc-perf-sample.ts）：规模与计划书 §12.1 相符，每次生成都一样，形状合 doc@1 的规则、正文与各项数据对得上
import { Buffer } from 'node:buffer'
import { checkResources, DOC_MODERN_FLAVOR, DOC_TABLE_TOKENS, docSectionBreaksAllowed, isDeepEmpty, SNAPSHOT_MAX_RAW_BYTES } from '@nerve-office/contracts'
import { describe, expect, it } from 'vitest'
import { DOC_PERF_LARGE_SCALE, DOC_PERF_SCALE, docPerfTemplate } from './doc-perf-sample.ts'

interface Snapshot {
  readonly id: string
  readonly body: {
    readonly dataStream: string
    readonly paragraphs: readonly { readonly startIndex: number, readonly paragraphId: string, readonly paragraphStyle?: { readonly namedStyleType?: number }, readonly bullet?: { readonly listId: string, readonly listType: string } }[]
    readonly textRuns: readonly { readonly st: number, readonly ed: number, readonly ts: { readonly bl?: number } }[]
    readonly customBlocks: readonly { readonly startIndex: number, readonly blockId: string }[]
    readonly tables: readonly { readonly startIndex: number, readonly endIndex: number, readonly tableId: string }[]
    readonly sectionBreaks: readonly { readonly startIndex: number, readonly sectionId: string }[]
  }
  readonly documentStyle: { readonly documentFlavor: number }
  readonly tableSource: Readonly<Record<string, { readonly tableRows: readonly { readonly tableCells: readonly unknown[] }[], readonly tableColumns: readonly unknown[] }>>
  readonly drawings: Readonly<Record<string, { readonly drawingId: string, readonly layoutType: number, readonly source: string, readonly unitId: string, readonly subUnitId: string }>>
  readonly drawingsOrder: readonly string[]
  readonly headers: unknown
  readonly footers: unknown
  readonly resources: readonly { readonly name: string, readonly data: string }[]
}

const PLACEHOLDERS = { unitId: '__UNIT__', images: ['__A__', '__B__'] as const }
const SCALES = [{ name: '约 2 万汉字', scale: DOC_PERF_SCALE }, { name: '约 1 MiB', scale: DOC_PERF_LARGE_SCALE }] as const

function parsed(scale = DOC_PERF_SCALE): Snapshot {
  return JSON.parse(docPerfTemplate(scale, PLACEHOLDERS)) as Snapshot
}

/** 正文里某个控制符的全部下标 */
function indexesOf(stream: string, token: string): number[] {
  return [...stream].flatMap((char, index) => char === token ? [index] : [])
}

describe('性能实测用的文字文档样本：规模', () => {
  it('计划书 §12.1 的文字样本：约 2 万汉字，标题、列表、加粗，8 张表格、10 张图片', () => {
    const { body, drawingsOrder } = parsed()
    const styleOf = (type: number): number => body.paragraphs.filter(paragraph => paragraph.paragraphStyle?.namedStyleType === type).length
    expect({
      hanzi: body.dataStream.match(/[\u4E00-\u9FFF]/g)?.length,
      paragraphs: body.paragraphs.length,
      headings: [styleOf(4), styleOf(5)],
      listItems: body.paragraphs.filter(paragraph => paragraph.bullet !== undefined).length,
      boldRuns: body.textRuns.length,
      tables: body.tables.length,
      images: drawingsOrder.length,
    }).toEqual({ hanzi: 20_729, paragraphs: 386, headings: [10, 37], listItems: 81, boldRuns: 161, tables: 8, images: 10 })
  })

  it('放大的一份约 1 MiB（UTF-8），两份都在快照的上限之内', () => {
    const bytes = SCALES.map(({ scale }) => Buffer.byteLength(docPerfTemplate(scale, PLACEHOLDERS), 'utf8'))
    expect(bytes[0]).toBeGreaterThan(130 * 1024)
    expect(bytes[0]).toBeLessThan(150 * 1024)
    expect(bytes[1]).toBeGreaterThan(1024 * 1024)
    expect(bytes[1]).toBeLessThan(1.1 * 1024 * 1024)
    expect(Math.max(...bytes)).toBeLessThan(SNAPSHOT_MAX_RAW_BYTES)
  })

  it('每次生成逐字节相同，写成紧凑的 JSON；unitId 与图片地址都是交来的占位', () => {
    const text = docPerfTemplate(DOC_PERF_SCALE, PLACEHOLDERS)
    expect(docPerfTemplate(DOC_PERF_SCALE, PLACEHOLDERS)).toBe(text)
    expect(text).toBe(JSON.stringify(JSON.parse(text)))
    // 顶层 1 处；每张图片的 unitId、subUnitId 在顶层与图片资源里各一份
    expect(text.split(PLACEHOLDERS.unitId).length - 1).toBe(1 + DOC_PERF_SCALE.images * 4)
    for (const image of PLACEHOLDERS.images)
      expect(text.split(image).length - 1).toBe(DOC_PERF_SCALE.images)
  })
})

describe.each(SCALES)('性能实测用的文字文档样本：$name 的形状', ({ scale }) => {
  const { body, documentStyle, tableSource, drawings, drawingsOrder, headers, footers, resources } = parsed(scale)
  const insideTable = (index: number): boolean => body.tables.some(table => index >= table.startIndex && index < table.endIndex)

  it('合 doc@1 的规则：MODERN、没有页眉页脚、只有单元格里与文末的分节符、资源是 doc@1 的 5 项', () => {
    expect(documentStyle.documentFlavor).toBe(DOC_MODERN_FLAVOR)
    expect(isDeepEmpty(headers) && isDeepEmpty(footers)).toBe(true)
    expect(docSectionBreaksAllowed(body)).toBe(true)
    expect(checkResources(resources, 'doc@1')).toEqual({
      ok: true,
      present: ['DOC_DRAWING_PLUGIN', 'DOC_HYPER_LINK_PLUGIN', 'DOC_NOTE_PLUGIN', 'DOC_OBJECT_PERMISSION_PLUGIN', 'DOC_WORD_STYLES_PLUGIN'],
      nonEmpty: ['DOC_DRAWING_PLUGIN'],
    })
  })

  it('每个段落结尾正好一个段落，id 各不相同；文末是一个空段落', () => {
    expect(body.paragraphs.map(paragraph => paragraph.startIndex)).toEqual(indexesOf(body.dataStream, '\r'))
    expect(new Set(body.paragraphs.map(paragraph => paragraph.paragraphId)).size).toBe(body.paragraphs.length)
    expect(body.dataStream.slice(-2)).toBe('\r\n')
  })

  it('每张表格 3 行 4 列、格子里有字，正文里的位置与表格数据一一对应，每格一个分节符', () => {
    expect(body.tables.map(table => table.tableId)).toEqual(Object.keys(tableSource))
    for (const { startIndex, endIndex, tableId } of body.tables) {
      expect([body.dataStream[startIndex], body.dataStream[endIndex - 1]]).toEqual([DOC_TABLE_TOKENS.tableStart, DOC_TABLE_TOKENS.tableEnd])
      expect(body.dataStream[startIndex - 1], '表格之前是段落结尾').toBe('\r')
      expect(tableSource[tableId]?.tableRows.map(row => row.tableCells.length)).toEqual([4, 4, 4])
      expect(tableSource[tableId]?.tableColumns).toHaveLength(4)
      const cells = body.dataStream.slice(startIndex, endIndex).split(DOC_TABLE_TOKENS.cellStart).slice(1).map(part => part.slice(0, part.indexOf(DOC_TABLE_TOKENS.cellEnd)))
      expect(cells).toHaveLength(12)
      for (const cell of cells)
        expect(cell).toMatch(/^[\u4E00-\u9FFF]{4,11}\r\n$/)
    }
    expect(body.sectionBreaks.map(item => item.startIndex)).toEqual(indexesOf(body.dataStream, '\n').slice(0, -1))
    expect(body.sectionBreaks).toHaveLength(scale.tables * 12)
  })

  it('图片在正文段落里、不在表格里，嵌入型与四周型各一半；顶层与图片资源里是同一份', () => {
    expect(body.customBlocks.map(block => block.startIndex)).toEqual(indexesOf(body.dataStream, '\b'))
    expect(body.customBlocks.map(block => block.blockId)).toEqual(drawingsOrder)
    expect(body.customBlocks.filter(block => insideTable(block.startIndex))).toEqual([])
    expect(drawingsOrder.map(id => drawings[id]?.layoutType)).toEqual(Array.from({ length: scale.images }, (_, index) => index % 2 === 0 ? 0 : 3))
    expect(JSON.parse(resources.find(resource => resource.name === 'DOC_DRAWING_PLUGIN')?.data ?? '')).toEqual({ data: drawings, order: drawingsOrder })
  })

  it('加粗的都是正文段落里的 6 个汉字，不跨段、不碰图片与表格', () => {
    for (const run of body.textRuns) {
      expect(run.ts).toEqual({ bl: 1 })
      expect(body.dataStream.slice(run.st, run.ed)).toMatch(/^[\u4E00-\u9FFF]{6}$/)
      expect(insideTable(run.st)).toBe(false)
    }
  })
})
