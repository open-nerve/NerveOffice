// E2E 的文字文档样本（doc-samples.ts，M6-P2 S5 spec §2）：与 M0 经 SDK 保存的原件相同，资源过得了 doc@1 的检查，正文有只读入口要找的几段
import { readFileSync } from 'node:fs'
import { canonicalContentText, checkDocLinkRange, checkResources, DOC_MODERN_FLAVOR, docSectionBreaksAllowed, isDeepEmpty } from '@nerve-office/contracts'
import { describe, expect, it } from 'vitest'
import { DOC_UI_SPOTS } from '../../../apps/web/src/editor/testing/doc-read-only-entries.ts'
import { DOC_COMPOSITION, DOC_ENTER_EXIT_TYPING, DOC_FORMAT_EDITS, DOC_PASTE, DOC_SLASH, docFormatProblems, docPasteProblems, docPasteStream, docSlashProblems, docSlashStream, paragraphEndOf, uniqueOffset } from '../../../apps/web/src/editor/testing/doc-selftest-edits.ts'
import { BAD_LINK_PARAGRAPH, DOC_OUTLINE_HEADINGS, DOC_SAMPLE_TEXT, docBadLinkFor, docBareSectionBreakFor, docExtraSectionBreakFor, docHeaderFooterFor, docLongSampleFor, docOutlineSampleFor, docSampleFor, docTraditionalFor, EXTRA_SECTION_BREAK_AT, LONG_DOC_PARAGRAPHS, LONG_DOC_TARGET_PARAGRAPH, longDocText, outlineBodyText } from './doc-samples.ts'

/** M0 经 SDK 保存的原件（只读，作出处的核对） */
const M0_SAMPLE = new URL('../../../spikes/m0/fixtures/doc/doc-text.json', import.meta.url)

