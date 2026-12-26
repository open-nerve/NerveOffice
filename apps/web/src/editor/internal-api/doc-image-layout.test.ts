// 图片在正文里的位置（doc-image-layout.ts，M6-P4 S10 spec §4、§8）：钉住 SDK 1.0.1 排版结果的内部形状。真实的 Univer 与排版，画布与渲染单元是替身
// （testing/doc-layout.test-support.ts）；升级 SDK 之后这里失败，先看各处位置的算法变了没有，再看已有的文档要不要换算
import { DOC_TABLE_TOKENS } from '@nerve-office/contracts'
import { PositionedObjectLayoutType, Univer } from '@univerjs/core'
import { IRenderManagerService } from '@univerjs/engine-render'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { canvasStandIn, docOf, openLaidOutDoc, textUnder, UNIT } from '../testing/doc-layout.test-support.ts'
import { docImageLayout, relayoutChangedImages } from './doc-image-layout.ts'
import { injectorOf } from './injector.ts'

vi.hoisted(() => {
  // jsdom 没有 Path2D：界面包在模块求值时可能创建它。这里不渲染
  globalThis.Path2D ??= class {} as unknown as typeof Path2D
})

const { tableStart, rowStart, cellStart, cellEnd, rowEnd, tableEnd } = DOC_TABLE_TOKENS
const TABLE = `${tableStart}${rowStart}${cellStart}\b格\r\n${cellEnd}${rowEnd}${tableEnd}`
const { INLINE, WRAP_SQUARE, WRAP_TOP_AND_BOTTOM } = PositionedObjectLayoutType
/** SDK 的 ObjectRelativeFromH、ObjectRelativeFromV */
const [PAGE, COLUMN, MARGIN] = [0, 1, 3]
const PARAGRAPH = 1

const cleanups: (() => void)[] = []

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => canvasStandIn())
})

afterEach(() => {
  for (const cleanup of cleanups.splice(0))
    cleanup()
  vi.restoreAllMocks()
})

function words(count: number, from = 0): string {
  return Array.from({ length: count }, (_, index) => String.fromCodePoint(0x4E00 + from + index)).join('')
}

function open(...sample: Parameters<typeof docOf>) {
  const doc = openLaidOutDoc(docOf(...sample))
  cleanups.push(doc.dispose)
  const layout = docImageLayout(doc.univer, UNIT)
  if (layout === undefined)
    throw new Error('没有排出来')
  return { ...doc, layout }
}

/** 各边读到的与画着的一致（换算有浮点误差） */
function expectAt(actual: object | undefined, expected: Readonly<Record<string, number>>): void {
  for (const [side, value] of Object.entries(expected))
    expect((actual as Record<string, number> | undefined)?.[side], side).toBeCloseTo(value, 3)
}

const square = (relativeFrom: number, posOffset: number, y = 0) => ({ id: 'a', width: 100, height: 40, layoutType: WRAP_SQUARE, positionH: { relativeFrom, posOffset }, positionV: { relativeFrom: PARAGRAPH, posOffset: y } })

describe('水平位置（SDK 1.0.1 的连续版式）', () => {
  it('以页边距为准：画的地方比数据多一个页边距，绕排空出来的正好是那里；平台只写这一种', () => {
    const { painted, lines, layout } = open(`\b${words(200)}\r\n`, [square(MARGIN, 80)])
    const image = painted('a')
    expect(image.left - 80, '多出来的是一个页边距').toBeCloseTo(66.67, 1)
    expect(textUnder(lines(), image)).toBe('')
    const [first] = lines().filter(line => line.text !== '')
    expect(Math.min(...(first?.chars ?? []).filter(char => char.left >= image.left).map(char => char.left)) - image.right, '右边贴着字').toBeLessThan(9)
    expect(layout.box('a')).toEqual({ left: image.left, top: image.top, bottom: image.bottom })
    expectAt(layout.place(image, 0), { x: 80, y: image.top })
  })

  it('以页面为准：画的地方与绕排空出来的错开一个页边距（UR-068），读到的是画的地方', () => {
    const { painted, lines, layout } = open(`\b${words(200)}\r\n`, [square(PAGE, 200)])
    const image = painted('a')
    expect(image.left).toBeCloseTo(200 - 66.67, 1)
    expect(textUnder(lines(), image)).not.toBe('')
    expect(layout.box('a')?.left).toBeCloseTo(image.left, 3)
  })

  it('以栏为准：画的地方就是离正文左边的距离', () => {
    const { painted, layout } = open(`\b${words(20)}\r\n`, [square(COLUMN, 90)])
    expect(painted('a').left).toBeCloseTo(90, 3)
    expect(layout.box('a')?.left).toBeCloseTo(90, 3)
  })
})

