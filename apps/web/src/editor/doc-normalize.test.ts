// 文字文档加载时的规范（doc-normalize.ts，M6-P2 S6 spec §3、S9 spec §3.2、M6-P4 S2 spec §6）：版式改为 MODERN，去掉页眉页脚，去掉单元格之外多余的分节符；
// 规范之后的快照通过服务端的三条规则（判定与服务端共用 contracts 的 doc-sections.ts）
import type { IDocumentData } from '@univerjs/core'
import { analyzeDocSectionBreaks, DOC_MODERN_FLAVOR, DOC_TABLE_TOKENS, docSectionBreaksAllowed, isDeepEmpty } from '@nerve-office/contracts'
import { describe, expect, it } from 'vitest'
import M0_DOC_ALL from '../../../../packages/contracts/src/documents/testdata/m0-doc-all.json' with { type: 'json' }
import { LINKS_RESOURCE, linksOf, withBodyLink, withExtraSectionBreak, withHeaderFooter, withHeaderLink, withInserted, withoutChars } from './doc-normalize.test-support.ts'
import { normalizeDocSnapshot } from './doc-normalize.ts'

type Snapshot = Partial<IDocumentData>

/** M0 经 SDK 保存的样本：MODERN、没有页眉页脚、一张表格（每格一个分节符，文末的没有条目） */
function sample(): Snapshot {
  return structuredClone(M0_DOC_ALL) as Snapshot
}

/** 规范之后通过服务端的三条规则（版式、页眉页脚、分节符） */
function expectNormal(snapshot: Snapshot): void {
  expect(snapshot.documentStyle?.documentFlavor).toBe(DOC_MODERN_FLAVOR)
  expect(isDeepEmpty(snapshot.headers) && isDeepEmpty(snapshot.footers)).toBe(true)
  expect(docSectionBreaksAllowed(snapshot.body)).toBe(true)
}

describe('文字文档加载时的规范：已经合规的', () => {
  it('M0 的样本不变，没有改动；交回的是拷贝，不改传进来的对象', () => {
    const input = sample()
    const result = normalizeDocSnapshot(input)
    expect(result.changed).toBe(false)
    expect(result.data).toEqual(sample())
    expect(result.data).not.toBe(input)
    expect(input).toEqual(sample())
  })

  it('规范两次与一次相同：第二次没有改动', () => {
    const once = normalizeDocSnapshot(withExtraSectionBreak({ ...sample(), documentStyle: { documentFlavor: 1 } })).data
    const twice = normalizeDocSnapshot(once)
    expect(twice.changed).toBe(false)
    expect(twice.data).toEqual(once)
  })
})

describe('文字文档加载时的规范：版式', () => {
  it('不是 MODERN（旧的分页版式）：改为 MODERN，只改这一项', () => {
    const input = sample()
    input.documentStyle = { ...input.documentStyle, documentFlavor: 1 }
    const result = normalizeDocSnapshot(input)
    expect(result.changed).toBe(true)
    expect(result.details.flavor).toBe(true)
    expect(result.data).toEqual(sample())
  })

  it('没有 documentStyle 或没有版式：补上 MODERN', () => {
    const missing = sample()
    delete missing.documentStyle
    expect(normalizeDocSnapshot(missing).data.documentStyle).toEqual({ documentFlavor: DOC_MODERN_FLAVOR })
    const unset = sample()
    unset.documentStyle = { marginTop: 50 }
    expect(normalizeDocSnapshot(unset).data.documentStyle).toEqual({ marginTop: 50, documentFlavor: DOC_MODERN_FLAVOR })
  })
})

