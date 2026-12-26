// 平台的 `/` 菜单（M6-P3 S3 spec §4，P3 设计 §3.5，总设计 §2.2 第 11 条）：编辑器内部的界面，与 SDK 自己的菜单同一层次，页面不必知道它。
// - 普通 DOM，挂在 body 下、position: fixed，锚在这份文档的隐藏输入框处：SDK 把它放在光标的左上角（internal-api 的 isDocHiddenInput 的登记）。
//   菜单只在空段落打开，光标在行首、插入的 `/` 在光标左侧，所以放在光标右侧、上沿与光标对齐，不盖住这一行；放不下时移进视口（slashMenuPosition）；
// - 焦点一直留在隐藏输入框里：菜单上的 pointerdown、mousedown 取消默认；读屏经 listbox 与 option，当前项由输入框上的
//   aria-activedescendant 指出（开着时另设 aria-haspopup、aria-expanded、aria-controls，关上时四个都去掉；SDK 不在这个元素上设它们）；
// - 按键由输入策略的 keydown 监听先交给它（keydown；那个监听挂在建 Univer 之前，早于 SDK 的快捷键服务）：↓↑ 换项（到头回绕）、回车执行、
//   Esc 关上，都取消默认、不往下传；输入法处理过的键与单按修饰键不管；其他键（含带修饰键的这几个）关上菜单、照常往下传；
// - 关上：菜单之外的 pointerdown、输入框失焦、菜单之外的 wheel、别的元素的 scroll、resize、页面变为隐藏、pagehide（这些监听只在开着时挂上），
//   输入框容器里的 scroll 除外（组字的文字进出时，SDK 包着输入框的 1px 父元素随之滚动，不挪动正文；internal-api 的 isDocHiddenInputScroll），
//   以及装配的一方调用 close（beforeinput、compositionstart 等，input-policy.ts）；
// - 样式写在 head 里带标记的 style 元素中，随菜单建立加上、销毁时去掉（写法同 read-only/advanced-find.ts；页面的 CSP 允许内联样式）。
//   外观照 SDK 的右键菜单面板（ui 的 ContextMenuPanel）：白底、圆角、阴影，宽 212px，项高 28px，当前项灰底。
// 选中一项时先关上菜单，再交给打开时给的 choose（执行在 slash-input.ts）
import type { SlashItem } from './slash-items.ts'
import { imeHandledKey } from '../../shared/lib/ime-key.ts'
import { isDocHiddenInputScroll } from '../internal-api/common-ui.ts'

/** 菜单元素（值为 menu）与样式元素（值为 style）上的标记属性：E2E 与排查按它找 */
export const SLASH_MENU_MARKER = 'data-nerve-slash-menu'

const CLASS_NAME = 'nerve-slash-menu'
/** 菜单的左边在光标右侧多远（px） */
const CARET_GAP = 16
/** 离视口边缘至少多远（px） */
const VIEWPORT_MARGIN = 8
/** 单按时不算“其他键”的修饰键（KeyboardEvent.key 的取值） */
const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'OS', 'CapsLock', 'NumLock', 'ScrollLock', 'Fn', 'FnLock', 'Hyper', 'Super', 'Symbol', 'SymbolLock'])
/** 菜单开着时设在输入框上的读屏属性 */
const INPUT_ATTRIBUTES = ['aria-haspopup', 'aria-expanded', 'aria-controls', 'aria-activedescendant'] as const

const STYLE = `
.${CLASS_NAME} {
  position: fixed;
  z-index: 1030;
  box-sizing: border-box;
  width: 212px;
  max-height: calc(100vh - ${VIEWPORT_MARGIN * 2}px);
  overflow-y: auto;
  margin: 0;
  padding: 6px;
  border: 1px solid #e5e5e5;
  border-radius: 8px;
  background: #fff;
  box-shadow: 0 4px 16px rgb(30 40 77 / 12%);
  color: #1e222b;
  font-size: 13px;
  line-height: 20px;
  user-select: none;
}
.${CLASS_NAME}__item {
  display: flex;
  align-items: center;
  height: 28px;
  padding: 0 8px;
  border-radius: 4px;
  cursor: pointer;
  white-space: nowrap;
}
.${CLASS_NAME}__item[aria-selected="true"] {
  background: #f1f2f6;
}
`

