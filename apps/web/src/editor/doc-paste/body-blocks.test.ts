// 文档片段变成块（body-blocks.ts 与 clean-styles.ts，M6-P4 S6 spec §4）：片段可以由任何网页写进剪贴板，读的时候只留认识的
import type { IDocumentBody, IDocumentData } from '@univerjs/core'
import type { PasteFragment } from './body-blocks.ts'
import { describe, expect, it } from 'vitest'
import { readPasteFragment } from './body-blocks.ts'
import { buildDocFragment } from './doc-fragment.ts'
import { contentLines } from './paste-blocks.test-support.ts'

const ASSET = '/api/assets/0a0a0a0a-0000-4000-8000-000000000000'
const T = '\x1A'
const R = '\x1B'
const C = '\x1C'
const CELL_END = '\r\n\x1D'
const ROW_END = '\x0E'
const TABLE_END = '\x0F'
/** 一张表格的数据流 */
const tableStream = (rows: readonly (readonly string[])[]): string => `${T}${rows.map(row => `${R}${row.map(text => `${C}${text}${CELL_END}`).join('')}${ROW_END}`).join('')}${TABLE_END}`

const PLACED = { positionH: { relativeFrom: 0, posOffset: 0 }, positionV: { relativeFrom: 1, posOffset: 0 }, angle: 0 }
/** 新建的一份图片数据：同真实的，尺寸与位置都写全，比 200 宽的等比缩小 */
function image(source: unknown, { width, height }: { readonly width: number, readonly height: number }): object | undefined {
  const scale = Math.min(1, 200 / width)
  return source === ASSET ? { unitId: 'target', source, layoutType: 0, docTransform: { size: { width: width * scale, height: height * scale }, ...PLACED } } : undefined
}

function read(fragment: PasteFragment) {
  return readPasteFragment(fragment, { contentWidth: 600, marginLeft: 60, image })
}
const readBody = (body: IDocumentBody, rest: Omit<PasteFragment, 'body'> = {}) => read({ body, ...rest })
function lines(body: IDocumentBody, rest?: Omit<PasteFragment, 'body'>): string[] | undefined {
  const reading = readBody(body, rest)
  return reading === undefined ? undefined : contentLines(reading.content)
}

describe('文字与段落', () => {
  it('段落的样式与编号按下标找，文字样式切开；最后没有结尾的是一段没有结尾的', () => {
    expect(lines({
      dataStream: '标题\r一项\r尾巴',
      textRuns: [{ st: 1, ed: 4, ts: { bl: 1, fs: 12 } }, { st: 6, ed: 7, ts: { it: 1 } }],
      paragraphs: [
        { startIndex: 2, paragraphId: 'a', paragraphStyle: { namedStyleType: 4, headingId: 'x' } },
        { startIndex: 5, paragraphId: 'b', bullet: { listType: 'ORDER_LIST', listId: 'l1', nestingLevel: 1 } },
      ],
    })).toEqual(['namedStyleType:4: 标题{fs:12 bl:1}', 'ORDER_LIST@1: 一{fs:12 bl:1}项', '尾{it:1}巴', '（没有结尾）'])
  })

  it('结构之外的标记、控制字符与单元格外的分节符去掉；分页、分栏与 Unicode 换行按换段', () => {
    expect(lines({ dataStream: 'a\n\x10b\x1Fc\x1E\0\x11\r甲\v乙\f丙\u2028丁\uFEFF\u0085\r' })).toEqual(['abc', '甲', '乙', '丙', '丁'])
  })

  it('下标写坏的样式、重叠的样式：不读错位置，也不卡住', () => {
    expect(lines({
      dataStream: 'abcdef\r',
      textRuns: [
        { st: Number.NaN, ed: 3, ts: { bl: 1 } },
        { st: 3, ed: 1, ts: { bl: 1 } },
        { st: 4, ed: 99, ts: { it: 1 } },
        { st: 0, ed: 3, ts: { ul: { s: 1 } } },
        { st: 1, ed: 2, ts: { bl: 1 } },
      ],
    })).toEqual(['abc{ul:1}def{it:1}'])
  })
})

