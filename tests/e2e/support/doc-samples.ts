// E2E 的文字文档样本（M6-P2 S5 spec §2）：SDK 保存形状的 doc@1，直接写库（support/database.ts 的 createDocDocument）。
// 取自 M0 经 SDK 保存的样本 spikes/m0/fixtures/doc/doc-text.json（14 个顶层键、5 项资源，同集成与接口测试的最小文档的形状）：
// E2E 按模块边界引用不到 spikes 与 contracts 的测试数据，这里原样写出，单元测试逐项与原件核对（doc-samples.test.ts）。
// - 正文是只读入口要找的几段（spec §8，apps/web/src/editor/testing/doc-read-only-entries.ts）：标题、副标题、一级标题，带加粗、斜体等格式的
//   正文段落，“居中段落”（居中）、“右对齐段落”（右对齐），二到五级标题与一个空段落；
// - 不带图片、表格与链接：插入与修改它们是 P3、P4 的事，带图片的回归样本在 S9；
// - 能过 doc@1 的服务端规则（版式 MODERN、没有页眉页脚、没有分节符与目录）：加载时的规范（M6-P2 S6）不改它，打开不算有修改。
//   S6 另有几份各在一处不合规的样本（文件末尾：旧版式、页眉页脚、多余的分节符、地址不被允许的链接）。
// 快照的 id 换成这份文档的 unitId；段落的 paragraphId 原样保留（SDK 打开时不改它们）

import { HYPERLINK_RANGE_TYPE } from '@nerve-office/contracts'

/** 样本里只读入口要找的几段（正文里的文字） */
export const DOC_SAMPLE_TEXT = {
  title: '文档标题',
  body: '正文段落：加粗、斜体、下划线、删除线、H2O、x2、红色、高亮、大号宋体。中英文混排 English text 与标点，检查换行。',
  /** 居中的一段（标题的入口把它改成标题） */
  centered: '居中段落',
  /** 右对齐的一段（列表的入口在它的开头加列表） */
  right: '右对齐段落',
} as const

/** 正文的 dataStream：段落以 \r 结尾，文末是节的结尾 \n */
const DATA_STREAM = '文档标题\r副标题：M0 文字文档样本\r一级标题\r正文段落：加粗、斜体、下划线、删除线、H2O、x2、红色、高亮、大号宋体。中英文混排 English text 与标点，检查换行。\r居中段落\r右对齐段落\r二级标题\r三级标题\r四级标题\r五级标题\r\r\n'

/** 段落（startIndex 是段落结尾 \r 的下标）：标题 2、副标题 3、一级标题 4、居中 horizontalAlign 2、右对齐 3、二到五级标题 5–8 */
const PARAGRAPHS = [
  { startIndex: 4, paragraphStyle: { namedStyleType: 2 }, paragraphId: 'para_YsQkuyS0xILV' },
  { startIndex: 18, paragraphStyle: { namedStyleType: 3 }, paragraphId: 'para_uU-mrNgNR3uU' },
  { startIndex: 23, paragraphStyle: { namedStyleType: 4 }, paragraphId: 'para_FCKW3aj34k-3' },
  { startIndex: 89, paragraphId: 'para_UGidPcKol-bB' },
  { startIndex: 94, paragraphId: 'para_elhO56VsB4pR', paragraphStyle: { horizontalAlign: 2 } },
  { startIndex: 100, paragraphId: 'para_QT5ZQ0QiY9Hp', paragraphStyle: { horizontalAlign: 3 } },
  { startIndex: 105, paragraphStyle: { namedStyleType: 5 }, paragraphId: 'para_rOUCPfLxdDea' },
  { startIndex: 110, paragraphStyle: { namedStyleType: 6 }, paragraphId: 'para_eJxW-6KBBRpK' },
  { startIndex: 115, paragraphStyle: { namedStyleType: 7 }, paragraphId: 'para_NKdjDcDKFxjS' },
  { startIndex: 120, paragraphStyle: { namedStyleType: 8 }, paragraphId: 'para_V9gaHvoQYpWF' },
  { startIndex: 121, paragraphId: 'para_wcQ-YSI9CW6q' },
]

