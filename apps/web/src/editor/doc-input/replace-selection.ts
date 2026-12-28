// 选中了内容时照 SDK 键入的做法把整个选区换成一段文字（M6-P3 S3 spec §3.5，S3 独立审查 M-1）。组字以 `/` 提交、全选几个空段落再键入 `/` 时由平台写进 `/`
// （slash-input.ts）：SDK 撤回组字时连同多段、表格里的矩形选区与整篇的标记一起恢复选区（docs-ui 1.0.1 的 IMEInputCommand，:9885-9998），
// 插入特殊字符的命令只换掉活动的那一段（它执行 insert-text，range 是活动选区，:16312-16357），其余各段原样留着。
// SDK 键入时选区不折叠、又是多段、带矩形选区或正文里有表格等结构，执行 replace-selection（DocInputController._initialNormalInput，:25100-25145）：
// 它按选区服务里的全部选区与整篇的标记换掉、只算一步撤销（:1097-1140）；只有一段的普通选区它与 insert-text 一样只换这一段。这里对不折叠的选区
// 一律用它，参数照键入的取法，按活动选区算（SDK 没有导出这几个辅助函数，照抄、注明出处）：
// - 样式：getTextRunForSelection 取 startOffset + 1 处键入的样式（:229-231；活动的那一段折叠着时就在它那里取），即 getTextRunAtPosition（:172-211）——默认颜色并上覆盖取样处的
//   文字段；取样处在段落内容的起点时往后再取一个字，空段落另并上段落的文字样式与段落标记的样式。样式缓存（工具栏在光标处设的样式）在选区
//   变化时清空（DocMenuStyleService._listenDocRangeChange，:410-414），撤回组字恢复选区之后没有；主文档没有编辑器的运行配置（getEditorRuntimeConfig，:1281-1284），
//   不继承段落开头的样式；
// - 默认颜色：DocMenuStyleService.getDefaultStyle 的 cl（:418-439），见 typingDefaultColor；
// - 链接：活动选区末端所在、不是整体实体的那一个（getCustomRangeAtPosition，:232-239）；修饰：覆盖末端的全部（getCustomDecorationAtPosition，:240-242）

/** 命令：SDK 键入时替换选区用的那一条（docs-ui 公开导出的 ReplaceSelectionCommand） */
export const REPLACE_SELECTION_COMMAND = 'doc.command.replace-selection'

/** 段落内容的起点可以跳过的结构标记（core 的 PARAGRAPH_CONTAINER_TOKENS，:15481-15495）：分节符，表格、行、单元格、分栏组与块的起止 */
const PARAGRAPH_CONTAINER_TOKENS: ReadonlySet<string> = new Set(['\n', '\u001A', '\u001B', '\u001C', '\u001D', '\u000E', '\u000F', '\u0012', '\u0013', '\u0014', '\u0015', '\u0010', '\u0011'])

/** 正文里的一段区间（链接等自定义区间与修饰）：两端都含 */
interface Span {
  readonly startIndex: number
  readonly endIndex: number
}

/** 段落（用到的部分） */
interface Paragraph {
  readonly startIndex: number
  readonly paragraphStyle?: { readonly textStyle?: object, readonly paragraphMarkTextStyle?: object }
}

/** 正文（用到的部分，结构同 SDK 的 IDocumentBody） */
export interface TypingBody {
  readonly dataStream: string
  readonly textRuns?: readonly { readonly st: number, readonly ed: number, readonly ts?: object }[]
  readonly paragraphs?: readonly Paragraph[]
  readonly customRanges?: readonly (Span & { readonly wholeEntity?: boolean })[]
  readonly customDecorations?: readonly Span[]
}

export interface ReplaceSelectionInput {
  readonly unitId: string
  /** 现在的正文 */
  readonly body: TypingBody
  /** 活动的那一段；全选几个空段落时两端相同 */
  readonly selection: { readonly start: number, readonly end: number }
  readonly text: string
  /** SDK 键入时给文字加的默认颜色（typingDefaultColor）；没有时为 undefined */
  readonly defaultColor: object | undefined
}