describe('文字文档加载时的规范：页眉页脚', () => {
  it('有页眉页脚：清空成 {}（SDK 保存的形态），documentStyle 里已有的页眉页脚 id 置为空串', () => {
    const input = sample()
    input.headers = { h1: { headerId: 'h1', body: { dataStream: '页眉\r\n', paragraphs: [{ startIndex: 2, paragraphId: 'p_h1' }] } } }
    input.footers = { f1: { footerId: 'f1', body: { dataStream: '页脚\r\n', paragraphs: [{ startIndex: 2, paragraphId: 'p_f1' }] } } }
    input.documentStyle = { ...input.documentStyle, defaultHeaderId: 'h1', firstPageFooterId: 'f1' }
    const result = normalizeDocSnapshot(input)
    expect(result.changed).toBe(true)
    expect(result.details.headerFooter).toBe(true)
    expect(result.data).toEqual(sample())
  })

  it('页眉页脚的 id 在 documentStyle 里没有的不补；分节符条目里的一并置空', () => {
    const input = sample()
    input.headers = { h1: { headerId: 'h1', body: { dataStream: '页眉\r\n' } } }
    input.documentStyle = { documentFlavor: DOC_MODERN_FLAVOR }
    input.body!.sectionBreaks![0] = { ...input.body!.sectionBreaks![0]!, defaultHeaderId: 'h1', evenPageFooterId: '' }
    const result = normalizeDocSnapshot(input).data
    expect(result.documentStyle).toEqual({ documentFlavor: DOC_MODERN_FLAVOR })
    expect(result.body!.sectionBreaks![0]).toEqual({ ...sample().body!.sectionBreaks![0]!, defaultHeaderId: '', evenPageFooterId: '' })
  })

  it('深层为空的页眉页脚（服务端照样放行）不算改动，documentStyle 里留着的 id 也不动（不为它多一次保存）', () => {
    const input = sample()
    input.headers = { h1: {} } as unknown as Snapshot['headers']
    input.documentStyle = { ...input.documentStyle, defaultHeaderId: 'h1' }
    const result = normalizeDocSnapshot(input)
    expect(result.changed).toBe(false)
    expect(result.data.headers).toEqual({ h1: {} })
    expect(result.data.documentStyle?.defaultHeaderId).toBe('h1')
  })
})

