// 文字文档加载时规范的测试辅助（M6-P2 S6，S9 补没有条目的字符）：在合规的快照上造出不合规的输入，doc-normalize.test.ts 与 doc-editor.test.ts 共用。
// 样本由调用方传入（只有那两个测试文件能引用 contracts 里的 M0 样本，ESLint 的边界规则），这里都先拷贝、不改传进来的对象
import type { IDocumentData } from '@univerjs/core'
import { HYPERLINK_RANGE_TYPE } from '@nerve-office/contracts'
import { updateAttributeByDelete, updateAttributeByInsert } from '@univerjs/core'

type Snapshot = Partial<IDocumentData>

/** Univer 的 DocumentFlavor.TRADITIONAL：旧的分页版式 */
const TRADITIONAL_FLAVOR = 1

/** 在第 n 个段落结尾之后插入一个多余的分节符（SDK 插字用的 updateAttributeByInsert：之后的各类下标随之后移） */
export function withExtraSectionBreak(snapshot: Snapshot, paragraph = 0): Snapshot {
  const result = structuredClone(snapshot)
  const body = result.body
  const end = body?.paragraphs?.[paragraph]?.startIndex
  if (body === undefined || end === undefined)
    throw new Error(`样本里没有第 ${paragraph} 个段落`)
  updateAttributeByInsert(body, { dataStream: '\n', sectionBreaks: [{ startIndex: 0, sectionId: `extra-${paragraph}` }] }, 1, end + 1)
  return result
}

/**
 * 在 dataStream 的 index 处插入几个字符，不带条目（SDK 插字用的 updateAttributeByInsert：之后的各类下标随之后移）。落在一段文字样式的
 * 中间时，照 SDK 键入那样沿用这段的样式：不带样式插入会把这段拆成两段、中间空着，删去插入的字之后仍是两段，与原样不再逐项相同
 */
export function withInserted(snapshot: Snapshot, index: number, text: string): Snapshot {
  const result = structuredClone(snapshot)
  const body = result.body
  if (body === undefined)
    throw new Error('样本里没有正文')
  const around = body.textRuns?.find(run => run.st < index && index < run.ed)
  const textRuns = around === undefined ? undefined : [{ ...structuredClone(around), st: 0, ed: text.length }]
  updateAttributeByInsert(body, { dataStream: text, ...(textRuns === undefined ? {} : { textRuns }) }, text.length, index)
  return result
}

/** 从 dataStream 的 index 起删去 length 个字符，连同它们的条目（SDK 删字用的 updateAttributeByDelete：之后的各类下标随之前移） */
export function withoutChars(snapshot: Snapshot, index: number, length: number): Snapshot {
  const result = structuredClone(snapshot)
  if (result.body === undefined)
    throw new Error('样本里没有正文')
  updateAttributeByDelete(result.body, length, index)
  return result
}

/** 旧的分页版式 */
export function withTraditionalFlavor(snapshot: Snapshot): Snapshot {
  const result = structuredClone(snapshot)
  result.documentStyle = { ...result.documentStyle, documentFlavor: TRADITIONAL_FLAVOR }
  return result
}

/** 带页眉页脚：各一份，documentStyle 里的默认页眉页脚指向它们 */
export function withHeaderFooter(snapshot: Snapshot): Snapshot {
  const result = structuredClone(snapshot)
  result.headers = { h1: { headerId: 'h1', body: { dataStream: '页眉\r\n', paragraphs: [{ startIndex: 2, paragraphId: 'p_h1' }] } } }
  result.footers = { f1: { footerId: 'f1', body: { dataStream: '页脚\r\n', paragraphs: [{ startIndex: 2, paragraphId: 'p_f1' }] } } }
  result.documentStyle = { ...result.documentStyle, defaultHeaderId: 'h1', defaultFooterId: 'f1' }
  return result
}

/** 链接资源（插件档案 v1 §3）：docs-hyper-link 的 toJson 写 {"links":[{ id: 区间的 rangeId, payload: 地址 }]} */
export const LINKS_RESOURCE = 'DOC_HYPER_LINK_PLUGIN'

/** 链接资源里的条目（解析出的 links）；没有这份资源或是空串时为 undefined */
export function linksOf(snapshot: Snapshot): unknown {
  const data = snapshot.resources?.find(resource => resource.name === LINKS_RESOURCE)?.data
  return data === undefined || data === '' ? undefined : (JSON.parse(data) as { links?: unknown }).links
}

/** 在链接资源的第 position 条之前插入一条（没有这份资源时补上） */
function withLinkEntry(snapshot: Snapshot, position: number, entry: { readonly id: string, readonly payload: string }): void {
  const resources = snapshot.resources ?? (snapshot.resources = [])
  let resource = resources.find(item => item.name === LINKS_RESOURCE)
  if (resource === undefined) {
    resource = { name: LINKS_RESOURCE, data: '' }
    resources.push(resource)
  }
  const links = resource.data === '' ? [] : (JSON.parse(resource.data) as { links: unknown[] }).links
  links.splice(position, 0, entry)
  resource.data = JSON.stringify({ links })
}

/**
 * 正文里加一个链接区间（startIndex..endIndex），链接资源的条目放在 SDK 保存时的位置：docs-hyper-link 的 toJson 先页眉、再页脚、最后正文，
 * 各自按区间的先后（调用方的页眉页脚里没有链接）
 */
export function withBodyLink(snapshot: Snapshot, id: string, startIndex: number, endIndex: number): Snapshot {
  const result = structuredClone(snapshot)
  if (result.body === undefined)
    throw new Error('样本里没有正文')
  const ranges = result.body.customRanges ?? (result.body.customRanges = [])
  const position = ranges.filter(range => range.startIndex < startIndex).length
  const url = `https://example.com/${id}`
  ranges.splice(position, 0, { rangeId: id, rangeType: HYPERLINK_RANGE_TYPE, startIndex, endIndex, properties: { url } })
  withLinkEntry(result, ranges.slice(0, position).filter(range => range.rangeType === HYPERLINK_RANGE_TYPE).length, { id, payload: url })
  return result
}

/** 第一份页眉的第一个字加一个链接区间（先用 withHeaderFooter 带上页眉），链接资源的条目排在最前（toJson 先写页眉里的） */
export function withHeaderLink(snapshot: Snapshot, id: string): Snapshot {
  const result = structuredClone(snapshot)
  const header = Object.values(result.headers ?? {})[0]
  if (header === undefined)
    throw new Error('样本里没有页眉')
  const url = `https://example.com/${id}`
  header.body.customRanges = [{ rangeId: id, rangeType: HYPERLINK_RANGE_TYPE, startIndex: 0, endIndex: 0, properties: { url } }]
  withLinkEntry(result, 0, { id, payload: url })
  return result
}
