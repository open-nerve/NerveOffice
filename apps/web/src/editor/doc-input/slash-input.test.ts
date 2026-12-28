// `/` 的接管（slash-input.ts，M6-P3 S3 spec §3、§4.6）：假的文档接口加真的菜单。事件像输入策略那样在窗口的捕获阶段交给接管（input-policy.ts），
// 在隐藏输入框上派发；输入框上（目标阶段）的监听当作 SDK，核对它收没收到
import type { FakeDocument } from './slash-document.test-support.ts'
import type { SlashInput } from './slash-input.ts'
import type { SlashMenu } from './slash-menu.ts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DELETE_LEFT, EMPTY_CELL, EMPTY_PARAGRAPH, fakeDocument, IN_TEXT, INSERT, INSERT_SLASH, REPLACE_SLASH } from './slash-document.test-support.ts'
import { createSlashInput } from './slash-input.ts'
import { SLASH_ITEMS } from './slash-items.ts'
import { createSlashMenu, SLASH_MENU_MARKER } from './slash-menu.ts'

let input: HTMLElement
let menu: SlashMenu
let slash: SlashInput
let report: ReturnType<typeof vi.fn<(error: unknown) => void>>
/** 输入框上（目标阶段）收到的事件：当作 SDK 收到的 */
let sdkSeen: string[]

beforeEach(() => {
  input = document.createElement('div')
  input.contentEditable = 'true'
  document.body.append(input)
  sdkSeen = []
  for (const type of ['keydown', 'beforeinput', 'input', 'compositionstart', 'compositionend'])
    input.addEventListener(type, event => sdkSeen.push(event.type))
  report = vi.fn<(error: unknown) => void>()
  menu = createSlashMenu({ view: window, items: SLASH_ITEMS, report })
  slash = createSlashInput({ isDocInput: target => target === input, menu, report })
})

afterEach(() => {
  menu.dispose()
  document.body.replaceChildren()
})

/** 在 target 上派发：像输入策略那样在窗口的捕获阶段先交给 handler */
function dispatch<E extends Event>(event: E, handler: (event: E) => void, target: EventTarget = input): E {
  const listener = (seen: Event): void => {
    handler(seen as E)
  }
  window.addEventListener(event.type, listener, { capture: true })
  try {
    target.dispatchEvent(event)
  }
  finally {
    window.removeEventListener(event.type, listener, { capture: true })
  }
  return event
}

function keydown(key: string, init: KeyboardEventInit & { keyCode?: number } = {}, target: EventTarget = input): KeyboardEvent {
  const { keyCode, ...rest } = init
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...rest })
  if (keyCode !== undefined)
    Object.defineProperty(event, 'keyCode', { value: keyCode })
  return dispatch(event, seen => slash.keydown(seen), target)
}

function beforeinput(init: InputEventInit, target: EventTarget = input): InputEvent {
  return dispatch(new InputEvent('beforeinput', { bubbles: true, cancelable: true, ...init }), seen => slash.beforeinput(seen), target)
}

/** input 事件：先把输入框的文字写成 text（浏览器写进去之后才发 input） */
function inputEvent(text: string, init: InputEventInit = {}, target: HTMLElement = input): InputEvent {
  target.textContent = text
  return dispatch(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text, ...init }), seen => slash.input(seen), target)
}

function composition(type: 'compositionstart' | 'compositionend', data = '', target: EventTarget = input): void {
  dispatch(new CompositionEvent(type, { bubbles: true, data }), seen => (type === 'compositionstart' ? slash.compositionstart(seen) : slash.compositionend(seen)), target)
}

function connected(sample: { stream: string, caret: number }): FakeDocument {
  const doc = fakeDocument(sample)
  slash.connect(doc)
  return doc
}

