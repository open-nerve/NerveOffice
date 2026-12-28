// 浮动图片的位置与绕排（image-float.ts，M6-P4 S10 spec）：jsdom 里真实的 Univer、命令、历史与排版，画布与渲染单元是替身（testing/
// doc-layout.test-support.ts）。拖动的命令在界面的包里、没有导出，用照它写的替身：位置照 SDK 的算法给，平台在执行前改写。
// 真实的界面在 E2E（image-float.spec.ts）
import type { IDocumentData, JSONXActions } from '@univerjs/core'
import type { Box, LaidOutDoc, SampleImage, SampleParagraph } from '../testing/doc-layout.test-support.ts'
import { DOC_TABLE_TOKENS } from '@nerve-office/contracts'
import { CommandType, ICommandService, JSONX, PositionedObjectLayoutType, TextXActionType } from '@univerjs/core'
import { FUniver } from '@univerjs/core/facade'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { injectorOf } from '../internal-api/common.ts'
import { canvasStandIn, docOf, openLaidOutDoc, ORDERED, textUnder, UNIT } from '../testing/doc-layout.test-support.ts'
import { installFloatingImages, landingParagraph } from './image-float.ts'

vi.hoisted(() => {
  // jsdom 没有 Path2D：界面包在模块求值时可能创建它。这里不渲染
  globalThis.Path2D ??= class {} as unknown as typeof Path2D
})

const WRAP = 'doc.command.update-doc-drawing-wrapping-style'
const DROP = 'doc.command.transform-non-inline-drawing'
const { tableStart, rowStart, cellStart, cellEnd, rowEnd, tableEnd } = DOC_TABLE_TOKENS
const TABLE = `${tableStart}${`${rowStart}${`${cellStart}格\r\n${cellEnd}`.repeat(2)}${rowEnd}`.repeat(3)}${tableEnd}`
/** 四种浮动：SDK 的写法、环绕、是不是衬于文字下方 */
const FLOATS = [['四周型', 'wrapSquare', 3, 0], ['上下型', 'wrapTopAndBottom', 6, 0], ['衬于文字下方', 'behindText', 1, 1], ['浮于文字上方', 'inFrontOfText', 1, 0]] as const
/** 上下型的图片把同一段里后一张推到哪里，SDK 还看这两样：下方的间距，留着的衬于文字的标记（先衬于文字、再改成上下型） */
const STACKED = [['', {}], ['，下方留了间距', { distB: 12 }], ['，留着衬于文字的标记', { behindDoc: 1 }]] as const
/** SDK 自己插入的图片：水平以页面为准，竖直以段落为准 */
const PAGE = 0
const MARGIN = 3
const PARAGRAPH = 1

const docs: LaidOutDoc[] = []

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => canvasStandIn())
})

afterEach(() => {
  for (const doc of docs.splice(0))
    doc.dispose()
  vi.restoreAllMocks()
})

/** count 个互不相同的汉字，从第 from 个起 */
function words(count: number, from = 0): string {
  return Array.from({ length: count }, (_, index) => String.fromCodePoint(0x4E00 + from + index)).join('')
}

/** 占位的偏移 */
function anchor(data: IDocumentData, id = 'a'): number | undefined {
  return data.body?.customBlocks?.find(block => block.blockId === id)?.startIndex
}

function place(data: IDocumentData, id = 'a') {
  const { positionH, positionV } = data.drawings?.[id]?.docTransform ?? {}
  return { h: positionH?.relativeFrom, v: positionV?.relativeFrom }
}

/** 照 SDK 拖动的命令写的替身：占位搬到 offset，位置照参数写；衬于、浮于文字也一样 */
function registerDrop({ univer, snapshot, mutate }: LaidOutDoc): void {
  injectorOf(univer).get(ICommandService).registerCommand({
    id: DROP,
    type: CommandType.COMMAND,
    handler: (_accessor, params) => {
      const { drawing: { drawingId }, offset, docTransform } = params as { drawing: { drawingId: string }, offset: number, docTransform: { positionH: object, positionV: object, size: object } }
      const { drawings, body } = snapshot()
      const from = anchor(snapshot(), drawingId) ?? 0
      const jsonX = JSONX.getInstance()
      const insert = { t: TextXActionType.INSERT as const, len: 1, body: { dataStream: '\b', customBlocks: [{ startIndex: 0, blockId: drawingId }] } }
      const remove = { t: TextXActionType.DELETE as const, len: 1 }
      const retain = (len: number) => len > 0 ? [{ t: TextXActionType.RETAIN as const, len }] : []
      const moved = offset < from ? [...retain(offset), insert, ...retain(from - offset), remove] : [...retain(from), remove, ...retain(offset - from - 1), insert]
      const old = drawings?.[drawingId]?.docTransform
      const actions = [
        ...(offset === from ? [] : [jsonX.editOp(moved, ['body'])]),
        ...(['positionH', 'positionV', 'size'] as const).map(key => jsonX.replaceOp(['drawings', drawingId, 'docTransform', key], old?.[key], docTransform[key])),
      ].reduce<JSONXActions>((all, action) => JSONX.compose(all, action), null)
      expect(body).toBeDefined()
      return Boolean(mutate(actions, null, true))
    },
  })
}

