// 表格里裁剪过的图片，不拖把手而是别的办法改了大小（M6-P6，DEF-119）。拖把手时 SDK 从画布上读，尺寸与裁剪范围一起写；1.0.1 另有几条路只写尺寸：
// - 右侧面板里填宽度、高度；
// - 图片设成“与单元格一起移动和调整大小”之后，行列一变（改行高列宽、插入删除行列、自动行高），按格子重算尺寸。
// 数据里的裁剪范围还是原来的像素数，裁掉的又露出一截。这里按同样的倍数接进同一次变更，撤销、重做仍各一步。
// 横跨的行列全隐藏了（或者被筛掉），SDK 把那一边的尺寸算成 0，有时是负的，当即写进数据，不进撤销。照 0 倍去乘，裁剪范围就没有了，再显示也回不来：
// 这时先不动，记着看得见的时候多大，再显示出来同它比。撤销、重做不经过这里，直接把裁剪范围换回去，所以记的是“裁掉这么多时有多大”，不是最近一次
// 有多大。隐藏着存下、重开之后才显示的，按没有改过大小算
import type { IDisposable, ISrcRect, Nullable, Univer } from '@univerjs/core'
import type { ISheetImage } from '@univerjs/sheets-drawing'
import type { ImageSize } from './crop-range.ts'
import { DisposableCollection, toDisposable } from '@univerjs/core'
import { IDrawingManagerService } from '@univerjs/drawing'
import { ISheetDrawingService, SetSheetDrawingCommand, SheetDrawingTransformPlanService } from '@univerjs/sheets-drawing'
import { beforeCommand } from './commands.ts'
import { scaledCrop, visibleLength } from './crop-range.ts'
import { injectorOf } from './injector.ts'

type Image = Pick<ISheetImage, 'srcRect' | 'transform'>
/** SetSheetDrawingCommand 的参数里用到的：给了哪几样改哪几样 */
interface ImageEdits { readonly unitId: string, drawings: readonly (Partial<Image> & Pick<ISheetImage, 'unitId' | 'subUnitId' | 'drawingId'>)[] }

/** 看得见的尺寸：看不见的一边用 last 的 */
function visibleSize(size: Nullable<ImageSize>, last: Nullable<ImageSize>): ImageSize {
  return { width: visibleLength(size?.width) ?? last?.width, height: visibleLength(size?.height) ?? last?.height }
}

/** 装上：创建表格之后调用，编辑时才要。交回撤掉 */
export function scaleSheetImageCrops(univer: Univer, unitId: string): IDisposable {
  const injector = injectorOf(univer)
  if (!injector.has(SheetDrawingTransformPlanService))
    return toDisposable(() => {})
  const services = [injector.get(ISheetDrawingService), injector.get(IDrawingManagerService)]
  /** 每张图片裁掉这么多时，看得见的尺寸：左右裁多少对着宽，上下裁多少对着高 */
  const widths = new Map<string, Nullable<number>>()
  const heights = new Map<string, Nullable<number>>()
  const across = (key: string, { left, right }: ISrcRect): string => `${key} ${left ?? 0} ${right ?? 0}`
  const down = (key: string, { top, bottom }: ISrcRect): string => `${key} ${top ?? 0} ${bottom ?? 0}`
  const remember = (key: string, crop: ISrcRect, { width, height }: ImageSize): void => {
    widths.set(across(key, crop), width)
    heights.set(down(key, crop), height)
  }
  /** 这张图片的尺寸要写成 size，裁剪范围该是多少；用不着改的为 undefined */
  const croppedAt = (key: string, image: Nullable<Image>, size: Nullable<ImageSize>): ISrcRect | undefined => {
    const crop = image?.srcRect
    if (crop === undefined || crop === null)
      return undefined
    const before = visibleSize(image?.transform, { width: widths.get(across(key, crop)), height: heights.get(down(key, crop)) })
    const srcRect = scaledCrop(crop, before, size)
    remember(key, crop, before)
    remember(key, srcRect ?? crop, visibleSize(size, before))
    return srcRect
  }
  const kept = new DisposableCollection()
  kept.add(beforeCommand(univer, SetSheetDrawingCommand.id, (params) => {
    const edits = params as ImageEdits | undefined
    if (edits?.unitId !== unitId)
      return
    edits.drawings = edits.drawings.map((edit) => {
      const image = services[0]?.getDrawingByParam(edit) as Nullable<Image>
      // 拖把手、确定裁剪时另写了裁剪范围，照写
      const srcRect = 'srcRect' in edit || edit.transform === undefined ? undefined : croppedAt(`${edit.subUnitId}/${edit.drawingId}`, image, { ...image?.transform, ...edit.transform })
      return srcRect === undefined ? edit : { ...edit, srcRect }
    })
  }))
  kept.add(injector.get(SheetDrawingTransformPlanService).register({
    transform: (plan) => {
      if (plan.unitId !== unitId)
        return
      for (const [drawingId, update] of plan.updates) {
        const image = plan.originals.get(drawingId) as Nullable<Image>
        const srcRect = croppedAt(`${plan.subUnitId}/${drawingId}`, image, update.transform)
        if (srcRect === undefined)
          continue
        plan.updates.set(drawingId, { ...update, srcRect })
        // 自动行高不进撤销，SDK 直接改数据里的尺寸与位置：裁剪范围也直接改
        if (plan.mode === 'refresh') {
          for (const service of services) {
            const drawing = service.getDrawingByParam({ unitId, subUnitId: plan.subUnitId, drawingId }) as Nullable<Image>
            if (drawing !== null && drawing !== undefined)
              drawing.srcRect = srcRect
          }
        }
      }
    },
  }))
  return kept
}
