// data: 地址里的图片（M6-P4 S6 spec §5.4）：取出来上传（inline-images.ts），网页的占位图不算图片（html-blocks.ts）
import { ASSET_MAX_BYTES } from '@nerve-office/contracts'

const DATA_IMAGE = /^\s*data:image\/(png|jpe?g|webp|gif);(?:[\w-]+=[\w.-]*;)*base64,([\s\S]+)$/i
/** 网页的占位图：一两个像素的透明图，解码之后不到这么多字节 */
const PLACEHOLDER_BYTES = 128
/** 编码之后超过它的不会是占位图，不必解码 */
const PLACEHOLDER_LENGTH = 1024
/** 编码之后超过它的，解码出来一定比上传的上限大，同样不必解码 */
const UPLOAD_LENGTH = Math.ceil(ASSET_MAX_BYTES / 3) * 4

export interface DataImage {
  /** 文件名的后缀 */
  readonly extension: 'png' | 'jpg' | 'webp' | 'gif'
  readonly type: string
  readonly bytes: Uint8Array<ArrayBuffer>
}

/** 解码；数据是坏的、太大不能上传的为 undefined */
function bytesOf(encoded: string): Uint8Array<ArrayBuffer> | undefined {
  try {
    const text = (encoded.includes('%') ? decodeURIComponent(encoded) : encoded).replace(/\s+/g, '')
    return text.length > UPLOAD_LENGTH ? undefined : Uint8Array.from(atob(text), char => char.charCodeAt(0))
  }
  catch {
    return undefined
  }
}

/** 地址里的图片；不是 data: 地址、格式不支持、数据是坏的或空的、太大不能上传的为 undefined */
export function dataImage(source: string | null): DataImage | undefined {
  const [, format = '', encoded = ''] = DATA_IMAGE.exec(source ?? '') ?? []
  const bytes = bytesOf(encoded)
  if (bytes === undefined || bytes.length === 0)
    return undefined
  const extension = /^jpe?g$/i.test(format) ? 'jpg' : format.toLowerCase() as 'png' | 'webp' | 'gif'
  return { extension, type: `image/${extension === 'jpg' ? 'jpeg' : extension}`, bytes }
}

export function isPlaceholderImage(source: string | null): boolean {
  return source !== null && source.length <= PLACEHOLDER_LENGTH && (dataImage(source)?.bytes.length ?? PLACEHOLDER_BYTES) < PLACEHOLDER_BYTES
}