/** 页面里各个菜单的编号：元素的 id 不重复 */
let menuCount = 0

interface Point {
  readonly left: number
  readonly top: number
}

interface Size {
  readonly width: number
  readonly height: number
}

/** 菜单的位置（S3 spec §4.2）：光标右侧 16px、上沿与光标对齐；下方、右侧放不下时移进视口，至少离边缘 8px */
export function slashMenuPosition(caret: Point, menu: Size, viewport: Size): Point {
  return {
    left: Math.max(VIEWPORT_MARGIN, Math.min(caret.left + CARET_GAP, viewport.width - VIEWPORT_MARGIN - menu.width)),
    top: Math.max(VIEWPORT_MARGIN, Math.min(caret.top, viewport.height - VIEWPORT_MARGIN - menu.height)),
  }
}

export interface SlashMenuOptions {
  /** 编辑器所在的窗口：菜单挂在它的文档里 */
  readonly view: Window
  readonly items: readonly SlashItem[]
  /** 点击时 choose 抛出的异常（默认 reportError） */
  readonly report?: (error: unknown) => void
}

export interface SlashMenu {
  /** 锚在 input（这份文档的隐藏输入框）处打开；已开着时先关上。选中一项时先关上菜单，再调用 choose */
  readonly open: (input: HTMLElement, choose: (item: SlashItem) => void) => void
  /** 关上（关着时什么也不做） */
  readonly close: () => void
  readonly isOpen: () => boolean
  /** 开着时的一次 keydown：↓↑ 回车 Esc 处理了交回 true（已取消默认、不往下传）；输入法处理过的键与单按修饰键不管；其他键关上菜单、交回 false */
  readonly keydown: (event: KeyboardEvent) => boolean
  /** 关上菜单、去掉样式；可以重复调用，之后 open 什么也不做 */
  readonly dispose: () => void
}

/** 开着的菜单 */
interface OpenMenu {
  readonly element: HTMLElement
  readonly options: readonly HTMLElement[]
  readonly input: HTMLElement
  readonly choose: (item: SlashItem) => void
  active: number
  /** 撤掉开着时挂在窗口、文档与输入框上的监听 */
  stopListening: () => void
}

