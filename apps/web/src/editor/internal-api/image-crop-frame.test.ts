// 裁剪框跟着图片走（image-crop-frame.ts，M6-P6，UR-088、DEF-115）：表格这一边。撤销、重做图片自己的缩放、挪动与旋转时，SDK 照数据重摆图片（update$），
// 裁剪框要还框着图片上的同一块；裁剪框开着时拖图片自己，只在画面上挪，数据等确定时一次写对。图片服务、画布上的 Image、控制点与 drawing-ui 的三个控制器
// （摆放图片、放裁剪范围、裁剪）都是 SDK 真实的；写数据的命令只有 id 是真实的，改数据的一步是照 sheets-drawing 写的替身，改了哪几张由真实的图片服务算。
// 文字文档那一边在 doc-image-crop.test.ts；真实的界面在 E2E（specs/editor/image-crop.spec.ts）
import type { IImageData } from '@univerjs/drawing'
import type { ImageCropperObject } from '@univerjs/drawing-ui'
import type { BaseObject, IPointerEvent } from '@univerjs/engine-render'
import { CommandType, DrawingTypeEnum, ICommandService, IConfigService, toDisposable, Univer } from '@univerjs/core'
import { getDrawingShapeKeyByDrawingSearch, IDrawingManagerService, SetDrawingSelectedOperation, UniverDrawingPlugin } from '@univerjs/drawing'
import { AutoImageCropOperation, CloseImageCropOperation, DrawingRenderService, OpenImageCropOperation, UniverDrawingUIPlugin } from '@univerjs/drawing-ui'
import { Image as DrawingImage, Group, IRenderManagerService, Scene, SceneViewer } from '@univerjs/engine-render'
import { SetSheetDrawingCommand } from '@univerjs/sheets-drawing'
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
const OTHER_KEY = getDrawingShapeKeyByDrawingSearch({ ...SEARCH, drawingId: 'b' })

type Box = Pick<DrawingImage, 'left' | 'top' | 'width' | 'height'>
interface Crop { readonly left: number, readonly top: number, readonly right: number, readonly bottom: number }
interface Flips { readonly flipX?: boolean, readonly flipY?: boolean }
interface Placement extends Box, Flips { readonly angle: number }
/** 改一张图片：给了哪几样改哪几样 */
type Edit = Pick<IImageData, 'drawingId'> & Partial<IImageData>

const opened: { dispose: () => void }[] = []
afterEach(() => {
  for (const item of opened.splice(0))
    item.dispose()
})

const box = ({ left, top, width, height }: Box): Box => ({ left, top, width, height })
/** 同一个地方：转过的图片换算时有舍入 */
const near = ({ left, top, width, height }: Box): Box => ({ left: expect.closeTo(left) as number, top: expect.closeTo(top) as number, width: expect.closeTo(width) as number, height: expect.closeTo(height) as number })
const closely = (values: readonly number[]): number[] => values.map(value => expect.closeTo(value) as number)
const sides = ({ left, top, right, bottom }: Crop): number[] => [left, top, right, bottom]
/** 鼠标事件：控制点只看它在画布上的位置，和有没有按着 Ctrl */
const pointer = (x: number, y: number): IPointerEvent => ({ offsetX: x, offsetY: y, button: 0, ctrlKey: false }) as unknown as IPointerEvent

