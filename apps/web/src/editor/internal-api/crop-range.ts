// 裁剪过的图片改了大小，裁剪范围该变成多少（M6-P6，UR-083、DEF-119；doc-image-crop.ts 与 sheet-image-crop.ts 共用）。数据里的 srcRect 是从整张图的四边
// 各裁掉多少像素，随图片现在的尺寸算：尺寸变成几倍，它也要变成几倍，不然裁掉的又露出一截
import type { ISrcRect, Nullable } from '@univerjs/core'

/** 图片现在的尺寸，算不出倍数的一边没有 */
export interface ImageSize {
  readonly width?: Nullable<number>
  readonly height?: Nullable<number>
}

/** 尺寸由 before 变成 after，裁剪范围是多少；没有裁剪过、缺了尺寸的为 undefined */
export function scaledCrop(srcRect: Nullable<ISrcRect>, before: Nullable<ImageSize>, after: Nullable<ImageSize>): ISrcRect | undefined {
  const [x, y] = [(after?.width ?? Number.NaN) / (before?.width ?? 0), (after?.height ?? Number.NaN) / (before?.height ?? 0)]
  if (srcRect === undefined || srcRect === null || !Number.isFinite(x) || !Number.isFinite(y))
    return undefined
  const { left = 0, top = 0, right = 0, bottom = 0 } = srcRect
  return { ...srcRect, left: left * x, top: top * y, right: right * x, bottom: bottom * y }
}
