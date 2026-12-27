// 文字文档（doc@1）的服务端规则（M6-P1 S3、S4 spec §3）：经 PROFILE_SNAPSHOT_RULES['doc@1'] 逐项核对，同时核对档案的装配。
// 整条检查的先后、M0 样本不误拒与内容哈希在 snapshot-inspection.test.ts
import type { SnapshotImageLocation, SnapshotLinkLocation } from '@nerve-office/contracts'
import type { CheckedStructure, EmbeddedJson } from './snapshot-checks.ts'
import { HYPERLINK_RANGE_TYPE, sheetSnapshotFor } from '@nerve-office/contracts'
import { describe, expect, it } from 'vitest'
import { docSnapshot, savedDocResources } from './doc-snapshot.test-support.ts'
import { embeddedJson, PROFILE_SNAPSHOT_RULES } from './snapshot-checks.ts'

const UNIT_ID = '0199a2c4-1f2e-4a3b-8c4d-5e6f7a8b9c0d'
const ASSET = '/api/assets/0199a2c4-1f2e-4a3b-8c4d-5e6f7a8b9c0d'
const DOC = PROFILE_SNAPSHOT_RULES['doc@1']
/** Univer 的 CustomRangeType：FIELD 1、BOOKMARK 3 */
const FIELD_RANGE_TYPE = 1
const BOOKMARK_RANGE_TYPE = 3

function doc(overrides: Record<string, unknown> = {}, body: Record<string, unknown> = {}): Record<string, unknown> {
  return docSnapshot(UNIT_ID, overrides, body)
}

function checked(snapshot: unknown): CheckedStructure {
  const result = DOC.structure(snapshot)
  if (result === undefined)
    throw new Error('结构不对')
  return result
}

function embedded(snapshot: unknown): readonly EmbeddedJson[] {
  const values = embeddedJson(snapshot, { entries: 0 })
  if (typeof values === 'string')
    throw new Error(`资源超限：${values}`)
  return values
}

function content(snapshot: unknown): string {
  const check = DOC.content(checked(snapshot))
  return check.ok ? 'ok' : check.rule
}

function links(snapshot: unknown): { readonly rule: string, readonly linkLocations?: readonly SnapshotLinkLocation[] } {
  const check = DOC.links(checked(snapshot))
  return check.ok ? { rule: 'ok' } : { rule: check.rule, linkLocations: check.linkLocations }
}

function consistency(snapshot: unknown): string {
  const check = DOC.consistency(checked(snapshot), embedded(snapshot))
  return check.ok ? 'ok' : check.rule
}

function images(snapshot: unknown): readonly SnapshotImageLocation[] {
  return DOC.imageLocations(checked(snapshot), embedded(snapshot))
}

function link(startIndex: number, url: unknown, rangeId: unknown = `r${startIndex}`): Record<string, unknown> {
  return { startIndex, endIndex: startIndex + 1, rangeId, rangeType: HYPERLINK_RANGE_TYPE, properties: { url } }
}

function field(fieldType: unknown, startIndex = 0): Record<string, unknown> {
  return { startIndex, endIndex: startIndex + 1, rangeId: `f${startIndex}`, rangeType: FIELD_RANGE_TYPE, wholeEntity: false, properties: { fieldType, instruction: `${String(fieldType)} \\h` } }
}

describe('文字文档的结构（doc@1 的 structure）', () => {
  it('SDK 保存的形状通过，unitId 是顶层的 id；只有 id、body 与 dataStream 也通过（M0 手写的种子）', () => {
    expect(checked(doc()).unitId).toBe(UNIT_ID)
    expect(DOC.structure({ id: UNIT_ID, body: { dataStream: '\r\n' } })?.unitId).toBe(UNIT_ID)
  })

  it.each([
    ['表格的模板', JSON.parse(sheetSnapshotFor(UNIT_ID)) as unknown],
    ['不是对象', []],
    ['null', null],
    ['id 是空串', doc({ id: '' })],
    ['id 不是字符串', doc({ id: 7 })],
    ['没有正文', doc({ body: undefined })],
    ['正文是数组', doc({ body: [] })],
    ['dataStream 不是字符串', doc({}, { dataStream: 1 })],
    ['没有 dataStream', doc({}, { dataStream: undefined })],
    ['paragraphs 不是数组', doc({}, { paragraphs: {} })],
    ['sectionBreaks 是 null', doc({}, { sectionBreaks: null })],
    ['tables 是对象', doc({}, { tables: {} })],
    ['customRanges 是字符串', doc({}, { customRanges: 'x' })],
    ['customBlocks 是 null', doc({}, { customBlocks: null })],
    ['documentStyle 是数组', doc({ documentStyle: [] })],
    ['headers 是字符串', doc({ headers: 'x' })],
    ['footers 是 null', doc({ footers: null })],
    ['drawings 是数组', doc({ drawings: [] })],
    ['drawingsOrder 是对象', doc({ drawingsOrder: {} })],
  ])('不通过：%s', (_case, snapshot) => {
    expect(DOC.structure(snapshot)).toBeUndefined()
  })
})