interface Sample {
  readonly id: string
  readonly body: {
    readonly dataStream: string
    readonly paragraphs: readonly { readonly startIndex: number, readonly paragraphId: string, readonly paragraphStyle?: { readonly horizontalAlign?: number } }[]
    readonly customBlocks: readonly unknown[]
    readonly customRanges: readonly { readonly startIndex: number, readonly endIndex: number }[]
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

  it('界面入口落笔的地方（与页面自检共用的 DOC_UI_SPOTS）都在正文段落里、在正文里只出现一次、互不重叠（能编辑时逐项做，前一项的改动不影响后一项的定位）', () => {
    const { body } = sample()
    const spans = Object.entries(DOC_UI_SPOTS).map(([name, text]) => {
      expect(body.dataStream.split(text), name).toHaveLength(2)
      expect(DOC_SAMPLE_TEXT.body, name).toContain(text)
      const start = body.dataStream.indexOf(text)
      return { name, start, end: start + text.length }
    }).sort((a, b) => a.start - b.start)
    for (let index = 1; index < spans.length; index += 1)
      expect(spans[index]?.start, `${spans[index - 1]?.name} 与 ${spans[index]?.name}`).toBeGreaterThanOrEqual(spans[index - 1]?.end ?? 0)
  })

  it('页面自检落笔的地方（doc-selftest-edits.ts，M6-P2 S10）：五项格式、打字与组字各在样本里只出现一次、各占一段，不碰只读入口与 Facade 入口的段落', () => {
    const { body } = sample()
    /** 一段文字所在段落的序号（段落结尾的 \r 在它之后的第一段） */
    const paragraphIndexOf = (name: string, text: string): number => {
      const start = uniqueOffset(body.dataStream, text)
      expect(start, `${name}：“${text}”在样本里只出现一次`).toBeDefined()
      expect(text, `${name}：不跨段`).not.toMatch(/[\r\n]/)
      return body.paragraphs.findIndex(paragraph => paragraph.startIndex >= (start ?? 0) + text.length)
    }
    const selftest = [
      ...DOC_FORMAT_EDITS.map(edit => ({ name: edit.name, text: edit.target })),
      { name: '进入退出编辑的打字', text: DOC_ENTER_EXIT_TYPING.before },
      { name: '组字', text: DOC_COMPOSITION.before },
    ].map(spot => ({ ...spot, paragraph: paragraphIndexOf(spot.name, spot.text) }))
    const others = [
      ...Object.entries(DOC_UI_SPOTS).map(([name, text]) => paragraphIndexOf(`界面入口 ${name}`, text)),
      paragraphIndexOf('Facade 的标题', DOC_SAMPLE_TEXT.centered),
      paragraphIndexOf('Facade 的列表', DOC_SAMPLE_TEXT.right),
    ]
    expect(new Set(selftest.map(spot => spot.paragraph)).size, '各占一段').toBe(selftest.length)
    for (const spot of selftest)
      expect(others, `${spot.name}：不在只读入口与 Facade 入口的段落里`).not.toContain(spot.paragraph)
    // 表格与图片的 Facade 入口落在文末的空段落：自检落笔的都不是它
    expect(selftest.map(spot => spot.paragraph)).not.toContain(body.paragraphs.length - 1)
  })

  it('样本里原来没有五项格式：在样本上五项都不成立（核对不会因为样本本来就是那样而通过）', () => {
    expect(docFormatProblems(sample().body)).toHaveLength(DOC_FORMAT_EDITS.length)
  })

  it('doc-slash 落笔的地方（M6-P3 S7）：锚点在样本里各只出现一次，所在的段落没有标题样式（回车新起的空段落是正文）；“五级标题”之后是样本最后的空段落；做完之后的正文算得出，样本原样时两条核对都不成立', () => {
    const { body } = sample()
    for (const [name, anchor] of [['keydown', DOC_SLASH.keydown.anchor], ['beforeinput', DOC_SLASH.beforeinput.anchor], ['Esc', DOC_SLASH.escape.anchor], ['非空段落', DOC_SLASH.nonEmpty.text]] as const) {
      expect(uniqueOffset(body.dataStream, anchor), `${name}：“${anchor}”在样本里只出现一次`).toBeDefined()
      const end = paragraphEndOf(body.dataStream, anchor)
      const paragraph = body.paragraphs.find(item => item.startIndex === end) as { readonly paragraphStyle?: Readonly<Record<string, unknown>> } | undefined
      expect(paragraph?.paragraphStyle?.namedStyleType, `${name}：“${anchor}”那一段不是标题`).toBeUndefined()
    }
    // 插入表格的锚点是 keydown 那一路留下的那一段，样本里原来没有
    expect(uniqueOffset(body.dataStream, DOC_SLASH.table.anchor)).toBeUndefined()
    const heading = paragraphEndOf(body.dataStream, DOC_SLASH.heading.after) + 1
    expect(body.paragraphs.at(-1)?.startIndex, '“五级标题”之后是样本最后的空段落').toBe(heading)
    expect(body.dataStream.slice(heading)).toBe('\r\n')
    const done = docSlashStream(body.dataStream)
    expect(done.length - body.dataStream.length).toBeGreaterThan(0)
    expect(docSlashProblems(body, body.dataStream)).toHaveLength(2)
  })

  it('doc-paste 落笔的地方（M6-P4 S8）：两个锚点在样本里各只出现一次、所在的段落没有标题样式；“五级标题”之后是样本最后的空段落；粘贴的文字样本里原来没有；做完之后的正文算得出', () => {
    const { body } = sample()
    const { web, textOnly, own } = DOC_PASTE
    for (const anchor of [web.anchor, textOnly.anchor]) {
      const end = paragraphEndOf(body.dataStream, anchor)
      const paragraph = body.paragraphs.find(item => item.startIndex === end) as { readonly paragraphStyle?: Readonly<Record<string, unknown>> } | undefined
      expect(paragraph?.paragraphStyle?.namedStyleType, `“${anchor}”那一段不是标题`).toBeUndefined()
    }
    expect(body.paragraphs.at(-1)?.startIndex, '“五级标题”之后是样本最后的空段落').toBe(paragraphEndOf(body.dataStream, own.after) + 1)
    for (const text of [web.heading, ...web.items, web.last, own.text, ...textOnly.text.split('\n')])
      expect(body.dataStream, `样本里原来没有“${text}”`).not.toContain(text)
    expect(docPasteStream(body.dataStream).length).toBeGreaterThan(body.dataStream.length)
    expect(docPasteProblems(body, body.dataStream).length, '样本原样时不成立').toBeGreaterThan(1)
  })
})

