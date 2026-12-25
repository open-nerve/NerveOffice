// 文字文档保存重开的回归样本（doc-roundtrip.ts，M6-P2 S9 spec §5.1；M6-P3 S4 spec §5.3 加了 P3 的 1 份）：原件与 M0 的相同，占位的换上与
// 换回互为逆运算；P3 的种子是它说的那张表格；收敛的形态与种子（M0 的为原件）逐项对照（基线清单与内容两头核对），合 doc@1 的规则
import type { DocRegressionSample } from './doc-roundtrip.ts'
import { readdirSync, readFileSync } from 'node:fs'
import { checkResources, DOC_MODERN_FLAVOR, DOC_TABLE_TOKENS, docSectionBreaksAllowed, isDeepEmpty } from '@nerve-office/contracts'
import { describe, expect, it } from 'vitest'
import { convergedTemplate, DOC_REGRESSION_SAMPLES, DOC_ROUNDTRIP_P3_SAMPLES, DOC_ROUNDTRIP_SAMPLES, instantiate, m0Original, p3Seed, ROUNDTRIP_IMAGES, ROUNDTRIP_UNIT_PLACEHOLDER, seedTemplate, withPlaceholders } from './doc-roundtrip.ts'

/** M0 的原件所在的目录（只读，作出处的核对） */
const M0_DIRECTORY = new URL('../../../spikes/m0/fixtures/doc/', import.meta.url)
/** 另存的原件所在的目录 */
const COPY_DIRECTORY = new URL('doc-roundtrip/m0/', import.meta.url)
/** P3 的种子所在的目录 */
const P3_DIRECTORY = new URL('doc-roundtrip/p3/', import.meta.url)

/** 一段文字在另一段里出现了几次 */
function count(text: string, part: string): number {
  return text.split(part).length - 1
}

const VALUES = { unitId: 'unit-Ab_12', images: ['/api/assets/11111111-1111-4111-8111-111111111111', '/api/assets/22222222-2222-4222-8222-222222222222'] }

describe('保存重开的回归样本：原件', () => {
  it('清单与 M0 的 v03 相同（7 份，先后也相同）；另存的目录里正好是这 7 份', () => {
    expect(DOC_ROUNDTRIP_SAMPLES).toEqual(['minimal', 'doc-text', 'doc-list', 'doc-hyperlink', 'doc-table', 'doc-drawing', 'doc-all'])
    expect(readdirSync(COPY_DIRECTORY).sort()).toEqual(DOC_ROUNDTRIP_SAMPLES.map(name => `${name}.json`).sort())
  })

  // 比较紧凑的写法：键、键的先后与取值都相同。只差空白——手写的 minimal 原件缩进 4 格，仓库的 JSON 格式要求 2 格（lint）
  it.each(DOC_ROUNDTRIP_SAMPLES)('%s：与 spikes/m0/fixtures/doc/ 的原件相同（紧凑的写法逐字节相同）', (name) => {
    const compact = (text: string): string => JSON.stringify(JSON.parse(text))
    expect(compact(m0Original(name))).toBe(compact(readFileSync(new URL(`${name}.json`, M0_DIRECTORY), 'utf8')))
  })

  it('P3 加的 1 份排在 M0 的 7 份之后；P3 的目录里正好是这 1 份', () => {
    expect(DOC_ROUNDTRIP_P3_SAMPLES).toEqual(['doc-table-text'])
    expect(DOC_REGRESSION_SAMPLES).toEqual([...DOC_ROUNDTRIP_SAMPLES, 'doc-table-text'])
    expect(readdirSync(P3_DIRECTORY)).toEqual(['doc-table-text.json'])
  })

  it('doc-table-text：一张 2 行 2 列的表格，各格是中英文，“中文”加粗、“English”设了颜色（S4 spec §5.3 由编辑器生成的种子）', () => {
    const body = parsed(p3Seed('doc-table-text')).body as { dataStream: string, tables: unknown[], textRuns: { st: number, ed: number, ts: { bl?: number, cl?: { rgb: string } } }[] }
    const { tableStart, rowStart, cellStart, cellEnd, rowEnd, tableEnd } = DOC_TABLE_TOKENS
    const row = (...cells: string[]): string => `${rowStart}${cells.map(text => `${cellStart}${text}\r\n${cellEnd}`).join('')}${rowEnd}`
    expect(body.dataStream).toBe(`\r${tableStart}${row('中文 abc', 'English 文字')}${row('混排 mixed', '最后一格')}${tableEnd}\r\n`)
    expect(body.tables).toHaveLength(1)
    const textOf = (runs: typeof body.textRuns): string[] => runs.map(run => body.dataStream.slice(run.st, run.ed))
    expect(textOf(body.textRuns.filter(run => run.ts.bl === 1))).toEqual(['中文'])
    expect(textOf(body.textRuns.filter(run => run.ts.cl?.rgb === '#c81e1e'))).toEqual(['English'])
  })
})

