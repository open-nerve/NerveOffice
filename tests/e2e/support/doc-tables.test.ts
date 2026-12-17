// 文字文档表格的测试数据（support/doc-tables/，M6-P3 S4 spec §5.2 的“样本”）：锚点在单元格里的浮动图片。改前（没有图片守卫）由 SDK 自己把
// doc-all 的浮动图片拖进第一个单元格、保存下来，换上占位（specs/doc-editor/tables.spec.ts“改为内联”那条用它，经 createRoundtripDocument 建成文档）。
// 核对它确是那条用例要的现场，也合 doc@1 的规则（打开不算修改；E2E 另在打开时核对）。
// 直接读文件：doc-tables.ts 引用 Playwright 的夹具，单元测试不引它
import { readdirSync, readFileSync } from 'node:fs'
import { checkResources, DOC_MODERN_FLAVOR, DOC_TABLE_TOKENS, docSectionBreaksAllowed, isDeepEmpty } from '@nerve-office/contracts'
import { describe, expect, it } from 'vitest'
import { ROUNDTRIP_IMAGES, ROUNDTRIP_UNIT_PLACEHOLDER } from './doc-roundtrip.ts'

const DIRECTORY = new URL('doc-tables/', import.meta.url)
const TEXT = readFileSync(new URL('floating-image-in-cell.json', DIRECTORY), 'utf8')

/** doc-all 的两张图片：内联的与四周型的浮动图片（tables.spec.ts 的 INLINE_IMAGE、FLOATING_IMAGE） */
const INLINE = 'H2Qtn4'
const FLOATING = 'psivdm'

/** 图片的环绕方式（core 1.0.1 的 PositionedObjectLayoutType）：内联、四周型 */
const INLINE_LAYOUT = 0
const WRAP_SQUARE = 3

interface Drawing {
  readonly drawingId: string
  readonly layoutType: number
}

interface Sample {
  readonly id: string
  readonly body: {
    readonly dataStream: string
    readonly customBlocks: readonly { readonly startIndex: number, readonly blockId: string }[]
    readonly tables: readonly { readonly startIndex: number, readonly endIndex: number }[]
  }
  readonly documentStyle: { readonly documentFlavor: number }
  readonly drawings: Readonly<Record<string, Drawing>>
  readonly drawingsOrder: readonly string[]
  readonly headers: unknown
  readonly footers: unknown
  readonly resources: readonly { readonly name: string, readonly data: string }[]
}

const sample = JSON.parse(TEXT) as Sample

/** 一段文字在另一段里出现了几次 */
function count(text: string, part: string): number {
  return text.split(part).length - 1
}

/** 一个块（图片）在正文里的位置 */
function anchorOf(blockId: string): number {
  return sample.body.customBlocks.find(block => block.blockId === blockId)?.startIndex ?? -1
}

describe('锚点在单元格里的浮动图片的样本（doc-tables/floating-image-in-cell.json）', () => {
  it('目录里只有这一份；只带占位：unitId 的 9 处（顶层、两张图片与图片资源里）与两张图片各 2 处，没有 M0 的地址', () => {
    expect(readdirSync(DIRECTORY)).toEqual(['floating-image-in-cell.json'])
    expect(sample.id).toBe(ROUNDTRIP_UNIT_PLACEHOLDER)
    expect(count(TEXT, ROUNDTRIP_UNIT_PLACEHOLDER)).toBe(9)
    for (const image of ROUNDTRIP_IMAGES) {
      expect(count(TEXT, image.placeholder), image.placeholder).toBe(2)
      expect(TEXT).not.toContain(image.m0)
    }
  })

  it('四周型的浮动图片的锚点在唯一一张表格的第一个单元格里；内联图片在表格之前；图片资源与顶层的图片一致', () => {
    const { dataStream, tables } = sample.body
    const start = dataStream.indexOf(DOC_TABLE_TOKENS.tableStart)
    const end = dataStream.indexOf(DOC_TABLE_TOKENS.tableEnd)
    expect(count(dataStream, DOC_TABLE_TOKENS.tableStart)).toBe(1)
    expect(tables).toEqual([expect.objectContaining({ startIndex: start, endIndex: end + 1 })])
    // 第一个单元格的开始之后紧接着就是浮动图片的块（'\b'），再是这一格的段落结尾
    const floating = anchorOf(FLOATING)
    expect(floating).toBe(dataStream.indexOf(DOC_TABLE_TOKENS.cellStart) + 1)
    expect(dataStream.slice(floating, floating + 2)).toBe('\b\r')
    expect(anchorOf(INLINE)).toBeGreaterThanOrEqual(0)
    expect(anchorOf(INLINE)).toBeLessThan(start)
    expect(sample.drawings[FLOATING]?.layoutType).toBe(WRAP_SQUARE)
    expect(sample.drawings[INLINE]?.layoutType).toBe(INLINE_LAYOUT)
    expect(sample.drawingsOrder).toEqual([INLINE, FLOATING])
    const resource = JSON.parse(sample.resources.find(item => item.name === 'DOC_DRAWING_PLUGIN')?.data ?? '{}') as { data?: unknown, order?: unknown }
    expect(resource).toEqual({ data: sample.drawings, order: sample.drawingsOrder })
  })

  it('合 doc@1 的规则（MODERN、没有页眉页脚、分节符合规、资源是 doc@1 的 5 项）：加载时的规范不改它，打开不算修改', () => {
    expect(sample.documentStyle.documentFlavor).toBe(DOC_MODERN_FLAVOR)
    expect(isDeepEmpty(sample.headers) && isDeepEmpty(sample.footers)).toBe(true)
    expect(docSectionBreaksAllowed(sample.body)).toBe(true)
    expect(checkResources(sample.resources, 'doc@1')).toMatchObject({ ok: true, present: ['DOC_DRAWING_PLUGIN', 'DOC_HYPER_LINK_PLUGIN', 'DOC_NOTE_PLUGIN', 'DOC_OBJECT_PERMISSION_PLUGIN', 'DOC_WORD_STYLES_PLUGIN'] })
  })
})