describe('文字文档加载时的规范：分节符', () => {
  it('单元格之外多余的一个：删去这个字符（SDK 删字的同一个函数），逐字节回到原样本', () => {
    const input = withExtraSectionBreak(sample())
    expect(docSectionBreaksAllowed(input.body)).toBe(false)
    const result = normalizeDocSnapshot(input)
    expect(result.changed).toBe(true)
    expect(result.details.removedSectionBreaks).toBe(1)
    expect(result.data).toEqual(sample())
  })

  it('多余的几个：都删去，逐字节回到原样本', () => {
    const input = withExtraSectionBreak(withExtraSectionBreak(sample(), 2), 0)
    const result = normalizeDocSnapshot(input)
    expect(result.details.removedSectionBreaks).toBe(2)
    expect(result.data).toEqual(sample())
  })

  it('单元格里的与文末的保留：文末有条目的样本不变', () => {
    const input = sample()
    const end = input.body!.dataStream.length - 1
    input.body!.sectionBreaks!.push({ startIndex: end, sectionId: 'end' })
    const result = normalizeDocSnapshot(input)
    expect(result.changed).toBe(false)
    expect(result.data.body!.sectionBreaks!.at(-1)).toEqual({ startIndex: end, sectionId: 'end' })
  })

  it('写法不对的条目与下标上不是 \\n 的条目：只去掉条目，正文的字符一个也不删', () => {
    const input = sample()
    const stream = input.body!.dataStream
    input.body!.sectionBreaks!.push(null as never, { startIndex: '3' as never, sectionId: 'string' }, { startIndex: 0, sectionId: 'not-a-break' }, { startIndex: stream.length + 4, sectionId: 'beyond' })
    const result = normalizeDocSnapshot(input)
    expect(result.changed).toBe(true)
    expect(result.details).toMatchObject({ removedSectionBreaks: 0, droppedSectionEntries: 4 })
    expect(result.data).toEqual(sample())
  })

  it('没有条目的多余分节符（DEF-089 的③）：照样删去这个字符，逐字节回到原样本', () => {
    const input = withInserted(sample(), sample().body!.paragraphs![0]!.startIndex + 1, '\n')
    expect(docSectionBreaksAllowed(input.body)).toBe(false)
    const result = normalizeDocSnapshot(input)
    expect(result.details).toMatchObject({ removedSectionBreaks: 1, droppedSectionEntries: 0 })
    expect(result.data).toEqual(sample())
  })

  it('表格里、单元格之外的分节符（DEF-089 的②那种）：结构仍然对，删去这个字符', () => {
    const input = withInserted(sample(), sample().body!.dataStream.indexOf(DOC_TABLE_TOKENS.tableStart) + 1, '\n')
    expect(analyzeDocSectionBreaks(input.body).tablesWellFormed).toBe(true)
    expect(docSectionBreaksAllowed(input.body)).toBe(false)
    const result = normalizeDocSnapshot(input)
    expect(result.details.removedSectionBreaks).toBe(1)
    expect(result.data).toEqual(sample())
  })

  it('同一个分节符的重复条目（单元格里的也算）：留第一个，其余只去掉条目', () => {
    const input = sample()
    input.body!.sectionBreaks!.push({ ...input.body!.sectionBreaks![0]!, sectionId: 'again' })
    const result = normalizeDocSnapshot(input)
    expect(result.details).toMatchObject({ removedSectionBreaks: 0, droppedSectionEntries: 1 })
    expect(result.data).toEqual(sample())
  })

  it('表格控制符的结构不对：分节符原样交回（服务端拒收、页面说明原因），版式照常规范', () => {
    const tableStart = sample().body!.dataStream.indexOf(DOC_TABLE_TOKENS.tableStart)
    const input = withExtraSectionBreak(withInserted(sample(), tableStart + 1, DOC_TABLE_TOKENS.rowStart))
    input.documentStyle = { ...input.documentStyle, documentFlavor: 1 }
    expect(analyzeDocSectionBreaks(input.body).tablesWellFormed).toBe(false)
    const result = normalizeDocSnapshot(input)
    expect(result.details).toEqual({ flavor: true, headerFooter: false, removedSectionBreaks: 0, droppedSectionEntries: 0, removedLinks: 0, insertedParagraphs: 0, removedDrawings: 0 })
    expect(result.data.body).toEqual(input.body)
    expect(docSectionBreaksAllowed(result.data.body)).toBe(false)
  })

  it('文末不是分节符：分节符原样交回，不补', () => {
    const input: Snapshot = { id: 'x', documentStyle: { documentFlavor: DOC_MODERN_FLAVOR }, body: { dataStream: '一\r\n二\r', paragraphs: [{ startIndex: 1, paragraphId: 'p1' }, { startIndex: 4, paragraphId: 'p2' }], sectionBreaks: [{ startIndex: 2, sectionId: 's1' }] } }
    const result = normalizeDocSnapshot(input)
    expect(result.changed).toBe(false)
    expect(result.data).toEqual(input)
  })

  it('文末重复的条目：留第一个，其余只去掉条目', () => {
    const input = sample()
    const end = input.body!.dataStream.length - 1
    input.body!.sectionBreaks!.push({ startIndex: end, sectionId: 'first' }, { startIndex: end, sectionId: 'again' })
    const result = normalizeDocSnapshot(input)
    expect(result.details).toMatchObject({ removedSectionBreaks: 0, droppedSectionEntries: 1 })
    expect(result.data.body!.dataStream).toBe(sample().body!.dataStream)
    expect(result.data.body!.sectionBreaks!.filter(item => item.startIndex === end)).toEqual([{ startIndex: end, sectionId: 'first' }])
  })
})

