// 性能实测用的文字文档样本（计划书 §12.1：约 2 万汉字，含标题、列表、基础表格与图片；M6-P6）：
// - 正文的分布照 M0 的 doc-20k（spikes/m0/src/experiments/p3-samples/doc-builders.ts）：每 25 段一个一级标题、每 5 段一个二级标题、每 7 段三项列表，
//   其余是 106 个字的正文，中间 6 个字加粗。随机数用固定的种子，每次生成都一样；
// - 另加 8 张 3 行 4 列的表格（格子里有字）与 10 张图片（嵌入型与四周型各一半），位置按段落均匀分布（照 M0 的 doc-20k-full）；
// - 直接写成 SDK 保存的形状（doc@1），不靠活的编辑器一步步插：写库就能打开。unitId 与图片地址写成占位，建文档时换（doc-roundtrip.ts 的 fillTemplate）
import { DOC_TABLE_TOKENS } from '@nerve-office/contracts'

/** 常用汉字（照 M0） */
const HANZI = '的一是在不了有和人这中大为上个国我以要他时来用们生到作地于出就分对成会可主发年动同工也能下过子说产种面而方后多定行学法所民得经十三之进着等部度家电力里如水化高自二理起小物现实加量都两体制机当使点从业本去把性好应开它合还因由其些然前外天政四日那社义事平形相全表间样与关各重新线内数正心反你明看原又么利比或但质气第向道命此变条只没结解问意建月公无系军很情者最立代想已通并提直题党程展五果料象员革位入常文总次品式活设及管特件长求老头基资边流路级少图山统接知较将组见计别她手角期根论运农指几九区强放决西被干做必战先回则任取据处府'

