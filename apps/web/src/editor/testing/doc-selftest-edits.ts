// 文字文档页面自检落笔的地方与预期的值（M6-P2 S10 spec §3.5）：自检（doc-selftest.ts）、计划与服务器上的核对
// （tests/e2e/support/selftest-plan.ts）、真实 Safari 的驱动与 Playwright 的校准共用一份，免得各自漂移。
// - 落笔的地方按文字找（uniqueOffset：在正文里只出现一次才算），每项落在样本（tests/e2e/support/doc-samples.ts）里不同的一段，
//   前一项的改动不影响后一项的定位；与样本的一致性（只出现一次、互不重叠，也不碰只读入口落笔的地方）由 E2E 的单元测试核对；
// - 写进文档的值按键的子集核对（sameValue）：只看这一项改的键，SDK 另写的键（标题的 headingId、列表的 listId 等）不管；
// - doc-format 的五项每种入口各一项（spec §3.2 的表）；doc-enter-exit 的打字、doc-composition 的组字各插在一段的开头；
// - doc-slash（M6-P3 S7，P3 设计 §3.9）：落笔的地方、做完之后的正文与“标题1”那一段（DOC_SLASH、docSlashStream、docSlashProblems）；
// - doc-paste（M6-P4 S8，P4 设计 §3.9）：粘贴的内容、落笔的地方、做完之后的正文与格式（DOC_PASTE、docPasteStream、docPasteProblems）。
// 这个文件不引用任何模块（eslint.config.ts 的 SELFTEST_SHARED_FILES）：E2E 也引用它，Playwright 的进程里不能带进 Univer 与 web 的其他代码。

/** 正文（用到的部分，SDK 保存的形状：段落的 startIndex 是段落结尾 \r 的下标；文字的样式从 st 到 ed 之前） */
export interface DocSelftestBody {
  readonly dataStream: string
  readonly textRuns?: readonly { readonly st: number, readonly ed: number, readonly ts?: Readonly<Record<string, unknown>> }[]
  readonly paragraphs?: readonly {
    readonly startIndex: number
    readonly paragraphStyle?: Readonly<Record<string, unknown>>
    readonly bullet?: { readonly listType?: string }
  }[]
  /** 链接（地址在 properties.url），endIndex 是最后一个字的下标 */
  readonly customRanges?: readonly { readonly startIndex: number, readonly endIndex: number, readonly properties?: Readonly<Record<string, unknown>> }[]
}

/** text 在 dataStream 里出现了几次（重叠的也算） */
function occurrences(dataStream: string, text: string): number {
  let count = 0
  for (let at = dataStream.indexOf(text); at >= 0; at = dataStream.indexOf(text, at + 1))
    count += 1
  return count
}

/** text 在 dataStream 里的起点：只出现一次时；没有或不止一次时 undefined（不知道改的是哪一处） */
export function uniqueOffset(dataStream: string, text: string): number | undefined {
  return occurrences(dataStream, text) === 1 ? dataStream.indexOf(text) : undefined
}

/** 没找到落笔的地方时的说明 */
function notFound(dataStream: string, text: string): string {
  return occurrences(dataStream, text) === 0 ? `正文里没有“${text}”` : `“${text}”在正文里不止一处`
}

/**
 * actual 含 expected 的全部内容：对象按键的子集（嵌套的对象也是），数组逐项、长度相同，基本值严格相等（Object.is）。
 * 实际多出的键不管
 */
export function sameValue(actual: unknown, expected: unknown): boolean {
  if (Array.isArray(expected))
    return Array.isArray(actual) && actual.length === expected.length && expected.every((item, index) => sameValue(actual[index], item))
  if (typeof expected === 'object' && expected !== null) {
    if (typeof actual !== 'object' || actual === null || Array.isArray(actual))
      return false
    const record = actual as Readonly<Record<string, unknown>>
    return Object.entries(expected).every(([key, value]) => sameValue(record[key], value))
  }
  return Object.is(actual, expected)
}

