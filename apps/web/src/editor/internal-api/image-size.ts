// 插进文档之前对一张图片的核对与缩放（表格的浮动图片与文字文档的图片共用，M6-P4 S4 从 image-input-insert.ts 抽出）：
// 地址与尺寸都来自上传的响应，不发请求、不读取来源；缩放的上限照 SDK 插入图片时的（@univerjs/drawing）
import { ASSET_MAX_PIXELS, ASSET_MAX_SIDE, isPlatformAssetAddress } from '@nerve-office/contracts'
import { DRAWING_IMAGE_HEIGHT_LIMIT, DRAWING_IMAGE_WIDTH_LIMIT } from '@univerjs/drawing'

export interface PlatformImage {
  readonly source: string
  readonly width: number
  readonly height: number
}

/** 本平台的图片：地址换成相对的，尺寸在上传允许的范围里；不是时为 undefined */
export function platformImage({ source, width, height }: PlatformImage, origin: string): PlatformImage | undefined {
  if (!isPlatformAssetAddress(source, origin) || !Number.isInteger(width) || !Number.isInteger(height)
    || width < 1 || height < 1 || width > ASSET_MAX_SIDE || height > ASSET_MAX_SIDE || width * height > ASSET_MAX_PIXELS) {
    return undefined
  }
  return { source: source.startsWith('/') ? source : source.slice(origin.length), width, height }
}

/** 等比缩到 SDK 插入图片的上限以内；本来就小的不放大 */
export function fitImageSize({ width, height }: Pick<PlatformImage, 'width' | 'height'>): Pick<PlatformImage, 'width' | 'height'> {
  const scale = Math.min(1, DRAWING_IMAGE_WIDTH_LIMIT / width, DRAWING_IMAGE_HEIGHT_LIMIT / height)
  return { width: width * scale, height: height * scale }
}
