// 粘贴内容的块模型的几个改写（paste-blocks.ts，M6-P4 S6 spec §3）
import type { ITable } from '@univerjs/core'
import type { PasteBlock, PasteCell, PasteParagraph, PasteTable } from './paste-blocks.ts'
import { describe, expect, it } from 'vitest'
import { contentLines, paragraphText } from './paste-blocks.test-support.ts'
import { flattenPasteBlocks, isEmptyPaste, pasteIntoCell } from './paste-blocks.ts'

const text = (value: string): PasteParagraph => ({ kind: 'paragraph', inlines: value === '' ? [] : [{ kind: 'text', text: value }] })
const cell = (...values: string[]): PasteCell => values.map(text)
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
})

describe('粘进单元格', () => {
  it('表格拆成文字，图片去掉，记下来；最后一段并进单元格里的那一段', () => {
    const image: PasteParagraph = { kind: 'paragraph', inlines: [{ kind: 'text', text: '图' }, { kind: 'image', drawing: {} }] }
    const pasted = pasteIntoCell({ blocks: [text('前'), table([cell('a'), cell('b')]), image], open: false })
    expect(contentLines(pasted.content)).toEqual(['前', 'a\tb', '图', '（没有结尾）'])
    expect(pasted).toMatchObject({ tables: true, images: 1 })
  })

  it('没有表格与图片：原样，只去掉结尾', () => {
    expect(pasteIntoCell({ blocks: [text('一'), text('二')], open: false })).toEqual({ content: { blocks: [text('一'), text('二')], open: true }, tables: false, images: 0 })
  })
})

it('空的：没有块，或者只有一段没有结尾的空段落；有结尾的空段落是一个换行，不算空', () => {
  expect([
    { blocks: [], open: false },
    { blocks: [text('')], open: true },
    { blocks: [text('')], open: false },
    { blocks: [text('x')], open: true },
  ].map(isEmptyPaste)).toEqual([true, true, false, false])
})
