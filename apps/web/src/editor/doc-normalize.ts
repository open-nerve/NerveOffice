// 文字文档加载时的规范（M6-P2 S6 spec §3，P2 设计 §3.7，总设计 §2.2 第 10 条）：建文档之前用纯函数把快照规范成 doc@1 收的样子，
// 阅读与编辑显示的都是规范后的内容；不经命令、不进撤销栈。对应服务端的三条规则：
// - doc-flavor：版式改为 MODERN，只改这一项（同 docs-ui 的 SwitchDocModeCommand）；
// - doc-header-footer：页眉页脚不是深层为空时清空成 {}（SDK 保存的形态），documentStyle 与保留下来的分节符条目里已有、不是空串的
//   页眉页脚 id 一并置为空串（不新加键）；本来就深层为空时 id 不动（服务端照样放行，不为它多一次保存）；
// - doc-section-break（S9 spec §3.2，DEF-089）：表格控制符的结构对、文末是分节符时，单元格之外、不在文末的 \n 不论有没有条目都删去
//   这一个字符——经 SDK 删字的同一个函数（internal-api 的 deleteFromDocBody），各类下标与编辑器里删字时一致，它的条目随字符一起去掉；
//   重复的、写法不对的（不指向 \n）条目只去掉条目，正文的字符一个也不删。结构不对或文末不是分节符时分节符原样交回，保存时由服务端拒收、
//   页面说明原因（同下一段）：控制符不在这里修。归类按原始下标做（与服务端共用 contracts 的 analyzeDocSectionBreaks），删字从后往前，
//   前面的下标不受影响。
// 服务端照收、画面上却看不见的两样（M6-P4 S2 spec §6）也在这里规范：
// - 表格前后缺的段落结尾（规则见 doc-table-paragraphs.ts，编辑时的守卫共用）：表格控制符的结构对时补上，表格之前那段看不见的文字重新
//   出现。原来的段落结尾已经没有，补的是普通段落；
// - 没有引用的图片数据：图片在正文里的占位（customBlocks）已经没有、drawings 里还留着的（组字与粘贴盖住选中的图片时 SDK 只删占位）。
//   看不见也选不中，却占着体积与图片的引用。连同 drawingsOrder 与图片资源里的条目一起去掉；分组的成员随它的组留着
// 去掉页眉页脚与分节符时删掉的链接区间（页眉页脚里的、只落在多余分节符上的）在链接资源里的条目一并去掉（Codex 合并前评审 CX3）：
// docs-hyper-link 加载时按区间的 rangeId 认条目、保存时按区间重写，留着的话 SDK 加载之后的链接资源比交给它的少——打开自检把变空的判为
// 资源被清空（文档不能编辑），保存时服务端按 resource-mismatch 拒收。只去掉规范之前有区间、规范之后哪里都没有了的 id，别的条目与先后不动。
// 脚注尾注、目录块、别的链接与别的资源不在这里规范：保存时由服务端拒收、页面说明原因（spec §3.6）；规范之前就对不上的链接资源照旧由打开自检
// 与服务端判。正常流程里不规范的数据只可能来自缺陷或绕过客户端的请求
import type { IDocumentBody, IDocumentData, ISectionBreak } from '@univerjs/core'
import { analyzeDocSectionBreaks, DOC_MODERN_FLAVOR, HYPERLINK_RANGE_TYPE, isDeepEmpty } from '@nerve-office/contracts'
import { missingTableParagraphs } from './doc-table-paragraphs.ts'
import { deleteFromDocBody, insertDocParagraphs } from './internal-api/common.ts'

/** 图片资源：docs-drawing 的 toJson 写 {"data": 快照的 drawings, "order": 快照的 drawingsOrder}，加载时反过来盖住快照的两项 */
const DRAWINGS_RESOURCE = 'DOC_DRAWING_PLUGIN'
/** 链接资源（插件档案 v1 §3）：docs-hyper-link 的 toJson 写 {"links":[{ id: 区间的 rangeId, payload: 地址 }]} */
const LINKS_RESOURCE = 'DOC_HYPER_LINK_PLUGIN'

/** core 的 IHeaderAndFooterBase：documentStyle 与每个分节符条目上的六个页眉页脚 id */
const HEADER_FOOTER_IDS = ['defaultHeaderId', 'defaultFooterId', 'evenPageHeaderId', 'evenPageFooterId', 'firstPageHeaderId', 'firstPageFooterId'] as const

type Snapshot = Partial<IDocumentData>

/** 改了哪几项（单元测试与排查用） */
export interface DocNormalizationDetails {
  /** 版式改为了 MODERN */
  readonly flavor: boolean
  /** 页眉页脚清空了 */
  readonly headerFooter: boolean
  /** 删去的多余分节符（字符，连同它的条目） */
  readonly removedSectionBreaks: number
  /** 只去掉的条目（写法不对、下标上不是 \n、重复） */
  readonly droppedSectionEntries: number
  /** 链接资源里去掉的条目（上面删掉了它在页眉页脚与正文里的全部区间） */
  readonly removedLinks: number
  /** 表格前后补上的段落结尾 */
  readonly insertedParagraphs: number
  /** 去掉的、正文里没有占位的图片数据 */
  readonly removedDrawings: number
}

