// 很长、不能断开的词（engine-render 1.0.1 的 _appendOverflowingGlyphs 与 shaping；UR-074，平台补丁 patches/@univerjs__engine-render@1.0.1.patch，
// 散列在 patches/univer-images.json；M6-P4 S7）：一行放不下的词，SDK 把余下的整个交给下一轮，排几行就递归几层，几百行就栈溢出；窄的单元格里几百
// 个字母、正文里几万个（一段 base64、一行压缩过的代码）就到了。那时正文已经改了，画面排不出来，再打开也是空白。补丁一个字一个字地排，不递归。
// 真实的排版，画布是替身（testing/doc-layout.test-support.ts）
import { DOC_TABLE_TOKENS } from '@nerve-office/contracts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { canvasStandIn, CHAR_WIDTH, docOf, layOut, openLaidOutDoc } from '../testing/doc-layout.test-support.ts'

vi.hoisted(() => {
  // jsdom 没有 Path2D：界面包在模块求值时可能创建它。这里不渲染
  globalThis.Path2D ??= class {} as unknown as typeof Path2D
})

/** 正文一行放得下几个字：正文宽 660 */
const PER_LINE = Math.floor(660 / CHAR_WIDTH)
const cleanups: (() => void)[] = []

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => canvasStandIn())
})

afterEach(() => {
  for (const cleanup of cleanups.splice(0))
    cleanup()
  vi.restoreAllMocks()
})

/** 排好版，交回正文各行的文字 */
function linesOf(text: string): string[] {
  const doc = openLaidOutDoc(docOf(`${text}\r\n`))
  cleanups.push(doc.dispose)
  return doc.lines().map(line => line.text)
}
const word = (count: number): string => Array.from({ length: count }, (_, index) => 'abcdefghij'[index % 10]).join('')
/** 一行排满再换行 */
function filled(text: string, perLine = PER_LINE): string[] {
  return Array.from({ length: Math.ceil(text.length / perLine) }, (_, index) => text.slice(index * perLine, (index + 1) * perLine))
}

describe('很长、不能断开的词（UR-074）', () => {
  it('正文里一个词排九百多行：排得出来，一行排满再换行', () => {
    // 栈溢出看的是行数：补丁之前六百行就到了，默认的页宽要五万个字母。页面排窄（一行 21 个），两万个字母就有 953 行，慢的机器上也不久
    const text = word(20_000)
    const { documentStyle, ...rest } = docOf(`${text}\r\n`)
    const doc = openLaidOutDoc({ ...rest, documentStyle: { ...documentStyle, pageSize: { ...documentStyle.pageSize, width: 300 } } })
    cleanups.push(doc.dispose)
    const lines = doc.lines().map(line => line.text)
    expect(lines).toHaveLength(953)
    expect(lines).toEqual(filled(text, 21))
  })

  it('窄的单元格里两千个字母：排得出来，一行两个', () => {
    const { tableStart, rowStart, cellStart, cellEnd, rowEnd, tableEnd } = DOC_TABLE_TOKENS
    const text = word(2000)
    const { body, tableSource } = docOf(`前\r${tableStart}${rowStart}${cellStart}${text}\r\n${cellEnd}${cellStart}乙\r\n${cellEnd}${rowEnd}${tableEnd}后\r\n`)
    const [table] = Object.values(tableSource ?? {})
    // 左右内边距各 10，放得下两个字
    if (table?.tableColumns[0] !== undefined)
      table.tableColumns[0].size.width.v = 20 + 2 * CHAR_WIDTH
    expect(body).toBeDefined()
    const laidOut = layOut(body ?? { dataStream: '' }, { tableSource })
    expect(laidOut.finite).toBe(true)
    expect(laidOut.tables[0]?.rows[0]?.cells.map(cell => cell.lines)).toEqual([text.length / 2, 1])
  })

  it('不换行的单元格里二十万个字母（单元格按一页宽度不限的文档排版）：排得出来，仍是一行', () => {
    const text = word(200_000)
    const { documentStyle, ...rest } = docOf(`${text}\r\n`)
    const doc = openLaidOutDoc({ ...rest, documentStyle: { ...documentStyle, pageSize: { width: Number.POSITIVE_INFINITY, height: Number.POSITIVE_INFINITY } } })
    cleanups.push(doc.dispose)
    expect(doc.lines().map(line => line.text)).toEqual([text])
  })

  it('不太长的，排法与 SDK 原来的相同：接着前面的字、后面跟着别的字与标点', () => {
    const text = word(200)
    expect(linesOf(text)).toEqual(filled(text))
    expect(linesOf(`开头 ${text} 后面，接着写`)).toEqual(['开头 ', ...filled(text).slice(0, -1), `${filled(text).at(-1)} 后面，接着写`])
    expect(linesOf(`${text}，后面`)).toEqual([...filled(text).slice(0, -1), `${filled(text).at(-1)}，后面`])
  })
})