describe('文字文档的版式、页眉页脚、脚注尾注、分节符与目录块（doc@1 的 content）', () => {
  it('SDK 保存的形状通过', () => {
    expect(content(doc())).toBe('ok')
  })

  it.each([0, 1, 3, '2', null])('doc-flavor：documentFlavor 是 %j', (documentFlavor) => {
    expect(content(doc({ documentStyle: { documentFlavor } }))).toBe('doc-flavor')
  })

  it('doc-flavor：没有 documentFlavor，或者没有 documentStyle', () => {
    expect(content(doc({ documentStyle: {} }))).toBe('doc-flavor')
    expect(content(doc({ documentStyle: undefined }))).toBe('doc-flavor')
  })

  it('doc-header-footer：有一个页眉或页脚，里面有正文；深层为空的照常通过，documentStyle 里页眉页脚的 id 不单独判', () => {
    expect(content(doc({ headers: { h1: { headerId: 'h1', body: { dataStream: '页眉\r\n' } } } }))).toBe('doc-header-footer')
    expect(content(doc({ footers: { f1: { footerId: 'f1', body: { dataStream: '\r\n' } } } }))).toBe('doc-header-footer')
    expect(content(doc({ headers: { h1: {} }, footers: { f1: { body: {} } } }))).toBe('ok')
    expect(content(doc({ headers: undefined, footers: undefined, documentStyle: { documentFlavor: 2, defaultHeaderId: 'h1', defaultFooterId: 'f1' } }))).toBe('ok')
  })

  it('doc-notes：有一条脚注，或者 docx 的脚注尾注；noteSettings 不判', () => {
    expect(content(doc({ notes: { n1: { noteId: 'n1', type: 'footnote', body: { dataStream: '注\r\n' } } } }))).toBe('doc-notes')
    expect(content(doc({ footnotes: { n1: { noteId: 'n1', type: 'normal', body: { dataStream: '注\r\n' } } } }))).toBe('doc-notes')
    expect(content(doc({ endnotes: { n1: { noteId: 'n1' } } }))).toBe('doc-notes')
    expect(content(doc({ notes: { n1: {} }, footnotes: {}, endnotes: [], noteSettings: { footnote: { numberFormat: 'decimal' } } }))).toBe('ok')
  })

  it('noteSettings 的分隔符、续接分隔符与续接说明带正文与链接区间也放行（M6-P2 S9，DEF-090：没有脚注尾注时 SDK 不排它们，三个浏览器实测不显示）', () => {
    const decoration = (url: string): Record<string, unknown> => ({
      dataStream: '分隔符\r\n',
      paragraphs: [{ startIndex: 3 }],
      sectionBreaks: [{ startIndex: 4 }],
      customRanges: [{ ...link(0, url), endIndex: 2 }],
    })
    const noteSettings = {
      footnote: { separator: decoration('https://example.com/'), continuationSeparator: decoration('javascript:alert(1)'), continuationNotice: decoration('https://example.com/') },
      endnote: { separator: decoration('https://example.com/'), continuationSeparator: decoration('https://example.com/'), continuationNotice: decoration('javascript:alert(1)') },
    }
    // 链接检查只看正文的 customRanges：这里的地址不被允许也放行，因为它们不显示、点不到（note-settings.spec.ts 长期锁定这一点）
    expect(content(doc({ noteSettings }))).toBe('ok')
    expect(links(doc({ noteSettings }))).toEqual({ rule: 'ok' })
  })

  it('页眉页脚先于脚注尾注：两样都有时是 doc-header-footer', () => {
    expect(content(doc({ headers: { h1: { headerId: 'h1' } }, notes: { n1: { noteId: 'n1' } } }))).toBe('doc-header-footer')
  })

  describe('doc-section-break：表格控制符的结构对，单元格之外的分节符恰好一个、在文末（判定在 contracts 的 doc-sections.ts，S9 spec §3.1）', () => {
    // dataStream 是“第一段\r第二段\r\n”，文末的 \n 在 8
    it('文末一个，有没有条目都通过', () => {
      expect(content(doc())).toBe('ok')
      expect(content(doc({}, { sectionBreaks: [{ startIndex: 8 }] }))).toBe('ok')
    })

    it('条目写法不对（不指向 \\n、下标不是非负整数、不是对象）或重复（文末的也算）：不通过', () => {
      expect(content(doc({}, { sectionBreaks: [{ startIndex: 3 }] }))).toBe('doc-section-break')
      expect(content(doc({}, { sectionBreaks: [{ startIndex: 3 }, { startIndex: 8 }] }))).toBe('doc-section-break')
      expect(content(doc({}, { sectionBreaks: [{ startIndex: 8 }, { startIndex: 8 }] }))).toBe('doc-section-break')
      expect(content(doc({}, { sectionBreaks: [{}] }))).toBe('doc-section-break')
      expect(content(doc({}, { sectionBreaks: ['x'] }))).toBe('doc-section-break')
      expect(content(doc({}, { sectionBreaks: [{ startIndex: 8.5 }] }))).toBe('doc-section-break')
    })

    it('文末不是分节符、正文里多一个 \\n（没有条目也算）：不通过', () => {
      expect(content(doc({}, { dataStream: '第一段\r第二段\r' }))).toBe('doc-section-break')
      expect(content(doc({}, { dataStream: '第一段\r\n第二段\r\n', paragraphs: [{ startIndex: 3 }, { startIndex: 8 }] }))).toBe('doc-section-break')
    })

    // 表格的写法同 SDK（docs-ui 的 buildDocTableInsertBody，M0 的 doc-table 样本）：表格开始 \x1A、行开始 \x1B，单元格是单元格开始 \x1C、
    // 一个段落与一个分节符 \r\n、单元格结束 \x1D，行结束 \x0E、表格结束 \x0F
    const CELL = '\x1C\r\n\x1D'
    /** 一行两格。下标：0 \x1A、1 \x1B、2 \x1C、3 \r、4 \n、5 \x1D、6 \x1C、7 \r、8 \n、9 \x1D、10 \x0E、11 \x0F */
    const TABLE = `\x1A\x1B${CELL}${CELL}\x0E\x0F`
    /** 前面一段、表格、表格之后的段落与文末：12 \r、13 x、14 \r、15 \n（文末） */
    const WITH_TABLE = `${TABLE}\rx\r\n`

    it('SDK 写法的表格：单元格里的分节符（有没有条目）不算，表格之外照常数；tables 的条目不参与判断', () => {
      expect(content(doc({}, { dataStream: WITH_TABLE, paragraphs: [], sectionBreaks: [{ startIndex: 4 }, { startIndex: 8 }] }))).toBe('ok')
      expect(content(doc({}, { dataStream: WITH_TABLE, paragraphs: [], sectionBreaks: [{ startIndex: 4 }, { startIndex: 8 }, { startIndex: 15 }] }))).toBe('ok')
      expect(content(doc({}, { dataStream: WITH_TABLE, paragraphs: [], tables: [{ startIndex: 0, endIndex: 12, tableId: 't1' }] }))).toBe('ok')
      expect(content(doc({}, { dataStream: WITH_TABLE, paragraphs: [], tables: [{ startIndex: 3, endIndex: 5, tableId: 'bogus' }] }))).toBe('ok')
      expect(content(doc({}, { dataStream: `${TABLE}\rx\r\n\r\n`, paragraphs: [] }))).toBe('doc-section-break')
    })

    it('嵌套的表格：内表格在外表格的单元格里，通过；不在单元格里不通过', () => {
      expect(content(doc({}, { dataStream: `\x1A\x1B\x1C${TABLE}\r\n\x1D\x0E\x0F\r\n`, paragraphs: [] }))).toBe('ok')
      expect(content(doc({}, { dataStream: `\x1A${TABLE}\x0F\r\n`, paragraphs: [] }))).toBe('doc-section-break')
    })

    it('DEF-089 的三种：盖住两表之间正文的伪造区间、自造的一对不带行与单元格的控制符、没有条目的 \\n，都不通过', () => {
      const between = `${TABLE}\r中间\r\n${TABLE}\r\n`
      const covered = between.indexOf('\n', between.indexOf('中间'))
      expect(content(doc({}, { dataStream: between, paragraphs: [], tables: [{ startIndex: 0, endIndex: between.lastIndexOf('\x0F') + 1 }], sectionBreaks: [{ startIndex: covered }] }))).toBe('doc-section-break')
      expect(content(doc({}, { dataStream: 'ab\x1A\n\x0F\rcd\n', paragraphs: [], tables: [{ startIndex: 2, endIndex: 5 }], sectionBreaks: [{ startIndex: 3 }, { startIndex: 8 }] }))).toBe('doc-section-break')
      expect(content(doc({}, { dataStream: '第一段\r\n第二段\r\n', paragraphs: [{ startIndex: 3 }, { startIndex: 8 }], sectionBreaks: [{ startIndex: 9 }] }))).toBe('doc-section-break')
    })

    it('表格控制符的结构不对：单元格里没有分节符、行不在表格里、没有关闭，都不通过', () => {
      expect(content(doc({}, { dataStream: '\x1A\x1B\x1C\r\x1D\x0E\x0F\r\n', paragraphs: [] }))).toBe('doc-section-break')
      expect(content(doc({}, { dataStream: `\x1B${CELL}\x0E\r\n`, paragraphs: [] }))).toBe('doc-section-break')
      expect(content(doc({}, { dataStream: `\x1A\x1B${CELL}\x0E\r\n`, paragraphs: [] }))).toBe('doc-section-break')
    })

    it('规模：十万个表格、每个单元格一个分节符，一遍扫完', () => {
      const count = 100_000
      // 每份九个字符：一张一格的表格与表格之后的 \r；单元格的分节符在每份的第 4 位
      const dataStream = `${`\x1A\x1B${CELL}\x0E\x0F\r`.repeat(count)}x\r\n`
      const sectionBreaks = Array.from({ length: count }, (_, index) => ({ startIndex: index * 9 + 4 }))
      expect(content(doc({}, { dataStream, paragraphs: [], sectionBreaks }))).toBe('ok')
      expect(content(doc({}, { dataStream: `${dataStream.slice(0, -3)}\nx\r\n`, paragraphs: [], sectionBreaks }))).toBe('doc-section-break')
    })
  })

  describe('doc-toc：目录块的区间', () => {
    it('FIELD 区间的 fieldType 是 TOC 或 PAGEREF：不通过', () => {
      expect(content(doc({}, { customRanges: [field('TOC')] }))).toBe('doc-toc')
      expect(content(doc({}, { customRanges: [link(0, 'https://example.com/'), field('PAGEREF', 4)] }))).toBe('doc-toc')
    })

    it('别的字段、指向锚点的链接、书签、看不懂的项都不算（链接的规则另外核对）', () => {
      expect(content(doc({}, { customRanges: [field('PAGE'), field('toc'), field(undefined), link(0, '#heading'), { rangeType: BOOKMARK_RANGE_TYPE, rangeId: 'b1', startIndex: 0, endIndex: 1 }, null, 'x', { rangeType: FIELD_RANGE_TYPE }, { rangeType: FIELD_RANGE_TYPE, properties: 'TOC' }] }))).toBe('ok')
    })

    it('目录块排在分节符之后：两样都有时是 doc-section-break', () => {
      expect(content(doc({}, { sectionBreaks: [{ startIndex: 3 }], customRanges: [field('TOC')] }))).toBe('doc-section-break')
    })
  })

  it('先后：版式 → 页眉页脚 → 脚注尾注 → 分节符 → 目录块', () => {
    const all = doc({ documentStyle: { documentFlavor: 1 }, headers: { h: { headerId: 'h' } }, notes: { n: { noteId: 'n' } } }, { sectionBreaks: [{ startIndex: 3 }], customRanges: [field('TOC')] })
    expect(content(all)).toBe('doc-flavor')
    expect(content({ ...all, documentStyle: { documentFlavor: 2 } })).toBe('doc-header-footer')
    expect(content({ ...all, documentStyle: { documentFlavor: 2 }, headers: {} })).toBe('doc-notes')
  })
})

