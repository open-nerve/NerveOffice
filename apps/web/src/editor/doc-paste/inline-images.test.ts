// 夹在 HTML 里的图片（inline-images.ts，M6-P4 S6 spec §5.4）
import { describe, expect, it } from 'vitest'
import { inlineImages } from './inline-images.ts'

/** 一段图片数据：长度够，不是占位图；内容与解码无关，服务端才看 */
const encoded = (size = 200): string => btoa('x'.repeat(size))
const image = (type: string, data: string, attributes = ''): string => `<img src="data:image/${type};base64,${data}" ${attributes}>`

/** 换过地址的 HTML 里各张图片的地址与尺寸 */
function imagesOf(html: string): (string | null)[][] {
  const page = new DOMParser().parseFromString(html, 'text/html')
  return Array.from(page.querySelectorAll('img'), element => ['src', 'width', 'height'].map(name => element.getAttribute(name)))
}

describe('夹在 HTML 里的图片', () => {
  it('没有 data: 图片的不动', () => {
    expect(inlineImages('<p>字<img src="https://third.example/a.png"></p>')).toBeUndefined()
  })

  it('逐张取成文件，换上传好的地址；没有写尺寸的用图片本身的', async () => {
    const inline = inlineImages(`<p>前${image('png', encoded(300))}${image('JPEG', encoded(), 'width="40"')}${image('webp;charset=x', encoded(), 'style="height:10px"')}<img src="https://third.example/a.png"></p>`)
    expect(inline?.files.map(file => [file.name, file.type, file.size])).toEqual([
      ['image-1.png', 'image/png', 300],
      ['image-2.jpg', 'image/jpeg', 200],
      ['image-3.webp', 'image/webp', 200],
    ])
    await expect(inline?.files[0]?.text()).resolves.toBe('x'.repeat(300))
    expect(imagesOf(inline?.replace(['/a', '/b', '/c'].map(source => ({ source, width: 30, height: 20 }))) ?? '')).toEqual([
      ['/a', '30', '20'],
      ['/b', '40', null],
      ['/c', null, null],
      ['https://third.example/a.png', null, null],
    ])
  })

  it('传不上的、数据坏的、不支持的格式：去掉地址留着图片，由转换计入没有带进来的', () => {
    const inline = inlineImages(`${image('png', encoded())}${image('png', '@@@')}${image('svg+xml', encoded())}<img src="data:image/png,abc">`)
    expect(inline?.files).toHaveLength(1)
    expect(imagesOf(inline?.replace([undefined]) ?? '')).toEqual([[null, null, null], [null, null, null], [null, null, null], [null, null, null]])
  })

  it('网页的占位图直接去掉', () => {
    const inline = inlineImages(`<p>字${image('gif', encoded(43))}</p>`)
    expect(inline?.files).toEqual([])
    expect(imagesOf(inline?.replace([]) ?? '')).toEqual([])
    expect(inline?.replace([])).toContain('字')
  })

  it('一次最多 10 张，多出来的去掉地址', () => {
    const inline = inlineImages(Array.from({ length: 12 }, () => image('png', encoded())).join(''))
    expect(inline?.files).toHaveLength(10)
    const sources = imagesOf(inline?.replace(Array.from({ length: 10 }, () => ({ source: '/a', width: 1, height: 1 }))) ?? '').map(([source]) => source)
    expect(sources).toEqual([...Array.from({ length: 10 }).fill('/a'), null, null])
  })

  it('base64 里的换行与百分号转义照样认', () => {
    const data = encoded()
    const inline = inlineImages(`${image('png', `${data.slice(0, 76)}\n${data.slice(76)}`)}${image('png', encodeURIComponent(data))}`)
    expect(inline?.files.map(file => file.size)).toEqual([200, 200])
  })
})
