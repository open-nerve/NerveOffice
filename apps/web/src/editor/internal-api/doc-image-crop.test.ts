// 裁剪过的图片（doc-image-crop.ts，M6-P6，UR-083、UR-088）：裁剪范围接进改尺寸的那一次变更，用 core 真实的 JSONX 执行与撤销；画布上照数据放回去，用真实的
// 图片服务与 engine-render 真实的 Image；裁剪框用 SDK 真实的画布、控制点、裁剪控制器与两处拖动控制器（drawing-ui 的、docs-drawing-ui 自己的）。只有写文档、
// 重新排版的一步是照 docs-drawing-ui 写的替身。真实的界面在 E2E（specs/doc-editor/image-adjust.spec.ts）
import type { IDocumentData, JSONXActions } from '@univerjs/core'
import type { IImageData } from '@univerjs/drawing'
import type { BaseObject, IObjectFullState, IPointerEvent } from '@univerjs/engine-render'
import { CommandType, ICommandService, IConfigService, IUniverInstanceService, JSONX, PositionedObjectLayoutType, TextXActionType, toDisposable, Univer } from '@univerjs/core'
import { UpdateDrawingDocTransformCommand } from '@univerjs/docs-drawing'
import { UniverDocsDrawingUIPlugin } from '@univerjs/docs-drawing-ui'
import { getDrawingShapeKeyByDrawingSearch, IDrawingManagerService, SetDrawingSelectedOperation, UniverDrawingPlugin } from '@univerjs/drawing'
import { CloseImageCropOperation, ImageCropperObject, OpenImageCropOperation, UniverDrawingUIPlugin } from '@univerjs/drawing-ui'
import { Image as DrawingImage, Group, IRenderManagerService, Scene, SceneViewer } from '@univerjs/engine-render'
import { ILayoutService, IMessageService, IShortcutService } from '@univerjs/ui'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cancelCommands } from './commands.ts'
import { docImageCropOpen, keepDocImageCrops, scaleDocImageCrops } from './doc-image-crop.ts'
import { injectorOf } from './injector.ts'

vi.hoisted(() => {
  // jsdom 没有 Path2D：界面包在模块求值时可能创建它。这里不渲染
  globalThis.Path2D ??= class {} as unknown as typeof Path2D
})