describe('文字文档里的链接（doc@1 的 links）：作用于正文的 customRanges，位置是段落', () => {
  it('规范写法的链接、锚点、别的种类的区间都通过；没有 customRanges 也通过', () => {
    expect(links(doc({}, { customRanges: [link(0, 'https://example.com/'), link(4, '#title'), field('PAGE')] }))).toEqual({ rule: 'ok' })
    expect(links(doc({}, { customRanges: undefined }))).toEqual({ rule: 'ok' })
  })

  it('一条链接在中间断开（按回车、插图片）之后，SDK 把后一截写成 原 id$1：照收（M6-P4 S3，不收的话这份文档就存不了）', () => {
    expect(links(doc({}, { customRanges: [link(0, 'https://example.com/', 'r1'), link(4, 'https://example.com/', 'r1$1')] }))).toEqual({ rule: 'ok' })
    expect(links(doc({}, { customRanges: [link(0, 'https://example.com/', 'r1$')] }))).toEqual({ rule: 'link-range-id', linkLocations: [{ kind: 'paragraph', paragraph: 0 }] })
  })

  it('每一条链接规则报出区间起点所在的段落（从 0 起：第一个 startIndex 不小于区间起点的段落）', () => {
    expect(links(doc({}, { customRanges: [link(0, 'https://example.com')] }))).toEqual({ rule: 'link-address', linkLocations: [{ kind: 'paragraph', paragraph: 0 }] })
    expect(links(doc({}, { customRanges: [link(3, 'javascript:alert(1)')] }))).toEqual({ rule: 'link-address', linkLocations: [{ kind: 'paragraph', paragraph: 0 }] })
    expect(links(doc({}, { customRanges: [link(4, 'https://example.com/', 'bad id')] }))).toEqual({ rule: 'link-range-id', linkLocations: [{ kind: 'paragraph', paragraph: 1 }] })
    expect(links(doc({}, { customRanges: [link(5, 42)] }))).toEqual({ rule: 'link-structure', linkLocations: [{ kind: 'paragraph', paragraph: 1 }] })
  })

  it('看不懂的位置说“文档里别的位置”：区间不是对象、起点不是非负整数、起点在最后一段之后', () => {
    expect(links(doc({}, { customRanges: [null] }))).toEqual({ rule: 'link-structure', linkLocations: [{ kind: 'document' }] })
    expect(links(doc({}, { customRanges: [{ ...link(0, 'x'), startIndex: '0' }] }))).toEqual({ rule: 'link-address', linkLocations: [{ kind: 'document' }] })
    expect(links(doc({}, { customRanges: [link(-1, 'x')] }))).toEqual({ rule: 'link-address', linkLocations: [{ kind: 'document' }] })
    expect(links(doc({}, { customRanges: [link(8, 'x')] }))).toEqual({ rule: 'link-address', linkLocations: [{ kind: 'document' }] })
  })

  it('段落的数组没排好也按文档里的先后算；写法不对的段落不算', () => {
    const paragraphs = [{ startIndex: 7 }, null, { startIndex: 'x' }, { startIndex: 3 }]
    expect(links(doc({}, { paragraphs, customRanges: [link(4, 'x')] }))).toEqual({ rule: 'link-address', linkLocations: [{ kind: 'paragraph', paragraph: 1 }] })
  })

  it('第一条不满足的规则是结果；同一条规则的位置去重，至多五个；别的规则的区间不收', () => {
    const paragraphs = Array.from({ length: 8 }, (_, index) => ({ startIndex: index * 2 + 1 }))
    const dataStream = `${'a\r'.repeat(8)}\n`
    const customRanges = [link(0, 'https://example.com/', 'bad id'), link(0, 'x'), link(1, 'y'), link(2, 'x'), link(4, 'x'), link(6, 'x'), link(8, 'x'), link(10, 'x'), link(12, 'x')]
    expect(links(doc({}, { dataStream, paragraphs, customRanges }))).toEqual({
      rule: 'link-range-id',
      linkLocations: [{ kind: 'paragraph', paragraph: 0 }],
    })
    expect(links(doc({}, { dataStream, paragraphs, customRanges: customRanges.slice(1) }))).toEqual({
      rule: 'link-address',
      linkLocations: [0, 1, 2, 3, 4].map(paragraph => ({ kind: 'paragraph', paragraph })),
    })
  })
})