const menuElement = (): Element | null => document.querySelector(`[${SLASH_MENU_MARKER}="menu"]`)
function option(label: string): HTMLElement {
  const found = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(element => element.textContent === label)
  if (found === undefined)
    throw new Error(`菜单里没有 ${label}`)
  return found
}
/** 等执行一项的几步命令都交回 */
const settle = async (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0))

describe('keydown（S3 spec §3.1）', () => {
  it('非空段落里键入 `/`：取消默认、SDK 收不到，平台插入一次，不开菜单', () => {
    const doc = connected(IN_TEXT)
    const event = keydown('/')
    expect(event.defaultPrevented).toBe(true)
    expect(sdkSeen).toEqual([])
    expect(doc.calls).toEqual([INSERT_SLASH])
    expect(doc.stream).toBe('a/b\r\n')
    expect(menu.isOpen()).toBe(false)
  })

  it('表格之外的空段落里：同样插入，平台菜单打开、锚在这个输入框上', () => {
    const doc = connected(EMPTY_PARAGRAPH)
    keydown('/')
    expect(doc.calls).toEqual([INSERT_SLASH])
    expect(menu.isOpen()).toBe(true)
    expect(menuElement()).not.toBeNull()
    expect(input.getAttribute('aria-expanded')).toBe('true')
  })

  it('空单元格里：插入，不开菜单', () => {
    const doc = connected(EMPTY_CELL)
    keydown('/')
    expect(doc.calls).toEqual([INSERT_SLASH])
    expect(menu.isOpen()).toBe(false)
  })

  it.each([
    ['带 Shift（有的键盘布局）', { shiftKey: true }],
    ['小键盘的 `/`', { code: 'NumpadDivide' }],
  ])('%s：同样接管', (_name, init) => {
    const doc = connected(IN_TEXT)
    expect(keydown('/', init).defaultPrevented).toBe(true)
    expect(doc.calls).toEqual([INSERT_SLASH])
  })

  it.each([
    ['keyCode 229', { keyCode: 229 }],
    ['isComposing', { isComposing: true }],
  ])('输入法已处理（%s）：只是不往下传，不取消默认、不插入', (_name, init) => {
    const doc = connected(EMPTY_PARAGRAPH)
    const event = keydown('/', init)
    expect(event.defaultPrevented).toBe(false)
    expect(sdkSeen).toEqual([])
    expect(doc.calls).toEqual([])
    expect(menu.isOpen()).toBe(false)
  })

  it.each([
    ['Alt', { altKey: true }],
    ['Ctrl', { ctrlKey: true }],
    ['Meta', { metaKey: true }],
  ])('带 %s：不接管，SDK 照常收到', (_name, init) => {
    const doc = connected(EMPTY_PARAGRAPH)
    const event = keydown('/', init)
    expect(event.defaultPrevented).toBe(false)
    expect(sdkSeen).toEqual(['keydown'])
    expect(doc.calls).toEqual([])
  })

  it('选区不折叠：不接管（SDK 照常把选区换成 `/`）', () => {
    const doc = connected(IN_TEXT)
    doc.range = { start: 0, end: 2 }
    expect(keydown('/').defaultPrevented).toBe(false)
    expect(sdkSeen).toEqual(['keydown'])
    expect(doc.calls).toEqual([])
  })

  it.each([
    ['按键', () => keydown('/').defaultPrevented],
    ['beforeinput', () => beforeinput({ inputType: 'insertText', data: '/' }).defaultPrevented],
    ['input', () => inputEvent('/').defaultPrevented || input.childNodes.length === 0],
  ])('全选几个空段落（每一段都是长度为零的选区，当前的那一段看上去只是光标）：%s同样接管，照键入换掉整个选区，不开菜单；放给 SDK 的话，它当成光标、开自己的菜单', (_name, press) => {
    const doc = connected(EMPTY_PARAGRAPH)
    doc.range = { start: 3, end: 3, more: true }
    expect(press()).toBe(true)
    expect(sdkSeen).toEqual([])
    expect(doc.calls).toEqual([REPLACE_SLASH])
    expect(menu.isOpen()).toBe(false)
  })

  it('取不到选区：不接管', () => {
    const doc = connected(IN_TEXT)
    doc.range = undefined
    expect(keydown('/').defaultPrevented).toBe(false)
    expect(sdkSeen).toEqual(['keydown'])
  })

  it('没接上文档之前：一律不接管（输入法已处理的也照常往下传）', () => {
    expect(keydown('/').defaultPrevented).toBe(false)
    keydown('/', { keyCode: 229 })
    expect(sdkSeen).toEqual(['keydown', 'keydown'])
  })

  it('别的元素上、别的键：不接管', () => {
    const doc = connected(EMPTY_PARAGRAPH)
    const other = document.createElement('input')
    document.body.append(other)
    expect(keydown('/', {}, other).defaultPrevented).toBe(false)
    expect(keydown('a').defaultPrevented).toBe(false)
    expect(keydown('Divide').defaultPrevented).toBe(false)
    expect(doc.calls).toEqual([])
  })

  it('接上文档可以重复，以最后一次为准', () => {
    const first = connected(IN_TEXT)
    const second = connected(EMPTY_PARAGRAPH)
    keydown('/')
    expect(first.calls).toEqual([])
    expect(second.calls).toEqual([INSERT_SLASH])
  })
})

