// 随机拼的 HTML 与片段（M6-P4 S6 spec §9）：不论给什么，清洗之后的正文都过得了 SDK 的结构检查，SDK 排得出来、画得出来（缺了必需的字段会抛错，
// 文档从此打不开），链接过得了服务端的保存规则，图片只有平台的，再清洗一次内容不变。种子固定，失败时能照样重来
import type { IDocumentBody, IDocumentData } from '@univerjs/core'
import type { ReadFragmentOptions } from './body-blocks.ts'
import { checkDocLinkRange, DOC_TABLE_TOKENS } from '@nerve-office/contracts'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { canvasStandIn, layOut } from '../testing/doc-layout.test-support.ts'
import { readPasteFragment } from './body-blocks.ts'
import { buildDocFragment, docFragmentSound } from './doc-fragment.ts'
import { readPasteHtml } from './html-blocks.ts'
import { contentLines } from './paste-blocks.test-support.ts'
import { cleanPaste, newPasteReport } from './paste-clean.ts'

vi.hoisted(() => {
  // jsdom 没有 Path2D：界面包在模块求值时可能创建它
  globalThis.Path2D ??= class {} as unknown as typeof Path2D
})

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => canvasStandIn())
})

const ASSET = '/api/assets/0a0a0a0a-0000-4000-8000-000000000000'
const ROUNDS = 300
function cleaning(intoCell: boolean): ReadFragmentOptions & { readonly intoCell: () => boolean } {
  return {
    contentWidth: 660,
    marginLeft: 67,
    // 与真实的一样（doc-image-edit.ts 的 docImageDrawing）：是图片（DrawingTypeEnum.DRAWING_IMAGE 为 0），尺寸与位置都写全
    image: (source, size) => source === ASSET ? { unitId: 'doc', drawingType: 0, source, layoutType: 0, docTransform: { size, positionH: { relativeFrom: 0, posOffset: 0 }, positionV: { relativeFrom: 1, posOffset: 0 }, angle: 0 } } : undefined,
    intoCell: () => intoCell,
  }
}

/** 弄坏的字段换成这些 */
const JUNK = [null, 0, 3, 7, -40, 99_999, Number.NaN, 'x', 'auto', {}, [], { v: 3 }, { rgb: 'auto' }] as const

/** 固定种子的随机数（mulberry32） */
class Dice {
  private state: number

  constructor(seed: number) {
    this.state = seed
  }

  next(): number {
    this.state = (this.state + 0x6D2B79F5) | 0
    let mixed = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296
  }

  below(limit: number): number {
    return Math.floor(this.next() * limit)
  }

  pick<T>(items: readonly T[]): T {
    return items[this.below(items.length)] as T
  }

  times<T>(limit: number, make: () => T): T[] {
    return Array.from({ length: this.below(limit) }, make)
  }

  /** 齐全的一份随机弄坏几处：去掉一项，或者换成乱的 */
  damaged(value: unknown): unknown {
    if (Array.isArray(value))
      return value.map(item => this.damaged(item))
    if (typeof value !== 'object' || value === null)
      return value
    return Object.fromEntries(Object.entries(value).flatMap(([key, item]) => {
      const roll = this.next()
      return roll < 0.12 ? [] : [[key, roll < 0.2 ? this.pick(JUNK) : this.damaged(item)]]
    }))
  }
}

/** 各样数据齐全的样子：字段都是 SDK 会去取的 */
const FULL_BORDER = { color: { rgb: '#ff0000' }, width: 2, padding: 4, dashStyle: 1 }
const FULL_STYLE = { namedStyleType: 4, horizontalAlign: 2, lineSpacing: 1.5, spacingRule: 0, spaceAbove: { v: 6 }, spaceBelow: { v: 6 }, indentStart: { v: 20 }, hanging: { v: 10 }, borderTop: FULL_BORDER, borderBottom: FULL_BORDER, borderLeft: FULL_BORDER, borderRight: FULL_BORDER, borderBetween: FULL_BORDER, textStyle: { fs: 14, cl: { rgb: '#00ff00' } } }
const FULL_TEXT = { ff: 'Arial', fs: 14, bl: 1, it: 1, ul: { s: 1, cl: { rgb: '#0000ff' }, t: 2 }, st: { s: 1 }, bg: { rgb: '#ffff00' }, cl: { rgb: '#123456' }, va: 2 }
const FULL_BULLET = { listId: 'l', listType: 'own', nestingLevel: 1, startNumber: 3, textStyle: { fs: 12 } }
const FULL_CELL = { rowSpan: 1, columnSpan: 1, backgroundColor: { rgb: '#eeeeee' }, borderTop: { color: { rgb: '#ff0000' }, width: { v: 1 }, dashStyle: 1 }, margin: { start: { v: 10 }, end: { v: 10 }, top: { v: 5 }, bottom: { v: 5 } }, vAlign: 3 }
const FULL_COLUMN = { size: { type: 1, width: { v: 120 } } }
const FULL_DRAWING = { layoutType: 3, behindDoc: 1, wrapText: 1, distL: 3, srcRect: { left: 1, top: 1, right: 1, bottom: 1 }, docTransform: { size: { width: 30, height: 20 }, positionH: { relativeFrom: 3, posOffset: 10 }, positionV: { relativeFrom: 1, posOffset: 10 }, angle: 30 } }

