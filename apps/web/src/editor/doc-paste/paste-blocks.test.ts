// 粘贴内容的块模型的几个改写（paste-blocks.ts，M6-P4 S6 spec §3）
import type { ITable } from '@univerjs/core'
import type { PasteBlock, PasteCell, PasteParagraph, PasteTable } from './paste-blocks.ts'
import { describe, expect, it } from 'vitest'
import { contentLines, paragraphText } from './paste-blocks.test-support.ts'
import { flattenPasteBlocks, isBlankPaste, isEmptyPaste, pasteIntoBody, pasteIntoCell } from './paste-blocks.ts'

const text = (value: string): PasteParagraph => ({ kind: 'paragraph', inlines: value === '' ? [] : [{ kind: 'text', text: value }] })
const cell = (...values: string[]): PasteCell => values.map(text)
const image: PasteParagraph = { kind: 'paragraph', inlines: [{ kind: 'text', text: '图' }, { kind: 'image', drawing: {} }] }
const table = (...rows: PasteCell[][]): PasteTable => ({ kind: 'table', rows, source: { tableRows: [], tableColumns: [] } as unknown as ITable })
const flat = (blocks: readonly PasteBlock[]): string[] => flattenPasteBlocks(blocks).map(paragraphText)

describe('表格拆成段落', () => {
  it('一行一段，格与格之间是制表符，空格子留着位置', () => {
    expect(flat([table([cell('甲'), cell(''), cell('乙')], [cell('1'), cell('2'), cell('3')])])).toEqual(['甲\t\t乙', '1\t2\t3'])
  })

  it('一行里有一格不止一段：这一行逐段排下来，空的格子不占行', () => {
    expect(flat([table([cell('一', '二'), cell(''), cell('三')])])).toEqual(['一', '二', '三'])
  })

  it('只有一格的一行保留原来的段落', () => {
    const heading: PasteParagraph = { ...text('标题'), style: { namedStyleType: 4 } }
    expect(flattenPasteBlocks([table([[heading]])])).toEqual([heading])
  })

  it('格子的底色没有了：深色底上的浅色文字用默认的颜色，别的照旧', () => {
    const white: PasteParagraph = { kind: 'paragraph', inlines: [{ kind: 'text', text: '头', style: { bl: 1, cl: { rgb: '#ffffff' } } }] }
    const colored = (rgb?: string): PasteBlock => ({ kind: 'table', rows: [[[white], cell('值')]], source: { tableRows: [{ tableCells: [rgb === undefined ? {} : { backgroundColor: { rgb } }, {}] }], tableColumns: [] } as unknown as ITable })
    expect(flat([colored('#1f4e79')])).toEqual(['头{bl:1}\t值'])
    expect(flat([colored()])).toEqual(['头{bl:1 cl:#ffffff}\t值'])
  })
})

describe('粘进单元格', () => {
  it('表格拆成文字，图片去掉，记下来；最后一段并进单元格里的那一段', () => {
    const pasted = pasteIntoCell({ blocks: [text('前'), table([cell('a'), cell('b')]), image], open: false })
    expect(contentLines(pasted.content)).toEqual(['前', 'a\tb', '图', '（没有结尾）'])
    expect(pasted).toMatchObject({ tables: true, images: 1 })
  })

  it('最后一段有编号的留着结尾：编号记在段落结尾上，并进去就没了', () => {
    const item: PasteParagraph = { ...text('项'), bullet: { listType: 'BULLET_LIST', listId: 'l', nestingLevel: 0 } }
    expect(pasteIntoCell({ blocks: [item, item], open: false }).content).toEqual({ blocks: [item, item], open: false })
  })

  it('没有表格与图片：原样，只去掉结尾', () => {
    expect(pasteIntoCell({ blocks: [text('一'), text('二')], open: false })).toEqual({ content: { blocks: [text('一'), text('二')], open: true }, tables: false, images: 0 })
  })
})

describe('贴进正文', () => {
  it('表格留着，格子里的图片去掉、记下来；表格外面的图片与最后一段有没有结尾照旧', () => {
    const pasted = pasteIntoBody({ blocks: [image, table([[image, image], cell('b')]), image], open: true })
    expect(pasted.content).toEqual({ blocks: [image, table([cell('图', '图'), cell('b')]), image], open: true })
    expect(pasted).toMatchObject({ tables: false, images: 2 })
  })
})

it('一个字也没有：只有空段落、空白与空的格子；有图片、分割线的不算', () => {
  const rule: PasteParagraph = { ...text(''), style: { borderBottom: { padding: 5, color: { rgb: '#CDD0D8' }, width: 1, dashStyle: 1 } } }
  const picture: PasteParagraph = { kind: 'paragraph', inlines: [{ kind: 'image', drawing: {} }] }
  expect([[], [text(''), text(' ')], [table([cell(''), cell('', '')])], [text(''), text('x')], [rule], [table([cell(''), [picture]])]]
    .map(blocks => isBlankPaste({ blocks, open: false }))).toEqual([true, true, true, false, false, false])
})

it('空的：没有块，或者只有一段没有结尾的空段落；有结尾的空段落是一个换行，不算空', () => {
  expect([
    { blocks: [], open: false },
    { blocks: [text('')], open: true },
    { blocks: [text('')], open: false },
    { blocks: [text('x')], open: true },
  ].map(isEmptyPaste)).toEqual([true, true, false, false])
})
