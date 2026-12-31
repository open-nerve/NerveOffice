// 文字文档的输入策略（M6-P3 S2 spec §2、S3 spec §6.1）：装上之后，这份文档的隐藏输入框（按 id 与 SDK 的标记现查，装上之后才建的也认）上的组字按 Chrome 的顺序
// 到达 SDK；别的文档的输入框原样放行；销毁时待发的先补发，之后不再拦。S3 起另有 `/` 的接管与平台菜单，这里核对装配的先后：
// 菜单的按键先于 `/` 的接管，beforeinput 等先关菜单，归一先补发、再接管；接上文档之前不接管。归一、接管与菜单各自的情形在各自的测试里
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installDocInputPolicy } from './input-policy.ts'
import { EMPTY_PARAGRAPH, fakeDocument, IN_TEXT, INSERT_SLASH } from './slash-document.test-support.ts'
import { SLASH_MENU_MARKER } from './slash-menu.ts'

/** SDK 在隐藏输入框上（目标阶段）收到的组字事件：类型与文字 */
type Received = readonly [type: string, data: string]

/** 照 SDK（docs-ui 的 _initInput）建一个文档的隐藏输入框，挂上记录收到的组字事件的替身 */
function hiddenInput(unitId: string): { readonly element: HTMLElement, readonly received: Received[] } {
  const element = document.createElement('div')
  element.id = `__editor_${unitId}`
  element.dataset.uComp = 'editor'
  element.contentEditable = 'true'
  document.body.append(element)
  const received: Received[] = []
  for (const type of ['compositionstart', 'compositionupdate', 'compositionend'])
    element.addEventListener(type, event => received.push([event.type, (event as CompositionEvent).data]))
  return { element, received }
}

/** WebKit 的提交顺序：最后一次 update 仍是拼音，end 的文字是最终文字 */
function commitInWebKitOrder(target: HTMLElement): void {
  target.dispatchEvent(new CompositionEvent('compositionstart', { data: '', bubbles: true, composed: true }))
  target.dispatchEvent(new CompositionEvent('compositionupdate', { data: 'ni', bubbles: true, composed: true }))
  target.dispatchEvent(new CompositionEvent('compositionend', { data: '你', bubbles: true, composed: true }))
}

const WEBKIT_ORDER: readonly Received[] = [['compositionstart', ''], ['compositionupdate', 'ni'], ['compositionend', '你']]
const NORMALIZED: readonly Received[] = [['compositionstart', ''], ['compositionupdate', 'ni'], ['compositionupdate', '你'], ['compositionend', '你']]

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
  document.body.replaceChildren()
})

describe('文字文档的输入策略（M6-P3 S2 spec §2）', () => {
  it('这份文档的隐藏输入框（装上之后才建的）：WebKit 的顺序归成 Chrome 的——先补发最终文字的 update，一个宏任务之后补发 end，原 end 收不到', () => {
    const policy = installDocInputPolicy({ unitId: 'doc-1', view: window })
    try {
      const input = hiddenInput('doc-1')
      commitInWebKitOrder(input.element)
      expect(input.received).toEqual(NORMALIZED.slice(0, 3))
      vi.advanceTimersByTime(0)
      expect(input.received).toEqual(NORMALIZED)
    }
    finally {
      policy.dispose()
    }
  })

  it('别的文档的隐藏输入框：原样放行', () => {
    const policy = installDocInputPolicy({ unitId: 'doc-1', view: window })
    try {
      const other = hiddenInput('doc-2')
      commitInWebKitOrder(other.element)
      vi.advanceTimersByTime(0)
      expect(other.received).toEqual(WEBKIT_ORDER)
    }
    finally {
      policy.dispose()
    }
  })

  it('销毁：待发的 end 当即补发；之后原样放行；可以重复调用', () => {
    const policy = installDocInputPolicy({ unitId: 'doc-1', view: window })
    const input = hiddenInput('doc-1')
    commitInWebKitOrder(input.element)
    policy.dispose()
    expect(input.received).toEqual(NORMALIZED)
    expect(vi.getTimerCount()).toBe(0)
    policy.dispose()
    input.received.length = 0
    commitInWebKitOrder(input.element)
    vi.advanceTimersByTime(0)
    expect(input.received).toEqual(WEBKIT_ORDER)
  })

  it('收尾（M6-P3 S10，交互屏障拦下输入之前）：待发的 end 当即补发；监听仍在，之后照样归一；可以重复调用', () => {
    const policy = installDocInputPolicy({ unitId: 'doc-1', view: window })
    try {
      const input = hiddenInput('doc-1')
      commitInWebKitOrder(input.element)
      policy.settle()
      expect(input.received).toEqual(NORMALIZED)
      expect(vi.getTimerCount()).toBe(0)
      policy.settle()
      input.received.length = 0
      commitInWebKitOrder(input.element)
      vi.advanceTimersByTime(0)
      expect(input.received).toEqual(NORMALIZED)
    }
    finally {
      policy.dispose()
    }
  })

  it('收尾时还没选定的组字撤回（M6-P5 S6）：SDK 收到文字为空的 end，拼音不留在正文里', () => {
    const policy = installDocInputPolicy({ unitId: 'doc-1', view: window })
    try {
      const input = hiddenInput('doc-1')
      input.element.dispatchEvent(new CompositionEvent('compositionstart', { data: '', bubbles: true, composed: true }))
      input.element.dispatchEvent(new CompositionEvent('compositionupdate', { data: 'ni', bubbles: true, composed: true }))
      policy.settle()
      expect(input.received).toEqual([['compositionstart', ''], ['compositionupdate', 'ni'], ['compositionend', '']])
    }
    finally {
      policy.dispose()
    }
  })
})