const TAGS = ['p', 'div', 'span', 'b', 'i', 'a', 'h1', 'h6', 'ul', 'ol', 'li', 'table', 'tbody', 'tr', 'td', 'th', 'br', 'hr', 'img', 'pre', 'blockquote', 'section', 'sup', 'del', 'input', 'svg', 'template', 'style'] as const
const ATTRIBUTES = [
  '',
  'style="color:red;font-size:12pt"',
  'style="display:none"',
  'style="white-space:pre;text-align:center"',
  'style="mso-list:l0 level2 lfo1;margin-left:42pt"',
  'style="width:9999px;border:1px solid"',
  'colspan="3" rowspan="2"',
  'rowspan="999" colspan="0"',
  'href="https://example.com/?a=1&b=2"',
  'href="javascript:x()"',
  `src="${ASSET}" width="40" height="30"`,
  'src="https://third.example/a.png" width="40" height="30"',
  'start="7" type="a"',
  'type="checkbox" checked',
  'align=justify bgcolor=#ff0',
] as const
const TEXTS = ['字', ' ', '\n', 'a b', '\t', '1.', '·', '\0\b\r', '\x1A\x1B', '&nbsp;', '&lt;b&gt;', '<!--[if !supportLists]-->1.<!--[endif]-->', '😀', '\u200B'] as const

function randomHtml(dice: Dice, depth = 0): string {
  return dice.times(5, () => {
    if (depth > 6 || dice.next() < 0.4)
      return dice.pick(TEXTS)
    const tag = dice.pick(TAGS)
    // 一部分不写结束标签，交给浏览器的解析去补
    return `<${tag} ${dice.pick(ATTRIBUTES)}>${randomHtml(dice, depth + 1)}${dice.next() < 0.8 ? `</${tag}>` : ''}`
  }).join('')
}

const { tableStart, rowStart, cellStart, cellEnd, rowEnd, tableEnd } = DOC_TABLE_TOKENS
const CHARS = ['字', 'a', '\t', '\r', '\r', '\r\n', '\n', '\b', '\v', '\x1F', '\x1E', '\x10', '\x11', '\0', '\u2028'] as const

/** 数据流：大多成对，偶尔缺一个标记 */
function randomStream(dice: Dice, depth = 0): string {
  const token = (value: string): string => dice.next() < 0.02 ? '' : value
  return dice.times(8, () => {
    if (depth > 2 || dice.next() < 0.8)
      return dice.pick(CHARS)
    const rows = dice.times(4, () => `${token(rowStart)}${dice.times(4, () => `${token(cellStart)}${randomStream(dice, depth + 1)}\r\n${token(cellEnd)}`).join('')}${token(rowEnd)}`)
    return `${token(tableStart)}${rows.join('')}${token(tableEnd)}`
  }).join('')
}

/** 正文连同乱给的样式、链接、图片与表格的数据；下标可以不对 */
function randomFragment(dice: Dice): { readonly body: IDocumentBody, readonly data: Partial<IDocumentData> } {
  const dataStream = randomStream(dice)
  const at = (): number => dice.below(dataStream.length + 3) - 1
  const value = (): unknown => dice.pick([undefined, null, 0, 1, 2, -1, 99_999, Number.NaN, 'x', '"', { v: 3 }, { rgb: 'red' }, { rgb: 'url(x)' }, []])
  const styles = (...keys: string[]): object => Object.fromEntries(keys.map(key => [key, value()]))
  const places = (character: string): number[] => [...dataStream].flatMap((char, index) => char === character ? [index] : [])
  const body = {
    dataStream,
    textRuns: dice.times(5, () => ({ st: at(), ed: at(), ts: dice.next() < 0.5 ? styles('ff', 'fs', 'bl', 'cl', 'bg', 'ul', 'va') : dice.damaged(FULL_TEXT) })),
    paragraphs: places('\r').map(startIndex => ({
      startIndex,
      paragraphId: value(),
      paragraphStyle: dice.next() < 0.3 ? styles('namedStyleType', 'lineSpacing', 'indentStart', 'borderTop', 'textStyle') : dice.damaged(FULL_STYLE),
      ...(dice.next() < 0.3 ? { bullet: dice.next() < 0.5 ? { listId: dice.pick(['l', '"']), ...styles('listType', 'nestingLevel', 'startNumber') } : dice.damaged(FULL_BULLET) } : {}),
    })),
    customRanges: dice.times(5, () => ({ startIndex: at(), endIndex: at(), rangeId: value(), rangeType: dice.pick([0, 0, 1]), properties: dice.pick([undefined, { url: 'https://example.com/a' }, { url: 'x\ny' }, { url: 3 }]) })),
    customBlocks: places('\b').map(startIndex => ({ startIndex, blockId: dice.pick(['good', 'good', 'damaged', 'damaged', 'third', 'none']) })),
    tables: places(tableStart).filter(() => dice.next() < 0.7).map(startIndex => ({ startIndex, endIndex: at(), tableId: dice.pick(['t', 'none']) })),
  } as unknown as IDocumentBody
  const cell = (): unknown => dice.next() < 0.3 ? styles('rowSpan', 'columnSpan', 'backgroundColor', 'vAlign', 'borderTop') : dice.damaged(FULL_CELL)
  const size = { width: 30, height: 20 }
  // 行数、格数对得上时才用片段里的数据：照数据流里第一张表格的样子配
  const shape = body.tables?.[0] === undefined ? [] : (dataStream.slice(body.tables[0].startIndex).split(tableEnd)[0] ?? '').split(rowEnd).slice(0, -1).map(row => row.split(cellStart).length - 1)
  const rows = shape.length > 0 && dice.next() < 0.8 ? shape : dice.times(4, () => dice.below(4))
  const data = {
    tableSource: { t: { tableRows: rows.map(count => ({ tableCells: Array.from({ length: count }, cell), ...(dice.next() < 0.5 ? styles('trHeight') : dice.damaged({ trHeight: { val: { v: 40 }, hRule: 1 } }) as object) })), tableColumns: Array.from({ length: Math.max(0, ...rows) }, () => dice.damaged(FULL_COLUMN)), ...styles('align', 'indent', 'textWrap') } },
    drawings: {
      good: { drawingType: 0, source: ASSET, docTransform: { size, ...styles('angle', 'positionH') }, ...styles('layoutType', 'title', 'srcRect', 'adjustValues') },
      damaged: { ...dice.damaged(FULL_DRAWING) as object, drawingType: 0, source: ASSET, transform: size },
      third: { drawingType: 0, source: 'https://third.example/a.png', docTransform: { size } },
    },
    lists: dice.pick([{}, { own: {} }, { own: null }, { own: { nestingLevel: [{ glyphType: 1 }] } }]),
  } as unknown as Partial<IDocumentData>
  return { body, data }
}

