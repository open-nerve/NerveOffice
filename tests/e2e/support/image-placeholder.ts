// 图片读不出来、读不到了时画的占位（apps/web 的 editor/images/unavailable.svg：浅灰底上两道灰线）。两类编辑器同一张，
// doc-images.ts 与 image-editor.ts 都用：只看“红蓝两色没有了”分不出换成了占位还是整块没有画
import type { Buffer } from 'node:buffer'

/** 两道线的颜色 */
const LINE = [107, 114, 128] as const
/** 截图里的颜色与它差多少以内算是 */
const TOLERANCE = 12

/** 截图（RGBA）里有多少个像素是占位的线 */
export function placeholderPixels(data: Buffer): number {
  let found = 0
  for (let offset = 0; offset < data.length; offset += 4) {
    if (LINE.every((value, channel) => Math.abs((data[offset + channel] ?? 0) - value) <= TOLERANCE))
      found += 1
  }
  return found
}