describe('文字文档加载时的规范：链接资源随规范删掉的链接区间（Codex 合并前评审 CX3）', () => {
  /** 多余分节符的下标：withExtraSectionBreak 插在第一个段落结尾之后 */
  const extraBreak = (): number => sample().body!.paragraphs![0]!.startIndex + 1

  it('链接区间只落在多余的分节符上（Codex 的反例）：区间随字符删去，链接资源里这一条一并去掉，与正文一致', () => {
    const input = withBodyLink({
      id: 'cx3',
      documentStyle: { documentFlavor: DOC_MODERN_FLAVOR },
      body: { dataStream: '甲\r\n乙\r\n', paragraphs: [{ startIndex: 1, paragraphId: 'p1' }, { startIndex: 4, paragraphId: 'p2' }], sectionBreaks: [{ startIndex: 2, sectionId: 's1' }, { startIndex: 5, sectionId: 's2' }] },
      resources: [{ name: LINKS_RESOURCE, data: '' }],
    }, 'link1', 2, 2)
    expect(linksOf(input)).toEqual([{ id: 'link1', payload: 'https://example.com/link1' }])
    const result = normalizeDocSnapshot(input)
    expect(result.changed).toBe(true)
    expect(result.details).toMatchObject({ removedSectionBreaks: 1, removedLinks: 1 })
    expect(result.data.body?.dataStream).toBe('甲\r乙\r\n')
    expect(result.data.body?.customRanges).toEqual([])
    expect(linksOf(result.data)).toEqual([])
  })

  it('样本里另有链接：只去掉落在多余分节符上的那一条，其余条目与先后不变，逐字节回到原样本', () => {
    const input = withBodyLink(withExtraSectionBreak(sample()), 'on-break', extraBreak(), extraBreak())
    expect(linksOf(input)).toHaveLength(3)
    const result = normalizeDocSnapshot(input)
    expect(result.details).toMatchObject({ removedSectionBreaks: 1, removedLinks: 1 })
    expect(result.data).toEqual(sample())
  })

  it('页眉里的链接：页眉页脚清空，链接资源里这一条一并去掉，别的与只清空页眉页脚相同', () => {
    const input = withHeaderLink(withHeaderFooter(sample()), 'in-header')
    expect(linksOf(input)).toHaveLength(3)
    const result = normalizeDocSnapshot(input)
    expect(result.details).toMatchObject({ headerFooter: true, removedLinks: 1 })
    expect(result.data).toEqual(normalizeDocSnapshot(withHeaderFooter(sample())).data)
  })

  it('区间缩短但还在的：条目不动', () => {
    const input = withBodyLink(withExtraSectionBreak(sample()), 'spans-break', extraBreak() - 1, extraBreak())
    const result = normalizeDocSnapshot(input)
    expect(result.details).toMatchObject({ removedSectionBreaks: 1, removedLinks: 0 })
    expect(result.data.body?.customRanges?.find(range => range.rangeId === 'spans-break')).toMatchObject({ startIndex: extraBreak() - 1, endIndex: extraBreak() - 1 })
    expect(linksOf(result.data)).toEqual(linksOf(input))
  })

  it('规范之前就没有区间的条目：不动（不是规范造成的，打开自检与服务端照常判）', () => {
    const input = withBodyLink(withExtraSectionBreak(sample()), 'on-break', extraBreak(), extraBreak())
    const resource = input.resources!.find(item => item.name === LINKS_RESOURCE)!
    const links = linksOf(input) as unknown[]
    resource.data = JSON.stringify({ links: [...links, { id: 'orphan', payload: 'https://example.com/orphan' }] })
    const result = normalizeDocSnapshot(input)
    expect(result.details.removedLinks).toBe(1)
    expect(linksOf(result.data)).toEqual([...(linksOf(sample()) as unknown[]), { id: 'orphan', payload: 'https://example.com/orphan' }])
  })

  it('链接资源解析不了：原样交回（服务端照常拒收），区间照常随字符删去', () => {
    const input = withBodyLink(withExtraSectionBreak(sample()), 'on-break', extraBreak(), extraBreak())
    const resource = input.resources!.find(item => item.name === LINKS_RESOURCE)!
    resource.data = resource.data.slice(0, 30)
    const result = normalizeDocSnapshot(input)
    expect(result.details).toMatchObject({ removedSectionBreaks: 1, removedLinks: 0 })
    expect(result.data.resources!.find(item => item.name === LINKS_RESOURCE)!.data).toBe(resource.data)
    expect(result.data.body).toEqual(sample().body)
  })
})