/** 一项格式的入口 */
export type DocFormatEntry
  /** 功能区上命令 id 是 item 的按钮 */
  = | { readonly kind: 'ribbon-button', readonly item: string }
  /** 功能区上的分体按钮（左半边是按钮，右半边打开样式的下拉）：点左半边 */
    | { readonly kind: 'ribbon-split-button', readonly item: string }
  /** 功能区上的下拉：点开，选名字是 option 的一项 */
    | { readonly kind: 'ribbon-dropdown', readonly item: string, readonly option: string }
  /** 快捷键：Ctrl（macOS 上 Cmd）加这个键（key、code 与 keyCode 照浏览器的 KeyboardEvent，SDK 按 keyCode 认） */
    | { readonly kind: 'shortcut', readonly key: string, readonly code: string, readonly keyCode: number }
  /** 右键菜单的“段落设置”打开侧栏，侧栏里标签是 field 的数字框填 value */
    | { readonly kind: 'paragraph-setting', readonly field: string, readonly value: string }

/** 一项写进文档的 */
export type DocFormatExpected
  /** 选中的每个字的样式含这些 */
  = | { readonly text: Readonly<Record<string, unknown>> }
  /** 光标所在的段落的样式含这些 */
    | { readonly paragraph: Readonly<Record<string, unknown>> }
  /** 光标所在的段落是这种列表（listType）的列表项 */
    | { readonly list: string }

/** doc-format 的一项格式 */
export interface DocFormatEdit {
  readonly id: 'bold' | 'italic' | 'heading' | 'list' | 'indent'
  readonly name: string
  /** 落笔的文字（样本里只出现一次，不跨段） */
  readonly target: string
  /** 选中 target 里从 from 到 to 之前的字；相同时是光标 */
  readonly select: { readonly from: number, readonly to: number }
  readonly entry: DocFormatEntry
  /** 等它执行完的命令 */
  readonly command: string
  /** 之后的撤销、重做：功能区的“撤销”“重做”，或快捷键 Ctrl/Cmd+Z、Ctrl/Cmd+Y */
  readonly undoRedo: 'ribbon' | 'shortcut'
  readonly expected: DocFormatExpected
}

/**
 * doc-format 的五项（spec §3.2）：每种入口各一项，落在样本里不同的段落（二到五级标题与副标题；只读入口落笔的地方在正文段落、
 * 居中与右对齐两段和文末，不碰）。左缩进打开侧栏，排在最后，之后关掉侧栏。
 * - 加粗：样本里的标题段落没有文字的样式（标题的粗细来自段落样式，SDK 按文字的样式判断该加还是该去），点了就是加粗；
 * - 标题 1：二级标题（namedStyleType 5）改成标题 1（4），大纲的层级是 0；
 * - 有序列表：五级标题这一段成为有序列表的列表项。
 */
export const DOC_FORMAT_EDITS: readonly DocFormatEdit[] = [
  {
    id: 'bold',
    name: '加粗',
    target: '三级标题',
    select: { from: 0, to: 2 },
    entry: { kind: 'ribbon-button', item: 'doc.command.set-inline-format-bold' },
    command: 'doc.command.set-inline-format-bold',
    undoRedo: 'ribbon',
    expected: { text: { bl: 1 } },
  },
  {
    id: 'italic',
    name: '斜体',
    target: '四级标题',
    select: { from: 0, to: 2 },
    entry: { kind: 'shortcut', key: 'i', code: 'KeyI', keyCode: 73 },
    command: 'doc.command.set-inline-format-italic',
    undoRedo: 'ribbon',
    expected: { text: { it: 1 } },
  },
  {
    id: 'heading',
    name: '标题 1',
    target: '二级标题',
    select: { from: 1, to: 1 },
    entry: { kind: 'ribbon-dropdown', item: 'doc.command.set-paragraph-named-style', option: '标题1' },
    command: 'doc.command.set-paragraph-named-style',
    undoRedo: 'shortcut',
    expected: { paragraph: { namedStyleType: 4, outlineLevel: 0 } },
  },
  {
    id: 'list',
    name: '有序列表',
    target: '五级标题',
    select: { from: 1, to: 1 },
    entry: { kind: 'ribbon-split-button', item: 'doc.command.order-list' },
    command: 'doc.command.order-list',
    undoRedo: 'shortcut',
    expected: { list: 'ORDER_LIST' },
  },
  {
    id: 'indent',
    name: '左缩进',
    target: '副标题：M0',
    select: { from: 1, to: 1 },
    entry: { kind: 'paragraph-setting', field: '左边距(px)', value: '24' },
    command: 'doc-paragraph-setting.command',
    undoRedo: 'ribbon',
    expected: { paragraph: { indentStart: { v: 24 } } },
  },
]