describe('加载时规范与拒收的样本（M6-P2 S6 spec §6）：各在一处与合规的样本不同', () => {
  /** 一份样本与合规样本不同的顶层键 */
  function differingKeys(text: string): string[] {
    const snapshot = JSON.parse(text) as Record<string, unknown>
    const base = sample() as unknown as Record<string, unknown>
    return Object.keys(base).filter(key => JSON.stringify(snapshot[key]) !== JSON.stringify(base[key]))
  }

  it('旧版式：只有版式不同，服务端的 doc-flavor 不放行', () => {
    expect(differingKeys(docTraditionalFor('unit-1'))).toEqual(['documentStyle'])
    expect((JSON.parse(docTraditionalFor('unit-1')) as Sample).documentStyle.documentFlavor).not.toBe(DOC_MODERN_FLAVOR)
  })

  it('页眉页脚：页眉、页脚与 documentStyle 里的 id 不同，页眉页脚不是深层为空', () => {
    const snapshot = JSON.parse(docHeaderFooterFor('unit-1')) as Sample
    expect(differingKeys(docHeaderFooterFor('unit-1')).sort()).toEqual(['documentStyle', 'footers', 'headers'])
    expect(isDeepEmpty(snapshot.headers) || isDeepEmpty(snapshot.footers)).toBe(false)
  })

  it('多余的分节符：只有正文不同；插在标题之后，服务端的 doc-section-break 不放行；去掉那一个字符、下标减一就回到合规的样本', () => {
    const snapshot = JSON.parse(docExtraSectionBreakFor('unit-1')) as Sample & { body: { textRuns: { st: number, ed: number }[] } }
    expect(differingKeys(docExtraSectionBreakFor('unit-1'))).toEqual(['body'])
    expect(snapshot.body.dataStream[EXTRA_SECTION_BREAK_AT]).toBe('\n')
    expect(docSectionBreaksAllowed(snapshot.body)).toBe(false)
    const back = (index: number): number => index > EXTRA_SECTION_BREAK_AT ? index - 1 : index
    const restored = {
      ...snapshot.body,
      dataStream: snapshot.body.dataStream.slice(0, EXTRA_SECTION_BREAK_AT) + snapshot.body.dataStream.slice(EXTRA_SECTION_BREAK_AT + 1),
      paragraphs: snapshot.body.paragraphs.map(paragraph => ({ ...paragraph, startIndex: back(paragraph.startIndex) })),
      textRuns: snapshot.body.textRuns.map(run => ({ ...run, st: back(run.st), ed: back(run.ed) })),
      sectionBreaks: [],
    }
    expect(restored).toEqual(sample().body)
  })

  it('没有条目的多余分节符（DEF-089 的③）：与有条目的那份只差条目；服务端的 doc-section-break 照样不放行', () => {
    const bare = JSON.parse(docBareSectionBreakFor('unit-1')) as Sample
    const withEntry = JSON.parse(docExtraSectionBreakFor('unit-1')) as Sample
    expect(bare.body.sectionBreaks).toEqual([])
    expect({ ...bare.body, sectionBreaks: withEntry.body.sectionBreaks }).toEqual(withEntry.body)
    expect(docSectionBreaksAllowed(bare.body)).toBe(false)
  })

  it('地址不被允许的链接：只有正文不同，链接在正文段落（第 4 段）里，地址被 doc@1 的链接规则拒收', () => {
    const snapshot = JSON.parse(docBadLinkFor('unit-1')) as Sample
    expect(differingKeys(docBadLinkFor('unit-1'))).toEqual(['body'])
    const [link] = snapshot.body.customRanges as { startIndex: number, endIndex: number, properties: { url: string } }[]
    const paragraphEnds = snapshot.body.paragraphs.map(paragraph => paragraph.startIndex)
    expect(paragraphEnds.findIndex(end => end >= (link?.startIndex ?? Number.NaN))).toBe(BAD_LINK_PARAGRAPH)
    expect(checkDocLinkRange(link)).toEqual({ ok: false, rule: 'link-address' })
  })
})

