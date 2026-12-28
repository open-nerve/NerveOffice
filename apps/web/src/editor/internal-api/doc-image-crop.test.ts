// 裁剪过的图片（doc-image-crop.ts，M6-P6，UR-083）：裁剪范围接进改尺寸的那一次变更，用 core 真实的 JSONX 执行与撤销；画布上照数据放回去，用真实的
// 图片服务与 engine-render 真实的 Image，drawing-ui 的监听是照它写的替身。真实的界面在 E2E（specs/doc-editor/image-adjust.spec.ts）
import type { IDocumentData, JSONXActions } from '@univerjs/core'
import { JSONX, TextXActionType, Univer } from '@univerjs/core'
import { getDrawingShapeKeyByDrawingSearch, IDrawingManagerService, UniverDrawingPlugin } from '@univerjs/drawing'
import { Image as DrawingImage, IRenderManagerService } from '@univerjs/engine-render'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { docImageCropOpen, keepDocImageCrops, scaleDocImageCrops } from './doc-image-crop.ts'
import { injectorOf } from './injector.ts'

vi.hoisted(() => {
  // jsdom 没有 Path2D：界面包在模块求值时可能创建它。这里不渲染
  globalThis.Path2D ??= class {} as unknown as typeof Path2D
})

const UNIT = 'doc-1'
const jsonX = JSONX.getInstance()
const compose = (...actions: readonly JSONXActions[]): JSONXActions => actions.reduce<JSONXActions>((all, action) => JSONX.compose(all, action), null)

describe('改尺寸的变更带上裁剪范围', () => {
  /** 三张图片都是 100×80：a 裁掉过左边 20、下边 8，b 没有裁剪过，c 的裁剪范围是 null */
  const crop = { left: 20, top: 0, right: 0, bottom: 8 }
  const data = {
    id: UNIT,
    body: { dataStream: '甲\b\b\b\r\n', customBlocks: [] },
    drawings: Object.fromEntries(([['a', { srcRect: crop }], ['b', {}], ['c', { srcRect: null }]] as const).map(([drawingId, more]) => [drawingId, {
      drawingId,
      docTransform: { size: { width: 100, height: 80 }, angle: 0, positionH: { relativeFrom: 3, posOffset: 5 } },
      ...more,
    }])),
  } as unknown as IDocumentData
  /** 一张图片的尺寸由 100×80 改成这样 */
  const resize = (drawingId: string, width: number, height: number): JSONXActions => jsonX.replaceOp(['drawings', drawingId, 'docTransform', 'size'], { width: 100, height: 80 }, { width, height })
  const apply = (actions: JSONXActions | undefined): IDocumentData => JSONX.apply(structuredClone(data), actions ?? null) as unknown as IDocumentData
  const cropOf = ({ drawings }: IDocumentData, drawingId = 'a'): unknown => (drawings?.[drawingId] as { readonly srcRect?: unknown } | undefined)?.srcRect

  it('横竖各按自己的倍数：宽变 1.6 倍、高变一半；撤销一次，尺寸与裁剪范围一起回去', () => {
    const actions = scaleDocImageCrops(data.drawings, resize('a', 160, 40))
    const after = apply(actions)
    expect(cropOf(after)).toEqual({ left: 32, top: 0, right: 0, bottom: 4 })
    expect(after.drawings?.a?.docTransform.size).toEqual({ width: 160, height: 40 })
    expect(JSONX.apply(after, JSONX.invertWithDoc(actions ?? null, data))).toEqual(data)
  })

  it('同一次变更里的其余几样照旧：正文、位置与角度、没有裁剪过的图片', () => {
    const actions = scaleDocImageCrops(data.drawings, compose(
      jsonX.editOp([{ t: TextXActionType.RETAIN, len: 1 }, { t: TextXActionType.INSERT, len: 1, body: { dataStream: '乙' } }], ['body']),
      jsonX.replaceOp(['drawings', 'a', 'docTransform', 'positionH'], { relativeFrom: 3, posOffset: 5 }, { relativeFrom: 3, posOffset: 9 }),
      jsonX.replaceOp(['drawings', 'a', 'docTransform', 'angle'], 0, 30),
      resize('a', 50, 40),
      resize('b', 50, 40),
    ))
    const after = apply(actions)
    expect(after.body?.dataStream).toBe('甲乙\b\b\b\r\n')
    expect(after.drawings?.a).toMatchObject({ srcRect: { left: 10, top: 0, right: 0, bottom: 4 }, docTransform: { size: { width: 50, height: 40 }, angle: 30, positionH: { posOffset: 9 } } })
    expect(after.drawings?.b).toEqual({ ...data.drawings?.b, docTransform: { ...data.drawings?.b?.docTransform, size: { width: 50, height: 40 } } })
  })

  it.each([
    ['同一次里已经写了裁剪范围（裁剪、撤销与重做）', compose(resize('a', 60, 40), jsonX.replaceOp(['drawings', 'a', 'srcRect'], crop, { left: 60, top: 0, right: 0, bottom: 8 }))],
    ['没有裁剪过', compose(resize('b', 50, 40), resize('c', 50, 40))],
    ['只改位置、角度', jsonX.replaceOp(['drawings', 'a', 'docTransform', 'angle'], 0, 30)],
    ['只改正文', jsonX.editOp([{ t: TextXActionType.DELETE, len: 1 }], ['body'])],
    ['删掉图片', jsonX.removeOp(['drawings', 'a'], data.drawings?.a)],
    ['插入图片', jsonX.insertOp(['drawings', 'new'], { srcRect: crop, docTransform: { size: { width: 10, height: 10 } } })],
    ['什么也没有改', null],
  ] as const)('%s：不动', (_name, actions) => {
    expect(scaleDocImageCrops(data.drawings, actions)).toBeUndefined()
  })
})

