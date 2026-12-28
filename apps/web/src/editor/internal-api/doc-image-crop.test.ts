// 裁剪过的图片（doc-image-crop.ts，M6-P6，UR-083、UR-088）：裁剪范围接进改尺寸的那一次变更，用 core 真实的 JSONX 执行与撤销；画布上照数据放回去，用真实的
// 图片服务与 engine-render 真实的 Image；裁剪框用 SDK 真实的画布、控制点与裁剪控制器。只有写文档、重新排版的一步是照 docs-drawing-ui 写的替身。真实的界面在
// E2E（specs/doc-editor/image-adjust.spec.ts）
import type { IDocumentData, JSONXActions } from '@univerjs/core'
import type { IImageData } from '@univerjs/drawing'
import { ICommandService, IConfigService, JSONX, TextXActionType, toDisposable, Univer } from '@univerjs/core'
import { getDrawingShapeKeyByDrawingSearch, IDrawingManagerService, SetDrawingSelectedOperation, UniverDrawingPlugin } from '@univerjs/drawing'
import { CloseImageCropOperation, ImageCropperObject, OpenImageCropOperation, UniverDrawingUIPlugin } from '@univerjs/drawing-ui'
import { Image as DrawingImage, IRenderManagerService, Scene, SceneViewer } from '@univerjs/engine-render'
import { ILayoutService, IMessageService, IShortcutService } from '@univerjs/ui'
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
  const scenes: { dispose: () => void }[] = []

  afterEach(() => {
    for (const item of [...univers.splice(0), ...scenes.splice(0)])
      item.dispose()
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

  describe('裁剪框开着时重新排版（关上侧栏、改窗口大小，页面重新居中）', () => {
    const CROPS = [['没有裁剪过', null, 0], ['裁掉过左边 20、上边 10', { left: 20, top: 10, right: 0, bottom: 0 }, 0], ['裁剪过、转过 30 度', { left: 20, top: 10, right: 0, bottom: 0 }, 30]] as const

    /** SDK 真实的裁剪控制器（drawing-ui 1.0.1 的 ImageCropperController，没有导出）：从插件登记的依赖里取；它用到的三个界面服务是空的 */
    function installCropper(univer: Univer): void {
      const injector = injectorOf(univer)
      const registered: { readonly name: string }[][] = []
      new UniverDrawingUIPlugin({}, { add: (dependency: { readonly name: string }[]) => registered.push(dependency), get: () => undefined } as never, injector.get(IConfigService)).onStarting()
      const [Cropper] = registered.find(([item]) => item?.name === 'ImageCropperController') ?? []
      const commands = injector.get(ICommandService)
      for (const command of [OpenImageCropOperation, CloseImageCropOperation, SetDrawingSelectedOperation].filter(({ id }) => !commands.hasCommand(id)))
        commands.registerCommand(command)
      injector.add([IMessageService, { useValue: { show: vi.fn() } as never }])
      injector.add([IShortcutService, { useValue: { registerShortcut: () => toDisposable(() => {}) } as never }])
      injector.add([ILayoutService, { useValue: { focus: vi.fn() } as never }])
      injector.createInstance(Cropper as never)
    }

    /** 图片画在 (300, 200)、100×80，打开它的裁剪框 */
    function crop(srcRect: object | null, angle: number) {
      const opened = open(srcRect)
      const { univer, drawings, image, key, search } = opened
      const viewer = new SceneViewer('viewer')
      const scene = new Scene('scene', viewer, { width: 800, height: 600 })
      scene.addObject(image)
      scenes.push(scene, viewer)
      injectorOf(univer).get(IRenderManagerService).getRenderUnitById = ((unitId: string) => unitId === UNIT ? { scene } : null) as never
      const place = (left: number, top: number, width = 100, height = 80): void => drawings.refreshTransform([{ ...search, transform: { left, top, width, height, angle } }] as never)
      // docs-drawing-ui 1.0.1：确定裁剪之后写进文档，同一步里重新排版、重摆图片；这时裁剪框还没有撤掉
      drawings.featurePluginUpdate$.subscribe((params) => {
        const { srcRect: cut, transform } = params[0] as IImageData
        drawings.setDrawingData(UNIT, UNIT, { a: { ...drawings.getDrawingByParam(search), srcRect: cut } } as never)
        place(transform?.left ?? 0, transform?.top ?? 0, transform?.width ?? 0, transform?.height ?? 0)
      })
      place(300, 200)
      image.setSrcRect(srcRect)
      installCropper(univer)
      const kept = keepDocImageCrops(univer, UNIT)
      const commands = injectorOf(univer).get(ICommandService)
      const start = (unitId = UNIT): unknown => commands.syncExecuteCommand(OpenImageCropOperation.id, { ...search, unitId })
      start()
      type Box = Pick<DrawingImage, 'left' | 'top' | 'width' | 'height'>
      const box = ({ left, top, width, height }: Box): Box => ({ left, top, width, height })
      /** 同一个地方：转过的图片换算时有舍入 */
      const near = ({ left, top, width, height }: Box): Box => ({ left: expect.closeTo(left) as number, top: expect.closeTo(top) as number, width: expect.closeTo(width) as number, height: expect.closeTo(height) as number })
      const frame = scene.getObject(`${key}-crop`) as ImageCropperObject
      /** 用户把裁剪框的左边往里拖这么多：右边不动，转过的框沿着它自己的方向 */
      const dragLeftEdge = (by: number): void => {
        const turn = angle * Math.PI / 180
        frame.transformByState({ left: frame.left + by / 2 * (1 + Math.cos(turn)), top: frame.top + by / 2 * Math.sin(turn), width: frame.width - by })
      }
      /** 裁剪框上的把手：真实的控制点，画成一组，与裁剪框一样大 */
      const handles = (): Box[] => scene.getAllObjects().filter(({ oKey }) => oKey === `__SpreadsheetTransformer___${key}-crop`).map(box)
      return { ...opened, scene, kept, place, frame, dragLeftEdge, handles, start, box, near, close: (params?: object) => commands.syncExecuteCommand(CloseImageCropOperation.id, params) }
    }

    it.each(CROPS)('%s：裁剪框与上面的把手跟着图片挪同样多，图片仍画整张；拖过之后再挪一次也一样', (_name, srcRect, angle) => {
      const { image, frame, dragLeftEdge, box, near, place, handles } = crop(srcRect, angle)
      const [whole, first] = [box(image), box(frame)]
      expect([whole.width, whole.height], '前提：裁剪时画整张').toEqual(srcRect === null ? [100, 80] : [120, 90])
      expect(handles(), '前提：把手画在裁剪框上').toEqual([near(first)])
      place(480, 230)
      expect(box(image)).toEqual(near({ ...whole, left: whole.left + 180, top: whole.top + 30 }))
      expect(box(frame)).toEqual(near({ ...first, left: first.left + 180, top: first.top + 30 }))
      expect(handles()).toEqual([near(box(frame))])
      dragLeftEdge(40)
      const dragged = box(frame)
      place(150, 200)
      expect(box(image)).toEqual(near({ ...whole, left: whole.left - 150, top: whole.top }))
      expect(box(frame)).toEqual(near({ ...dragged, left: dragged.left - 330, top: dragged.top - 30 }))
      expect(handles()).toEqual([near(box(frame))])
    })

    it.each(CROPS)('%s：确定之后，图片就是框里的那一块，不再画整张；中途挪过、没有挪过都一样', (_name, srcRect, angle) => {
      for (const moved of [false, true]) {
        const { image, frame, dragLeftEdge, box, near, place, close, drawings, search, scene, key } = crop(srcRect, angle)
        if (moved)
          place(480, 230)
        dragLeftEdge(40)
        const chosen = box(frame)
        close()
        expect(box(image), `挪过：${moved}`).toEqual(near(chosen))
        const { left = 0, top = 0, right = 0, bottom = 0 } = (drawings.getDrawingByParam(search) as unknown as IImageData).srcRect ?? {}
        expect([left, top, right, bottom], '又裁掉左边 40').toEqual([(srcRect?.left ?? 0) + 40, srcRect?.top ?? 0, 0, 0].map(value => expect.closeTo(value) as number))
        expect(image.srcRect).toEqual({ left, top, right, bottom })
        expect(scene.getObject(`${key}-crop`)).toBeUndefined()
      }
    })

    it.each(CROPS)('%s：取消之后，图片在现在的排版该在的地方，不回到打开裁剪时的地方；裁剪范围照数据', (_name, srcRect, angle) => {
      const { image, box, place, close } = crop(srcRect, angle)
      place(480, 230)
      close({ isCancel: true })
      expect(box(image)).toEqual({ left: 480, top: 230, width: 100, height: 80 })
      expect(image.srcRect).toEqual(srcRect)
      expect(image.angle).toBe(angle)
    })

    it('裁完之后照旧：图片照排版放，不再画整张，没有留下把手', () => {
      const { image, frame, box, place, close, handles } = crop({ left: 20, top: 10, right: 0, bottom: 0 }, 0)
      close()
      const left = box(frame)
      place(480, 230)
      expect(box(image)).toEqual({ left: 480, top: 230, width: 100, height: 80 })
      expect(box(frame)).toEqual(left)
      expect(handles()).toEqual([])
    })

    it('别的文档的裁剪、撤掉之后：不管', () => {
      const other = crop(null, 0)
      other.close()
      other.start('other')
      expect(() => other.place(480, 230)).not.toThrow()
      const { frame, box, place, kept } = crop(null, 0)
      const before = box(frame)
      kept.dispose()
      place(480, 230)
      expect(box(frame)).toEqual(before)
    })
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
    objects.set(`${key}-crop`, new ImageCropperObject(`${key}-crop`))
    expect(docImageCropOpen(univer, UNIT, ['b', 'a'])).toBe(true)
    expect(docImageCropOpen(univer, UNIT, ['b'])).toBe(false)
    expect(docImageCropOpen(univer, 'other', ['a'])).toBe(false)
  })
})
