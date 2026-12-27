// 一排嵌入型的图片折行（engine-render 1.0.1 的 _mergeAdjacentCustomBlockShapedTexts；UR-067，平台补丁 patches/@univerjs__engine-render@1.0.1.patch，
// 散列在 patches/univer-images.json；M6-P4 S7）：SDK 把挨着的图片占位并成一组，一组排在一行的开头时不看放不放得下，几张图片就一直排到
// 页面外面去。补丁让一组里最多只有一张占宽度的图片；浮动图片的占位不占宽度，照旧与旁边的嵌入型图片在一组。
// 真实的排版，画布是替身（testing/doc-layout.test-support.ts）
import type { SampleImage } from '../testing/doc-layout.test-support.ts'
import { PositionedObjectLayoutType } from '@univerjs/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { canvasStandIn, docOf, openLaidOutDoc } from '../testing/doc-layout.test-support.ts'

vi.hoisted(() => {
  // jsdom 没有 Path2D：界面包在模块求值时可能创建它。这里不渲染
  globalThis.Path2D ??= class {} as unknown as typeof Path2D
})

/** 正文的宽 */
const WIDTH = 660
const cleanups: (() => void)[] = []

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => canvasStandIn())
})

afterEach(() => {
  for (const cleanup of cleanups.splice(0))
    cleanup()
  vi.restoreAllMocks()
})

/** 排好版，交回各张图片：[左, 在第几行（按上边的先后数，从 0 起）]，与放得下的核对 */
function rows(dataStream: string, images: readonly SampleImage[]) {
  const doc = openLaidOutDoc(docOf(dataStream, images))
  cleanups.push(doc.dispose)
  const boxes = images.filter(image => image.layoutType === undefined).map(({ id }) => doc.painted(id))
  const bottoms = [...new Set(boxes.map(box => Math.round(box.bottom)))].toSorted((a, b) => a - b)
  return { boxes, placed: boxes.map(box => [Math.round(box.left), bottoms.indexOf(Math.round(box.bottom))]), lines: doc.lines() }
}

const image = (id: string, width: number, height = 40): SampleImage => ({ id, width, height })
const text = (count: number): string => '字'.repeat(count)

describe('一排嵌入型的图片（UR-067）', () => {
  it('放不下的折到下一行，都在正文的宽度里', () => {
    const { placed, boxes } = rows('\b\b\b\r\n', [image('a', 400), image('b', 400), image('c', 400)])
    expect(placed).toEqual([[0, 0], [0, 1], [0, 2]])
    expect(boxes.every(box => box.right <= WIDTH)).toBe(true)
  })

  it('放得下的排在一行，再来一张才折', () => {
    expect(rows('\b\b\b\r\n', [image('a', 300), image('b', 300), image('c', 300)]).placed).toEqual([[0, 0], [300, 0], [0, 1]])
  })

  it('接在字后面：这一行放不下的到下一行，后面的字接着最后一张', () => {
    const { placed, lines } = rows(`${text(10)}\b\b${text(3)}\r\n`, [image('a', 400), image('b', 400)])
    expect(placed).toEqual([[80, 0], [0, 1]])
    expect(lines.map(line => line.text).filter(line => line !== '')).toEqual([text(10), text(3)])
    expect(Math.round(lines.at(-1)?.chars.find(({ char }) => char === '字')?.left ?? 0), '字在第二张后面').toBe(400)
  })

  it('比正文还宽的一张自己一行，后面的照常往下排', () => {
    expect(rows('\b\b\b\r\n', [image('a', 800), image('b', 100), image('c', 100)]).placed).toEqual([[0, 0], [0, 1], [100, 1]])
  })

  it('每一行按自己的图片定高', () => {
    const { boxes } = rows('\b\b\r\n', [image('a', 400, 100), image('b', 400, 300)])
    expect(boxes.map(box => Math.round(box.bottom - box.top))).toEqual([100, 300])
    expect((boxes[1]?.top ?? 0) - (boxes[0]?.bottom ?? 0), '两行之间没有空出一大截').toBeLessThan(40)
  })

  it.each([['四周型', PositionedObjectLayoutType.WRAP_SQUARE], ['浮于文字上方', PositionedObjectLayoutType.WRAP_NONE]])('夹着%s的占位：嵌入型的照样折行', (_name, layoutType) => {
    // 浮动的一张画在这几行的下面，不占它们的地方
    const float = { id: 'float', width: 60, height: 40, layoutType, positionH: { relativeFrom: 3, posOffset: 0 }, positionV: { relativeFrom: 1, posOffset: 900 } }
    expect(rows('\b\b\b\b\r\n', [float, image('a', 400), { ...float, id: 'other' }, image('b', 400)]).placed).toEqual([[0, 0], [0, 1]])
  })
})
