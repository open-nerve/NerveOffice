// 粘贴进来的样式、编号、表格与图片的数据只留认识的字段与取值（M6-P4 S6 spec §4），重新拼一份，不在原件上删。片段可以由任何网页写进剪贴板，
// 不能当作自己写的：
// - 数字要在合理的范围里，颜色、字体换成规范的写法，id 只收 SDK 会用的字符；
// - SDK 排版、绘制时必取的字段（边框的颜色、列宽、行高、图片的位置与尺寸）缺了就抛错，这份文档从此打不开。所以缺一项就整项不要，
//   或者用平台自己新建的那一份里的（complete 与 base；paste-layout.test.ts 真的排一遍）；
// - 多出来的字段一律不要：平台不开放、SDK 也不会在新式版面里画出来的那些（分页控制、脚注等）随之去掉
import type { IBullet, IDocumentData, IParagraphStyle, ITable, ITableCell, ITextStyle } from '@univerjs/core'
import { floatingImagePosition, pasteListType } from '../internal-api/common.ts'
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
/** 清洗之后这几项都在才要：SDK 取它们时不看在不在 */
function complete(check: Check, ...keys: readonly string[]): Check {
  return (value) => {
    const cleaned = check(value)
    return keys.every(key => record(cleaned)[key] !== undefined) ? cleaned : undefined
  }
}

const color: Check = (value) => {
  const rgb = cleanColor(record(value).rgb)
  return rgb === undefined ? undefined : { rgb }
}
/** 边框的颜色：auto 是“自动”，SDK 画成黑色 */
const borderColor: Check = value => record(value).rgb === 'auto' ? { rgb: '#000000' } : color(value)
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
const lengthFrom = (min: number): Check => value => complete(object({ v: number(min, 5000), u: integer(0, 4) }), 'v')(typeof value === 'number' ? { v: value } : value)
const length = lengthFrom(-5000)
/** 没有颜色的整条不要：SDK 比较相邻两段的边框、画边框时都直接取颜色 */
const paragraphBorder = complete(object({ color: borderColor, width: number(0, 100), padding: number(0, 100), dashStyle: integer(0, 3) }), 'color')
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

const cellBorder = object({ color: borderColor, width: lengthFrom(0), dashStyle: integer(0, 3) })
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
  vAlign: integer(0, 4),
}
const ROW: Fields = { trHeight: complete(object({ val: lengthFrom(0), hRule: integer(0, 2) }), 'val'), cantSplit: flag, isFirstRow: flag, repeatHeaderRow: flag }
/** 列宽：0 或负数的这一列，文字看不见 */
const columnWidth = lengthFrom(1)
/** 表格本身的：对齐（靠左、居中、靠右，别的 SDK 排版时抛错）、左缩进、单元格的内边距；环绕与绝对位置不收（平台没有这样的入口） */
const TABLE: Fields = { align: integer(0, 2), indent: length, cellMargin, description: shortText }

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
  const columns = list(source.tableColumns).map(column => columnWidth(record(record(column).size).width))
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
    tableColumns: base.tableColumns.map((column, index) => columns.length === base.tableColumns.length && columns[index] !== undefined
      ? { ...column, size: { ...column.size, width: columns[index] as { readonly v: number } } }
      : column),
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

/** 离多远：SDK 按像素写，粘进来的不可信 */
const offset = number(-20_000, 20_000)
/** 正文的宽与左边的页边距（像素） */
interface TextArea {
  readonly contentWidth: number
  readonly marginLeft: number
}
/** SDK 的 ObjectRelativeFromH、AlignTypeH、ObjectRelativeFromV 里算得出来的几种 */
const [FROM_PAGE, FROM_COLUMN, FROM_MARGIN] = [0, 1, 3]
const [CENTER, OUTSIDE, RIGHT] = [0, 3, 4]
const FROM_PARAGRAPH = 1

/** 宽 width 的浮动图片离正文的左边多远；算不出来的放在左边 */
function leftOf(value: unknown, width: number, { contentWidth, marginLeft }: TextArea): number {
  const { relativeFrom, align, posOffset } = record(value)
  if (align === CENTER)
    return (contentWidth - width) / 2
  if (align === RIGHT || align === OUTSIDE)
    return contentWidth - width
  const origin = { [FROM_PAGE]: -marginLeft, [FROM_COLUMN]: 0, [FROM_MARGIN]: marginLeft }[Number(relativeFrom)]
  const from = offset(posOffset)
  return typeof from === 'number' && origin !== undefined && (align === undefined || align === null) ? origin + from : 0
}

/** 浮动图片的位置换成平台的写法（S10 spec §4.1、§4.7）：水平以页边距为准，整张留在页面里；竖直以段落为准，算不出来的放在段落的起点 */
function floatingPlace({ positionH, positionV }: Values, width: number, area: TextArea): object {
  const { contentWidth, marginLeft } = area
  const left = Math.max(-marginLeft, Math.min(leftOf(positionH, width, area), contentWidth + marginLeft - width))
  const { relativeFrom, posOffset } = record(positionV)
  const top = relativeFrom === FROM_PARAGRAPH ? offset(posOffset) : undefined
  return floatingImagePosition({ x: left - marginLeft, y: typeof top === 'number' ? top : 0 })
}

/** SDK 的 PositionedObjectLayoutType：平台有的是嵌入型 0、衬于或浮于文字 1、四周型 3、上下型 6；另外几种环绕按四周型 */
const WRAPS: Readonly<Record<number, number>> = { 0: 0, 1: 1, 2: 3, 3: 3, 4: 3, 5: 3, 6: 6 }
const wrap: Check = value => typeof value === 'number' ? WRAPS[value] : undefined
/** 图片的尺寸不在里面：用 base 里按正文的宽算好的。按形状裁剪的也不收，开源版画不出来 */
const DRAWING: Fields = {
  title: shortText,
  description: shortText,
  behindDoc: flag,
  layoutType: wrap,
  wrapText: integer(0, 3),
  distL: number(0, 1000),
  distR: number(0, 1000),
  distT: number(0, 1000),
  distB: number(0, 1000),
}
const TURN: Fields = { angle: number(-360, 360), flipX: yes, flipY: yes }
const cropped = number(-20_000, 20_000)
const CROP: Fields = { left: cropped, top: cropped, right: cropped, bottom: cropped }

/**
 * 片段里的一张图片：在 base（按地址与尺寸新建的一份，必需的字段都在）上换成 value 里认识的。比正文宽的由平台按比例缩小了（base 里的尺寸），
 * 裁掉的边随之缩；浮动的才有位置
 */
export function cleanDrawing(value: unknown, base: object, area: TextArea): object {
  const source = record(value)
  const { docTransform } = record(base)
  const width = Number(record(record(docTransform).size).width)
  const scale = width / Number(record(record(source.docTransform).size ?? source.transform).width)
  const crop = pick(source.srcRect, CROP)
  const kept = { ...base, ...pick(source, DRAWING) }
  return {
    ...kept,
    ...(crop === undefined ? {} : { srcRect: Object.fromEntries(Object.entries(crop).map(([side, size]) => [side, Number(size) * scale])) }),
    docTransform: { ...record(docTransform), ...pick(source.docTransform, TURN), ...((record(kept).layoutType ?? 0) === 0 ? {} : floatingPlace(record(source.docTransform), width, area)) },
  }
}