describe('文字文档加载时的规范：表格前后缺的段落（M6-P4 S2 spec §6）', () => {
  const { tableStart, tableEnd } = DOC_TABLE_TOKENS

  it('表格之前那一段没有段落结尾：补上，文字重新成为一段；别的不变，规范两次与一次相同', () => {
    const at = sample().body!.dataStream.indexOf(tableStart)
    const input = withoutChars(sample(), at - 1, 1)
    expect(input.body!.paragraphs, '前提：段落结尾连同它的条目都没有了').toHaveLength(sample().body!.paragraphs!.length - 1)
    const result = normalizeDocSnapshot(input)
    expect(result.changed).toBe(true)
    expect(result.details).toMatchObject({ insertedParagraphs: 1, removedDrawings: 0 })
    expect(result.data.body!.dataStream).toBe(sample().body!.dataStream)
    const added = result.data.body!.paragraphs!.find(paragraph => paragraph.startIndex === at - 1)
    expect(added).toEqual({ startIndex: at - 1, paragraphId: added?.paragraphId })
    // 紧接着的一段（表格的第一格里的）换了 id：SDK 把补上的看作从它里面断开的一段（core 的 insertParagraphs），内容与样式不变
    const others = (snapshot: Snapshot) => snapshot.body!.paragraphs!.filter(paragraph => paragraph.startIndex !== at - 1)
    const [next, ...later] = others(result.data).filter(paragraph => paragraph.startIndex > at)
    expect(later).toEqual(others(sample()).filter(paragraph => paragraph.startIndex > at).slice(1))
    const rest = (snapshot: Snapshot) => ({ ...snapshot.body, paragraphs: others(snapshot).map(paragraph => paragraph.startIndex === next!.startIndex ? { ...paragraph, paragraphId: '' } : paragraph) })
    expect(rest(result.data)).toEqual(rest(sample()))
    expect(normalizeDocSnapshot(result.data).changed).toBe(false)
  })

  it('两张表格之间只有一个多余的分节符：分节符删去，补上一个段落', () => {
    const table = '\x1A\x1B\x1C\r\n\x1D\x0E\x0F'
    const dataStream = `甲\r${table}\n${table}\r\n`
    const at = (token: string) => [...dataStream].flatMap((char, index) => char === token ? [index] : [])
    const input: Snapshot = {
      id: 'x',
      documentStyle: { documentFlavor: DOC_MODERN_FLAVOR },
      body: {
        dataStream,
        paragraphs: at('\r').map((startIndex, index) => ({ startIndex, paragraphId: `p${index}` })),
        sectionBreaks: at('\n').map((startIndex, index) => ({ startIndex, sectionId: `s${index}` })),
        tables: at(tableStart).map((startIndex, index) => ({ startIndex, endIndex: at(tableEnd)[index]! + 1, tableId: `t${index}` })),
      },
    }
    const result = normalizeDocSnapshot(input)
    expect(result.details).toMatchObject({ removedSectionBreaks: 1, insertedParagraphs: 1 })
    expect(result.data.body!.dataStream).toBe(`甲\r${table}\r${table}\r\n`)
    expect(docSectionBreaksAllowed(result.data.body)).toBe(true)
  })

  it('表格控制符的结构不对：不补', () => {
    const at = sample().body!.dataStream.indexOf(tableStart)
    const input = withInserted(withoutChars(sample(), at - 1, 1), at, DOC_TABLE_TOKENS.rowStart)
    expect(analyzeDocSectionBreaks(input.body).tablesWellFormed).toBe(false)
    expect(normalizeDocSnapshot(input).details.insertedParagraphs).toBe(0)
  })
})

