import type { Univer } from '@univerjs/core'
import type { FUniver } from '@univerjs/core/facade'
import type { FDocument } from '@univerjs/docs/facade'
import type { CommandEvent } from '../change-tracking/command-event.ts'
import { CommandType } from '@univerjs/core'
import { afterEach, describe, expect, it } from 'vitest'
import { installDocProbe } from './doc-probe.ts'

const EVENTS = ['BeforeCommandExecute', 'CommandExecuted', 'BeforeUndo', 'BeforeRedo', 'Undo', 'Redo'] as const

/** 假的 Facade：记下每个事件的订阅者，由测试模拟派发 */
function fakeFacade() {
  const listeners = new Map<string, Set<(event: CommandEvent) => void>>()
  const api = {
    Event: Object.fromEntries(EVENTS.map(name => [name, name])),
    addEvent: (name: string, listener: (event: CommandEvent) => void) => {
      const subscribed = listeners.get(name) ?? new Set()
      listeners.set(name, subscribed)
      subscribed.add(listener)
      return { dispose: () => subscribed.delete(listener) }
    },
  }
  const fire = (name: (typeof EVENTS)[number], event: CommandEvent): void => {
    for (const listener of [...listeners.get(name) ?? []])
      listener(event)
  }
  const listenerCount = (): number => [...listeners.values()].reduce((count, subscribed) => count + subscribed.size, 0)
  return { api: api as unknown as FUniver, fire, listenerCount }
}

const univer = {} as Univer
const edit: CommandEvent = { id: 'doc.mutation.rich-text-editing', type: CommandType.MUTATION, params: { unitId: 'doc-1', actions: [] }, options: { onlyLocal: false, fromCollab: true } }

afterEach(() => {
  delete window.__nerveDocProbe
})

describe('文字文档的 E2E 探针（M6-P2 S3 spec §4）', () => {
  it('装上之后 window.__nerveDocProbe 给出 Univer、Facade、这份文档、内存里的快照（每次读取时重新保存）、修改序号与打开自检的结果', () => {
    const facade = fakeFacade()
    let content: unknown = { id: 'doc-1', body: { dataStream: '一\r\n' } }
    const document = { save: () => content } as unknown as FDocument
    let seq = 0
    const openCheck = { ok: true } as const
    installDocProbe({ univer, univerAPI: facade.api, document, changeSeq: () => seq, openCheck })
    const probe = window.__nerveDocProbe
    expect(probe?.univer).toBe(univer)
    expect(probe?.univerAPI).toBe(facade.api)
    expect(probe?.document).toBe(document)
    expect(probe?.openCheck).toBe(openCheck)
    expect(probe?.snapshot()).toBe(JSON.stringify(content))
    content = { id: 'doc-1', body: { dataStream: '二\r\n' } }
    seq = 3
    expect(probe?.snapshot()).toBe(JSON.stringify(content))
    expect(probe?.changeSeq()).toBe(3)
  })

  it('命令日志：执行前与执行后各记一条，带记下时的修改序号、unitId 与为真的执行选项', () => {
    const facade = fakeFacade()
    let seq = 0
    installDocProbe({ univer, univerAPI: facade.api, document: {} as FDocument, changeSeq: () => seq, openCheck: { ok: true } })
    facade.fire('BeforeCommandExecute', edit)
    seq = 1
    facade.fire('CommandExecuted', edit)
    expect(window.__nerveDocProbe?.commands().map(({ seq: order, changeSeq, phase, id, kind, canceled, unitId, flags }) => ({ order, changeSeq, phase, id, kind, canceled, unitId, flags }))).toEqual([
      { order: 1, changeSeq: 0, phase: 'before', id: edit.id, kind: 'mutation', canceled: false, unitId: 'doc-1', flags: ['fromCollab'] },
      { order: 2, changeSeq: 1, phase: 'executed', id: edit.id, kind: 'mutation', canceled: false, unitId: 'doc-1', flags: ['fromCollab'] },
    ])
    expect(window.__nerveDocProbe?.commands(1).map(command => command.seq)).toEqual([2])
  })

  it('移除：退订命令事件，删掉 window 上的探针；已经换成别的探针时不动它', () => {
    const facade = fakeFacade()
    const remove = installDocProbe({ univer, univerAPI: facade.api, document: {} as FDocument, changeSeq: () => 0, openCheck: { ok: true } })
    expect(facade.listenerCount()).toBe(EVENTS.length)
    remove()
    expect(facade.listenerCount()).toBe(0)
    expect(window.__nerveDocProbe).toBeUndefined()

    const removeFirst = installDocProbe({ univer, univerAPI: facade.api, document: {} as FDocument, changeSeq: () => 0, openCheck: { ok: true } })
    installDocProbe({ univer, univerAPI: facade.api, document: {} as FDocument, changeSeq: () => 0, openCheck: { ok: true } })
    const second = window.__nerveDocProbe
    removeFirst()
    expect(window.__nerveDocProbe).toBe(second)
  })
})
