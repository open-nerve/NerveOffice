// 夹在 HTML 里的图片（data: 地址；M6-P4 S6 spec §5.4）：粘贴之前先逐张上传，把地址换成平台的，之后与本平台的图片一样转换。
// 只传转换时会放进正文的（html-blocks.ts 的 imagesForBody）：不显示的、单元格里的传了也用不上。传不上的（格式不支持、太大、数据是坏的、
// 超过张数）留着原来的地址，由转换计入“没有带进来的”。在解析出来的副本上改，不挂到页面上；外站的地址不请求
import type { UploadedDocImage } from '../doc-images/image-flow.ts'
import type { DataImage } from './data-images.ts'
import { IMAGE_INPUT_FILE_LIMIT } from '../images/image-input-policy.ts'
import { dataImage } from './data-images.ts'
import { imagesForBody } from './html-blocks.ts'
import { ownLength, ownStyle } from './html-style.ts'

export interface InlineImages {
  readonly files: readonly File[]
  /** 换上传好的地址（与 files 一一对应，传不上的为 undefined），交回新的 HTML */
  readonly replace: (uploaded: readonly (UploadedDocImage | undefined)[]) => string
}

/** 没有要上传的为 undefined。intoCell：贴进单元格，一张也不放 */
export function inlineImages(html: string, intoCell: boolean): InlineImages | undefined {
  if (!/data:image\//i.test(html))
    return undefined
  const page = new DOMParser().parseFromString(html, 'text/html')
  const found: { readonly element: HTMLImageElement, readonly image: DataImage }[] = []
  for (const element of imagesForBody(page.body, intoCell)) {
    // 收满就停：后面的不上传，也就不解码
    if (found.length === IMAGE_INPUT_FILE_LIMIT)
      break
    const image = dataImage(element.getAttribute('src'))
    if (image !== undefined)
      found.push({ element, image })
  }
  if (found.length === 0)
    return undefined
  return {
    files: found.map(({ image: { bytes, extension, type } }, index) => new File([bytes], `image-${index + 1}.${extension}`, { type })),
    replace(uploaded) {
      for (const [index, { element }] of found.entries()) {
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