/** 正文段落里的格式：加粗、斜体、下划线、删除线、下标、上标、文字颜色、背景色、字体与字号 */
const TEXT_RUNS = [
  { ts: { bl: 1 }, st: 29, ed: 31 },
  { ts: { it: 1 }, st: 32, ed: 34 },
  { ts: { ul: { s: 1, t: 12 } }, st: 35, ed: 38 },
  { ts: { st: { s: 1 } }, st: 39, ed: 42 },
  { ts: { va: 2 }, st: 44, ed: 45 },
  { ts: { va: 3 }, st: 48, ed: 49 },
  { ts: { cl: { rgb: '#dc2626' } }, st: 50, ed: 52 },
  { ts: { bg: { rgb: '#fef08a' } }, st: 53, ed: 55 },
  { ts: { ff: 'SimSun', fs: 18 }, st: 56, ed: 60 },
]

/** 版式：MODERN（documentFlavor 2），A4 的页面与页边距，没有页眉页脚 */
const DOCUMENT_STYLE = {
  pageSize: { width: 793.7, height: 1122.5 },
  documentFlavor: 2,
  marginTop: 50,
  marginBottom: 50,
  marginRight: 50,
  marginLeft: 50,
  autoHyphenation: 1,
  doNotHyphenateCaps: 0,
  consecutiveHyphenLimit: 2,
  defaultHeaderId: '',
  defaultFooterId: '',
  evenPageHeaderId: '',
  evenPageFooterId: '',
  firstPageHeaderId: '',
  firstPageFooterId: '',
  evenAndOddHeaders: 0,
  useFirstPageHeaderFooter: 0,
  marginHeader: 30,
  marginFooter: 30,
  renderConfig: { zeroWidthParagraphBreak: 0, vertexAngle: 0, centerAngle: 0, background: { rgb: '#ccc' } },
}

/** doc@1 的 5 项资源，都是空的（M0 经 SDK 保存时写出的样子） */
const RESOURCES = [
  { name: 'DOC_OBJECT_PERMISSION_PLUGIN', data: '[]' },
  { name: 'DOC_WORD_STYLES_PLUGIN', data: '' },
  { name: 'DOC_NOTE_PLUGIN', data: '' },
  { name: 'DOC_DRAWING_PLUGIN', data: '{"data":{},"order":[]}' },
  { name: 'DOC_HYPER_LINK_PLUGIN', data: '{"links":[]}' },
]

/** 样本的快照（JSON 文本），id 是 unitId；顶层键的先后与原件相同（database.ts 的 SnapshotFor） */
export function docSampleFor(unitId: string): string {
  return JSON.stringify({
    id: unitId,
    locale: 'zhCN',
    title: '空白文字文档',
    tableSource: {},
    drawings: {},
    drawingsOrder: [],
    headers: {},
    footers: {},
    notes: {},
    noteSettings: {},
    body: { dataStream: DATA_STREAM, customBlocks: [], customRanges: [], paragraphs: PARAGRAPHS, textRuns: TEXT_RUNS, tables: [], sectionBreaks: [], customDecorations: [] },
    documentStyle: DOCUMENT_STYLE,
    settings: {},
    resources: RESOURCES,
  })
}

// ---- 加载时规范与拒收的样本（M6-P2 S6 spec §6）：各在一处与合规的样本不同，直接写库（模拟缺陷或绕过客户端的请求）----

/** 合规样本的快照（对象）：下面几个在它上面改 */
interface SampleSnapshot {
  documentStyle: Record<string, unknown>
  headers: Record<string, unknown>
  footers: Record<string, unknown>
  body: { dataStream: string, paragraphs: { startIndex: number }[], textRuns: { st: number, ed: number }[], sectionBreaks: unknown[], customRanges: unknown[] }
}

function sampleSnapshot(unitId: string): SampleSnapshot {
  return JSON.parse(docSampleFor(unitId)) as SampleSnapshot
}

/** 改成旧的分页版式（documentFlavor 1，TRADITIONAL） */
function traditional(snapshot: SampleSnapshot): SampleSnapshot {
  snapshot.documentStyle.documentFlavor = 1
  return snapshot
}

/** 旧的分页版式：服务端规则 doc-flavor */
export function docTraditionalFor(unitId: string): string {
  return JSON.stringify(traditional(sampleSnapshot(unitId)))
}

/** 加上页眉页脚，documentStyle 里的默认页眉页脚指向它们 */
function headerFooter(snapshot: SampleSnapshot): SampleSnapshot {
  snapshot.headers = { h1: { headerId: 'h1', body: { dataStream: '页眉\r\n', paragraphs: [{ startIndex: 2, paragraphId: 'p_h1' }] } } }
  snapshot.footers = { f1: { footerId: 'f1', body: { dataStream: '页脚\r\n', paragraphs: [{ startIndex: 2, paragraphId: 'p_f1' }] } } }
  snapshot.documentStyle.defaultHeaderId = 'h1'
  snapshot.documentStyle.defaultFooterId = 'f1'
  return snapshot
}

