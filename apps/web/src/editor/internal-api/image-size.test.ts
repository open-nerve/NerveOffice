// 插进文档之前的核对与缩放（image-size.ts，M6-P4 S4 从 image-input-insert.ts 抽出）
import { describe, expect, it } from 'vitest'
import { fitImageSize, platformImage } from './image-size.ts'

const ORIGIN = 'https://docs.example'
const PATH = '/api/assets/11111111-1111-4111-8111-111111111111'

describe('核对上传响应里的图片', () => {
  it('本平台的地址（相对的与本站的绝对地址）都换成相对的', () => {
    for (const source of [PATH, `${ORIGIN}${PATH}`])
      expect(platformImage({ source, width: 8, height: 6 }, ORIGIN)).toEqual({ source: PATH, width: 8, height: 6 })
  })

  it.each([
    ['别的站点', { source: `https://other.example${PATH}`, width: 8, height: 6 }],
    ['data 地址', { source: 'data:image/png;base64,AA==', width: 8, height: 6 }],
    ['宽为 0', { source: PATH, width: 0, height: 6 }],
    ['高不是整数', { source: PATH, width: 8, height: 1.5 }],
    ['一边太长', { source: PATH, width: 8193, height: 1 }],
    ['像素太多', { source: PATH, width: 8000, height: 8000 }],
  ])('%s：不收', (_name, image) => {
    expect(platformImage(image, ORIGIN)).toBeUndefined()
  })
})

describe('缩放', () => {
  it('等比缩到 500×500 以内，小的不放大', () => {
    expect(fitImageSize({ width: 1000, height: 400 })).toEqual({ width: 500, height: 200 })
    expect(fitImageSize({ width: 200, height: 2000 })).toEqual({ width: 50, height: 500 })
    expect(fitImageSize({ width: 120, height: 80 })).toEqual({ width: 120, height: 80 })
  })
})