export interface DocNormalization {
  /** 规范后的快照：总是新的对象（传进来的不改） */
  readonly data: Snapshot
  /** 有没有改动：编辑时有改动就随第一次捕获保存 */
  readonly changed: boolean
  readonly details: DocNormalizationDetails
}

/** 已有、不是空串的页眉页脚 id 置为空串（不新加键） */
function clearHeaderFooterIds(target: Partial<Record<(typeof HEADER_FOOTER_IDS)[number], string>>): void {
  for (const key of HEADER_FOOTER_IDS) {
    if (typeof target[key] === 'string' && target[key] !== '')
      target[key] = ''
  }
}

/** 版式：不是 MODERN 时改为 MODERN；交回改了没有 */
function normalizeFlavor(data: Snapshot): boolean {
  if (data.documentStyle?.documentFlavor === DOC_MODERN_FLAVOR)
    return false
  data.documentStyle = { ...data.documentStyle, documentFlavor: DOC_MODERN_FLAVOR }
  return true
}

/** 页眉页脚：不是深层为空时清空，并置空 documentStyle 与分节符条目里的 id；交回改了没有 */
function normalizeHeaderFooter(data: Snapshot): boolean {
  if (isDeepEmpty(data.headers) && isDeepEmpty(data.footers))
    return false
  data.headers = {}
  data.footers = {}
  if (data.documentStyle !== undefined)
    clearHeaderFooterIds(data.documentStyle)
  for (const sectionBreak of data.body?.sectionBreaks ?? []) {
    if (typeof sectionBreak === 'object' && sectionBreak !== null)
      clearHeaderFooterIds(sectionBreak)
  }
  return true
}

/** 分节符（见文件头）：结构对、文末是分节符时删去多余的字符，去掉重复与写法不对的条目；交回删去的字符与只去掉的条目的个数 */
function normalizeSectionBreaks(body: IDocumentBody | undefined): { removed: number, dropped: number } {
  if (body === undefined || typeof body.dataStream !== 'string')
    return { removed: 0, dropped: 0 }
  const { tablesWellFormed, outside, kinds } = analyzeDocSectionBreaks(body)
  if (!tablesWellFormed || outside.at(-1) !== body.dataStream.length - 1)
    return { removed: 0, dropped: 0 }
  const entries = body.sectionBreaks ?? []
  // 多余的（extra）留在列表里，删字时由 SDK 连同字符一起去掉
  const kept: ISectionBreak[] = entries.filter((_, position) => kinds[position] === 'cell' || kinds[position] === 'end' || kinds[position] === 'extra')
  const dropped = entries.length - kept.length
  if (dropped > 0)
    body.sectionBreaks = kept
  // 从后往前删：outside 是递增的，去掉文末那一个之后倒过来
  const deletions = outside.slice(0, -1).reverse()
  for (const index of deletions)
    deleteFromDocBody(body, index, 1)
  return { removed: deletions.length, dropped }
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null
}

/** 页眉、页脚与正文里链接区间的 rangeId：docs-hyper-link 读写链接资源时看的就是这几处 */
function linkRangeIds(data: Snapshot): Set<string> {
  const ids = new Set<string>()
  const collect = (body: unknown): void => {
    const ranges: unknown = isRecord(body) ? body.customRanges : undefined
    if (!Array.isArray(ranges))
      return
    for (const range of ranges as readonly unknown[]) {
      if (isRecord(range) && range.rangeType === HYPERLINK_RANGE_TYPE && typeof range.rangeId === 'string')
        ids.add(range.rangeId)
    }
  }
  for (const segments of [data.headers, data.footers]) {
    if (isRecord(segments)) {
      for (const segment of Object.values(segments))
        collect(isRecord(segment) ? segment.body : undefined)
    }
  }
  collect(data.body)
  return ids
}

/** 表格前后缺的段落结尾（见文件头）：表格控制符的结构对时补上；交回补了几个 */
function normalizeTableParagraphs(body: IDocumentBody | undefined): number {
  if (body === undefined || typeof body.dataStream !== 'string' || !analyzeDocSectionBreaks(body).tablesWellFormed)
    return 0
  const missing = missingTableParagraphs(body.dataStream)
  if (missing.length > 0)
    insertDocParagraphs(body, missing.map(({ at }) => ({ at })))
  return missing.length
}

/** 正文里有占位的图片 id，连同它们所在的组里的成员 */
function referencedDrawings(body: unknown, drawings: Readonly<Record<string, unknown>>): Set<string> {
  const blocks: unknown = isRecord(body) ? body.customBlocks : undefined
  const ids = new Set((Array.isArray(blocks) ? blocks as readonly unknown[] : []).flatMap(block => isRecord(block) && typeof block.blockId === 'string' ? block.blockId : []))
  for (let size = -1; size !== ids.size;) {
    size = ids.size
    for (const [id, drawing] of Object.entries(drawings)) {
      if (isRecord(drawing) && typeof drawing.groupId === 'string' && ids.has(drawing.groupId))
        ids.add(id)
    }
  }
  return ids
}

