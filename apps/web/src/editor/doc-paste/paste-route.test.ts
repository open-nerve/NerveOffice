// 粘贴的分流（paste-route.ts，M6-P4 S5 spec §2）：纯函数，jsdom 里按结构编的 HTML；真实的剪贴板在 E2E 与人工核对
import { describe, expect, it } from 'vitest'
import { pastesOnlyFiles } from './paste-route.ts'

const PNG = new File([new Uint8Array([1])], 'image.png', { type: 'image/png' })

describe('只有图片文件的交给平台', () => {
  it.each([
    ['截图：只有文件', {}],
    ['浏览器的“复制图片”：HTML 里只有图片', { html: '<meta charset="utf-8"><img src="https://third.example/a.png" alt="说明">' }],
    ['HTML 里除了图片只有样式、脚本、页面标题与空白', { html: '<html><head><title>网页</title><style>p{color:red}</style></head><body><script>1</script><p>\u00A0</p><img src="blob:x"></body></html>' }],
    ['没有内容的 HTML', { html: '<meta charset="utf-8">' }],
    ['空的片段', { internalJson: '' }],
  ])('%s', (_name, rest) => {
    expect(pastesOnlyFiles({ files: [PNG], ...rest })).toBe(true)
  })

  it('不看文件是不是图片：由图片流程说明格式不支持，不把文件名当文字贴进去', () => {
    expect(pastesOnlyFiles({ files: [new File(['x'], '报告.pdf', { type: 'application/pdf' })] })).toBe(true)
  })
})

describe('能当正文的交给 SDK', () => {
  it.each([
    ['没有文件', { files: [], html: '<img src="https://third.example/a.png">' }],
    ['HTML 里有文字，随带一张预览图', { files: [PNG], html: '<p>第一段</p><img src="file:///clip.png">' }],
    ['HTML 里有表格，格子是空的也算', { files: [PNG], html: '<table><tr><td></td></tr></table>' }],
    ['本平台复制的片段', { files: [PNG], internalJson: '{"body":{"dataStream":"文字"}}' }],
    ['很大的 HTML 不解析，当作有内容', { files: [PNG], html: `<img src="x">${' '.repeat(1_048_576)}` }],
  ])('%s', (_name, content) => {
    expect(pastesOnlyFiles(content)).toBe(false)
  })
})
