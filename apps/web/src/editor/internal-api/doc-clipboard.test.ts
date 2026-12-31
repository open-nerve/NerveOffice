// 文字文档的剪贴板服务里平台接的几处（doc-clipboard.ts，M6-P4 S5 spec §3、S6 spec §2）：接得对不对用假的服务核对；写到一半退回去的，
// 剪贴板服务、正文、命令与历史都是 SDK 真的（testing/doc-clipboard.test-support.ts）。真实的粘贴在 E2E
import type { IDocumentBody, IDocumentData, Univer } from '@univerjs/core'
import type { IDocClipboardHook } from '@univerjs/docs-ui'
import type { DocPastePayload } from './doc-clipboard.ts'
import { CommandType, ICommandService, JSONX, TextX, TextXActionType } from '@univerjs/core'
import { DocHtmlExportService, IDocClipboardService } from '@univerjs/docs-ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDocClipboard } from '../testing/doc-clipboard.test-support.ts'
import { canvasStandIn, docOf, openLaidOutDoc, UNIT } from '../testing/doc-layout.test-support.ts'
import { IUndoRedoService } from './common.ts'
import { dropDocFragment, hookDocClipboard, interceptDocPaste, plainDocPasteNext, replaceDocHtmlConverter, transformCopiedHtml, undoBrokenDocPaste } from './doc-clipboard.ts'
import { injectorOf } from './injector.ts'

vi.hoisted(() => {
  // jsdom 没有 Path2D：界面包在模块求值时可能创建它。这里不渲染
  globalThis.Path2D ??= class {} as unknown as typeof Path2D
})

class FakeClipboard {
  readonly pasted: DocPastePayload[] = []
  readonly hooks: IDocClipboardHook[] = []
  protected readonly _htmlToUDM = { convert: (html: string): Partial<IDocumentData> => ({ title: `SDK：${html}` }) }
  protected _nextPasteMode: DocPastePayload['mode'] = 'source'