/** 图片资源去掉 orphans 里的条目之后的 data；不是图片资源、空串、解析不了、不是 {"data":{},"order":[]} 的写法时为 undefined */
function withoutDrawings(resource: unknown, orphans: ReadonlySet<string>): string | undefined {
  if (!isRecord(resource) || resource.name !== DRAWINGS_RESOURCE || typeof resource.data !== 'string' || resource.data === '')
    return undefined
  let value: unknown
  try {
    value = JSON.parse(resource.data)
  }
  catch {
    return undefined
  }
  if (!isRecord(value) || !isRecord(value.data) || !Array.isArray(value.order))
    return undefined
  const data = Object.fromEntries(Object.entries(value.data).filter(([id]) => !orphans.has(id)))
  const order = (value.order as readonly unknown[]).filter(id => !(typeof id === 'string' && orphans.has(id)))
  return JSON.stringify({ ...value, data, order })
}

/** 没有引用的图片数据（见文件头）：从 drawings、drawingsOrder 与图片资源里去掉；交回去掉了几张 */
function pruneOrphanDrawings(data: Snapshot): number {
  const { drawings, drawingsOrder } = data
  if (!isRecord(drawings) || !isRecord(data.body))
    return 0
  const referenced = referencedDrawings(data.body, drawings)
  const orphans = new Set(Object.keys(drawings).filter(id => !referenced.has(id)))
  if (orphans.size === 0)
    return 0
  data.drawings = Object.fromEntries(Object.entries(drawings).filter(([id]) => !orphans.has(id)))
  if (Array.isArray(drawingsOrder))
    data.drawingsOrder = drawingsOrder.filter(id => !orphans.has(id))
  for (const resource of Array.isArray(data.resources) ? data.resources : [])
    resource.data = withoutDrawings(resource, orphans) ?? resource.data
  return orphans.size
}

/** 一份链接资源去掉 removed 里的条目之后的 data 与去掉的条数；不是链接资源、空串、解析不了、不是 {"links":[...]}、没有要去掉的时为 undefined */
function withoutLinks(resource: unknown, removed: ReadonlySet<string>): { readonly data: string, readonly count: number } | undefined {
  if (!isRecord(resource) || resource.name !== LINKS_RESOURCE || typeof resource.data !== 'string' || resource.data === '')
    return undefined
  let value: unknown
  try {
    value = JSON.parse(resource.data)
  }
  catch {
    return undefined
  }
  if (!isRecord(value) || !Array.isArray(value.links))
    return undefined
  const links = (value.links as readonly unknown[]).filter(link => !(isRecord(link) && typeof link.id === 'string' && removed.has(link.id)))
  const count = value.links.length - links.length
  return count === 0 ? undefined : { data: JSON.stringify({ ...value, links }), count }
}

/**
 * 链接资源（见文件头）：before 是规范之前各处链接区间的 id，规范之后哪里都不再有的，从每一份能解析的链接资源里去掉对应的条目，别的条目与
 * 先后不动；空串、解析不了的、不是 {"links":[...]} 的原样交回。交回去掉的条目数
 */
function pruneRemovedLinks(data: Snapshot, before: ReadonlySet<string>): number {
  const after = linkRangeIds(data)
  const removed = new Set([...before].filter(id => !after.has(id)))
  if (removed.size === 0 || !Array.isArray(data.resources))
    return 0
  let count = 0
  for (const resource of data.resources) {
    const pruned = withoutLinks(resource, removed)
    if (pruned === undefined)
      continue
    resource.data = pruned.data
    count += pruned.count
  }
  return count
}

/** 规范一份快照（见文件头）：先拷贝，传进来的不改 */
export function normalizeDocSnapshot(input: Snapshot): DocNormalization {
  const data = structuredClone(input)
  const linksBefore = linkRangeIds(data)
  const flavor = normalizeFlavor(data)
  const headerFooter = normalizeHeaderFooter(data)
  const { removed, dropped } = normalizeSectionBreaks(data.body)
  const removedLinks = pruneRemovedLinks(data, linksBefore)
  // 排在分节符之后：删去两张表格之间多余的分节符，会露出缺的段落
  const insertedParagraphs = normalizeTableParagraphs(data.body)
  const removedDrawings = pruneOrphanDrawings(data)
  const details: DocNormalizationDetails = { flavor, headerFooter, removedSectionBreaks: removed, droppedSectionEntries: dropped, removedLinks, insertedParagraphs, removedDrawings }
  const counts = [removed, dropped, removedLinks, insertedParagraphs, removedDrawings]
  return { data, changed: flavor || headerFooter || counts.some(count => count > 0), details }
}
