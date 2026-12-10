import type { FUniver } from '@univerjs/core/facade'
import { CommandType } from '@univerjs/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createChangeCounter } from './change-counter.ts'

interface FakeCommandEvent { id: string, type: CommandType, params?: unknown, options?: Record<string, unknown> }

/** 假的 Facade：记下 CommandExecuted 的订阅者，由测试模拟 SDK 在命令执行后同步派发 */
function fakeFacade() {
  const listeners = new Set<(event: FakeCommandEvent) => void>()
  const addEvent = vi.fn((name: string, listener: (event: FakeCommandEvent) => void) => {
    expect(name).toBe('CommandExecuted')
    listeners.add(listener)
    return { dispose: () => listeners.delete(listener) }
  })
  const api = { Event: { CommandExecuted: 'CommandExecuted' }, addEvent }
  const fire = (event: FakeCommandEvent): void => listeners.forEach(listener => listener(event))
  return { api: api as unknown as FUniver, addEvent, fire, listenerCount: () => listeners.size }
}

// 文字文档的排除名单（插件档案 v1 §5.3）：清掉图片变换框的这一项 id 叫 operation，在 1.0.1 的 docs-drawing-ui 里注册为 MUTATION，参数是 unitId 的数组
const config = { unitId: 'doc-1', excludedMutationIds: ['doc.operation.clear-drawing-transformer'] }
const userEdit: FakeCommandEvent = { id: 'doc.mutation.rich-text-editing', type: CommandType.MUTATION, params: { unitId: 'doc-1', actions: [] } }

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('文字文档的变更计数', () => {
  it('只数本文档的修改：命令与操作、其他单元（页眉页脚等内部编辑器）、带 onlyLocal 的与排除名单里的都不算', () => {
    const facade = fakeFacade()
    const counter = createChangeCounter(facade.api, config)
    const listener = vi.fn()
    counter.onChange(listener)
    expect(facade.addEvent).toHaveBeenCalledTimes(1)

    facade.fire({ id: 'doc.command.insert-text', type: CommandType.COMMAND, params: { unitId: 'doc-1' } })
    facade.fire({ id: 'doc.operation.set-selections', type: CommandType.OPERATION, params: { unitId: 'doc-1' } })
    facade.fire({ ...userEdit, params: { unitId: '__INTERNAL_EDITOR__DOCS_NORMAL', actions: [] } })
    facade.fire({ ...userEdit, options: { onlyLocal: true } })
    facade.fire({ id: 'doc.operation.clear-drawing-transformer', type: CommandType.MUTATION, params: ['doc-1'] })
    expect(counter.changeSeq()).toBe(0)
    expect(listener).not.toHaveBeenCalled()

    facade.fire(userEdit)
    facade.fire(userEdit)
    expect(counter.changeSeq()).toBe(2)
    expect(listener).toHaveBeenCalledTimes(2)
  })

  it('initialSeq：从给定的序号起计（加载时规范改动了内容，从 1 起计）', () => {
    const facade = fakeFacade()
    const counter = createChangeCounter(facade.api, config, { initialSeq: 1 })
    expect(counter.changeSeq()).toBe(1)
    facade.fire(userEdit)
    expect(counter.changeSeq()).toBe(2)
    expect(createChangeCounter(fakeFacade().api, config).changeSeq()).toBe(0)
  })

  it('监听者抛出的异常不打断 SDK 的命令执行，也不影响别的监听者，交给浏览器的错误报告', () => {
    const reportError = vi.fn()
    vi.stubGlobal('reportError', reportError)
    const facade = fakeFacade()
    const counter = createChangeCounter(facade.api, config)
    const failure = new Error('页面的监听出错')
    const after = vi.fn()
    counter.onChange(() => {
      throw failure
    })
    counter.onChange(after)
    expect(() => facade.fire(userEdit)).not.toThrow()
    expect(reportError).toHaveBeenCalledWith(failure)
    expect(after).toHaveBeenCalledTimes(1)
    expect(counter.changeSeq()).toBe(1)
  })

  it('判定本身出错（事件的形状不对）：不打断命令，交给浏览器的错误报告，序号不变', () => {
    const reportError = vi.fn()
    vi.stubGlobal('reportError', reportError)
    const facade = fakeFacade()
    const counter = createChangeCounter(facade.api, config)
    const listener = vi.fn()
    counter.onChange(listener)
    const malformed = { ...userEdit, get options(): Record<string, unknown> {
      throw new Error('读不出执行选项')
    } }
    expect(() => facade.fire(malformed)).not.toThrow()
    expect(reportError).toHaveBeenCalledTimes(1)
    expect(counter.changeSeq()).toBe(0)
    expect(listener).not.toHaveBeenCalled()
  })

  it('取消订阅之后不再通知；dispose 之后不再计数，退订 SDK 的事件', () => {
    const facade = fakeFacade()
    const counter = createChangeCounter(facade.api, config)
    const listener = vi.fn()
    counter.onChange(listener)()
    facade.fire(userEdit)
    expect(counter.changeSeq()).toBe(1)
    expect(listener).not.toHaveBeenCalled()

    counter.dispose()
    expect(facade.listenerCount()).toBe(0)
    facade.fire(userEdit)
    expect(counter.changeSeq()).toBe(1)
  })
})