describe('beforeinput（S3 spec §3.2）', () => {
  it('insertText 的 `/`、可以取消、选区折叠：取消默认、SDK 收不到，平台插入；空段落开菜单', () => {
    const doc = connected(EMPTY_PARAGRAPH)
    const event = beforeinput({ inputType: 'insertText', data: '/' })
    expect(event.defaultPrevented).toBe(true)
    expect(sdkSeen).toEqual([])
    expect(doc.calls).toEqual([INSERT_SLASH])
    expect(menu.isOpen()).toBe(true)
  })

  it.each([
    ['不能取消', { inputType: 'insertText', data: '/', cancelable: false }],
    ['别的字', { inputType: 'insertText', data: 'a' }],
    ['组字里的文字', { inputType: 'insertCompositionText', data: '/' }],
  ])('%s：原样放行', (_name, init) => {
    const doc = connected(EMPTY_PARAGRAPH)
    const event = beforeinput(init)
    expect(event.defaultPrevented).toBe(false)
    expect(sdkSeen).toEqual(['beforeinput'])
    expect(doc.calls).toEqual([])
  })

  it('选区不折叠、没接上文档、别的元素：原样放行', () => {
    const other = document.createElement('div')
    document.body.append(other)
    expect(beforeinput({ inputType: 'insertText', data: '/' }).defaultPrevented).toBe(false)
    const doc = connected(IN_TEXT)
    expect(beforeinput({ inputType: 'insertText', data: '/' }, other).defaultPrevented).toBe(false)
    doc.range = { start: 0, end: 2 }
    expect(beforeinput({ inputType: 'insertText', data: '/' }).defaultPrevented).toBe(false)
    expect(doc.calls).toEqual([])
  })
})