describe('大纲用的长文档（M6-P2 S8，US-M6-08）', () => {
  interface OutlineParagraph {
    readonly startIndex: number
    readonly paragraphId: string
    readonly paragraphStyle?: { readonly namedStyleType: number, readonly headingId: string, readonly outlineLevel?: number }
  }
  interface OutlineSample {
    readonly body: {
      readonly dataStream: string
      readonly paragraphs: readonly OutlineParagraph[]
      readonly customBlocks: readonly unknown[]
      readonly customRanges: readonly unknown[]
      readonly textRuns: readonly unknown[]
      readonly tables: readonly unknown[]
      readonly sectionBreaks: readonly unknown[]
      readonly customDecorations: readonly unknown[]
    }
  }
  const outline = JSON.parse(docOutlineSampleFor('unit-1')) as OutlineSample

  /** 段落的文字（不含结尾的 \r） */
  function textOf(paragraph: OutlineParagraph, index: number): string {
    const start = index === 0 ? 0 : (outline.body.paragraphs[index - 1]?.startIndex ?? Number.NaN) + 1
    return outline.body.dataStream.slice(start, paragraph.startIndex)
  }

  it('只有正文与样本不同；正文的键与样本相同，过得了 doc@1 的前提：没有分节符、图片、表格与链接，资源同样本，能算出规范化的内容', () => {
    const base = sample() as unknown as Record<string, unknown>
    const snapshot = outline as unknown as Record<string, unknown>
    expect(Object.keys(base).filter(key => JSON.stringify(snapshot[key]) !== JSON.stringify(base[key]))).toEqual(['body'])
    expect(Object.keys(outline.body)).toEqual(Object.keys(sample().body))
    expect([outline.body.customBlocks, outline.body.customRanges, outline.body.tables, outline.body.sectionBreaks, outline.body.textRuns, outline.body.customDecorations]).toEqual([[], [], [], [], [], []])
    expect(outline.body.dataStream.endsWith('\r\n')).toBe(true)
    expect([...outline.body.dataStream.replace(/\r/g, '').replace(/\n$/, '')].filter(char => char < ' ')).toEqual([])
    expect(() => canonicalContentText(docOutlineSampleFor('unit-1'), 'doc@1')).not.toThrow()
  })

  it('每段的 startIndex 是它结尾的 \\r，段落 id 各不相同；标题、副标题与一到五级标题各一段，带各不相同的 headingId，一到五级的 outlineLevel 是 0–4；其余是没有样式的正文', () => {
    const { paragraphs, dataStream } = outline.body
    expect(paragraphs.every(paragraph => dataStream[paragraph.startIndex] === '\r')).toBe(true)
    expect(paragraphs.map(paragraph => paragraph.startIndex)).toEqual([...dataStream].flatMap((char, index) => char === '\r' ? [index] : []))
    expect(new Set(paragraphs.map(paragraph => paragraph.paragraphId)).size).toBe(paragraphs.length)
    const headings = paragraphs.flatMap((paragraph, index) => paragraph.paragraphStyle === undefined ? [] : [{ text: textOf(paragraph, index), ...paragraph.paragraphStyle }])
    expect(headings.map(({ text, namedStyleType, outlineLevel }) => ({ text, namedStyleType, outlineLevel }))).toEqual([
      { text: DOC_OUTLINE_HEADINGS.title, namedStyleType: 2, outlineLevel: undefined },
      { text: DOC_OUTLINE_HEADINGS.subtitle, namedStyleType: 3, outlineLevel: undefined },
      ...DOC_OUTLINE_HEADINGS.levels.map((text, level) => ({ text, namedStyleType: 4 + level, outlineLevel: level })),
    ])
    expect(new Set(headings.map(heading => heading.headingId)).size).toBe(headings.length)
    expect(headings.every(heading => /^\w{6}$/.test(heading.headingId))).toBe(true)
  })

  it('正文各段不同、在标题之间与文末各有几段：最后一个标题之后也有正文；第 3 段正文在副标题与一级标题之间', () => {
    const texts = outline.body.paragraphs.map((paragraph, index) => textOf(paragraph, index))
    const bodies = outline.body.paragraphs.filter(paragraph => paragraph.paragraphStyle === undefined).map(paragraph => texts[outline.body.paragraphs.indexOf(paragraph)])
    expect(new Set(bodies).size).toBe(bodies.length)
    expect(texts.at(-1)).toBe(outlineBodyText(bodies.length))
    const at = texts.indexOf(outlineBodyText(3))
    expect(at).toBeGreaterThan(texts.indexOf(DOC_OUTLINE_HEADINGS.subtitle))
    expect(at).toBeLessThan(texts.indexOf(DOC_OUTLINE_HEADINGS.levels[0]))
    expect(outline.body.dataStream.split(outlineBodyText(3))).toHaveLength(2)
  })
})

