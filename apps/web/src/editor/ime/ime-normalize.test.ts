// 输入法事件归一（ime-normalize.ts，M6-P3 S2 spec §3、§5.1）：SDK 收到的事件序列。真实 SDK 的组字控制器在 jsdom 里建不出来（spec §1.4），
// 这里用替身挂在隐藏输入框上（目标阶段），像 SDK 那样在命令完成之后（几次微任务之后）才记下 update 的文字；撤销重做的结果在 E2E 里核对
import type { ImeReplay, ReplayEvent } from '../testing/ime-records.ts'
import type { ImeNormalizer, ImeTakeover } from './ime-normalize.ts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { watchComposition } from '../composition-watch.ts'
import { def013Replays } from '../testing/def013-records.test-support.ts'
import { normalizeImeEvents } from './ime-normalize.ts'

/** 浏览器派发原生事件时，每个监听执行完都有一次微任务检查点；测试里每派发一个“原生”事件就清空微任务来模拟（spec §1.1） */
async function drainMicrotasks(): Promise<void> {
  for (let turn = 0; turn < 20; turn += 1)
    await Promise.resolve()
}

/** SDK 在隐藏输入框上收的事件（docs-ui 的 _initInputEvents），另加几种补发时机的事件，用来核对先后 */
const SDK_EVENTS = ['compositionstart', 'compositionupdate', 'compositionend', 'keydown', 'keyup', 'beforeinput', 'input', 'paste', 'cut', 'drop', 'pointerdown', 'mousedown', 'blur', 'focusout'] as const

/** SDK 收到的一个事件 */
interface Received {
  readonly type: string
  readonly data: string
  /** 测试派发的（“原生”）；否则是归一补发的 */
  readonly native: boolean
  /** 到达时替身记下的组字文字（SDK 的 _previousIMEContent） */
  readonly previous: string
  readonly event: Event
}

function dataOf(event: Event): string {
  if (event instanceof CompositionEvent)
    return event.data
  if (event instanceof InputEvent)
    return event.data ?? ''
  return ''
}

interface Harness {
  readonly input: HTMLElement
  readonly other: HTMLInputElement
  /** SDK 的替身收到的事件，按先后 */
  readonly received: Received[]
  /** 全部的先后：SDK 收到的（sdk:类型:文字）、组合观察的变化（watch:组字中 / watch:结束）与各处收到的补发时机事件（event:类型） */
  readonly log: string[]
  readonly reported: unknown[]
  readonly normalizer: ImeNormalizer
  /** 派发一个“原生”事件并清空微任务 */
  readonly native: (target: EventTarget, event: Event) => Promise<void>
  readonly composing: () => boolean
}

let harness: Harness | undefined
const cleanups: (() => void)[] = []

function setup(): Harness {
  const input = document.createElement('div')
  input.contentEditable = 'true'
  const other = document.createElement('input')
  document.body.append(input, other)
  const natives = new WeakSet<Event>()
  const received: Received[] = []
  const log: string[] = []
  const reported: unknown[] = []
  let previous = ''
  // 替身：SDK 记下 update 的文字要等 ime-input 的命令执行完（docs-ui 的 _updateContent、core 的 executeCommand 与 _execute 各 await 一次）
  const record = async (data: string): Promise<void> => {
    for (let turn = 0; turn < 3; turn += 1)
      await Promise.resolve()
    previous = data
  }
  for (const type of SDK_EVENTS) {
    input.addEventListener(type, (event) => {
      const data = dataOf(event)
      received.push({ type, data, native: natives.has(event), previous, event })
      log.push(`sdk:${type}:${data}`)
      if (type === 'compositionstart' || type === 'compositionend')
        previous = ''
      else if (type === 'compositionupdate' && data !== '' && data !== previous)
        void record(data)
    })
  }
  const watch = watchComposition(document)
  cleanups.push(watch.onChange(() => log.push(watch.composing() ? 'watch:组字中' : 'watch:结束')), watch.dispose)
  const normalizer = normalizeImeEvents(window, { isDocInput: target => target === input, report: error => reported.push(error) })
  cleanups.push(normalizer.dispose)
  return {
    input,
    other,
    received,
    log,
    reported,
    normalizer,
    native: async (target, event) => {
      natives.add(event)
      target.dispatchEvent(event)
      await drainMicrotasks()
    },
    composing: () => watch.composing(),
  }
}

function composition(type: 'compositionstart' | 'compositionupdate' | 'compositionend', data: string): CompositionEvent {
  return new CompositionEvent(type, { data, bubbles: true, composed: true })
}

function inputEvent(type: 'beforeinput' | 'input', inputType: string, data: string | null): InputEvent {
  return new InputEvent(type, { data, inputType, isComposing: true, bubbles: true, cancelable: type === 'beforeinput', composed: true })
}

/** keydown 与 keyup：keyCode 是遗留的只读属性，在这个事件对象上定义它（同 testing/selftest-dom.ts） */
function key(type: 'keydown' | 'keyup', name: string, keyCode: number, isComposing = false): KeyboardEvent {
  const event = new KeyboardEvent(type, { key: name, isComposing, bubbles: true, cancelable: true, composed: true })
  Object.defineProperty(event, 'keyCode', { get: () => keyCode })
  return event
}

/** 组字开始，经过这几步拼音 */
async function compose(h: Harness, steps: readonly string[]): Promise<void> {
  await h.native(h.input, composition('compositionstart', ''))
  for (const step of steps) {
    await h.native(h.input, composition('compositionupdate', step))
    await h.native(h.input, inputEvent('input', 'insertCompositionText', step))
  }
}

