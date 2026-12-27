// 正文的一次变更（M6-P4 S2 spec §3；profile/doc-table-paragraph-guard.ts 用，末尾的 insertDocParagraphs 给加载时的规范 doc-normalize.ts 用）。文字文档正文的改动都落到 docs 的
// doc.mutation.rich-text-editing，参数里的 actions 是 core 的 JSONX（json1）变更，正文的文字是其中路径 ['body'] 上的一段 TextX。
// 守卫要在它执行之前知道执行之后的样子，并把缺的段落结尾接进同一次变更（撤销随之是一步）：
// - 预览只读 TextX 的保留、插入、删除三种动作拼出 dataStream，不拷贝整份文档；
// - 接段落用 core 公开的 TextX、JSONX：在原来的变更后面再接一次插入，JSONX.compose 合成一次；段落的 id 用 SDK 的写法生成
//   （createParagraphId），可以沿用某一段的段落样式与列表，标题换一个新的 headingId（原来那一段可能还在，大纲按它认标题）；
// - 光标等偏移按同一次插入换算（JSONX.transformPosition 的 left：正好在插入处的偏移留在新的段落结尾之前）。
// 变更的内部写法（json1 的数组、TextX 的动作）只在这里认；认不出的交回 undefined，调用方照原样放行
import type { IDocumentBody, IParagraph, JSONXActions } from '@univerjs/core'
import { createParagraphId, generateRandomId, JSONX, TextX, TextXActionType } from '@univerjs/core'

/** docs-ui 给标题的 headingId 的长度（generateRandomId(6)） */
const HEADING_ID_LENGTH = 6

/** 一次变更执行之后的正文 */
export interface DocBodyEditPreview {
  readonly dataStream: string
  /**
   * 结果里第 index 个字符在变更之前属于哪一段：交回那一段里的一个偏移（段落是结尾不小于它的第一个）。留下来的字就是它原来的位置；
   * 插入的字接在留下来的字后面，算那个字所在的段落；它前面留下来的是段落结尾或分节符时，算之后的那一段
   */
  readonly paragraphOffsetOf: (index: number) => number
}

/** 补的一个段落结尾：at 是 dataStream 里的偏移（接进变更时按变更之后的），补在它之前；like 是沿用哪一段的样式与列表（没有时是普通段落） */
export interface DocParagraphInsertion {
  readonly at: number
  readonly like?: Pick<IParagraph, 'paragraphStyle' | 'bullet'> | undefined
}

/** 接上段落之后的变更，与偏移的换算（变更之后的偏移 → 再补上段落之后的偏移） */
export interface DocBodyEditWithParagraphs {
  readonly actions: JSONXActions
  readonly shift: (offset: number) => number
}

type Values = Readonly<Record<string, unknown>>

function record(value: unknown): Values | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Values : undefined
}

/** 变更里正文文字的动作（路径 ['body'] 上的 TextX）；没有时为 undefined */
function bodyTextActions(actions: unknown): readonly Values[] | undefined {
  if (!Array.isArray(actions))
    return undefined
  const branches = actions as readonly unknown[]
  const branch = branches[0] === 'body' ? branches : branches.find(item => Array.isArray(item) && item[0] === 'body') as readonly unknown[] | undefined
  const edit = branch?.map(record).find(item => item?.et === TextX.name)?.e
  return Array.isArray(edit) ? (edit as readonly unknown[]).flatMap<Values>(item => record(item) ?? []) : undefined
}

/** 结果里的一截：从 start 起 length 个字符；origin 是它们原来的开头，插入的没有 */
interface Piece {
  readonly start: number
  readonly length: number
  readonly origin: number | undefined
}

