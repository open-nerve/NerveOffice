// 带着文件的粘贴与拖放（image-transfer.ts，M6-P4 S5 spec §3）：jsdom 里合成的事件，剪贴板与拖放的内容是替身（jsdom 没有 DataTransfer）；
// 真实浏览器里的在 E2E（image-transfer.spec.ts）
import type { DocImageTransferOptions } from './image-transfer.ts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { watchDocImageTransfer } from './image-transfer.ts'

const UNIT = 'doc-1'
const PNG = new File([new Uint8Array([1])], 'image.png', { type: 'image/png' })

interface TransferLike {
  readonly files?: readonly File[]
  readonly types?: readonly string[]
  readonly data?: Readonly<Record<string, string>>
}

const cleanups: (() => void)[] = []
let container: HTMLElement
let input: HTMLElement
let canvas: HTMLElement

beforeEach(() => {
  container = document.createElement('section')
  input = document.createElement('div')
  input.id = `__editor_${UNIT}`
  input.dataset.uComp = 'editor'
  canvas = document.createElement('canvas')
  container.append(canvas)
  document.body.append(container, input)
})

afterEach(() => {
  for (const cleanup of cleanups.splice(0))
    cleanup()
  document.body.replaceChildren()
})

function watch(options: Partial<DocImageTransferOptions> = {}) {
  const paste = vi.fn<(files: readonly File[]) => void>()
  const drop = vi.fn<DocImageTransferOptions['drop']>()
  const stop = watchDocImageTransfer({ unitId: UNIT, container, paste, drop, ...options })
  cleanups.push(stop)
  return { paste, drop, stop }
}

/** 派发一个事件，交回它；reached 是传到目标上没有（没被拦下） */
function send(type: 'paste' | 'dragover' | 'drop', target: HTMLElement, { files = [], types = files.length > 0 ? ['Files'] : [], data = {} }: TransferLike) {
  const event = new Event(type, { bubbles: true, cancelable: true })
  const transfer = { files, types, getData: (format: string) => data[format] ?? '' }
  Object.assign(event, type === 'paste' ? { clipboardData: transfer } : { dataTransfer: transfer, clientX: 30, clientY: 40 })
  const reached = vi.fn()
  target.addEventListener(type, reached, { once: true })
  target.dispatchEvent(event)
  target.removeEventListener(type, reached)
  return { prevented: event.defaultPrevented, reached: reached.mock.calls.length > 0 }
}

describe('粘贴', () => {
  it('只有图片文件：接下来，SDK 收不到', () => {
    const { paste } = watch()
    expect(send('paste', input, { files: [PNG], data: { 'text/plain': 'image.png' } })).toEqual({ prevented: true, reached: false })
    expect(paste).toHaveBeenCalledExactlyOnceWith([PNG])
  })

  it.each([
    ['有文字的 HTML 随带预览图', { files: [PNG], data: { 'text/html': '<p>文字</p>' } }],
    ['本平台的片段随带文件', { files: [PNG], data: { 'application/x-doc-fragment+json': '{}' } }],
    ['没有文件', { data: { 'text/plain': '文字' } }],
  ])('%s：放过', (_name, transfer) => {
    const { paste } = watch()
    expect(send('paste', input, transfer)).toEqual({ prevented: false, reached: true })
    expect(paste).not.toHaveBeenCalled()
  })

  it('不是这份文档的输入框（页头、对话框里的输入框，别的编辑器）：不管', () => {
    const { paste } = watch()
    const other = document.createElement('div')
    other.id = '__editor_other'
    other.dataset.uComp = 'editor'
    const field = document.createElement('input')
    document.body.append(other, field)
    for (const target of [other, field])
      expect(send('paste', target, { files: [PNG] })).toEqual({ prevented: false, reached: true })
    expect(paste).not.toHaveBeenCalled()
  })

  it('这一次是“仅保留文本”（按了快捷键）：不当图片收，放给剪贴板服务去说明', () => {
    const { paste } = watch({ plainText: () => true })
    expect(send('paste', input, { files: [PNG] })).toEqual({ prevented: false, reached: true })
    expect(paste).not.toHaveBeenCalled()
  })

  it('阅读时不管粘贴', () => {
    watch({ paste: undefined })
    expect(send('paste', input, { files: [PNG] })).toEqual({ prevented: false, reached: true })
  })
})

describe('拖放', () => {
  it('带着文件：经过与松手都取消默认动作，松手时交出文件与位置', () => {
    const { drop } = watch()
    expect(send('dragover', canvas, { types: ['Files'] })).toEqual({ prevented: true, reached: false })
    expect(drop).not.toHaveBeenCalled()
    expect(send('drop', canvas, { files: [PNG, PNG] })).toEqual({ prevented: true, reached: false })
    expect(drop).toHaveBeenCalledExactlyOnceWith([PNG, PNG], { clientX: 30, clientY: 40 })
  })

  it('没带文件（拖文字、拖链接）、不在编辑器的容器里：不管', () => {
    const { drop } = watch()
    expect(send('drop', canvas, { types: ['text/plain'] })).toEqual({ prevented: false, reached: true })
    expect(send('drop', document.body, { files: [PNG] })).toEqual({ prevented: false, reached: true })
    expect(drop).not.toHaveBeenCalled()
  })
})

it('停下之后都不管', () => {
  const { paste, drop, stop } = watch()
  stop()
  expect(send('paste', input, { files: [PNG] })).toEqual({ prevented: false, reached: true })
  expect(send('drop', canvas, { files: [PNG] })).toEqual({ prevented: false, reached: true })
  expect(paste).not.toHaveBeenCalled()
  expect(drop).not.toHaveBeenCalled()
})
