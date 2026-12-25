// 文字文档的剪贴板服务里平台接的几处（doc-clipboard.ts，M6-P4 S5 spec §3、S6 spec §2）：假的服务（docs-ui 的界面插件在 jsdom 里起不来），
// 真实的粘贴在 E2E
import type { IDocumentBody, IDocumentData, Univer } from '@univerjs/core'
import type { IDocClipboardHook } from '@univerjs/docs-ui'
import type { DocPastePayload } from './doc-clipboard.ts'
import { DocHtmlExportService, IDocClipboardService } from '@univerjs/docs-ui'
import { describe, expect, it, vi } from 'vitest'
import { dropDocFragment, hookDocClipboard, interceptDocPaste, replaceDocHtmlConverter, transformCopiedHtml } from './doc-clipboard.ts'

class FakeClipboard {
  readonly pasted: DocPastePayload[] = []
  readonly hooks: IDocClipboardHook[] = []
  protected readonly _htmlToUDM = { convert: (html: string): Partial<IDocumentData> => ({ title: `SDK：${html}` }) }

  async legacyPaste(payload: DocPastePayload): Promise<boolean> {
    this.pasted.push(payload)
    return false
  }

  /** 与 SDK 的 paste 相同：经 this 调用 */
  async paste(payload: DocPastePayload): Promise<boolean> {
    return this.legacyPaste(payload)
  }

  /** 与 SDK 相同：每次现取转换器 */
  convert(html: string): Partial<IDocumentData> {
    return this._htmlToUDM.convert(html)
  }

  addClipboardHook(hook: IDocClipboardHook) {
    this.hooks.push(hook)
    return { dispose: () => void this.hooks.splice(this.hooks.indexOf(hook), 1) }
  }
}

function univerWith(services: ReadonlyMap<unknown, unknown>): Univer {
  return { __getInjector: () => ({ has: (token: unknown) => services.has(token), get: (token: unknown) => services.get(token) }) } as unknown as Univer
}
function clipboard() {
  const service = new FakeClipboard()
  return { service, univer: univerWith(new Map([[IDocClipboardService, service]])) }
}

describe('包住粘贴的入口', () => {
  it('每条路都先经过平台；交给 SDK 的内容可以换，用它的结果', async () => {
    const { service, univer } = clipboard()
    const around = vi.fn(async (payload: DocPastePayload, next: (payload: DocPastePayload) => Promise<boolean>) => payload.files.length > 0 || next({ ...payload, text: '换过的' }))
    interceptDocPaste(univer, around)
    await expect(service.paste({ files: [new File([], 'a.png')] })).resolves.toBe(true)
    expect(service.pasted).toEqual([])
    await expect(service.paste({ files: [], text: '文字' })).resolves.toBe(false)
    expect(service.pasted).toEqual([{ files: [], text: '换过的' }])
  })

  it('当即交给平台、当即交给 SDK：SDK 同步取走的标记不受影响', () => {
    const { service, univer } = clipboard()
    interceptDocPaste(univer, async (payload, next) => next(payload))
    void service.legacyPaste({ files: [] })
    expect(service.pasted).toHaveLength(1)
  })

  it('摘掉之后照原来的走', async () => {
    const { service, univer } = clipboard()
    interceptDocPaste(univer, async () => true).dispose()
    await expect(service.paste({ files: [] })).resolves.toBe(false)
  })
})

describe('换掉 HTML 的转换器', () => {
  it('装上之后用平台的，摘掉之后还原', () => {
    const { service, univer } = clipboard()
    const installed = replaceDocHtmlConverter(univer, html => ({ title: `平台：${html}` }))
    expect(service.convert('x')).toEqual({ title: '平台：x' })
    installed.dispose()
    expect(service.convert('x')).toEqual({ title: 'SDK：x' })
  })

  it('SDK 里没有这个字段（升级改了）时抛错，不悄悄用回它的', () => {
    const univer = univerWith(new Map([[IDocClipboardService, {}]]))
    expect(() => replaceDocHtmlConverter(univer, () => ({}))).toThrow('没有 HTML 的转换器')
  })
})

describe('剪贴板的钩子', () => {
  it('写进文档之前与复制时各经过平台；SDK 自己带的图片一律不收；可以摘掉', async () => {
    const { service, univer } = clipboard()
    const beforePaste = vi.fn((body: IDocumentBody, data: Partial<IDocumentData>): IDocumentBody => {
      delete data.lists
      return { ...body, dataStream: '换过的' }
    })
    const copied = vi.fn((data: Partial<IDocumentData>, sources: readonly IDocumentData[]) => ({ ...data, title: `${sources.length} 份` }))
    const installed = hookDocClipboard(univer, { beforePaste, copied })
    const [hook] = service.hooks
    const documentData: Partial<IDocumentData> = { lists: {} }
    expect(hook?.onBeforePaste?.({ dataStream: '原来的' }, { documentData, targetUnitId: 'u' })).toEqual({ dataStream: '换过的' })
    expect(documentData).toEqual({})
    expect(hook?.onCopyDocData?.({}, { sourceDocuments: [{ id: 'a', documentStyle: {} }] })).toEqual({ title: '1 份' })
    await expect(hook?.onBeforePasteImage?.(new File([], 'a.png'))).resolves.toBeNull()
    installed.dispose()
    expect(service.hooks).toEqual([])
  })

  it('阅读时只管复制', () => {
    const { service, univer } = clipboard()
    hookDocClipboard(univer, { copied: data => data })
    expect(service.hooks[0]?.onBeforePaste).toBeUndefined()
  })
})

it('去掉 HTML 注释里的片段，别的注释与内容不动', () => {
  expect(dropDocFragment('<body><!--StartFragment--><!--univer-doc-fragment:eyJhIjoxfQ==--><p>甲</p><!-- univer-doc-fragment:YWI= --></body>')).toBe('<body><!--StartFragment--><p>甲</p></body>')
  expect(dropDocFragment('<p>univer-doc-fragment:YWI=</p>')).toBe('<p>univer-doc-fragment:YWI=</p>')
})

it('复制成 HTML 之前的转换登记在导出服务上', () => {
  const dispose = vi.fn()
  const registerTransformer = vi.fn(() => ({ dispose }))
  const transform = (data: IDocumentData): IDocumentData => data
  transformCopiedHtml(univerWith(new Map([[DocHtmlExportService, { registerTransformer }]])), transform).dispose()
  expect(registerTransformer).toHaveBeenCalledWith(transform)
  expect(dispose).toHaveBeenCalledOnce()
})
