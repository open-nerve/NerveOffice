// 裁剪过的图片（M6-P6，UR-083；doc-images/image-crop.ts 与 doc-content.ts 用）。数据里的裁剪范围 srcRect 是从整张图的四边各裁掉多少像素，随图片现在的
// 尺寸算：尺寸变成几倍，它也要变成几倍。SDK 1.0.1 有两处没有做到：
// - 缩放时 docs-drawing-ui 写进文档的只有尺寸；裁剪范围由 drawing-ui 另写一次，从画布上的图片读。打开时就有的图片它排在前面，读到的是对的；后来插入的
//   它排在后面，读到的已经被改过，裁剪范围跳掉一大块。scaleDocImageCrops 把裁剪范围接进改尺寸的同一次变更；
// - 照数据摆放图片时，画布上的 Image 按前后尺寸之比再缩一次自己的裁剪范围（engine-render 的 _updateSrcRectByTransform）。每改一次图片，SDK 先摆成
//   插入时记下的尺寸（数据里的 transform，之后不再更新）、放上数据里的裁剪范围，再摆成排版的尺寸，画出来的就偏了，下一次缩放、裁剪又从偏了的算起。
//   keepDocImageCrops 在摆好之后照数据放回去
import type { IDisposable, IDocumentData, ISrcRect, JSONXActions, Nullable, Univer } from '@univerjs/core'
import type { IImageData } from '@univerjs/drawing'
import { JSON1, JSONX, toDisposable } from '@univerjs/core'
import { getDrawingShapeKeyByDrawingSearch, IDrawingManagerService } from '@univerjs/drawing'
import { Image as DrawingImage, IRenderManagerService } from '@univerjs/engine-render'
import { injectorOf } from './injector.ts'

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

/** 这份文档的画布上名字是 key 的对象 */
function objectOn(univer: Univer, unitId: string, key: string): unknown {
  const injector = injectorOf(univer)
  return injector.has(IRenderManagerService) ? injector.get(IRenderManagerService).getRenderUnitById(unitId)?.scene.getObject(key) ?? undefined : undefined
}

/**
 * SDK 每次照数据摆放图片之后，把画布上的裁剪范围放回数据里的那一份。要在渲染完成之后装上：drawing-ui 那时才订阅同一个通知，排在它后面才是
 * “摆好之后”。交回撤掉
 */
export function keepDocImageCrops(univer: Univer, unitId: string): IDisposable {
  const injector = injectorOf(univer)
  if (!injector.has(IDrawingManagerService))
    return toDisposable(() => {})
  const drawings = injector.get(IDrawingManagerService)
  return toDisposable(drawings.refreshTransform$.subscribe((placed) => {
    for (const drawing of placed.filter(item => item.unitId === unitId)) {
      const image = objectOn(univer, unitId, getDrawingShapeKeyByDrawingSearch(drawing))
      if (image instanceof DrawingImage)
        image.setSrcRect((drawings.getDrawingByParam(drawing) as Nullable<Partial<IImageData>>)?.srcRect)
    }
  }))
}

/** 这几张图片里有没有正在裁剪的：裁剪框是画布上的一个对象，名字是图片的加 -crop（drawing-ui） */
export function docImageCropOpen(univer: Univer, unitId: string, drawingIds: readonly string[]): boolean {
  return drawingIds.some(drawingId => objectOn(univer, unitId, `${getDrawingShapeKeyByDrawingSearch({ unitId, subUnitId: unitId, drawingId })}-crop`) !== undefined)
}
