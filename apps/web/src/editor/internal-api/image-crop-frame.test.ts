// 裁剪框跟着图片走（image-crop-frame.ts，M6-P6，UR-088、DEF-115）：表格这一边。撤销、重做图片自己的缩放、挪动与旋转时，SDK 照数据重摆图片（update$），
// 裁剪框要还框着图片上的同一块。图片服务、画布上的 Image、控制点与 drawing-ui 的三个控制器（摆放图片、放裁剪范围、裁剪）都是 SDK 真实的；只有写数据的
// 一步是照 sheets-drawing 的 SetDrawingApplyMutation 写的替身。文字文档那一边在 doc-image-crop.test.ts；真实的界面在 E2E
// （specs/editor/image-crop.spec.ts）
import type { IImageData } from '@univerjs/drawing'
import type { ImageCropperObject } from '@univerjs/drawing-ui'
import { DrawingTypeEnum, ICommandService, IConfigService, toDisposable, Univer } from '@univerjs/core'
import { getDrawingShapeKeyByDrawingSearch, IDrawingManagerService, SetDrawingSelectedOperation, UniverDrawingPlugin } from '@univerjs/drawing'
import { CloseImageCropOperation, DrawingRenderService, OpenImageCropOperation, UniverDrawingUIPlugin } from '@univerjs/drawing-ui'
import { Image as DrawingImage, IRenderManagerService, Scene, SceneViewer } from '@univerjs/engine-render'
import { ILayoutService, IMessageService, IShortcutService } from '@univerjs/ui'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { keepCropFrame } from './image-crop-frame.ts'
import { injectorOf } from './injector.ts'

vi.hoisted(() => {
  // jsdom 没有 Path2D：界面包在模块求值时可能创建它。这里不渲染
  globalThis.Path2D ??= class {} as unknown as typeof Path2D
})

const UNIT = 'book-1'
const SHEET = 'sheet-1'
const SEARCH = { unitId: UNIT, subUnitId: SHEET, drawingId: 'a' }
const KEY = getDrawingShapeKeyByDrawingSearch(SEARCH)

type Box = Pick<DrawingImage, 'left' | 'top' | 'width' | 'height'>
interface Crop { readonly left: number, readonly top: number, readonly right: number, readonly bottom: number }
interface Placement extends Box { readonly angle: number }

const opened: { dispose: () => void }[] = []
afterEach(() => {
  for (const item of opened.splice(0))
    item.dispose()
})

const box = ({ left, top, width, height }: Box): Box => ({ left, top, width, height })
/** 同一个地方：转过的图片换算时有舍入 */
const near = ({ left, top, width, height }: Box): Box => ({ left: expect.closeTo(left) as number, top: expect.closeTo(top) as number, width: expect.closeTo(width) as number, height: expect.closeTo(height) as number })

