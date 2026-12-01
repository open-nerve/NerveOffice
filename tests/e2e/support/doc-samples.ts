// E2E 的文字文档样本（M6-P2 S5 spec §2）：SDK 保存形状的 doc@1，直接写库（support/database.ts 的 createDocDocument）。
// 取自 M0 经 SDK 保存的样本 spikes/m0/fixtures/doc/doc-text.json（14 个顶层键、5 项资源，同集成与接口测试的最小文档的形状）：
// E2E 按模块边界引用不到 spikes 与 contracts 的测试数据，这里原样写出，单元测试逐项与原件核对（doc-samples.test.ts）。
// - 正文是只读入口要找的几段（spec §8，apps/web/src/editor/testing/doc-read-only-entries.ts）：标题、副标题、一级标题，带加粗、斜体等格式的
//   正文段落，“居中段落”（居中）、“右对齐段落”（右对齐），二到五级标题与一个空段落；
// - 不带图片、表格与链接：插入与修改它们是 P3、P4 的事，带图片的回归样本在 S9；
// - 能过 doc@1 的服务端规则（版式 MODERN、没有页眉页脚、没有分节符与目录）：进入再退出编辑会保存，S6 之前还没有加载时规范。
// 快照的 id 换成这份文档的 unitId；段落的 paragraphId 原样保留（SDK 打开时不改它们）

/** 样本里只读入口要找的几段（正文里的文字） */
export const DOC_SAMPLE_TEXT = {
  title: '文档标题',
  body: '正文段落：加粗、斜体、下划线、删除线、H2O、x2、红色、高亮、大号宋体。中英文混排 English text 与标点，检查换行。',
  /** 居中的一段（标题的入口把它改成标题） */
  centered: '居中段落',
  /** 右对齐的一段（列表的入口在它的开头加列表） */
  right: '右对齐段落',
} as const

/**
 * 正文段落里各个界面入口落笔的地方（正文里只出现一次，互不重叠）：能编辑时的对照在同一份文档里逐项做，前一项的改动不影响后一项的定位
 * （support/doc-read-only.ts 的 DOC_UI_ENTRIES）
 */
export const DOC_SAMPLE_SPOTS = {
  /** 在它前面键入 */
  typing: '中英文混排',
  /** 光标放在它的第 3 个字后面按退格 */
  delete: 'English',
  /** 复制它的前两个字 */
  copy: '检查换行',
  /** 粘贴到它前面 */
  paste: '与标点',
  /** 选中它的前两个字加粗 */
  bold: '大号宋体',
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