describe('input（S3 spec §3.3）', () => {
  it('输入框里恰为 `/`、不在组字中、选区折叠：SDK 收不到，输入框清空，平台插入；空段落开菜单', () => {
    const doc = connected(EMPTY_PARAGRAPH)
    inputEvent('/')
    expect(sdkSeen).toEqual([])
    expect(input.childNodes.length).toBe(0)
    expect(doc.calls).toEqual([INSERT_SLASH])
    expect(menu.isOpen()).toBe(true)
  })

  it('组字中（这份文档的输入框上见过 compositionstart、还没见到 compositionend）：放行；结束之后照常接管', () => {
    const doc = connected(IN_TEXT)
    composition('compositionstart')
    inputEvent('/', { inputType: 'insertCompositionText' })
    expect(doc.calls).toEqual([])
    expect(input.textContent).toBe('/')
    composition('compositionend', '/')
    inputEvent('/')
    expect(doc.calls).toEqual([INSERT_SLASH])
  })

  it('别的元素上的 compositionstart 不算组字', () => {
    const doc = connected(IN_TEXT)
    const other = document.createElement('div')
    document.body.append(other)
    composition('compositionstart', '', other)
    inputEvent('/')
    expect(doc.calls).toEqual([INSERT_SLASH])
  })

  it.each([
    ['isComposing 为真', { isComposing: true }],
    ['撤销', { inputType: 'historyUndo' }],
    ['重做', { inputType: 'historyRedo' }],
  ])('%s：放行', (_name, init) => {
    const doc = connected(IN_TEXT)
    inputEvent('/', init)
    expect(sdkSeen).toEqual(['input'])
    expect(input.textContent).toBe('/')
    expect(doc.calls).toEqual([])
  })

  it('输入框里不恰为 `/`、选区不折叠、没接上文档：放行', () => {
    inputEvent('/')
    const doc = connected(IN_TEXT)
    inputEvent('a/')
    inputEvent('')
    doc.range = { start: 0, end: 2 }
    inputEvent('/')
    expect(sdkSeen).toEqual(['input', 'input', 'input', 'input'])
    expect(doc.calls).toEqual([])
  })
})

describe('组字里的 `/`：归一的接管点（S3 spec §3.4）', () => {
  const update = (): CompositionEvent => {
    const event = new CompositionEvent('compositionupdate', { bubbles: true, data: '/' })
    input.dispatchEvent(event)
    return event
  }

  it('withholdUpdate：输入框里恰为 `/`、选区折叠时拦下', () => {
    const doc = connected(IN_TEXT)
    input.textContent = '/'
    expect(slash.takeover.withholdUpdate(update())).toBe(true)
    input.textContent = 'a/'
    expect(slash.takeover.withholdUpdate(update())).toBe(false)
    input.textContent = '/'
    doc.range = { start: 0, end: 2 }
    expect(slash.takeover.withholdUpdate(update())).toBe(false)
    doc.range = undefined
    expect(slash.takeover.withholdUpdate(update())).toBe(false)
  })

  it('withholdUpdate：没接上文档时不拦', () => {
    input.textContent = '/'
    expect(slash.takeover.withholdUpdate(update())).toBe(false)
  })

  it('claimEnd：文字恰为 `/`、已接上文档、取得到选区时接管（选区不折叠也接管：提交时换掉整个选区）', () => {
    expect(slash.takeover.claimEnd('/')).toBe(false)
    const doc = connected(IN_TEXT)
    expect(slash.takeover.claimEnd('/')).toBe(true)
    expect(slash.takeover.claimEnd('／')).toBe(false)
    expect(slash.takeover.claimEnd('/a')).toBe(false)
    doc.range = { start: 0, end: 2 }
    expect(slash.takeover.claimEnd('/')).toBe(true)
    doc.range = undefined
    expect(slash.takeover.claimEnd('/')).toBe(false)
  })

  it('commit：按当时的选区插入，空段落开菜单', () => {
    const doc = connected(EMPTY_PARAGRAPH)
    slash.takeover.commit('/', input)
    expect(doc.calls).toEqual([INSERT_SLASH])
    expect(doc.stream).toBe('ab\r/\r\n')
    expect(menu.isOpen()).toBe(true)
  })

  it('commit：选区不折叠时（SDK 撤回组字时连同多段、表格里的与整篇的选区一起恢复）照键入的做法换掉整个选区，不用插入的命令（它只换活动的一段）；不开菜单（S3 独立审查 M-1）', () => {
    const doc = connected(EMPTY_PARAGRAPH)
    doc.range = { start: 0, end: 3 }
    slash.takeover.commit('/', input)
    expect(doc.calls).toEqual([REPLACE_SLASH])
    expect(doc.stream).toBe('/\r\n')
    expect(menu.isOpen()).toBe(false)
  })

  it('commit：当前的那一段折叠着、另外还选着别的，同样换掉整个选区', () => {
    const doc = connected(EMPTY_PARAGRAPH)
    doc.range = { start: 3, end: 3, more: true }
    slash.takeover.commit('/', input)
    expect(doc.calls).toEqual([REPLACE_SLASH])
    expect(menu.isOpen()).toBe(false)
  })
})