describe('保存重开的回归样本：占位', () => {
  it.each(DOC_ROUNDTRIP_SAMPLES)('%s：种子是紧凑的 JSON，与原件只差占位；unitId 的每一处（顶层、图片与图片资源里）与 M0 的图片地址都换成了占位', (name) => {
    const original = m0Original(name)
    const { id } = JSON.parse(original) as { id: string }
    const seed = seedTemplate(name)
    expect(seed).toBe(JSON.stringify(JSON.parse(seed)))
    expect(seed).not.toContain(id)
    expect(seed).not.toContain('/fixtures-assets/')
    expect(count(seed, ROUNDTRIP_UNIT_PLACEHOLDER)).toBe(count(original, id))
    for (const image of ROUNDTRIP_IMAGES)
      expect(count(seed, image.placeholder)).toBe(count(original, image.m0))
    const restored = ROUNDTRIP_IMAGES.reduce((text, image) => text.replaceAll(image.placeholder, image.m0), seed.replaceAll(ROUNDTRIP_UNIT_PLACEHOLDER, id))
    expect(JSON.parse(restored)).toEqual(JSON.parse(original))
  })

  it('doc-table-text（P3）：种子是紧凑的 JSON，与另存的只差空白；unitId 已是占位', () => {
    const seed = seedTemplate('doc-table-text')
    expect(seed).toBe(JSON.stringify(JSON.parse(p3Seed('doc-table-text'))))
    expect(parsed(seed).id).toBe(ROUNDTRIP_UNIT_PLACEHOLDER)
  })

  it('带图片的两份各有两张图（顶层与图片资源里各一处），其余几份（含 P3 的）没有图片、unitId 只在顶层', () => {
    for (const name of DOC_REGRESSION_SAMPLES) {
      const seed = seedTemplate(name)
      const withImages = name === 'doc-drawing' || name === 'doc-all'
      for (const image of ROUNDTRIP_IMAGES)
        expect(count(seed, image.placeholder), `${name} ${image.placeholder}`).toBe(withImages ? 2 : 0)
      expect(count(seed, ROUNDTRIP_UNIT_PLACEHOLDER), name).toBe(withImages ? 9 : 1)
    }
  })

  it('换上本次的值、再换回占位，回到原样；两张图片各换各的', () => {
    for (const name of DOC_REGRESSION_SAMPLES) {
      const seed = seedTemplate(name)
      const instance = instantiate(seed, VALUES)
      // 不留占位（正文里的 paragraphId 本来就有带两个下划线的，只看占位本身）
      for (const placeholder of [ROUNDTRIP_UNIT_PLACEHOLDER, ...ROUNDTRIP_IMAGES.map(image => image.placeholder)])
        expect(instance).not.toContain(placeholder)
      expect((JSON.parse(instance) as { id: string }).id).toBe(VALUES.unitId)
      expect(withPlaceholders(instance, VALUES)).toBe(seed)
    }
    const drawing = instantiate(seedTemplate('doc-drawing'), VALUES)
    expect(count(drawing, VALUES.images[0] ?? '')).toBe(2)
    expect(count(drawing, VALUES.images[1] ?? '')).toBe(2)
  })

  it('图片的数目与本次上传的不一致时报错（不悄悄地留下占位）', () => {
    expect(() => instantiate(seedTemplate('doc-all'), { unitId: 'u', images: ['/api/assets/x'] })).toThrow(/图片/)
    expect(() => withPlaceholders(seedTemplate('doc-all'), { unitId: 'u', images: [] })).toThrow(/图片/)
  })
})

type Json = Record<string, unknown>

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null
}