/** 变更执行之后的正文：before 是现在的 dataStream；变更没有动正文的文字、或者认不出时为 undefined */
export function previewDocBodyEdit(before: string, actions: unknown): DocBodyEditPreview | undefined {
  const edits = bodyTextActions(actions)
  if (edits === undefined)
    return undefined
  const pieces: Piece[] = []
  let dataStream = ''
  let cursor = 0
  const append = (text: string, origin: number | undefined): void => {
    if (text === '')
      return
    pieces.push({ start: dataStream.length, length: text.length, origin })
    dataStream += text
  }
  for (const edit of edits) {
    if (edit.t === TextXActionType.INSERT) {
      const text = record(edit.body)?.dataStream
      if (typeof text !== 'string')
        return undefined
      append(text, undefined)
      continue
    }
    if (typeof edit.len !== 'number' || (edit.t !== TextXActionType.RETAIN && edit.t !== TextXActionType.DELETE))
      return undefined
    if (edit.t === TextXActionType.RETAIN)
      append(before.slice(cursor, cursor + edit.len), cursor)
    cursor += edit.len
  }
  append(before.slice(cursor), cursor)

  const paragraphOffsetOf = (index: number): number => {
    for (let position = pieces.findIndex(piece => index < piece.start + piece.length); position >= 0; position -= 1) {
      const piece = pieces[position]
      if (piece?.origin === undefined)
        continue
      if (index >= piece.start && index < piece.start + piece.length)
        return piece.origin + index - piece.start
      const last = piece.origin + piece.length - 1
      return before.charAt(last) === '\r' || before.charAt(last) === '\n' ? last + 1 : last
    }
    return 0
  }
  return { dataStream, paragraphOffsetOf }
}

/** 一个新段落的条目：id 不与 ids 里的重复（生成的随之记进去），样式与列表照 like 的拷贝一份 */
function newParagraph(like: DocParagraphInsertion['like'], ids: Set<string>): IParagraph {
  const { paragraphStyle, bullet } = structuredClone({ paragraphStyle: like?.paragraphStyle, bullet: like?.bullet })
  if (paragraphStyle?.headingId !== undefined)
    paragraphStyle.headingId = generateRandomId(HEADING_ID_LENGTH)
  return { startIndex: 0, paragraphId: createParagraphId(ids), ...(paragraphStyle === undefined ? {} : { paragraphStyle }), ...(bullet === undefined ? {} : { bullet }) }
}

/** 几个段落结尾的插入（一段 TextX）：insertions 按位置从前往后；ids 是正文里已有的段落 id */
function paragraphInsertions(insertions: readonly DocParagraphInsertion[], ids: Iterable<string>): TextX {
  const used = new Set(ids)
  const textX = new TextX()
  let cursor = 0
  for (const { at, like } of insertions) {
    if (at > cursor)
      textX.push({ t: TextXActionType.RETAIN, len: at - cursor })
    textX.push({ t: TextXActionType.INSERT, len: 1, body: { dataStream: '\r', paragraphs: [newParagraph(like, used)] } })
    cursor = at
  }
  return textX
}

/**
 * 把几个段落结尾接进同一次变更：insertions 按位置从前往后，偏移都按原来的变更执行之后的 dataStream；ids 是正文里已有的段落 id。
 * actions 是执行前的事件里取到的（类型是 unknown）：previewDocBodyEdit 认得出它的正文之后才用这里
 */
export function withDocParagraphs(actions: unknown, insertions: readonly DocParagraphInsertion[], ids: Iterable<string>): DocBodyEditWithParagraphs {
  const textX = paragraphInsertions(insertions, ids)
  const edit = JSONX.getInstance().editOp(textX.serialize(), ['body'])
  return { actions: JSONX.compose(actions as JSONXActions, edit), shift: offset => JSONX.transformPosition(edit, offset, 'left') }
}

/** 直接在一份正文里补上几个段落结尾（加载时的规范用，不经命令、不进撤销栈）：就地改写交进来的正文，调用方先拷贝 */
export function insertDocParagraphs(body: IDocumentBody, insertions: readonly DocParagraphInsertion[]): void {
  TextX.apply(body, paragraphInsertions(insertions, (body.paragraphs ?? []).map(paragraph => paragraph.paragraphId)).serialize())
}
