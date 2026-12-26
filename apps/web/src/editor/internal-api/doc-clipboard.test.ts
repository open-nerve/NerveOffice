// 文字文档的剪贴板服务里平台接的几处（doc-clipboard.ts，M6-P4 S5 spec §3、S6 spec §2）：假的服务（docs-ui 的界面插件在 jsdom 里起不来），
// 写到一半退回去的，正文、命令与历史是真的；真实的粘贴在 E2E
import type { IDocumentBody, IDocumentData, Univer } from '@univerjs/core'
import type { IDocClipboardHook } from '@univerjs/docs-ui'
import type { DocPastePayload } from './doc-clipboard.ts'
import { CommandType, ICommandService, JSONX, TextX, TextXActionType } from '@univerjs/core'
import { DocHtmlExportService, IDocClipboardService } from '@univerjs/docs-ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { canvasStandIn, docOf, openLaidOutDoc, UNIT } from '../testing/doc-layout.test-support.ts'
import { dropDocFragment, hookDocClipboard, interceptDocPaste, replaceDocHtmlConverter, transformCopiedHtml, undoBrokenDocPaste } from './doc-clipboard.ts'
import { injectorOf } from './injector.ts'

vi.hoisted(() => {
  // jsdom 没有 Path2D：界面包在模块求值时可能创建它。这里不渲染
  globalThis.Path2D ??= class {} as unknown as typeof Path2D
})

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

describe('粘贴写到一半出错时退回去', () => {
  const MUTATION = 'doc.mutation.rich-text-editing'
  const cleanups: (() => void)[] = []

  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => canvasStandIn())
  })
  afterEach(() => {
    for (const cleanup of cleanups.splice(0).reverse())
      cleanup()
    vi.restoreAllMocks()
  })

  /** 在 at 处插入文字，记进历史 */
  const insertion = (at: number, text: string) => {
    const textX = new TextX()
    if (at > 0)
      textX.push({ t: TextXActionType.RETAIN, len: at })
    textX.push({ t: TextXActionType.INSERT, body: { dataStream: text }, len: text.length })
    return JSONX.getInstance().editOp(textX.serialize())
  }

  /** 照 SDK 的 _paste：执行写进文档的命令，出错时接住、交回 false。fails 为真时，正文改完之后的排版抛错 */
  function opened() {
    const doc = openLaidOutDoc(docOf('甲乙\r\n'))
    const commands = injectorOf(doc.univer).get(ICommandService)
    const state = { fails: false }
    commands.registerCommand({ id: 'test.command.insert', type: CommandType.COMMAND, handler: (_accessor, params) => {
      const { at, text } = params as { readonly at: number, readonly text: string }
      return commands.syncExecuteCommand(MUTATION, { unitId: UNIT, segmentId: '', actions: insertion(at, text), textRanges: null })
    } })
    commands.onCommandExecuted(({ id }) => {
      if (id !== MUTATION || !state.fails)
        return
      state.fails = false
      throw new Error('排不出来')
    })
    const insert = (at: number, text: string): boolean => commands.syncExecuteCommand('test.command.insert', { at, text })
    const service = { _paste(text: string): boolean {
      try {
        return text !== '' && insert(1, text)
      }
      catch {
        return false
      }
    } }
    injectorOf(doc.univer).add([IDocClipboardService, { useValue: service as never }])
    const undone = vi.fn()
    const installed = undoBrokenDocPaste(doc.univer, UNIT, undone)
    cleanups.push(() => doc.dispose())
    return { doc, state, service, undone, installed, insert, stream: () => doc.snapshot().body?.dataStream }
  }

  it('正文已经改了、排版抛错：退回粘贴之前，通知一次；不留重做，之前的历史还在', () => {
    const { doc, state, service, undone, insert, stream } = opened()
    insert(2, '丙')
    state.fails = true
    expect(service._paste('粘贴')).toBe(false)
    expect(stream()).toBe('甲乙丙\r\n')
    expect(undone).toHaveBeenCalledOnce()
    expect(doc.redo()).toBe(false)
    expect(stream()).toBe('甲乙丙\r\n')
    expect(doc.undo()).toBe(true)
    expect(stream()).toBe('甲乙\r\n')
  })

  it('写成的不动；没有写成、正文也没有变的不动', () => {
    const { doc, service, undone, stream } = opened()
    expect(service._paste('粘贴')).toBe(true)
    expect(stream()).toBe('甲粘贴乙\r\n')
    expect(service._paste('')).toBe(false)
    expect(stream()).toBe('甲粘贴乙\r\n')
    expect(undone).not.toHaveBeenCalled()
    expect(doc.undo()).toBe(true)
    expect(stream()).toBe('甲乙\r\n')
  })

  it('摘掉之后照原来的走；SDK 里没有这个方法（升级改了）时抛错', () => {
    const { state, service, undone, installed, stream } = opened()
    installed.dispose()
    state.fails = true
    expect(service._paste('粘贴')).toBe(false)
    expect(stream()).toBe('甲粘贴乙\r\n')
    expect(undone).not.toHaveBeenCalled()
    expect(() => undoBrokenDocPaste(univerWith(new Map([[IDocClipboardService, {}]])), UNIT, () => {})).toThrow('没有写进文档的方法')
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
