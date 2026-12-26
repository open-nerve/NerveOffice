// 表格前后保证有段落（M6-P4 S2 spec §3，P4 设计 §3.2）：只在编辑时装（doc-editor.ts）。文字文档正文的改动都落到 docs 的
// doc.mutation.rich-text-editing，在它执行之前看执行之后的 dataStream；表格前后缺段落结尾时（规则见 doc-table-paragraphs.ts：SDK 排版会丢掉
// 表格之前没结束的文字，两张表格紧挨着时先后颠倒），把缺的接进同一次变更。
// 这样一处盖住全部的路：段落把手的删除、选区的删除、选中之后键入与组字、粘贴、插入图片、拖动。因为是同一次变更，撤销一步就回到原样。
// - 补好之后正文仍不以段落结尾加分节符结束的，不执行：落在末尾之后的内容看不见，服务端也不收，这份文档就再也存不上，SDK 的结构检查不管这一种。
//   见过的一处是选中整张表格再键入、粘贴，SDK 把位置算到了末尾之后（UR-075）。要在补段落之后看：把表格拖到文末、把它后面仅有的一段挪走，
//   缺的那一段补上就好；
// - 不看撤销与重做：它们重放的是补过的变更；页眉页脚在产品里没有开放（入口守卫取消），不看；
// - 段落结尾被删掉的那段文字，补上的沿用它原来的段落样式与列表；标题换一个新的 headingId（原来那一段可能还在）。表格之后补的是普通空段落；
// - 光标等偏移一并换算，正好在补的位置上的留在新的段落结尾之前；
// - 改的是执行前事件里的参数对象：SDK 的命令服务把同一个对象交给执行前的监听与命令自己（core 的 syncExecuteCommand）
import type { IDisposable, IDocumentBody } from '@univerjs/core'
import type { FUniver } from '@univerjs/core/facade'
import { missingTableParagraphs } from '../doc-table-paragraphs.ts'
import { previewDocBodyEdit, withDocParagraphs } from '../internal-api/common.ts'

/** docs 的 RichTextEditingMutation：文字文档正文的改动都经它执行 */
const RICH_TEXT_EDITING = 'doc.mutation.rich-text-editing'
/** 正文的结束：最后一段的段落结尾与分节符 */
const BODY_END = '\r\n'
/** 撤销与重做重放历史里的变更时，参数的 trigger 是它们的 id（core 的 UndoCommand、RedoCommand） */
const HISTORY_REPLAY: ReadonlySet<unknown> = new Set(['univer.command.undo', 'univer.command.redo'])

/** 判定与补段落用到的正文（Facade 的 FDocument.getBody() 交回的正文满足它） */
export type DocParagraphGuardBody = Pick<IDocumentBody, 'dataStream' | 'paragraphs'>

export interface DocTableParagraphGuardOptions {
  /** 这份文档的 unitId */
  readonly unitId: string
  /** 正文（每次判定时现读；文档还没建好时为 undefined） */
  readonly body: () => DocParagraphGuardBody | undefined
}

/** 这条变更的参数里用到的、会改写的两项 */
interface EditParams {
  readonly unitId?: unknown
  readonly segmentId?: unknown
  readonly trigger?: unknown
  actions?: unknown
  textRanges?: unknown
}

interface OffsetRange {
  readonly startOffset: number
  readonly endOffset: number
}

function isEditParams(value: unknown): value is EditParams {
  return typeof value === 'object' && value !== null
}

function isOffsetRange(value: unknown): value is OffsetRange {
  return typeof value === 'object' && value !== null && 'startOffset' in value && 'endOffset' in value && typeof value.startOffset === 'number' && typeof value.endOffset === 'number'
}

/** 补上缺的段落结尾之后，正文还是不是以段落结尾加分节符结束 */
function endsProperly(dataStream: string, missing: readonly { readonly at: number }[]): boolean {
  return missing.reduceRight((text, { at }) => `${text.slice(0, at)}\r${text.slice(at)}`, dataStream).endsWith(BODY_END)
}

/** 就地改写一次变更的参数：表格前后缺段落时接上，不缺时什么也不动。交回能不能执行 */
function completeTableParagraphs(params: EditParams, body: DocParagraphGuardBody): boolean {
  const preview = previewDocBodyEdit(body.dataStream, params.actions)
  if (preview === undefined)
    return true
  const missing = missingTableParagraphs(preview.dataStream)
  if (body.dataStream.endsWith(BODY_END) && !endsProperly(preview.dataStream, missing))
    return false
  if (missing.length === 0)
    return true
  const paragraphs = body.paragraphs ?? []
  const insertions = missing.map(({ at, side }) => {
    if (side === 'after')
      return { at }
    const offset = preview.paragraphOffsetOf(at - 1)
    return { at, like: paragraphs.find(paragraph => paragraph.startIndex >= offset) }
  })
  const { actions, shift } = withDocParagraphs(params.actions, insertions, paragraphs.map(paragraph => paragraph.paragraphId))
  params.actions = actions
  if (Array.isArray(params.textRanges)) {
    params.textRanges = (params.textRanges as readonly unknown[]).map(range => isOffsetRange(range)
      ? { ...range, startOffset: shift(range.startOffset), endOffset: shift(range.endOffset) }
      : range)
  }
  return true
}

/** 装上守卫：交回的 dispose 退订，可以重复调用 */
export function installDocTableParagraphGuard(univerAPI: FUniver, { unitId, body }: DocTableParagraphGuardOptions): IDisposable {
  return univerAPI.addEvent(univerAPI.Event.BeforeCommandExecute, (event) => {
    const params: unknown = event.params
    if (event.cancel === true || event.id !== RICH_TEXT_EDITING || !isEditParams(params))
      return
    if (params.unitId !== unitId || (params.segmentId ?? '') !== '' || HISTORY_REPLAY.has(params.trigger))
      return
    const current = body()
    if (current !== undefined && !completeTableParagraphs(params, current))
      event.cancel = true
  })
}