describe('链接', () => {
  const linkBody = (text: string, url: unknown, rangeType = 0): IDocumentBody => ({ dataStream: `${text}\r`, customRanges: [{ startIndex: 0, endIndex: text.length - 1, rangeId: 'r', rangeType, properties: { url } }] })

  it('换成规范写法；不合法的去掉链接留下文字；别的区间（批注、脚注等）去掉', () => {
    expect(lines(linkBody('甲', 'HTTP://Example.com'))).toEqual(['甲{→http://example.com/}'])
    expect(lines(linkBody('甲', 'javascript:x()'))).toEqual(['甲'])
    expect(lines(linkBody('甲', 'https://example.com/', 1))).toEqual(['甲'])
  })

  it('纯文本里的网址，SDK 把整份文字写成了地址：用这一行自己的（UR-015）；没有协议的不收', () => {
    const text = 'https://a.example/1\r\nexample.com\r\nhttps://b.example/2'
    expect(lines({
      dataStream: 'https://a.example/1\rexample.com\rhttps://b.example/2',
      customRanges: [[0, 18], [20, 30], [32, 50]].map(([startIndex = 0, endIndex = 0], index) => ({ startIndex, endIndex, rangeId: `r${index}`, rangeType: 0, properties: { url: text } })),
    })).toEqual(['https://a.example/1{→https://a.example/1}', 'example.com', 'https://b.example/2{→https://b.example/2}', '（没有结尾）'])
  })
})

describe('图片', () => {
  const drawing = { drawingType: 0, source: ASSET, unitId: 'other', docTransform: { size: { width: 80, height: 40 }, positionH: { relativeFrom: 3, posOffset: 40 }, positionV: { relativeFrom: 1, posOffset: 7 } }, layoutType: 3, evil: '<script>' }

  it('本平台的留下：归到这份文档，认识的字段照旧，别的去掉', () => {
    const reading = readBody({ dataStream: '\b\r', customBlocks: [{ startIndex: 0, blockId: 'd' }] }, { drawings: { d: drawing } })
    expect(contentLines(reading?.content ?? { blocks: [], open: false })).toEqual(['[图 80×40]'])
    const [block] = reading?.content.blocks ?? []
    expect(block?.kind === 'paragraph' ? block.inlines : []).toEqual([{
      kind: 'image',
      drawing: { unitId: 'target', source: ASSET, layoutType: 3, docTransform: { size: { width: 80, height: 40 }, positionH: { relativeFrom: 3, posOffset: 40 }, positionV: { relativeFrom: 1, posOffset: 7 }, angle: 0 } },
    }])
  })

  /** 一张图片清洗之后的数据 */
  function cleaned(value: object): object {
    const [block] = readBody({ dataStream: '\b\r', customBlocks: [{ startIndex: 0, blockId: 'd' }] }, { drawings: { d: { drawingType: 0, source: ASSET, ...value } } })?.content.blocks ?? []
    const [inline] = block?.kind === 'paragraph' ? block.inlines : []
    return inline?.kind === 'image' ? inline.drawing : {}
  }

  it('比正文宽的按平台算好的尺寸，裁掉的边随之缩；尺寸只写在 transform 里的也认', () => {
    expect(cleaned({ docTransform: { size: { width: 400, height: 100 }, angle: 30 }, srcRect: { left: 20, bottom: 8 } })).toMatchObject({ docTransform: { size: { width: 200, height: 50 }, angle: 30 }, srcRect: { left: 10, bottom: 4 } })
    expect(cleaned({ transform: { width: 60, height: 30 }, docTransform: { angle: 0 } })).toMatchObject({ docTransform: { size: { width: 60, height: 30 }, ...PLACED } })
  })

  it('环绕不是平台有的换成最接近的；按形状裁剪的不收；嵌入型的不带位置，用新建的那一份', () => {
    const docTransform = { size: { width: 60, height: 30 }, positionH: { relativeFrom: 3, posOffset: 5 }, positionV: { relativeFrom: 1, posOffset: 5 } }
    expect(cleaned({ docTransform, layoutType: 5, prstGeom: 'ellipse', adjustValues: { source: 1 } })).toEqual({ unitId: 'target', source: ASSET, layoutType: 3, docTransform: { ...docTransform, angle: 0 } })
    expect(cleaned({ docTransform })).toEqual({ unitId: 'target', source: ASSET, layoutType: 0, docTransform: { size: docTransform.size, ...PLACED } })
  })

  // 正文宽 600，左边的页边距 60；图片宽 60。以页边距为准的偏移比“离正文左边多远”少一个页边距（doc-image-layout.ts）
  it.each([
    ['以页边距为准（平台的写法）', { relativeFrom: 3, posOffset: 40 }, 40],
    ['以页面为准：从页面的左边量', { relativeFrom: 0, posOffset: 100 }, -20],
    ['以栏为准：从正文的左边量', { relativeFrom: 1, posOffset: 100 }, 40],
    ['靠左', { relativeFrom: 1, align: 2 }, -60],
    ['居中', { relativeFrom: 3, align: 0 }, 210],
    ['靠右', { relativeFrom: 0, align: 4 }, 480],
    ['没写相对谁', { posOffset: 5 }, -60],
    ['离多远不是数', { relativeFrom: 1, posOffset: '5' }, -60],
    ['相对平台算不出来的', { relativeFrom: 7, posOffset: 5 }, -60],
    ['没有', undefined, -60],
    ['伸出页面右边：贴着页面的右边', { relativeFrom: 3, posOffset: 9000 }, 540],
    ['伸出页面左边：贴着页面的左边', { relativeFrom: 0, posOffset: -500 }, -120],
  ])('浮动图片的水平位置，%s：换成以页边距为准', (_name, positionH, posOffset) => {
    expect(cleaned({ layoutType: 3, docTransform: { size: { width: 60, height: 30 }, positionH } })).toMatchObject({ docTransform: { positionH: { relativeFrom: 3, posOffset } } })
  })

  it.each([
    ['以段落为准（平台的写法）', { relativeFrom: 1, posOffset: 25 }, 25],
    ['以页面为准', { relativeFrom: 0, posOffset: 300 }, 0],
    ['以段落为准的对齐', { relativeFrom: 1, align: 4 }, 0],
    ['离得太远', { relativeFrom: 1, posOffset: 1e9 }, 0],
    ['没有', undefined, 0],
  ])('浮动图片的竖直位置，%s：以段落为准，算不出来的放在段落的起点', (_name, positionV, posOffset) => {
    expect(cleaned({ layoutType: 1, docTransform: { size: { width: 60, height: 30 }, positionV } })).toMatchObject({ docTransform: { positionV: { relativeFrom: 1, posOffset } } })
  })

  it.each([
    ['外站的地址', { ...drawing, source: 'https://third.example/a.png' }],
    ['形状等不是图片的', { ...drawing, drawingType: 1 }],
    ['没有尺寸的', { drawingType: 0, source: ASSET }],
    ['没有数据的', undefined],
  ])('%s：去掉占位，记下来', (_name, value) => {
    const reading = readBody({ dataStream: 'a\bb\r', customBlocks: [{ startIndex: 1, blockId: 'd' }] }, { drawings: value === undefined ? {} : { d: value } })
    expect(contentLines(reading?.content ?? { blocks: [], open: false })).toEqual(['ab'])
    expect(reading?.lostImages).toBe(1)
  })
})

