// 内容进到文字文档的几条路怎么装、怎么接（doc-content.ts，M6-P4）：各条路自己的规则在它们的测试里，这里都是替身，只看接线
import type { Univer } from '@univerjs/core'
import type { FUniver } from '@univerjs/core/facade'
import type { DocContentOptions } from './doc-content.ts'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { installDocContent } from './doc-content.ts'
import { installDocImages } from './doc-images/image-policy.ts'
import { watchDocImageTransfer } from './doc-images/image-transfer.ts'
import { installDocLinks } from './doc-links/link-policy.ts'
import { installDocPaste } from './doc-paste/paste-policy.ts'
import { DOC_READ_ONLY_MESSAGE, DOC_UNSUPPORTED_MESSAGE } from './profile/doc-locale.ts'

/** 摘掉的先后 */
const { removed, images } = vi.hoisted(() => {
  const removed: string[] = []
  return { removed, images: { insertFiles: vi.fn(), cancel: vi.fn(), dispose: () => void removed.push('images') } }
})
vi.mock('./doc-images/image-policy.ts', () => ({ installDocImages: vi.fn(() => images) }))
vi.mock('./doc-images/image-transfer.ts', () => ({ watchDocImageTransfer: vi.fn(() => () => void removed.push('transfer')) }))
vi.mock('./doc-links/link-policy.ts', () => ({ installDocLinks: vi.fn(() => () => void removed.push('links')) }))
vi.mock('./doc-paste/paste-policy.ts', () => ({ installDocPaste: vi.fn(() => () => void removed.push('paste')) }))

const univer = {} as Univer
const univerAPI = {} as FUniver
const FILES = [new File([], 'a.png', { type: 'image/png' })]
const POINT = { clientX: 3, clientY: 4 }

beforeEach(() => {
  removed.length = 0
  vi.clearAllMocks()
})

function install({ access = 'edit', missing = [] }: { readonly access?: DocContentOptions['access'], readonly missing?: readonly string[] } = {}) {
  const notify = vi.fn()
  const options = {
    unitId: 'doc-1',
    access,
    container: document.createElement('div'),
    origin: 'https://nerve.example',
    registered: (resource: string) => !missing.includes(resource),
    body: () => undefined,
    typingStyle: () => ({}),
    notify,
  } as unknown as DocContentOptions
  const content = installDocContent(univer, univerAPI, options)
  const [transfer] = vi.mocked(watchDocImageTransfer).mock.calls[0] ?? []
  return { content, options, notify, transfer }
}

describe('编辑时', () => {
  it('链接、图片、粘贴与拖放都装上：粘贴与图片接在一起；键盘粘贴与拖放进来的图片文件都交给插入图片的流程，拖放的带着松手的地方', () => {
    const { options, notify, transfer } = install()
    expect(installDocPaste).toHaveBeenCalledExactlyOnceWith(univer, univerAPI, { unitId: 'doc-1', access: 'edit', origin: options.origin, body: options.body, images, notify })
    expect(installDocLinks).toHaveBeenCalledExactlyOnceWith(univer, univerAPI, { unitId: 'doc-1', access: 'edit', body: options.body, typingStyle: options.typingStyle })
    expect(installDocImages).toHaveBeenCalledExactlyOnceWith(univer, univerAPI, options)
    expect(transfer).toMatchObject({ unitId: 'doc-1', container: options.container })
    transfer?.paste?.(FILES)
    transfer?.drop(FILES, POINT)
    expect(images.insertFiles.mock.calls).toEqual([['paste', FILES], ['insert', FILES, POINT]])
    expect(notify).not.toHaveBeenCalled()
  })

  it('取消只管还没做完的图片；销毁按装的相反次序', () => {
    const { content } = install()
    content.cancel()
    expect(images.cancel).toHaveBeenCalledOnce()
    content.dispose()
    expect(removed).toEqual(['transfer', 'paste', 'images', 'links'])
  })
})

describe('插件没有注册时不接管（A17）', () => {
  it('链接的插件不在：只少链接', () => {
    install({ missing: ['DOC_HYPER_LINK_PLUGIN'] })
    expect(installDocLinks).not.toHaveBeenCalled()
    expect(installDocImages).toHaveBeenCalledOnce()
  })

  it('图片的插件不在：不插图片，粘贴照样装上；拖进来的文件照样拦下并说明', () => {
    const { content, notify, transfer } = install({ missing: ['DOC_DRAWING_PLUGIN'] })
    expect(installDocImages).not.toHaveBeenCalled()
    expect(installDocPaste).toHaveBeenCalledExactlyOnceWith(univer, univerAPI, expect.objectContaining({ images: undefined }))
    expect(transfer?.paste).toBeUndefined()
    transfer?.drop(FILES, POINT)
    expect(notify.mock.calls).toEqual([[DOC_UNSUPPORTED_MESSAGE]])
    expect(() => content.cancel()).not.toThrow()
  })
})

it('阅读时：链接照样能点，内容照样能复制；拖进来的文件拦下并说明只能查看，粘贴由 SDK 按权限拒绝', () => {
  const { notify, transfer } = install({ access: 'read' })
  expect(installDocLinks).toHaveBeenCalledOnce()
  expect(installDocImages).not.toHaveBeenCalled()
  expect(installDocPaste).toHaveBeenCalledExactlyOnceWith(univer, univerAPI, expect.objectContaining({ access: 'read', images: undefined }))
  expect(transfer?.paste).toBeUndefined()
  transfer?.drop(FILES, POINT)
  expect(notify.mock.calls).toEqual([[DOC_READ_ONLY_MESSAGE]])
})
