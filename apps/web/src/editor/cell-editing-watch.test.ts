import type { FUniver } from '@univerjs/core/facade'
import { DeviceInputEventType } from '@univerjs/engine-render'
import { KeyCode } from '@univerjs/ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { watchCellEditing, WRITE_WAIT_MS } from './cell-editing-watch.ts'

const UNIT = 'unit-cx6'

type EventName = 'SheetEditStarted' | 'SheetEditChanging' | 'SheetEditEnded'

/** 假的 Facade 与变更检测：记下订阅，由测试触发编辑事件与本文档的修改 */
function fakeUniverAPI() {
  const handlers = new Map<EventName, Set<(params: unknown) => void>>()
  const changeListeners = new Set<() => void>()
  let composing = false
  const api = {
    Event: { SheetEditStarted: 'SheetEditStarted', SheetEditChanging: 'SheetEditChanging', SheetEditEnded: 'SheetEditEnded' },
    addEvent(name: EventName, handler: (params: unknown) => void) {
      const set = handlers.get(name) ?? new Set()
      set.add(handler)
      handlers.set(name, set)
      return { dispose: () => set.delete(handler) }
    },
  }
  const workbook = (unitId: string) => ({ getId: () => unitId })
  const fire = (name: EventName, params: Record<string, unknown>, unitId = UNIT): void => {
    for (const handler of handlers.get(name) ?? [])
      handler({ workbook: workbook(unitId), ...params })
  }
  return {
    univerAPI: api as unknown as FUniver,
    onDocumentChange: (listener: () => void) => {
      changeListeners.add(listener)
      return () => changeListeners.delete(listener)
    },
    started: (eventType: DeviceInputEventType, keycode?: KeyCode, unitId?: string) => fire('SheetEditStarted', { eventType, keycode }, unitId),
    /** 编辑中的内容变了，变成 text（编辑器的正文以段落符与节符结尾） */
    changing: (text = '改过的', unitId?: string) => fire('SheetEditChanging', { value: { getData: () => ({ body: { dataStream: `${text}\r\n` } }) } }, unitId),
    /** 组合输入的观察（composition-watch.ts）：正在组字没有 */
    composing: () => composing,
    setComposing: (next: boolean) => {
      composing = next
    },
    ended: (isConfirm: boolean) => fire('SheetEditEnded', { isConfirm }),
    /** 本文档的一次修改（例如提交写入单元格） */
    documentChanged: () => changeListeners.forEach(listener => listener()),
    subscriptions: () => [...handlers.values()].reduce((count, set) => count + set.size, 0) + changeListeners.size,
  }
}

function watch(fake: ReturnType<typeof fakeUniverAPI>) {
  return watchCellEditing(fake.univerAPI, UNIT, fake.onDocumentChange, fake.composing)
}

