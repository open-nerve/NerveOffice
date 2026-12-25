// 平台的 `/` 菜单（slash-menu.ts，M6-P3 S3 spec §4）：DOM、读屏属性、位置、按键、鼠标与关闭。jsdom 不排版：输入框与菜单的位置、尺寸用替身
import type { SlashMenu } from './slash-menu.ts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSlashMenu, SLASH_MENU_MARKER, slashMenuPosition } from './slash-menu.ts'

const ITEMS = [
  { label: '标题1', command: 'doc.command.h1-heading' },
  { label: '有序列表', command: 'doc.command.order-list' },
  { label: '水平分割线', command: 'doc.command.horizontal-line' },
] as const

/** 菜单的尺寸（替身）：宽 212、高 100 */
const MENU_SIZE = { width: 212, height: 100 }
/** 光标（隐藏输入框）的位置（替身） */
const CARET = { left: 100, top: 200 }

/** keydown：keyCode 是遗留的只读属性，在这个事件对象上定义它（同 ime-normalize.test.ts） */
function keydown(key: string, init: KeyboardEventInit & { keyCode?: number } = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, composed: true, ...init })
  const keyCode = init.keyCode ?? 0
  Object.defineProperty(event, 'keyCode', { get: () => keyCode })
  return event
}

let input: HTMLElement
let menu: SlashMenu
let chosen: string[]
let reported: unknown[]

