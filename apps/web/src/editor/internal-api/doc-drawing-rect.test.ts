// 文字文档里图片与文字在页面上的位置（doc-drawing-rect.ts，M6-P3 S4 spec §5.2、M6-P4 S10 spec §7，测试构建的探针用）。图片的位置用假的渲染
// 单元；文字的位置用真实的排版（testing/doc-layout.test-support.ts）
import { PositionedObjectLayoutType, Univer } from '@univerjs/core'
import { getDrawingShapeKeyByDrawingSearch } from '@univerjs/drawing'
import { IRenderManagerService, Vector2 } from '@univerjs/engine-render'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { canvasStandIn, docOf, openLaidOutDoc, textUnder } from '../testing/doc-layout.test-support.ts'
import { docDrawingRect, docTextIn } from './doc-drawing-rect.ts'

vi.hoisted(() => {
  // jsdom 没有 Path2D：界面包在模块求值时可能创建它。这里不渲染
  globalThis.Path2D ??= class {} as unknown as typeof Path2D
})

const UNIT = 'doc-1'
const DRAWING = 'img-1'

/** 只有给定服务的假 Univer：注入器按标识取 */
function univerWith(services: ReadonlyMap<unknown, unknown>): Univer {
  const injector = { has: (token: unknown) => services.has(token), get: (token: unknown) => services.get(token) }
  return { __getInjector: () => injector } as unknown as Univer
}

/** 场景里的图片对象（场景坐标） */
interface FakeObject {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

interface FakeRender {
  readonly scroll?: { readonly x: number, readonly y: number }
  readonly scale?: number
  readonly canvas?: { readonly left: number, readonly top: number } | null
  readonly objects?: Readonly<Record<string, FakeObject>>
  readonly viewport?: boolean
}

/**
 * 假的渲染服务：这份文档的渲染单元里有场景（按键取对象、取主视口）与引擎（画布）。主视口的 getAbsoluteVector 照 engine-render 的写法
 * 减去滚动、乘上缩放
 */
function renderWith({ scroll = { x: 0, y: 0 }, scale = 1, canvas = { left: 0, top: 0 }, objects = {}, viewport = true }: FakeRender): { getRenderUnitById: (unitId: string) => object | undefined, asked: string[] } {
  const asked: string[] = []
  const unit = {
    scene: {
      getViewport: (key: string) => {
        asked.push(key)
        return viewport ? { getAbsoluteVector: (coord: Vector2) => Vector2.FromArray([(coord.x - scroll.x) * scale, (coord.y - scroll.y) * scale]) } : undefined
      },
      getObject: (key: string) => objects[key],
    },
    engine: {
      getCanvasElement: () => canvas === null ? null : { getBoundingClientRect: () => ({ left: canvas.left, top: canvas.top }) },
    },
  }
  return { asked, getRenderUnitById: unitId => unitId === UNIT ? unit : undefined }
}

/** 这份文档里 drawingId 的对象的键（SDK 建对象用的同一个） */
function keyOf(drawingId: string): string {
  return getDrawingShapeKeyByDrawingSearch({ unitId: UNIT, subUnitId: UNIT, drawingId })
}

describe('图片在页面上的位置', () => {
  it('按 SDK 的键取这份文档的对象（subUnitId 就是文档的 id）：场景坐标经主视口换成画布坐标，再加上画布在页面上的位置', () => {
    const render = renderWith({ canvas: { left: 30, top: 100 }, objects: { [keyOf(DRAWING)]: { left: 200, top: 400, width: 120, height: 80 } } })
    expect(docDrawingRect(univerWith(new Map([[IRenderManagerService, render]])), UNIT, DRAWING)).toEqual({ x: 230, y: 500, width: 120, height: 80 })
    expect(render.asked.every(key => key === 'viewMain')).toBe(true)
  })

  it('减去主视口的滚动、乘上缩放（每次调用时现读）', () => {
    const render = renderWith({ scroll: { x: 10, y: 300 }, scale: 2, canvas: { left: 5, top: 50 }, objects: { [keyOf(DRAWING)]: { left: 200, top: 400, width: 120, height: 80 } } })
    expect(docDrawingRect(univerWith(new Map([[IRenderManagerService, render]])), UNIT, DRAWING)).toEqual({ x: 385, y: 250, width: 240, height: 160 })
  })

  it('没有这张图片的对象、别的文档、没有主视口、没有画布时为 undefined', () => {
    const objects = { [keyOf(DRAWING)]: { left: 0, top: 0, width: 1, height: 1 } }
    expect(docDrawingRect(univerWith(new Map([[IRenderManagerService, renderWith({ objects })]])), UNIT, 'img-2')).toBeUndefined()
    expect(docDrawingRect(univerWith(new Map([[IRenderManagerService, renderWith({ objects })]])), 'other', DRAWING)).toBeUndefined()
    expect(docDrawingRect(univerWith(new Map([[IRenderManagerService, renderWith({ objects, viewport: false })]])), UNIT, DRAWING)).toBeUndefined()
    expect(docDrawingRect(univerWith(new Map([[IRenderManagerService, renderWith({ objects, canvas: null })]])), UNIT, DRAWING)).toBeUndefined()
  })

  it('没有注册渲染的插件：undefined，不抛出', () => {
    const univer = new Univer()
    try {
      expect(docDrawingRect(univer, UNIT, DRAWING)).toBeUndefined()
    }
    finally {
      univer.dispose()
    }
  })
})

describe('页面上的一块里画着的字', () => {
  const words = Array.from({ length: 200 }, (_, index) => String.fromCodePoint(0x4E00 + index)).join('')
  const overlay = { id: DRAWING, width: 100, height: 40, layoutType: PositionedObjectLayoutType.WRAP_NONE, positionH: { relativeFrom: 3, posOffset: 60 }, positionV: { relativeFrom: 1, posOffset: 3 } }

  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => canvasStandIn())
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('浮于文字上方的图片下面的字；换成页面上的坐标，滚动、缩放之后仍是这几个', () => {
    const doc = openLaidOutDoc(docOf(`\b${words}\r\n`, [overlay]))
    try {
      const covered = textUnder(doc.lines(), doc.painted(DRAWING))
      expect(covered, '前提：图片盖着字，不止一行').toMatch(/^[\s\S]{12,}$/)
      const read = (): string | undefined => {
        const rect = docDrawingRect(doc.univer, UNIT, DRAWING)
        return rect && docTextIn(doc.univer, UNIT, rect)
      }
      expect(read()).toBe(covered)
      doc.look({ scroll: { x: 20, y: 35 }, scale: 2 })
      expect(read()).toBe(covered)
    }
    finally {
      doc.dispose()
    }
  })

  it('没有字的地方是空的；占位、段落结尾不算', () => {
    const doc = openLaidOutDoc(docOf('\b甲\r乙\r\n', [overlay]))
    try {
      const everywhere = { x: 0, y: 0, width: 5000, height: 5000 }
      expect(docTextIn(doc.univer, UNIT, everywhere)).toBe('甲乙')
      expect(docTextIn(doc.univer, UNIT, { ...everywhere, y: 4000 })).toBe('')
      expect(docTextIn(doc.univer, 'other', everywhere)).toBeUndefined()
    }
    finally {
      doc.dispose()
    }
  })
})
