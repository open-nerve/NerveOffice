import { afterEach, describe, expect, it, vi } from 'vitest'
import { installPageGuards, isApplePlatform, isSaveShortcut } from './page-guards.ts'

const key = (init: Partial<Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'isComposing'>>) => ({ key: 's', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, isComposing: false, ...init })

describe('保存的快捷键', () => {
  it('苹果的平台是 Cmd+S，其他平台是 Ctrl+S', () => {
    expect(isSaveShortcut(key({ metaKey: true }), true)).toBe(true)
    expect(isSaveShortcut(key({ ctrlKey: true }), true)).toBe(false)
    expect(isSaveShortcut(key({ ctrlKey: true }), false)).toBe(true)
    expect(isSaveShortcut(key({ metaKey: true }), false)).toBe(false)
    expect(isSaveShortcut(key({ ctrlKey: true, key: 'S' }), false)).toBe(true)
  })

  it('带别的修饰键、输入法组字、别的键：不算', () => {
    expect(isSaveShortcut(key({ ctrlKey: true, shiftKey: true }), false)).toBe(false)
    expect(isSaveShortcut(key({ ctrlKey: true, altKey: true }), false)).toBe(false)
    expect(isSaveShortcut(key({ ctrlKey: true, metaKey: true }), false)).toBe(false)
    expect(isSaveShortcut(key({ ctrlKey: true, isComposing: true }), false)).toBe(false)
    expect(isSaveShortcut(key({ ctrlKey: true, key: 'k' }), false)).toBe(false)
    expect(isSaveShortcut(key({}), false)).toBe(false)
  })

  it('按平台的标识判断', () => {
    for (const platform of ['MacIntel', 'iPhone', 'iPad'])
      expect(isApplePlatform(platform), platform).toBe(true)
    for (const platform of ['Win32', 'Linux x86_64', ''])
      expect(isApplePlatform(platform), platform).toBe(false)
  })
})

describe('快捷键与离开提示的监听', () => {
  const uninstalls: (() => void)[] = []
  afterEach(() => uninstalls.splice(0).forEach(uninstall => uninstall()))

  function install(unsaved = false) {
    const page = { save: vi.fn(async () => {}), hasUnsavedWork: vi.fn(() => unsaved) }
    uninstalls.push(installPageGuards(window, page, false))
    return page
  }

  it('捕获阶段收到 Ctrl+S：阻止浏览器的默认行为（另存网页），保存一次', () => {
    const page = install()
    const input = document.createElement('div')
    input.addEventListener('keydown', event => event.stopPropagation())
    document.body.append(input)
    const event = new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true })
    input.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(page.save).toHaveBeenCalledOnce()
    input.remove()
  })

  it('别的按键不管', () => {
    const page = install()
    const event = new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, cancelable: true })
    window.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
    expect(page.save).not.toHaveBeenCalled()
  })

  it('输入框里取消组字的 Esc 到不了页面上别的监听（SDK 的对话框、查找面板会当成“关掉”）；普通的 Esc 与隐藏输入框的不管', () => {
    install()
    const heard = vi.fn((event: KeyboardEvent) => void event)
    document.addEventListener('keydown', heard, true)
    uninstalls.push(() => document.removeEventListener('keydown', heard, true))
    const [input, textarea, hidden] = ['input', 'textarea', 'div'].map(name => document.body.appendChild(document.createElement(name)))
    hidden?.setAttribute('contenteditable', 'true')
    const press = (target: Element | undefined, keyCode: number, isComposing = false): void => {
      const event = new KeyboardEvent('keydown', { key: 'Escape', isComposing, bubbles: true, cancelable: true })
      Object.defineProperty(event, 'keyCode', { get: () => keyCode })
      target?.dispatchEvent(event)
    }
    press(input, 229)
    press(textarea, 229)
    press(input, 27, true)
    expect(heard).not.toHaveBeenCalled()
    press(input, 27)
    press(hidden, 229)
    expect(heard).toHaveBeenCalledTimes(2)
    for (const element of [input, textarea, hidden])
      element?.remove()
  })

  describe('拖进来的文件与链接', () => {
    /** 在 target 上拖动途中与松手各一次；交回各自取消了浏览器的默认动作没有、之后光标上标的 */
    function drag(target: Element, types: readonly string[], files: readonly File[] = []): readonly unknown[] {
      return ['dragover', 'drop'].flatMap((type) => {
        const event = new Event(type, { bubbles: true, cancelable: true })
        const dataTransfer = { types, files, dropEffect: 'copy' }
        Object.defineProperty(event, 'dataTransfer', { value: dataTransfer })
        target.dispatchEvent(event)
        return [event.defaultPrevented, dataTransfer.dropEffect]
      })
    }
    function place(name: string, parent: Element = document.body): HTMLElement {
      const element = parent.appendChild(document.createElement(name))
      uninstalls.push(() => element.remove())
      return element
    }
    const REFUSED = [true, 'none', true, 'none']
    const LEFT = [false, 'copy', false, 'copy']

    it('文件：没有谁接的都不让浏览器打开（页头、浮层、对话框、输入框），拖动途中就标成放不下', () => {
      install()
      expect(drag(place('header'), ['Files'])).toEqual(REFUSED)
      expect(drag(place('input'), ['Files'])).toEqual(REFUSED)
      expect(drag(place('div'), [], [new File(['x'], 'a.png')]), '有的浏览器合成的事件不给类型').toEqual(REFUSED)
    })

    it('链接：不在输入框上的同样不打开；拖进输入框、可以编辑的内容照旧由浏览器放进去', () => {
      install()
      expect(drag(place('div'), ['text/uri-list', 'text/plain'])).toEqual(REFUSED)
      expect(drag(place('input'), ['text/uri-list', 'text/plain'])).toEqual(LEFT)
      expect(drag(place('textarea'), ['text/uri-list'])).toEqual(LEFT)
      const editable = place('div')
      editable.setAttribute('contenteditable', 'true')
      expect(drag(place('span', editable), ['text/uri-list'])).toEqual(LEFT)
    })

    it('普通的文字、页面自己的拖动不管；已经有谁接了的不管（编辑器自己收图片）', () => {
      install()
      expect(drag(place('div'), ['text/plain'])).toEqual(LEFT)
      expect(drag(place('div'), ['application/x-nerve'])).toEqual(LEFT)
      const taking = place('div')
      for (const type of ['dragover', 'drop'])
        taking.addEventListener(type, event => event.preventDefault())
      expect(drag(taking, ['Files'])).toEqual([true, 'copy', true, 'copy'])
    })

    it('撤销之后不再管', () => {
      install()
      uninstalls.splice(0).forEach(uninstall => uninstall())
      expect(drag(place('header'), ['Files'])).toEqual(LEFT)
    })
  })

  it('有未保存的修改：离开时由浏览器提示；没有时不提示', () => {
    install(true)
    const leaving = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(leaving)
    expect(leaving.defaultPrevented).toBe(true)
    uninstalls.splice(0).forEach(uninstall => uninstall())

    install(false)
    const clean = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(clean)
    expect(clean.defaultPrevented).toBe(false)
  })

  it('撤销之后不再监听', () => {
    const page = install(true)
    uninstalls.splice(0).forEach(uninstall => uninstall())
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, cancelable: true }))
    expect(page.save).not.toHaveBeenCalled()
  })
})
