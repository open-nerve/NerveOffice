// 紧挨在表格下面的那一段（engine-render 1.0.1 的 DataStreamTreeNode；平台补丁 patches/@univerjs__engine-render@1.0.1.patch，散列在
// patches/univer-images.json；M6-P4 S7，UR-076）：只有文字变化时，SDK 不重新整理全文，直接改这一段排版用的文字。这一段从表格开始的地方算起，
// 它的文字却从表格后面才开始，SDK 数错了位置：新打的字排到段落结尾后面，删掉的字还画着，而正文是对的。
// 这里比的是排出来的样子：改过之后，与把同一份正文重新打开的一样。真实的排版，画布是替身（testing/doc-layout.test-support.ts）
import type { IDocumentData } from '@univerjs/core'
import type { LaidOutDoc } from '../testing/doc-layout.test-support.ts'
import { DOC_TABLE_TOKENS } from '@nerve-office/contracts'
import { JSONX, TextX, TextXActionType } from '@univerjs/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { canvasStandIn, docOf, openLaidOutDoc } from '../testing/doc-layout.test-support.ts'

vi.hoisted(() => {
  // jsdom 没有 Path2D：界面包在模块求值时可能创建它。这里不渲染
  globalThis.Path2D ??= class {} as unknown as typeof Path2D
})

const { tableStart, rowStart, cellStart, cellEnd, rowEnd, tableEnd } = DOC_TABLE_TOKENS
const tableOf = (...rows: string[][]): string => `${tableStart}${rows.map(cells => `${rowStart}${cells.map(text => `${cellStart}${text}\r\n${cellEnd}`).join('')}${rowEnd}`).join('')}${tableEnd}`
const GRID = tableOf(['一二', '三四'], ['五六', '七八'])
/** 光标不能停的地方：表格的标记与分节符 */
const MARKS: ReadonlySet<string> = new Set([...Object.values(DOC_TABLE_TOKENS), '\n'])

const cleanups: (() => void)[] = []
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => canvasStandIn())
})
afterEach(() => {
  for (const cleanup of cleanups.splice(0))
    cleanup()
  vi.restoreAllMocks()
})

function open(data: IDocumentData): LaidOutDoc {
  const doc = openLaidOutDoc(data)
  cleanups.push(doc.dispose)
  return doc
}

/** 正文各行排成什么样，连同它们的位置 */
const picture = (doc: LaidOutDoc) => doc.lines().map(({ left, top, bottom, chars }) => ({ left, top, bottom, chars: chars.map(({ char, left }) => `${char}@${left}`) }))
/** 正文各行的文字 */
const texts = (doc: LaidOutDoc) => doc.lines().map(({ text }) => text)

/** 排出来的与把同一份正文重新打开的一样 */
function expectSameAsReopened(doc: LaidOutDoc, message: string): void {
  expect(picture(doc), message).toEqual(picture(open(structuredClone(doc.snapshot()))))
}

/** 在 at 处删掉几个字、写进一段文字；写回车时另起一段 */
function edit(doc: LaidOutDoc, at: number, remove: number, text = ''): void {
  const textX = new TextX()
  if (at > 0)
    textX.push({ t: TextXActionType.RETAIN, len: at })
  if (text !== '')
    textX.push({ t: TextXActionType.INSERT, body: { dataStream: text, ...(text === '\r' ? { paragraphs: [{ startIndex: 0, paragraphId: `new${at}` }] } : {}) }, len: text.length })
  if (remove > 0)
    textX.push({ t: TextXActionType.DELETE, len: remove })
  doc.mutate(JSONX.getInstance().editOp(textX.serialize()))
}