/** 一项格式在正文里的问题；符合预期时 undefined */
export function docFormatProblem(body: DocSelftestBody, edit: DocFormatEdit): string | undefined {
  const start = uniqueOffset(body.dataStream, edit.target)
  if (start === undefined)
    return notFound(body.dataStream, edit.target)
  const { expected } = edit
  if ('text' in expected) {
    for (let index = edit.select.from; index < edit.select.to; index += 1) {
      const at = start + index
      const style = body.textRuns?.find(run => run.st <= at && at < run.ed)?.ts ?? {}
      if (!sameValue(style, expected.text))
        return `“${edit.target}”的第 ${index + 1} 个字的样式是 ${JSON.stringify(style)}，应当含 ${JSON.stringify(expected.text)}`
    }
    return undefined
  }
  // 落笔的文字不跨段：它所在的段落是结尾在它之后的第一段
  const paragraph = body.paragraphs?.find(candidate => candidate.startIndex >= start + edit.target.length)
  if (paragraph === undefined)
    return `找不到“${edit.target}”所在的段落`
  if ('paragraph' in expected) {
    const style = paragraph.paragraphStyle ?? {}
    return sameValue(style, expected.paragraph) ? undefined : `“${edit.target}”所在段落的样式是 ${JSON.stringify(style)}，应当含 ${JSON.stringify(expected.paragraph)}`
  }
  const listType = paragraph.bullet?.listType
  if (listType === undefined)
    return `“${edit.target}”所在的段落不是列表项，应当是 ${expected.list}`
  return listType === expected.list ? undefined : `“${edit.target}”所在的段落是 ${listType} 的列表项，应当是 ${expected.list}`
}

/** 五项格式在正文里的问题（每条前面是这一项的名字）；都符合预期时是空的 */
export function docFormatProblems(body: DocSelftestBody): string[] {
  return DOC_FORMAT_EDITS.flatMap((edit) => {
    const problem = docFormatProblem(body, edit)
    return problem === undefined ? [] : [`${edit.name}：${problem}`]
  })
}

/** 把 text 插在 dataStream 里只出现一次的 before 之前，交回插入之后的 dataStream；before 没有或不止一处时抛错（计划写错了） */
export function insertedBefore(dataStream: string, before: string, text: string): string {
  const at = uniqueOffset(dataStream, before)
  if (at === undefined)
    throw new Error(`插入的位置找不到：${notFound(dataStream, before)}`)
  return `${dataStream.slice(0, at)}${text}${dataStream.slice(at)}`
}

/** doc-enter-exit 在编辑时打的字：插在标题这一段的开头（spec §3.3） */
export const DOC_ENTER_EXIT_TYPING = { before: '文档标题', text: '进入、退出编辑的自检' } as const

/**
 * doc-composition 的组字（spec §3.4）：插在一级标题这一段的开头，拼音逐步变长，最后选定 commit。每一步的停顿与组字结束之后的等待
 * 在 doc-selftest.ts
 */
export const DOC_COMPOSITION = { before: '一级标题', steps: ['n', 'ni', 'ni h', 'ni ha', 'ni hao'], commit: '你好' } as const

// ---- doc-slash（M6-P3 S7）----

/** 把 text 插在 dataStream 的偏移 at 处；at 不在正文里时抛错 */
export function insertedAt(dataStream: string, at: number, text: string): string {
  if (!Number.isInteger(at) || at < 0 || at > dataStream.length)
    throw new Error(`插入的偏移 ${at} 不在正文里（正文长 ${dataStream.length}）`)
  return `${dataStream.slice(0, at)}${text}${dataStream.slice(at)}`
}

/** anchor（在 dataStream 里只出现一次、不跨段）所在那一段的段落结尾 \r 的下标；anchor 没有或不止一处、之后没有段落结尾时抛错 */
export function paragraphEndOf(dataStream: string, anchor: string): number {
  const at = uniqueOffset(dataStream, anchor)
  if (at === undefined)
    throw new Error(`锚点找不到：${notFound(dataStream, anchor)}`)
  const end = dataStream.indexOf('\r', at + anchor.length)
  if (end < 0)
    throw new Error(`“${anchor}”之后没有段落结尾`)
  return end
}