/**
 * WebKit 的提交（DEF-013 的 Safari 记录）：同一个任务里先删掉组字的文字、插入最终文字，再派发文字为最终文字的 compositionend；
 * 最后一次 update 仍是拼音
 */
async function commitWebkit(h: Harness, commit: string): Promise<void> {
  await h.native(h.input, inputEvent('beforeinput', 'deleteCompositionText', null))
  await h.native(h.input, inputEvent('input', 'deleteCompositionText', null))
  await h.native(h.input, inputEvent('beforeinput', 'insertFromComposition', commit))
  await h.native(h.input, inputEvent('input', 'insertFromComposition', commit))
  await h.native(h.input, composition('compositionend', commit))
}

/** Chrome 的提交（DEF-013 的 Chrome 记录）：提交用的键（229、组字中）、文字为最终文字的 update、插入、文字相同的 compositionend */
async function commitChrome(h: Harness, commit: string): Promise<void> {
  await h.native(h.input, key('keydown', 'Process', 229, true))
  await h.native(h.input, composition('compositionupdate', commit))
  await h.native(h.input, inputEvent('beforeinput', 'insertCompositionText', commit))
  await h.native(h.input, inputEvent('input', 'insertCompositionText', commit))
  await h.native(h.input, composition('compositionend', commit))
}

/** SDK 收到的组字事件（类型:文字，补发的标上“补”） */
function compositionsAtSdk(h: Harness): string[] {
  return h.received.filter(item => item.type.startsWith('composition')).map(item => `${item.type}:${item.data}${item.native ? '' : '（补）'}`)
}

beforeEach(() => {
  vi.useFakeTimers()
  harness = setup()
})

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse())
    cleanup()
  harness = undefined
  vi.useRealTimers()
  document.body.replaceChildren()
})

function h(): Harness {
  if (harness === undefined)
    throw new Error('没有 setup')
  return harness
}

