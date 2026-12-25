// 把粘贴内容的块写成一行行文字，测试里照着读：
// - 一段一行：编号（种类@层级，另起的写“=起始”）、段落的样式，冒号后面是文字；
// - 文字的样式写在后面的花括号里，链接写“→地址”；图片写成 [图 宽×高]；
// - 表格先一行“表格 行×列”，再每行一行，格与格用 | 隔开，一格里几段用 ¶ 隔开，合并的写在格子前面。
import type { ITextStyle } from '@univerjs/core'
import type { PasteBlock, PasteContent, PasteInline, PasteParagraph } from './paste-blocks.ts'

function values(value: unknown): string {
  if (typeof value !== 'object' || value === null)
    return String(value)
  const entries = Object.entries(value)
  const [only] = entries
  // { rgb } { v } { s: 1 } 只写里面的值
  if (entries.length === 1 && only !== undefined && ['rgb', 'v', 's'].includes(only[0]))
    return String(only[1])
  return `(${entries.map(([key, item]) => `${key}:${values(item)}`).join(',')})`
}

function styles(style: object | undefined): string {
  return Object.entries(style ?? {}).filter(([, value]) => value !== undefined).map(([key, value]) => `${key}:${values(value)}`).join(' ')
}

function inlineText(inline: PasteInline): string {
  if (inline.kind === 'image') {
    const { docTransform } = inline.drawing as { readonly docTransform?: { readonly size: { readonly width: number, readonly height: number } } }
    return `[图 ${docTransform?.size.width}×${docTransform?.size.height}]`
  }
  const notes = [styles(inline.style as ITextStyle), inline.link === undefined ? '' : `→${inline.link}`].filter(note => note !== '')
  return notes.length === 0 ? inline.text : `${inline.text}{${notes.join(' ')}}`
}

export function paragraphText({ inlines, style, bullet }: PasteParagraph): string {
  const heads = [
    bullet === undefined ? '' : `${bullet.listType}@${bullet.nestingLevel}${bullet.startNumber === undefined ? '' : `=${bullet.startNumber + 1}`}`,
    styles(style),
  ].filter(head => head !== '')
  return `${heads.length === 0 ? '' : `${heads.join(' ')}: `}${inlines.map(inlineText).join('')}`
}

export function blockLines(blocks: readonly PasteBlock[]): string[] {
  return blocks.flatMap((block) => {
    if (block.kind === 'paragraph')
      return [paragraphText(block)]
    const { tableRows, tableColumns } = block.source
    return [
      `表格 ${block.rows.length}×${tableColumns.length}`,
      ...block.rows.map((row, index) => row.map((cell, column) => {
        const { rowSpan = 1, columnSpan = 1 } = tableRows[index]?.tableCells[column] ?? {}
        const span = rowSpan === 1 && columnSpan === 1 ? '' : `<${rowSpan}行${columnSpan}列>`
        return `${span}${cell.map(paragraphText).join(' ¶ ')}`
      }).join(' | ')),
    ]
  })
}

/** 整份内容；最后一段没有结尾时末尾另写一行 */
export function contentLines({ blocks, open }: PasteContent): string[] {
  return [...blockLines(blocks), ...(open ? ['（没有结尾）'] : [])]
}