export function createSlashMenu({ view, items, report = error => reportError(error) }: SlashMenuOptions): SlashMenu {
  const page = view.document
  const style = page.createElement('style')
  style.setAttribute(SLASH_MENU_MARKER, 'style')
  style.textContent = STYLE
  page.head.append(style)
  menuCount += 1
  const menuId = `${CLASS_NAME}-${menuCount}`
  let current: OpenMenu | undefined
  let disposed = false

  const setActive = (menu: OpenMenu, index: number): void => {
    menu.active = index
    menu.options.forEach((option, at) => option.setAttribute('aria-selected', String(at === index)))
    const option = menu.options[index]
    if (option === undefined)
      return
    menu.input.setAttribute('aria-activedescendant', option.id)
    // 视口矮、菜单在滚动时，把当前项滚进可见范围
    if (menu.element.scrollHeight > menu.element.clientHeight)
      option.scrollIntoView({ block: 'nearest' })
  }

  const close = (): void => {
    const menu = current
    if (menu === undefined)
      return
    current = undefined
    menu.stopListening()
    menu.element.remove()
    for (const name of INPUT_ATTRIBUTES)
      menu.input.removeAttribute(name)
  }

  const choose = (menu: OpenMenu, index: number): void => {
    const item = items[index]
    close()
    if (item !== undefined)
      menu.choose(item)
  }

  /** 事件落在哪一项上（不在任何一项上时为 -1） */
  const optionIndexOf = (menu: OpenMenu, target: EventTarget | null): number => {
    const option = target instanceof Element ? target.closest('[role="option"]') : null
    return option instanceof HTMLElement ? menu.options.indexOf(option) : -1
  }

  /** 开着时的监听：菜单上的鼠标，以及关上它的事件。菜单元素上的随元素丢弃；交回撤掉其余监听的函数 */
  const listen = (menu: OpenMenu): (() => void) => {
    const { element, input } = menu
    const keepFocus = (event: Event): void => {
      event.preventDefault()
    }
    element.addEventListener('pointerdown', keepFocus)
    element.addEventListener('mousedown', keepFocus)
    element.addEventListener('pointermove', (event) => {
      const index = optionIndexOf(menu, event.target)
      if (index >= 0 && index !== menu.active)
        setActive(menu, index)
    })
    element.addEventListener('click', (event) => {
      const index = optionIndexOf(menu, event.target)
      if (index < 0)
        return
      try {
        choose(menu, index)
      }
      catch (error) {
        report(error)
      }
    })
    const outside = (event: Event): boolean => !(event.target instanceof Node && element.contains(event.target))
    const closeIfOutside = (event: Event): void => {
      if (outside(event))
        close()
    }
    // 输入框容器里的滚动只是输入框自己的（真实组字时随文字进出），不挪动正文在画面上的位置
    const closeIfScrolled = (event: Event): void => {
      if (outside(event) && !isDocHiddenInputScroll(event.target, input))
        close()
    }
    const closeIfHidden = (): void => {
      if (page.visibilityState === 'hidden')
        close()
    }
    const onWindow: readonly (readonly [string, (event: Event) => void])[] = [
      ['pointerdown', closeIfOutside],
      ['wheel', closeIfOutside],
      ['scroll', closeIfScrolled],
      ['resize', close],
      ['pagehide', close],
    ]
    for (const [type, listener] of onWindow)
      view.addEventListener(type, listener, { capture: true })
    input.addEventListener('focusout', close)
    page.addEventListener('visibilitychange', closeIfHidden)
    return () => {
      for (const [type, listener] of onWindow)
        view.removeEventListener(type, listener, { capture: true })
      input.removeEventListener('focusout', close)
      page.removeEventListener('visibilitychange', closeIfHidden)
    }
  }

  const open = (input: HTMLElement, chooseItem: (item: SlashItem) => void): void => {
    if (disposed)
      return
    close()
    const element = page.createElement('div')
    element.className = CLASS_NAME
    element.id = menuId
    element.setAttribute(SLASH_MENU_MARKER, 'menu')
    element.setAttribute('role', 'listbox')
    element.setAttribute('aria-label', '插入')
    const options = items.map((item, index) => {
      const option = page.createElement('div')
      option.className = `${CLASS_NAME}__item`
      option.id = `${menuId}-${index}`
      option.setAttribute('role', 'option')
      option.textContent = item.label
      return option
    })
    element.append(...options)
    // 先挂上量出尺寸，再放到位置上：同一个任务里完成，中间不会画出来
    page.body.append(element)
    const caret = input.getBoundingClientRect()
    const size = element.getBoundingClientRect()
    const position = slashMenuPosition({ left: caret.left, top: caret.top }, { width: size.width, height: size.height }, { width: view.innerWidth, height: view.innerHeight })
    element.style.left = `${position.left}px`
    element.style.top = `${position.top}px`
    input.setAttribute('aria-haspopup', 'listbox')
    input.setAttribute('aria-expanded', 'true')
    input.setAttribute('aria-controls', menuId)
    const menu: OpenMenu = { element, options, input, choose: chooseItem, active: 0, stopListening: () => {} }
    current = menu
    setActive(menu, 0)
    menu.stopListening = listen(menu)
  }

  const keydown = (event: KeyboardEvent): boolean => {
    const menu = current
    if (menu === undefined)
      return false
    if (event.target !== menu.input) {
      close()
      return false
    }
    if (imeHandledKey(event) || MODIFIER_KEYS.has(event.key))
      return false
    const plain = !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey
    const count = menu.options.length
    if (!plain || !['ArrowDown', 'ArrowUp', 'Enter', 'Escape'].includes(event.key) || count === 0) {
      close()
      return false
    }
    event.preventDefault()
    event.stopImmediatePropagation()
    if (event.key === 'ArrowDown')
      setActive(menu, (menu.active + 1) % count)
    else if (event.key === 'ArrowUp')
      setActive(menu, (menu.active - 1 + count) % count)
    else if (event.key === 'Enter')
      choose(menu, menu.active)
    else
      close()
    return true
  }

  return {
    open,
    close,
    isOpen: () => current !== undefined,
    keydown,
    dispose() {
      if (disposed)
        return
      disposed = true
      close()
      style.remove()
    },
  }
}