describe('视图状态用的长文档（M6-P2 S11，审查 B 的推测）', () => {
  interface LongSample {
    readonly body: {
      readonly dataStream: string
      readonly paragraphs: readonly { readonly startIndex: number, readonly paragraphId: string, readonly paragraphStyle?: unknown }[]
      readonly customBlocks: readonly unknown[]
      readonly customRanges: readonly unknown[]
      readonly textRuns: readonly unknown[]
      readonly tables: readonly unknown[]
      readonly sectionBreaks: readonly unknown[]
      readonly customDecorations: readonly unknown[]
    }
  }
  const long = JSON.parse(docLongSampleFor('unit-1')) as LongSample

  it('只有正文与样本不同；正文的键与样本相同，过得了 doc@1 的前提：没有分节符、图片、表格与链接，资源同样本，能算出规范化的内容', () => {
    const base = sample() as unknown as Record<string, unknown>
    const snapshot = long as unknown as Record<string, unknown>
    expect(Object.keys(base).filter(key => JSON.stringify(snapshot[key]) !== JSON.stringify(base[key]))).toEqual(['body'])
    expect(Object.keys(long.body)).toEqual(Object.keys(sample().body))
    expect([long.body.customBlocks, long.body.customRanges, long.body.tables, long.body.sectionBreaks, long.body.textRuns, long.body.customDecorations]).toEqual([[], [], [], [], [], []])
    expect(() => canonicalContentText(docLongSampleFor('unit-1'), 'doc@1')).not.toThrow()
  })

  it('正文是一段接一段没有样式的长文：每段的 startIndex 是它结尾的 \\r，段落 id 各不相同；选区要找的那一段与首尾两段在正文里各只出现一次', () => {
    const { paragraphs, dataStream } = long.body
    expect(dataStream).toBe(`${Array.from({ length: LONG_DOC_PARAGRAPHS }, (_, index) => `${longDocText(index + 1)}\r`).join('')}\n`)
    expect(paragraphs.map(paragraph => paragraph.startIndex)).toEqual([...dataStream].flatMap((char, index) => char === '\r' ? [index] : []))
    expect(paragraphs.every(paragraph => paragraph.paragraphStyle === undefined)).toBe(true)
    expect(new Set(paragraphs.map(paragraph => paragraph.paragraphId)).size).toBe(LONG_DOC_PARAGRAPHS)
    for (const n of [1, LONG_DOC_TARGET_PARAGRAPH, LONG_DOC_PARAGRAPHS])
      expect(dataStream.split(longDocText(n)), `第 ${n} 段`).toHaveLength(2)
  })

  it('选区要找的那一段在文末附近，之后还有几十段：滚轮还能往下滚', () => {
    expect(LONG_DOC_TARGET_PARAGRAPH).toBeGreaterThan(LONG_DOC_PARAGRAPHS * 0.8)
    expect(LONG_DOC_PARAGRAPHS - LONG_DOC_TARGET_PARAGRAPH).toBeGreaterThanOrEqual(30)
  })
})
