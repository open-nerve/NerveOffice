// 文字文档粘贴入口的包装（doc-clipboard.ts，M6-P4 S5 spec §3）：假的剪贴板服务（docs-ui 的界面插件在 jsdom 里起不来），真实的粘贴在 E2E
import type { Univer } from '@univerjs/core'
import type { DocPastePayload } from './doc-clipboard.ts'
import { IDocClipboardService } from '@univerjs/docs-ui'
import { describe, expect, it, vi } from 'vitest'
import { interceptDocPaste } from './doc-clipboard.ts'

class FakeClipboard {
  readonly pasted: DocPastePayload[] = []

  async legacyPaste(payload: DocPastePayload): Promise<boolean> {
    this.pasted.push(payload)
    return false
  }

  /** 与 SDK 的 paste 相同：经 this 调用 */
  async paste(payload: DocPastePayload): Promise<boolean> {
    return this.legacyPaste(payload)
  }
}

function univerWith(service: FakeClipboard): Univer {
  return { __getInjector: () => ({ has: () => true, get: (token: unknown) => token === IDocClipboardService ? service : undefined }) } as unknown as Univer
}

describe('包住粘贴的入口', () => {
  it('每条路都先经过平台；交给 SDK 的内容可以换，用它的结果', async () => {
    const service = new FakeClipboard()
    const around = vi.fn(async (payload: DocPastePayload, next: (payload: DocPastePayload) => Promise<boolean>) => payload.files.length > 0 || next({ ...payload, text: '换过的' }))
    interceptDocPaste(univerWith(service), around)
    await expect(service.paste({ files: [new File([], 'a.png')] })).resolves.toBe(true)
    expect(service.pasted).toEqual([])
    await expect(service.paste({ files: [], text: '文字' })).resolves.toBe(false)
    expect(service.pasted).toEqual([{ files: [], text: '换过的' }])
  })

  it('当即交给平台、当即交给 SDK：SDK 同步取走的标记不受影响', () => {
    const service = new FakeClipboard()
    interceptDocPaste(univerWith(service), async (payload, next) => next(payload))
    void service.legacyPaste({ files: [] })
    expect(service.pasted).toHaveLength(1)
  })

  it('摘掉之后照原来的走', async () => {
    const service = new FakeClipboard()
    interceptDocPaste(univerWith(service), async () => true).dispose()
    await expect(service.paste({ files: [] })).resolves.toBe(false)
    expect(service.pasted).toEqual([{ files: [] }])
  })
})