function open(data: IDocumentData) {
  const doc = openLaidOutDoc(data)
  docs.push(doc)
  registerDrop(doc)
  const stop = installFloatingImages(doc.univer, FUniver.newAPI(doc.univer), { unitId: UNIT, snapshot: () => doc.snapshot(), redraw: doc.redraw })
  return {
    ...doc,
    stop,
    wrap: (wrappingStyle: string, ...ids: readonly string[]) => doc.run(WRAP, { unitId: UNIT, subUnitId: UNIT, wrappingStyle, drawings: ids.map(drawingId => ({ drawingId })) }),
    /** 拖到 box，锚点所在的段落从 offset 开始；SDK 给的位置（以页面为准的，它写成从正文的左边量） */
    drop: (drawingId: string, box: Partial<Box>, offset: number, positionV: object = { relativeFrom: PARAGRAPH, posOffset: 12_345 }) => {
      doc.dragTo(drawingId, box)
      const { size, positionH, angle } = doc.snapshot().drawings?.[drawingId]?.docTransform ?? {}
      return doc.run(DROP, { unitId: UNIT, subUnitId: UNIT, drawing: { drawingId }, offset, segmentId: '', docTransform: { size, angle, positionH: { relativeFrom: positionH?.relativeFrom, posOffset: 12_345 }, positionV } })
    },
  }
}

/** 差不到 0.05 像素：占位自己的一行高 0.01，前面多一个、少一个就差这么多 */
function expectAt(actual: Box, expected: Partial<Box>, message: string): void {
  for (const [side, value] of Object.entries(expected))
    expect(actual[side as keyof Box], `${message}：${side}`).toBeCloseTo(value, 1)
}

