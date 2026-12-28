// 裁剪过的图片（M6-P6，UR-083；doc-images/image-crop.ts 与 doc-content.ts 用）。数据里的裁剪范围 srcRect 是从整张图的四边各裁掉多少像素，随图片现在的
// 尺寸算：尺寸变成几倍，它也要变成几倍。SDK 1.0.1 有两处没有做到：
// - 缩放时 docs-drawing-ui 写进文档的只有尺寸；裁剪范围由 drawing-ui 另写一次，从画布上的图片读。两边各按文档登记一次，谁先看打开时有没有图片：
//   有图片时 drawing-ui 在前，读到的是对的；一张也没有时（新文档）它在后，读到的已经被改过，裁剪范围跳掉一大块。scaleDocImageCrops 把裁剪范围
//   接进改尺寸的同一次变更；
// - 照数据摆放图片时，画布上的 Image 按前后尺寸之比再缩一次自己的裁剪范围（engine-render 的 _updateSrcRectByTransform）。每改一次图片，SDK 先摆成
//   插入时记下的尺寸（数据里的 transform，之后不再更新）、放上数据里的裁剪范围，再摆成排版的尺寸，画出来的就偏了，下一次缩放、裁剪又从偏了的算起。
//   keepDocImageCrops 在摆好之后照数据放回去。
// 裁剪框开着时，画布一变宽变窄（关上侧栏、改窗口大小）或者缩放，页面重新居中，SDK 只照排版重摆图片，裁剪框留在原地；接着确定（缩放时 SDK 自己确定），
// 裁出来的就不是框里的那一块（UR-088）。keepDocImageCrops 让图片仍画整张、裁剪框跟着它走；按 Esc 取消时 SDK 把图片放回打开裁剪时的地方，也照现在的
// 排版改过来
import type { IDisposable, IDocumentData, IDrawingSearch, ISrcRect, JSONXActions, Nullable, Univer } from '@univerjs/core'
import type { IImageData } from '@univerjs/drawing'
import { DisposableCollection, JSON1, JSONX, toDisposable } from '@univerjs/core'
import { getDrawingShapeKeyByDrawingSearch, IDrawingManagerService } from '@univerjs/drawing'
import { BaseObject, Image as DrawingImage, IRenderManagerService } from '@univerjs/engine-render'
import { afterCommand, beforeCommand } from './commands.ts'
import { injectorOf } from './injector.ts'

/** drawing-ui 打开、关上裁剪框的操作（1.0.1）；这里不引用它的包，数据与参数照它的写 */
const OPEN_CROP = 'sheet.operation.open-image-crop'
const CLOSE_CROP = 'sheet.operation.close-image-crop'

/** 图片数据里用到的两项 */
interface CroppedDrawing {
  readonly srcRect?: Nullable<ISrcRect>
  readonly docTransform?: { readonly size: { readonly width?: Nullable<number>, readonly height?: Nullable<number> } }
}

/** 一次变更里改到的：图片的新尺寸，另外写了裁剪范围的图片 */
function changedImages(actions: JSONXActions): { readonly sizes: ReadonlyMap<string, { readonly width: number, readonly height: number }>, readonly cropped: ReadonlySet<string> } {
  const sizes = new Map<string, { readonly width: number, readonly height: number }>()
  const cropped = new Set<string>()
  const cursor = JSON1.type.readCursor(actions)
  cursor.traverse(null, ({ i: value }) => {
    const [root, drawingId, key, part, ...rest] = cursor.getPath()
    if (root !== 'drawings' || typeof drawingId !== 'string')
      return
    if (key === 'srcRect')
      cropped.add(drawingId)
    else if (key === 'docTransform' && part === 'size' && rest.length === 0 && value !== undefined)
      sizes.set(drawingId, value as { width: number, height: number })
  })
  return { sizes, cropped }
}

/**
 * 变更 actions 改了裁剪过的图片的尺寸、却没有写它的裁剪范围时，按同样的倍数接上，交回接好的一整份；没有这样的图片时为 undefined。
 * drawings 是变更之前的图片数据。撤销、重做的变更里两样都有，不动
 */