describe('在紧挨着表格的那一段里改字：排出来的与重新打开的一样（补丁 UR-076）', () => {
  const below = `甲\r${GRID}`.length

  it('打字：字在光标那里，撤销、重做也是', () => {
    const doc = open(docOf(`甲\r${GRID}表格后面\r再一段\r\n`))
    edit(doc, below + 2, 0, 'XY')
    expect(texts(doc)).toEqual(['甲', '表格XY后面', '再一段'])
    expectSameAsReopened(doc, '打字之后')
    expect(doc.undo()).toBe(true)
    expect(texts(doc)).toEqual(['甲', '表格后面', '再一段'])
    expectSameAsReopened(doc, '撤销之后')
    expect(doc.redo()).toBe(true)
    expect(texts(doc)).toEqual(['甲', '表格XY后面', '再一段'])
    expectSameAsReopened(doc, '重做之后')
  })

  it('空段落里打字：不另起一行', () => {
    const doc = open(docOf(`甲\r${GRID}\r\n`))
    edit(doc, below, 0, 'X')
    edit(doc, below + 1, 0, 'Y')
    expect(texts(doc)).toEqual(['甲', 'XY'])
    expectSameAsReopened(doc, '打字之后')
  })

  it('删字：画面上也删掉', () => {
    const doc = open(docOf(`甲\r${GRID}表格后面\r\n`))
    edit(doc, below + 3, 1)
    edit(doc, below, 1)
    expect(texts(doc)).toEqual(['甲', '格后'])
    expectSameAsReopened(doc, '删字之后')
  })

  it.each([
    ['两张表格之间的那一段', `${GRID}中间\r${GRID}后\r\n`, GRID.length + 1],
    ['文档开头就是表格', `${GRID}后面\r\n`, GRID.length + 1],
    ['单元格里（原来就对）', `甲\r${GRID}后\r\n`, 6],
    ['表格上面的那一段（原来就对）', `甲乙\r${GRID}后\r\n`, 1],
  ])('%s', (_name, dataStream, at) => {
    const doc = open(docOf(dataStream))
    edit(doc, at, 0, 'XY')
    expectSameAsReopened(doc, '打字之后')
    edit(doc, at - 1, 1)
    expectSameAsReopened(doc, '删字之后')
  })

  it('字正好写在表格开始处：不算到后面那一段里（平台另会补上段落结尾）', () => {
    const doc = open(docOf(`甲\r${GRID}表格后面的一段字\r\n`))
    edit(doc, 2, 0, 'X')
    expect(texts(doc).at(-1)).toBe('表格后面的一段字')
    expectSameAsReopened(doc, '打字之后')
  })

  it('连着打字、删字、按回车、撤销、重做', () => {
    const done = { 撤销: 0, 重做: 0 }
    for (const [index, stream] of [`甲乙\r${GRID}后面\r再一段\r\n`, `甲\r${tableOf(['a', 'b'])}\r${tableOf(['c', 'd'])}丙丁\r\n`].entries()) {
      for (let seed = 1; seed <= 6; seed += 1) {
        const doc = open(docOf(stream))
        let state = seed * 7919 + index
        const next = (limit: number): number => {
          state = (state * 1103515245 + 12345) % 2147483648
          return Math.floor(state / 2147483648 * limit)
        }
        const log: string[] = []
        for (let step = 0; step < 12; step += 1) {
          const text = doc.snapshot().body?.dataStream ?? ''
          const spots = [...text].flatMap((char, at) => at < text.length - 1 && !MARKS.has(char) ? [at] : [])
          const at = spots[next(spots.length)] ?? 0
          const kind = ['打字', '打字', '删字', '回车', '撤销', '重做'][next(6)] ?? ''
          if (kind === '撤销')
            done.撤销 += Number(doc.undo())
          else if (kind === '重做')
            done.重做 += Number(doc.undo() && doc.redo())
          else if (kind === '删字' && text.charAt(at) !== '\r')
            edit(doc, at, 1)
          else
            edit(doc, at, 0, kind === '回车' ? '\r' : 'XY')
          log.push(`${kind}@${at}`)
          expectSameAsReopened(doc, `第 ${index + 1} 份 ${log.join('，')}`)
        }
      }
    }
    // 撤销、重做真的做成过，不是每次都没有可退的
    expect(Math.min(done.撤销, done.重做)).toBeGreaterThan(0)
  })
})
