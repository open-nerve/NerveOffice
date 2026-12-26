// 粘贴内容的块模型（M6-P4 S6 spec §3）：网页的 HTML、本平台复制的片段、纯文本都先变成这一种，判断与改写只写一遍，最后由
// doc-fragment.ts 拼回 SDK 的正文（下标、控制符都由它算，不会对不上）。
// 样式、编号、表格与图片的数据用 SDK 的字段，写进来之前已经清洗过（clean-styles.ts）；这里没有 SDK 的取值，纯类型与小函数
import type { IBullet, IParagraphStyle, ITable, ITextStyle } from '@univerjs/core'
import { contrastWithWhite, LEGIBLE_ON_WHITE } from './css-values.ts'

/** 样式相同、链接相同的一截文字；不含换行与控制字符 */
export interface PasteText {
  readonly kind: 'text'
  readonly text: string
  readonly style?: ITextStyle | undefined
  /** 链接的规范地址 */
  readonly link?: string | undefined
}

/** 一张图片：SDK 的图片数据，图片的 id 拼正文时另给 */
export interface PasteImage {
  readonly kind: 'image'
  readonly drawing: object
}

export type PasteInline = PasteText | PasteImage

export interface PasteParagraph {
  readonly kind: 'paragraph'
  readonly inlines: readonly PasteInline[]
  readonly style?: IParagraphStyle | undefined
  readonly bullet?: IBullet | undefined
}

/** 可能带着数据的表格：从片段里读到一半的没有数据 */
type PlainTable = Pick<PasteTable, 'kind' | 'rows'> & Partial<Pick<PasteTable, 'source'>>

/** 单元格的内容：至少一段，没有嵌套的表格 */
export type PasteCell = readonly PasteParagraph[]

export interface PasteTable {
  readonly kind: 'table'
  /** SDK 的表格数据：行数、每行的格数与 rows 一致 */
  readonly source: ITable
  readonly rows: readonly (readonly PasteCell[])[]
}

export type PasteBlock = PasteParagraph | PasteTable

export interface PasteContent {
  readonly blocks: readonly PasteBlock[]
  /** 最后一段没有段落结尾：并进目标所在的那一段 */
  readonly open: boolean
}

export const EMPTY_PARAGRAPH: PasteParagraph = { kind: 'paragraph', inlines: [] }

/** 什么也没有：没有块，或者只有一段没有结尾的空段落 */
export function isEmptyPaste({ blocks, open }: PasteContent): boolean {
  const [first] = blocks
  return first === undefined || (blocks.length === 1 && open && first.kind === 'paragraph' && first.inlines.length === 0)
}

/** 一个字、一张图片、一条分割线也没有：只有空段落、空白与空的格子 */
export function isBlankPaste({ blocks }: PasteContent): boolean {
  return flattenPasteBlocks(blocks).every(({ inlines, style }) => style?.borderBottom === undefined && inlines.every(inline => inline.kind === 'text' && inline.text.trim() === ''))
}

/** 去掉深色底之后在白底上看不清的颜色 */
function withoutLightColor(paragraph: PasteParagraph): PasteParagraph {
  return { ...paragraph, inlines: paragraph.inlines.map((inline) => {
    if (inline.kind === 'image' || inline.style?.bg !== undefined || contrastWithWhite(inline.style?.cl?.rgb ?? '') >= LEGIBLE_ON_WHITE)
      return inline
    const { cl: _light, ...style } = inline.style ?? {}
    return { ...inline, style }
  }) }
}

/**
 * 表格拆成段落（嵌套的表格、粘进单元格的表格）：一行一段，格与格之间用制表符，合并掉的格子留着空位；一行里有哪一格不止一段的，
 * 这一行按先后逐段排下来。只有一格的一行保留原来的段落（标题、编号都在）。格子的底色没有了，看不清的浅色文字用默认的颜色
 */
export function flattenPasteTable({ rows, source }: PlainTable): PasteParagraph[] {
  return rows.flatMap((cells, line) => {
    const row = cells.map((cell, column) => source?.tableRows[line]?.tableCells[column]?.backgroundColor === undefined ? cell : cell.map(withoutLightColor))
    if (row.length === 1 || row.some(cell => cell.length > 1))
      return row.flatMap(cell => cell.length === 1 && cell[0]?.inlines.length === 0 && row.length > 1 ? [] : cell)
    return [{
      kind: 'paragraph' as const,
      inlines: row.flatMap((cell, index): PasteInline[] => [...(index > 0 ? [{ kind: 'text' as const, text: '\t' }] : []), ...(cell[0]?.inlines ?? [])]),
    }]
  })
}

/** 块里的表格都拆成段落 */
export function flattenPasteBlocks(blocks: readonly (PasteParagraph | PlainTable)[]): PasteParagraph[] {
  return blocks.flatMap(block => block.kind === 'table' ? flattenPasteTable(block) : [block])
}

/** 按去处调整过的内容 */
export interface PlacedPaste {
  readonly content: PasteContent
  /** 有表格拆成了文字 */
  readonly tables: boolean
  /** 单元格里去掉了几张图片 */
  readonly images: number
}

function isText(inline: PasteInline): inline is PasteText {
  return inline.kind === 'text'
}

function withoutImages(paragraph: PasteParagraph): PasteParagraph {
  return paragraph.inlines.every(isText) ? paragraph : { ...paragraph, inlines: paragraph.inlines.filter(isText) }
}

function countImages(paragraphs: readonly PasteParagraph[]): number {
  return paragraphs.reduce((total, { inlines }) => total + inlines.filter(inline => !isText(inline)).length, 0)
}

/** 最后一段并进目标所在的那一段，不多出一个空段落。有编号的除外：编号记在段落结尾上，并进去就没了 */
export function mergesIntoTarget(blocks: readonly PasteBlock[]): boolean {
  const last = blocks.at(-1)
  return last?.kind !== 'paragraph' || last.bullet === undefined
}

/** 粘进单元格的内容：不嵌套表格、不放图片（计划书 §4.3） */
export function pasteIntoCell({ blocks }: PasteContent): PlacedPaste {
  const paragraphs = flattenPasteBlocks(blocks)
  const kept = paragraphs.map(withoutImages)
  return { content: { blocks: kept, open: mergesIntoTarget(kept) }, tables: blocks.some(block => block.kind === 'table'), images: countImages(paragraphs) }
}

/** 贴进正文的内容：表格留着，它的单元格里同样不放图片 */
export function pasteIntoBody({ blocks, open }: PasteContent): PlacedPaste {
  return {
    content: { blocks: blocks.map(block => block.kind === 'table' ? { ...block, rows: block.rows.map(row => row.map(cell => cell.map(withoutImages))) } : block), open },
    tables: false,
    images: countImages(blocks.flatMap(block => block.kind === 'table' ? block.rows.flat(2) : [])),
  }
}