describe('插入没有成功（S3 spec §3.5）', () => {
  it('交回 false：这次打开的菜单关上，不重试', async () => {
    const doc = connected(EMPTY_PARAGRAPH)
    doc.results.set(INSERT, async () => Promise.resolve(false))
    keydown('/')
    expect(menu.isOpen()).toBe(true)
    await settle()
    expect(menu.isOpen()).toBe(false)
    expect(doc.calls).toEqual([INSERT_SLASH])
    expect(report).not.toHaveBeenCalled()
  })

  it('出错：上报异常本身，菜单关上', async () => {
    const doc = connected(EMPTY_PARAGRAPH)
    const error = new Error('插入出错')
    doc.results.set(INSERT, async () => Promise.reject(error))
    keydown('/')
    await settle()
    expect(menu.isOpen()).toBe(false)
    expect(report).toHaveBeenCalledExactlyOnceWith(error)
  })

  it('同步抛出：上报，不开菜单', () => {
    const doc = connected(EMPTY_PARAGRAPH)
    const error = new Error('插入同步出错')
    doc.execute = () => {
      throw error
    }
    const event = keydown('/')
    expect(event.defaultPrevented).toBe(true)
    expect(menu.isOpen()).toBe(false)
    expect(report).toHaveBeenCalledExactlyOnceWith(error)
  })

  it('选区不折叠时换掉选区：交回 false 不重试；出错（含同步抛出）上报异常本身', async () => {
    const doc = connected(IN_TEXT)
    doc.range = { start: 0, end: 2 }
    doc.results.set('replaceSelection', async () => Promise.resolve(false))
    slash.takeover.commit('/', input)
    await settle()
    expect(doc.calls).toEqual([REPLACE_SLASH])
    expect(report).not.toHaveBeenCalled()
    const error = new Error('换掉选区出错')
    doc.results.set('replaceSelection', async () => Promise.reject(error))
    slash.takeover.commit('/', input)
    await settle()
    expect(report).toHaveBeenCalledExactlyOnceWith(error)
    const thrown = new Error('换掉选区同步出错')
    doc.replaceSelection = () => {
      throw thrown
    }
    slash.takeover.commit('/', input)
    expect(report).toHaveBeenLastCalledWith(thrown)
    expect(doc.calls).toEqual([REPLACE_SLASH, REPLACE_SLASH])
    expect(menu.isOpen()).toBe(false)
  })

  it('早先那次插入的结果晚到：不关后来打开的菜单', async () => {
    const doc = connected(EMPTY_PARAGRAPH)
    let finishFirst: (done: boolean) => void = () => {}
    doc.results.set(INSERT, async () => new Promise<boolean>((resolve) => {
      finishFirst = resolve
    }))
    keydown('/')
    doc.results.delete(INSERT)
    doc.stream = EMPTY_PARAGRAPH.stream
    doc.range = { start: EMPTY_PARAGRAPH.caret, end: EMPTY_PARAGRAPH.caret }
    keydown('/')
    expect(menu.isOpen()).toBe(true)
    finishFirst(false)
    await settle()
    expect(menu.isOpen()).toBe(true)
  })
})