const UNIT = 'doc-1'
const SEARCH = { unitId: UNIT, subUnitId: UNIT, drawingId: 'a' }
/** docs-drawing-ui 1.0.1 自己写图片的两条命令 */
const MOVE_INLINE = 'doc.command.move-inline-drawing'
const MOVE_FLOATING = 'doc.command.transform-non-inline-drawing'
type Box = Pick<DrawingImage, 'left' | 'top' | 'width' | 'height'>
interface Offset { readonly posOffset: number }
/** 鼠标事件：控制点只看它在画布上的位置，和有没有按着 Ctrl */
const pointer = (x: number, y: number): IPointerEvent => ({ offsetX: x, offsetY: y, button: 0, ctrlKey: false }) as unknown as IPointerEvent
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
    const search = SEARCH
    const key = getDrawingShapeKeyByDrawingSearch(search)
    const image = new DrawingImage(key, sized(100, 80))
    image.setSrcRect(srcRect)
    const objects = new Map<string, unknown>([[key, image]])
    injector.add([IRenderManagerService, { useValue: { getRenderUnitById: (unitId: string) => unitId === UNIT ? { scene: { getObject: (name: string) => objects.get(name) ?? null } } : null } as never }])
    drawings.setDrawingData(UNIT, UNIT, { a: { ...search, drawingType: 0, srcRect, transform: sized(48, 32) } } as never)
    // drawing-ui 1.0.1 的 DrawingUpdateController：照给的位置与尺寸摆放图片，在单元格里的只画哪一块另外放
    drawings.refreshTransform$.subscribe(() => {
      const { clipBounds, ...state } = drawings.getDrawingByParam(search)?.transform as IObjectFullState & Pick<DrawingImage, 'clipBounds'>
      image.transformByState(state)
      image.setClipBounds(clipBounds)
    })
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
    const CROPS = [
      ['没有裁剪过', null, 0, undefined],
      ['裁掉过左边 20、上边 10', { left: 20, top: 10, right: 0, bottom: 0 }, 0, undefined],
      ['裁剪过、转过 30 度', { left: 20, top: 10, right: 0, bottom: 0 }, 30, undefined],
      // 旧数据里锚点在单元格里的：排版给的位置里另有只画哪一块，画布上的图片这一项只能读，不能随位置一起写进去
      ['锚点在单元格里', null, 0, { left: 280, top: 180, width: 200, height: 120 }],
    ] as const

    /**
     * SDK 真实的控制器，没有导出，从插件登记的依赖里取：drawing-ui 1.0.1 的裁剪；拖完图片两处各写一次的，drawing-ui 与 docs-drawing-ui 1.0.1 各一个。
     * 它们用到的三个界面服务是空的
     */
    function installControllers(univer: Univer): void {
      const injector = injectorOf(univer)
      const registered: { readonly name: string }[][] = []
      const recording = { add: (dependency: { readonly name: string }[]) => registered.push(dependency), get: () => undefined } as never
      new UniverDrawingUIPlugin({}, recording, injector.get(IConfigService)).onStarting()
      new UniverDocsDrawingUIPlugin({}, recording, injector.get(IRenderManagerService), injector.get(IConfigService)).onStarting()
      const commands = injector.get(ICommandService)
      for (const command of [OpenImageCropOperation, CloseImageCropOperation, SetDrawingSelectedOperation].filter(({ id }) => !commands.hasCommand(id)))
        commands.registerCommand(command)
      injector.add([IMessageService, { useValue: { show: vi.fn() } as never }])
      injector.add([IShortcutService, { useValue: { registerShortcut: () => toDisposable(() => {}) } as never }])
      injector.add([ILayoutService, { useValue: { focus: vi.fn() } as never }])
      for (const name of ['ImageCropperController', 'DrawingUpdateController', 'DocDrawingTransformerController']) {
        const [Controller] = registered.find(([item]) => item?.name === name) ?? []
        expect(Controller, `SDK 登记了 ${name}`).toBeDefined()
        scenes.push(injector.createInstance(Controller as never))
      }
      // 画布上第一次有图片时，两处才开始听控制点
      injector.get(IDrawingManagerService).addNotification([SEARCH])
    }

    /** 图片画在 (300, 200)、100×80，选中它，打开它的裁剪框。嵌入型确定之后留在正文里原来的地方，框在哪里只定裁掉多少；浮动的挪到框那里 */
    function crop(srcRect: object | null, angle: number, clipBounds?: object, layoutType = PositionedObjectLayoutType.WRAP_SQUARE) {
      const opened = open(srcRect)
      const { univer, drawings, image, key, search } = opened
      const viewer = new SceneViewer('viewer')
      const scene = new Scene('scene', viewer, { width: 800, height: 600 })
      scene.addObject(image)
      scenes.push(scene, viewer)
      // 控制点从引擎找最上面的画布、收住鼠标、换光标：这里不渲染，没有引擎；也没有排版，docs-drawing-ui 找不到松手处是哪个字
      vi.spyOn(scene, 'getEngine').mockReturnValue({ activeScene: scene, setCapture: () => {}, setCanvasCursor: () => {} } as never)
      vi.spyOn(scene, 'getViewports').mockReturnValue([{ transformVector2SceneCoord: () => undefined, dispose: () => {} }] as never)
      const render = { scene, with: () => ({ getSkeleton: () => undefined }), mainComponent: { getOffsetConfig: () => ({}) } }
      const injector = injectorOf(univer)
      injector.get(IRenderManagerService).getRenderUnitById = ((unitId: string) => unitId === UNIT ? render : null) as never
      const position = { relativeFrom: 0, posOffset: 0 }
      vi.spyOn(injector.get(IUniverInstanceService), 'getUnit').mockReturnValue({ getSnapshot: () => ({ drawings: { a: { ...search, layoutType, docTransform: { positionH: position, positionV: position } } } }) } as never)
      const place = (left: number, top: number, width = 100, height = 80, turned = angle): void => drawings.refreshTransform([{ ...search, transform: { left, top, width, height, angle: turned, clipBounds } }] as never)
      const commands = injector.get(ICommandService)
      /** 执行过的写图片的命令，与改了哪几样 */
      const writes: (readonly [string, readonly string[]])[] = []
      // docs-drawing 1.0.1 的 UpdateDrawingDocTransformCommand：写进文档，同一步里重新排版、重摆图片；确定裁剪时裁剪框还没有撤掉
      commands.registerCommand({ id: UpdateDrawingDocTransformCommand.id, type: CommandType.COMMAND, handler: (_accessor, params) => {
        const edits = (params as { readonly drawings: readonly { readonly key: string, readonly value: unknown }[] }).drawings
        writes.push([UpdateDrawingDocTransformCommand.id, edits.map(({ key }) => key)])
        const { srcRect: cut, ...at } = Object.fromEntries(edits.map(({ key, value }) => [key, value])) as { readonly srcRect?: object, readonly positionH?: Offset, readonly positionV?: Offset, readonly size?: Pick<Box, 'width' | 'height'>, readonly angle?: number }
        const now = drawings.getDrawingByParam(search) as unknown as IImageData & { readonly transform: Box & { readonly angle: number } }
        if (cut !== undefined)
          drawings.setDrawingData(UNIT, UNIT, { a: { ...now, srcRect: cut } } as never)
        const { left, top, width, height } = { ...now.transform, ...at.size }
        place(left + (at.positionH?.posOffset ?? 0), top + (at.positionV?.posOffset ?? 0), width, height, at.angle ?? now.transform.angle)
        return true
      } })
      // docs-drawing-ui 1.0.1 自己的两条：没有导出，参数见 DocDrawingTransformerController
      for (const id of [MOVE_INLINE, MOVE_FLOATING]) {
        commands.registerCommand({ id, type: CommandType.COMMAND, handler: (_accessor, params) => {
          writes.push([id, Object.keys(params ?? {})])
          return true
        } })
      }
      // docs-drawing-ui 1.0.1 的 getDocImageCropUpdates：裁剪、拖完图片，drawing-ui 通知，带着裁剪范围的它才写。嵌入型不写位置，浮动的只写挪了多少
      drawings.featurePluginUpdate$.subscribe((params) => {
        const { srcRect: cut, transform } = params[0] as IImageData
        const { left = 0, top = 0, width = 0, height = 0 } = transform ?? {}
        const { transform: now } = drawings.getDrawingByParam(search) as unknown as { readonly transform: Box }
        const moved = layoutType === PositionedObjectLayoutType.INLINE ? [] : ([['positionH', left - now.left], ['positionV', top - now.top]] as const).filter(([, by]) => by !== 0)
        void commands.executeCommand(UpdateDrawingDocTransformCommand.id, { unitId: UNIT, subUnitId: UNIT, drawings: [
          { drawingId: 'a', key: 'srcRect', value: cut },
          { drawingId: 'a', key: 'size', value: { width, height } },
          ...moved.map(([key, by]) => ({ drawingId: 'a', key, value: { ...position, posOffset: by } })),
        ] })
      })
      place(300, 200)
      image.setSrcRect(srcRect)
      const transformer = scene.getTransformerByCreate()
      scene.attachTransformerTo(image)
      transformer.setSelectedControl(image)
      installControllers(univer)
      const kept = keepDocImageCrops(univer, UNIT)
      const start = (unitId = UNIT): unknown => commands.syncExecuteCommand(OpenImageCropOperation.id, { ...search, unitId })
      start()
      /** 撤销、重做图片自己的缩放与旋转：宽、高变成几倍，转到几度；数据里的裁剪范围跟着尺寸变，再重新排版 */
      const reshape = (x: number, y: number, turned: number): void => {
        const { left = 0, top = 0 } = (srcRect ?? {}) as { readonly left?: number, readonly top?: number }
        drawings.setDrawingData(UNIT, UNIT, { a: { ...drawings.getDrawingByParam(search), srcRect: srcRect === null ? null : { left: left * x, top: top * y, right: 0, bottom: 0 } } } as never)
        place(300, 200, 100 * x, 80 * y, turned)
      }
      const box = ({ left, top, width, height }: Box): Box => ({ left, top, width, height })
      /** 同一个地方：转过的图片换算时有舍入 */
      const near = ({ left, top, width, height }: Box): Box => ({ left: expect.closeTo(left) as number, top: expect.closeTo(top) as number, width: expect.closeTo(width) as number, height: expect.closeTo(height) as number })
      const frame = scene.getObject(`${key}-crop`) as ImageCropperObject
      /** 用户把裁剪框的左边往里拖这么多：右边不动，转过的框沿着它自己的方向 */
      const dragLeftEdge = (by: number): void => {
        const turn = angle * Math.PI / 180
        frame.transformByState({ left: frame.left + by / 2 * (1 + Math.cos(turn)), top: frame.top + by / 2 * Math.sin(turn), width: frame.width - by })
      }
      /** 画布上的一样东西的选中框、把手：真实的控制点，画成一组，与它一样大 */
      const controlsOf = (name: string) => (): Box[] => scene.getAllObjects().filter(({ oKey }) => oKey === `__SpreadsheetTransformer___${name}`).map(box)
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
        const [handle] = scene.getAllObjects().flatMap(item => item instanceof Group && item.oKey === `__SpreadsheetTransformer___${key}` ? item.getObjects() : []).filter(({ oKey }) => oKey.startsWith(`__SpreadsheetTransformer${name}__`))
        if (handle === undefined)
          throw new Error(`图片没有把手 ${name}`)
        return handle
      }
      return {
        ...opened,
        scene,
        kept,
        place,
        reshape,
        frame,
        dragLeftEdge,
        handles: controlsOf(`${key}-crop`),
        selection: controlsOf(key),
        start,
        box,
        near,
        commands,
        writes,
        /** 在框里按住图片，挪这么多；交回松开 */
        pressImage: (dx: number, dy: number) => press(image, dx, dy),
        /** 抓住图片自己右下角的把手 */
        scaleImage: (dx: number, dy: number) => press(handleOf('ResizeRB'), dx, dy)(),
        /** 抓住图片自己下面的把手，顺时针转过 90 度 */
        turnImage: () => press(handleOf('Rotate'), -80, -80, [image.left + image.width / 2, image.top + image.height / 2 + 80])(),
        close: (params?: object) => commands.syncExecuteCommand(CloseImageCropOperation.id, params),
      }
    }

    it.each(CROPS)('%s：裁剪框与上面的把手跟着图片挪同样多，图片仍画整张；拖过之后再挪一次也一样', (_name, srcRect, angle, clipBounds) => {
      const { image, frame, dragLeftEdge, box, near, place, handles } = crop(srcRect, angle, clipBounds)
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

    it.each(CROPS)('%s：确定之后，图片就是框里的那一块，不再画整张；中途挪过、没有挪过都一样', (_name, srcRect, angle, clipBounds) => {
      for (const moved of [false, true]) {
        const { image, frame, dragLeftEdge, box, near, place, close, drawings, search, scene, key } = crop(srcRect, angle, clipBounds)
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

    it.each(CROPS)('%s：裁剪时撤销了图片自己的缩放、旋转，裁剪框还框着原来的那一块，把手也在那里；确定之后正是它', (_name, srcRect, angle, clipBounds) => {
      for (const [x, y, turned] of [[0.5, 0.5, angle], [0.5, 2, angle], [1, 1, angle + 45]] as const) {
        const { image, frame, dragLeftEdge, box, near, reshape, close, drawings, search, handles } = crop(srcRect, angle, clipBounds)
        dragLeftEdge(40)
        reshape(x, y, turned)
        const chosen = box(frame)
        expect([chosen.width, chosen.height, frame.angle], `变成 ${x}、${y} 倍，转到 ${turned} 度`).toEqual([60 * x, 80 * y, turned].map(value => expect.closeTo(value) as number))
        expect(handles()).toEqual([near(chosen)])
        close()
        expect(box(image)).toEqual(near(chosen))
        const { left = 0, top = 0, right = 0, bottom = 0 } = (drawings.getDrawingByParam(search) as unknown as IImageData).srcRect ?? {}
        expect([left, top, right, bottom]).toEqual([((srcRect?.left ?? 0) + 40) * x, (srcRect?.top ?? 0) * y, 0, 0].map(value => expect.closeTo(value) as number))
      }
    })

    it.each(CROPS)('%s：取消之后，图片与它的选中框在现在的排版该在的地方，不回到打开裁剪时的地方；裁剪范围照数据，之后照常缩放', (_name, srcRect, angle, clipBounds) => {
      const { image, box, near, place, close, selection } = crop(srcRect, angle, clipBounds)
      place(480, 230)
      close({ isCancel: true })
      expect(box(image)).toEqual({ left: 480, top: 230, width: 100, height: 80 })
      expect(image.angle).toBe(angle)
      expect(selection()).toEqual([near(box(image))])
      expect([image.srcRect, image.clipBounds]).toEqual([srcRect, clipBounds])
      // 从把手上拖大：画布上的裁剪范围照 SDK 自己的办法跟着变
      image.transformByState({ width: 200, height: 160 })
      expect(image.srcRect).toEqual(srcRect === null ? null : { left: 40, top: 20, right: 0, bottom: 0 })
    })

    describe.each([['嵌入型', PositionedObjectLayoutType.INLINE], ['浮动的', PositionedObjectLayoutType.WRAP_SQUARE]] as const)('%s图片，拖图片自己', (_layout, layoutType) => {
      const open20 = () => crop({ left: 20, top: 10, right: 0, bottom: 0 }, 0, undefined, layoutType)
      const cropOf = ({ drawings, search }: Pick<ReturnType<typeof crop>, 'drawings' | 'search'>): unknown => (drawings.getDrawingByParam(search) as unknown as IImageData).srcRect
      const inline = layoutType === PositionedObjectLayoutType.INLINE
      /** 确定之后图片在哪里：大小都是框的；嵌入型留在正文里原来的地方，浮动的到框那里 */
      const settled = (chosen: Box, at = { left: 300, top: 200 }): Box => inline ? { ...chosen, ...at } : chosen

      it('前提（撤掉之后）：两处都照写，写的是整张的', () => {
        const { kept, pressImage, writes } = open20()
        kept.dispose()
        pressImage(20, 0)()
        // 整张的左上角在 (280, 190)，往右挪 20
        expect(writes).toEqual(inline
          ? [[UpdateDrawingDocTransformCommand.id, ['srcRect', 'size']], [MOVE_INLINE, expect.arrayContaining(['drawing'])]]
          : [[UpdateDrawingDocTransformCommand.id, ['srcRect', 'size', 'positionV']], [UpdateDrawingDocTransformCommand.id, ['positionH']]])
      })

      it('在框里按住图片挪：裁剪框留在原地，两处都不写；请 SDK 重画图片的照常执行；确定之后正是框里的那一块，只写一次', () => {
        const opened = open20()
        const { image, frame, dragLeftEdge, pressImage, box, near, handles, commands, writes, close } = opened
        const whole = box(image)
        dragLeftEdge(40)
        const [chosen, held] = [box(frame), handles()]
        const release = pressImage(20, 0)
        expect(commands.syncExecuteCommand(MOVE_INLINE, { unitId: UNIT, needRefreshDrawings: true })).toBe(true)
        release()
        expect(writes.splice(0)).toEqual([[MOVE_INLINE, ['unitId', 'needRefreshDrawings']]])
        expect(box(image), '图片在框底下挪了').toEqual({ ...whole, left: whole.left + 20 })
        expect([box(frame), handles()]).toEqual([chosen, held])
        close()
        expect(writes).toEqual([[UpdateDrawingDocTransformCommand.id, inline ? ['srcRect', 'size'] : ['srcRect', 'size', 'positionH']]])
        expect(box(image)).toEqual(near(settled(chosen)))
        expect(cropOf(opened)).toEqual({ left: 40, top: 10, right: 20, bottom: 0 })
      })

      it('拖图片自己右下角的把手：裁剪框留在原地，两处都不写；确定之后整张横竖都大了同样多，没有变形', () => {
        const opened = open20()
        const { image, frame, dragLeftEdge, scaleImage, box, near, writes, close } = opened
        dragLeftEdge(40)
        const chosen = box(frame)
        scaleImage(40, 40)
        const scaled = box(image)
        expect(scaled.width, '前提：图片大了').toBeGreaterThan(144)
        expect([box(frame), writes]).toEqual([chosen, []])
        close()
        expect(writes).toHaveLength(1)
        expect(box(image)).toEqual(near(settled(chosen)))
        const { left, top, right, bottom } = cropOf(opened) as { left: number, top: number, right: number, bottom: number }
        expect([left + chosen.width + right, top + chosen.height + bottom], '整张').toEqual([scaled.width, scaled.height].map(value => expect.closeTo(value) as number))
      })

      it('放大过、挪过，页面再重新居中（关上侧栏、改窗口大小）：图片与裁剪框一起挪同样多，放大和挪动都还在；确定之后没有变形', () => {
        const opened = open20()
        const { image, frame, dragLeftEdge, scaleImage, pressImage, place, box, near, writes, close } = opened
        dragLeftEdge(40)
        scaleImage(40, 40)
        pressImage(20, 0)()
        const [scaled, chosen] = [box(image), box(frame)]
        place(480, 230)
        expect([box(image), box(frame)]).toEqual([scaled, chosen].map(at => near({ ...at, left: at.left + 180, top: at.top + 30 })))
        expect(writes).toEqual([])
        close()
        expect(box(image)).toEqual(near(settled({ ...chosen, left: chosen.left + 180, top: chosen.top + 30 }, { left: 480, top: 230 })))
        const { left, top, right, bottom } = cropOf(opened) as { left: number, top: number, right: number, bottom: number }
        expect([left + chosen.width + right, top + chosen.height + bottom], '整张').toEqual([scaled.width, scaled.height].map(value => expect.closeTo(value) as number))
      })

      it('转图片自己：当即只写角度；裁剪框跟着转，还框着原来的那一块，确定之后正是它', () => {
        const opened = open20()
        const { image, frame, dragLeftEdge, turnImage, box, near, handles, writes, close } = opened
        dragLeftEdge(40)
        turnImage()
        expect(writes).toEqual([[UpdateDrawingDocTransformCommand.id, ['angle']]])
        expect([frame.width, frame.height, frame.angle, image.angle]).toEqual([60, 80, 90, 90].map(value => expect.closeTo(value) as number))
        const chosen = box(frame)
        expect(handles()).toEqual([near(chosen)])
        close()
        expect(box(image)).toEqual(near(settled(chosen)))
        expect(cropOf(opened)).toEqual({ left: expect.closeTo(60) as number, top: expect.closeTo(10) as number, right: expect.closeTo(0) as number, bottom: expect.closeTo(0) as number })
      })

      it('挪过、放大过再按 Esc：图片回到打开裁剪之前的样子，一次也没有写', () => {
        const { image, pressImage, scaleImage, box, writes, close } = open20()
        pressImage(20, 0)()
        scaleImage(40, 40)
        close({ isCancel: true })
        expect([box(image), image.srcRect, image.opacity, writes]).toEqual([{ left: 300, top: 200, width: 100, height: 80 }, { left: 20, top: 10, right: 0, bottom: 0 }, 1, []])
      })
    })

    it('嵌入型、没有裁剪过：只把裁剪框整个挪一下，大小不变，确定：裁剪范围照写，图片还在正文里原来的地方', () => {
      const { image, frame, box, near, close, drawings, search, selection } = crop(null, 0, undefined, PositionedObjectLayoutType.INLINE)
      frame.transformByState({ left: frame.left + 18, top: frame.top + 7 })
      close()
      expect((drawings.getDrawingByParam(search) as unknown as IImageData).srcRect).toEqual({ left: 18, top: 7, right: -18, bottom: -7 })
      expect(box(image)).toEqual({ left: 300, top: 200, width: 100, height: 80 })
      expect(selection()).toEqual([near(box(image))])
    })

    it('确定被别处拦下：接着按 Esc，图片回到打开裁剪之前的地方，不会放到上一次的框那里', () => {
      const { univer, image, dragLeftEdge, box, close } = crop({ left: 20, top: 10, right: 0, bottom: 0 }, 0)
      dragLeftEdge(40)
      const blocked = cancelCommands(univer, [CloseImageCropOperation.id], () => true)
      expect(close(), '前提：被拦下了').toBe(false)
      blocked.dispose()
      close({ isCancel: true })
      expect(box(image)).toEqual({ left: 300, top: 200, width: 100, height: 80 })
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

    it('别的文档的裁剪、没有说是哪一张的、撤掉之后：不管', () => {
      const other = crop(null, 0)
      other.close()
      other.start('other')
      expect(injectorOf(other.univer).get(ICommandService).syncExecuteCommand(OpenImageCropOperation.id)).toBe(true)
      other.place(480, 230)
      expect(other.box(other.image)).toEqual({ left: 480, top: 230, width: 100, height: 80 })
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