/** 资源的 data 展开（JSON），深层为空的写成空串：空串、空对象、只有空值的对象在内容上等价（同 M0 v03 的空值等价） */
function expanded(snapshot: Json): Json {
  const resources = snapshot.resources
  if (!Array.isArray(resources))
    return snapshot
  return {
    ...snapshot,
    resources: (resources as { name: string, data: string }[]).map(({ name, data }) => {
      const parsed = data === '' ? '' : JSON.parse(data) as unknown
      return { name, data: isDeepEmpty(parsed) ? '' : parsed }
    }),
  }
}

/** 两份快照之间的差异：种类与路径，写法同 M0 v03（"added $.body.sectionBreaks[0].sectionId"） */
function differences(before: unknown, after: unknown, path = '$', out: string[] = []): string[] {
  if (Object.is(before, after))
    return out
  if (isObject(before) && isObject(after) && Array.isArray(before) === Array.isArray(after)) {
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      const next = Array.isArray(before) ? `${path}[${key}]` : `${path}.${key}`
      if (!(key in after))
        out.push(`removed ${next}`)
      else if (!(key in before))
        out.push(`added ${next}`)
      else
        differences(before[key], after[key], next, out)
    }
    return out
  }
  out.push(`changed ${path}`)
  return out
}

/**
 * 收敛的形态与种子（M0 的为原件换成占位之后）的差异，逐条写明（同 M0 的 v03-baselines.ts；资源的 data 展开比较，空值等价的不算）：多一条少一条
 * 都失败。SDK 1.0.1 上，经 SDK 保存的 7 份（M0 的 6 份与 P3 由编辑器生成的 1 份）没有差异（紧凑的写法逐字节相同）；手写的种子 minimal 是
 * SDK 第一次打开时补上的默认项、分节符的 id 与空的资源，与 M0 记下的 24 条相同（spikes/m0/e2e/v03-baselines.ts 的 doc/minimal；分节符的 id
 * 每次打开随机生成，重新生成收敛的形态时这一项的取值会变，内容不变）。内容另由下面的逐项对照核对，不靠这份清单：差异落到内容上就是 SDK 改了
 * 数据，停下汇报（A02 的高风险发现），不改基线了事
 */
const BASELINES: Readonly<Record<DocRegressionSample, readonly string[]>> = {
  'minimal': [
    'added $.body.sectionBreaks[0].sectionId',
    'added $.documentStyle.autoHyphenation',
    'added $.documentStyle.doNotHyphenateCaps',
    'added $.documentStyle.consecutiveHyphenLimit',
    'added $.documentStyle.defaultHeaderId',
    'added $.documentStyle.defaultFooterId',
    'added $.documentStyle.evenPageHeaderId',
    'added $.documentStyle.evenPageFooterId',
    'added $.documentStyle.firstPageHeaderId',
    'added $.documentStyle.firstPageFooterId',
    'added $.documentStyle.evenAndOddHeaders',
    'added $.documentStyle.useFirstPageHeaderFooter',
    'added $.documentStyle.marginHeader',
    'added $.documentStyle.marginFooter',
    'added $.documentStyle.renderConfig',
    'added $.tableSource',
    'added $.drawings',
    'added $.drawingsOrder',
    'added $.headers',
    'added $.footers',
    'added $.notes',
    'added $.noteSettings',
    'added $.settings',
    'added $.resources',
  ],
  'doc-text': [],
  'doc-list': [],
  'doc-hyperlink': [],
  'doc-table': [],
  'doc-drawing': [],
  'doc-all': [],
  'doc-table-text': [],
}

/** 深层为空的写成 undefined：没有这一项与它是空的在内容上等价 */
function nonEmpty(value: unknown): unknown {
  return isDeepEmpty(value) ? undefined : value
}

/**
 * 快照的内容（spec §5.1 逐项相同的部分）：正文的字符、段落与文字的样式（列表的项在段落上）、链接等区间、图片等块、表格、分节符的位置，
 * 表格与图片的数据，以及资源（按名称，深层为空的不列）
 */