/** 两份 dataStream 第一处不同的地方（给不通过时的说明）：偏移、从那里起的十几个字（控制字符按 JSON 的转义写出）与两者的长度 */
export function streamDifference(actual: string, expected: string): string {
  let at = 0
  while (at < actual.length && at < expected.length && actual[at] === expected[at])
    at += 1
  const from = (text: string): string => JSON.stringify(text.slice(at, at + 12))
  return `偏移 ${at} 起是 ${from(actual)}，应当是 ${from(expected)}（长度 ${actual.length}，应当是 ${expected.length}）`
}

/** 表格的标记（与 contracts 的 DOC_TABLE_TOKENS 相同；这个文件不引用模块，另外写出，单元测试核对两者相同） */
export const DOC_TABLE_MARKS = { tableStart: '\x1A', rowStart: '\x1B', cellStart: '\x1C', cellEnd: '\x1D', rowEnd: '\x0E', tableEnd: '\x0F' } as const

/** 第一格的文字从表格的起点往后第几个字开始：表格、第一行、第一格的起始标记之后 */
export const DOC_TABLE_FIRST_CELL = 3

/**
 * 各格的文字（按行）组成的表格的 dataStream：每格是这一格的文字、一个段落的结尾与节的结尾（SDK 新建的表格，docs-ui 1.0.1 的 genEmptyTable；
 * 同 E2E 的 support/doc-tables.ts 的 tableStreamOf）
 */
export function docTextTable(cells: readonly (readonly string[])[]): string {
  const { tableStart, rowStart, cellStart, cellEnd, rowEnd, tableEnd } = DOC_TABLE_MARKS
  return `${tableStart}${cells.map(texts => `${rowStart}${texts.map(text => `${cellStart}${text}\r\n${cellEnd}`).join('')}${rowEnd}`).join('')}${tableEnd}`
}

/** rows 行 cols 列的表格的 dataStream：第一格的文字是 first，其余是空的 */
export function docTableStream(rows: number, cols: number, first = ''): string {
  return docTextTable(Array.from({ length: rows }, (_, row) => Array.from({ length: cols }, (_, column) => row === 0 && column === 0 ? first : '')))
}

/**
 * doc-slash 落笔的地方（P3 设计 §3.9；同 E2E 的 specs/doc-editor/slash.spec.ts 的几种情形，按页面自检的样子收窄）：
 * - 空段落在锚点（样本里只出现一次、所在的段落不是标题）那一段的末尾按回车新起，光标在里面；
 * - keydown 那一路：按下 `/`，平台插入一次、菜单打开；接着打 typed（按下、输入、松开，同真实的按键），字都进正文、菜单关上；
 * - beforeinput 那一路（Safari 中文标点的序列：insertText 的 beforeinput 被平台取消、插入，之后是 keyCode 229 的按下）：同上；
 * - Esc：菜单关上，`/` 留在正文里；
 * - 选“标题1”：样本最后的空段落（after 之后）里，菜单打开时当前项就是它，按回车：`/` 删去，这一段成为标题 1；
 * - 插入表格：keydown 那一路留下的那一段（anchor）之后新起空段落，按 ↑ 选到“插入表格”、回车，对话框按默认的 rows 行 cols 列确定：
 *   表格插在这个空段落的位置，光标在第一格；
 * - 单元格里：第一格里按下 `/`，只进一次、菜单不开；非空段落：text 的第 offset 个字之后按 Safari 中文标点的序列键入 `/`，同样。
 */
export const DOC_SLASH = {
  keydown: { anchor: '检查换行。', typed: 'usr' },
  beforeinput: { anchor: '居中段落', typed: 'tmp' },
  escape: { anchor: '右对齐段落' },
  heading: { after: '五级标题', label: '标题1', namedStyleType: 4 },
  table: { anchor: '/usr', label: '插入表格', rows: 3, cols: 5 },
  nonEmpty: { text: '居中段落', offset: 2 },
} as const

