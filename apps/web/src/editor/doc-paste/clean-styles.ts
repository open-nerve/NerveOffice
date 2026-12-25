// 粘贴进来的样式、编号、表格与图片的数据只留认识的字段与取值（M6-P4 S6 spec §4），重新拼一份，不在原件上删。片段可以由任何网页写进剪贴板，
// 不能当作自己写的：数字要在合理的范围里，颜色、字体换成规范的写法，id 只收 SDK 会用的字符。多出来的字段一律不要：
// 平台不开放、SDK 也不会在新式版面里画出来的那些（分页控制、脚注等）随之去掉
import type { IBullet, IDocumentData, IParagraphStyle, ITable, ITableCell, ITextStyle } from '@univerjs/core'
import { pasteListType } from '../internal-api/common.ts'
import { cleanColor, cleanFontFamily } from './css-values.ts'

type Values = Readonly<Record<string, unknown>>
/** 一项取值：认识时交回（可能换过写法的）值，否则为 undefined */
type Check = (value: unknown) => unknown
type Fields = Readonly<Record<string, Check>>

export function record(value: unknown): Values {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Values : {}
}

const flag: Check = value => value === 0 || value === 1 ? value : undefined
const yes: Check = value => value === true ? true : undefined
const shortText: Check = value => typeof value === 'string' && value.length <= 1024 ? value : undefined
const identifier: Check = value => typeof value === 'string' && /^[\w-]{1,64}$/.test(value) ? value : undefined
const number = (min: number, max: number): Check => value => typeof value === 'number' && value >= min && value <= max ? value : undefined
const integer = (min: number, max: number): Check => value => Number.isInteger(value) ? number(min, max)(value) : undefined

/** 照字段表重新拼一份；一项都不剩时为 undefined */
function pick(value: unknown, fields: Fields): Record<string, unknown> | undefined {
  const source = record(value)
  const kept = Object.entries(fields).flatMap(([key, check]) => {
    const cleaned = source[key] === undefined || source[key] === null ? undefined : check(source[key])
    return cleaned === undefined ? [] : [[key, cleaned] as const]
  })
  return kept.length === 0 ? undefined : Object.fromEntries(kept)
}
const object = (fields: Fields): Check => value => pick(value, fields)

const color: Check = (value) => {
  const rgb = cleanColor(record(value).rgb)
  return rgb === undefined ? undefined : { rgb }
}
const decoration = object({ s: flag, c: flag, cl: color, t: integer(0, 19) })
const TEXT: Fields = {
  ff: cleanFontFamily,
  fs: number(1, 400),
  it: flag,
  bl: flag,
  ul: decoration,
  st: decoration,
  ol: decoration,
  bg: color,
  cl: color,
  va: integer(1, 3),
}

/** 长度：数字加单位；早期的数据里可以直接是数字 */
const length: Check = value => typeof value === 'number' ? length({ v: value }) : withValue(pick(value, { v: number(-5000, 5000), u: integer(0, 4) }))
function withValue(value: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  return value?.v === undefined ? undefined : value
}
const paragraphBorder = object({ color, width: number(0, 100), padding: number(0, 100), dashStyle: integer(0, 3) })
const PARAGRAPH: Fields = {
  namedStyleType: integer(1, 8),
  horizontalAlign: integer(0, 6),
  lineSpacing: number(0, 1000),
  spacingRule: integer(0, 2),
  spaceAbove: length,
  spaceBelow: length,
  indentFirstLine: length,
  hanging: length,
  indentStart: length,
  indentEnd: length,
  borderTop: paragraphBorder,
  borderBottom: paragraphBorder,
  borderLeft: paragraphBorder,
  borderRight: paragraphBorder,
  borderBetween: paragraphBorder,
  textStyle: object(TEXT),
}

export function cleanTextStyle(value: unknown): ITextStyle | undefined {
  return pick(value, TEXT)
}

/** 行距按倍数时超过它就是把固定行距当成了倍数（SDK 转 HTML 时不看单位），不要 */
const MAX_LINE_MULTIPLE = 10

/** 标题的 headingId 不留：拼正文时每段重新给（doc-fragment.ts） */
export function cleanParagraphStyle(value: unknown): IParagraphStyle | undefined {
  const style = pick(value, PARAGRAPH)
  if (style !== undefined && (style.spacingRule ?? 0) === 0 && Number(style.lineSpacing) > MAX_LINE_MULTIPLE)
    delete style.lineSpacing
  return style === undefined || Object.keys(style).length === 0 ? undefined : style
}

export function cleanBullet(value: unknown, lists: IDocumentData['lists']): IBullet | undefined {
  const bullet = pick(value, { listId: identifier, nestingLevel: integer(0, 8), startNumber: integer(0, 99_999), textStyle: object(TEXT) })
  if (bullet?.listId === undefined)
    return undefined
  return { nestingLevel: 0, ...bullet, listType: pasteListType(record(value).listType, lists) } as unknown as IBullet
}