/** 表格里的一张图片画在 (300, 200)、100×80，转过 angle 度，裁剪范围是 srcRect；选中它，打开它的裁剪框 */
function crop({ srcRect = null, angle = 0, keep = true }: { readonly srcRect?: Crop | null, readonly angle?: number, readonly keep?: boolean } = {}) {
  const univer = new Univer()
  univer.registerPlugin(UniverDrawingPlugin)
  const injector = injectorOf(univer)
  const drawings = injector.get(IDrawingManagerService)
  const first: Placement = { left: 300, top: 200, width: 100, height: 80, angle }
  const viewer = new SceneViewer('viewer')
  const scene = new Scene('scene', viewer, { width: 800, height: 600 })
  opened.push(univer, scene, viewer)
  const image = new DrawingImage(KEY, first)
  image.setSrcRect(srcRect)
  scene.addObject(image)
  injector.add([IRenderManagerService, { useValue: { getRenderUnitById: (unitId: string) => unitId === UNIT ? { scene } : null } as never }])
  /** sheets-drawing 1.0.1 的 SetDrawingApplyMutation：数据改了，通知 update$ */
  const write = (transform: Placement, cut: Crop | null): void => {
    drawings.setDrawingData(UNIT, SHEET, { a: { ...SEARCH, drawingType: DrawingTypeEnum.DRAWING_IMAGE, srcRect: cut, transform } } as never)
    drawings.updateNotification([SEARCH])
  }
  write(first, srcRect)
  // 确定裁剪、拖完图片：sheets-drawing-ui 收到之后执行 SetSheetDrawingCommand，写进数据
  drawings.featurePluginUpdate$.subscribe((params) => {
    const { srcRect: cut, transform } = params[0] as IImageData
    write({ ...first, ...transform }, cut as Crop | null)
  })

  // drawing-ui 1.0.1 的三个控制器没有导出：从插件登记的依赖里取。它们用到的界面服务是空的
  const registered: { readonly name: string }[][] = []
  new UniverDrawingUIPlugin({}, { add: (dependency: { readonly name: string }[]) => registered.push(dependency), get: () => undefined } as never, injector.get(IConfigService)).onStarting()
  const commands = injector.get(ICommandService)
  for (const command of [OpenImageCropOperation, CloseImageCropOperation, SetDrawingSelectedOperation].filter(({ id }) => !commands.hasCommand(id)))
    commands.registerCommand(command)
  injector.add([IMessageService, { useValue: { show: vi.fn() } as never }])
  injector.add([IShortcutService, { useValue: { registerShortcut: () => toDisposable(() => {}) } as never }])
  injector.add([ILayoutService, { useValue: { focus: vi.fn() } as never }])
  injector.add([DrawingRenderService, { useValue: { updateImageSource: async () => {} } as never }])
  for (const name of ['DrawingUpdateController', 'ImageUpdateController', 'ImageCropperController']) {
    const [Controller] = registered.find(([item]) => item?.name === name) ?? []
    expect(Controller, `drawing-ui 登记了 ${name}`).toBeDefined()
    opened.push(injector.createInstance(Controller as never))
  }

  scene.getTransformerByCreate().setSelectedControl(image)
  const kept = keep ? keepCropFrame(univer, UNIT, ['refreshTransform$', 'update$']) : toDisposable(() => {})
  const open = (search: object | undefined = SEARCH): unknown => commands.syncExecuteCommand(OpenImageCropOperation.id, search)
  open()
  const frame = scene.getObject(`${KEY}-crop`) as ImageCropperObject
  /** 用户把裁剪框的左边往里拖这么多：右边不动，转过的框沿着它自己的方向 */
  const dragLeftEdge = (by: number): void => {
    const turn = angle * Math.PI / 180
    frame.transformByState({ left: frame.left + by / 2 * (1 + Math.cos(turn)), top: frame.top + by / 2 * Math.sin(turn), width: frame.width - by })
  }
  /** 画布上的一样东西的选中框、把手：真实的控制点，画成一组，与它一样大 */
  const controlsOf = (name: string) => (): Box[] => scene.getAllObjects().filter(({ oKey }) => oKey === `__SpreadsheetTransformer___${name}`).map(box)
  const saved = (): { readonly srcRect: Crop, readonly transform: Placement } => drawings.getDrawingByParam(SEARCH) as never
  return {
    univer,
    drawings,
    scene,
    image,
    frame,
    kept,
    write,
    open,
    dragLeftEdge,
    saved,
    handles: controlsOf(`${KEY}-crop`),
    selection: controlsOf(KEY),
    close: (params?: object) => commands.syncExecuteCommand(CloseImageCropOperation.id, params),
  }
}

const CROPS = [
  ['没有裁剪过', null, 0],
  ['裁掉过左边 20、上边 10', { left: 20, top: 10, right: 0, bottom: 0 }, 0],
  ['裁剪过、转过 30 度', { left: 20, top: 10, right: 0, bottom: 0 }, 30],
] as const
/** 图片自己的几种撤销：宽、高变成几倍，挪多少，再转多少度 */
const UNDONE = [
  ['缩放', 0.5, 0.5, 0, 0, 0],
  ['横竖不同倍数的缩放', 0.5, 2, 0, 0, 0],
  ['挪动', 1, 1, 180, 30, 0],
  ['旋转', 1, 1, 0, 0, 45],
] as const
const UNDONE_CROPS = UNDONE.flatMap(([undone, ...change]) => CROPS.map(([name, srcRect, angle]) => [undone, name, srcRect, angle, change] as const))