/** doc-slash 做完之后正文的 dataStream（sample 是打开时的；锚点没有或不止一处时抛错） */
export function docSlashStream(sample: string): string {
  const { keydown, beforeinput, escape, table, nonEmpty } = DOC_SLASH
  const afterParagraph = (anchor: string, text: string) => (dataStream: string): string => insertedAt(dataStream, paragraphEndOf(dataStream, anchor), text)
  const steps: readonly ((dataStream: string) => string)[] = [
    afterParagraph(keydown.anchor, `\r/${keydown.typed}`),
    afterParagraph(beforeinput.anchor, `\r/${beforeinput.typed}`),
    afterParagraph(escape.anchor, '\r/'),
    // 选“标题1”：`/` 插入又删去，正文不变
    // 插入表格：回车新起的空段落（段落结尾之后）的位置换成表格，表格之后是这个空段落原来的结尾；第一格里键入了 `/`
    afterParagraph(table.anchor, `\r${docTableStream(table.rows, table.cols, '/')}\r`),
    (dataStream) => {
      const at = uniqueOffset(dataStream, nonEmpty.text)
      if (at === undefined)
        throw new Error(`非空段落找不到：${notFound(dataStream, nonEmpty.text)}`)
      return insertedAt(dataStream, at + nonEmpty.offset, '/')
    },
  ]
  return steps.reduce((dataStream, step) => step(dataStream), sample)
}

/**
 * doc-slash 存下的正文有什么问题（空数组就是对的）：dataStream 恰是 docSlashStream(sample)，“标题1”那一段（heading.after 之后的那一段）
 * 的样式是标题 1
 */
export function docSlashProblems(body: DocSelftestBody, sample: string): string[] {
  const problems: string[] = []
  const expected = docSlashStream(sample)
  if (body.dataStream !== expected)
    problems.push(`正文不是 doc-slash 做完的样子：${streamDifference(body.dataStream, expected)}`)
  const { after, namedStyleType } = DOC_SLASH.heading
  const anchor = uniqueOffset(body.dataStream, after)
  if (anchor === undefined) {
    problems.push(notFound(body.dataStream, after))
    return problems
  }
  const end = body.dataStream.indexOf('\r', anchor + after.length)
  const next = end < 0 ? -1 : body.dataStream.indexOf('\r', end + 1)
  const style = body.paragraphs?.find(paragraph => paragraph.startIndex === next)?.paragraphStyle ?? {}
  if (style.namedStyleType !== namedStyleType)
    problems.push(`“${after}”之后的空段落的样式是 ${JSON.stringify(style)}，应当是标题 1（namedStyleType ${namedStyleType}）`)
  return problems
}

// ---- doc-paste（M6-P4 S8）----

/** 刚粘贴的网页内容里带粗体与链接的一段：之后再从正文里复制它 */
const PASTED_LINE = { text: '正文加粗，见说明。', bold: '加粗', link: '说明', url: 'https://example.com/doc' } as const

/**
 * doc-paste 粘贴的内容与落笔的地方（P4 设计 §3.9；同 E2E 的 specs/doc-editor/paste.spec.ts 的几种情形，按页面自检的样子收窄）：
 * - textOnly：锚点（样本里只出现一次、所在的段落没有样式，在正文靠上的地方）那一段之后新起的空段落里，粘贴带格式的两段，再从“粘贴选项”里
 *   改成“仅保留文本”；
 * - web：另一个锚点之后新起的空段落里，粘贴一段网页内容：标题 2、带粗体与链接的一段、项目符号、表格，最后一段带着外站 thirdParty 上的一张
 *   图片（不收，也不该去取它）；
 * - own：选中 web 粘贴进来的那一段的全部文字，复制，粘贴到样本最后的空段落（after 之后）。
 */
export const DOC_PASTE = {
  textOnly: { anchor: '检查换行。', html: '<h3>只要文字</h3><p><b>粗</b>与<i>斜</i></p>', text: '只要文字\n粗与斜' },
  web: {
    anchor: '居中段落',
    thirdParty: 'third.example',
    html: `<h2>粘贴的标题</h2><p>正文<b>加粗</b>，见<a href="${PASTED_LINE.url}">说明</a>。</p><ul><li>一项</li><li>两项</li></ul><table><tr><td>甲</td><td>乙</td></tr><tr><td>丙</td><td>丁</td></tr></table><p>配图<img src="https://third.example/a.png" width="90" height="60"></p>`,
    text: `粘贴的标题\n${PASTED_LINE.text}\n一项\n两项\n甲\t乙\n丙\t丁\n配图`,
    heading: '粘贴的标题',
    items: ['一项', '两项'],
    cells: [['甲', '乙'], ['丙', '丁']],
    last: '配图',
  },
  own: { ...PASTED_LINE, after: '五级标题' },
} as const