export function scaleDocImageCrops(drawings: IDocumentData['drawings'], actions: unknown): JSONXActions | undefined {
  const before = actions as JSONXActions
  if (JSONX.isNoop(before))
    return undefined
  const { sizes, cropped } = changedImages(before)
  const scaled = [...sizes].flatMap(([drawingId, size]) => {
    const { srcRect, docTransform } = (drawings?.[drawingId] ?? {}) as CroppedDrawing
    const [x, y] = [size.width / (docTransform?.size.width ?? 0), size.height / (docTransform?.size.height ?? 0)]
    if (cropped.has(drawingId) || srcRect === undefined || srcRect === null || !Number.isFinite(x) || !Number.isFinite(y))
      return []
    const { left = 0, top = 0, right = 0, bottom = 0 } = srcRect
    return [JSONX.getInstance().replaceOp(['drawings', drawingId, 'srcRect'], srcRect, { ...srcRect, left: left * x, top: top * y, right: right * x, bottom: bottom * y })]
  })
  return scaled.length === 0 ? undefined : scaled.reduce<JSONXActions>((all, action) => JSONX.compose(all, action), before)
}

/** 这份文档的画布 */
function sceneOf(univer: Univer, unitId: string) {
  const injector = injectorOf(univer)
  return injector.has(IRenderManagerService) ? injector.get(IRenderManagerService).getRenderUnitById(unitId)?.scene : undefined
}

/** 画布上的一张图片，与它开着的裁剪框：裁剪框是画布上的另一个对象，名字是图片的加 -crop（drawing-ui） */
function onCanvas(univer: Univer, search: IDrawingSearch): { readonly image: DrawingImage | undefined, readonly frame: BaseObject | undefined } {
  const scene = sceneOf(univer, search.unitId)
  const key = getDrawingShapeKeyByDrawingSearch(search)
  const [image, frame] = [scene?.getObject(key), scene?.getObject(`${key}-crop`)]
  return { image: image instanceof DrawingImage ? image : undefined, frame: frame instanceof BaseObject ? frame : undefined }
}

/**
 * SDK 每次照数据摆放图片之后，把画布上的裁剪范围放回数据里的那一份；正在裁剪的仍画整张，裁剪框跟着图片挪。要在渲染完成之后装上：drawing-ui 那时
 * 才订阅同一个通知、监听裁剪的操作，排在它后面才是“摆好之后”“打开之后”。交回撤掉
 */
export function keepDocImageCrops(univer: Univer, unitId: string): IDisposable {
  const injector = injectorOf(univer)
  if (!injector.has(IDrawingManagerService))
    return toDisposable(() => {})
  const drawings = injector.get(IDrawingManagerService)
  const dataOf = (search: IDrawingSearch) => drawings.getDrawingByParam(search) as Nullable<Partial<IImageData>>
  /** 正在裁剪的一张，与它整张画在哪里：裁剪框按离它多远算裁掉多少 */
  let cropping: { readonly search: IDrawingSearch, readonly left: number, readonly top: number } | undefined
  const kept = new DisposableCollection()
  kept.add(afterCommand(univer, OPEN_CROP, (params) => {
    const { image, frame } = onCanvas(univer, params as IDrawingSearch)
    if (image !== undefined && frame !== undefined && (params as IDrawingSearch).unitId === unitId)
      cropping = { search: params as IDrawingSearch, left: image.left, top: image.top }
  }))
  // 确定：SDK 先写进文档、同一步里重摆图片，最后才撤掉裁剪框。从这时起它就不是正在裁剪的了，不能再画整张
  kept.add(beforeCommand(univer, CLOSE_CROP, (params) => {
    if ((params as { readonly isCancel?: boolean } | undefined)?.isCancel !== true)
      cropping = undefined
  }))
  kept.add(afterCommand(univer, CLOSE_CROP, () => {
    const cancelled = cropping
    cropping = undefined
    if (cancelled === undefined)
      return
    const data = dataOf(cancelled.search)
    const { image } = onCanvas(univer, cancelled.search)
    if (image === undefined || data?.transform === undefined || data.transform === null)
      return
    image.transformByStateCloseCropper(data.transform)
    image.setSrcRect(data.srcRect)
  }))
  kept.add(toDisposable(drawings.refreshTransform$.subscribe((placed) => {
    for (const drawing of placed.filter(item => item.unitId === unitId)) {
      const { image, frame } = onCanvas(univer, drawing)
      image?.setSrcRect(dataOf(drawing)?.srcRect)
      if (cropping === undefined || image === undefined || frame === undefined)
        continue
      image.openRenderByCropper()
      frame.translate(frame.left + image.left - cropping.left, frame.top + image.top - cropping.top)
      const transformer = sceneOf(univer, unitId)?.getTransformer()
      transformer?.clearCopperControl()
      transformer?.createControlForCopper(frame)
      cropping = { ...cropping, left: image.left, top: image.top }
    }
  })))
  return kept
}

/** 这几张图片里有没有正在裁剪的 */
export function docImageCropOpen(univer: Univer, unitId: string, drawingIds: readonly string[]): boolean {
  return drawingIds.some(drawingId => onCanvas(univer, { unitId, subUnitId: unitId, drawingId }).frame !== undefined)
}
