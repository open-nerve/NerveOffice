// 裁剪过的图片改了大小，裁剪范围该变成多少（M6-P6，UR-083、DEF-119；doc-image-crop.ts 与 sheet-image-crop.ts 共用）。数据里的 srcRect 是从整张图的四边
// 各裁掉多少像素，随图片现在的尺寸算：尺寸变成几倍，它也要变成几倍，不然裁掉的又露出一截
import type { ISrcRect, Nullable } from '@univerjs/core'

/** 图片的尺寸；不知道多大的一边没有 */
export interface ImageSize {
  readonly width?: Nullable<number>
  readonly height?: Nullable<number>
}

/** 看得见的一边有多长；没有写的、算成 0 或者负的（横跨的行列都隐藏了，SDK 就这样算）都不算 */
export function visibleLength(length: Nullable<number>): number | undefined {
  return length !== undefined && length !== null && length > 0 ? length : undefined
}

/** 一边由 before 变成 after 是几倍；有一头不知道时照旧 */
function times(before: Nullable<number>, after: Nullable<number>): number {
  const [was, now] = [visibleLength(before), visibleLength(after)]
  return was === undefined || now === undefined ? 1 : now / was
}

/** 尺寸由 before 变成 after，裁剪范围是多少，横竖各算各的；没有裁剪过、用不着改的为 undefined */
export function scaledCrop(srcRect: Nullable<ISrcRect>, before: Nullable<ImageSize>, after: Nullable<ImageSize>): ISrcRect | undefined {
  const [x, y] = [times(before?.width, after?.width), times(before?.height, after?.height)]
  if (srcRect === undefined || srcRect === null || (x === 1 && y === 1))
    return undefined
  const { left = 0, top = 0, right = 0, bottom = 0 } = srcRect
  return { ...srcRect, left: left * x, top: top * y, right: right * x, bottom: bottom * y }
}