describe('段落的起点', () => {
  /** 浮动图片竖直偏移 0 时画在哪里，就是引擎认的段落起点 */
  const start = (dataStream: string, images: NonNullable<Parameters<typeof docOf>[1]>) => {
    const { painted, layout, snapshot } = open(dataStream, images)
    const at = snapshot().body?.customBlocks?.find(block => block.blockId === 'a')?.startIndex ?? -1
    return { engine: painted('a').top, ours: layout.paragraphTop(dataStream.indexOf('\r', at)) }
  }

  it.each([
    ['第一段', `\b${words(20)}\r\n`, []],
    ['前面有两段', `${words(100)}\r${words(30, 100)}\r\b${words(20, 200)}\r\n`, []],
    ['紧跟在表格后面', `${words(20)}\r${TABLE}\b${words(20, 200)}\r\n`, [{ id: 'cell', width: 10, height: 10 }]],
    ['单独一段', `${words(20)}\r\b\r${words(20, 200)}\r\n`, []],
    ['前面一段有上下型的图片', `\b${words(20)}\r\b${words(20, 200)}\r\n`, [{ id: 'above', width: 60, height: 90, layoutType: WRAP_TOP_AND_BOTTOM }]],
    ['后面另有四周型的图片，回头重排过', `${words(100)}\r\b${words(20, 200)}\r\b${words(100, 300)}\r\n`, []],
  ] as const)('%s：与引擎排版时用的一样', (_name, dataStream, before) => {
    const images = [...before, square(MARGIN, 0), { id: 'after', width: 60, height: 60, layoutType: WRAP_SQUARE }].slice(0, dataStream.split('\b').length - 1)
    const { engine, ours } = start(dataStream, images)
    expect(ours).toBeCloseTo(engine, 1)
  })

  it('嵌入型的图片读得出位置；单元格里的图片与段落没有', () => {
    const { layout, painted } = open(`${words(100)}\b${words(5, 100)}\r${TABLE}后\r\n`, [{ id: 'a', width: 60, height: 30, layoutType: INLINE }, { id: 'cell', width: 10, height: 10 }])
    const { left, top, bottom } = painted('a')
    expectAt(layout.box('a'), { left, top, bottom })
    expect(layout.box('cell')).toBeUndefined()
    expect(layout.paragraphTop(`${words(106)}\r${TABLE}`.indexOf('格') + 1)).toBeUndefined()
  })
})

describe('画布与重新排版', () => {
  it('拖动之后：画布上的是新的地方，排版结果里还是原来的', () => {
    const { layout, dragTo, painted } = open(`\b${words(100)}\r\n`, [square(MARGIN, 0)])
    const before = painted('a')
    dragTo('a', { left: 250, top: 33 })
    expectAt(layout.drawn('a'), { left: 250, top: 33, bottom: 73 })
    expect(layout.box('a')?.left).toBeCloseTo(before.left, 3)
    expect(layout.drawn('missing')).toBeUndefined()
  })

  it('图片的数据换了才重排；渲染的服务、渲染单元、排版结果不在时没有布局，也不重排', () => {
    const { univer, relaid, snapshot } = open(`\b${words(10)}\r\n`, [square(MARGIN, 0)])
    relayoutChangedImages(univer, UNIT)
    expect(relaid()).toBe(0)
    const { drawings } = snapshot()
    Object.assign(drawings ?? {}, { a: { ...drawings?.a } })
    relayoutChangedImages(univer, UNIT)
    expect(relaid()).toBe(1)
    relayoutChangedImages(univer, UNIT)
    expect(relaid()).toBe(1)
    expect(docImageLayout(univer, 'other')).toBeUndefined()

    const bare = new Univer()
    cleanups.push(() => bare.dispose())
    expect(docImageLayout(bare, UNIT)).toBeUndefined()
    injectorOf(bare).add([IRenderManagerService, { useValue: { getRenderUnitById: () => ({ with: () => ({ getSkeleton: () => undefined }) }) } as never }])
    expect(docImageLayout(bare, UNIT)).toBeUndefined()
    expect(() => relayoutChangedImages(bare, UNIT)).not.toThrow()
  })
})