const cellBorder = object({ color, width: length, dashStyle: integer(0, 3) })
const cellMargin = object({ start: length, end: length, top: length, bottom: length })
const CELL: Fields = {
  rowSpan: integer(0, 10_000),
  columnSpan: integer(0, 1000),
  backgroundColor: color,
  borderTop: cellBorder,
  borderBottom: cellBorder,
  borderLeft: cellBorder,
  borderRight: cellBorder,
  margin: cellMargin,
  size: object({ type: integer(0, 10), width: length }),
  vAlign: integer(0, 4),
}
const ROW: Fields = { trHeight: object({ val: length, hRule: integer(0, 2) }), cantSplit: flag, isFirstRow: flag, repeatHeaderRow: flag }
const COLUMN: Fields = { size: object({ type: integer(0, 10), width: length }) }
/** 表格本身的：对齐、左缩进、单元格的内边距；环绕与绝对位置不收（平台没有这样的入口） */
const TABLE: Fields = { align: integer(0, 3), indent: length, cellMargin, description: shortText }

function list(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : []
}

/**
 * 表格的数据：在 base（按行数、列数新建的一份）上换成 value 里认识的。行数、每行的格数都要与 base 相同，否则按 base（正文里有几格是准的）。
 * 合并的格子要对得上：整张表里有一处超出范围，就都不合并
 */
export function cleanTable(value: unknown, base: ITable): ITable {
  const source = record(value)
  const rows = list(source.tableRows).map(row => ({ source: row, cells: list(record(row).tableCells) }))
  if (rows.length !== base.tableRows.length || rows.some((row, index) => row.cells.length !== base.tableRows[index]?.tableCells.length))
    return base
  const columns = list(source.tableColumns).map(column => pick(column, COLUMN))
  const cells = rows.map(row => row.cells.map(cell => pick(cell, CELL) as ITableCell | undefined))
  const merged = spansFit(cells)
  return {
    ...base,
    ...pick(source, TABLE),
    tableRows: base.tableRows.map((row, index) => ({
      ...row,
      ...pick(rows[index]?.source, ROW),
      tableCells: row.tableCells.map((cell, column) => {
        const { rowSpan, columnSpan, ...rest } = cells[index]?.[column] ?? {}
        return { ...cell, ...rest, ...(merged && rowSpan !== undefined ? { rowSpan } : {}), ...(merged && columnSpan !== undefined ? { columnSpan } : {}) }
      }),
    })),
    tableColumns: base.tableColumns.map((column, index) => columns.length === base.tableColumns.length && columns[index] !== undefined ? { ...column, ...columns[index] } : column),
  }
}

/** 合并的范围都在表格里，盖住的正好是标成 0 的那些格子 */
function spansFit(cells: readonly (readonly (ITableCell | undefined)[])[]): boolean {
  const covered = new Set<string>()
  for (const [row, items] of cells.entries()) {
    for (const [column, cell] of items.entries()) {
      const height = cell?.rowSpan ?? 1
      const width = cell?.columnSpan ?? 1
      if (height === 0 || width === 0) {
        if (!covered.has(`${row},${column}`))
          return false
        continue
      }
      if (covered.has(`${row},${column}`) || row + height > cells.length || column + width > items.length)
        return false
      for (let below = row; below < row + height; below += 1) {
        for (let right = column; right < column + width; right += 1) {
          if (below !== row || right !== column)
            covered.add(`${below},${right}`)
        }
      }
    }
  }
  return true
}

/** 按形状裁剪的调节值：名字对数字 */
const numbers: Check = (value) => {
  const entries = Object.entries(record(value)).filter(([key, item]) => /^\w{1,16}$/.test(key) && Number.isFinite(item))
  return entries.length === 0 || entries.length > 16 ? undefined : Object.fromEntries(entries)
}
const position = object({ relativeFrom: integer(0, 10), align: integer(0, 10), posOffset: number(-20_000, 20_000) })
const size = object({ width: number(1, 20_000), height: number(1, 20_000) })
const DRAWING: Fields = {
  title: shortText,
  description: shortText,
  transform: object({ left: number(-20_000, 20_000), top: number(-20_000, 20_000), width: number(1, 20_000), height: number(1, 20_000), angle: number(-360, 360), flipX: yes, flipY: yes }),
  docTransform: object({ size, positionH: position, positionV: position, angle: number(-360, 360), flipX: yes, flipY: yes }),
  srcRect: object({ left: number(-20_000, 20_000), top: number(-20_000, 20_000), right: number(-20_000, 20_000), bottom: number(-20_000, 20_000) }),
  prstGeom: identifier,
  adjustValues: numbers,
  behindDoc: flag,
  layoutType: integer(0, 6),
  wrapText: integer(0, 3),
  distL: number(0, 1000),
  distR: number(0, 1000),
  distT: number(0, 1000),
  distB: number(0, 1000),
}

/** 片段里的一张图片：在 base（按地址与尺寸新建的一份）上换成 value 里认识的 */
export function cleanDrawing(value: unknown, base: object): object {
  return { ...base, ...pick(value, DRAWING) }
}
