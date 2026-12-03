import type { DocSectionBreakKind } from '@nerve-office/contracts'
// 文字文档加载时的规范（M6-P2 S6 spec §3，P2 设计 §3.7，总设计 §2.2 第 10 条）：建文档之前用纯函数把快照规范成 doc@1 收的样子，
// 阅读与编辑显示的都是规范后的内容；不经命令、不进撤销栈。对应服务端的三条规则：
// - doc-flavor：版式改为 MODERN，只改这一项（同 docs-ui 的 SwitchDocModeCommand）；
// - doc-header-footer：页眉页脚不是深层为空时清空成 {}（SDK 保存的形态），documentStyle 与保留下来的分节符条目里已有、不是空串的
//   页眉页脚 id 一并置为空串（不新加键）；本来就深层为空时 id 不动（服务端照样放行，不为它多一次保存）；
// - doc-section-break：表格之外、不在文末的分节符，下标上确实是 \n 的，删去这一个字符——经 SDK 删字的同一个函数（internal-api 的
//   deleteFromDocBody），各类下标与编辑器里删字时一致；写法不对的、下标上不是 \n 的、文末重复的，只去掉条目，正文的字符一个也不删。
//   归类按原始下标做（与服务端共用 contracts 的 classifyDocSectionBreaks），删字从后往前，前面的下标不受影响。
// 脚注尾注、目录块、链接与资源不在这里规范：保存时由服务端拒收、页面说明原因（spec §3.6）。正常流程里不规范的数据只可能来自缺陷或绕过
// 客户端的请求
import type { IDocumentBody, IDocumentData, ISectionBreak } from '@univerjs/core'
import { classifyDocSectionBreaks, DOC_MODERN_FLAVOR, isDeepEmpty } from '@nerve-office/contracts'
import { deleteFromDocBody } from './internal-api/common.ts'

/** core 的 IHeaderAndFooterBase：documentStyle 与每个分节符条目上的六个页眉页脚 id */
const HEADER_FOOTER_IDS = ['defaultHeaderId', 'defaultFooterId', 'evenPageHeaderId', 'evenPageFooterId', 'firstPageHeaderId', 'firstPageFooterId'] as const

type Snapshot = Partial<IDocumentData>

/** 改了哪几项（单元测试与排查用） */
export interface DocNormalizationDetails {
  /** 版式改为了 MODERN */
  readonly flavor: boolean
  /** 页眉页脚清空了 */
  readonly headerFooter: boolean
  /** 删去的多余分节符（字符与条目） */
  readonly removedSectionBreaks: number
  /** 只去掉的条目（写法不对、下标上不是 \n、文末重复） */
  readonly droppedSectionEntries: number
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

/** 分节符：按共用的归类留下、删去或只去掉条目；交回删去的与只去掉条目的个数 */
function normalizeSectionBreaks(body: IDocumentBody | undefined): { removed: number, dropped: number } {
  const entries = body?.sectionBreaks
  if (body === undefined || entries === undefined)
    return { removed: 0, dropped: 0 }
  const kinds: readonly DocSectionBreakKind[] = classifyDocSectionBreaks(body)
  const kept: ISectionBreak[] = []
  const deletions: number[] = []
  let endKept = false
  entries.forEach((entry, position) => {
    const kind = kinds[position]
    if (kind === 'table') {
      kept.push(entry)
    }
    else if (kind === 'end' && !endKept) {
      endKept = true
      kept.push(entry)
    }
    else if (kind === 'extra' && body.dataStream[entry.startIndex] === '\n') {
      // 留在列表里，删字时由 SDK 连同字符一起去掉
      kept.push(entry)
      deletions.push(entry.startIndex)
    }
  })
  const dropped = entries.length - kept.length
  body.sectionBreaks = kept
  for (const index of deletions.sort((a, b) => b - a))
    deleteFromDocBody(body, index, 1)
  return { removed: deletions.length, dropped }
}

/** 规范一份快照（见文件头）：先拷贝，传进来的不改 */
export function normalizeDocSnapshot(input: Snapshot): DocNormalization {
  const data = structuredClone(input)
  const flavor = normalizeFlavor(data)
  const headerFooter = normalizeHeaderFooter(data)
  const { removed, dropped } = normalizeSectionBreaks(data.body)
  const details: DocNormalizationDetails = { flavor, headerFooter, removedSectionBreaks: removed, droppedSectionEntries: dropped }
  return { data, changed: flavor || headerFooter || removed > 0 || dropped > 0, details }
}