/** 固定种子的随机数（mulberry32，照 M0），返回 [0, 1) */
function randomOf(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6D2B79F5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

interface Paragraph { startIndex: number, paragraphId: string, paragraphStyle?: Record<string, unknown>, bullet?: Record<string, unknown> }
interface Block { readonly kind: 'h1' | 'h2' | 'list' | 'body', readonly text: string, readonly bold?: readonly [number, number], readonly listType?: string, readonly listId?: string }

export interface DocPerfScale {
  /** 正文的字数（标题、列表都算，表格里的不算），够了就停 */
  readonly chars: number
  readonly tables: number
  readonly images: number
}

/** 计划书 §12.1 的文字样本 */
export const DOC_PERF_SCALE: DocPerfScale = { chars: 20_000, tables: 8, images: 10 }

/** 同样写法放大到快照约 1 MiB 的一份（计划书 §12.2 按 1 MiB 定的目标） */
export const DOC_PERF_LARGE_SCALE: DocPerfScale = { ...DOC_PERF_SCALE, chars: 225_000 }

const ROWS = 3
const COLS = 4
const CELL_STYLE = { spaceAbove: { v: 3 }, lineSpacing: 2, spaceBelow: { v: 0 } }
const MARGIN = { start: { v: 10 }, end: { v: 10 }, top: { v: 5 }, bottom: { v: 5 } }
/** 版心宽（A4 去掉两边的页边距），表格占满 */
const TABLE_WIDTH = 693.7

/** 第 index 处（从 0 数）的一段；列表一处是三项 */
function blocksAt(index: number, text: (length: number) => string): Block[] {
  if (index % 25 === 0)
    return [{ kind: 'h1', text: `第 ${index / 25 + 1} 部分 ${text(8)}` }]
  if (index % 5 === 0)
    return [{ kind: 'h2', text: text(12) }]
  if (index % 7 === 0)
    return [0, 1, 2].map(item => ({ kind: 'list', text: text(30), listType: item % 2 === 0 ? 'BULLET_LIST' : 'ORDER_LIST', listId: `list${index}-${item % 2}` }))
  return [{ kind: 'body', text: text(106), bold: [20, 26] }]
}

/** 正文的各段（照 M0 的分布），到字数为止 */
function blocksOf(chars: number, text: (length: number) => string): Block[] {
  const blocks: Block[] = []
  let total = 0
  for (let index = 0; total < chars; index += 1) {
    const next = blocksAt(index, text)
    blocks.push(...next)
    total += next.reduce((sum, block) => sum + block.text.length, 0)
  }
  return blocks
}

/** 第 k 处（共 n 处）放在第几段之后：按段落均匀分布，错开半格 */
function spread(count: number, total: number, phase: number): Set<number> {
  return new Set(Array.from({ length: count }, (_, k) => Math.floor(((k + phase) / count) * (total - 2))))
}

/** 样本的模板（紧凑的 JSON，带占位的 unitId 与图片地址）；placeholders 是占位的写法（doc-roundtrip.ts） */
export function docPerfTemplate(scale: DocPerfScale, placeholders: { readonly unitId: string, readonly images: readonly [string, string] }): string {
  const random = randomOf(2024)
  const text = (length: number): string => Array.from({ length }, () => HANZI[Math.floor(random() * HANZI.length)]).join('')
  const blocks = blocksOf(scale.chars, text)
  const tableAfter = spread(scale.tables, blocks.length, 0.5)
  const imageAt = [...spread(scale.images, blocks.length, 0.25)]
  let stream = ''
  const paragraphs: Paragraph[] = []
  const textRuns: { ts: Record<string, unknown>, st: number, ed: number }[] = []
  const tables: { startIndex: number, endIndex: number, tableId: string }[] = []
  const tableSource: Record<string, unknown> = {}
  const sectionBreaks: { sectionId: string, startIndex: number }[] = []
  const customBlocks: { startIndex: number, blockId: string }[] = []
  const drawings: Record<string, unknown> = {}
  const drawingsOrder: string[] = []
  const endParagraph = (rest: Omit<Paragraph, 'startIndex' | 'paragraphId'> = {}): void => {
    paragraphs.push({ startIndex: stream.length, paragraphId: `para_perf${String(paragraphs.length).padStart(5, '0')}`, ...rest })
    stream += '\r'
  }
  const addImage = (): void => {
    const order = drawingsOrder.length
    const inline = order % 2 === 0
    const drawingId = `perfImg${order}`
    const [width, height] = inline ? [120, 80] : [64, 64]
    customBlocks.push({ startIndex: stream.length, blockId: drawingId })
    stream += '\b'
    drawingsOrder.push(drawingId)
    drawings[drawingId] = {
      unitId: placeholders.unitId,
      subUnitId: placeholders.unitId,
      drawingId,
      drawingType: 0,
      imageSourceType: 'URL',
      source: placeholders.images[inline ? 0 : 1],
      transform: { left: 0, top: 0, width, height },
      docTransform: { size: { width, height }, positionH: { relativeFrom: 0, posOffset: 0 }, positionV: { relativeFrom: 1, posOffset: 0 }, angle: 0 },
      behindDoc: 0,
      title: '',
      description: '',
      layoutType: inline ? 0 : 3,
      wrapText: 0,
      distB: 0,
      distL: 0,
      distR: 0,
      distT: 0,
    }
  }
  const addTable = (): void => {
    const tableId = `perfTable${tables.length}`
    const startIndex = stream.length
    stream += DOC_TABLE_TOKENS.tableStart
    for (let row = 0; row < ROWS; row += 1) {
      stream += DOC_TABLE_TOKENS.rowStart
      for (let col = 0; col < COLS; col += 1) {
        stream += `${DOC_TABLE_TOKENS.cellStart}${text(4 + Math.floor(random() * 8))}`
        endParagraph({ paragraphStyle: CELL_STYLE })
        sectionBreaks.push({ sectionId: `section_perf${String(sectionBreaks.length).padStart(4, '0')}`, startIndex: stream.length })
        stream += `\n${DOC_TABLE_TOKENS.cellEnd}`
      }
      stream += DOC_TABLE_TOKENS.rowEnd
    }
    stream += DOC_TABLE_TOKENS.tableEnd
    tables.push({ startIndex, endIndex: stream.length, tableId })
    tableSource[tableId] = {
      tableRows: Array.from({ length: ROWS }, () => ({ tableCells: Array.from({ length: COLS }, () => ({ margin: MARGIN })), trHeight: { val: { v: 30 }, hRule: 0 } })),
      tableColumns: Array.from({ length: COLS }, () => ({ size: { type: 1, width: { v: TABLE_WIDTH / COLS } } })),
      tableId,
      align: 0,
      indent: { v: 0 },
      textWrap: 0,
      position: { positionH: { relativeFrom: 0, posOffset: 0 }, positionV: { relativeFrom: 0, posOffset: 0 } },
      dist: { distB: 0, distL: 0, distR: 0, distT: 0 },
      cellMargin: MARGIN,
      size: { type: 0, width: { v: TABLE_WIDTH } },
    }
  }
  blocks.forEach((block, index) => {
    const start = stream.length
    stream += block.text
    if (block.bold !== undefined)
      textRuns.push({ ts: { bl: 1 }, st: start + block.bold[0], ed: start + block.bold[1] })
    if (imageAt.includes(index))
      addImage()
    if (block.kind === 'h1' || block.kind === 'h2')
      endParagraph({ paragraphStyle: { namedStyleType: block.kind === 'h1' ? 4 : 5, headingId: `pf${String(index).padStart(4, '0')}`, outlineLevel: block.kind === 'h1' ? 0 : 1 } })
    else if (block.kind === 'list')
      endParagraph({ bullet: { listId: block.listId, listType: block.listType, nestingLevel: 0 } })
    else
      endParagraph()
    if (tableAfter.has(index))
      addTable()
  })
  // 文末留一个空段落（表格不会落在最后）
  endParagraph()
  stream += '\n'
  return JSON.stringify({
    id: placeholders.unitId,
    locale: 'zhCN',
    title: '性能样本',
    tableSource,
    drawings,
    drawingsOrder,
    headers: {},
    footers: {},
    notes: {},
    noteSettings: {},
    body: { dataStream: stream, customBlocks, customRanges: [], paragraphs, textRuns, tables, sectionBreaks, customDecorations: [] },
    documentStyle: {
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
    },
    settings: {},
    resources: [
      { name: 'DOC_OBJECT_PERMISSION_PLUGIN', data: '[]' },
      { name: 'DOC_WORD_STYLES_PLUGIN', data: '' },
      { name: 'DOC_NOTE_PLUGIN', data: '' },
      { name: 'DOC_DRAWING_PLUGIN', data: JSON.stringify({ data: drawings, order: drawingsOrder }) },
      { name: 'DOC_HYPER_LINK_PLUGIN', data: '{"links":[]}' },
    ],
  })
}