/** 带页眉页脚：服务端规则 doc-header-footer */
export function docHeaderFooterFor(unitId: string): string {
  return JSON.stringify(headerFooter(sampleSnapshot(unitId)))
}

/** 多余的分节符插在第一段（标题）的段落结尾之后：dataStream 里的下标 */
export const EXTRA_SECTION_BREAK_AT = 5

/**
 * 标题之后多一个分节符（单元格之外、不在文末）：服务端规则 doc-section-break。插入一个字符，之后的段落与文字样式的下标都加一
 * （样本的文字样式都在正文段落里，不跨插入的位置；E2E 不依赖 SDK，按这几类列表手工改写，打开之后应当逐字节回到合规的样本）。
 * entry 为假时不写条目，只有 dataStream 里的字符（DEF-089 的③，M6-P2 S9）
 */
function extraSectionBreak(snapshot: SampleSnapshot, entry = true): SampleSnapshot {
  const { body } = snapshot
  const at = EXTRA_SECTION_BREAK_AT
  const shift = (index: number): number => index >= at ? index + 1 : index
  body.dataStream = `${body.dataStream.slice(0, at)}\n${body.dataStream.slice(at)}`
  body.paragraphs = body.paragraphs.map(paragraph => ({ ...paragraph, startIndex: shift(paragraph.startIndex) }))
  body.textRuns = body.textRuns.map(run => ({ ...run, st: shift(run.st), ed: shift(run.ed) }))
  body.sectionBreaks = entry ? [{ startIndex: at, sectionId: 'extra' }] : []
  return snapshot
}

/** 标题之后多一个分节符：服务端规则 doc-section-break */
export function docExtraSectionBreakFor(unitId: string): string {
  return JSON.stringify(extraSectionBreak(sampleSnapshot(unitId)))
}

/** 标题之后多一个没有条目的分节符（只有 dataStream 里的字符，DEF-089 的③）：服务端规则 doc-section-break */
export function docBareSectionBreakFor(unitId: string): string {
  return JSON.stringify(extraSectionBreak(sampleSnapshot(unitId), false))
}

/** 三样都有（旧版式、页眉页脚、多余的分节符）：规范之后应当逐字节回到合规的样本 */
export function docAllThreeFor(unitId: string): string {
  return JSON.stringify(extraSectionBreak(headerFooter(traditional(sampleSnapshot(unitId)))))
}

/** 地址不被允许的链接落在第几段（从 0 起）：正文段落 */
export const BAD_LINK_PARAGRAPH = 3

/**
 * 正文段落里一个地址不被允许的链接（脚本协议）：服务端规则 link-address，位置是这一段。加载时的规范不管链接，保存时由服务端拒收
 * （spec §3.6）；样本的链接资源照旧是空的
 */
export function docBadLinkFor(unitId: string): string {
  const snapshot = sampleSnapshot(unitId)
  const start = snapshot.body.dataStream.indexOf(DOC_SAMPLE_TEXT.body)
  snapshot.body.customRanges = [{ rangeId: 'bad-link', rangeType: HYPERLINK_RANGE_TYPE, startIndex: start, endIndex: start + 3, properties: { url: ['java', 'script:alert(1)'].join('') } }]
  return JSON.stringify(snapshot)
}

// ---- 大纲用的长文档（M6-P2 S8，US-M6-08）----

/** 大纲样本里的标题：标题、副标题与一到五级标题各一段（副标题不进大纲：SDK 的大纲只列标题与一到五级） */
export const DOC_OUTLINE_HEADINGS = {
  title: '大纲样本',
  subtitle: '副标题不在大纲里',
  /** 一到五级标题，按先后 */
  levels: ['第一章 总则', '第一节 范围', '一、适用对象', '（一）团队成员', '1. 新加入的成员'],
} as const

/** 每个标题之后、文末各有几段正文：每段约两行，几段合起来比一屏高，点大纲的每一项都要滚动，最后一个标题也滚得到顶 */
const OUTLINE_BODY_PARAGRAPHS = 12