describe('文字文档加载时的规范：没有引用的图片数据（M6-P4 S2 spec §6）', () => {
  const DRAWINGS = 'DOC_DRAWING_PLUGIN'
  const image = (id: string, extra: Record<string, unknown> = {}) => ({ drawingId: id, unitId: 'x', subUnitId: 'x', drawingType: 0, source: '/api/assets/x', ...extra })

  /** 正文里有占位的图片 blocks；drawings 里另有别的 */
  function withDrawings(blocks: readonly string[], drawings: Record<string, unknown>, resource?: string): Snapshot {
    return {
      id: 'x',
      documentStyle: { documentFlavor: DOC_MODERN_FLAVOR },
      drawings,
      drawingsOrder: Object.keys(drawings),
      body: { dataStream: `${'\b'.repeat(blocks.length)}\r\n`, customBlocks: blocks.map((blockId, startIndex) => ({ startIndex, blockId })), paragraphs: [{ startIndex: blocks.length, paragraphId: 'p1' }] },
      resources: [{ name: DRAWINGS, data: resource ?? JSON.stringify({ data: drawings, order: Object.keys(drawings) }) }, { name: 'OTHER', data: '{"data":{"b":1},"order":["b"]}' }],
    } as unknown as Snapshot
  }

  it('占位已经没有的图片：从 drawings、drawingsOrder 与图片资源里去掉，别的资源不动', () => {
    const input = withDrawings(['a'], { a: image('a'), b: image('b') })
    const result = normalizeDocSnapshot(input)
    expect(result.changed).toBe(true)
    expect(result.details.removedDrawings).toBe(1)
    expect(result.data).toEqual({ ...withDrawings(['a'], { a: image('a') }) })
  })

  it('分组的成员随它的组留着；都有引用时没有改动', () => {
    const grouped = withDrawings(['group'], { group: image('group'), member: image('member', { groupId: 'group' }), inner: image('inner', { groupId: 'member' }) })
    expect(normalizeDocSnapshot(grouped).changed).toBe(false)
    expect(normalizeDocSnapshot(withDrawings(['a', 'b'], { a: image('a'), b: image('b') })).changed).toBe(false)
  })

  it('图片资源是空串或解析不了：资源原样交回，drawings 照常去掉', () => {
    for (const resource of ['', '{"data":']) {
      const result = normalizeDocSnapshot(withDrawings([], { b: image('b') }, resource))
      expect(result.data.drawings).toEqual({})
      expect(result.data.drawingsOrder).toEqual([])
      expect(result.data.resources?.[0]?.data).toBe(resource)
    }
  })
})

describe('文字文档加载时的规范：三样都有', () => {
  it('旧版式、页眉页脚、多余的分节符一起：规范之后通过三条规则，逐字节回到原样本', () => {
    const input = withExtraSectionBreak(sample(), 1)
    input.documentStyle = { ...input.documentStyle, documentFlavor: 1, defaultHeaderId: 'h1' }
    input.headers = { h1: { headerId: 'h1', body: { dataStream: '页眉\r\n' } } }
    const result = normalizeDocSnapshot(input)
    expect(result.details).toEqual({ flavor: true, headerFooter: true, removedSectionBreaks: 1, droppedSectionEntries: 0, removedLinks: 0, insertedParagraphs: 0, removedDrawings: 0 })
    expectNormal(result.data)
    expect(result.data).toEqual(sample())
  })

  it('两段的最小文档（集成测试 profile-checks.test.ts 摆的那份）：三样都有，规范之后就是合规的两段', () => {
    const minimal = (body: Record<string, unknown>, rest: Record<string, unknown> = {}): Snapshot => ({
      id: 'doc-normalize-unit',
      body: { dataStream: '第一段\r第二段\r\n', paragraphs: [{ startIndex: 3 }, { startIndex: 7 }], sectionBreaks: [], tables: [], customRanges: [], customBlocks: [], textRuns: [], ...body },
      documentStyle: { documentFlavor: DOC_MODERN_FLAVOR, defaultHeaderId: '', defaultFooterId: '' },
      headers: {},
      footers: {},
      ...rest,
    }) as unknown as Snapshot
    const broken = minimal(
      { dataStream: '第一段\r\n第二段\r\n', paragraphs: [{ startIndex: 3 }, { startIndex: 8 }], sectionBreaks: [{ startIndex: 4, sectionId: 's1' }] },
      { documentStyle: { documentFlavor: 1, defaultHeaderId: 'h1', defaultFooterId: '' }, headers: { h1: { headerId: 'h1', body: { dataStream: '页眉\r\n', paragraphs: [{ startIndex: 2, paragraphId: 'p_h1' }] } } } },
    )
    expect(normalizeDocSnapshot(broken).data).toEqual(minimal({}))
  })

  it('没有正文的快照：只规范版式与页眉页脚，不报错', () => {
    const result = normalizeDocSnapshot({ id: 'x', documentStyle: { documentFlavor: 1 } })
    expect(result.data).toEqual({ id: 'x', documentStyle: { documentFlavor: DOC_MODERN_FLAVOR } })
  })
})