/** 表格里的一张图片画在 at（没有写就是 (300, 200)）、100×80，转过 angle 度，可以翻转过，裁剪范围是 srcRect；选中它，打开它的裁剪框 */
function crop({ srcRect = null, angle = 0, keep = true, at = { left: 300, top: 200 }, ...flips }: Flips & { readonly srcRect?: Crop | null, readonly angle?: number, readonly keep?: boolean, readonly at?: Pick<Box, 'left' | 'top'> } = {}) {
  const univer = new Univer()
  univer.registerPlugin(UniverDrawingPlugin)
  const injector = injectorOf(univer)
  const drawings = injector.get(IDrawingManagerService)
  const first: Placement = { ...at, width: 100, height: 80, angle, ...flips }
  const viewer = new SceneViewer('viewer')
  const scene = new Scene('scene', viewer, { width: 800, height: 600 })
  opened.push(univer, scene, viewer)
  // 控制点从引擎找最上面的画布、收住鼠标、换光标：这里不渲染，没有引擎
  vi.spyOn(scene, 'getEngine').mockReturnValue({ activeScene: scene, setCapture: () => {}, setCanvasCursor: () => {} } as never)
  const image = new DrawingImage(KEY, first)
  image.setSrcRect(srcRect)
  scene.addObject(image)
  // 另有一张没有裁剪过的，在它的右边
  const other = new DrawingImage(OTHER_KEY, { ...first, left: 500, angle: 0 })
  scene.addObject(other)
  injector.add([IRenderManagerService, { useValue: { getRenderUnitById: (unitId: string) => unitId === UNIT ? { scene } : null } as never }])
  /** sheets-drawing 1.0.1 的 SetSheetDrawingCommand 与 SetDrawingApplyMutation：算出真的改了哪几张，写进去，update$ 只通知这几张 */
  const change = (edits: readonly Edit[]): void => {
    const now = drawings.getDrawingData(UNIT, SHEET)
    const next = edits.map(({ transform, ...rest }) => ({ ...SEARCH, ...rest, transform: { ...now[rest.drawingId]?.transform, ...transform } }))
    const { redo, objects } = drawings.getBatchUpdateOp(next as never) as { readonly redo: unknown, readonly objects: (typeof SEARCH)[] }
    drawings.applyJson1(UNIT, SHEET, redo)
    drawings.updateNotification(objects)
  }
  const write = (transform: Placement, cut: Crop | null): void => change([{ ...SEARCH, srcRect: cut, transform }])
  const common = { unitId: UNIT, subUnitId: SHEET, drawingType: DrawingTypeEnum.DRAWING_IMAGE }
  drawings.setDrawingData(UNIT, SHEET, {
    a: { ...common, drawingId: 'a', srcRect, transform: first },
    b: { ...common, drawingId: 'b', srcRect: null, transform: { ...first, left: 500, angle: 0 } },
  } as never)

  // drawing-ui 1.0.1 的三个控制器没有导出：从插件登记的依赖里取。它们用到的界面服务是空的
  const registered: { readonly name: string }[][] = []
  new UniverDrawingUIPlugin({}, { add: (dependency: { readonly name: string }[]) => registered.push(dependency), get: () => undefined } as never, injector.get(IConfigService)).onStarting()
  const commands = injector.get(ICommandService)
  for (const command of [OpenImageCropOperation, CloseImageCropOperation, AutoImageCropOperation, SetDrawingSelectedOperation].filter(({ id }) => !commands.hasCommand(id)))
    commands.registerCommand(command)
  injector.add([IMessageService, { useValue: { show: vi.fn() } as never }])
  injector.add([IShortcutService, { useValue: { registerShortcut: () => toDisposable(() => {}) } as never }])
  injector.add([ILayoutService, { useValue: { focus: vi.fn() } as never }])
  injector.add([DrawingRenderService, { useValue: { updateImageSource: async () => {} } as never }])
  const start = (name: string): void => {
    const [Controller] = registered.find(([item]) => item?.name === name) ?? []
    expect(Controller, `drawing-ui 登记了 ${name}`).toBeDefined()
    opened.push(injector.createInstance(Controller as never))
  }
  start('DrawingUpdateController')
  // 画布上第一次有图片时，它才开始听控制点：拖完从画布上读位置、尺寸与裁剪范围，通知写数据
  drawings.addNotification([SEARCH])
  start('ImageUpdateController')
  start('ImageCropperController')
  /** 执行过的写数据的命令，每次改了哪几张 */
  const writes: string[][] = []
  commands.registerCommand({ id: SetSheetDrawingCommand.id, type: CommandType.COMMAND, handler: (_accessor, params) => {
    const { drawings: edits } = params as { readonly drawings: readonly Edit[] }
    writes.push(edits.map(({ drawingId }) => drawingId))
    change(edits)
    return true
  } })
  // sheets-drawing-ui 1.0.1：确定裁剪、拖完图片、在侧栏里改了，drawing-ui 通知，它执行 SetSheetDrawingCommand
  drawings.featurePluginUpdate$.subscribe((params) => {
    void commands.executeCommand(SetSheetDrawingCommand.id, { unitId: UNIT, drawings: params })
  })

  const transformer = scene.getTransformerByCreate()
  for (const shape of [image, other])
    scene.attachTransformerTo(shape)
  transformer.setSelectedControl(image)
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
  const saved = (drawingId = 'a'): { readonly srcRect: Crop, readonly transform: Placement } => {
    const { srcRect: cut, transform } = drawings.getDrawingByParam({ ...SEARCH, drawingId }) as IImageData
    return { srcRect: cut, transform } as never
  }
  /** 在画布上的一样东西上按下，挪这么多；交回松开 */
  const press = (target: BaseObject, dx: number, dy: number, [x, y] = [380, 240]): () => void => {
    target.onPointerDown$.emitEvent(pointer(x, y))
    scene.onPointerMove$.emitEvent(pointer(x + dx / 2, y + dy / 2))
    scene.onPointerMove$.emitEvent(pointer(x + dx, y + dy))
    return () => {
      scene.onPointerUp$.emitEvent(pointer(x + dx, y + dy))
    }
  }
  /** 图片自己的一个把手 */
  const handleOf = (name: 'ResizeRB' | 'Rotate'): BaseObject => {
    const [handle] = scene.getAllObjects().flatMap(item => item instanceof Group && item.oKey === `__SpreadsheetTransformer___${KEY}` ? item.getObjects() : []).filter(({ oKey }) => oKey.startsWith(`__SpreadsheetTransformer${name}__`))
    if (handle === undefined)
      throw new Error(`图片没有把手 ${name}`)
    return handle
  }
  return {
    univer,
    other,
    writes,
    transformer,
    press,
    /** 在框里按住图片，挪这么多 */
    dragImage: (dx: number, dy: number) => press(image, dx, dy)(),
    /** 抓住图片自己右下角的把手 */
    scaleImage: (dx: number, dy: number) => press(handleOf('ResizeRB'), dx, dy)(),
    /** 抓住图片自己下面的把手，顺时针转过 90 度 */
    turnImage: () => {
      const [x, y] = [image.left + image.width / 2, image.top + image.height / 2]
      press(handleOf('Rotate'), -80, -80, [x, y + 80])()
    },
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
    /** 选一个比例：SDK 先确定开着的裁剪框，再照整张从中间框出这个比例的一块 */
    cropToSquare: () => {
      drawings.focusDrawing([SEARCH])
      return commands.syncExecuteCommand(AutoImageCropOperation.id, { cropType: '1' })
    },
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
    expect(sides(saved().srcRect), '又裁掉左边 40').toEqual([((srcRect?.left ?? 0) + 40) * x, (srcRect?.top ?? 0) * y, 0, 0].map(value => expect.closeTo(value) as number))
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

describe('别处的行列一变，图片的位置、尺寸当即写进数据，SDK 只通知重摆（refreshTransform$）', () => {
  const AT = { left: 300, top: 200, width: 100, height: 80, angle: 0 }
  const CUT = { left: 20, top: 10, right: 0, bottom: 0 }
  /** sheets-drawing 1.0.1 只写位置与尺寸，裁剪范围由 sheet-image-crop.ts 写：没有给的不变 */
  const place = ({ drawings }: ReturnType<typeof crop>, transform: Placement, srcRect: Crop | null = CUT): void => {
    Object.assign(drawings.getDrawingByParam(SEARCH) ?? {}, { srcRect })
    drawings.refreshTransform([{ ...SEARCH, transform }] as never)
  }

  it('随单元格变宽：裁剪框也跟着，确定之后正是框里的那一块', () => {
    const opened = crop({ srcRect: CUT })
    const { frame, image, dragLeftEdge, close } = opened
    dragLeftEdge(40)
    place(opened, { ...AT, width: 200 }, { ...CUT, left: 40 })
    expect([frame.width, frame.height]).toEqual(closely([120, 80]))
    const chosen = box(frame)
    close()
    expect(box(image)).toEqual(near(chosen))
    expect(sides(image.srcRect as Crop)).toEqual(closely([120, 10, 0, 0]))
  })

  it('选了 1:1，这时自动行高才到：整张与裁剪框一起往下挪，都没有变形；回车写进去的正是框里的那一块', () => {
    const opened = crop({ srcRect: CUT })
    const { image, scene, cropToSquare, close, saved } = opened
    cropToSquare()
    const frame = scene.getObject(`${KEY}-crop`) as ImageCropperObject
    const [whole, chosen] = [box(image), box(frame)]
    expect([whole.width, whole.height, chosen.width, chosen.height], '前提：整张 120×90，框是正方形').toEqual(closely([120, 90, 90, 90]))
    place(opened, { ...AT, top: 230 })
    expect(box(image)).toEqual(near({ ...whole, top: whole.top + 30 }))
    expect(box(frame)).toEqual(near({ ...chosen, top: chosen.top + 30 }))
    close()
    expect(box(saved().transform)).toEqual(near({ ...chosen, top: chosen.top + 30 }))
    expect(sides(saved().srcRect)).toEqual(closely([15, 0, 15, 0]))
  })

  it.each([
    ['横跨的列隐藏了', { width: 0 }],
    ['横跨的行隐藏了', { height: 0 }],
  ])('%s，再显示出来：画布上的裁剪范围还是数据里的，接着挪一下写进去的也是', (_name, hidden) => {
    const opened = crop({ srcRect: CUT })
    const { image, close, dragImage, saved } = opened
    close({ isCancel: true })
    place(opened, { ...AT, ...hidden })
    place(opened, AT)
    expect(sides(image.srcRect as Crop)).toEqual(sides(CUT))
    dragImage(20, 0)
    expect([box(saved().transform), sides(saved().srcRect)]).toEqual([{ left: 320, top: 200, width: 100, height: 80 }, sides(CUT)])
  })

  // 快捷键撤销“取消隐藏”就会这样
  it.each([
    ['没有裁剪过', null],
    ['裁剪过', CUT],
  ])('裁剪框开着时横跨的列隐藏了（%s）：图片看不见了，裁剪框收起来，一样也不写；再显示出来还是原来的样子，照常裁剪', (_name, srcRect) => {
    const opened = crop({ srcRect })
    const { image, scene, dragLeftEdge, open, close, saved, writes } = opened
    dragLeftEdge(40)
    place(opened, { ...AT, width: 0 }, srcRect)
    expect(scene.getObject(`${KEY}-crop`)).toBeUndefined()
    expect(writes).toEqual([])
    place(opened, AT, srcRect)
    expect([box(image), image.srcRect]).toEqual([{ left: 300, top: 200, width: 100, height: 80 }, srcRect])
    open()
    const frame = scene.getObject(`${KEY}-crop`) as ImageCropperObject
    frame.transformByState({ left: frame.left + 40, width: frame.width - 40 })
    close()
    expect([box(saved().transform), sides(saved().srcRect)]).toEqual([{ left: 340, top: 200, width: 60, height: 80 }, [(srcRect?.left ?? 0) + 40, srcRect?.top ?? 0, 0, 0]])
  })
})

describe('裁剪框开着时拖图片自己', () => {
  it('前提（不装的时候）：SDK 一松手就把整张的位置与尺寸写进数据', () => {
    const { dragImage, saved, writes } = crop({ srcRect: { left: 20, top: 10, right: 0, bottom: 0 }, keep: false })
    dragImage(20, 0)
    expect(writes).toEqual([['a']])
    expect(saved().transform).toEqual({ left: 300, top: 190, width: 120, height: 90, angle: 0 })
  })

  it.each(CROPS)('%s：在框里按住图片挪，裁剪框留在原地，数据一样也不动；确定之后正是框里的那一块，图片没有变形，只写一次', (_name, srcRect, angle) => {
    const { image, frame, dragLeftEdge, dragImage, handles, saved, writes, close } = crop({ srcRect, angle })
    const [before, whole] = [saved(), box(image)]
    dragLeftEdge(40)
    const [chosen, held] = [box(frame), handles()]
    dragImage(20, 0)
    expect(box(image), '图片在框底下挪了').toEqual({ ...whole, left: whole.left + 20 })
    expect([box(frame), handles(), saved(), writes]).toEqual([chosen, held, before, []])
    close()
    expect(writes).toEqual([['a']])
    expect(box(image)).toEqual(near(chosen))
    expect(saved().transform).toEqual({ ...near(chosen), angle })
    // 图片往右挪了 20：在它自己的方向上是 along、across
    const [along, across] = [20 * Math.cos(angle * Math.PI / 180), -20 * Math.sin(angle * Math.PI / 180)]
    expect(sides(saved().srcRect)).toEqual(closely([(srcRect?.left ?? 0) + 40 - along, (srcRect?.top ?? 0) - across, along, across]))
  })

  it.each(CROPS)('%s：拖图片自己右下角的把手，裁剪框留在原地；确定之后整张横竖都大了同样多，没有变形', (_name, srcRect, angle) => {
    const { image, frame, dragLeftEdge, scaleImage, saved, writes, close } = crop({ srcRect, angle })
    const [before, whole] = [saved(), box(image)]
    dragLeftEdge(40)
    const chosen = box(frame)
    scaleImage(40, 40)
    const scaled = box(image)
    expect(scaled.width / whole.width, '前提：图片大了').toBeGreaterThan(1.2)
    expect(scaled.height / whole.height, '前提：横竖一样').toBeCloseTo(scaled.width / whole.width, 1)
    expect([box(frame), saved(), writes]).toEqual([chosen, before, []])
    close()
    expect(writes).toEqual([['a']])
    expect(box(image)).toEqual(near(chosen))
    const { srcRect: { left, top, right, bottom }, transform: { width, height } } = saved()
    expect([left + width + right, top + height + bottom], '整张').toEqual(closely([scaled.width, scaled.height]))
  })

  it.each(CROPS)('%s：转图片自己，当即只写角度；裁剪框跟着转，还框着原来的那一块，确定之后正是它', (_name, srcRect, angle) => {
    const { image, frame, dragLeftEdge, turnImage, handles, saved, writes, close } = crop({ srcRect, angle })
    const before = saved()
    dragLeftEdge(40)
    turnImage()
    expect(writes).toEqual([['a']])
    expect(saved()).toEqual({ ...before, transform: { ...before.transform, angle: angle + 90 } })
    expect([frame.width, frame.height, frame.angle, image.angle]).toEqual(closely([60, 80, angle + 90, angle + 90]))
    const chosen = box(frame)
    expect(handles()).toEqual([near(chosen)])
    close()
    expect(box(image)).toEqual(near(chosen))
    expect(sides(saved().srcRect), '又裁掉左边 40').toEqual(closely([(srcRect?.left ?? 0) + 40, srcRect?.top ?? 0, 0, 0]))
  })

  it.each(CROPS)('%s：放大过、挪过再转图片自己，放大和挪动都还在；框着的还是画面上看到的那一块，没有变形', (_name, srcRect, angle) => {
    const { image, frame, dragLeftEdge, dragImage, scaleImage, turnImage, saved, close } = crop({ srcRect, angle })
    dragLeftEdge(40)
    scaleImage(40, 40)
    dragImage(20, 0)
    const [scaled, chosen] = [box(image), box(frame)]
    // 裁剪框的中心离整张的中心多远，在图片自己的方向上量
    const offset = (degrees: number): readonly [number, number] => {
      const [dx, dy] = [frame.left + frame.width / 2 - image.left - image.width / 2, frame.top + frame.height / 2 - image.top - image.height / 2]
      const [sin, cos] = [Math.sin(-degrees * Math.PI / 180), Math.cos(-degrees * Math.PI / 180)]
      return [dx * cos - dy * sin, dx * sin + dy * cos]
    }
    const seen = offset(angle)
    turnImage()
    expect([image.width, image.height, frame.width, frame.height]).toEqual(closely([scaled.width, scaled.height, chosen.width, chosen.height]))
    expect([image.angle, frame.angle]).toEqual(closely([angle + 90, angle + 90]))
    expect(offset(angle + 90)).toEqual(closely(seen))
    close()
    const { srcRect: { left, top, right, bottom }, transform: { width, height } } = saved()
    expect([width, height, left + width + right, top + height + bottom]).toEqual(closely([chosen.width, chosen.height, scaled.width, scaled.height]))
  })

  it.each(CROPS)('%s：挪过、放大过再按 Esc，图片回到打开裁剪之前的样子，一次也没有写', (_name, srcRect, angle) => {
    const { image, dragImage, scaleImage, saved, writes, close } = crop({ srcRect, angle })
    const before = saved()
    dragImage(20, 0)
    scaleImage(40, 40)
    close({ isCancel: true })
    expect([box(image), image.angle, image.srcRect]).toEqual([{ left: 300, top: 200, width: 100, height: 80 }, angle, srcRect])
    expect([saved(), writes]).toEqual([before, []])
  })

  it('挪过之后撤销图片自己的缩放：框着的还是画面上看到的那一块', () => {
    const { dragLeftEdge, dragImage, write, saved, close } = crop({ srcRect: { left: 20, top: 10, right: 0, bottom: 0 } })
    dragLeftEdge(40)
    dragImage(20, 0)
    write({ left: 300, top: 200, width: 50, height: 40, angle: 0 }, { left: 10, top: 5, right: 0, bottom: 0 })
    close()
    expect(sides(saved().srcRect), '框住的从整张的左边 40 起，右边少 20；缩到一半').toEqual(closely([20, 5, 10, 0]))
  })

  it('挪过之后撤销图片自己更早的一次挪动：图片与裁剪框一起挪同样多，刚才挪的那一段还在', () => {
    const { image, frame, dragLeftEdge, dragImage, write, saved, close } = crop({ srcRect: { left: 20, top: 10, right: 0, bottom: 0 } })
    dragLeftEdge(40)
    dragImage(20, 0)
    const [seen, chosen] = [box(image), box(frame)]
    write({ left: 480, top: 230, width: 100, height: 80, angle: 0 }, { left: 20, top: 10, right: 0, bottom: 0 })
    expect([box(image), box(frame)]).toEqual([near({ ...seen, left: seen.left + 180, top: seen.top + 30 }), near({ ...chosen, left: chosen.left + 180, top: chosen.top + 30 })])
    close()
    expect(box(saved().transform)).toEqual(near({ ...chosen, left: chosen.left + 180, top: chosen.top + 30 }))
  })

  it('连同另一张一起挪：另一张照常写，正在裁剪的这张不写', () => {
    const { transformer, other, dragImage, saved, writes } = crop()
    const before = saved()
    transformer.setSelectedControl(other)
    dragImage(20, 0)
    expect(writes).toEqual([['b']])
    expect([saved(), saved('b').transform]).toEqual([before, { left: 520, top: 200, width: 100, height: 80, angle: 0 }])
  })

  it('按着图片没有松开就按回车：照写；之后松开，不改刚写的', () => {
    const { image, frame, dragLeftEdge, press, close, saved } = crop()
    dragLeftEdge(40)
    const chosen = box(frame)
    const release = press(image, 20, 0)
    close()
    const written = saved()
    expect([box(written.transform), written.srcRect]).toEqual([chosen, { left: 20, top: 0, right: 20, bottom: 0 }])
    release()
    expect(saved()).toEqual(written)
  })

  it('只拦拖图片自己的那一次：在框里点一下、拖过之后，侧栏里照改；只拖另一张，照写', () => {
    const { drawings, image, other, press, dragImage, saved } = crop()
    const inPanel = (left: number): void => drawings.featurePluginUpdateNotification([{ ...SEARCH, transform: { left } }] as never)
    press(image, 0, 0)()
    inPanel(320)
    expect(saved().transform.left).toBe(320)
    dragImage(20, 0)
    inPanel(340)
    expect(saved().transform.left).toBe(340)
    press(other, 20, 0)()
    expect(saved('b').transform.left).toBe(520)
  })
})

/** 打开裁剪框之后做这几步，回车时数据与打开之前一样，或者只差当即写进去的角度 */
const UNCHANGED = [
  ['什么也不动', () => {}],
  ['挪过去又挪回来', ({ dragImage }) => {
    dragImage(20, 0)
    dragImage(-20, 0)
  }],
  ['把图片自己转到直角', ({ turnImage }) => turnImage()],
] as const satisfies readonly (readonly [string, (opened: ReturnType<typeof crop>) => void])[]

describe('确定时数据没有变化：SDK 只通知真的改了的图片，这时一张也没有，没有人重摆它', () => {
  it('前提（不装的时候）：图片还是整张那么大，画的却是裁剪过的那一块，拉宽了；接着挪一下，拉宽的写进数据', () => {
    const { image, close, dragImage, saved } = crop({ srcRect: { left: 60, top: 0, right: 0, bottom: 0 }, keep: false })
    close()
    expect([box(image), image.srcRect]).toEqual([{ left: 240, top: 200, width: 160, height: 80 }, { left: 60, top: 0, right: 0, bottom: 0 }])
    dragImage(20, 0)
    expect(saved().transform).toEqual({ left: 260, top: 200, width: 160, height: 80, angle: 0 })
  })

  it.each(UNCHANGED.flatMap(([step, run]) => [...CROPS, ['裁掉过左边 60', { left: 60, top: 0, right: 0, bottom: 0 }, 0] as const].map(([name, srcRect, angle]) => [step, name, srcRect, angle, run] as const)))('%s；%s：确定之后画面上就是框里的那一块，选中框也是；接着挪一下，尺寸与裁剪范围都不变', (_step, _name, srcRect, angle, run) => {
    const opened = crop({ srcRect, angle })
    const { image, frame, close, dragImage, selection, saved, scene } = opened
    run(opened)
    const [chosen, turned] = [box(frame), frame.angle]
    close()
    expect(scene.getObject(`${KEY}-crop`)).toBeUndefined()
    expect([box(image), image.angle]).toEqual([near(chosen), expect.closeTo(turned)])
    expect(selection()).toEqual([near(chosen)])
    const before = saved()
    expect(sides(image.srcRect as Crop)).toEqual(closely(sides(before.srcRect)))
    dragImage(20, 0)
    expect([box(saved().transform), saved().transform.angle]).toEqual([near({ ...chosen, left: chosen.left + 20 }), before.transform.angle])
    expect(sides(saved().srcRect)).toEqual(closely(sides(before.srcRect)))
  })

  it('裁剪框开着、什么也没动时选 1:1：先确定，再从真正的整张中间框出一块；整张没有变形', () => {
    const { image, close, cropToSquare, saved } = crop({ srcRect: { left: 60, top: 0, right: 0, bottom: 0 } })
    cropToSquare()
    expect(box(image), '画的是整张').toEqual(near({ left: 240, top: 200, width: 160, height: 80 }))
    close()
    expect(box(saved().transform)).toEqual(near({ left: 280, top: 200, width: 80, height: 80 }))
    expect(sides(saved().srcRect)).toEqual(closely([40, 0, 40, 0]))
  })
})

describe('整张伸到边线外面（图片紧挨着边线，裁掉的那一块在外面）', () => {
  const NEAR_EDGE = { srcRect: { left: 20, top: 10, right: 0, bottom: 0 }, at: { left: 10, top: 5 } }

  it('前提（不装的时候）：在框里拖不动；点一下图片自己的把手，越出去的宽高削掉，变形了', () => {
    const { image, dragImage, scaleImage } = crop({ ...NEAR_EDGE, keep: false })
    expect(box(image), '前提：整张从边线外面开始').toEqual({ left: -10, top: -5, width: 120, height: 90 })
    dragImage(8, 0)
    expect(image.left).toBe(-10)
    scaleImage(0, 0)
    expect([image.width, image.height]).toEqual([110, 85])
  })

  it('在框里慢慢拖，图片跟着动；点一下图片自己的把手，一样也不变', () => {
    const { image, frame, dragImage, scaleImage, saved, close } = crop(NEAR_EDGE)
    const [whole, chosen] = [box(image), box(frame)]
    dragImage(8, 4)
    expect(box(image)).toEqual({ ...whole, left: whole.left + 8, top: whole.top + 4 })
    scaleImage(0, 0)
    expect(box(image)).toEqual({ ...whole, left: whole.left + 8, top: whole.top + 4 })
    close()
    expect(box(image)).toEqual(near(chosen))
    expect(sides(saved().srcRect)).toEqual(closely([12, 6, 8, 4]))
  })

  it.each([['确定', undefined], ['取消', { isCancel: true }]] as const)('%s之后照旧：图片还是不能拖过边线', (_name, params) => {
    const { image, dragImage, close } = crop(NEAR_EDGE)
    close(params)
    dragImage(-40, 0)
    expect(image.left).toBe(10)
  })
})

/** 裁剪过的一张：图片自己的左边裁掉 20，上边 10 */
const CUT = { left: 20, top: 10, right: 0, bottom: 0 }
const FLIPPED = [
  ['水平翻转', { flipX: true }, 0],
  ['上下翻转', { flipY: true }, 0],
  ['两样都有', { flipX: true, flipY: true }, 0],
  ['水平翻转、转过 30 度', { flipX: true }, 30],
] as const

describe('翻转过的图片（UR-094）：裁剪范围记的是图片自己的上下左右，画面上是反的', () => {
  it.each(FLIPPED)('%s：打开裁剪，裁掉过的那一块在画面上该在的一边；框的左边往里 40，确定之后少掉的正是画面左边；再打开时整张图还在原处', (_name, flips: Flips, angle) => {
    const { image, frame, dragLeftEdge, close, open, saved } = crop({ srcRect: CUT, angle, ...flips })
    const whole = { ...box(image), angle: image.angle }
    if (angle === 0)
      expect(whole, '整张图').toEqual({ left: flips.flipX ? 300 : 280, top: flips.flipY ? 200 : 190, width: 120, height: 90, angle: 0 })
    expect(box(frame), '裁剪框在图片原来的地方').toEqual(near({ left: 300, top: 200, width: 100, height: 80 }))
    dragLeftEdge(40)
    const chosen = box(frame)
    close()
    expect(box(image), '图片就是框里的那一块').toEqual(near(chosen))
    expect(sides(saved().srcRect)).toEqual(closely(flips.flipX ? [20, 10, 40, 0] : [60, 10, 0, 0]))
    open()
    expect({ ...box(image), angle: image.angle }).toEqual({ ...near(whole), angle })
  })

  it.each(FLIPPED)('%s，裁剪框开着时撤销翻转：框还框着图片上原来的那一块，到了另一边；确定之后正是它', (_name, flips: Flips, angle) => {
    const { image, frame, dragLeftEdge, write, close, saved } = crop({ angle, ...flips })
    dragLeftEdge(40)
    write({ left: 300, top: 200, width: 100, height: 80, angle, flipX: false, flipY: false }, null)
    if (angle === 0)
      expect(box(frame)).toEqual(near({ left: flips.flipX ? 300 : 340, top: 200, width: 60, height: 80 }))
    const chosen = box(frame)
    close()
    expect(box(image)).toEqual(near(chosen))
    expect(sides(saved().srcRect)).toEqual(closely(flips.flipX ? [0, 0, 40, 0] : [40, 0, 0, 0]))
  })

  it.each(FLIPPED.filter(([, , angle]) => angle === 0))('%s，裁剪框开着时在框里按住图片往右挪 30：确定之后正是框里露出的那一块', (_name, flips: Flips) => {
    const { image, frame, dragLeftEdge, dragImage, close, saved } = crop({ srcRect: CUT, ...flips })
    dragLeftEdge(40)
    const chosen = box(frame)
    dragImage(30, 0)
    close()
    expect(box(image)).toEqual(near(chosen))
    // 画面上左边、右边各裁掉多少，翻转过的在图片自己那里是反的
    expect(sides(saved().srcRect)).toEqual(closely(flips.flipX ? [50, 10, 10, 0] : [30, 10, 30, 0]))
  })

  it.each(FLIPPED)('%s，打开裁剪框什么也不动就确定（数据没有变，SDK 没有重摆它）：还是原来的样子，翻转也还在；接着挪一下，尺寸、裁剪范围与翻转都不变', (_name, flips: Flips, angle) => {
    const { image, frame, close, dragImage, saved } = crop({ srcRect: CUT, angle, ...flips })
    const chosen = box(frame)
    close()
    expect([box(image), image.flipX, image.flipY]).toEqual([near(chosen), flips.flipX ?? false, flips.flipY ?? false])
    dragImage(20, 0)
    const { srcRect, transform } = saved()
    expect([box(transform), sides(srcRect)]).toEqual([near({ ...chosen, left: chosen.left + 20 }), closely(sides(CUT))])
    expect([image.flipX, image.flipY]).toEqual([flips.flipX ?? false, flips.flipY ?? false])
  })

  it('水平翻转过的，挪过之后撤销翻转：框着的还是画面上看到的那一块', () => {
    const { image, frame, dragLeftEdge, dragImage, write, close, saved } = crop({ flipX: true })
    dragLeftEdge(40)
    dragImage(20, 0)
    // 画面上整张往右 20，框在 340～400：离整张的左边 20、右边 20
    expect([box(image).left, box(frame).left]).toEqual([320, 340])
    write({ left: 300, top: 200, width: 100, height: 80, angle: 0, flipX: false, flipY: false }, null)
    expect([box(image).left, box(frame).left], '翻回来：整张往左 20，框到了另一边').toEqual(closely([280, 300]))
    close()
    expect(sides(saved().srcRect)).toEqual(closely([20, 0, 20, 0]))
  })
})

describe('不该动的时候不动', () => {
  it('裁剪框已经不在了（正在裁剪的图片被删掉又撤销回来）：拖图片照常写', () => {
    const { image, frame, dragImage, saved } = crop()
    frame.dispose()
    image.closeRenderByCropper()
    dragImage(20, 0)
    expect(saved().transform.left).toBe(320)
  })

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
