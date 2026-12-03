// 文字文档加载时规范的测试辅助（M6-P2 S6，S9 补没有条目的字符）：在合规的快照上造出不合规的输入，doc-normalize.test.ts 与 doc-editor.test.ts 共用。
// 样本由调用方传入（只有那两个测试文件能引用 contracts 里的 M0 样本，ESLint 的边界规则），这里都先拷贝、不改传进来的对象
import type { IDocumentData } from '@univerjs/core'
import { updateAttributeByInsert } from '@univerjs/core'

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