/** replace-selection 的参数：不给 selection，命令取选区服务里的全部选区与整篇的标记 */
export interface ReplaceSelectionParams {
  readonly unitId: string
  readonly segmentId: ''
  readonly body: {
    readonly dataStream: string
    readonly textRuns: readonly { readonly st: number, readonly ed: number, readonly ts: object }[]
    readonly customRanges: readonly Span[]
    readonly customDecorations: readonly Span[]
  }
}

/**
 * SDK 键入时给文字的默认颜色（DocMenuStyleService.getDefaultStyle 的 cl，docs-ui :418-439）：主题的 gray.900，文档样式里的文字样式写了
 * 文字颜色就用它盖过（写的是空也算）。文档样式里的文字样式可能是 null（快照里原样写着），同没有
 */
export function typingDefaultColor(documentTextStyle: object | null | undefined, themeGray900: string | undefined): object | undefined {
  if (typeof documentTextStyle === 'object' && documentTextStyle !== null && 'cl' in documentTextStyle) {
    const color: unknown = documentTextStyle.cl
    return typeof color === 'object' && color !== null ? color : undefined
  }
  return themeGray900 === undefined ? undefined : { rgb: themeGray900 }
}

/** 段落内容的起点（core 的 getParagraphContentStartOffset，:15497-15503）：上一段的段落标记之后，跳过结构标记 */
function paragraphContentStart(body: TypingBody, paragraph: Paragraph): number {
  let previous: Paragraph | undefined
  for (const candidate of body.paragraphs ?? []) {
    if (candidate.startIndex < paragraph.startIndex && (previous === undefined || candidate.startIndex > previous.startIndex))
      previous = candidate
  }
  let offset = previous === undefined ? 0 : previous.startIndex + 1
  while (offset < paragraph.startIndex && PARAGRAPH_CONTAINER_TOKENS.has(body.dataStream.charAt(offset)))
    offset += 1
  return offset
}

/** position 处键入的文字的样式（getTextRunAtPosition，docs-ui :172-211）：选区不折叠时取开头之后的一处，光标处插入时就是光标（doc-links/） */
export function typingStyleAt(body: TypingBody, position: number, defaultColor: object | undefined): object {
  const base = defaultColor === undefined ? {} : { cl: { ...defaultColor } }
  const textRuns = body.textRuns ?? []
  const paragraph = body.paragraphs?.find(item => item.startIndex >= position)
  const atParagraphStart = paragraph !== undefined && paragraphContentStart(body, paragraph) === position
  const sample = atParagraphStart ? position + 1 : position
  // 从后往前并：覆盖取样处的文字段重叠时，靠前的一段盖过靠后的（同 SDK）
  let style: object = base
  for (const run of textRuns.toReversed()) {
    if (sample > run.st && sample <= run.ed)
      style = { ...style, ...run.ts }
  }
  if (atParagraphStart && paragraph.startIndex === position) {
    const markRun = textRuns.find(run => run.st <= position && run.ed > position)
    style = { ...base, ...paragraph.paragraphStyle?.textStyle, ...markRun?.ts, ...paragraph.paragraphStyle?.paragraphMarkTextStyle }
  }
  return style
}

/** 照键入的取法，把整个选区换成 text 的 replace-selection 参数 */
export function replaceSelectionParams({ unitId, body, selection, text, defaultColor }: ReplaceSelectionInput): ReplaceSelectionParams {
  const { start, end } = selection
  const range = body.customRanges?.find(item => end > item.startIndex && end <= item.endIndex)
  const decorations = body.customDecorations?.filter(item => end > item.startIndex && end <= item.endIndex) ?? []
  const last = text.length - 1
  return {
    unitId,
    segmentId: '',
    body: {
      dataStream: text,
      textRuns: [{ st: 0, ed: text.length, ts: typingStyleAt(body, start === end ? end : start + 1, defaultColor) }],
      customRanges: range === undefined || range.wholeEntity === true ? [] : [{ ...range, startIndex: 0, endIndex: last }],
      customDecorations: decorations.map(item => ({ ...item, startIndex: 0, endIndex: last })),
    },
  }
}