describe('WebKit 的提交顺序：先补发文字为最终文字的 update，一个宏任务之后补发 compositionend', () => {
  it('SDK 收到补发的 update 与 end；end 到达时它记下的文字与 end 相同（走“文字相同即收尾”）', async () => {
    await compose(h(), ['n', 'ni', 'ni h', 'ni ha', 'ni hao'])
    await commitWebkit(h(), '你好')
    expect(compositionsAtSdk(h())).toEqual([
      'compositionstart:',
      'compositionupdate:n',
      'compositionupdate:ni',
      'compositionupdate:ni h',
      'compositionupdate:ni ha',
      'compositionupdate:ni hao',
      'compositionupdate:你好（补）',
    ])
    await vi.advanceTimersByTimeAsync(0)
    const ends = h().received.filter(item => item.type === 'compositionend')
    expect(ends.map(item => ({ data: item.data, native: item.native, previous: item.previous }))).toEqual([{ data: '你好', native: false, previous: '你好' }])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('原来的 compositionend 在窗口上就被拦下：document 与输入框上都收不到它，只收到补发的那一次', async () => {
    const atDocument: Event[] = []
    const onEnd = (event: Event): void => {
      atDocument.push(event)
    }
    document.addEventListener('compositionend', onEnd, { capture: true })
    cleanups.push(() => document.removeEventListener('compositionend', onEnd, { capture: true }))
    await compose(h(), ['ni'])
    const original = composition('compositionend', '你')
    await h().native(h().input, inputEvent('input', 'insertFromComposition', '你'))
    await h().native(h().input, original)
    await vi.advanceTimersByTimeAsync(0)
    expect(atDocument).toHaveLength(1)
    expect(atDocument[0]).not.toBe(original)
    expect(h().received.some(item => item.event === original)).toBe(false)
  })

  it('补发的事件与原生的一样冒泡、穿过影子边界，文字是最终文字', async () => {
    await compose(h(), ['ni'])
    await commitWebkit(h(), '你')
    await vi.advanceTimersByTimeAsync(0)
    const supplied = h().received.filter(item => !item.native).map(item => item.event)
    expect(supplied.map(event => [event.type, (event as CompositionEvent).data, event.bubbles, event.composed])).toEqual([
      ['compositionupdate', '你', true, true],
      ['compositionend', '你', true, true],
    ])
  })

  it('五笔式的组字（update 是字母，提交的是汉字）同样归一', async () => {
    await compose(h(), ['w', 'wq', 'wqv', 'wqvb'])
    await commitWebkit(h(), '你好')
    await vi.advanceTimersByTimeAsync(0)
    expect(compositionsAtSdk(h()).slice(-2)).toEqual(['compositionupdate:你好（补）', 'compositionend:你好（补）'])
    expect(h().received.filter(item => item.type === 'compositionend').map(item => item.previous)).toEqual(['你好'])
  })

  it('组合观察只看到补发的那次结束：组字中一直持续到补发的 end，开始与结束各通知一次', async () => {
    await compose(h(), ['ni', 'ni hao'])
    await commitWebkit(h(), '你好')
    expect(h().composing()).toBe(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(h().composing()).toBe(false)
    expect(h().log.filter(item => item.startsWith('watch:'))).toEqual(['watch:组字中', 'watch:结束'])
    expect(h().log.indexOf('watch:结束')).toBeGreaterThan(h().log.indexOf('sdk:compositionupdate:你好'))
  })
})

describe('不动的情形：SDK 收到的与派发的完全相同', () => {
  it('chrome 的提交顺序（end 的文字与最后一次 update 相同）', async () => {
    await compose(h(), ['ni', 'ni hao'])
    await commitChrome(h(), '你好')
    await vi.advanceTimersByTimeAsync(0)
    expect(h().received.every(item => item.native)).toBe(true)
    expect(compositionsAtSdk(h())).toEqual(['compositionstart:', 'compositionupdate:ni', 'compositionupdate:ni hao', 'compositionupdate:你好', 'compositionend:你好'])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('取消组字（end 的文字为空）', async () => {
    await compose(h(), ['ni'])
    await h().native(h().input, inputEvent('input', 'deleteCompositionText', null))
    await h().native(h().input, composition('compositionend', ''))
    expect(h().received.every(item => item.native)).toBe(true)
    expect(compositionsAtSdk(h()).at(-1)).toBe('compositionend:')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('end 的文字与最后一次非空的 update 相同：其间空的 update 不算（SDK 也忽略空的 update）', async () => {
    await compose(h(), ['abc', ''])
    await h().native(h().input, composition('compositionend', 'abc'))
    expect(h().received.every(item => item.native)).toBe(true)
  })

  it('别的元素（页头、对话框里的输入框）上的组字：原样放行，不拦、不补发', async () => {
    const atOther: string[] = []
    for (const type of ['compositionupdate', 'compositionend'] as const) {
      const listener = (event: Event): void => {
        atOther.push(`${type}:${(event as CompositionEvent).data}`)
      }
      h().other.addEventListener(type, listener)
    }
    await h().native(h().other, composition('compositionstart', ''))
    await h().native(h().other, composition('compositionupdate', 'ni'))
    await h().native(h().other, composition('compositionend', '你'))
    await vi.advanceTimersByTimeAsync(0)
    expect(atOther).toEqual(['compositionupdate:ni', 'compositionend:你'])
    expect(h().received).toEqual([])
  })

  it('别的元素上组字之后，这份文档的提交照常按这份文档的文字判断（不串用记下的文字）', async () => {
    await h().native(h().other, composition('compositionstart', ''))
    await h().native(h().other, composition('compositionupdate', '你好'))
    await h().native(h().other, composition('compositionend', '你好'))
    await compose(h(), ['ni hao'])
    await commitWebkit(h(), '你好')
    await vi.advanceTimersByTimeAsync(0)
    expect(compositionsAtSdk(h()).slice(-2)).toEqual(['compositionupdate:你好（补）', 'compositionend:你好（补）'])
  })
})

/** 待发期间到来的事件：在哪里派发、怎么造 */
interface FlushCase {
  readonly name: string
  readonly target: () => EventTarget
  readonly event: () => Event
}

const FLUSH_CASES: readonly FlushCase[] = [
  { name: '输入框上的 keydown（Safari 提交用的空格，229）', target: () => h().input, event: () => key('keydown', ' ', 229) },
  { name: '输入框上的 keyup', target: () => h().input, event: () => key('keyup', ' ', 229) },
  { name: '输入框上的 beforeinput', target: () => h().input, event: () => inputEvent('beforeinput', 'insertText', 'a') },
  { name: '输入框上的 input', target: () => h().input, event: () => inputEvent('input', 'insertText', 'a') },
  { name: '输入框上紧接着的下一次组字开始', target: () => h().input, event: () => composition('compositionstart', '') },
  { name: '别的元素上的组字开始', target: () => h().other, event: () => composition('compositionstart', '') },
  { name: '别处的 pointerdown', target: () => h().other, event: () => new PointerEvent('pointerdown', { bubbles: true, cancelable: true, composed: true }) },
  { name: '别处的 mousedown', target: () => h().other, event: () => new MouseEvent('mousedown', { bubbles: true, cancelable: true, composed: true }) },
  { name: '输入框上的 paste', target: () => h().input, event: () => new Event('paste', { bubbles: true, cancelable: true, composed: true }) },
  { name: '输入框上的 cut', target: () => h().input, event: () => new Event('cut', { bubbles: true, cancelable: true, composed: true }) },
  { name: '输入框上的 drop', target: () => h().input, event: () => new Event('drop', { bubbles: true, cancelable: true, composed: true }) },
  { name: '输入框失焦（blur，不冒泡，窗口的捕获阶段照样看得到）', target: () => h().input, event: () => new FocusEvent('blur', { composed: true }) },
  { name: '输入框失焦（focusout）', target: () => h().input, event: () => new FocusEvent('focusout', { bubbles: true, composed: true }) },
  { name: '页面隐藏（pagehide）', target: () => window, event: () => new Event('pagehide') },
]

describe('待发期间先补发、再放行：SDK 与组合观察总是先看到这次组字结束，再看到后来的事件', () => {
  it.each(FLUSH_CASES)('$name', async ({ target, event }) => {
    await compose(h(), ['ni', 'ni hao'])
    await commitWebkit(h(), '你好')
    // 组字与提交之后才开始看这种事件：只记待发期间到来的那一个
    const trigger = event()
    const seen = (): void => {
      h().log.push(`event:${trigger.type}`)
    }
    const at = target()
    at.addEventListener(trigger.type, seen)
    cleanups.push(() => at.removeEventListener(trigger.type, seen))
    await h().native(at, trigger)
    const triggered = h().log.indexOf(`event:${trigger.type}`)
    expect(triggered).toBeGreaterThan(-1)
    expect(h().log.indexOf('sdk:compositionend:你好')).toBeLessThan(triggered)
    expect(h().log.indexOf('watch:结束')).toBeLessThan(triggered)
    expect(h().received.filter(item => item.type === 'compositionend').map(item => item.previous)).toEqual(['你好'])
    // 补发之后没有待发的计时器：之后不会再补发一次
    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(10)
    expect(h().received.filter(item => item.type === 'compositionend')).toHaveLength(1)
  })

  it('页面变为隐藏（visibilitychange）时先补发；变为可见时不补发', async () => {
    let state: DocumentVisibilityState = 'visible'
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
    cleanups.push(() => Reflect.deleteProperty(document, 'visibilityState'))
    await compose(h(), ['ni'])
    await commitWebkit(h(), '你')
    await h().native(document, new Event('visibilitychange', { bubbles: true }))
    expect(h().received.filter(item => item.type === 'compositionend')).toHaveLength(0)
    state = 'hidden'
    await h().native(document, new Event('visibilitychange', { bubbles: true }))
    expect(h().received.filter(item => item.type === 'compositionend').map(item => item.data)).toEqual(['你'])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('补发时机的事件在没有待发时什么也不做', async () => {
    await h().native(h().input, key('keydown', 'a', 65))
    await h().native(h().input, new PointerEvent('pointerdown', { bubbles: true }))
    expect(h().received.map(item => `${item.type}${item.native ? '' : '（补）'}`)).toEqual(['keydown', 'pointerdown'])
  })
})

describe('销毁', () => {
  it('有待发的先补发、取消计时器；之后 WebKit 顺序的 end 不再归一', async () => {
    await compose(h(), ['ni'])
    await commitWebkit(h(), '你')
    h().normalizer.dispose()
    expect(compositionsAtSdk(h()).slice(-2)).toEqual(['compositionupdate:你（补）', 'compositionend:你（补）'])
    expect(vi.getTimerCount()).toBe(0)
    await compose(h(), ['hao'])
    await commitWebkit(h(), '好')
    await vi.advanceTimersByTimeAsync(0)
    expect(compositionsAtSdk(h()).slice(-2)).toEqual(['compositionupdate:hao', 'compositionend:好'])
  })

  it('可以重复调用：第二次什么也不做', async () => {
    await compose(h(), ['ni'])
    await commitWebkit(h(), '你')
    h().normalizer.dispose()
    const count = h().received.length
    h().normalizer.dispose()
    await vi.advanceTimersByTimeAsync(10)
    expect(h().received).toHaveLength(count)
  })
})

// 编辑器开始切换、交互屏障拦下输入之前，编辑器先让输入策略收尾（M6-P3 S10，S3 独立审查 I-1）：屏障排在归一之前，
// 挂着时补发的 end 也到不了 SDK，所以待发的要在挂上之前补发
describe('收尾（settle）', () => {
  it('有待发的当即补发、取消计时器，SDK 记下的文字与 end 相同；监听仍在，之后 WebKit 顺序的 end 照样归一', async () => {
    await compose(h(), ['ni', 'ni hao'])
    await commitWebkit(h(), '你好')
    h().normalizer.settle()
    expect(compositionsAtSdk(h()).slice(-2)).toEqual(['compositionupdate:你好（补）', 'compositionend:你好（补）'])
    expect(h().received.filter(item => item.type === 'compositionend').map(item => item.previous)).toEqual(['你好'])
    expect(h().composing()).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
    await compose(h(), ['hao'])
    await commitWebkit(h(), '好')
    await vi.advanceTimersByTimeAsync(0)
    expect(compositionsAtSdk(h()).slice(-2)).toEqual(['compositionupdate:好（补）', 'compositionend:好（补）'])
  })

  it('没有待发时什么也不做：组字中也不动（还没有结束可补）；可以重复调用', async () => {
    h().normalizer.settle()
    await compose(h(), ['ni'])
    h().normalizer.settle()
    h().normalizer.settle()
    expect(compositionsAtSdk(h())).toEqual(['compositionstart:', 'compositionupdate:ni'])
    expect(h().composing()).toBe(true)
  })

  it('补发出错：上报，不抛出', async () => {
    await compose(h(), ['ni'])
    await commitWebkit(h(), '你')
    const failure = new Error('补发失败')
    vi.spyOn(h().input, 'dispatchEvent').mockImplementation(() => {
      throw failure
    })
    expect(() => h().normalizer.settle()).not.toThrow()
    expect(h().reported).toEqual([failure])
  })
})

// 停止输入时用（文字文档 M6-P5 S6，表格 S8）：组字中 SDK 已经把拼音写进文档，编辑权交出、失去之后没有下一次捕获来覆盖它
describe('撤回还没选定的组字（withdraw）', () => {
  it('交回撤回了没有：在组字时是 true；没有在组字、已经撤回、选定了 end 还待发时是 false', async () => {
    expect(h().normalizer.withdraw(), '没有在组字').toBe(false)
    await compose(h(), ['ni'])
    expect(h().normalizer.withdraw(), '在组字').toBe(true)
    expect(h().normalizer.withdraw(), '已经撤回').toBe(false)
    await compose(h(), ['ni'])
    await commitWebkit(h(), '你')
    expect(h().normalizer.withdraw(), '选定了，end 还待发').toBe(false)
  })

  it('组字中：SDK 收到补发的、文字为空的 end（它据此撤回写进正文的拼音），组合观察随之结束；可以重复调用', async () => {
    await compose(h(), ['ni', 'ni hao'])
    h().normalizer.withdraw()
    h().normalizer.withdraw()
    expect(compositionsAtSdk(h())).toEqual(['compositionstart:', 'compositionupdate:ni', 'compositionupdate:ni hao', 'compositionend:（补）'])
    expect(h().received.at(-1)?.previous, 'SDK 记下的是最后一次组字的文字：撤回的就是它').toBe('ni hao')
    expect(h().composing()).toBe(false)
  })

  it('选定了、end 还待发：照收尾补发待发的那一次，不撤回', async () => {
    await compose(h(), ['ni'])
    await commitWebkit(h(), '你')
    h().normalizer.withdraw()
    expect(compositionsAtSdk(h()).slice(-2)).toEqual(['compositionupdate:你（补）', 'compositionend:你（补）'])
  })

  it('没有在组字（还没开始、选定了、取消了）、在别的元素上组字：什么也不做', async () => {
    h().normalizer.withdraw()
    await compose(h(), ['ni'])
    await commitChrome(h(), '你')
    h().normalizer.withdraw()
    await compose(h(), ['ha'])
    await h().native(h().input, composition('compositionend', ''))
    h().normalizer.withdraw()
    await h().native(h().other, composition('compositionstart', ''))
    await h().native(h().other, composition('compositionupdate', 'zai'))
    h().normalizer.withdraw()
    expect(compositionsAtSdk(h()).filter(item => item.endsWith('（补）'))).toEqual([])
    expect(h().composing(), '别的元素上的组字还在').toBe(true)
  })

  it('撤回之后同一次组字接着来（浏览器不知道已经撤回，不再派发开始）：先补发开始，再放行；选定照常归一', async () => {
    await compose(h(), ['ni'])
    h().normalizer.withdraw()
    h().received.length = 0
    await h().native(h().input, composition('compositionupdate', 'ni hao'))
    await commitWebkit(h(), '你好')
    await vi.advanceTimersByTimeAsync(0)
    expect(compositionsAtSdk(h())).toEqual(['compositionstart:（补）', 'compositionupdate:ni hao', 'compositionupdate:你好（补）', 'compositionend:你好（补）'])
    expect(h().composing()).toBe(false)
  })

  it('离开没成、同一次组字接着来，又一次离开：照样撤回，撤的是接着打的那一串', async () => {
    await compose(h(), ['ni'])
    h().normalizer.withdraw()
    await h().native(h().input, composition('compositionupdate', 'ni hao'))
    h().received.length = 0
    h().normalizer.withdraw()
    expect(compositionsAtSdk(h())).toEqual(['compositionend:（补）'])
    expect(h().received.at(-1)?.previous).toBe('ni hao')
    expect(h().composing()).toBe(false)
  })

  it('撤回之后当即选定：同样先补发开始；取消（文字为空的 end）与新的组字原样放行', async () => {
    await compose(h(), ['ni'])
    h().normalizer.withdraw()
    h().received.length = 0
    await commitWebkit(h(), '你')
    await vi.advanceTimersByTimeAsync(0)
    expect(compositionsAtSdk(h())).toEqual(['compositionstart:（补）', 'compositionupdate:你（补）', 'compositionend:你（补）'])

    await compose(h(), ['hao'])
    h().normalizer.withdraw()
    h().received.length = 0
    await h().native(h().input, composition('compositionend', ''))
    await compose(h(), ['ma'])
    expect(compositionsAtSdk(h())).toEqual(['compositionend:', 'compositionstart:', 'compositionupdate:ma'])
  })

  it('补发出错：上报，不抛出', async () => {
    await compose(h(), ['ni'])
    const failure = new Error('补发失败')
    vi.spyOn(h().input, 'dispatchEvent').mockImplementation(() => {
      throw failure
    })
    expect(() => h().normalizer.withdraw()).not.toThrow()
    expect(h().reported).toEqual([failure])
  })
})

// 交互屏障排在归一之前（M6-P3 S10）：正在存上再离开的当口才开始的组字，开始被它拦下，这里与 SDK 都没有见到；离开没成、留在编辑之后，
// 同一次组字接着来，SDK 不知道写在哪里，整段丢掉（M6-P5 S8，独立审查 B-3；两类编辑器共用）
describe('没有见到开始的组字（屏障挂着时才开始的）', () => {
  it('接着来的 update：先补发开始，再放行；选定照常归一；之后可以照样撤回', async () => {
    await h().native(h().input, composition('compositionupdate', 'ni hao'))
    expect(h().composing()).toBe(true)
    await commitWebkit(h(), '你好')
    await vi.advanceTimersByTimeAsync(0)
    expect(compositionsAtSdk(h())).toEqual(['compositionstart:（补）', 'compositionupdate:ni hao', 'compositionupdate:你好（补）', 'compositionend:你好（补）'])

    h().received.length = 0
    await h().native(h().input, composition('compositionupdate', 'ma'))
    expect(h().normalizer.withdraw()).toBe(true)
    expect(compositionsAtSdk(h())).toEqual(['compositionstart:（补）', 'compositionupdate:ma', 'compositionend:（补）'])
  })

  it('接着就选定了（两种提交顺序）：同样先补发开始', async () => {
    await commitWebkit(h(), '你')
    await vi.advanceTimersByTimeAsync(0)
    expect(compositionsAtSdk(h())).toEqual(['compositionstart:（补）', 'compositionupdate:你（补）', 'compositionend:你（补）'])

    h().received.length = 0
    await commitChrome(h(), '好')
    expect(compositionsAtSdk(h())).toEqual(['compositionstart:（补）', 'compositionupdate:好', 'compositionend:好'])
  })

  it('取消（文字为空的 end）、空的 update、别的元素上的：不补', async () => {
    await h().native(h().input, composition('compositionupdate', ''))
    await h().native(h().input, composition('compositionend', ''))
    await h().native(h().other, composition('compositionupdate', 'ni'))
    await h().native(h().other, composition('compositionend', '你'))
    expect(compositionsAtSdk(h())).toEqual(['compositionupdate:', 'compositionend:'])
  })
})

describe('出错时输入不能停下（P3 设计 §3.12）', () => {
  it('补发 update 失败：上报，并把拦下的 compositionend 原样补发一次（退回 SDK 的默认行为）', async () => {
    await compose(h(), ['ni'])
    const original = h().input.dispatchEvent.bind(h().input)
    const failure = new Error('补发失败')
    vi.spyOn(h().input, 'dispatchEvent').mockImplementation((event: Event) => {
      if (event.type === 'compositionupdate')
        throw failure
      return original(event)
    })
    await commitWebkit(h(), '你')
    expect(h().reported).toEqual([failure])
    expect(compositionsAtSdk(h()).slice(-2)).toEqual(['compositionupdate:ni', 'compositionend:你（补）'])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('补发的 update 已送到、排计时器失败：上报；不当即补发 end（SDK 还没记下文字），由下一个补发时机的事件补发', async () => {
    h().normalizer.dispose()
    const failure = new Error('排不上')
    const reported: unknown[] = []
    const failing = normalizeImeEvents(window, {
      isDocInput: target => target === h().input,
      schedule: () => {
        throw failure
      },
      report: error => reported.push(error),
    })
    cleanups.push(failing.dispose)
    await compose(h(), ['ni'])
    await commitWebkit(h(), '你')
    expect(reported).toEqual([failure])
    expect(compositionsAtSdk(h()).at(-1)).toBe('compositionupdate:你（补）')
    await h().native(h().input, key('keydown', ' ', 229))
    expect(h().received.filter(item => item.type === 'compositionend').map(item => ({ data: item.data, previous: item.previous }))).toEqual([{ data: '你', previous: '你' }])
  })

  it('判断目标时抛错：上报，原事件照常放行', async () => {
    const failure = new Error('认不出')
    const reported: unknown[] = []
    h().normalizer.dispose()
    const broken = normalizeImeEvents(window, {
      isDocInput: () => {
        throw failure
      },
      report: error => reported.push(error),
    })
    cleanups.push(broken.dispose)
    await compose(h(), ['ni'])
    await commitWebkit(h(), '你')
    await vi.advanceTimersByTimeAsync(0)
    expect(reported.length).toBeGreaterThan(0)
    expect(reported.every(error => error === failure)).toBe(true)
    expect(h().received.every(item => item.native)).toBe(true)
    expect(compositionsAtSdk(h()).at(-1)).toBe('compositionend:你')
  })
})

/** 换成带接管点的归一（S3 spec §3.4）：撤掉 setup 装的那一个，接管点的调用记进 log */
function withTakeover(takeover: Partial<ImeTakeover>): { readonly reported: unknown[], readonly commits: (readonly [string, EventTarget])[] } {
  h().normalizer.dispose()
  const reported: unknown[] = []
  const commits: (readonly [string, EventTarget])[] = []
  const normalizer = normalizeImeEvents(window, {
    isDocInput: target => target === h().input,
    report: error => reported.push(error),
    takeover: {
      withholdUpdate: takeover.withholdUpdate ?? (() => false),
      claimEnd: takeover.claimEnd ?? (() => false),
      commit: takeover.commit ?? ((data, target) => {
        h().log.push(`commit:${data}`)
        commits.push([data, target])
      }),
    },
  })
  cleanups.push(normalizer.dispose)
  return { reported, commits }
}

describe('接管点（文字文档的 `/`，S3 spec §3.4）', () => {
  it('withholdUpdate 回答 true 的 update：SDK 收不到，也不记作它见过；之后的 end 与 SDK 见过的比较，不同就照 S2 补发', async () => {
    const asked: string[] = []
    withTakeover({
      withholdUpdate: (event) => {
        asked.push(event.data)
        return event.data === '/f'
      },
    })
    await compose(h(), ['/', '/f'])
    await h().native(h().input, composition('compositionend', '/f'))
    await vi.advanceTimersByTimeAsync(0)
    expect(asked).toEqual(['/', '/f'])
    expect(compositionsAtSdk(h())).toEqual(['compositionstart:', 'compositionupdate:/', 'compositionupdate:/f（补）', 'compositionend:/f（补）'])
    expect(h().received.filter(item => item.type === 'compositionend').map(item => item.previous)).toEqual(['/f'])
  })

  it('自己补发的 update 不问 withholdUpdate；别的元素上的 update 也不问', async () => {
    const asked: string[] = []
    withTakeover({
      withholdUpdate: (event) => {
        asked.push(event.data)
        return false
      },
    })
    await compose(h(), ['ni'])
    await commitWebkit(h(), '你')
    await vi.advanceTimersByTimeAsync(0)
    await h().native(h().other, composition('compositionstart', ''))
    await h().native(h().other, composition('compositionupdate', 'a'))
    await h().native(h().other, composition('compositionend', 'a'))
    expect(asked).toEqual(['ni'])
  })

  it('claimEnd 回答 true：原 end 收不到；补发文字为空的 end（SDK 撤回组字、组合观察结束），送到之后才调用 commit，拿到文字与目标', async () => {
    const asked: string[] = []
    const { commits, reported } = withTakeover({
      claimEnd: (data) => {
        asked.push(data)
        return data === '/'
      },
    })
    await compose(h(), ['/', '/f'])
    await h().native(h().input, composition('compositionend', '/'))
    expect(asked).toEqual(['/'])
    expect(compositionsAtSdk(h())).toEqual(['compositionstart:', 'compositionupdate:/', 'compositionupdate:/f', 'compositionend:（补）'])
    expect(commits).toEqual([['/', h().input]])
    // 组合观察在 document 的捕获阶段，先于 SDK（目标阶段）看到补发的 end；commit 在两者之后
    expect(h().log.slice(-3)).toEqual(['watch:结束', 'sdk:compositionend:', 'commit:/'])
    expect(vi.getTimerCount()).toBe(0)
    expect(reported).toEqual([])
  })

  it('提交的文字与 SDK 见过的相同（Chrome 的顺序）时同样接管', async () => {
    const { commits } = withTakeover({ claimEnd: data => data === '/' })
    await compose(h(), ['/'])
    await commitChrome(h(), '/')
    expect(compositionsAtSdk(h())).toEqual(['compositionstart:', 'compositionupdate:/', 'compositionupdate:/', 'compositionend:（补）'])
    expect(commits).toEqual([['/', h().input]])
  })

  it('claimEnd 回答 false：照 S2（不同就补发，相同就放行）；文字为空的 end（取消组字）不问', async () => {
    const asked: string[] = []
    const { commits } = withTakeover({
      claimEnd: (data) => {
        asked.push(data)
        return false
      },
    })
    await compose(h(), ['ni'])
    await commitWebkit(h(), '你')
    await vi.advanceTimersByTimeAsync(0)
    await compose(h(), ['hao'])
    await commitChrome(h(), '好')
    await compose(h(), ['x'])
    await h().native(h().input, composition('compositionend', ''))
    expect(asked).toEqual(['你', '好'])
    expect(commits).toEqual([])
    expect(compositionsAtSdk(h())).toEqual([
      'compositionstart:',
      'compositionupdate:ni',
      'compositionupdate:你（补）',
      'compositionend:你（补）',
      'compositionstart:',
      'compositionupdate:hao',
      'compositionupdate:好',
      'compositionend:好',
      'compositionstart:',
      'compositionupdate:x',
      'compositionend:',
    ])
  })

  it('接管点抛错：上报，按没有接管走（update 照常交给 SDK，end 照 S2）', async () => {
    const withholdFailure = new Error('判不了 update')
    const claimFailure = new Error('判不了 end')
    const { reported, commits } = withTakeover({
      withholdUpdate: () => {
        throw withholdFailure
      },
      claimEnd: () => {
        throw claimFailure
      },
    })
    await compose(h(), ['/'])
    await commitWebkit(h(), '/x')
    await vi.advanceTimersByTimeAsync(0)
    expect(reported).toEqual([withholdFailure, claimFailure])
    expect(commits).toEqual([])
    expect(compositionsAtSdk(h())).toEqual(['compositionstart:', 'compositionupdate:/', 'compositionupdate:/x（补）', 'compositionend:/x（补）'])
  })

  it('补发空的 end 出错：上报，把原来的 end 原样补发（退回 SDK 的默认行为），不调用 commit', async () => {
    const { reported, commits } = withTakeover({ claimEnd: data => data === '/' })
    const original = h().input.dispatchEvent.bind(h().input)
    const failure = new Error('补发失败')
    vi.spyOn(h().input, 'dispatchEvent').mockImplementation((event: Event) => {
      if (event.type === 'compositionend' && (event as CompositionEvent).data === '')
        throw failure
      return original(event)
    })
    await compose(h(), ['/'])
    await h().native(h().input, composition('compositionend', '/'))
    expect(reported).toEqual([failure])
    expect(commits).toEqual([])
    expect(compositionsAtSdk(h()).slice(-1)).toEqual(['compositionend:/（补）'])
  })

  it('commit 抛错：上报（SDK 已撤回组字）', async () => {
    const failure = new Error('插不进')
    const { reported } = withTakeover({
      claimEnd: () => true,
      commit: () => {
        throw failure
      },
    })
    await compose(h(), ['/'])
    await h().native(h().input, composition('compositionend', '/'))
    expect(reported).toEqual([failure])
    expect(compositionsAtSdk(h()).slice(-1)).toEqual(['compositionend:（补）'])
  })
})

/** 记录里的一条事件造成 DOM 事件（写法同上面的 composition、inputEvent 与 key） */
function domEventOf(event: ReplayEvent): Event {
  switch (event.type) {
    case 'keydown':
    case 'keyup': {
      const dom = new KeyboardEvent(event.type, { key: event.key, code: event.code, isComposing: event.isComposing, metaKey: event.meta, shiftKey: event.shift, bubbles: true, cancelable: true, composed: true })
      const { keyCode } = event
      Object.defineProperty(dom, 'keyCode', { get: () => keyCode })
      return dom
    }
    case 'beforeinput':
    case 'input':
      return new InputEvent(event.type, { data: event.data, inputType: event.inputType, isComposing: event.isComposing, bubbles: true, cancelable: event.type === 'beforeinput', composed: true })
    case 'compositionstart':
    case 'compositionupdate':
    case 'compositionend':
      return new CompositionEvent(event.type, { data: event.data, bubbles: true, composed: true })
  }
}

function replayDataOf(event: ReplayEvent): string {
  switch (event.type) {
    case 'keydown':
    case 'keyup':
      return ''
    case 'beforeinput':
    case 'input':
    case 'compositionstart':
    case 'compositionupdate':
    case 'compositionend':
      return event.data ?? ''
  }
}

/** 回放的节奏：按记录的间隔推进假的计时器（待发的 end 由计时器补发）；一个紧接一个、最后再推进（待发的 end 由下一个事件先补发） */
type Rhythm = 'recorded' | 'back-to-back'

/** 回放的经过 */
interface Replayed {
  /** 派发的每个“原生”事件的先后 */
  readonly order: ReadonlyMap<Event, number>
  /** 隐藏输入框上派发的每个 compositionend 的先后 */
  readonly ends: readonly number[]
  /** 补发的 end 在推进计时器时到达 SDK 的次数，与在下一个事件到来时先补发的次数 */
  readonly byTimer: number
  readonly byEvent: number
  /** 每个事件派发之前（按记录的间隔推进之后），补发的 update 还在等 end 的次数 */
  readonly pendingBeforeEvent: number
}

/** 按记录的顺序派发记录里的事件（不派发按标准补上的）：目标是隐藏输入框的派发在替身的输入框上，别的派发在另一个元素上；每个之后清空微任务 */
async function replayInto(harness: Harness, replay: ImeReplay, rhythm: Rhythm): Promise<Replayed> {
  const supplied = (type: string): number => harness.received.filter(item => !item.native && item.type === type).length
  const waiting = (): number => supplied('compositionupdate') - supplied('compositionend')
  const order = new Map<Event, number>()
  const ends: number[] = []
  let byTimer = 0
  let byEvent = 0
  let pendingBeforeEvent = 0
  const advance = async (ms: number): Promise<void> => {
    const before = supplied('compositionend')
    await vi.advanceTimersByTimeAsync(ms)
    byTimer += supplied('compositionend') - before
  }
  const events = replay.events.filter(event => event.source === 'recorded')
  let previousAt = events[0]?.at ?? 0
  for (const event of events) {
    if (rhythm === 'recorded') {
      await advance(event.at - previousAt)
      previousAt = event.at
    }
    if (waiting() > 0)
      pendingBeforeEvent += 1
    const before = supplied('compositionend')
    const dom = domEventOf(event)
    order.set(dom, order.size)
    if (event.type === 'compositionend' && event.target === 'hidden-input')
      ends.push(order.size - 1)
    await harness.native(event.target === 'hidden-input' ? harness.input : harness.other, dom)
    byEvent += supplied('compositionend') - before
  }
  await advance(0)
  return { order, ends, byTimer, byEvent, pendingBeforeEvent }
}

/** WebKit 顺序的提交（提交时文字与最后一次非空的 update 不同）的次数：spec §1.3 的表 */
const WEBKIT_COMMITS: Readonly<Record<string, number>> = { 'k4gsd7': 0, '3z2rqh': 4, 'd9rkox': 4, 'xx68yx': 0, 'vev6yo': 0 }

describe('DEF-013 记录的回放（spec §5.1）：五份各按两种节奏派发；每次组字 SDK 只收到一个 end，到达时记下的文字与它相同，之后的事件都在它之后', () => {
  const cases = def013Replays().flatMap(replay => (['recorded', 'back-to-back'] as const).map(rhythm => ({
    title: `${replay.name}（${replay.browser}，${rhythm === 'recorded' ? '按记录的间隔' : '一个紧接一个'}）`,
    replay,
    rhythm,
  })))

  it.each(cases)('$title', async ({ replay, rhythm }) => {
    const commits = WEBKIT_COMMITS[replay.name]
    expect(commits, replay.name).toBeDefined()
    const run = await replayInto(h(), replay, rhythm)
    const { received } = h()
    // 不走缺陷的那条分支：文字非空的 end 到达 SDK 时，它记下的文字与 end 相同
    const ends = received.filter(item => item.type === 'compositionend')
    expect(ends.filter(item => item.data !== '' && item.previous !== item.data).map(item => `${item.data}（记下的是 ${item.previous}）`)).toEqual([])
    // 每次组字 SDK 恰好收到一个 end：开始与结束交替，次数与组字相同
    expect(received.filter(item => item.type === 'compositionstart' || item.type === 'compositionend').map(item => item.type))
      .toEqual(replay.compositions.flatMap(() => ['compositionstart', 'compositionend']))
    // 结束之后的事件都在这次结束到达 SDK 之后才到达
    const endsAtSdk = received.flatMap((item, index) => item.type === 'compositionend' ? [index] : [])
    run.ends.forEach((endOrder, k) => {
      const early = received.slice(0, endsAtSdk[k]).filter(item => item.native && (run.order.get(item.event) ?? -1) > endOrder)
      expect(early.map(item => `${item.type}:${item.data}`), `第 ${k + 1} 次组字`).toEqual([])
    })
    // 补发的 update 与 end 的对数，等于 WebKit 顺序的提交次数；Chrome 的两份 SDK 收到的与派发的逐条相同
    expect({ updates: received.filter(item => !item.native && item.type === 'compositionupdate').length, ends: ends.filter(item => !item.native).length }).toEqual({ updates: commits, ends: commits })
    if (replay.browser === 'chrome') {
      expect(received.every(item => item.native)).toBe(true)
      expect(received.map(item => `${item.type}:${item.data}`)).toEqual(replay.events.filter(event => event.source === 'recorded' && event.target === 'hidden-input').map(event => `${event.type}:${replayDataOf(event)}`))
    }
    // 两条补发的路径都用真实的序列走到：按记录的间隔时都由计时器补发（下一个事件到来之前已经补发）；一个紧接一个时都由下一个事件先补发
    if (rhythm === 'recorded')
      expect({ byTimer: run.byTimer, byEvent: run.byEvent, pendingBeforeEvent: run.pendingBeforeEvent }).toEqual({ byTimer: commits, byEvent: 0, pendingBeforeEvent: 0 })
    else
      expect({ byTimer: run.byTimer, byEvent: run.byEvent, pendingBeforeEvent: run.pendingBeforeEvent }).toEqual({ byTimer: 0, byEvent: commits, pendingBeforeEvent: commits })
    expect(vi.getTimerCount()).toBe(0)
  })
})