describe('文字文档里的图片地址（doc@1 的 imageLocations）', () => {
  function drawing(id: string, source: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return { drawingId: id, unitId: UNIT_ID, subUnitId: UNIT_ID, imageSourceType: 'URL', source, ...overrides }
  }

  function withDrawings(drawings: Record<string, unknown>, order = Object.keys(drawings)): Record<string, unknown> {
    return doc({ drawings, drawingsOrder: order, resources: savedDocResources(JSON.stringify({ data: drawings, order })) })
  }

  it('平台地址通过：顶层 drawings 与资源里的都是', () => {
    expect(images(withDrawings({ img1: drawing('img1', ASSET) }))).toEqual([])
  })

  it('外链：顶层 drawings 里的一张说是哪一张，资源里的同一张说是第几项资源', () => {
    expect(images(withDrawings({ img1: drawing('img1', ASSET), img2: drawing('img2', 'https://evil.example/a.png') }))).toEqual([
      { kind: 'doc-drawing', drawingId: 'img2' },
      { kind: 'resource', resourceIndex: 3 },
    ])
  })

  it('drawingId 与键不同、键不合写法：说“文档里别的位置”；正文等别处的 source 也是', () => {
    expect(images(withDrawings({ img1: drawing('other', 'data:image/png;base64,AAAA') }))).toEqual([{ kind: 'document' }, { kind: 'resource', resourceIndex: 3 }])
    expect(images(doc({ drawings: { 'a/b': drawing('a/b', 'x') }, resources: savedDocResources() }))).toEqual([{ kind: 'document' }])
    expect(images(doc({}, { customBlocks: [{ startIndex: 0, blockId: 'b', source: 'x' }] }))).toEqual([{ kind: 'document' }])
  })

  it('只有资源里是外链（与顶层不一致）：位置是那一项资源', () => {
    const drawings = { img1: drawing('img1', ASSET) }
    const snapshot = doc({ drawings, drawingsOrder: ['img1'], resources: savedDocResources(JSON.stringify({ data: { img1: drawing('img1', '/fixtures-assets/a.png') }, order: ['img1'] })) })
    expect(images(snapshot)).toEqual([{ kind: 'resource', resourceIndex: 3 }])
  })
})