describe('改环绕方式', () => {
  /** 一段 300 个字，图片在第 100 个字后面（一行的中间）；前后各有一段 */
  const before = words(100)
  const after = words(200, 100)
  const middle = (): IDocumentData => docOf(`${words(20, 1000)}\r${before}\b${after}\r${words(20, 2000)}\r\n`, [{ id: 'a', width: 200, height: 80 }])

  it.each(FLOATS)('一段中间的嵌入型改成%s：图片不动，占位到段首，一行不从中间断开', (_name, style, layoutType, behindDoc) => {
    const doc = open(middle())
    const from = doc.painted('a')
    expect(from.left, '前提：图片不在一行的开头').toBeGreaterThan(50)
    expect(doc.wrap(style, 'a')).toBe(true)
    expectAt(doc.painted('a'), from, '图片在原处')
    const data = doc.snapshot()
    expect(data.drawings?.a).toMatchObject({ layoutType, behindDoc })
    expect(place(data)).toEqual({ h: MARGIN, v: PARAGRAPH })
    expect(data.body?.dataStream).toBe(`${words(20, 1000)}\r\b${before}${after}\r${words(20, 2000)}\r\n`)
    expect(doc.lines().some(line => line.text.endsWith(before.at(-1) ?? '')), '原来放图片的地方不断行').toBe(false)
  })

  it('四周型：图片的位置上没有字，左右都贴着字；上下型：图片的那一条里没有字', () => {
    const square = open(middle())
    square.wrap('wrapSquare', 'a')
    const image = square.painted('a')
    expect(textUnder(square.lines(), image)).toBe('')
    const beside = square.lines().filter(line => line.top < image.bottom && line.bottom > image.top)
    expect(beside.length, '图片旁边有几行').toBeGreaterThan(1)
    for (const { chars } of beside.slice(0, -1)) {
      expect(Math.min(...chars.filter(char => char.left >= image.right).map(char => char.left)) - image.right, '右边贴着字').toBeLessThan(9)
      expect(image.left - Math.max(...chars.filter(char => char.right <= image.left + 1).map(char => char.right)), '左边贴着字').toBeLessThan(9)
    }
    const band = open(middle())
    band.wrap('wrapTopAndBottom', 'a')
    expect(textUnder(band.lines(), { ...band.painted('a'), left: 0, right: 660 })).toBe('')
  })

  it('衬于、浮于文字：字照没有图片时那样排', () => {
    const plain = openLaidOutDoc(docOf(`${words(20, 1000)}\r${before}${after}\r${words(20, 2000)}\r\n`))
    docs.push(plain)
    const doc = open(middle())
    doc.wrap('inFrontOfText', 'a')
    // 占位自己的一行没有字，也不占地方（高 0.01）
    const lines = doc.lines().filter(line => line.text !== '')
    const expected = plain.lines().filter(line => line.text !== '')
    expect(lines.map(line => line.text)).toEqual(expected.map(line => line.text))
    for (const [index, line] of lines.entries())
      expect(line.top).toBeCloseTo(expected[index]?.top ?? 0, 1)
  })

  /** 后面另有一段，开头是一张四周型的图片：它压着字，SDK 从那里回头重排一次，排版结果里前面各段的起点随之没有了 */
  const another = { id: 'z', width: 60, height: 60, layoutType: PositionedObjectLayoutType.WRAP_SQUARE }

  it.each(FLOATS)('文档里另有一张四周型的图片：一段中间的改成%s，照样不动', (_name, style) => {
    const doc = open(docOf(`${words(20, 1000)}\r${before}\b${after}\r\b${words(200, 2000)}\r\n`, [{ id: 'a', width: 200, height: 80 }, another]))
    const from = doc.painted('a')
    doc.wrap(style, 'a')
    expectAt(doc.painted('a'), from, '图片在原处')
  })

  describe('同一段里几张上下型的：SDK 让后一张从前一张的底部往下算', () => {
    const three = (more: object = {}): IDocumentData => docOf(`${words(20, 1000)}\r${words(30)}\b${words(100, 30)}\b${words(100, 130)}\b${words(20, 230)}\r\n`, [{ id: 'a', width: 80, height: 40 }, { id: 'b', width: 90, height: 50 }, { id: 'c', width: 70, height: 30 }].map(image => ({ ...image, ...more })))
    const anchors = (doc: ReturnType<typeof open>): string[] => (doc.snapshot().body?.customBlocks ?? []).map(block => `${block.blockId}${block.startIndex - 21}`)

    it.each(STACKED)('先后改过来%s：新改的在原处，先改的不跟着跳，占位按改的先后排', (_name, more) => {
      const doc = open(three(more))
      for (const id of ['b', 'a', 'c']) {
        const before = ['a', 'b', 'c'].filter(other => other === id || doc.snapshot().drawings?.[other]?.layoutType !== PositionedObjectLayoutType.INLINE).map(other => [other, doc.painted(other)] as const)
        doc.wrap('wrapTopAndBottom', id)
        for (const [other, box] of before)
          expectAt(doc.painted(other), { left: box.left, top: box.top }, `改 ${id} 之后的 ${other}`)
      }
      expect(anchors(doc)).toEqual(['b0', 'a1', 'c2'])
    })

    it.each(STACKED)('一次一起改%s：都在原处', (_name, more) => {
      const doc = open(three(more))
      const before = ['a', 'b', 'c'].map(id => doc.painted(id))
      doc.wrap('wrapTopAndBottom', 'c', 'a', 'b')
      for (const [index, id] of ['a', 'b', 'c'].entries())
        expectAt(doc.painted(id), before[index] ?? {}, id)
      expect(anchors(doc)).toEqual(['a0', 'b1', 'c2'])
    })

    it.each([['四周型', 'wrapSquare', ['a0', 'b1', 'c2']], ['嵌入型', 'inline', ['b0', 'c1', 'a2']]] as const)('排在前面的一张改成%s：后面的不跟着跳；段首只留浮动的', (_name, style, expected) => {
      const doc = open(three())
      doc.wrap('wrapTopAndBottom', 'a', 'b', 'c')
      const before = ['b', 'c'].map(id => doc.painted(id))
      doc.wrap(style, 'a')
      expectAt(doc.painted('b'), before[0] ?? {}, 'b')
      expectAt(doc.painted('c'), before[1] ?? {}, 'c')
      expect(anchors(doc)).toEqual(expected)
    })
  })

  it('一步撤销，回到一段的中间；重做又是浮动的，位置不变', () => {
    const doc = open(middle())
    const from = doc.painted('a')
    const text = doc.snapshot().body?.dataStream
    doc.wrap('wrapSquare', 'a')
    doc.undo()
    expect(doc.snapshot().body?.dataStream).toBe(text)
    expect(doc.snapshot().drawings?.a?.layoutType).toBe(PositionedObjectLayoutType.INLINE)
    expectAt(doc.painted('a'), from, '撤销')
    doc.redo()
    expect(doc.snapshot().drawings?.a?.layoutType).toBe(PositionedObjectLayoutType.WRAP_SQUARE)
    expectAt(doc.painted('a'), from, '重做')
  })

  it('一次改几张，分在两段里：各自不动，占位按原来的先后排在各自的段首', () => {
    const doc = open(docOf(`${words(30)}\b${words(5, 30)}\b${words(100, 35)}\r${words(40, 1000)}\b${words(100, 1040)}\r\n`, [{ id: 'a', width: 80, height: 40 }, { id: 'b', width: 60, height: 40 }, { id: 'c', width: 90, height: 40 }]))
    const from = ['a', 'b', 'c'].map(id => doc.painted(id))
    doc.wrap('behindText', 'c', 'a', 'b')
    const data = doc.snapshot()
    expect(data.body?.dataStream).toBe(`\b\b${words(135)}\r\b${words(140, 1000)}\r\n`)
    expect(data.body?.customBlocks).toEqual([{ startIndex: 0, blockId: 'a' }, { startIndex: 1, blockId: 'b' }, { startIndex: 138, blockId: 'c' }])
    // 第一段少了两张嵌入型的图片，行矮了：第二段连同它的图片一起往上
    const risen = (from[2]?.top ?? 0) - doc.painted('c').top
    expectAt(doc.painted('a'), from[0] ?? {}, 'a')
    expectAt(doc.painted('b'), from[1] ?? {}, 'b')
    expect(risen).toBeGreaterThan(0)
    expectAt(doc.painted('c'), { left: from[2]?.left ?? 0 }, 'c')
  })

  it('已经在段首的不挪占位，前面只有别的浮动图片的也算；前面是嵌入型的图片要挪', () => {
    const doc = open(docOf(`\b\b${words(50)}\r\b\b${words(50, 1000)}\r\n`, [
      { id: 'float', width: 40, height: 20, layoutType: PositionedObjectLayoutType.WRAP_NONE },
      { id: 'a', width: 40, height: 20 },
      { id: 'inline', width: 40, height: 20 },
      { id: 'b', width: 40, height: 20 },
    ]))
    doc.wrap('behindText', 'a', 'b')
    expect(doc.snapshot().body?.customBlocks?.map(block => block.blockId)).toEqual(['float', 'a', 'b', 'inline'])
  })

  it('以前按页面写的浮动图片：在几种浮动之间换，画着的地方不变，写法随之改正，字绕得开', () => {
    const doc = open(docOf(`\b${words(200)}\r\n`, [{ id: 'a', width: 200, height: 60, layoutType: PositionedObjectLayoutType.WRAP_NONE, positionH: { relativeFrom: PAGE, posOffset: 250 }, positionV: { relativeFrom: PARAGRAPH, posOffset: 25 } }]))
    const from = doc.painted('a')
    doc.wrap('wrapSquare', 'a')
    expectAt(doc.painted('a'), from, '画着的地方')
    expect(place(doc.snapshot())).toEqual({ h: MARGIN, v: PARAGRAPH })
    expect(textUnder(doc.lines(), doc.painted('a'))).toBe('')
  })

  it('改回嵌入型：只改环绕方式，占位与位置的数据不动', () => {
    const doc = open(middle())
    doc.wrap('wrapSquare', 'a')
    const { body, drawings } = structuredClone(doc.snapshot())
    doc.wrap('inline', 'a')
    expect(doc.snapshot().body?.dataStream).toBe(body?.dataStream)
    expect(doc.snapshot().drawings?.a).toEqual({ ...drawings?.a, layoutType: PositionedObjectLayoutType.INLINE })
  })

  it('锚点在单元格里的旧数据：排版结果的正文里没有它，只改环绕方式', () => {
    const doc = open(docOf(`前\r${TABLE.replace('格', '\b格')}后\r\n`, [{ id: 'a', width: 40, height: 20, layoutType: PositionedObjectLayoutType.WRAP_SQUARE }]))
    const { body, drawings } = structuredClone(doc.snapshot())
    expect(doc.wrap('inFrontOfText', 'a')).toBe(true)
    expect(doc.snapshot().body?.dataStream).toBe(body?.dataStream)
    expect(doc.snapshot().drawings?.a).toEqual({ ...drawings?.a, layoutType: PositionedObjectLayoutType.WRAP_NONE, behindDoc: 0 })
  })

  it('已经是这一种、别的文档、没有这张图片：没有可改的', () => {
    const doc = open(middle())
    doc.wrap('wrapSquare', 'a')
    const data = structuredClone(doc.snapshot())
    doc.run(WRAP, { unitId: 'other', subUnitId: 'other', wrappingStyle: 'behindText', drawings: [{ drawingId: 'a' }] })
    doc.wrap('behindText', 'missing')
    doc.wrap('不认识的', 'a')
    expect(doc.snapshot()).toEqual(data)
    // 在下拉里再选一次现在的环绕方式：不多出一步看不出变化的撤销
    doc.wrap('wrapSquare', 'a')
    expect(doc.snapshot()).toEqual(data)
    doc.undo()
    expect(doc.snapshot().drawings?.a?.layoutType).toBe(PositionedObjectLayoutType.INLINE)
  })
})

