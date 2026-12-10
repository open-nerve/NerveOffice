// 从 CSV 新建表格页按需引入（M6-P2 S4 spec §4）：它经 csv-create-controller.ts 值引用适配层的公开入口（连带表格编辑器），
// 编辑器页的入口只静态引入这个轻的启动：先引入 csv-create-start.tsx 再启动；没引入成时页头说明、隐藏编辑器的容器，错误交给调用方上报
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

function elements() {
  return { chrome: document.createElement('header'), surface: document.createElement('div') }
}

beforeEach(() => {
  vi.resetModules()
})

afterEach(() => {
  vi.doUnmock('./csv-create-start.tsx')
})

describe('从 CSV 新建表格页按需引入（M6-P2 S4 spec §4）', () => {
  it('先引入 csv-create-start.tsx 再启动：页面元素与启动正式编辑器页的函数原样交给它，另给出新建文档的请求', async () => {
    const inner = vi.fn()
    vi.doMock('./csv-create-start.tsx', () => ({ startCsvCreatePage: inner }))
    const { startCsvCreatePage } = await import('./csv-create-page.ts')
    const { createDocument } = await import('../../shared/api/create-document.ts')
    const page = elements()
    const start = vi.fn(async () => undefined)
    await startCsvCreatePage(page, start)
    expect(inner).toHaveBeenCalledExactlyOnceWith(page, start, createDocument)
    expect(page.chrome.textContent).toBe('')
    expect(page.surface.hidden).toBe(false)
  })

  it('没引入成：页头说“编辑器加载失败，请刷新页面重试”，隐藏编辑器的容器；错误交给调用方（上报）', async () => {
    vi.doMock('./csv-create-start.tsx', () => {
      throw new TypeError('Importing a module script failed.')
    })
    const { startCsvCreatePage } = await import('./csv-create-page.ts')
    const page = elements()
    await expect(startCsvCreatePage(page, vi.fn(async () => undefined))).rejects.toThrow()
    expect(page.chrome.textContent).toBe('编辑器加载失败，请刷新页面重试')
    expect(page.surface.hidden).toBe(true)
  })
})
