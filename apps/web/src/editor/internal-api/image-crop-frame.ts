// 图片的裁剪框跟着图片走（M6-P6，UR-088、DEF-115），两类编辑器共用。裁剪框开着时图片可能被重摆：文字文档的画布变宽变窄（关上侧栏、改窗口大小）或者
// 缩放，页面重新居中；撤销、重做图片自己的缩放、挪动、旋转与翻转。SDK 1.0.1 只照数据重摆图片，裁剪框留在原地，接着确定（缩放画布时 SDK 自己确定），裁出来的
// 就不是框里的那一块。这里让图片仍画整张，裁剪框跟着它，始终框着图片上的同一块；按 Esc 取消时 SDK 把图片放回打开裁剪时的地方，重摆过的改放到重摆之后
// 该在的地方。
// 图片重摆成什么样由 SDK 定，这里只看画布上的结果。只有裁剪范围要照数据放回去：宽高一变，画布上的 Image 按前后之比把自己的裁剪范围也乘一次
// （engine-render 的 _updateSrcRectByTransform），与数据里的常常对不上，下一次缩放、裁剪又从对不上的算起——
// - 文字文档里 SDK 先摆成插入时记下的尺寸、放上数据里的，再摆成排版的尺寸，多乘了一次；
// - 表格里横跨的行列全隐藏过，宽高到过 0，再也乘不回来；
// - 裁剪框开着时选过比例的，画布上已经换成了新的，数据里还没有。
//
// 裁剪框开着时也可以拖图片自己：裁剪框只认边上的 8 像素，在框里按下去点中的是图片；图片自己的把手也还在。这样拖是要换一换框里露出哪一块。SDK 1.0.1 一
// 松手就把画布上的写进数据，而这时画的是整张：数据一变又照它重摆图片，裁剪过的每拖一次就宽一截。这里不让松手的那一次写：图片只在画面上挪动、缩放，裁剪框
// 留在原地，确定时 SDK 按两者的相对位置一次写对，取消时放回去。转图片自己时，裁剪框没有跟着转，确定时 SDK 又照数据里的角度写，所以当即把角度（只有角度）
// 写进数据，裁剪框跟着转。还没确定时又重摆一次的，挪动与缩放跟着重摆的一起走，不丢。
//
// 确定之后 SDK 靠“数据变了”来把图片摆成框里的那一块。数据没有变时（打开之后什么也没动，挪过去又挪回来，只转了直角），表格里没有人重摆它，这里补上
import type { IDisposable, IDrawingSearch, Univer } from '@univerjs/core'
import type { IImageData } from '@univerjs/drawing'
import type { Observable, Subscription } from 'rxjs'
import { DisposableCollection, DrawingTypeEnum, ICommandService, toDisposable } from '@univerjs/core'
import { getDrawingShapeKeyByDrawingSearch, IDrawingManagerService } from '@univerjs/drawing'
import { BaseObject, Image as DrawingImage, IRenderManagerService } from '@univerjs/engine-render'
import { afterCommand, beforeCommand, cancelCommands } from './commands.ts'
import { injectorOf } from './injector.ts'

/** drawing-ui 打开、关上裁剪框的操作（1.0.1）；这里不引用它的包，参数照它的写 */
const OPEN_CROP = 'sheet.operation.open-image-crop'
const CLOSE_CROP = 'sheet.operation.close-image-crop'
/**
 * 拖完图片，SDK 写位置与尺寸的命令（1.0.1）。表格一条：drawing-ui 从画布上读、通知，sheets-drawing-ui 执行。文字文档三条：drawing-ui 通知之后
 * docs-drawing-ui 执行第一条，它自己另写一次，三条都用
 */
const PLACE_COMMANDS = ['sheet.command.set-sheet-image', 'doc.command.update-drawing-doc-transform', 'doc.command.move-inline-drawing', 'doc.command.transform-non-inline-drawing']

/** SDK 重摆图片之后的两种通知：refreshTransform$ 是位置重新算过（重新排版、行高列宽变了），update$ 是图片的数据改了（表格的撤销与重做） */
export type PlacementNotice = 'refreshTransform$' | 'update$'