describe('拖动、缩放浮动图片', () => {
  const LIST = words(12, 3000)
  const FOLLOWING = words(20, 4000)
  /** 有图片的一段、编号的一项、表格与它后面的一段 */
  const sample = (layoutType: PositionedObjectLayoutType, relativeFrom = PAGE): IDocumentData => docOf(`\b${words(200)}\r${LIST}\r${TABLE}${FOLLOWING}\r\n`, [{ id: 'a', width: 120, height: 60, layoutType, positionH: { relativeFrom, posOffset: 100 }, positionV: { relativeFrom: PARAGRAPH, posOffset: 5 } }], { [LIST]: ORDERED })

  it.each([['四周型', PositionedObjectLayoutType.WRAP_SQUARE], ['上下型', PositionedObjectLayoutType.WRAP_TOP_AND_BOTTOM], ['浮于文字上方', PositionedObjectLayoutType.WRAP_NONE]])('%s：在一段里拖几次，都在松手的地方；缩放之后左上角不动', (_name, layoutType) => {
    const doc = open(sample(layoutType))
    for (const [left, top] of [[200, 10], [180, 22], [230, 3]] as const) {
      doc.drop('a', { left, top }, 0)
      expectAt(doc.painted('a'), { left, top }, `拖到 (${left}, ${top})`)
      expect(place(doc.snapshot())).toEqual({ h: MARGIN, v: PARAGRAPH })
      expect(layoutType === PositionedObjectLayoutType.WRAP_NONE ? '' : textUnder(doc.lines(), doc.painted('a')), '四周型、上下型的下面没有字').toBe('')
    }
  })

  it('拖进编号的一项、拖到表格后面的一段：都在松手的地方，占位到了那一段', () => {
    const doc = open(sample(PositionedObjectLayoutType.WRAP_NONE))
    const top = (text: string): number => doc.lines().find(line => line.text.includes(text))?.top ?? 0
    const list = { left: 90, top: top(LIST) + 7 }
    doc.drop('a', list, 202)
    expectAt(doc.painted('a'), list, '编号的一项')
    expect(doc.snapshot().body?.dataStream.slice(201)).toMatch(new RegExp(`^\\u0008${LIST}`))
    const text = doc.snapshot().body?.dataStream ?? ''
    const below = { left: 30, top: top(FOLLOWING) + 4 }
    doc.drop('a', below, text.indexOf(FOLLOWING))
    expectAt(doc.painted('a'), below, '表格后面的一段')
    expect(doc.snapshot().body?.dataStream).toContain(`\b${FOLLOWING}`)
  })

  it('文档里另有一张四周型的图片：在一段里拖、拖到前面的一段，都在松手的地方', () => {
    const doc = open(docOf(`${words(100)}\r\b${words(200, 200)}\r\b${words(100, 1000)}\r\n`, [
      { id: 'a', width: 120, height: 60, layoutType: PositionedObjectLayoutType.WRAP_NONE, positionH: { relativeFrom: MARGIN, posOffset: 0 } },
      { id: 'z', width: 60, height: 60, layoutType: PositionedObjectLayoutType.WRAP_SQUARE },
    ]))
    const { top } = doc.painted('a')
    doc.drop('a', { left: 200, top: top + 9 }, 101)
    expectAt(doc.painted('a'), { left: 200, top: top + 9 }, '同一段')
    doc.drop('a', { left: 90, top: 7 }, 0)
    expectAt(doc.painted('a'), { left: 90, top: 7 }, '前面的一段')
  })

  it.each(STACKED)('同一段、另一段里已经有上下型的图片%s：拖过去的在松手的地方，占位排在它后面，它不动', (_name, more) => {
    const doc = open(docOf(`\b\b${words(200)}\r\b${words(200, 200)}\r\n`, ['a', 'b', 'c'].map((id, index) => ({ id, width: 100 + index, height: 40, layoutType: PositionedObjectLayoutType.WRAP_TOP_AND_BOTTOM, positionH: { relativeFrom: MARGIN, posOffset: 0 }, positionV: { relativeFrom: PARAGRAPH, posOffset: 6 }, ...more }))))
    const first = doc.painted('a')
    const same = { left: 60, top: doc.painted('b').top + 11 }
    doc.drop('b', same, 0)
    expectAt(doc.painted('b'), same, '同一段')
    expectAt(doc.painted('a'), first, '同一段：前面的一张')

    const other = doc.painted('c')
    const text = doc.snapshot().body?.dataStream ?? ''
    // 松手的地方按第二段的起点记：b 离开之后第一段少占一条，第二段连同它的图片一起往上
    doc.drop('b', { left: 30, top: other.bottom + 20 }, text.lastIndexOf('\b'))
    const moved = doc.painted('c')
    expect(moved.top, '前提：第二段往上了').toBeLessThan(other.top)
    expectAt(doc.painted('b'), { left: 30, top: moved.bottom + 20 }, '另一段')
    expect((doc.snapshot().body?.customBlocks ?? []).map(block => block.blockId)).toEqual(['a', 'c', 'b'])
  })

  describe('图片单独占一段：这一段压得看不见，SDK 认到下面第一个看得见的段落', () => {
    const ALONE = [['一段字', ''], ['表格', TABLE]].flatMap(([name = '', above = '']) => [PositionedObjectLayoutType.WRAP_SQUARE, PositionedObjectLayoutType.WRAP_TOP_AND_BOTTOM, PositionedObjectLayoutType.WRAP_NONE].flatMap(layoutType => [['空的', ''], ['有字的', words(30, 4000)]].map(([next, text]) => [name, `${layoutType}`, `${next}`, `${words(20)}\r${above}`, `${text}\r${words(20, 5000)}\r\n`, layoutType] as const)))
    const alone = (id: string, layoutType: PositionedObjectLayoutType, left = 60): SampleImage => ({ id, width: 120, height: 80, layoutType, positionH: { relativeFrom: MARGIN, posOffset: left }, positionV: { relativeFrom: PARAGRAPH, posOffset: 140 } })
    const visible = (doc: ReturnType<typeof open>): number => {
      const text = doc.snapshot().body?.dataStream ?? ''
      return text.lastIndexOf('\b') + 2
    }

    it.each(ALONE)('前面是%s、环绕 %s、下面一段是%s：横着拖、缩放之后竖直不动，占位也不动；四周型、上下型的下面没有字', (_above, _type, _next, before, after, layoutType) => {
      const doc = open(docOf(`${before}\b\r${after}`, [alone('a', layoutType)]))
      const { left, top } = doc.painted('a')
      const text = doc.snapshot().body?.dataStream
      for (const [box, action] of [[{ left: left + 80, top }, '横着拖'], [{ left: left + 80, top, right: left + 260, bottom: top + 120 }, '缩放'], [{ left: left + 80, top: top + 30 }, '往下拖一点']] as const) {
        doc.drop('a', box, visible(doc))
        expectAt(doc.painted('a'), { left: box.left, top: box.top }, action)
        expect(doc.snapshot().body?.dataStream, action).toBe(text)
        // 浮于、衬于文字的本来就与字叠在一起
        if (layoutType !== PositionedObjectLayoutType.WRAP_NONE)
          expect(textUnder(doc.lines(), doc.painted('a')), `${action}：图片下面没有字`).toBe('')
      }
    })

    it.each([
      ['紧挨着的下一段', '前\r\b\r下\r\n', 2],
      ['隔着另一张单独占一段的浮动图片', '前\r\b\r\b\r下\r\n', 2],
      ['一段里两张浮动图片', '前\r\b\b\r下\r\n', 2],
    ])('留在自己的一段：%s', (_name, dataStream, start) => {
      expect(landingParagraph(docOf(dataStream, ['a', 'b'].map(id => ({ id, width: 9, height: 9 }))), dataStream.indexOf('下'), 'a', () => PositionedObjectLayoutType.WRAP_SQUARE)).toEqual({ start, end: dataStream.indexOf('\r', start) })
    })

    it.each([
      ['自己的一段里有字', '前\r\b字\r下\r\n', 'a'],
      ['隔着一个空段落', '前\r\b\r\r下\r\n', 'a'],
      ['隔着表格', `前\r\b\r${TABLE.replaceAll('格', '')}下\r\n`, 'a'],
      ['隔着的一段里是嵌入型的图片', '前\r\b\r\b\r下\r\n', 'inline'],
      ['在它上面', '前\r下\r\b\r\n', 'a'],
      ['锚点在最后一格里的旧数据', `前\r${TABLE.replaceAll('格', '\b')}下\r\n`, 'f'],
      ['找不到这张图片', '前\r\b\r下\r\n', 'z'],
    ])('跟过去：%s', (_name, dataStream, id) => {
      const ids = id === 'inline' ? ['a', 'inline'] : ['a', 'b', 'c', 'd', 'e', 'f']
      const at = dataStream.indexOf('下')
      const typeOf = (drawingId: string): number => drawingId === 'inline' ? PositionedObjectLayoutType.INLINE : PositionedObjectLayoutType.WRAP_SQUARE
      expect(landingParagraph(docOf(dataStream, ids.map(item => ({ id: item, width: 9, height: 9 }))), at, id === 'inline' ? 'a' : id, typeOf)).toEqual({ start: at, end: at + 1 })
    })

    it('两张各占一段：拖前一张，后一张不动；拖到更下面的段落，占位才跟过去', () => {
      const doc = open(docOf(`${words(20)}\r${TABLE}\b\r\b\r${words(30, 4000)}\r${words(20, 5000)}\r\n`, [alone('a', PositionedObjectLayoutType.WRAP_SQUARE), alone('b', PositionedObjectLayoutType.WRAP_SQUARE, 300)]))
      const [first, second] = [doc.painted('a'), doc.painted('b')]
      doc.drop('a', { left: first.left + 20 }, visible(doc))
      expectAt(doc.painted('a'), { left: first.left + 20, top: first.top }, '拖的一张')
      expectAt(doc.painted('b'), { left: second.left, top: second.top }, '另一张')
      const text = doc.snapshot().body?.dataStream ?? ''
      doc.drop('a', { top: first.top + 60 }, text.indexOf(words(20, 5000)))
      expect(doc.snapshot().body?.dataStream).toContain(`\b${words(20, 5000)}`)
    })
  })

  it('占位不在段首的（两段并成了一段）：拖一下就回到段首', () => {
    const doc = open(docOf(`${words(60)}\b${words(100, 60)}\r\n`, [{ id: 'a', width: 100, height: 40, layoutType: PositionedObjectLayoutType.WRAP_SQUARE, positionH: { relativeFrom: MARGIN, posOffset: 0 } }]))
    expect(doc.lines()[0]?.text, '前提：从占位那里另起一行').toBe(words(60))
    doc.drop('a', { left: 200, top: 30 }, 0)
    expectAt(doc.painted('a'), { left: 200, top: 30 }, '松手的地方')
    expect(doc.snapshot().body?.dataStream).toBe(`\b${words(160)}\r\n`)
  })

  it('竖直方向不以段落为准的照 SDK 给的写，水平照改', () => {
    const doc = open(sample(PositionedObjectLayoutType.WRAP_NONE))
    doc.drop('a', { left: 40 }, 0, { relativeFrom: 0, posOffset: 77 })
    expect(doc.snapshot().drawings?.a?.docTransform.positionV).toEqual({ relativeFrom: 0, posOffset: 77 })
    expectAt(doc.painted('a'), { left: 40 }, '水平')
  })

  it('撤销、重做拖动：画着的地方跟着回去', () => {
    const doc = open(sample(PositionedObjectLayoutType.WRAP_NONE, MARGIN))
    const from = doc.painted('a')
    doc.drop('a', { left: 200, top: 30 }, 0)
    doc.undo()
    expectAt(doc.painted('a'), from, '撤销')
    doc.redo()
    expectAt(doc.painted('a'), { left: 200, top: 30 }, '重做')
  })

  it('命令没有做成（被拒绝）：图片留在原处，不去补', () => {
    const doc = open(sample(PositionedObjectLayoutType.WRAP_NONE, MARGIN))
    injectorOf(doc.univer).get(ICommandService).unregisterCommand(DROP)
    injectorOf(doc.univer).get(ICommandService).registerCommand({ id: DROP, type: CommandType.COMMAND, handler: () => false })
    const data = structuredClone(doc.snapshot())
    doc.drop('a', { left: 200, top: 30 }, 0)
    expect(doc.snapshot()).toEqual(data)
  })

  it('停下之后不再改写', () => {
    const doc = open(sample(PositionedObjectLayoutType.WRAP_NONE))
    doc.stop()
    doc.drop('a', { left: 40 }, 0)
    expect(doc.snapshot().drawings?.a?.docTransform.positionH).toEqual({ relativeFrom: PAGE, posOffset: 12_345 })
  })
})