describe('单元格编辑器里还没提交的输入（Codex 评审 CX6）', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('键入字符开始编辑：已经是输入；按 Esc 放弃立即没有', () => {
    const fake = fakeUniverAPI()
    const cellEditing = watch(fake)
    const listener = vi.fn()
    cellEditing.onChange(listener)
    fake.started(DeviceInputEventType.Keyboard, KeyCode.A)
    expect(cellEditing.hasPendingInput()).toBe(true)
    fake.ended(false)
    expect(cellEditing.hasPendingInput()).toBe(false)
    expect(listener).toHaveBeenCalledTimes(2)
  })

  it('退格开始编辑（内容被清空）也是输入', () => {
    const fake = fakeUniverAPI()
    const cellEditing = watch(fake)
    fake.started(DeviceInputEventType.Keyboard, KeyCode.BACKSPACE)
    expect(cellEditing.hasPendingInput()).toBe(true)
  })

  it.each([
    ['双击', DeviceInputEventType.Dblclick, undefined],
    ['F2', DeviceInputEventType.Keyboard, KeyCode.F2],
    ['点编辑栏', DeviceInputEventType.PointerDown, undefined],
  ])('%s开始编辑：只是打开，编辑中的内容改动之后才算', (_case, eventType, keycode) => {
    const fake = fakeUniverAPI()
    const cellEditing = watch(fake)
    fake.started(eventType, keycode)
    expect(cellEditing.hasPendingInput()).toBe(false)
    fake.changing()
    expect(cellEditing.hasPendingInput()).toBe(true)
  })

  it('回车提交、写入在结束事件之前已经完成（同一张表）：立即清掉', () => {
    const fake = fakeUniverAPI()
    const cellEditing = watch(fake)
    fake.started(DeviceInputEventType.Keyboard, KeyCode.A)
    fake.documentChanged()
    fake.ended(true)
    expect(cellEditing.hasPendingInput()).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('回车提交、写入在之后才到（跨工作表先切表）：等到写入再清掉，页头不会先闪"已保存到云端"（独立复验 S1）', () => {
    const fake = fakeUniverAPI()
    const cellEditing = watch(fake)
    const listener = vi.fn()
    cellEditing.onChange(listener)
    fake.started(DeviceInputEventType.Keyboard, KeyCode.A)
    fake.ended(true)
    // SDK 切表用的 4 毫秒过去了，写入还没到：仍算有还没提交的输入
    vi.advanceTimersByTime(4)
    expect(cellEditing.hasPendingInput()).toBe(true)
    fake.documentChanged()
    expect(cellEditing.hasPendingInput()).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
    expect(listener).toHaveBeenCalledTimes(2)
  })

  it('回车提交、值没变（SDK 不写）：等到时限再清掉', () => {
    const fake = fakeUniverAPI()
    const cellEditing = watch(fake)
    fake.started(DeviceInputEventType.Keyboard, KeyCode.A)
    fake.ended(true)
    vi.advanceTimersByTime(WRITE_WAIT_MS - 1)
    expect(cellEditing.hasPendingInput()).toBe(true)
    vi.advanceTimersByTime(1)
    expect(cellEditing.hasPendingInput()).toBe(false)
  })

  it('等写入期间又开始编辑：以新的一次为准，之前的等待撤掉', () => {
    const fake = fakeUniverAPI()
    const cellEditing = watch(fake)
    fake.started(DeviceInputEventType.Keyboard, KeyCode.A)
    fake.ended(true)
    fake.started(DeviceInputEventType.Keyboard, KeyCode.B)
    vi.runAllTimers()
    expect(cellEditing.hasPendingInput()).toBe(true)
  })

  it('没有输入就提交：不等，也不通知', () => {
    const fake = fakeUniverAPI()
    const cellEditing = watch(fake)
    const listener = vi.fn()
    cellEditing.onChange(listener)
    fake.started(DeviceInputEventType.Dblclick)
    fake.ended(true)
    expect(vi.getTimerCount()).toBe(0)
    expect(listener).not.toHaveBeenCalled()
  })

  it('别的工作簿的编辑不算', () => {
    const fake = fakeUniverAPI()
    const cellEditing = watch(fake)
    fake.started(DeviceInputEventType.Keyboard, KeyCode.A, 'another-unit')
    fake.changing('改过的', 'another-unit')
    expect(cellEditing.hasPendingInput()).toBe(false)
  })

  it('监听者抛出的异常交给浏览器的错误报告，不打断 SDK 的命令', () => {
    const report = vi.fn()
    vi.stubGlobal('reportError', report)
    const fake = fakeUniverAPI()
    const cellEditing = watch(fake)
    const failure = new Error('页面出错')
    cellEditing.onChange(() => {
      throw failure
    })
    expect(() => fake.started(DeviceInputEventType.Keyboard, KeyCode.A)).not.toThrow()
    expect(report).toHaveBeenCalledExactlyOnceWith(failure)
    vi.unstubAllGlobals()
  })

  describe('settled：保存提交单元格之后、捕获之前等写入（第二轮复验）', () => {
    it('没有还没提交的输入：立即返回', async () => {
      const cellEditing = watch(fakeUniverAPI())
      await expect(cellEditing.settled()).resolves.toBeUndefined()
    })

    it('回车提交、写入在之后才到（跨工作表）：写入到了才返回', async () => {
      const fake = fakeUniverAPI()
      const cellEditing = watch(fake)
      fake.started(DeviceInputEventType.Keyboard, KeyCode.A)
      fake.ended(true)
      let settled = false
      const waiting = cellEditing.settled().then(() => {
        settled = true
      })
      await vi.advanceTimersByTimeAsync(4)
      expect(settled).toBe(false)
      fake.documentChanged()
      await waiting
      expect(settled).toBe(true)
    })

    it('值没变（SDK 不写）：等到时限返回', async () => {
      const fake = fakeUniverAPI()
      const cellEditing = watch(fake)
      fake.started(DeviceInputEventType.Keyboard, KeyCode.A)
      fake.ended(true)
      let settled = false
      const waiting = cellEditing.settled().then(() => {
        settled = true
      })
      await vi.advanceTimersByTimeAsync(WRITE_WAIT_MS - 1)
      expect(settled).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      await waiting
      expect(settled).toBe(true)
    })

    it('编辑器还开着（还没提交）：不会一直等，兜底的时限到了也返回', async () => {
      const fake = fakeUniverAPI()
      const cellEditing = watch(fake)
      fake.started(DeviceInputEventType.Keyboard, KeyCode.A)
      const waiting = cellEditing.settled()
      await vi.advanceTimersByTimeAsync(WRITE_WAIT_MS * 2)
      await expect(waiting).resolves.toBeUndefined()
      expect(cellEditing.hasPendingInput()).toBe(true)
    })

    it('销毁时正在等的调用也返回', async () => {
      const fake = fakeUniverAPI()
      const cellEditing = watch(fake)
      fake.started(DeviceInputEventType.Keyboard, KeyCode.A)
      const waiting = cellEditing.settled()
      cellEditing.dispose()
      await expect(waiting).resolves.toBeUndefined()
    })
  })

  // 选中单元格、直接打拼音：第一个字母就让 SDK 打开编辑器、清空原有的内容。拼音取消、撤回之后里面什么也没有，离开编辑时提交它会把原有的内容换成空的
  describe('由组字打开、里面什么也没有（M6-P5 S8，DEF-107）', () => {
    /** 选中单元格、直接打拼音：组字的第一个字母打开编辑器（组字事件没有键码），随后写进去 */
    function composeDirectly(fake: ReturnType<typeof fakeUniverAPI>, letters: string): void {
      fake.setComposing(true)
      fake.started(DeviceInputEventType.Keyboard, 0)
      fake.changing(letters)
    }

    it('拼音还在里面时不算，取消或撤回之后才算；接着再打一段、又撤回，还是由组字打开的那一次；关上之后不算', () => {
      const fake = fakeUniverAPI()
      const cellEditing = watch(fake)
      expect(cellEditing.emptyAfterComposing()).toBe(false)
      composeDirectly(fake, 'ceshi')
      expect(cellEditing.emptyAfterComposing()).toBe(false)
      fake.changing('')
      fake.setComposing(false)
      expect(cellEditing.emptyAfterComposing(), '取消了').toBe(true)
      fake.setComposing(true)
      fake.changing('nihao')
      expect(cellEditing.emptyAfterComposing(), '第二段在里面').toBe(false)
      fake.changing('')
      expect(cellEditing.emptyAfterComposing(), '第二段撤回了').toBe(true)
      fake.ended(false)
      expect(cellEditing.emptyAfterComposing(), '关上了').toBe(false)
    })

    it('刚打开、拼音还没写进去就撤回：也算', () => {
      const fake = fakeUniverAPI()
      const cellEditing = watch(fake)
      fake.setComposing(true)
      fake.started(DeviceInputEventType.Keyboard, 0)
      expect(cellEditing.emptyAfterComposing()).toBe(true)
    })

    it.each([
      ['选定的词', '你'],
      ['空格', ' '],
      ['换行', '\r'],
      ['图片这样的占位', '\b'],
    ])('里面有东西（%s）就不算；选定过又自己删光的分不清，算，保住原来的内容', (_case, text) => {
      const fake = fakeUniverAPI()
      const cellEditing = watch(fake)
      composeDirectly(fake, 'ni')
      fake.changing(text)
      fake.setComposing(false)
      expect(cellEditing.emptyAfterComposing()).toBe(false)
      fake.changing('')
      expect(cellEditing.emptyAfterComposing()).toBe(true)
    })

    it.each([
      ['键入字符', DeviceInputEventType.Keyboard, KeyCode.A],
      ['退格', DeviceInputEventType.Keyboard, KeyCode.BACKSPACE],
      ['F2', DeviceInputEventType.Keyboard, KeyCode.F2],
      ['双击', DeviceInputEventType.Dblclick, undefined],
      ['点编辑栏', DeviceInputEventType.PointerDown, undefined],
    ])('%s打开的，自己删光之后再打拼音、撤回：不算，照使用者的意思存成空的', (_case, eventType, keycode) => {
      const fake = fakeUniverAPI()
      const cellEditing = watch(fake)
      fake.started(eventType, keycode)
      fake.changing('')
      fake.setComposing(true)
      fake.changing('ni')
      fake.changing('')
      expect(cellEditing.emptyAfterComposing()).toBe(false)
    })

    it.each([
      ['双击', DeviceInputEventType.Dblclick],
      ['点编辑栏', DeviceInputEventType.PointerDown],
    ])('%s打开的那一刻正好在组字（上一格的还没结束）：原有的内容没有被清空，自己删光的不算', (_case, eventType) => {
      const fake = fakeUniverAPI()
      const cellEditing = watch(fake)
      fake.setComposing(true)
      fake.started(eventType)
      fake.changing('')
      expect(cellEditing.emptyAfterComposing()).toBe(false)
    })

    it('编辑中又来一次开始（例如插入函数）：还是由组字打开的那一次；关上之后另开一次，重新判断', () => {
      const fake = fakeUniverAPI()
      const cellEditing = watch(fake)
      composeDirectly(fake, 'ni')
      fake.setComposing(false)
      fake.started(DeviceInputEventType.PointerDown)
      fake.changing('')
      expect(cellEditing.emptyAfterComposing()).toBe(true)
      fake.ended(true)
      fake.started(DeviceInputEventType.Dblclick)
      fake.changing('')
      expect(cellEditing.emptyAfterComposing()).toBe(false)
    })
  })

  it('销毁：取消订阅与等待中的清除，不再通知', () => {
    const fake = fakeUniverAPI()
    const cellEditing = watch(fake)
    const listener = vi.fn()
    cellEditing.onChange(listener)
    fake.started(DeviceInputEventType.Keyboard, KeyCode.A)
    fake.ended(true)
    cellEditing.dispose()
    expect(fake.subscriptions()).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
    expect(listener).toHaveBeenCalledOnce()
  })
})