describe('画布上的裁剪范围照数据', () => {
  const univers: Univer[] = []

  afterEach(() => {
    for (const univer of univers.splice(0))
      univer.dispose()
  })

  const sized = (width: number, height: number) => ({ left: 0, top: 0, width, height, angle: 0 })

  /** 一张裁掉过左边 20 的图片，数据里插入时记下的尺寸是 48×32；画布上现在画着 100×80 */
  function open(srcRect: object | null = { left: 20, top: 0, right: 0, bottom: 0 }) {
    const univer = new Univer()
    univers.push(univer)
    univer.registerPlugin(UniverDrawingPlugin)
    const injector = injectorOf(univer)
    const drawings = injector.get(IDrawingManagerService)
    const search = { unitId: UNIT, subUnitId: UNIT, drawingId: 'a' }
    const key = getDrawingShapeKeyByDrawingSearch(search)
    const image = new DrawingImage(key, sized(100, 80))
    image.setSrcRect(srcRect)
    const objects = new Map<string, unknown>([[key, image]])
    injector.add([IRenderManagerService, { useValue: { getRenderUnitById: (unitId: string) => unitId === UNIT ? { scene: { getObject: (name: string) => objects.get(name) ?? null } } : null } as never }])
    drawings.setDrawingData(UNIT, UNIT, { a: { ...search, drawingType: 0, srcRect, transform: sized(48, 32) } } as never)
    // drawing-ui 1.0.1 的 DrawingUpdateController：照给的位置与尺寸摆放图片
    drawings.refreshTransform$.subscribe(() => image.transformByState(drawings.getDrawingByParam(search)?.transform as never))
    const place = (width: number, height: number): void => drawings.refreshTransform([{ ...search, transform: sized(width, height) }] as never)
    return { univer, drawings, image, objects, key, place, search }
  }

  it('前提：SDK 自己的 Image 按前后尺寸之比缩一次裁剪范围，先摆成插入时的尺寸、放上数据里的、再摆成排版的尺寸就不对了', () => {
    const { image, place } = open()
    image.transformByState(sized(48, 32))
    image.setSrcRect({ left: 20, top: 0, right: 0, bottom: 0 })
    place(100, 80)
    expect(image.srcRect?.left).toBeCloseTo(20 * 100 / 48)
  })

  it('每次摆好之后，裁剪范围是数据里的那一份', () => {
    const { univer, image, place } = open()
    keepDocImageCrops(univer, UNIT)
    image.transformByState(sized(48, 32))
    image.setSrcRect({ left: 20, top: 0, right: 0, bottom: 0 })
    place(100, 80)
    expect(image.srcRect).toEqual({ left: 20, top: 0, right: 0, bottom: 0 })
    expect([image.width, image.height]).toEqual([100, 80])
  })

  it('没有裁剪过的图片：不加裁剪范围', () => {
    const { univer, image, place } = open(null)
    keepDocImageCrops(univer, UNIT)
    place(100, 80)
    expect(image.srcRect).toBeNull()
  })

  it('撤掉之后不再管；别的文档的、画布上没有的都不出错', () => {
    const { univer, drawings, image, objects, key, place, search } = open()
    const kept = keepDocImageCrops(univer, UNIT)
    expect(() => drawings.refreshTransform([{ ...search, unitId: 'other', transform: sized(100, 80) }] as never)).not.toThrow()
    objects.delete(key)
    expect(() => place(100, 80)).not.toThrow()
    objects.set(key, image)
    kept.dispose()
    image.setSrcRect({ left: 40, top: 0, right: 0, bottom: 0 })
    place(50, 40)
    expect(image.srcRect?.left).toBe(20)
  })

  it('图片的服务不在时（插件没有注册）什么也不做', () => {
    const univer = new Univer()
    univers.push(univer)
    expect(() => keepDocImageCrops(univer, UNIT).dispose()).not.toThrow()
    expect(docImageCropOpen(univer, UNIT, ['a'])).toBe(false)
  })

  it('裁剪框开着没有：看画布上有没有这张图片的裁剪框', () => {
    const { univer, objects, key } = open()
    expect(docImageCropOpen(univer, UNIT, ['a'])).toBe(false)
    objects.set(`${key}-crop`, {})
    expect(docImageCropOpen(univer, UNIT, ['b', 'a'])).toBe(true)
    expect(docImageCropOpen(univer, UNIT, ['b'])).toBe(false)
    expect(docImageCropOpen(univer, 'other', ['a'])).toBe(false)
  })
})
