// 图片的裁剪框跟着图片走（M6-P6，UR-088、DEF-115），两类编辑器共用。裁剪框开着时图片可能被重摆：文字文档的画布变宽变窄（关上侧栏、改窗口大小）或者
// 缩放，页面重新居中；撤销、重做图片自己的缩放、挪动与旋转。SDK 1.0.1 只照数据重摆图片，裁剪框留在原地，接着确定（缩放画布时 SDK 自己确定），裁出来的
// 就不是框里的那一块。这里让图片仍画整张，裁剪框跟着它，始终框着图片上的同一块；按 Esc 取消时 SDK 把图片放回打开裁剪时的地方，重摆过的改放到重摆之后
// 该在的地方。
// 图片重摆成什么样由 SDK 定，这里只看画布上的结果：宽高变了，画布上的裁剪范围按同样的倍数跟着变（engine-render 的 Image 自己做），所以不读各自的数据
import type { IDisposable, IDrawingSearch, Univer } from '@univerjs/core'
import type { Observable } from 'rxjs'
import { DisposableCollection, toDisposable } from '@univerjs/core'
import { getDrawingShapeKeyByDrawingSearch, IDrawingManagerService } from '@univerjs/drawing'
import { BaseObject, Image as DrawingImage, IRenderManagerService } from '@univerjs/engine-render'
import { afterCommand, beforeCommand } from './commands.ts'
import { injectorOf } from './injector.ts'

/** drawing-ui 打开、关上裁剪框的操作（1.0.1）；这里不引用它的包，参数照它的写 */
const OPEN_CROP = 'sheet.operation.open-image-crop'
const CLOSE_CROP = 'sheet.operation.close-image-crop'

/** SDK 重摆图片之后的两种通知：refreshTransform$ 是位置重新算过（重新排版、行高列宽变了），update$ 是图片的数据改了（表格的撤销与重做） */
export type PlacementNotice = 'refreshTransform$' | 'update$'

/** 画布上的一块：没有转之前的左上角与宽高，绕自己的中心转过的角度 */
type Box = Pick<BaseObject, 'left' | 'top' | 'width' | 'height' | 'angle'>

/** 不画整张时，图片在画布上的样子 */
type Placed = Pick<DrawingImage, 'srcRect'> & { readonly state: ReturnType<DrawingImage['getState']> }

/** 正在裁剪的一张 */
interface Cropping {
  readonly search: IDrawingSearch
  /** 它整张画在哪里、多大：确定时 SDK 按裁剪框与它的相对位置算裁掉多少 */
  readonly whole: Box
  /** 打开裁剪之后最近一次重摆成的样子；没有重摆过时没有 */
  readonly placed?: Placed
}

const boxOf = ({ left, top, width, height, angle }: BaseObject): Box => ({ left, top, width, height, angle })

function turned(x: number, y: number, degrees: number): readonly [number, number] {
  const [sin, cos] = [Math.sin(degrees * Math.PI / 180), Math.cos(degrees * Math.PI / 180)]
  return [x * cos - y * sin, x * sin + y * cos]
}

/** 图片由 before 重摆成 after（挪动、缩放、旋转），原来框着的那一块到了哪里。离中心多远要在图片自己的方向上量，横竖各按自己的倍数变 */
function followed(frame: Box, before: Box, after: Box): Box {
  const [x, y] = [after.width / before.width, after.height / before.height]
  const [width, height] = [frame.width * x, frame.height * y]
  const [across, down] = turned(frame.left + frame.width / 2 - before.left - before.width / 2, frame.top + frame.height / 2 - before.top - before.height / 2, -before.angle)
  const [right, below] = turned(across * x, down * y, after.angle)
  return { left: after.left + (after.width - width) / 2 + right, top: after.top + (after.height - height) / 2 + below, width, height, angle: after.angle }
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
 * 裁剪框开着时，图片重摆之后让裁剪框跟着它。notices 是这类编辑器里 SDK 重摆图片之后的通知。要在渲染完成之后装上：drawing-ui 那时才订阅同样的通知、监听
 * 裁剪的操作，排在它后面才是“摆好之后”“打开之后”。交回撤掉
 */
export function keepCropFrame(univer: Univer, unitId: string, notices: readonly PlacementNotice[]): IDisposable {
  const injector = injectorOf(univer)
  if (!injector.has(IDrawingManagerService))
    return toDisposable(() => {})
  const drawings = injector.get(IDrawingManagerService)
  let cropping: Cropping | undefined
  const kept = new DisposableCollection()
  kept.add(afterCommand(univer, OPEN_CROP, (params) => {
    const search = params as IDrawingSearch | undefined
    if (search?.unitId !== unitId)
      return
    const { image, frame } = imageOnCanvas(univer, search)
    if (image !== undefined && frame !== undefined)
      cropping = { search, whole: boxOf(image) }
  }))
  // 确定：SDK 先写进数据、同一步里重摆图片，最后才撤掉裁剪框。从这时起它就不是正在裁剪的了，不能再画整张
  kept.add(beforeCommand(univer, CLOSE_CROP, (params) => {
    if ((params as { readonly isCancel?: boolean } | undefined)?.isCancel !== true)
      cropping = undefined
  }))
  kept.add(afterCommand(univer, CLOSE_CROP, () => {
    const cancelled = cropping
    cropping = undefined
    // 没有重摆过的，SDK 放回去的正是原来的样子
    if (cancelled?.placed === undefined)
      return
    const { image } = imageOnCanvas(univer, cancelled.search)
    image?.transformByStateCloseCropper(cancelled.placed.state)
    image?.setSrcRect(cancelled.placed.srcRect)
    // SDK 关裁剪框时已经画好选中框，那时图片还在原来的地方
    sceneOf(univer, unitId)?.getTransformer()?.refreshControls()
  }))
  const follow = (placed: readonly IDrawingSearch[]): void => {
    for (const drawing of placed.filter(item => item.unitId === unitId)) {
      const { image, frame } = imageOnCanvas(univer, drawing)
      if (cropping === undefined || image === undefined || frame === undefined)
        continue
      const { srcRect } = image
      const state = image.getState()
      image.openRenderByCropper()
      const whole = boxOf(image)
      frame.transformByState(followed(frame, cropping.whole, whole))
      const transformer = sceneOf(univer, unitId)?.getTransformer()
      transformer?.clearCopperControl()
      transformer?.createControlForCopper(frame)
      cropping = { search: cropping.search, whole, placed: { state, srcRect } }
    }
  }
  for (const notice of notices) {
    const placements: Observable<readonly IDrawingSearch[]> = drawings[notice]
    kept.add(toDisposable(placements.subscribe(follow)))
  }
  return kept
}