  setNextPasteMode(mode: DocPastePayload['mode']): void {
    this._nextPasteMode = mode
  }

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
    expect(service.pasted).toEqual([{ files: [], text: '换过的', mode: 'source' }])
  })

  it('没有写明方式的，用 SDK 为快捷键记下的那一种，写明了再交给平台；用过就还原，不留给下一次。当即交出，不等下一个微任务', async () => {
    const { service, univer } = clipboard()
    const modes: unknown[] = []
    interceptDocPaste(univer, async ({ mode }) => {
      modes.push(mode)
      return true
    })
    service.setNextPasteMode('text')
    expect(plainDocPasteNext(univer)).toBe(true)
    void service.legacyPaste({ files: [] })
    expect(modes).toEqual(['text'])
    expect(plainDocPasteNext(univer)).toBe(false)
    await service.legacyPaste({ files: [] })
    await service.legacyPaste({ files: [], mode: 'destination' })
    expect(modes).toEqual(['text', 'source', 'destination'])
  })

  it('SDK 里没有记着方式的字段（升级改了）时抛错', () => {
    const univer = univerWith(new Map([[IDocClipboardService, { legacyPaste: async () => true }]]))
    expect(() => interceptDocPaste(univer, async () => true)).toThrow('没有下一次粘贴的方式')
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

  /** 光标在甲与乙之间；breakLayout 之后的那一次变更，正文改完之后的排版抛错 */
  function opened() {
    const doc = openLaidOutDoc(docOf('甲乙\r\n'))
    cleanups.push(() => doc.dispose())
    const injector = injectorOf(doc.univer)
    const commands = injector.get(ICommandService)
    let broken = false
    commands.registerCommand({ id: 'test.command.insert', type: CommandType.COMMAND, handler: (_accessor, params) => {
      const { at, text } = params as { readonly at: number, readonly text: string }
      return commands.syncExecuteCommand(MUTATION, { unitId: UNIT, segmentId: '', actions: insertion(at, text), textRanges: null })
    } })
    commands.onCommandExecuted(({ id }) => {
      if (id !== MUTATION || !broken)
        return
      broken = false
      throw new Error('排不出来')
    })
    const writer = openDocClipboard(doc.univer).service as unknown as { readonly _paste: (data: Partial<IDocumentData>, unitId: string) => boolean }
    const undone = vi.fn()
    const installed = undoBrokenDocPaste(doc.univer, UNIT, undone)
    doc.select(1)
    return {
      doc,
      undone,
      installed,
      history: injector.get(IUndoRedoService),
      breakLayout: () => {
        broken = true
      },
      insert: (at: number, text: string): boolean => commands.syncExecuteCommand('test.command.insert', { at, text }),
      paste: (body?: IDocumentBody): boolean => writer._paste(body === undefined ? {} : { body }, UNIT),
      stream: () => doc.snapshot().body?.dataStream,
    }
  }

  it('正文已经改了、排版抛错：退回粘贴之前，通知一次；不留重做，之前的历史还在', () => {
    const { doc, breakLayout, paste, undone, insert, stream } = opened()
    insert(2, '丙')
    breakLayout()
    expect(paste({ dataStream: '粘贴' })).toBe(false)
    expect(stream()).toBe('甲乙丙\r\n')
    expect(undone).toHaveBeenCalledOnce()
    expect(doc.redo()).toBe(false)
    expect(stream()).toBe('甲乙丙\r\n')
    expect(doc.undo()).toBe(true)
    expect(stream()).toBe('甲乙\r\n')
  })

  it('换掉的与贴上的文字相同、只有样式不同：同样退回', () => {
    const { doc, breakLayout, paste, undone } = opened()
    const before = structuredClone(doc.snapshot().body)
    doc.select(0, 1)
    breakLayout()
    expect(paste({ dataStream: '甲', textRuns: [{ st: 0, ed: 1, ts: { bl: 1 } }] })).toBe(false)
    expect(doc.snapshot().body?.textRuns ?? []).toEqual(before?.textRuns ?? [])
    expect(doc.snapshot().body?.dataStream).toBe(before?.dataStream)
    expect(undone).toHaveBeenCalledOnce()
  })

  it('粘贴之前撤销过一步（换一种粘贴方式时 SDK 就是这样）：退回之后仍能重做它，撤销的次序不变', () => {
    const { doc, breakLayout, paste, insert, history, stream } = opened()
    insert(2, '丙')
    insert(3, '丁')
    expect(doc.undo()).toBe(true)
    const next = history.pitchTopRedoElement()
    breakLayout()
    expect(paste({ dataStream: '粘贴' })).toBe(false)
    expect(stream()).toBe('甲乙丙\r\n')
    expect(history.pitchTopRedoElement()).toBe(next)
    expect(doc.redo()).toBe(true)
    expect(stream()).toBe('甲乙丙丁\r\n')
    expect(doc.undo()).toBe(true)
    expect(doc.undo()).toBe(true)
    expect(stream()).toBe('甲乙\r\n')
  })

  it('撤销过几步之后贴的排不出来：这几步都还能重做，撤销、重做的按钮也照原来的', () => {
    const { doc, breakLayout, paste, insert, history, stream } = opened()
    for (const [at, text] of [[2, '丙'], [3, '丁'], [4, '戊']] as const)
      insert(at, text)
    expect(doc.undo() && doc.undo()).toBe(true)
    const statuses: unknown[] = []
    const watching = history.undoRedoStatus$.subscribe(status => statuses.push(status))
    breakLayout()
    expect(paste({ dataStream: '粘贴' })).toBe(false)
    watching.unsubscribe()
    expect(stream()).toBe('甲乙丙\r\n')
    expect(history.getUndoRedoStatus(UNIT)).toEqual({ undos: 1, redos: 2 })
    expect(statuses.at(-1)).toEqual({ undos: 1, redos: 2 })
    expect(doc.redo() && doc.redo()).toBe(true)
    expect(stream()).toBe('甲乙丙丁戊\r\n')
  })

  it('历史已经满了（50 步）：最早的一步不因为没贴成而没有', () => {
    const { doc, breakLayout, paste, insert, history, stream } = opened()
    for (let step = 0; step < 50; step += 1)
      insert(2, '丙')
    breakLayout()
    expect(paste({ dataStream: '粘贴' })).toBe(false)
    expect(history.getUndoRedoStatus(UNIT)).toEqual({ undos: 50, redos: 0 })
    for (let step = 0; step < 50; step += 1)
      expect(doc.undo()).toBe(true)
    expect(stream()).toBe('甲乙\r\n')
  })

  it('写成的不动；没有写成、正文也没有变的不动', () => {
    const { doc, paste, undone, stream } = opened()
    expect(paste({ dataStream: '粘贴' })).toBe(true)
    expect(stream()).toBe('甲粘贴乙\r\n')
    expect(paste()).toBe(false)
    expect(stream()).toBe('甲粘贴乙\r\n')
    expect(undone).not.toHaveBeenCalled()
    expect(doc.undo()).toBe(true)
    expect(stream()).toBe('甲乙\r\n')
  })

  it('摘掉之后照原来的走；SDK 里没有这个方法（升级改了）时抛错', () => {
    const { breakLayout, paste, undone, installed, stream } = opened()
    installed.dispose()
    breakLayout()
    expect(paste({ dataStream: '粘贴' })).toBe(false)
    expect(stream()).toBe('甲粘贴乙\r\n')
    expect(undone).not.toHaveBeenCalled()
    expect(() => undoBrokenDocPaste(univerWith(new Map([[IDocClipboardService, {}]])), UNIT, () => {})).toThrow('没有写进文档的方法')
    expect(() => undoBrokenDocPaste(univerWith(new Map<unknown, unknown>([[IDocClipboardService, { _paste: () => true }], [IUndoRedoService, {}]])), UNIT, () => {})).toThrow('没有撤销与重做的记录')
  })
})

describe('剪贴板的钩子', () => {
  it('写进文档之前与复制时各经过平台；可以摘掉', () => {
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
    // 有这个钩子，SDK 就会先拆一遍 HTML 里的 data: 图片，遇到它不认的写法整段都不粘贴
    expect(hook?.onBeforePasteImage).toBeUndefined()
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