/** 画布上的一块：没有转之前的左上角与宽高，绕自己的中心转过的角度 */
type Box = Pick<BaseObject, 'left' | 'top' | 'width' | 'height' | 'angle'>

/** 画布上的一张图片：在哪里、多大，左右、上下有没有反过来 */
type Pose = Box & Pick<BaseObject, 'flipX' | 'flipY'>

/** 不画整张时，图片在画布上的样子 */
type Placed = Pick<DrawingImage, 'srcRect'> & { readonly state: ReturnType<DrawingImage['getState']> }

/** 正在裁剪的一张 */
interface Cropping {
  readonly search: IDrawingSearch
  /** 照数据摆，整张该在哪里、多大 */
  readonly base: Pose
  /** 整张现在画在哪里、多大：拖图片自己挪过、放大过的，与 base 不同。确定时 SDK 按裁剪框与它的相对位置算裁掉多少 */
  readonly whole: Pose
  /** 打开裁剪之后最近一次重摆成的样子；没有重摆过时没有 */
  readonly placed?: Placed
  /** 只在裁剪时装着的：听画布上的拖动，不受边线限制。关上裁剪框时撤掉 */
  readonly during: IDisposable
}

/** 上面几条命令的参数里，改的是哪一张、哪几张；只请 SDK 重画图片的一样也没有 */
interface PlaceParams {
  readonly drawing?: { readonly drawingId: string }
  drawings?: readonly { readonly drawingId: string }[]
}

/** 把一张图片转到 angle 度，写进数据 */
export type TurnImage = (image: IDrawingSearch, angle: number) => void

const boxOf = ({ left, top, width, height, angle }: BaseObject): Box => ({ left, top, width, height, angle })
const poseOf = (image: BaseObject): Pose => ({ ...boxOf(image), flipX: image.flipX, flipY: image.flipY })

function turned(x: number, y: number, degrees: number): readonly [number, number] {
  const [sin, cos] = [Math.sin(degrees * Math.PI / 180), Math.cos(degrees * Math.PI / 180)]
  return [x * cos - y * sin, x * sin + y * cos]
}

/**
 * 图片由 before 重摆成 after（挪动、缩放、旋转、翻转），原来框着的那一块到了哪里。离中心多远要在图片自己的方向上量，横竖各按自己的倍数变；
 * 图片左右（上下）反过来了，那一块也到了另一边
 */
function followed(frame: Box, before: Pose, after: Pose): Box {
  const [x, y] = [after.width / before.width, after.height / before.height]
  const [width, height] = [frame.width * x, frame.height * y]
  const [across, down] = turned(frame.left + frame.width / 2 - before.left - before.width / 2, frame.top + frame.height / 2 - before.top - before.height / 2, -before.angle)
  const [right, below] = turned(across * (before.flipX === after.flipX ? x : -x), down * (before.flipY === after.flipY ? y : -y), after.angle)
  return { left: after.left + (after.width - width) / 2 + right, top: after.top + (after.height - height) / 2 + below, width, height, angle: after.angle }
}

/**
 * 裁剪时画的是整张，裁掉的那一块可以伸到画布、页面的边线外面。SDK 不让图片越过边线：这时在框里拖不动它，松开它自己的把手时又把越出去的宽高削掉，整张
 * 就变形了。裁剪时不受这个限制；交回改回去
 */
function crossEdges(image: DrawingImage): IDisposable {
  const limited = image.transformerConfig?.moveBoundaryEnabled ?? true
  image.transformerConfig = { ...image.transformerConfig, moveBoundaryEnabled: false }
  return toDisposable(() => {
    image.transformerConfig = { ...image.transformerConfig, moveBoundaryEnabled: limited }
  })
}

/** 这份文档的画布 */
function sceneOf(univer: Univer, unitId: string) {
  const injector = injectorOf(univer)
  return injector.has(IRenderManagerService) ? injector.get(IRenderManagerService).getRenderUnitById(unitId)?.scene : undefined
}