function contentOf(snapshot: Json): unknown {
  const body = (snapshot.body ?? {}) as Json
  const sectionBreaks = (body.sectionBreaks ?? []) as { startIndex: number }[]
  const resources = ((snapshot.resources ?? []) as { name: string, data: string }[])
    .map(({ name, data }) => [name, data === '' ? '' : JSON.parse(data) as unknown] as const)
    .filter(([, data]) => !isDeepEmpty(data))
    .sort(([a], [b]) => a.localeCompare(b))
  return {
    dataStream: body.dataStream,
    paragraphs: nonEmpty(body.paragraphs),
    textRuns: nonEmpty(body.textRuns),
    customRanges: nonEmpty(body.customRanges),
    customBlocks: nonEmpty(body.customBlocks),
    customDecorations: nonEmpty(body.customDecorations),
    tables: nonEmpty(body.tables),
    sectionBreaks: sectionBreaks.map(item => item.startIndex),
    tableSource: nonEmpty(snapshot.tableSource),
    drawings: nonEmpty(snapshot.drawings),
    drawingsOrder: nonEmpty(snapshot.drawingsOrder),
    lists: nonEmpty(snapshot.lists),
    resources,
  }
}

function parsed(text: string): Json {
  return JSON.parse(text) as Json
}

describe('保存重开的回归样本：收敛的形态与种子（M0 的为原件）', () => {
  it.each(DOC_REGRESSION_SAMPLES)('%s：差异正好是基线清单里的几条', (name) => {
    expect(differences(expanded(parsed(seedTemplate(name))), expanded(parsed(convergedTemplate(name))))).toEqual(BASELINES[name])
  })

  it.each(DOC_REGRESSION_SAMPLES)('%s：内容逐项相同（正文的字符、段落、文字样式、区间、块、表格、分节符的位置、图片与资源）', (name) => {
    expect(contentOf(parsed(convergedTemplate(name)))).toEqual(contentOf(parsed(seedTemplate(name))))
  })

  it('经 SDK 保存的 7 份（M0 的 6 份与 P3 的 1 份）：收敛的形态与种子的紧凑写法逐字节相同（基线清单为空的就是这几份）', () => {
    const unchanged = DOC_REGRESSION_SAMPLES.filter(name => BASELINES[name].length === 0)
    expect(unchanged).toEqual(['doc-text', 'doc-list', 'doc-hyperlink', 'doc-table', 'doc-drawing', 'doc-all', 'doc-table-text'])
    for (const name of unchanged)
      expect(convergedTemplate(name), name).toBe(seedTemplate(name))
  })

  it('基线里与内容同名的几条只是整项补上的空值（minimal 原来没有这几项）', () => {
    const converged = parsed(convergedTemplate('minimal'))
    for (const key of ['tableSource', 'drawings', 'drawingsOrder', 'headers', 'footers', 'notes', 'noteSettings', 'settings', 'resources'])
      expect(isDeepEmpty(key === 'resources' ? (converged.resources as { data: string }[]).map(item => item.data === '' ? '' : JSON.parse(item.data) as unknown) : converged[key]), key).toBe(true)
  })

  it.each(DOC_REGRESSION_SAMPLES)('%s：收敛的形态合 doc@1 的规则（MODERN、没有页眉页脚、分节符合规、资源是 doc@1 的 5 项）：加载时的规范不改它，打开不算修改', (name) => {
    const snapshot = parsed(convergedTemplate(name))
    expect((snapshot.documentStyle as Json).documentFlavor).toBe(DOC_MODERN_FLAVOR)
    expect(isDeepEmpty(snapshot.headers) && isDeepEmpty(snapshot.footers)).toBe(true)
    expect(docSectionBreaksAllowed(snapshot.body)).toBe(true)
    expect(checkResources(snapshot.resources, 'doc@1')).toMatchObject({ ok: true, present: ['DOC_DRAWING_PLUGIN', 'DOC_HYPER_LINK_PLUGIN', 'DOC_NOTE_PLUGIN', 'DOC_OBJECT_PERMISSION_PLUGIN', 'DOC_WORD_STYLES_PLUGIN'] })
  })

  it('收敛的形态是紧凑的 JSON，只带占位：没有 M0 的 unitId 与图片地址', () => {
    for (const name of DOC_REGRESSION_SAMPLES) {
      const text = convergedTemplate(name)
      expect(text).toBe(JSON.stringify(JSON.parse(text)))
      expect(parsed(text).id).toBe(ROUNDTRIP_UNIT_PLACEHOLDER)
      expect(text).not.toContain('/fixtures-assets/')
      expect(text).not.toContain('m0-doc-')
    }
  })
})
