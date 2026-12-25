// 夹在 HTML 里的图片（inline-images.ts，M6-P4 S6 spec §5.4）
import { describe, expect, it } from 'vitest'
import { readPasteHtml } from './html-blocks.ts'
import { inlineImages } from './inline-images.ts'

/** 一段图片数据：长度够，不是占位图；内容与解码无关，服务端才看 */
const encoded = (size = 200): string => btoa('x'.repeat(size))
const image = (type: string, data: string, attributes = ''): string => `<img src="data:image/${type};base64,${data}" ${attributes}>`

/** 换过地址的 HTML 转换之后留下的图片（地址与尺寸），以及没有带进来的有几张 */
function converted(html: string) {
  const images: string[] = []
  const { lostImages } = readPasteHtml(html, { contentWidth: 660, image: (source, { width, height }) => {
    if (typeof source !== 'string' || !source.startsWith('/'))
      return undefined
    images.push(`${source} ${Math.round(width)}×${Math.round(height)}`)
    return {}
  } })
  return { images, lostImages }
}

describe('夹在 HTML 里的图片', () => {
  it('没有 data: 图片的不动', () => {
    expect(inlineImages('<p>字<img src="https://third.example/a.png"></p>')).toBeUndefined()
  })

  it('逐张取成文件，换上传好的地址；没有写尺寸的用图片本身的，只写了一边的另一边按图片的比例', async () => {
    const inline = inlineImages(`<p>前${image('png', encoded(300))}${image('JPEG', encoded(), 'width="60"')}${image('webp;charset=x', encoded(), 'style="height:10px"')}<img src="https://third.example/a.png"></p>`)
    expect(inline?.files.map(file => [file.name, file.type, file.size])).toEqual([
      ['image-1.png', 'image/png', 300],
      ['image-2.jpg', 'image/jpeg', 200],
      ['image-3.webp', 'image/webp', 200],
    ])
    await expect(inline?.files[0]?.text()).resolves.toBe('x'.repeat(300))
    expect(converted(inline?.replace(['/a', '/b', '/c'].map(source => ({ source, width: 30, height: 20 }))) ?? '')).toEqual({ images: ['/a 30×20', '/b 60×40', '/c 15×10'], lostImages: 1 })
  })

  it.each([
    ['网页常见的随页面缩放', 'style="max-width:100%;height:auto"', '/a 300×200'],
    ['百分比不是尺寸', 'style="width:100%" width="50%"', '/a 300×200'],
    ['写了一边，另一边是 auto', 'style="height:auto" width="600"', '/a 600×400'],
    ['两边都写了', 'width="50" height="50"', '/a 50×50'],
  ])('%s：%s', (_name, attributes, expected) => {
    const inline = inlineImages(image('png', encoded(), attributes))
    expect(converted(inline?.replace([{ source: '/a', width: 300, height: 200 }]) ?? '')).toEqual({ images: [expected], lostImages: 0 })
  })

  it('传不上的、数据坏的、不支持的格式：去掉地址留着图片，由转换计入没有带进来的', () => {
    const inline = inlineImages(`${image('png', encoded())}${image('png', '@@@')}${image('svg+xml', encoded())}<img src="data:image/png,abc">`)
    expect(inline?.files).toHaveLength(1)
    expect(converted(inline?.replace([undefined]) ?? '')).toEqual({ images: [], lostImages: 4 })
  })

  it('网页的占位图直接去掉', () => {
    const inline = inlineImages(`<p>字${image('gif', encoded(43))}</p>`)
    expect(inline?.files).toEqual([])
    expect(converted(inline?.replace([]) ?? '')).toEqual({ images: [], lostImages: 0 })
    expect(inline?.replace([])).toContain('字')
  })

  it('一次最多 10 张，多出来的去掉地址', () => {
    const inline = inlineImages(Array.from({ length: 12 }, () => image('png', encoded())).join(''))
    expect(inline?.files).toHaveLength(10)
    expect(converted(inline?.replace(Array.from({ length: 10 }, () => ({ source: '/a', width: 9, height: 9 }))) ?? '')).toEqual({ images: Array.from({ length: 10 }).fill('/a 9×9'), lostImages: 2 })
  })

  it('base64 里的换行与百分号转义照样认', () => {
    const data = encoded()
    const inline = inlineImages(`${image('png', `${data.slice(0, 76)}\n${data.slice(76)}`)}${image('png', encodeURIComponent(data))}`)
    expect(inline?.files.map(file => file.size)).toEqual([200, 200])
  })
})
