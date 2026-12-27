// 清洗之后的内容 SDK 排得出来、画得出来（M6-P4 S6 spec §4、§9；审查 C 的 B1、B2）。片段可以由任何网页写进剪贴板：缺了必需的字段、
// 枚举越界的，写进文档之后排版会抛错，这份文档就再也打不开；数值写得离谱的，排得出来也看不见
import type { IDocumentBody, IDocumentData } from '@univerjs/core'
import type { PasteCleaning } from './paste-clean.ts'
import { DOC_TABLE_TOKENS } from '@nerve-office/contracts'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { canvasStandIn, CHAR_WIDTH, layOut } from '../testing/doc-layout.test-support.ts'
import { cleanPaste, newPasteReport } from './paste-clean.ts'

vi.hoisted(() => {
  // jsdom 没有 Path2D：界面包在模块求值时可能创建它
  globalThis.Path2D ??= class {} as unknown as typeof Path2D
})

const ASSET = '/api/assets/0a0a0a0a-0000-4000-8000-000000000000'
const { tableStart, rowStart, cellStart, cellEnd, rowEnd, tableEnd } = DOC_TABLE_TOKENS
const tableOf = (...cells: string[]): string => `${tableStart}${rowStart}${cells.map(text => `${cellStart}${text}\r\n${cellEnd}`).join('')}${rowEnd}${tableEnd}`

const CLEANING: PasteCleaning = {
  contentWidth: 660,
  marginLeft: 67,
  image: (source, { width, height }) => source === ASSET ? { unitId: 'doc', subUnitId: 'doc', drawingType: 0, imageSourceType: 'URL', source, layoutType: 0, docTransform: { size: { width, height }, positionH: { relativeFrom: 0, posOffset: 0 }, positionV: { relativeFrom: 1, posOffset: 0 }, angle: 0 } } : undefined,
  intoCell: () => false,
}

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => canvasStandIn())
})

function pasted(body: IDocumentBody, data: Partial<IDocumentData> = {}) {
  const carried = { ...data }
  const cleaned = cleanPaste(body, carried, CLEANING, newPasteReport())
  return { cleaned, data: carried }
}

function laidOut(body: IDocumentBody, data: Partial<IDocumentData> = {}) {
  const result = pasted(body, data)
  return layOut(result.cleaned, result.data)
}

const withImage = (drawing: object) => laidOut({ dataStream: 'a\bb\r', customBlocks: [{ startIndex: 1, blockId: 'd' }] }, { drawings: { d: { drawingType: 0, source: ASSET, ...drawing } } } as never)
function withTable(table: object, stream = tableOf('格', '子')) {
  return laidOut({ dataStream: `前\r${stream}`, tables: [{ startIndex: 2, endIndex: 2 + stream.length, tableId: 't' }] }, { tableSource: { t: { tableRows: [{ tableCells: [{}, {}] }], tableColumns: [{}, {}], ...table } } } as never)
}
const withBorder = (...borders: object[]) => laidOut({ dataStream: borders.map(() => '段\r').join(''), paragraphs: borders.map((borderBottom, index) => ({ startIndex: index * 2 + 1, paragraphId: `p${index}`, paragraphStyle: { borderBottom } })) } as never)