describe('表格', () => {
  const cellSize = { type: 1, width: { v: 120 } }
  const source = (cells: object[][]): IDocumentData['tableSource'] => ({ t: { tableId: 't', tableRows: cells.map(tableCells => ({ tableCells, trHeight: { val: { v: 60 }, hRule: 1 } })), tableColumns: (cells[0] ?? []).map(() => ({ size: cellSize })), align: 2, textWrap: 1 } as never })

  it('整张：数据里认识的照旧（列宽、底色、合并、对齐）；环绕与平台没有入口的（行高、内边距、缩进）不收，用新建的', () => {
    const body: IDocumentBody = { dataStream: tableStream([['a', ''], ['b', 'c']]), tables: [{ startIndex: 0, endIndex: 30, tableId: 't' }] }
    const given = source([[{ columnSpan: 2, rowSpan: 1, backgroundColor: { rgb: 'red' } }, { columnSpan: 0, rowSpan: 0 }], [{}, { vAlign: 3, margin: { start: { v: 99 } } }]])
    const reading = readBody(body, { tableSource: { t: { ...given?.t, indent: { v: 99 }, cellMargin: { start: { v: 99 } } } as never } })
    expect(contentLines(reading?.content ?? { blocks: [], open: false })).toEqual(['表格 2×2', '<1行2列>a | <0行0列>', 'b | c'])
    const [table] = reading?.content.blocks ?? []
    expect(table?.kind === 'table' ? table.source : undefined).toMatchObject({
      align: 2,
      textWrap: 0,
      tableColumns: [{ size: cellSize }, { size: cellSize }],
      indent: { v: 0 },
      cellMargin: { start: { v: 10 }, end: { v: 10 }, top: { v: 5 }, bottom: { v: 5 } },
      tableRows: [{ trHeight: { hRule: 0 }, tableCells: [{ backgroundColor: { rgb: '#ff0000' } }, {}] }, { trHeight: { hRule: 0 }, tableCells: [{}, { vAlign: 3, margin: { start: { v: 10 }, end: { v: 10 } } }] }],
    })
  })

  it('数据与正文的格数对不上、合并的范围不对：按新建的一张，内容都在', () => {
    const body: IDocumentBody = { dataStream: tableStream([['a', 'b']]), tables: [{ startIndex: 0, endIndex: 20, tableId: 't' }] }
    for (const cells of [[[{ rowSpan: 9 }]], [[{ rowSpan: 9 }, {}]], [[{ columnSpan: 0 }, {}]], [[{ columnSpan: 2 }, {}]]]) {
      const reading = readBody(body, { tableSource: source(cells) })
      expect(contentLines(reading?.content ?? { blocks: [], open: false })).toEqual(['表格 1×2', 'a | b'])
    }
  })

  it('从表格里复制的几格：SDK 按行各拼一张、没有数据，紧挨着的并成一张；只有一格的就是它的内容', () => {
    expect(lines({ dataStream: tableStream([['a', 'b']]) + tableStream([['c', 'd']]) })).toEqual(['表格 2×2', 'a | b', 'c | d'])
    expect(lines({ dataStream: tableStream([['一格']]) })).toEqual(['一格', '（没有结尾）'])
    // 最后一段有编号时留着结尾，编号不丢
    expect(lines({ dataStream: tableStream([['一项']]), paragraphs: [{ startIndex: 5, paragraphId: 'p', bullet: { listType: 'BULLET_LIST', listId: 'l', nestingLevel: 0 } }] })).toEqual(['BULLET_LIST@0: 一项'])
  })

  it('嵌套的表格拆成文字；缺格子的行补空；没有行的表格去掉', () => {
    const inner = tableStream([['x', 'y']])
    expect(lines({ dataStream: `${T}${R}${C}外\r${inner}\r\n\x1D${C}b${CELL_END}${ROW_END}${R}${C}c${CELL_END}${ROW_END}${TABLE_END}后\r${T}${TABLE_END}` }))
      .toEqual(['表格 2×2', '外 ¶ x\ty ¶  | b', 'c | ', '后'])
  })

  it('表格前面的文字没有段落结尾：补成一段', () => {
    expect(lines({ dataStream: `前${tableStream([['a', 'b']])}后\r` })).toEqual(['前', '表格 1×2', 'a | b', '后'])
  })

  it.each([`${T}${R}${C}a\r\n`, `${R}${C}a${CELL_END}${ROW_END}`, `${T}${C}a${CELL_END}${TABLE_END}`, `a${TABLE_END}\r`, `${T}${R}${T}${TABLE_END}${ROW_END}${TABLE_END}`])('标记不成对的读不通：%j', (dataStream) => {
    expect(readBody({ dataStream })).toBeUndefined()
  })
})

