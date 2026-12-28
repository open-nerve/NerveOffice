// 裁剪用例怎么核对画出来的颜色（doc-images.ts 的 expectCropPainted 用）：图片是样本 rgba-text.png，截图里隔几个像素取一点，照裁剪范围与尺寸算出那里应当
// 是什么颜色，与画出来的比。右上那一块是半透明的：没选中时底下是白的，选中时底下铺着系统的选中色，macOS 上是浅蓝，Linux 的 Chromium 上是深蓝，透出来的
// 不一样，所以照叠出来的颜色比，不看“像不像绿”。纯计算；系统的选中色由 doc-images.ts 在页面里读
import type { Buffer } from 'node:buffer'

/** 红、绿、蓝 */
export type Color = readonly [number, number, number]

/** 样本的三种颜色，最后一个数是不透明度 */
const COLORS = { 红: [240, 20, 60, 1], 蓝: [30, 80, 160, 1], 绿: [30, 160, 70, 90 / 255] } as const
type Name = keyof typeof COLORS

const WHITE: Color = [255, 255, 255]
/** 每个通道差多少以内算同一种颜色：缩放、颜色管理会差一点。最难分的是蓝与叠在深蓝上的绿，绿的通道差 43 */
const SAME = 24
/** 隔几个像素取一点 */
const STEP = 4
/** 离两种颜色的交界多近就不看（像素）：交界处两种颜色混在一起 */
const EDGE = 3

/** 图片的一块截图（RGBA），与图片裁掉了多少 */
export interface CropShot {
  readonly data: Buffer
  readonly width: number
  readonly height: number
  /** 截图的左上角在图片里的哪里 */
  readonly x: number
  readonly y: number
  /** 从整张图的左边、上边各裁掉多少，整张多大 */
  readonly left: number
  readonly top: number
  readonly fullWidth: number
  readonly fullHeight: number
}

/** 样本的样子：上面一半从左到右是红（三分之一）、蓝、绿（八分之五起），下面一半全蓝。u、v 是横竖的比例 */
function nameAt(u: number, v: number): Name {
  if (v > 1 / 2)
    return '蓝'
  if (u < 1 / 3)
    return '红'
  return u < 5 / 8 ? '蓝' : '绿'
}

/** 底下是 under 时画成什么颜色 */
function over(name: Name, under: Color): Color {
  const [red, green, blue, alpha] = COLORS[name]
  return [red * alpha + under[0] * (1 - alpha), green * alpha + under[1] * (1 - alpha), blue * alpha + under[2] * (1 - alpha)]
}

/** 画得不对的地方，对的为空；selection 是系统的选中色 */
export function cropMismatches({ data, width, height, ...shot }: CropShot, selection: Color): string[] {
  const wrong: string[] = []
  for (let row = 0; row < height; row += STEP) {
    for (let column = 0; column < width; column += STEP) {
      const [x, y] = [shot.x + column + 0.5, shot.y + row + 0.5]
      const at = (dx: number, dy: number): Name => nameAt((x + dx + shot.left) / shot.fullWidth, (y + dy + shot.top) / shot.fullHeight)
      const name = at(0, 0)
      if ([at(-EDGE, 0), at(EDGE, 0), at(0, -EDGE), at(0, EDGE)].some(near => near !== name))
        continue
      const offset = (row * width + column) * 4
      const painted = [...data.subarray(offset, offset + 3)]
      if (![WHITE, selection].some(under => over(name, under).every((value, channel) => Math.abs(value - (painted[channel] ?? 0)) <= SAME)))
        wrong.push(`(${Math.round(x)}, ${Math.round(y)}) 应是${name}，画的是 rgb(${painted.join(', ')})`)
    }
  }
  return wrong
}
