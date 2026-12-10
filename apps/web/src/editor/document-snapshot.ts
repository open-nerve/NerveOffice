// 载入前核对文字文档快照的基本结构（M6-P2 S3，写法照 workbook-snapshot.ts）：顶层是对象，id 是非空字符串（它就是 Univer 的 unitId），
// body 是对象、body.dataStream 是字符串。缺了这些，SDK 会悄悄补上随机的 id 或空正文，打开的就不是这份文档了。
// 正文里的几个列表在时都得是数组（S11 审查 A M-3）：加载时的规范（doc-normalize.ts）与 SDK 逐项读它们，不是数组时会抛未归类的错误。
// 更严的结构在服务端（M6-P1 的 doc@1 快照规则），这里只挡住建不出这份文档的输入
import type { IDocumentData } from '@univerjs/core'
import { DocEditorLoadError } from './doc-editor-error.ts'

export interface DocumentSnapshot {
  readonly unitId: string
  /** 交给 createDocument 的对象：每次都从文本重新解析，SDK 会改动传入的对象 */
  readonly data: Partial<IDocumentData>
}

/** 正文里在时必须是数组的列表：同服务端 doc@1 的结构（apps/api 的 snapshot-doc-rules.ts 的 BODY_LISTS） */
const BODY_LISTS = ['paragraphs', 'sectionBreaks', 'tables', 'customRanges', 'customBlocks'] as const

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function parseDocumentSnapshot(text: string): DocumentSnapshot {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  }
  catch (error) {
    throw new DocEditorLoadError('snapshot-invalid', '快照不是合法的 JSON', { cause: error })
  }
  if (!isPlainObject(parsed))
    throw new DocEditorLoadError('snapshot-invalid', '快照的顶层不是对象')
  const { id, body } = parsed
  if (typeof id !== 'string' || id === '')
    throw new DocEditorLoadError('snapshot-invalid', '快照没有 id（unitId）')
  if (!isPlainObject(body) || typeof body.dataStream !== 'string')
    throw new DocEditorLoadError('snapshot-invalid', '快照不是文字文档：body 应是对象、body.dataStream 应是字符串')
  const notList = BODY_LISTS.find(key => body[key] !== undefined && !Array.isArray(body[key]))
  if (notList !== undefined)
    throw new DocEditorLoadError('snapshot-invalid', `快照的 body.${notList} 不是数组`)
  return { unitId: id, data: parsed }
}