describe('资源与正文的交叉核对（doc@1 的 consistency，规则 resource-mismatch）', () => {
  const LINKS = [link(0, 'https://a.example/', 'r1'), link(4, 'mailto:x@example.com', 'r2')]
  const AS_SAVED_LINKS = JSON.stringify({ links: [{ id: 'r1', payload: 'https://a.example/' }, { id: 'r2', payload: 'mailto:x@example.com' }] })

  function linked(data: string, ranges: readonly unknown[] = LINKS): Record<string, unknown> {
    return doc({ resources: savedDocResources(undefined, data) }, { customRanges: ranges })
  }

  it('链接资源与正文的链接按出现的先后一一对应：通过；只看链接，别的种类的区间不算；每一项多出的键不看', () => {
    expect(consistency(linked(AS_SAVED_LINKS))).toBe('ok')
    expect(consistency(linked(AS_SAVED_LINKS, [LINKS[0], field('PAGE'), { rangeType: BOOKMARK_RANGE_TYPE, rangeId: 'b' }, LINKS[1]]))).toBe('ok')
    expect(consistency(linked(JSON.stringify({ links: [{ id: 'r1', payload: 'https://a.example/', extra: 1 }, { id: 'r2', payload: 'mailto:x@example.com' }], extra: true })))).toBe('ok')
    expect(consistency(linked('{"links":[]}', []))).toBe('ok')
    expect(consistency(linked('', []))).toBe('ok')
  })

  it.each([
    ['地址不同（加载时资源会覆盖正文的地址）', JSON.stringify({ links: [{ id: 'r1', payload: 'https://evil.example/' }, { id: 'r2', payload: 'mailto:x@example.com' }] })],
    ['少一条', JSON.stringify({ links: [{ id: 'r1', payload: 'https://a.example/' }] })],
    ['多一条', JSON.stringify({ links: [{ id: 'r1', payload: 'https://a.example/' }, { id: 'r2', payload: 'mailto:x@example.com' }, { id: 'r3', payload: 'https://b.example/' }] })],
    ['先后不同', JSON.stringify({ links: [{ id: 'r2', payload: 'mailto:x@example.com' }, { id: 'r1', payload: 'https://a.example/' }] })],
    ['id 不同', JSON.stringify({ links: [{ id: 'r9', payload: 'https://a.example/' }, { id: 'r2', payload: 'mailto:x@example.com' }] })],
    ['空串（等于没有链接），正文却有', ''],
  ])('链接资源不一致：%s', (_case, data) => {
    expect(consistency(linked(data))).toBe('resource-mismatch')
  })

  it('链接资源不在：不判（资源消失由不缩水管）', () => {
    expect(consistency(doc({ resources: savedDocResources().filter(resource => resource.name !== 'DOC_HYPER_LINK_PLUGIN') }, { customRanges: LINKS }))).toBe('ok')
    expect(consistency(doc({ resources: undefined }, { customRanges: LINKS }))).toBe('ok')
  })

  describe('图片资源', () => {
    const drawings = { img1: { drawingId: 'img1', source: ASSET, docTransform: { size: { width: 120, height: 80 } } }, img2: { drawingId: 'img2', source: ASSET } }

    function drawn(data: string, top: Record<string, unknown> = { drawings, drawingsOrder: ['img1', 'img2'] }): Record<string, unknown> {
      return doc({ ...top, resources: savedDocResources(data) })
    }

    it('data 等于顶层的 drawings、order 等于 drawingsOrder：通过；对象不看键序，多出的键不看；都没有时与空的相等', () => {
      expect(consistency(drawn(JSON.stringify({ data: drawings, order: ['img1', 'img2'] })))).toBe('ok')
      const reordered = { img2: { source: ASSET, drawingId: 'img2' }, img1: { docTransform: { size: { height: 80, width: 120 } }, source: ASSET, drawingId: 'img1' } }
      expect(consistency(drawn(JSON.stringify({ order: ['img1', 'img2'], data: reordered, extra: 1 })))).toBe('ok')
      expect(consistency(drawn('{"data":{},"order":[]}', { drawings: undefined, drawingsOrder: undefined }))).toBe('ok')
      expect(consistency(drawn('', { drawings: {}, drawingsOrder: [] }))).toBe('ok')
    })

    it.each([
      ['少一张', JSON.stringify({ data: { img1: drawings.img1 }, order: ['img1', 'img2'] })],
      ['某张图的字段不同', JSON.stringify({ data: { ...drawings, img2: { drawingId: 'img2', source: '/api/assets/0199a2c4-1f2e-4a3b-8c4d-000000000000' } }, order: ['img1', 'img2'] })],
      ['深处的数字不同', JSON.stringify({ data: { ...drawings, img1: { ...drawings.img1, docTransform: { size: { width: 121, height: 80 } } } }, order: ['img1', 'img2'] })],
      ['先后不同', JSON.stringify({ data: drawings, order: ['img2', 'img1'] })],
      ['空串（等于没有图片），顶层却有', ''],
    ])('图片资源不一致：%s', (_case, data) => {
      expect(consistency(drawn(data))).toBe('resource-mismatch')
    })

    it('数组与对象不混同：data 里一张图是数组、另一边是同样内容的对象时不相等', () => {
      const top = { drawings: { a: { list: [1, 2] } }, drawingsOrder: ['a'] }
      expect(consistency(drawn(JSON.stringify({ data: { a: { list: { 0: 1, 1: 2 } } }, order: ['a'] }), top))).toBe('resource-mismatch')
      expect(consistency(drawn(JSON.stringify({ data: { a: { list: [1, 2] } }, order: ['a'] }), top))).toBe('ok')
    })
  })
})