/** SDK 排版、绘制一遍：抛错时交回错误，断言里看得到是哪一个种子 */
function rendered(body: IDocumentBody, data: Partial<IDocumentData>): string {
  try {
    return layOut(body, data).finite ? '排得出来' : '有算不出来的数'
  }
  catch (error) {
    return String(error)
  }
}

/** 写进文档之前最后的一份，逐项核对 */
function check(body: IDocumentBody, data: Partial<IDocumentData>, intoCell: boolean, note: string): void {
  const report = newPasteReport()
  const cleaned = cleanPaste(body, data, cleaning(intoCell), report)
  expect(docFragmentSound(cleaned), note).toBe(true)
  expect(rendered(cleaned, data), note).toBe('排得出来')
  expect((cleaned.customRanges ?? []).filter(range => !checkDocLinkRange(range).ok), note).toEqual([])
  expect(Object.values(data.drawings ?? {}).filter(drawing => (drawing as { readonly source?: unknown }).source !== ASSET), note).toEqual([])
  expect(Object.keys(data.drawings ?? {}), note).toEqual((cleaned.customBlocks ?? []).map(block => block.blockId))
  const once = readPasteFragment({ body: cleaned, tableSource: data.tableSource, drawings: data.drawings }, cleaning(false))
  expect(once, note).toBeDefined()
  if (once === undefined)
    return
  // 粘进单元格的没有表格与图片；贴进正文的，图片都在表格外面
  expect(intoCell && (cleaned.dataStream.includes(tableStart) || cleaned.dataStream.includes('\b')), note).toBe(false)
  expect((cleaned.tables ?? []).filter(({ startIndex, endIndex }) => cleaned.dataStream.slice(startIndex, endIndex).includes('\b')), note).toEqual([])
  const again = buildDocFragment(once.content)
  expect(again.body.dataStream, note).toBe(cleaned.dataStream)
  const twice = readPasteFragment({ body: again.body, tableSource: again.tableSource, drawings: again.drawings }, cleaning(false))
  expect(twice === undefined ? undefined : contentLines(twice.content), note).toEqual(contentLines(once.content))
}

describe('随机拼的内容清洗之后都能写进文档、存得下', () => {
  it('HTML', () => {
    for (let seed = 0; seed < ROUNDS; seed += 1) {
      const html = randomHtml(new Dice(seed))
      const fragment = buildDocFragment(readPasteHtml(html, cleaning(false)).content)
      expect(docFragmentSound(fragment.body), `种子 ${seed}`).toBe(true)
      check(fragment.body, { tableSource: fragment.tableSource, drawings: fragment.drawings as never }, seed % 3 === 0, `种子 ${seed}`)
    }
  })

  it('内部片段', () => {
    let plain = 0
    for (let seed = 0; seed < ROUNDS; seed += 1) {
      const { body, data } = randomFragment(new Dice(seed))
      plain += Number(readPasteFragment({ body, ...data }, cleaning(false)) === undefined)
      check(body, data, seed % 3 === 0, `种子 ${seed}`)
    }
    // 两条路都走到：读得通的占多数，读不通的按纯文本
    expect(plain).toBeGreaterThan(5)
    expect(plain).toBeLessThan(ROUNDS / 2)
  })
})