describe('`/` 的接管与平台菜单的装配（S3 spec §6.1）', () => {
  /** 装上策略、建这份文档的输入框；SDK 在输入框上收到的事件记进 log（`sdk:<类型>[:文字]`），接上的假文档执行的命令也记进 log */
  function setup(): { readonly policy: ReturnType<typeof installDocInputPolicy>, readonly input: HTMLElement, readonly log: string[], readonly report: ReturnType<typeof vi.fn<(error: unknown) => void>> } {
    const report = vi.fn<(error: unknown) => void>()
    const policy = installDocInputPolicy({ unitId: 'doc-1', view: window, report })
    const { element } = hiddenInput('doc-1')
    const log: string[] = []
    for (const type of ['keydown', 'beforeinput', 'input', 'compositionstart', 'compositionupdate', 'compositionend', 'paste'])
      element.addEventListener(type, event => log.push(event instanceof CompositionEvent ? `sdk:${event.type}:${event.data}` : `sdk:${event.type}`))
    return { policy, input: element, log, report }
  }

  function keydown(target: HTMLElement, key: string): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    target.dispatchEvent(event)
    return event
  }

  const menuOpen = (): boolean => document.querySelector(`[${SLASH_MENU_MARKER}="menu"]`) !== null

  it('接上文档之前不接管：`/` 照常到 SDK', () => {
    const { policy, input, log } = setup()
    try {
      expect(keydown(input, '/').defaultPrevented).toBe(false)
      expect(log).toEqual(['sdk:keydown'])
    }
    finally {
      policy.dispose()
    }
  })

  it('接上之后：空段落里键入 `/`，SDK 收不到，平台插入一次，菜单打开', () => {
    const { policy, input, log } = setup()
    try {
      const doc = fakeDocument(EMPTY_PARAGRAPH, log)
      policy.connect(doc)
      expect(keydown(input, '/').defaultPrevented).toBe(true)
      expect(log).toEqual([`execute:${INSERT_SLASH}`])
      expect(menuOpen()).toBe(true)
    }
    finally {
      policy.dispose()
    }
  })

  it('菜单开着时按键先交给菜单：↓ 由菜单处理、SDK 收不到；再键入 `/` 先关上菜单，再由接管插入', () => {
    const { policy, input, log } = setup()
    try {
      policy.connect(fakeDocument(EMPTY_PARAGRAPH, log))
      keydown(input, '/')
      const firstActive = input.getAttribute('aria-activedescendant')
      expect(keydown(input, 'ArrowDown').defaultPrevented).toBe(true)
      expect(input.getAttribute('aria-activedescendant')).not.toBe(firstActive)
      keydown(input, '/')
      expect(log).toEqual([`execute:${INSERT_SLASH}`, `execute:${INSERT_SLASH}`])
      // 第二个 `/` 进的是已有 `/` 的段落，不再开菜单
      expect(menuOpen()).toBe(false)
    }
    finally {
      policy.dispose()
    }
  })

  it('beforeinput 先关菜单，再交给接管：别的字原样到 SDK，`/` 由平台插入', () => {
    const { policy, input, log } = setup()
    try {
      policy.connect(fakeDocument(EMPTY_PARAGRAPH, log))
      keydown(input, '/')
      input.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertText', data: 'a' }))
      expect(menuOpen()).toBe(false)
      expect(log).toEqual([`execute:${INSERT_SLASH}`, 'sdk:beforeinput'])
      log.length = 0
      const slash = new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertText', data: '/' })
      input.dispatchEvent(slash)
      expect(slash.defaultPrevented).toBe(true)
      expect(log).toEqual([`execute:${INSERT_SLASH}`])
    }
    finally {
      policy.dispose()
    }
  })

  it('只有 input（听写等不经按键与组字的输入）同样先关菜单、再交给接管：第二个字原样到 SDK，菜单不留着吃掉接下来的回车；`/` 由平台插入、照样开菜单', () => {
    const { policy, input, log } = setup()
    const inputOnly = (text: string): void => {
      input.textContent = text
      input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }))
    }
    try {
      policy.connect(fakeDocument(EMPTY_PARAGRAPH, log))
      inputOnly('/')
      expect(menuOpen()).toBe(true)
      expect(log).toEqual([`execute:${INSERT_SLASH}`])
      inputOnly('a')
      expect(menuOpen()).toBe(false)
      expect(log).toEqual([`execute:${INSERT_SLASH}`, 'sdk:input'])
    }
    finally {
      policy.dispose()
    }
  })

  it.each(['compositionstart', 'paste', 'cut', 'drop'])('%s 关上菜单', (type) => {
    const { policy, input, log } = setup()
    try {
      policy.connect(fakeDocument(EMPTY_PARAGRAPH, log))
      keydown(input, '/')
      expect(menuOpen()).toBe(true)
      input.dispatchEvent(type === 'compositionstart' ? new CompositionEvent(type, { bubbles: true, data: '' }) : new Event(type, { bubbles: true, cancelable: true }))
      expect(menuOpen()).toBe(false)
    }
    finally {
      policy.dispose()
    }
  })

  it('归一先补发待发的 end，再由接管处理后来的 `/`', () => {
    const { policy, input, log } = setup()
    try {
      policy.connect(fakeDocument(IN_TEXT, log))
      commitInWebKitOrder(input)
      log.length = 0
      keydown(input, '/')
      expect(log).toEqual(['sdk:compositionend:你', `execute:${INSERT_SLASH}`])
    }
    finally {
      policy.dispose()
    }
  })

  it('组字以 `/` 提交：输入框里恰为 `/` 的 update 被扣下，SDK 收到空的 end（撤回组字）之后平台插入；接着键入的 `/` 照常接管（组字已结束）', () => {
    const { policy, input, log } = setup()
    try {
      policy.connect(fakeDocument(EMPTY_PARAGRAPH, log))
      input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }))
      input.textContent = '/'
      input.dispatchEvent(new CompositionEvent('compositionupdate', { bubbles: true, data: '/' }))
      input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '/' }))
      expect(log).toEqual(['sdk:compositionstart:', 'sdk:compositionend:', `execute:${INSERT_SLASH}`])
      expect(menuOpen()).toBe(true)
      expect(vi.getTimerCount()).toBe(0)
      input.textContent = '/'
      input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: '/' }))
      expect(log.at(-1)).toBe(`execute:${INSERT_SLASH}`)
    }
    finally {
      policy.dispose()
    }
  })

  it('监听里出错：上报，原事件照常到 SDK', () => {
    const { policy, input, log, report } = setup()
    try {
      const doc = fakeDocument(EMPTY_PARAGRAPH, log)
      const error = new Error('读选区出错')
      doc.selection = () => {
        throw error
      }
      policy.connect(doc)
      expect(keydown(input, '/').defaultPrevented).toBe(false)
      expect(log).toEqual(['sdk:keydown'])
      expect(report).toHaveBeenCalledWith(error)
    }
    finally {
      policy.dispose()
    }
  })

  it('收尾（M6-P3 S10，S3 独立审查 I-1）：菜单开着就关上，之后按 ↓ 原样到 SDK；监听仍在，`/` 照常接管；可以重复调用', () => {
    const { policy, input, log } = setup()
    try {
      policy.connect(fakeDocument(EMPTY_PARAGRAPH, log))
      keydown(input, '/')
      expect(menuOpen()).toBe(true)
      policy.settle()
      policy.settle()
      expect(menuOpen()).toBe(false)
      log.length = 0
      expect(keydown(input, 'ArrowDown').defaultPrevented).toBe(false)
      expect(keydown(input, '/').defaultPrevented).toBe(true)
      expect(log).toEqual(['sdk:keydown', `execute:${INSERT_SLASH}`])
    }
    finally {
      policy.dispose()
    }
  })

  it('销毁：菜单与样式去掉，之后 `/` 照常到 SDK；可以重复调用', () => {
    const { policy, input, log } = setup()
    policy.connect(fakeDocument(EMPTY_PARAGRAPH, log))
    keydown(input, '/')
    policy.dispose()
    expect(menuOpen()).toBe(false)
    expect(document.head.querySelector(`[${SLASH_MENU_MARKER}="style"]`)).toBeNull()
    expect(['aria-haspopup', 'aria-expanded', 'aria-controls', 'aria-activedescendant'].some(name => input.hasAttribute(name))).toBe(false)
    log.length = 0
    expect(keydown(input, '/').defaultPrevented).toBe(false)
    expect(log).toEqual(['sdk:keydown'])
    policy.dispose()
  })
})
