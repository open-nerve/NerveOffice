// 夹在 HTML 里的图片（data: 地址；M6-P4 S6 spec §5.4）：粘贴之前先逐张上传，把地址换成平台的，之后与本平台的图片一样转换。
// 传不上的（格式不支持、太大、数据是坏的、超过张数）去掉地址，由转换计入“没有带进来的”。很小的数据是网页的占位图，直接去掉。
// 在解析出来的副本上改，不挂到页面上；外站的地址不请求
import type { UploadedDocImage } from '../doc-images/image-flow.ts'
import { IMAGE_INPUT_FILE_LIMIT } from '../images/image-input-policy.ts'
import { ownLength, ownStyle } from './html-style.ts'

/** 网页的占位图：一两个像素的透明图，解码之后不到这么多字节 */
const PLACEHOLDER_BYTES = 128
const DATA_IMAGE = /^data:image\/(png|jpe?g|webp|gif);(?:[\w-]+=[\w.-]*;)*base64,([\s\S]+)$/i

/** 解码；数据是坏的时为 undefined */
function bytesOf(encoded: string): Uint8Array<ArrayBuffer> | undefined {
  try {
    const text = encoded.includes('%') ? decodeURIComponent(encoded) : encoded
    return Uint8Array.from(atob(text.replace(/\s+/g, '')), char => char.charCodeAt(0))
  }
  catch {
    return undefined
  }
}

export interface InlineImages {
  readonly files: readonly File[]
  /** 换上传好的地址（与 files 一一对应，传不上的为 undefined），交回新的 HTML */
  readonly replace: (uploaded: readonly (UploadedDocImage | undefined)[]) => string
}

/** HTML 里没有 data: 图片时为 undefined */
export function inlineImages(html: string): InlineImages | undefined {
  if (!/data:image\//i.test(html))
    return undefined
  const page = new DOMParser().parseFromString(html, 'text/html')
  const files: File[] = []
  const elements: HTMLImageElement[] = []
  for (const element of page.querySelectorAll('img')) {
    const source = element.getAttribute('src')?.trim() ?? ''
    if (!/^data:/i.test(source))
      continue
    element.removeAttribute('src')
    const [, format = '', encoded = ''] = DATA_IMAGE.exec(source) ?? []
    const bytes = bytesOf(encoded)
    if (bytes !== undefined && bytes.length > 0 && bytes.length < PLACEHOLDER_BYTES) {
      element.remove()
      continue
    }
    if (bytes === undefined || bytes.length === 0 || files.length >= IMAGE_INPUT_FILE_LIMIT)
      continue
    const extension = /^jpe?g$/i.test(format) ? 'jpg' : format.toLowerCase()
    files.push(new File([bytes], `image-${files.length + 1}.${extension}`, { type: `image/${extension === 'jpg' ? 'jpeg' : extension}` }))
    elements.push(element)
  }
  return {
    files,
    replace(uploaded) {
      for (const [index, element] of elements.entries()) {
        const image = uploaded[index]
        if (image === undefined)
          continue
        element.setAttribute('src', image.source)
        // 没有写尺寸的用图片本身的；只写了一边（另一边是 auto 或百分比）的，另一边按图片的比例
        const style = ownStyle(element)
        const width = ownLength(element, style, 'width')
        const height = ownLength(element, style, 'height')
        element.style.width = `${width ?? (height === undefined ? image.width : height * image.width / image.height)}px`
        element.style.height = `${height ?? (width === undefined ? image.height : width * image.height / image.width)}px`
      }
      return page.documentElement.outerHTML
    },
  }
}