describe('引擎从哪里算起随段落的样子变，图片照样在该在的地方', () => {
  const MINE = words(60, 100)
  const above: SampleImage = { id: 'above', width: 60, height: 90, layoutType: PositionedObjectLayoutType.WRAP_TOP_AND_BOTTOM, positionH: { relativeFrom: MARGIN, posOffset: 0 }, positionV: { relativeFrom: PARAGRAPH, posOffset: 30 } }
  const spaced = { spaceAbove: { v: 20 }, spaceBelow: { v: 10 } }
  const BEFORE: readonly (readonly [string, string, readonly SampleImage[]])[] = [
    ['文档开头', '', []],
    ['一段字后面', `${words(20, 5000)}\r`, []],
    ['表格后面', `${words(20, 5000)}\r${TABLE}`, []],
    ['有上下型图片的一段后面', `\b${words(20, 5000)}\r`, [above]],
  ]
  const STYLES: readonly (readonly [string, SampleParagraph])[] = [
    ['普通段落', {}],
    ['标题（有段前距）', { paragraphStyle: spaced }],
    ['列表项', ORDERED],
    ['有段前距的列表项', { ...ORDERED, paragraphStyle: spaced }],
  ]
  /** 这一段里已经有的浮动图片：四周型、上下型 */
  const EXISTING = ['', 'S', 'T', 'ST', 'TT'] as const
  const existing = (kinds: string): SampleImage[] => [...kinds].map((kind, index) => ({
    id: `${kind}${index}`,
    width: 70,
    height: 30,
    layoutType: kind === 'S' ? PositionedObjectLayoutType.WRAP_SQUARE : PositionedObjectLayoutType.WRAP_TOP_AND_BOTTOM,
    positionH: { relativeFrom: MARGIN, posOffset: 90 * index },
    positionV: { relativeFrom: PARAGRAPH, posOffset: 4 },
  }))
  const cases = BEFORE.flatMap(before => STYLES.map(style => [`${before[0]}的${style[0]}`, before, style[1]] as const))
  const top = ({ painted }: ReturnType<typeof open>, ids: readonly string[]) => ids.map(id => [id, painted(id).left, painted(id).top] as const)
  /** 都没有动：差不到 0.05 像素 */
  const expectSame = (actual: ReturnType<typeof top>, expected: ReturnType<typeof top>, message: string): void => {
    const near = actual.map(([id, left, y], index) => [id, Math.abs(left - (expected[index]?.[1] ?? 0)) < 0.06 ? '在' : left - (expected[index]?.[1] ?? 0), Math.abs(y - (expected[index]?.[2] ?? 0)) < 0.06 ? '在' : y - (expected[index]?.[2] ?? 0)])
    expect(near, message).toEqual(actual.map(([id]) => [id, '在', '在']))
  }

  it.each(cases)('%s：一句话中间的图片改成浮动，它与已有的浮动图片都不动', (_name, [, text, images], style) => {
    for (const kinds of EXISTING) {
      for (const [label, wrap] of FLOATS) {
        const others = existing(kinds)
        const doc = open(docOf(`${text}${'\b'.repeat(kinds.length)}${MINE.slice(0, 20)}\b${MINE.slice(20)}\r${words(10, 9000)}\r\n`, [...images, ...others, { id: 'a', width: 80, height: 40 }], { [MINE]: style }))
        const ids = ['a', ...others.map(({ id }) => id)]
        const before = top(doc, ids)
        doc.wrap(wrap, 'a')
        expectSame(top(doc, ids), before, `已有 ${kinds === '' ? '无' : kinds}，改成${label}`)
        doc.undo()
        expectSame(top(doc, ids), before, `已有 ${kinds === '' ? '无' : kinds}，改成${label}，撤销一步`)
        expect(doc.snapshot().drawings?.a?.layoutType).toBe(PositionedObjectLayoutType.INLINE)
      }
    }
  })

  it.each(cases)('%s：拖动其中一张，停在松手的地方，别的浮动图片不动', (_name, [, text, images], style) => {
    for (const kinds of EXISTING.filter(item => item !== '')) {
      const others = existing(kinds)
      for (const [index, { id }] of others.entries()) {
        const doc = open(docOf(`${text}${'\b'.repeat(kinds.length)}${MINE}\r${words(10, 9000)}\r\n`, [...images, ...others], { [MINE]: style }))
        const rest = others.map(other => other.id).filter(other => other !== id)
        const before = top(doc, rest)
        const { left, top: y } = doc.painted(id)
        doc.drop(id, { left: left + 25, top: y + 12 }, text.length)
        expectSame(top(doc, [id]), [[id, left + 25, y + 12]], `${kinds} 里拖第 ${index + 1} 张`)
        expectSame(top(doc, rest), before, `${kinds} 里拖第 ${index + 1} 张，别的`)
        doc.undo()
        expectSame(top(doc, [id, ...rest]), [[id, left, y], ...before], `${kinds} 里拖第 ${index + 1} 张，撤销一步`)
      }
    }
  })
})

