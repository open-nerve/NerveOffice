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
import { hideDeadDocMenuItems, keepDocImageCrops } from './internal-api/common-ui.ts'
import { DOC_READ_ONLY_MESSAGE, DOC_UNSUPPORTED_MESSAGE } from './profile/doc-locale.ts'

/** 摘掉的先后 */
const { removed, images } = vi.hoisted(() => {
  const removed: string[] = []
  return { removed, images: { insertFiles: vi.fn(), settle: vi.fn(), dispose: () => void removed.push('images') } }
})
vi.mock('./doc-images/image-policy.ts', () => ({ installDocImages: vi.fn(() => images) }))
vi.mock('./doc-images/image-transfer.ts', () => ({ watchDocImageTransfer: vi.fn(() => () => void removed.push('transfer')) }))
vi.mock('./doc-links/link-policy.ts', () => ({ installDocLinks: vi.fn(() => () => void removed.push('links')) }))
vi.mock('./doc-paste/paste-policy.ts', () => ({ installDocPaste: vi.fn(() => () => void removed.push('paste')) }))
vi.mock('./internal-api/common-ui.ts', () => ({ hideDeadDocMenuItems: vi.fn(), keepDocImageCrops: vi.fn(() => ({ dispose: () => void removed.push('crops') })) }))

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

  it('离开编辑之前的收尾只管图片；销毁按装的相反次序', () => {
    const { content } = install()
    content.rendered()
    content.settle()
    expect(images.settle).toHaveBeenCalledOnce()
    content.dispose()
    expect(removed).toEqual(['crops', 'transfer', 'paste', 'images', 'links'])
  })

  it('SDK 的界面渲染完成时才登记菜单、订阅图片的通知：藏掉点了没反应的菜单项与放回裁剪范围要排在它后面，装的时候还不做', () => {
    const { content } = install()
    expect(hideDeadDocMenuItems, '装的时候').not.toHaveBeenCalled()
    expect(keepDocImageCrops, '装的时候').not.toHaveBeenCalled()
    content.rendered()
    expect(hideDeadDocMenuItems).toHaveBeenCalledExactlyOnceWith(univer)
    expect(keepDocImageCrops).toHaveBeenCalledExactlyOnceWith(univer, 'doc-1')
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
    expect(() => content.settle()).not.toThrow()
  })
})

it('阅读时：链接照样能点，内容照样能复制；拖进来的文件拦下并说明只能查看，粘贴由 SDK 按权限拒绝', () => {
  const { content, notify, transfer } = install({ access: 'read' })
  expect(installDocLinks).toHaveBeenCalledOnce()
  expect(installDocImages).not.toHaveBeenCalled()
  expect(installDocPaste).toHaveBeenCalledExactlyOnceWith(univer, univerAPI, expect.objectContaining({ access: 'read', images: undefined }))
  expect(transfer?.paste).toBeUndefined()
  transfer?.drop(FILES, POINT)
  expect(notify.mock.calls).toEqual([[DOC_READ_ONLY_MESSAGE]])
  content.rendered()
  expect(keepDocImageCrops, '阅读时重新排版也会走到').toHaveBeenCalledExactlyOnceWith(univer, 'doc-1')
  expect(hideDeadDocMenuItems, '阅读时没有这些菜单').not.toHaveBeenCalled()
})