describe('执行一项（S3 spec §4.6）', () => {
  /** 空段落里键入 `/`、菜单打开之后点 label 那一项 */
  async function pick(label: string): Promise<void> {
    keydown('/')
    expect(menu.isOpen()).toBe(true)
    option(label).click()
    await settle()
  }

  it('先删去 `/`，再执行这一项的命令；菜单先关上', async () => {
    const doc = connected(EMPTY_PARAGRAPH)
    await pick('有序列表')
    expect(menu.isOpen()).toBe(false)
    expect(doc.calls).toEqual([INSERT_SLASH, DELETE_LEFT, 'doc.command.order-list'])
    expect(doc.stream).toBe(EMPTY_PARAGRAPH.stream)
  })

  it('回车选当前项：同样执行', async () => {
    const doc = connected(EMPTY_PARAGRAPH)
    keydown('/')
    dispatch(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }), (event) => {
      menu.keydown(event)
    })
    await settle()
    expect(doc.calls).toEqual([INSERT_SLASH, DELETE_LEFT, 'doc.command.h1-heading'])
  })

  it('光标已经不在 `/` 之后：什么也不做', async () => {
    const doc = connected(EMPTY_PARAGRAPH)
    keydown('/')
    doc.range = { start: EMPTY_PARAGRAPH.caret, end: EMPTY_PARAGRAPH.caret }
    option('标题2').click()
    await settle()
    expect(doc.calls).toEqual([INSERT_SLASH])
  })

  it('记下的位置上已经不是 `/`：什么也不做', async () => {
    const doc = connected(EMPTY_PARAGRAPH)
    keydown('/')
    doc.stream = 'ab\rx\r\n'
    option('标题2').click()
    await settle()
    expect(doc.calls).toEqual([INSERT_SLASH])
  })

  it('选区不折叠：什么也不做', async () => {
    const doc = connected(EMPTY_PARAGRAPH)
    keydown('/')
    doc.range = { start: 3, end: 4 }
    option('标题2').click()
    await settle()
    expect(doc.calls).toEqual([INSERT_SLASH])
  })

  it('删去 `/` 交回 false：停下，不执行这一项', async () => {
    const doc = connected(EMPTY_PARAGRAPH)
    doc.results.set(DELETE_LEFT, async () => Promise.resolve(false))
    await pick('标题3')
    expect(doc.calls).toEqual([INSERT_SLASH, DELETE_LEFT])
    expect(report).not.toHaveBeenCalled()
  })

  it('删去 `/` 出错：上报，不执行这一项', async () => {
    const doc = connected(EMPTY_PARAGRAPH)
    const error = new Error('删除出错')
    doc.results.set(DELETE_LEFT, async () => Promise.reject(error))
    await pick('标题3')
    expect(doc.calls).toEqual([INSERT_SLASH, DELETE_LEFT])
    expect(report).toHaveBeenCalledExactlyOnceWith(error)
  })

  it('这一项的命令交回 false 或出错：不重试；出错时上报', async () => {
    const doc = connected(EMPTY_PARAGRAPH)
    doc.results.set('doc.command.check-list', async () => Promise.resolve(false))
    await pick('任务列表')
    expect(doc.calls).toEqual([INSERT_SLASH, DELETE_LEFT, 'doc.command.check-list'])
    const error = new Error('命令出错')
    doc.results.set('doc.command.check-list', async () => Promise.reject(error))
    doc.calls.length = 0
    await pick('任务列表')
    expect(doc.calls).toEqual([INSERT_SLASH, DELETE_LEFT, 'doc.command.check-list'])
    expect(report).toHaveBeenCalledExactlyOnceWith(error)
  })

  it('读正文或选区时出错：上报，不执行', async () => {
    const doc = connected(EMPTY_PARAGRAPH)
    keydown('/')
    const error = new Error('读选区出错')
    doc.selection = () => {
      throw error
    }
    option('标题4').click()
    await settle()
    expect(doc.calls).toEqual([INSERT_SLASH])
    expect(report).toHaveBeenCalledExactlyOnceWith(error)
  })
})
