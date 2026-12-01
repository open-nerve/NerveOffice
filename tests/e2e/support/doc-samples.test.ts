// E2E 的文字文档样本（doc-samples.ts，M6-P2 S5 spec §2）：与 M0 经 SDK 保存的原件相同，资源过得了 doc@1 的检查，正文有只读入口要找的几段
import { readFileSync } from 'node:fs'
import { canonicalContentText, checkResources } from '@nerve-office/contracts'
import { describe, expect, it } from 'vitest'
import { DOC_SAMPLE_SPOTS, DOC_SAMPLE_TEXT, docSampleFor } from './doc-samples.ts'

/** M0 经 SDK 保存的原件（只读，作出处的核对） */
const M0_SAMPLE = new URL('../../../spikes/m0/fixtures/doc/doc-text.json', import.meta.url)

interface Sample {
  readonly id: string
  readonly body: {
    readonly dataStream: string
    readonly paragraphs: readonly { readonly startIndex: number, readonly paragraphId: string, readonly paragraphStyle?: { readonly horizontalAlign?: number } }[]
    readonly customBlocks: readonly unknown[]
    readonly customRanges: readonly unknown[]
    readonly tables: readonly unknown[]
    readonly sectionBreaks: readonly unknown[]
  }
  readonly documentStyle: { readonly documentFlavor: number }
  readonly drawings: Record<string, unknown>
  readonly headers: Record<string, unknown>
  readonly footers: Record<string, unknown>
  readonly resources: unknown
}

function sample(unitId = 'unit-1'): Sample {
  return JSON.parse(docSampleFor(unitId)) as Sample
}

describe('E2E 的文字文档样本', () => {
  it('与 M0 经 SDK 保存的原件逐项相同（顶层键的先后也相同），只换了 id', () => {
    const original = JSON.parse(readFileSync(M0_SAMPLE, 'utf8')) as Sample
    const text = docSampleFor(original.id)
    expect(JSON.parse(text)).toEqual(original)
    expect(Object.keys(JSON.parse(text) as object)).toEqual(Object.keys(original))
    expect(Object.keys(original)).toHaveLength(14)
    expect(sample('另一份').id).toBe('另一份')
  })

  it('5 项资源过得了 doc@1 的资源检查（都为空），能算出规范化的内容', () => {
    expect(checkResources(sample().resources, 'doc@1')).toEqual({ ok: true, present: ['DOC_DRAWING_PLUGIN', 'DOC_HYPER_LINK_PLUGIN', 'DOC_NOTE_PLUGIN', 'DOC_OBJECT_PERMISSION_PLUGIN', 'DOC_WORD_STYLES_PLUGIN'], nonEmpty: [] })
    expect(() => canonicalContentText(docSampleFor('unit-1'), 'doc@1')).not.toThrow()
  })

  it('过得了 doc@1 的服务端规则的前提：版式 MODERN、没有页眉页脚、没有分节符；不带图片、表格与链接', () => {
    const { body, documentStyle, drawings, headers, footers } = sample()
    expect(documentStyle.documentFlavor).toBe(2)
    expect([headers, footers, drawings]).toEqual([{}, {}, {}])
    expect([body.customBlocks, body.customRanges, body.tables, body.sectionBreaks]).toEqual([[], [], [], []])
    // 正文里没有 \r 与文末 \n 之外的控制字符（图片、表格、分节等的标记）
    expect([...body.dataStream.replace(/\r/g, '').replace(/\n$/, '')].filter(char => char < ' ')).toEqual([])
  })

  it('正文有只读入口要找的几段：居中、右对齐各一段，带加粗的正文段落；段落都有 id', () => {
    const { body } = sample()
    const paragraphOf = (text: string): Sample['body']['paragraphs'][number] | undefined => {
      const end = body.dataStream.indexOf(`${text}\r`) + text.length
      return body.paragraphs.find(paragraph => paragraph.startIndex === end)
    }
    expect(paragraphOf(DOC_SAMPLE_TEXT.title)).toBeDefined()
    expect(paragraphOf(DOC_SAMPLE_TEXT.body)).toBeDefined()
    expect(paragraphOf(DOC_SAMPLE_TEXT.centered)?.paragraphStyle?.horizontalAlign).toBe(2)
    expect(paragraphOf(DOC_SAMPLE_TEXT.right)?.paragraphStyle?.horizontalAlign).toBe(3)
    expect(body.paragraphs.every(paragraph => paragraph.paragraphId.startsWith('para_'))).toBe(true)
  })

  it('界面入口落笔的地方都在正文段落里、在正文里只出现一次、互不重叠（能编辑时逐项做，前一项的改动不影响后一项的定位）', () => {
    const { body } = sample()
    const spans = Object.entries(DOC_SAMPLE_SPOTS).map(([name, text]) => {
      expect(body.dataStream.split(text), name).toHaveLength(2)
      expect(DOC_SAMPLE_TEXT.body, name).toContain(text)
      const start = body.dataStream.indexOf(text)
      return { name, start, end: start + text.length }
    }).sort((a, b) => a.start - b.start)
    for (let index = 1; index < spans.length; index += 1)
      expect(spans[index]?.start, `${spans[index - 1]?.name} 与 ${spans[index]?.name}`).toBeGreaterThanOrEqual(spans[index - 1]?.end ?? 0)
  })
})