describe('引擎把编号那一行推到图片自己的下面（列表项的第一行里另有嵌入型的图片）', () => {
  const MINE = words(60, 100)
  const item = (images: readonly SampleImage[]): IDocumentData => docOf(`${words(20, 5000)}\r${'\b'.repeat(images.length)}${MINE.slice(0, 2)}\b${MINE.slice(2)}\r${words(10, 9000)}\r\n`, [...images, { id: 'inline', width: 60, height: 70 }], { [MINE]: ORDERED })
  const stacked = { id: 'a', width: 80, height: 40, layoutType: PositionedObjectLayoutType.WRAP_TOP_AND_BOTTOM, positionH: { relativeFrom: MARGIN, posOffset: 0 }, positionV: { relativeFrom: PARAGRAPH, posOffset: 60 } }

  it('前提：数据里的偏移改 10，图片动 20', () => {
    const at = (posOffset: number): number => open(item([{ ...stacked, positionV: { relativeFrom: PARAGRAPH, posOffset } }])).painted('a').top
    expect(at(70) - at(60)).toBeCloseTo(20, 1)
  })

  it('拖动、由浮于文字上方改成上下型：照样停在该在的地方，一步撤销', () => {
    const dragged = open(item([stacked]))
    const before = dragged.painted('a')
    const to = { left: before.left + 20, top: before.top + 35 }
    dragged.drop('a', to, 21)
    expectAt(dragged.painted('a'), to, '拖动')
    dragged.undo()
    expectAt(dragged.painted('a'), before, '撤销拖动')

    const overlay = open(item([{ ...stacked, layoutType: PositionedObjectLayoutType.WRAP_NONE }]))
    const place = overlay.painted('a')
    overlay.wrap('wrapTopAndBottom', 'a')
    expectAt(overlay.painted('a'), place, '改成上下型')
  })
})

