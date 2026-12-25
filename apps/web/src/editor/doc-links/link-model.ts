// 文字文档正文里的链接：找出来、认出现在要改的是哪一条（M6-P4 S3 spec §3）。纯函数，不引用 Univer。
// 一条链接在 customRanges 里可能是连着的几截：给链接中间的几个字改格式时，SDK 在两端把区间拆开，几截的 rangeId 与地址都一样，要到下一次
// 插入或删除文字才合回去（core 的 updateCustomRanges 先拆，更新里没有区间时直接返回，不合并）。画面上它是一条，所以这里合起来看；
// SDK 的“取消链接”只去掉第一截，平台因此接管了它（link-policy.ts）
import { HYPERLINK_RANGE_TYPE } from '@nerve-office/contracts'

/** 正文里的一段：[start, end)，按 UTF-16 计 */
export interface TextSpan {
  readonly start: number
  readonly end: number
}

/** 正文里的一条链接 */
export interface DocLink extends TextSpan {
  /** SDK 的 rangeId（几截的相同） */
  readonly id: string
  readonly url: string
}

/** 用到的正文（Facade 的 FDocument.getBody() 交回的正文满足它） */
export interface LinkBody {
  readonly dataStream: string
  readonly customRanges?: readonly {
    readonly rangeId: string
    readonly rangeType: number
    readonly startIndex: number
    /** 含在内 */
    readonly endIndex: number
    readonly properties?: Readonly<Record<string, unknown>>
  }[]
}

/** 现在执行“链接”会做什么 */
export type DocLinkTarget
  /** 只有光标：在这里插入一段带链接的文字 */
  = | { readonly kind: 'insert', readonly at: number }
  /** 选中了文字：给这几段加上链接。address 是选区碰到的第一条链接的地址（没有时为空串），caret 是写完之后的光标 */
    | { readonly kind: 'cover', readonly spans: readonly TextSpan[], readonly address: string, readonly caret: number }
  /** 光标或选区在一条链接里：改这条链接。text 是它的文字；里面有换段、图片时为 undefined，只能改地址 */
    | { readonly kind: 'edit', readonly link: DocLink, readonly text: string | undefined }

/** 不能带链接、也不能放进单行输入框的字符：段落结尾、分节符、图片与表格的占位，都在 C0 控制字符里；制表符是正文的内容，不算 */
// eslint-disable-next-line no-control-regex -- 要匹配的正是控制字符
const STRUCTURE = /[\u0000-\u0008\u000A-\u001F]/
// eslint-disable-next-line no-control-regex -- 同上
const PLAIN_RUNS = /[^\u0000-\u0008\u000A-\u001F]+/g

/** 正文里的全部链接，按先后；连着的、rangeId 与地址都相同的几截合成一条 */
export function docLinks(body: LinkBody): DocLink[] {
  const links: DocLink[] = []
  const ranges = (body.customRanges ?? []).filter(range => range.rangeType === HYPERLINK_RANGE_TYPE).toSorted((a, b) => a.startIndex - b.startIndex)
  for (const range of ranges) {
    const url = typeof range.properties?.url === 'string' ? range.properties.url : ''
    const last = links.at(-1)
    if (last !== undefined && last.id === range.rangeId && last.url === url && last.end === range.startIndex)
      links[links.length - 1] = { ...last, end: range.endIndex + 1 }
    else
      links.push({ id: range.rangeId, url, start: range.startIndex, end: range.endIndex + 1 })
  }
  return links
}

/** 按 rangeId 找一条链接；给了 startIndex（信息弹窗记下的那一截的开头）时先找含着它的 */
export function findDocLink(body: LinkBody, linkId: unknown, startIndex?: unknown): DocLink | undefined {
  const links = docLinks(body).filter(link => link.id === linkId)
  return links.find(link => typeof startIndex === 'number' && link.start <= startIndex && startIndex < link.end) ?? links[0]
}

/** 一段里可以带链接的文字：跳过换段、图片与表格的占位；只有空白的几截不要 */
function linkableSpans(dataStream: string, { start, end }: TextSpan): TextSpan[] {
  return [...dataStream.slice(start, end).matchAll(PLAIN_RUNS)]
    .filter(([run]) => run.trim() !== '')
    .map(({ index, 0: run }) => ({ start: start + index, end: start + index + run.length }))
}

/** 改这条链接 */
export function editTarget(body: LinkBody, link: DocLink): Extract<DocLinkTarget, { readonly kind: 'edit' }> {
  const text = body.dataStream.slice(link.start, link.end)
  return { kind: 'edit', link, text: STRUCTURE.test(text) ? undefined : text }
}

/**
 * 按现在的选区判断：selections 是正文里的全部文字选区，当前的排在最前（选中几个单元格时没有）。光标正好在链接的开头或末尾不算在链接里，与 SDK 一致
 * （接着键入的字也不进链接）。选中的只有图片、空段落，或者没有选区时为 undefined
 */
export function docLinkTarget(body: LinkBody, selections: readonly TextSpan[]): DocLinkTarget | undefined {
  const links = docLinks(body)
  const selected = selections.filter(({ start, end }) => end > start).toSorted((a, b) => a.start - b.start)
  const caret = selections[0]
  if (selected.length === 0) {
    if (caret === undefined)
      return undefined
    const link = links.find(({ start, end }) => start < caret.start && caret.start < end)
    return link === undefined ? { kind: 'insert', at: caret.start } : editTarget(body, link)
  }
  const [only] = selected
  const within = selected.length === 1 && only !== undefined ? links.find(({ start, end }) => start <= only.start && only.end <= end) : undefined
  if (within !== undefined)
    return editTarget(body, within)
  const spans = selected.flatMap(selection => linkableSpans(body.dataStream, selection))
  const caretAfter = spans.at(-1)?.end
  if (caretAfter === undefined)
    return undefined
  const touched = links.find(link => spans.some(({ start, end }) => link.start < end && start < link.end))
  return { kind: 'cover', spans, address: touched?.url ?? '', caret: caretAfter }
}

/** 填进输入框的文字写进正文之前：制表符换成空格，别的控制字符去掉（它们在正文里是结构） */
export function linkText(value: string): string {
  // eslint-disable-next-line no-control-regex -- 要匹配的正是控制字符
  return value.replaceAll('\t', ' ').replace(/[\u0000-\u001F\u007F]/g, '')
}