/** web 那一份粘贴进正文之后的样子 */
export function docPastedWeb(): string {
  const { heading, items, cells, last } = DOC_PASTE.web
  return `${[heading, PASTED_LINE.text, ...items].join('\r')}\r${docTextTable(cells)}${last}\r`
}

/** doc-paste 做完之后正文的 dataStream（sample 是打开时的；锚点没有或不止一处时抛错） */
export function docPasteStream(sample: string): string {
  const { web, textOnly, own } = DOC_PASTE
  const afterParagraph = (dataStream: string, anchor: string, text: string): string => insertedAt(dataStream, paragraphEndOf(dataStream, anchor), text)
  const plain = afterParagraph(sample, textOnly.anchor, `\r${textOnly.text.replaceAll('\n', '\r')}`)
  const pasted = afterParagraph(plain, web.anchor, `\r${docPastedWeb()}`)
  return insertedAt(pasted, paragraphEndOf(pasted, own.after) + 1, own.text)
}

/** text 在 dataStream 里的各处起点 */
function offsetsOf(dataStream: string, text: string): number[] {
  const found: number[] = []
  for (let at = dataStream.indexOf(text); at >= 0; at = dataStream.indexOf(text, at + 1))
    found.push(at)
  return found
}

/**
 * 正文里 doc-paste 粘贴的格式有什么问题（空数组就是对的）：标题 2、项目符号，“仅保留文本”的第一段没有标题的样式，own 的那一段（粘贴之后 times 处）
 * 各处都有粗体与链接
 */
export function docPasteFormatProblems(body: DocSelftestBody, times: number): string[] {
  const { web, textOnly, own } = DOC_PASTE
  const paragraphOf = (text: string) => {
    const at = uniqueOffset(body.dataStream, `${text}\r`)
    return at === undefined ? undefined : body.paragraphs?.find(paragraph => paragraph.startIndex === at + text.length)
  }
  const problems: string[] = []
  const heading = paragraphOf(web.heading)?.paragraphStyle?.namedStyleType
  if (heading !== 5)
    problems.push(`“${web.heading}”的样式是 namedStyleType ${JSON.stringify(heading)}，应当是标题 2（5）`)
  for (const item of web.items) {
    const listType = paragraphOf(item)?.bullet?.listType
    if (listType !== 'BULLET_LIST')
      problems.push(`“${item}”的编号是 ${JSON.stringify(listType)}，应当是项目符号`)
  }
  const [first = ''] = textOnly.text.split('\n')
  const plain = paragraphOf(first)?.paragraphStyle?.namedStyleType
  if (uniqueOffset(body.dataStream, first) !== undefined && plain !== undefined && plain !== 1)
    problems.push(`“仅保留文本”的“${first}”带着标题的样式 ${JSON.stringify(plain)}`)
  const places = offsetsOf(body.dataStream, own.text)
  if (places.length !== times)
    problems.push(`“${own.text}”有 ${places.length} 处，应当是 ${times} 处`)
  for (const [index, place] of places.entries()) {
    const bold = place + own.text.indexOf(own.bold)
    if (body.textRuns?.some(run => run.st <= bold && run.ed >= bold + own.bold.length && run.ts?.bl === 1) !== true)
      problems.push(`第 ${index + 1} 处“${own.text}”里的“${own.bold}”不是粗体`)
    const link = place + own.text.indexOf(own.link)
    const url = body.customRanges?.find(range => range.startIndex === link && range.endIndex === link + own.link.length - 1)?.properties?.url
    if (url !== own.url)
      problems.push(`第 ${index + 1} 处“${own.text}”里“${own.link}”的链接是 ${JSON.stringify(url)}，应当是 ${own.url}`)
  }
  return problems
}

/** doc-paste 存下的正文有什么问题（空数组就是对的）：dataStream 恰是 docPasteStream(sample)，粘贴的格式都在 */
export function docPasteProblems(body: DocSelftestBody, sample: string): string[] {
  const expected = docPasteStream(sample)
  const stream = body.dataStream === expected ? [] : [`正文不是 doc-paste 做完的样子：${streamDifference(body.dataStream, expected)}`]
  return [...stream, ...docPasteFormatProblems(body, 2)]
}
