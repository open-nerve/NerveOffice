// 裁剪用例的颜色核对（crop-colors.ts）：拿真实的样本图片叠在几种底色上、裁出一块，看认不认得对
import type { Color } from './crop-colors.ts'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { cropMismatches } from './crop-colors.ts'

const SAMPLE = fileURLToPath(new URL('../../../apps/api/src/modules/assets/testdata/rgba-text.png', import.meta.url))
const WHITE: Color = [255, 255, 255]
/** 系统的选中色：macOS 的浏览器、Linux 的 Chromium（2026-12-28 从截图里量的） */
const MAC: Color = [179, 215, 255]
const LINUX: Color = [51, 103, 209]

/** 整张 120×80，裁掉左边、上边之后留下的一块，四周各收 2 像素（与真实的截图一样），底下是 under */
async function shot(under: Color, left: number, top: number) {
  const [width, height] = [120 - left - 4, 80 - top - 4]
  const [r, g, b] = under
  const { data } = await sharp(SAMPLE).flatten({ background: { r, g, b } }).resize(120, 80, { fit: 'fill', kernel: 'nearest' }).extract({ left: left + 2, top: top + 2, width, height }).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  return { data, width, height, x: 2, y: 2, left, top, fullWidth: 120, fullHeight: 80 }
}

describe('裁剪用例的颜色核对', () => {
  it.each([['没有选中', WHITE, MAC], ['选中了，macOS 的选中色', MAC, MAC], ['没有选中，Linux 上', WHITE, LINUX], ['选中了，Linux 上 Chromium 的选中色', LINUX, LINUX]])('%s：整张、裁过的都认得对', async (_name, under, selection) => {
    for (const [left, top] of [[0, 0], [50, 10], [20, 30]] as const)
      expect(cropMismatches(await shot(under, left, top), selection), `裁掉左 ${left}、上 ${top}`).toEqual([])
  })

  it.each([WHITE, MAC, LINUX])('底下是 %j 时，差了 20 像素、右上那一块画成了蓝都看得出来', async (...under) => {
    const color = under as unknown as Color
    const right = await shot(color, 20, 0)
    expect(cropMismatches({ ...right, left: 0 }, color)).not.toEqual([])
    const blue = await sharp({ create: { width: 116, height: 76, channels: 4, background: 'rgb(30, 80, 160)' } }).raw().toBuffer()
    const wrong = cropMismatches({ ...await shot(color, 0, 0), data: blue }, color)
    expect(wrong.length).toBeGreaterThan(100)
    expect(wrong.filter(item => item.endsWith('应是绿，画的是 rgb(30, 80, 160)')).length).toBeGreaterThan(50)
  })

  it('底下透出的既不是白的、也不是选中色：不认', async () => {
    expect(cropMismatches(await shot([0, 0, 0], 0, 0), MAC)).not.toEqual([])
  })
})