describe('样式只留认识的', () => {
  const styled = (paragraphStyle: object, bullet?: object): string[] | undefined => lines({ dataStream: 'x\r', paragraphs: [{ startIndex: 1, paragraphId: 'p', paragraphStyle, ...(bullet === undefined ? {} : { bullet }) } as never] })

  it('文字：颜色换成规范写法，字体去掉引号，写坏的值不要', () => {
    expect(lines({ dataStream: 'x\r', textRuns: [{ st: 0, ed: 1, ts: { ff: '"Times New Roman"', fs: 9999, bl: 3, cl: { rgb: 'rgb(1 2 3 / 50%)' }, bg: { rgb: 'url(x)' }, ul: { s: 1, t: 10 }, va: 3, evil: 1 } as never }] }))
      .toEqual(['x{ff:Times New Roman ul:(s:1,t:10) cl:#808181 va:3}'])
  })

  it('段落：认识的留下；把固定行距当成倍数的不要；标题的 id 不留', () => {
    expect(styled({ headingId: 'h', namedStyleType: 5, horizontalAlign: 3, lineSpacing: 1.5, spaceAbove: 6, indentStart: { v: 21 }, pageBreakBefore: 1, tabStops: [] })).toEqual(['namedStyleType:5 horizontalAlign:3 lineSpacing:1.5 spaceAbove:6 indentStart:21: x'])
    expect(styled({ lineSpacing: 20 })).toEqual(['x'])
    expect(styled({ lineSpacing: 20, spacingRule: 2 })).toEqual(['lineSpacing:20 spacingRule:2: x'])
  })

  it('编号：预设的种类与 9 级以内；没有列表 id 的不要', () => {
    expect(styled({}, { listType: 'BULLET_LIST', listId: 'l', nestingLevel: 2, startNumber: 4 })).toEqual(['BULLET_LIST@2=5: x'])
    expect(styled({}, { listType: '自定义', listId: 'l', nestingLevel: 99 })).toEqual(['BULLET_LIST@0: x'])
    expect(styled({}, { listType: 'BULLET_LIST', listId: '"><img>' })).toEqual(['x'])
  })
})

it('读出来再拼、再读，内容不变', () => {
  const body: IDocumentBody = { dataStream: `前\r${tableStream([['a', 'b'], ['c', 'd']])}后\r`, textRuns: [{ st: 0, ed: 1, ts: { bl: 1 } }] }
  const once = readBody(body)
  const fragment = buildDocFragment(once?.content ?? { blocks: [], open: false })
  const twice = read(fragment)
  expect(contentLines(twice?.content ?? { blocks: [], open: false })).toEqual(contentLines(once?.content ?? { blocks: [], open: false }))
})
