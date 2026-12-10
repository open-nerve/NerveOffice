// 输入法事件归一（ime-normalize.ts，M6-P3 S2 spec §3、§5.1）：SDK 收到的事件序列。真实 SDK 的组字控制器在 jsdom 里建不出来（spec §1.4），
// 这里用替身挂在隐藏输入框上（目标阶段），像 SDK 那样在命令完成之后（几次微任务之后）才记下 update 的文字；撤销重做的结果在 E2E 里核对
import type { ImeNormalizer } from './ime-normalize.ts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { watchComposition } from '../composition-watch.ts'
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