/** 大纲样本的第 n 段正文（从 1 起，各段不同；第一到十二段在副标题与一级标题之间） */
export function outlineBodyText(n: number): string {
  return `第 ${n} 段正文：这一段只用来把文档撑长，让大纲里的每一项都在屏幕之外，点它时编辑器要滚过去才看得到。这里没有标题，大纲里也不列它。`
}

/**
 * 大纲用的长文档：在样本（docSampleFor）上换掉正文，其余不变（同样过得了 doc@1 的服务端规则，打开不算有修改）。
 * 标题与一到五级标题带 SDK 设标题时写下的 headingId（docs-ui 的 SetParagraphNamedStyleCommand：随机 6 位），一到五级另有 outlineLevel（0–4），
 * 副标题也有 headingId 但不进大纲。大纲按 headingId 找段落：样本（docSampleFor）里 M0 的标题没有 headingId，点哪一项都跳到第一个没有它的段落，
 * 不能用来核对跳转
 */
export function docOutlineSampleFor(unitId: string): string {
  const snapshot = JSON.parse(docSampleFor(unitId)) as { body: Record<string, unknown> }
  let dataStream = ''
  let bodyCount = 0
  const paragraphs: { startIndex: number, paragraphId: string, paragraphStyle?: Record<string, unknown> }[] = []
  const add = (text: string, paragraphStyle?: Record<string, unknown>): void => {
    dataStream += `${text}\r`
    paragraphs.push({ startIndex: dataStream.length - 1, paragraphId: `para_outline${String(paragraphs.length).padStart(3, '0')}`, ...(paragraphStyle === undefined ? {} : { paragraphStyle }) })
  }
  const addBody = (): void => {
    for (let index = 0; index < OUTLINE_BODY_PARAGRAPHS; index += 1) {
      bodyCount += 1
      add(outlineBodyText(bodyCount))
    }
  }
  add(DOC_OUTLINE_HEADINGS.title, { namedStyleType: 2, headingId: 'olTitl' })
  add(DOC_OUTLINE_HEADINGS.subtitle, { namedStyleType: 3, headingId: 'olSubt' })
  DOC_OUTLINE_HEADINGS.levels.forEach((text, level) => {
    addBody()
    add(text, { namedStyleType: 4 + level, headingId: `olLvl${level + 1}`, outlineLevel: level })
  })
  addBody()
  snapshot.body = { dataStream: `${dataStream}\n`, customBlocks: [], customRanges: [], paragraphs, textRuns: [], tables: [], sectionBreaks: [], customDecorations: [] }
  return JSON.stringify(snapshot)
}

// ---- 视图状态用的长文档（M6-P2 S11，审查 B 的推测）----

/**
 * 长文档的段数：每段约两行，合起来约三十页 A4 那么长，把文末推到文首几十屏之外。doc@1 不注册排版 Worker，SDK 建好文档时就同步排完全文
 * （ADR-028 §3）；启用排版 Worker（doc@2）之后排版分帧，SDK 设选区要推迟到选区那一页排好，这份样本守着那时的恢复（S11 审查 B 的推测，在 doc@1 下不成立）
 */
export const LONG_DOC_PARAGRAPHS = 600

/** 视图状态的核对把选区放在这一段：文末附近，之后还有几十段，滚轮还能往下滚 */
export const LONG_DOC_TARGET_PARAGRAPH = 540

/** 长文档的第 n 段（从 1 起，各段不同） */
export function longDocText(n: number): string {
  return `长文档第 ${n} 段：这一段只用来把文档撑长，让文末离文首几十屏；重建编辑器之后，选区与滚动位置要回到这一带。`
}

/** 视图状态用的长文档：在样本（docSampleFor）上换掉正文，其余不变（同样过得了 doc@1 的服务端规则，打开不算有修改） */
export function docLongSampleFor(unitId: string): string {
  const snapshot = JSON.parse(docSampleFor(unitId)) as { body: Record<string, unknown> }
  let dataStream = ''
  const paragraphs: { startIndex: number, paragraphId: string }[] = []
  for (let n = 1; n <= LONG_DOC_PARAGRAPHS; n += 1) {
    dataStream += `${longDocText(n)}\r`
    paragraphs.push({ startIndex: dataStream.length - 1, paragraphId: `para_long${String(n).padStart(4, '0')}` })
  }
  snapshot.body = { dataStream: `${dataStream}\n`, customBlocks: [], customRanges: [], paragraphs, textRuns: [], tables: [], sectionBreaks: [], customDecorations: [] }
  return JSON.stringify(snapshot)
}