/** 画布上的一张图片，与它开着的裁剪框：裁剪框是画布上的另一个对象，名字是图片的加 -crop（drawing-ui） */
export function imageOnCanvas(univer: Univer, search: IDrawingSearch): { readonly image: DrawingImage | undefined, readonly frame: BaseObject | undefined } {
  const scene = sceneOf(univer, search.unitId)
  const key = getDrawingShapeKeyByDrawingSearch(search)
  const [image, frame] = [scene?.getObject(key), scene?.getObject(`${key}-crop`)]
  return { image: image instanceof DrawingImage ? image : undefined, frame: frame instanceof BaseObject ? frame : undefined }
}

/**
 * 图片重摆之后，画布上的裁剪范围照数据放回去；裁剪框开着时跟着图片走，图片看不见了就收起来；拖图片自己只在画面上动。notices 是这类编辑器里 SDK 重摆图片
 * 之后的通知；turn 是怎么把角度写进数据，不给时像 SDK 的侧栏那样通知（表格，文字文档不收只带角度的）。要在渲染完成之后装上：drawing-ui 那时才订阅同样的
 * 通知、监听裁剪的操作，排在它后面才是“摆好之后”“打开之后”。交回撤掉
 */
export function keepCropFrame(univer: Univer, unitId: string, notices: readonly PlacementNotice[], turn?: TurnImage): IDisposable {
  const injector = injectorOf(univer)
  if (!injector.has(IDrawingManagerService))
    return toDisposable(() => {})
  const drawings = injector.get(IDrawingManagerService)
  const notifyAngle: TurnImage = (image, angle) => drawings.featurePluginUpdateNotification([{ ...image, drawingType: DrawingTypeEnum.DRAWING_IMAGE, transform: { angle } }])
  let cropping: Cropping | undefined
  /** 正拖着的是正在裁剪的那张图片自己：从按下，到松手之后 SDK 各处都写过 */
  let dragging = false
  /** 正在确定、SDK 还没有重摆的那一张，与按下确定时裁剪框在哪里 */
  let confirming: { readonly search: IDrawingSearch, readonly frame: Box } | undefined
  /** 不再裁剪了，交回原来的 */
  const stop = (): Cropping | undefined => {
    const stopped = cropping
    cropping = undefined
    stopped?.during.dispose()
    return stopped
  }
  /** 松手了。挪过、缩放过的记下整张现在画在哪里；转过的先放回去，角度写进数据，由 SDK 照数据重摆 */
  const released = (image: DrawingImage): void => {
    if (cropping === undefined)
      return
    const { search, whole } = cropping
    const { angle } = image
    if (angle === whole.angle) {
      cropping = { ...cropping, whole: poseOf(image) }
      return
    }
    image.transformByState({ angle: whole.angle })
    ;(turn ?? notifyAngle)(search, angle)
  }
  const watchGestures = (canvas: NonNullable<ReturnType<typeof sceneOf>>): Subscription => {
    const transformer = canvas.getTransformerByCreate()
    return transformer.changeStart$.subscribe(({ objects }) => {
      const { image, frame } = cropping === undefined ? {} : imageOnCanvas(univer, cropping.search)
      if (image === undefined || frame === undefined || !objects.has(image.oKey))
        return
      dragging = true
      // 这时才订阅，排在 SDK 各处的后面：轮到它时它们都写过了
      const end = transformer.changeEnd$.subscribe(() => {
        end.unsubscribe()
        dragging = false
        released(image)
      })
    })
  }
  const kept = new DisposableCollection()
  kept.add(cancelCommands(univer, PLACE_COMMANDS, (params) => {
    if (!dragging || cropping === undefined)
      return false
    const { drawingId } = cropping.search
    const edit = params as PlaceParams
    if (edit.drawings === undefined)
      return edit.drawing?.drawingId === drawingId
    // 连同别的图片一起拖的，别的照写
    edit.drawings = edit.drawings.filter(drawing => drawing.drawingId !== drawingId)
    return edit.drawings.length === 0
  }))
  kept.add(afterCommand(univer, OPEN_CROP, (params) => {
    const search = params as IDrawingSearch | undefined
    if (search?.unitId !== unitId)
      return
    const scene = sceneOf(univer, unitId)
    const { image, frame } = imageOnCanvas(univer, search)
    if (scene === undefined || image === undefined || frame === undefined)
      return
    stop()
    const during = new DisposableCollection()
    during.add(crossEdges(image))
    during.add(toDisposable(watchGestures(scene)))
    cropping = { search, base: poseOf(image), whole: poseOf(image), during }
  }))
  // 确定：SDK 先写进数据、同一步里重摆图片，最后才撤掉裁剪框。从这时起它就不是正在裁剪的了，不能再画整张
  kept.add(beforeCommand(univer, CLOSE_CROP, (params) => {
    // 上一次确定没有走完的（被别处拦下）不留到这一次
    confirming = undefined
    if ((params as { readonly isCancel?: boolean } | undefined)?.isCancel === true)
      return
    const { search } = stop() ?? {}
    const { image, frame } = search === undefined ? {} : imageOnCanvas(univer, search)
    if (search !== undefined && image !== undefined && frame !== undefined)
      confirming = { search, frame: boxOf(frame) }
  }))
  /**
   * 确定之后一直没有收到重摆它的通知：数据没有变，图片还停在整张的地方。放到裁剪框刚才的地方，画的正是框里的那一块。不能看它的位置变没变：文字文档
   * 里嵌入型的留在正文里原来的地方，只挪了裁剪框、大小没变的，重摆之后还是同一个位置
   */
  const settle = (): void => {
    const image = confirming === undefined ? undefined : imageOnCanvas(univer, confirming.search).image
    if (confirming !== undefined && image !== undefined) {
      image.transformByStateCloseCropper(confirming.frame)
      sceneOf(univer, unitId)?.getTransformer()?.refreshControls()
    }
    confirming = undefined
  }
  kept.add(afterCommand(univer, CLOSE_CROP, () => {
    settle()
    const cancelled = stop()
    // 没有重摆过的，SDK 放回去的正是原来的样子
    if (cancelled?.placed === undefined)
      return
    const { image } = imageOnCanvas(univer, cancelled.search)
    image?.transformByStateCloseCropper(cancelled.placed.state)
    image?.setSrcRect(cancelled.placed.srcRect)
    // SDK 关裁剪框时已经画好选中框，那时图片还在原来的地方
    sceneOf(univer, unitId)?.getTransformer()?.refreshControls()
  }))
  const follow = (images: readonly IDrawingSearch[]): void => {
    for (const drawing of images.filter(item => item.unitId === unitId)) {
      if (confirming?.search.drawingId === drawing.drawingId && confirming.search.subUnitId === drawing.subUnitId)
        confirming = undefined
      const { image, frame } = imageOnCanvas(univer, drawing)
      const { srcRect } = (drawings.getDrawingByParam(drawing) ?? {}) as Partial<IImageData>
      image?.setSrcRect(srcRect)
      if (cropping === undefined || image === undefined || frame === undefined)
        continue
      const placed: Placed = { state: image.getState(), srcRect }
      // 横跨的行列全隐藏了，图片看不见了，没有东西可框：像按了 Esc 那样收起裁剪框。留着的话，照 0 倍跟着变，再显示时框就算不出来了
      if (image.width <= 0 || image.height <= 0) {
        cropping = { ...cropping, placed }
        injector.get(ICommandService).syncExecuteCommand(CLOSE_CROP, { isCancel: true })
        continue
      }
      image.openRenderByCropper()
      const base = poseOf(image)
      // 拖图片自己挪过、放大过的，跟着重摆的一起走；没有拖过的就在重摆成的地方
      const whole = { ...base, ...followed(cropping.whole, cropping.base, base) }
      image.transformByState(whole)
      frame.transformByState(followed(frame, cropping.whole, whole))
      const transformer = sceneOf(univer, unitId)?.getTransformer()
      transformer?.clearCopperControl()
      transformer?.createControlForCopper(frame)
      cropping = { ...cropping, base, whole, placed }
    }
  }
  for (const notice of notices) {
    const placements: Observable<readonly IDrawingSearch[]> = drawings[notice]
    kept.add(toDisposable(placements.subscribe(follow)))
  }
  kept.add(toDisposable(() => {
    stop()
  }))
  return kept
}
