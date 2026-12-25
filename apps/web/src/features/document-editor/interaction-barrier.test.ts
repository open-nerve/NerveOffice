import type { InteractionBarrier } from './interaction-barrier.ts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { installInteractionBarrier } from './interaction-barrier.ts'

/** 编辑器页的样子：页头、编辑器的容器、Univer 挂在 body 下的浮层 */
function page() {
  const chrome = document.createElement('header')
  const chromeButton = document.createElement('button')
  chrome.append(chromeButton)
  const surface = document.createElement('div')
  const canvas = document.createElement('canvas')
  surface.append(canvas)
  const overlay = document.createElement('div')
  const overlayInput = document.createElement('textarea')
  overlay.append(overlayInput)
  document.body.append(chrome, surface, overlay)
  return { chrome, chromeButton, canvas, overlayInput }
}

/** 在 element 上派发一次事件：返回是否被拦下（默认行为取消、元素上的监听收不到） */
function dispatch(element: EventTarget, event: Event): { prevented: boolean, reached: boolean } {
  let reached = false
  const listener = (): void => {
    reached = true
  }
  element.addEventListener(event.type, listener)
  element.dispatchEvent(event)
  element.removeEventListener(event.type, listener)
  return { prevented: event.defaultPrevented, reached }
}

const BLOCKED = { prevented: true, reached: false }
const OPEN = { prevented: false, reached: true }

const key = (init: KeyboardEventInit): KeyboardEvent => new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
const plain = (type: string): Event => new Event(type, { bubbles: true, cancelable: true })

/** 这个用例装过的屏障：用例结束时撤掉 */
const barriers: InteractionBarrier[] = []

/** 装上屏障（没挂上）：之后注册的窗口监听都排在它之后 */
function install(chrome: HTMLElement): InteractionBarrier {
  const barrier = installInteractionBarrier(chrome)
  barriers.push(barrier)
  return barrier
}

/** 装上并挂上 */
function blocking(chrome: HTMLElement): InteractionBarrier {
  const barrier = install(chrome)
  barrier.setBlocking(true)
  return barrier
}

afterEach(() => {
  for (const barrier of barriers.splice(0))
    barrier.dispose()
  document.body.replaceChildren()
})

