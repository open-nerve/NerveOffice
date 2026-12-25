// 粘贴入口的分流（paste-entry.ts，M6-P4 S5 spec §3）：假的剪贴板服务，真实的右键粘贴在 E2E（image-transfer.spec.ts）
import type { Univer } from '@univerjs/core'
import { expect, it, vi } from 'vitest'
import { IDocClipboardService } from '../internal-api/common-ui.ts'
import { installDocPasteEntry } from './paste-entry.ts'

const PNG = new File([new Uint8Array([1])], 'pasted_image.png', { type: 'image/png' })

function install() {
  const sdk = vi.fn(async () => true)
  const service = { legacyPaste: sdk as (payload: unknown) => Promise<boolean> }
  const univer = { __getInjector: () => ({ has: () => true, get: (token: unknown) => token === IDocClipboardService ? service : undefined }) } as unknown as Univer
  const insertImages = vi.fn<(files: readonly File[]) => void>()
  return { sdk, service, insertImages, stop: installDocPasteEntry(univer, { insertImages }) }
}

it('只有图片文件：交给平台，当即做成，SDK 收不到', async () => {
  const { sdk, service, insertImages } = install()
  await expect(service.legacyPaste({ files: [PNG], html: '', mode: 'source' })).resolves.toBe(true)
  expect(insertImages).toHaveBeenCalledExactlyOnceWith([PNG])
  expect(sdk).not.toHaveBeenCalled()
})

it('有文字的、“仅保留文本”：照旧交给 SDK', async () => {
  const { sdk, service, insertImages } = install()
  const contents = [{ files: [PNG], html: '<p>文字</p>', mode: 'source' }, { files: [], text: '文字' }, { files: [PNG], mode: 'text' }]
  for (const content of contents)
    await service.legacyPaste(content)
  expect(sdk.mock.calls).toEqual(contents.map(content => [content]))
  expect(insertImages).not.toHaveBeenCalled()
})

it('摘掉之后都交给 SDK', async () => {
  const { sdk, service, insertImages, stop } = install()
  stop()
  await service.legacyPaste({ files: [PNG] })
  expect(sdk).toHaveBeenCalledOnce()
  expect(insertImages).not.toHaveBeenCalled()
})