describe('数值写得离谱的表格：在正文的宽里，每一行都看得见，每一格放得下字（平台没有改列宽、行高、内边距与缩进的入口）', () => {
  const columns = (...widths: number[]) => widths.map(v => ({ size: { type: 1, width: { v } } }))
  const far = { v: 5000 }

  it.each([
    ['很窄的一列', { tableColumns: columns(1, 500) }],
    ['比正文宽、其中一列很窄', { tableColumns: columns(1, 1320) }],
    ['比正文宽一倍', { tableColumns: columns(900, 420) }],
    ['行高写死成 0', { tableRows: [{ trHeight: { val: { v: 0 }, hRule: 2 }, tableCells: [{}, {}] }] }],
    ['行高至少 1，格子是空的', { tableRows: [{ trHeight: { val: { v: 1 }, hRule: 1 }, tableCells: [{}, {}] }] }, tableOf('', '')],
    ['左缩进很大', { indent: far }],
    ['单元格的内边距很大', { cellMargin: { start: far, end: far, top: far, bottom: far }, tableRows: [{ tableCells: [{ margin: { start: far, end: far, top: far, bottom: far } }, {}] }] }],
    ['内边距是负数', { tableRows: [{ tableCells: [{ margin: { start: { v: -5000 } } }, {}] }] }],
  ])('%s', (_name, table, stream = tableOf('格', '子')) => {
    const [{ left, right, rows } = { left: Number.NaN, right: Number.NaN, rows: [] }] = withTable(table, stream).tables
    expect(left).toBe(0)
    expect(right).toBeLessThanOrEqual(CLEANING.contentWidth + 1)
    expect(rows).toHaveLength(1)
    for (const { height, cells } of rows) {
      expect(height).toBeGreaterThan(20)
      expect(height).toBeLessThan(60)
      expect(cells.map(cell => [cell.left, cell.width >= 2 * CHAR_WIDTH, cell.lines])).toEqual([[10, true, 1], [10, true, 1]])
    }
  })
})

describe('缺了必需的字段、枚举越界的，清洗之后照样排得出来', () => {
  const size = { width: 80, height: 40 }

  it.each([
    ['浮动图片只有尺寸，没有位置', { layoutType: 3, docTransform: { size } }],
    ['浮动图片的位置没写相对谁', { layoutType: 3, docTransform: { size, positionH: { posOffset: 3 }, positionV: { posOffset: 3 } } }],
    ['嵌入型图片只写了角度，尺寸在 transform 里', { layoutType: 0, docTransform: { angle: 0 }, transform: size }],
    ['尺寸少一边', { layoutType: 0, docTransform: { size: { width: 80 }, angle: 0 }, transform: size }],
    ['环绕是平台没有的几种', { layoutType: 2, docTransform: { size, positionH: { relativeFrom: 0, posOffset: 0 }, positionV: { relativeFrom: 1, posOffset: 0 } } }],
  ])('图片：%s', (_name, drawing) => {
    expect(withImage(drawing)).toMatchObject({ finite: true })
  })

  it.each([
    ['列没有写宽', { tableColumns: [{ size: { type: 1 } }, { size: { type: 1 } }] }],
    ['列宽是 0 或负数', { tableColumns: [{ size: { type: 1, width: { v: 0 } } }, { size: { type: 1, width: { v: -50 } } }] }],
    ['行高只有规则', { tableRows: [{ trHeight: { hRule: 1 }, tableCells: [{}, {}] }] }],
    ['行高是负数', { tableRows: [{ trHeight: { val: { v: -50 }, hRule: 1 }, tableCells: [{}, {}] }] }],
    ['对齐越界', { align: 3 }],
    ['内边距只写了一边', { cellMargin: { start: { v: 3 } }, tableRows: [{ tableCells: [{ margin: { top: { v: 1 } } }, {}] }] }],
    ['单元格的边框没有颜色或宽度', { tableRows: [{ tableCells: [{ borderTop: { width: { v: 1 } }, borderLeft: { color: { rgb: '#ff0000' } } }, { borderTop: { dashStyle: 1 } }] }] }],
  ])('表格：%s', (_name, table) => {
    expect(withTable(table)).toMatchObject({ finite: true })
  })

  it.each([
    ['颜色是 auto', { color: { rgb: 'auto' }, width: 1, padding: 5, dashStyle: 1 }],
    ['颜色只有主题色', { color: { th: 3 }, width: 1, padding: 5, dashStyle: 1 }],
    ['没有颜色', { width: 1, padding: 5 }],
    ['只有颜色', { color: { rgb: '#ff0000' } }],
  ])('段落的边框：%s，一段与相邻的两段', (_name, border) => {
    expect(withBorder(border)).toMatchObject({ finite: true })
    expect(withBorder(border, border)).toMatchObject({ finite: true })
  })
})
