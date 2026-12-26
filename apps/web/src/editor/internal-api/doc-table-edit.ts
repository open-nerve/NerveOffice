// 文字文档表格的行列改动写成一次变更（M6-P4 S11 spec §4；doc-tables/ 用）：拼出 doc.mutation.rich-text-editing 要的 actions，只用 core 公开的
// TextX、JSONX 与正文的切片。SDK 自己的四条命令（docs-ui 的 doc.command.table-insert-row 等）没有导出拼变更的函数，形状照它们写的：
// 正文一段 TextX，表格的属性在 tableSource 里逐处增删，都在同一次变更里
import type { IDocumentBody, IParagraphStyle, JSONXActions, JSONXPath, TextXAction } from '@univerjs/core'
import { DOC_TABLE_TOKENS } from '@nerve-office/contracts'
import { createParagraphId, createSectionId, generateRandomId, getBodySliceForTextXAction, JSONX, TextXActionType } from '@univerjs/core'

const { rowStart, rowEnd, cellStart, cellEnd } = DOC_TABLE_TOKENS
/** 空格子的内容：一个空段落与分节符 */
const EMPTY_CELL = `${cellStart}\r\n${cellEnd}`

/** 正文里的一处改动：从 at 起去掉 removed 个字，换上 inserted。偏移都按改之前的 */
export interface DocBodyPatch {
  readonly at: number
  readonly removed: number
  readonly inserted?: IDocumentBody | undefined
}

/** 表格属性里的一处改动：依次执行，path 从这张表格起 */
export type DocTablePatch
  = | { readonly kind: 'insert', readonly path: JSONXPath, readonly value: object }
    | { readonly kind: 'replace', readonly path: JSONXPath, readonly old: unknown, readonly value: unknown }
    | { readonly kind: 'remove', readonly path: JSONXPath }

/** 一次变更：body 按先后、互不重叠 */
export function editDocTable(tableId: string, body: readonly DocBodyPatch[], source: readonly DocTablePatch[]): JSONXActions {
  const jsonX = JSONX.getInstance()
  const textX: TextXAction[] = []
  let cursor = 0
  for (const { at, removed, inserted } of body) {
    if (at > cursor)
      textX.push({ t: TextXActionType.RETAIN, len: at - cursor })
    if (inserted !== undefined)
      textX.push({ t: TextXActionType.INSERT, len: inserted.dataStream.length, body: inserted })
    if (removed > 0)
      textX.push({ t: TextXActionType.DELETE, len: removed })
    cursor = at + removed
  }
  const operations = source.map((patch) => {
    const path = ['tableSource', tableId, ...patch.path]
    if (patch.kind === 'insert')
      return jsonX.insertOp(path, patch.value)
    return patch.kind === 'remove' ? jsonX.removeOp(path) : jsonX.replaceOp(path, patch.old, patch.value)
  })
  return [jsonX.editOp(textX, ['body']), ...operations].reduce<JSONXActions>((all, operation) => JSONX.compose(all, operation), null)
}

/** 正文里已有的段落与分节符的 id：新造的不与它们相同，造一个记一个 */
export interface DocContentIds {
  readonly paragraphs: Set<string>
  readonly sections: Set<string>
}

/** 一次改动只收一遍，各处共用：表格有上千行时，每一行都重收一遍要多花大半秒 */
export function docContentIds({ paragraphs = [], sectionBreaks = [] }: IDocumentBody): DocContentIds {
  return { paragraphs: new Set(paragraphs.map(({ paragraphId }) => paragraphId)), sections: new Set(sectionBreaks.map(({ sectionId }) => sectionId)) }
}

/** 空格子的正文，一格一项，给出它的段落样式；row 为真时是完整的一行 */
export function emptyDocCells(ids: DocContentIds, styles: readonly (IParagraphStyle | undefined)[], row: boolean): IDocumentBody {
  const first = row ? rowStart.length : 0
  const paragraphAt = (index: number): number => first + index * EMPTY_CELL.length + cellStart.length
  const cells = EMPTY_CELL.repeat(styles.length)
  return {
    dataStream: row ? `${rowStart}${cells}${rowEnd}` : cells,
    paragraphs: styles.map((style, index) => ({
      startIndex: paragraphAt(index),
      paragraphId: createParagraphId(ids.paragraphs),
      ...(style === undefined ? {} : { paragraphStyle: structuredClone(style) }),
    })),
    sectionBreaks: styles.map((_, index) => ({ startIndex: paragraphAt(index) + 1, sectionId: createSectionId(ids.sections) })),
  }
}

/**
 * 正文里 [start, end) 的一份，挪到别处用：文字、样式、链接与段落都照旧，段落与链接的 id 换新的。原来的一份随着它那一格删掉；撤销时它连同 id
 * 先插回来，那一刻这一份还在，id 相同的话 SDK 会给插回来的换一个
 */
export function copyDocContent(body: IDocumentBody, start: number, end: number, ids: DocContentIds): IDocumentBody {
  // 只收整个落在里面的表格等结构：getBodySlice 会把包着这一段的表格也截一段带上
  const copy = getBodySliceForTextXAction(body, start, end, false)
  for (const paragraph of copy.paragraphs ?? [])
    paragraph.paragraphId = createParagraphId(ids.paragraphs)
  for (const range of copy.customRanges ?? [])
    range.rangeId = generateRandomId()
  return copy
}