describe('表格里裁剪框开着时，撤销图片自己的缩放、挪动与旋转', () => {
  it('前提（不装的时候）：SDK 只重摆图片，裁剪框留在原地，确定之后裁错', () => {
    const { frame, dragLeftEdge, write, close, saved } = crop({ keep: false })
    dragLeftEdge(40)
    const before = box(frame)
    write({ left: 300, top: 200, width: 50, height: 40, angle: 0 }, null)
    expect(box(frame)).toEqual(before)
    close()
    expect(saved().srcRect, '右边、下边裁出了负数：图片外面多出一块空白').toEqual({ left: 40, top: 0, right: -50, bottom: -40 })
  })

  it.each(UNDONE_CROPS)('%s；%s：裁剪框还框着原来的那一块，把手也在那里，图片仍画整张；确定之后正是它', (_undone, _name, srcRect, angle, [x, y, dx, dy, turned]) => {
    const { image, frame, dragLeftEdge, write, handles, close, saved, scene } = crop({ srcRect, angle })
    const whole = box(image)
    expect([whole.width, whole.height], '前提：裁剪时画整张').toEqual(srcRect === null ? [100, 80] : [120, 90])
    dragLeftEdge(40)
    const cut = srcRect === null ? null : { left: srcRect.left * x, top: srcRect.top * y, right: 0, bottom: 0 }
    write({ left: 300 + dx, top: 200 + dy, width: 100 * x, height: 80 * y, angle: angle + turned }, cut)
    const chosen = box(frame)
    expect([chosen.width, chosen.height, frame.angle]).toEqual([60 * x, 80 * y, angle + turned].map(value => expect.closeTo(value) as number))
    expect([image.width, image.height], '图片仍画整张').toEqual([whole.width * x, whole.height * y].map(value => expect.closeTo(value) as number))
    expect(handles()).toEqual([near(chosen)])
    close()
    expect(box(image), '图片就是框里的那一块').toEqual(near(chosen))
    const { left, top, right, bottom } = saved().srcRect
    expect([left, top, right, bottom], '又裁掉左边 40').toEqual([((srcRect?.left ?? 0) + 40) * x, (srcRect?.top ?? 0) * y, 0, 0].map(value => expect.closeTo(value) as number))
    expect(scene.getObject(`${KEY}-crop`)).toBeUndefined()
  })

  it('撤销、重做各一次：裁剪框回到原来的地方', () => {
    const { frame, dragLeftEdge, write, handles } = crop()
    dragLeftEdge(40)
    const before = box(frame)
    write({ left: 240, top: 160, width: 50, height: 40, angle: 0 }, null)
    write({ left: 300, top: 200, width: 100, height: 80, angle: 0 }, null)
    expect(box(frame)).toEqual(near(before))
    expect(handles()).toEqual([near(before)])
  })

  it.each(CROPS)('%s：撤销之后按 Esc，图片与它的选中框在现在该在的地方，裁剪范围也是现在的；之后照常缩放', (_name, srcRect, angle) => {
    const { image, write, close, selection } = crop({ srcRect, angle })
    const cut = srcRect === null ? null : { left: 10, top: 5, right: 0, bottom: 0 }
    write({ left: 480, top: 230, width: 50, height: 40, angle }, cut)
    close({ isCancel: true })
    expect(box(image)).toEqual({ left: 480, top: 230, width: 50, height: 40 })
    expect(image.angle).toBe(angle)
    expect(image.srcRect).toEqual(cut)
    expect(selection()).toEqual([near(box(image))])
    image.transformByState({ width: 100, height: 80 })
    expect(image.srcRect).toEqual(srcRect === null ? null : { left: 20, top: 10, right: 0, bottom: 0 })
  })
})

describe('不该动的时候不动', () => {
  it('没有重摆过就按 Esc：照 SDK 的，回到打开裁剪时画布上的样子（表格的图片可以随单元格缩放，那时画布上的裁剪范围与数据里的不同）', () => {
    const { image, open, close } = crop({ srcRect: { left: 20, top: 10, right: 0, bottom: 0 } })
    close({ isCancel: true })
    image.transformByState({ width: 200 })
    expect(image.srcRect, '前提：画布上的跟着变了').toEqual({ left: 40, top: 10, right: 0, bottom: 0 })
    open()
    close({ isCancel: true })
    expect(box(image)).toEqual({ left: 300, top: 200, width: 200, height: 80 })
    expect(image.srcRect).toEqual({ left: 40, top: 10, right: 0, bottom: 0 })
  })

  it('随单元格变宽（refreshTransform$）：裁剪框也跟着，确定之后正是框里的那一块', () => {
    const { drawings, frame, image, dragLeftEdge, close } = crop({ srcRect: { left: 20, top: 10, right: 0, bottom: 0 } })
    dragLeftEdge(40)
    drawings.refreshTransform([{ ...SEARCH, transform: { left: 300, top: 200, width: 200, height: 80, angle: 0 } }] as never)
    expect([frame.width, frame.height]).toEqual([120, 80].map(value => expect.closeTo(value) as number))
    const chosen = box(frame)
    close()
    expect(box(image)).toEqual(near(chosen))
    expect(image.srcRect).toEqual({ left: expect.closeTo(120) as number, top: expect.closeTo(10) as number, right: expect.closeTo(0) as number, bottom: expect.closeTo(0) as number })
  })

  it('裁完之后照旧：撤销裁剪，图片照数据放，没有留下把手', () => {
    const { image, dragLeftEdge, write, close, handles } = crop()
    dragLeftEdge(40)
    close()
    write({ left: 300, top: 200, width: 100, height: 80, angle: 0 }, null)
    expect(box(image)).toEqual({ left: 300, top: 200, width: 100, height: 80 })
    expect(image.srcRect).toBeNull()
    expect(handles()).toEqual([])
  })

  it('别的文档的裁剪、没有说是哪一张的、撤掉之后：不管', () => {
    const other = crop()
    other.close()
    other.open({ ...SEARCH, unitId: 'other' })
    other.open(undefined)
    other.write({ left: 480, top: 230, width: 100, height: 80, angle: 0 }, null)
    expect(box(other.image)).toEqual({ left: 480, top: 230, width: 100, height: 80 })
    const { frame, kept, write } = crop()
    const before = box(frame)
    kept.dispose()
    write({ left: 480, top: 230, width: 100, height: 80, angle: 0 }, null)
    expect(box(frame)).toEqual(before)
  })

  it('图片的服务不在时（插件没有注册）什么也不做', () => {
    const univer = new Univer()
    opened.push(univer)
    expect(() => keepCropFrame(univer, UNIT, ['update$']).dispose()).not.toThrow()
  })
})