describe('编辑器就绪之前的交互屏障（Codex 评审 CX1，独立复验 N1）', () => {
  it('编辑器的容器里与 body 下的浮层里的输入都拦下：默认行为取消，元素与之后挂在窗口上的监听（SDK 的快捷键）都收不到', () => {
    const { chrome, canvas, overlayInput } = page()
    blocking(chrome)
    const onWindowLater = vi.fn()
    window.addEventListener('keydown', onWindowLater, { capture: true })
    expect(dispatch(canvas, key({ key: 'a' }))).toEqual(BLOCKED)
    expect(dispatch(overlayInput, key({ key: 'a' }))).toEqual(BLOCKED)
    expect(dispatch(document.body, key({ key: 'Delete' }))).toEqual(BLOCKED)
    expect(onWindowLater).not.toHaveBeenCalled()
    window.removeEventListener('keydown', onWindowLater, { capture: true })
  })

  // M6-P3 S10（S3 独立审查 I-1）：退出编辑、失去编辑权时编辑器早已建好，SDK 的快捷键与编辑器的输入策略都在窗口的捕获阶段监听；
  // 屏障在页面载入时装上，之后只切开关，所以总是排在它们之前
  it('装上时注册、之后只切开关：挂上得晚（之后注册的窗口监听早已在），它们照样收不到', () => {
    const { chrome, canvas } = page()
    const barrier = install(chrome)
    const onWindowLater = vi.fn()
    window.addEventListener('keydown', onWindowLater, { capture: true })
    try {
      barrier.setBlocking(true)
      expect(dispatch(canvas, key({ key: 'Backspace' }))).toEqual(BLOCKED)
      expect(dispatch(canvas, key({ key: '/' }))).toEqual(BLOCKED)
      expect(onWindowLater).not.toHaveBeenCalled()
    }
    finally {
      window.removeEventListener('keydown', onWindowLater, { capture: true })
    }
  })

  it('没挂上时什么也不做：默认行为不取消，之后注册的监听照常收到；挂上又撤掉之后同样', () => {
    const { chrome, canvas } = page()
    const barrier = install(chrome)
    const onWindowLater = vi.fn()
    window.addEventListener('keydown', onWindowLater, { capture: true })
    try {
      expect(dispatch(canvas, key({ key: 'a' }))).toEqual(OPEN)
      barrier.setBlocking(true)
      barrier.setBlocking(false)
      expect(dispatch(canvas, key({ key: 'a' }))).toEqual(OPEN)
      expect(onWindowLater).toHaveBeenCalledTimes(2)
    }
    finally {
      window.removeEventListener('keydown', onWindowLater, { capture: true })
    }
  })

  it('切开关不重新注册（重新注册就排到了别的监听之后）；每种输入在窗口的捕获阶段注册一次，触摸的显式非被动（取消得了默认行为）；撤掉时一并移除', () => {
    const add = vi.spyOn(window, 'addEventListener')
    const remove = vi.spyOn(window, 'removeEventListener')
    try {
      const { chrome } = page()
      const barrier = install(chrome)
      barrier.setBlocking(true)
      barrier.setBlocking(false)
      barrier.setBlocking(true)
      expect(add.mock.calls.filter(([type]) => type === 'keydown').map(([, , options]) => options)).toEqual([{ capture: true, passive: false }])
      expect(add.mock.calls.filter(([type]) => type === 'touchstart').map(([, , options]) => options)).toEqual([{ capture: true, passive: false }])
      expect(remove).not.toHaveBeenCalled()
      barrier.dispose()
      expect(remove.mock.calls.map(([type]) => type).sort()).toEqual(add.mock.calls.map(([type]) => type).sort())
    }
    finally {
      add.mockRestore()
      remove.mockRestore()
    }
  })

  it.each([
    'pointerdown',
    'pointerup',
    'pointermove',
    'pointerover',
    'mousedown',
    'mouseup',
    'mousemove',
    'mouseover',
    'click',
    'dblclick',
    'contextmenu',
    'touchstart',
    'touchmove',
    'keypress',
    'keyup',
    'beforeinput',
    'input',
    'compositionstart',
    'compositionend',
    'paste',
    'cut',
    'dragstart',
    'dragover',
    'drop',
  ])('%s 同样拦下（悬停也拦：浮层不弹出来）', (type) => {
    const { chrome, canvas, overlayInput } = page()
    blocking(chrome)
    expect(dispatch(canvas, plain(type))).toEqual(BLOCKED)
    expect(dispatch(overlayInput, plain(type))).toEqual(BLOCKED)
  })

  it('页头里的输入照常', () => {
    const { chrome, chromeButton } = page()
    blocking(chrome)
    expect(dispatch(chromeButton, plain('click'))).toEqual(OPEN)
    expect(dispatch(chromeButton, key({ key: 'Enter' }))).toEqual(OPEN)
  })

  it.each([
    ['F5', { key: 'F5' }],
    ['Shift+F5', { key: 'F5', shiftKey: true }],
    ['Ctrl+F5', { key: 'F5', ctrlKey: true }],
    ['Ctrl+R', { key: 'r', ctrlKey: true }],
    ['Cmd+Shift+R', { key: 'R', metaKey: true, shiftKey: true }],
    ['Tab', { key: 'Tab' }],
    ['Shift+Tab', { key: 'Tab', shiftKey: true }],
  ])('%s 由浏览器照常处理（不取消默认行为），但不传给 SDK：它的快捷键里 Ctrl/Cmd+R 是向右填充、Tab 是选区右移（第二轮复验）', (_case, init) => {
    const { chrome, canvas } = page()
    blocking(chrome)
    const onWindowLater = vi.fn()
    window.addEventListener('keydown', onWindowLater, { capture: true })
    expect(dispatch(canvas, key(init))).toEqual({ prevented: false, reached: false })
    expect(onWindowLater).not.toHaveBeenCalled()
    window.removeEventListener('keydown', onWindowLater, { capture: true })
  })

  it('不带 Ctrl/Cmd 的 R、带 Alt 的组合、带 Ctrl 的 Tab 照样拦', () => {
    const { chrome, canvas } = page()
    blocking(chrome)
    expect(dispatch(canvas, key({ key: 'r' }))).toEqual(BLOCKED)
    expect(dispatch(canvas, key({ key: 'r', altKey: true, ctrlKey: true }))).toEqual(BLOCKED)
    expect(dispatch(canvas, key({ key: 'F5', altKey: true }))).toEqual(BLOCKED)
    expect(dispatch(canvas, key({ key: 'Tab', altKey: true }))).toEqual(BLOCKED)
    expect(dispatch(canvas, key({ key: 'Tab', ctrlKey: true }))).toEqual(BLOCKED)
  })

  it('滚轮与焦点不拦：不改内容；焦点事件拦了，SDK 会以为自己的输入框没有焦点', () => {
    const { chrome, canvas } = page()
    blocking(chrome)
    for (const type of ['wheel', 'focus', 'focusin', 'blur'])
      expect(dispatch(canvas, plain(type)), type).toEqual(OPEN)
  })

  it('撤掉（dispose）之后照常，再挂上也不拦；可以重复调用', () => {
    const { chrome, canvas } = page()
    const barrier = blocking(chrome)
    barrier.dispose()
    barrier.dispose()
    expect(dispatch(canvas, key({ key: 'a' }))).toEqual(OPEN)
    barrier.setBlocking(true)
    expect(dispatch(canvas, key({ key: 'a' }))).toEqual(OPEN)
  })
})