function menuElement(): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[${SLASH_MENU_MARKER}="menu"]`)
}

function options(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[role="option"]')]
}

function openMenu(): void {
  menu.open(input, (item) => {
    chosen.push(item.label)
  })
}

beforeEach(() => {
  input = document.createElement('div')
  input.id = '__editor_doc-1'
  document.body.append(input)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this === input)
      return new DOMRect(CARET.left, CARET.top, 0, 0)
    if (this.getAttribute(SLASH_MENU_MARKER) === 'menu')
      return new DOMRect(0, 0, MENU_SIZE.width, MENU_SIZE.height)
    return new DOMRect(0, 0, 0, 0)
  })
  chosen = []
  reported = []
  menu = createSlashMenu({ view: window, items: ITEMS, report: error => reported.push(error) })
})

afterEach(() => {
  menu.dispose()
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

describe('菜单的位置（S3 spec §4.2）', () => {
  const viewport = { width: 1000, height: 800 }

  it('光标右侧 16px，上沿与光标对齐', () => {
    expect(slashMenuPosition(CARET, MENU_SIZE, viewport)).toEqual({ left: 116, top: 200 })
  })

  it('下方放不下：上移，下沿离视口 8px', () => {
    expect(slashMenuPosition({ left: 100, top: 750 }, MENU_SIZE, viewport)).toEqual({ left: 116, top: 692 })
  })

  it('右侧放不下：左移，右沿离视口 8px', () => {
    expect(slashMenuPosition({ left: 900, top: 200 }, MENU_SIZE, viewport)).toEqual({ left: 780, top: 200 })
  })

  it('视口比菜单还小：贴着左上边，至少离边缘 8px', () => {
    expect(slashMenuPosition(CARET, { width: 212, height: 900 }, viewport)).toEqual({ left: 116, top: 8 })
    expect(slashMenuPosition({ left: 0, top: 0 }, MENU_SIZE, { width: 100, height: 50 })).toEqual({ left: 8, top: 8 })
  })
})

describe('打开（S3 spec §4.2、§4.3）', () => {
  it('listbox 与各项：名称、id、aria-selected，第一项为当前项；输入框上设四个读屏属性；按位置函数放好', () => {
    openMenu()
    const element = menuElement()
    expect(element?.getAttribute('role')).toBe('listbox')
    expect(element?.getAttribute('aria-label')).toBe('插入')
    expect(element?.parentElement).toBe(document.body)
    expect(options().map(option => option.textContent)).toEqual(['标题1', '有序列表', '水平分割线'])
    expect(options().map(option => option.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false'])
    expect(new Set(options().map(option => option.id)).size).toBe(3)
    expect(input.getAttribute('aria-haspopup')).toBe('listbox')
    expect(input.getAttribute('aria-expanded')).toBe('true')
    expect(input.getAttribute('aria-controls')).toBe(element?.id)
    expect(input.getAttribute('aria-activedescendant')).toBe(options()[0]?.id)
    expect([element?.style.left, element?.style.top]).toEqual(['116px', '200px'])
    expect(menu.isOpen()).toBe(true)
  })

  it('再次打开先关上：页面里只有一个菜单', () => {
    openMenu()
    openMenu()
    expect(document.querySelectorAll(`[${SLASH_MENU_MARKER}="menu"]`)).toHaveLength(1)
  })
})

/** 在 target 上按一个键：像输入策略那样在窗口的捕获阶段交给菜单（input-policy.ts）；交回事件与菜单是否处理了 */
function press(key: string, init: KeyboardEventInit & { keyCode?: number } = {}, target: EventTarget = input): { readonly event: KeyboardEvent, readonly handled: boolean } {
  const event = keydown(key, init)
  let handled = false
  const listener = (seen: Event): void => {
    handled = menu.keydown(seen as KeyboardEvent)
  }
  window.addEventListener('keydown', listener, { capture: true })
  try {
    target.dispatchEvent(event)
  }
  finally {
    window.removeEventListener('keydown', listener, { capture: true })
  }
  return { event, handled }
}

describe('按键（S3 spec §4.4）', () => {
  const selected = (): string[] => options().filter(option => option.getAttribute('aria-selected') === 'true').map(option => option.textContent)

  it('↓↑ 换当前项、到头时回绕，aria-activedescendant 跟着变；取消默认，交回已处理', () => {
    openMenu()
    const down = press('ArrowDown')
    expect(down.handled).toBe(true)
    expect(down.event.defaultPrevented).toBe(true)
    expect(selected()).toEqual(['有序列表'])
    expect(input.getAttribute('aria-activedescendant')).toBe(options()[1]?.id)
    press('ArrowDown')
    press('ArrowDown')
    expect(selected()).toEqual(['标题1'])
    press('ArrowUp')
    expect(selected()).toEqual(['水平分割线'])
  })

  it('处理了的键不往下传（stopImmediatePropagation）', () => {
    openMenu()
    const later = vi.fn()
    input.addEventListener('keydown', later)
    press('ArrowDown')
    press('Escape')
    expect(later).not.toHaveBeenCalled()
    press('a')
    expect(later).toHaveBeenCalledTimes(1)
  })

  it('回车：先关上菜单，再交给 choose 当前项', () => {
    let openWhenChosen: boolean | undefined
    menu.open(input, (item) => {
      openWhenChosen = menu.isOpen()
      chosen.push(item.label)
    })
    press('ArrowDown')
    const enter = press('Enter')
    expect(enter.handled).toBe(true)
    expect(enter.event.defaultPrevented).toBe(true)
    expect(chosen).toEqual(['有序列表'])
    expect(openWhenChosen).toBe(false)
    expect(menuElement()).toBeNull()
  })

  it('Esc：关上，去掉输入框上的四个属性', () => {
    openMenu()
    const escape = press('Escape')
    expect(escape.handled).toBe(true)
    expect(escape.event.defaultPrevented).toBe(true)
    expect(menu.isOpen()).toBe(false)
    expect(menuElement()).toBeNull()
    expect(['aria-haspopup', 'aria-expanded', 'aria-controls', 'aria-activedescendant'].map(name => input.hasAttribute(name))).toEqual([false, false, false, false])
    expect(chosen).toEqual([])
  })

  it.each([
    ['输入法处理过的键（keyCode 229）', '/', { keyCode: 229 }],
    ['输入法处理过的键（isComposing）', 'Process', { isComposing: true }],
    ['单按 Shift', 'Shift', { shiftKey: true }],
    ['单按 Meta', 'Meta', { metaKey: true }],
    ['单按 CapsLock', 'CapsLock', {}],
  ])('%s：不处理、菜单不关', (_name, key, init) => {
    openMenu()
    const { event, handled } = press(key, init)
    expect(handled).toBe(false)
    expect(event.defaultPrevented).toBe(false)
    expect(menu.isOpen()).toBe(true)
  })

  it.each([
    ['可见字', 'a', {}],
    ['退格', 'Backspace', {}],
    ['Tab', 'Tab', {}],
    ['左方向键', 'ArrowLeft', {}],
    ['带 Shift 的回车', 'Enter', { shiftKey: true }],
    ['带 Meta 的向下', 'ArrowDown', { metaKey: true }],
    ['带 Alt 的 Esc', 'Escape', { altKey: true }],
  ])('%s：关上菜单，交回未处理，不取消默认，不执行', (_name, key, init) => {
    openMenu()
    const { event, handled } = press(key, init)
    expect(handled).toBe(false)
    expect(event.defaultPrevented).toBe(false)
    expect(menu.isOpen()).toBe(false)
    expect(chosen).toEqual([])
  })

  it('目标不是输入框的 keydown：关上，交回未处理', () => {
    openMenu()
    const other = document.createElement('input')
    document.body.append(other)
    const { handled } = press('ArrowDown', {}, other)
    expect(handled).toBe(false)
    expect(menu.isOpen()).toBe(false)
  })

  it('关着时：交回未处理', () => {
    expect(press('Enter').handled).toBe(false)
  })
})

describe('鼠标（S3 spec §4.5）', () => {
  it('菜单上 pointerdown、mousedown 取消默认（焦点不离开输入框），菜单不关', () => {
    openMenu()
    const pointer = new PointerEvent('pointerdown', { bubbles: true, cancelable: true })
    const mouse = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    options()[1]?.dispatchEvent(pointer)
    options()[1]?.dispatchEvent(mouse)
    expect([pointer.defaultPrevented, mouse.defaultPrevented]).toEqual([true, true])
    expect(menu.isOpen()).toBe(true)
  })

  it('移到某一项上它成为当前项；点击执行它（先关上菜单）', () => {
    openMenu()
    options()[2]?.dispatchEvent(new PointerEvent('pointermove', { bubbles: true }))
    expect(options().map(option => option.getAttribute('aria-selected'))).toEqual(['false', 'false', 'true'])
    expect(input.getAttribute('aria-activedescendant')).toBe(options()[2]?.id)
    options()[1]?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(chosen).toEqual(['有序列表'])
    expect(menu.isOpen()).toBe(false)
  })

  it('点在菜单的空白处（不是某一项）：什么也不执行', () => {
    openMenu()
    menuElement()?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(chosen).toEqual([])
    expect(menu.isOpen()).toBe(true)
  })

  it('点击时 choose 抛错：上报', () => {
    const failure = new Error('执行不了')
    menu.open(input, () => {
      throw failure
    })
    options()[0]?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(reported).toEqual([failure])
  })
})

describe('关上（S3 spec §4.5）', () => {
  it.each([
    ['菜单之外的 pointerdown', () => document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))],
    ['输入框失焦', () => input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))],
    ['菜单之外的 wheel', () => document.body.dispatchEvent(new WheelEvent('wheel', { bubbles: true }))],
    ['页面里别的元素的 scroll', () => document.body.dispatchEvent(new Event('scroll'))],
    ['窗口 resize', () => window.dispatchEvent(new Event('resize'))],
    ['pagehide', () => window.dispatchEvent(new Event('pagehide'))],
  ])('%s', (_name, act) => {
    openMenu()
    act()
    expect(menu.isOpen()).toBe(false)
    expect(menuElement()).toBeNull()
  })

  it('页面变为隐藏时关上；变为可见不算', () => {
    openMenu()
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    expect(menu.isOpen()).toBe(true)
    visibility.mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    expect(menu.isOpen()).toBe(false)
  })

  it('菜单自己的 wheel 与 scroll 不关（项多、视口矮时菜单里能滚动）', () => {
    openMenu()
    menuElement()?.dispatchEvent(new WheelEvent('wheel', { bubbles: true }))
    menuElement()?.dispatchEvent(new Event('scroll'))
    expect(menu.isOpen()).toBe(true)
  })

  it('输入框容器里的 scroll 不关（真实组字时 SDK 包着输入框的 1px 父元素随文字滚动）；容器之外的照样关上', () => {
    // 照 SDK 的结构（docs-ui 的 _initDOM）：这份文档的输入框容器 > 1px 的父元素 > 输入框
    const container = document.createElement('div')
    container.id = 'univer-doc-selection-container-doc-1'
    const inputParent = document.createElement('div')
    container.append(inputParent)
    inputParent.append(input)
    document.body.append(container)
    openMenu()
    for (const target of [inputParent, input, container])
      target.dispatchEvent(new Event('scroll'))
    expect(menu.isOpen()).toBe(true)
    document.body.dispatchEvent(new Event('scroll'))
    expect(menu.isOpen()).toBe(false)
  })

  it('关上时撤掉开着时挂的监听：窗口上的、输入框上的与 document 上的（审查 M-3）', () => {
    const targets = { window, input, document } as const
    const spies = Object.entries(targets).map(([name, target]) => ({
      name,
      added: vi.spyOn(target, 'addEventListener'),
      removed: vi.spyOn(target, 'removeEventListener'),
    }))
    const calls = (pick: 'added' | 'removed'): string[] => spies.flatMap(spy => spy[pick].mock.calls.map(call => `${spy.name}:${String(call[0])}`)).sort()
    openMenu()
    const listened = calls('added')
    expect(listened).toEqual(expect.arrayContaining(['window:pointerdown', 'input:focusout', 'document:visibilitychange']))
    menu.close()
    expect(calls('removed')).toEqual(listened)
    menu.close()
    expect(calls('removed')).toEqual(listened)
  })
})

describe('样式与销毁（S3 spec §4.2、§6.1）', () => {
  it('建立时在 head 里加上带标记的 style；销毁时去掉，开着的菜单关上；可以重复调用；销毁之后 open 什么也不做', () => {
    expect(document.head.querySelectorAll(`style[${SLASH_MENU_MARKER}]`)).toHaveLength(1)
    openMenu()
    menu.dispose()
    expect(document.head.querySelectorAll(`style[${SLASH_MENU_MARKER}]`)).toHaveLength(0)
    expect(menuElement()).toBeNull()
    expect(input.hasAttribute('aria-expanded')).toBe(false)
    menu.dispose()
    openMenu()
    expect(menuElement()).toBeNull()
    expect(menu.isOpen()).toBe(false)
  })
})