describe('画布当即跟上', () => {
  const sample = (): IDocumentData => docOf(`${words(30)}\b${words(100, 30)}\r\n`, [{ id: 'a', width: 100, height: 40 }])

  it.each(FLOATS)('改成%s、撤销、重做：图片不在画布的左上角停留（SDK 排过版之后又把它放回数据里的位置）', (_name, style) => {
    const doc = open(sample())
    const from = doc.painted('a')
    doc.wrap(style, 'a')
    const floating = doc.painted('a')
    expectAt(floating, from, '改完')
    doc.undo()
    expectAt(doc.painted('a'), from, '撤销')
    doc.redo()
    expectAt(doc.painted('a'), floating, '重做')
  })

  it('只打字的不重画', () => {
    const redraw = vi.fn()
    const doc = openLaidOutDoc(sample())
    docs.push(doc)
    installFloatingImages(doc.univer, FUniver.newAPI(doc.univer), { unitId: UNIT, snapshot: () => doc.snapshot(), redraw })
    doc.mutate(JSONX.getInstance().editOp([{ t: TextXActionType.INSERT, len: 1, body: { dataStream: '字' } }], ['body']))
    expect(redraw).not.toHaveBeenCalled()
  })
})

describe('重新排版', () => {
  const overlay = (): IDocumentData => docOf(`\b${words(100)}\r\n`, [{ id: 'a', width: 100, height: 40, layoutType: PositionedObjectLayoutType.WRAP_NONE, positionH: { relativeFrom: MARGIN, posOffset: 0 } }])

  it('SDK 没有重新排的（衬于、浮于文字之间换，挪位置）排一次；它自己排过的不重复', () => {
    const doc = open(overlay())
    doc.wrap('behindText', 'a')
    expect(doc.relaid()).toBe(1)
    doc.drop('a', { left: 300, top: 9 }, 0)
    expect(doc.relaid()).toBe(2)
    doc.mutate(JSONX.getInstance().editOp([{ t: TextXActionType.RETAIN, len: 5 }, { t: TextXActionType.INSERT, len: 1, body: { dataStream: '字' } }], ['body']))
    doc.wrap('wrapSquare', 'a')
    expect(doc.relaid(), '打字、改成四周型：SDK 自己排过').toBe(2)
  })

  it('撤销衬于、浮于文字之间的切换也排一次（UR-058：不排时图片停在画布的左上角）', () => {
    const doc = open(overlay())
    doc.wrap('behindText', 'a')
    doc.undo()
    expect(doc.relaid()).toBe(2)
  })
})
