import type { Univer } from '@univerjs/core'
import type { FUniver } from '@univerjs/core/facade'
import type { FDocument } from '@univerjs/docs/facade'
import type { CommandEvent } from '../change-tracking/command-event.ts'
import type { DocViewState } from '../doc-view-state.ts'
import { CommandType } from '@univerjs/core'
import { ContextMenuHostService, IContextMenuHostService } from '@univerjs/ui'
import { BehaviorSubject } from 'rxjs'
import { afterEach, describe, expect, it } from 'vitest'
import { IMenuManagerService, IShortcutService } from '../internal-api/common-ui.ts'
import { DOC_EDIT_ONLY_COMMANDS, DOC_UNSUPPORTED_COMMANDS } from '../profile/doc-entry-guards.ts'
import { DOC_HIDDEN_MENU_ITEMS } from '../profile/doc-ui-config.ts'
import { DOC_READ_ONLY_GUARDED_COMMANDS } from '../read-only/doc-read-only.ts'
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
    installDocProbe({ univer, univerAPI: facade.api, document, changeSeq: () => seq, openCheck, viewState: () => undefined, viewportReady: () => false })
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
    installDocProbe({ univer, univerAPI: facade.api, document: {} as FDocument, changeSeq: () => seq, openCheck: { ok: true }, viewState: () => undefined, viewportReady: () => false })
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
    const remove = installDocProbe({ univer, univerAPI: facade.api, document: {} as FDocument, changeSeq: () => 0, openCheck: { ok: true }, viewState: () => undefined, viewportReady: () => false })
    expect(facade.listenerCount()).toBe(EVENTS.length)
    remove()
    expect(facade.listenerCount()).toBe(0)
    expect(window.__nerveDocProbe).toBeUndefined()

    const removeFirst = installDocProbe({ univer, univerAPI: facade.api, document: {} as FDocument, changeSeq: () => 0, openCheck: { ok: true }, viewState: () => undefined, viewportReady: () => false })
    installDocProbe({ univer, univerAPI: facade.api, document: {} as FDocument, changeSeq: () => 0, openCheck: { ok: true }, viewState: () => undefined, viewportReady: () => false })
    const second = window.__nerveDocProbe
    removeFirst()
    expect(window.__nerveDocProbe).toBe(second)
  })

  it('隐藏与守卫的清单与编辑器装的是同一份（M6-P2 S5 spec §9）：只取 id', () => {
    installDocProbe({ univer, univerAPI: fakeFacade().api, document: {} as FDocument, changeSeq: () => 0, openCheck: { ok: true }, viewState: () => undefined, viewportReady: () => false })
    expect(window.__nerveDocProbe?.policy).toEqual({
      hiddenMenus: DOC_HIDDEN_MENU_ITEMS.map(item => item.id),
      unsupportedCommands: DOC_UNSUPPORTED_COMMANDS.map(command => command.id),
      editOnlyCommands: DOC_EDIT_ONLY_COMMANDS.map(command => command.id),
      readOnlyCommands: DOC_READ_ONLY_GUARDED_COMMANDS.map(command => command.id),
    })
    expect(window.__nerveDocProbe?.policy.hiddenMenus).toContain('doc.menu.breaks')
    expect(window.__nerveDocProbe?.policy.readOnlyCommands).toContain('ui.operation.open-feature-search')
  })

  it('快捷键与菜单项：每次调用时从这个实例的快捷键服务与菜单服务重新读取', () => {
    let bold = 'doc.command.set-inline-format-bold'
    const shortcuts = { getAllShortcuts: () => [{ id: bold, binding: 66, priority: 100, preconditions: () => true }] }
    const menus = { getMenuByPositionKey: (position: string) => position === 'ribbon' ? [{ key: 'image', item: { id: 'doc.menu.image' } }] : [] }
    const services = new Map<unknown, unknown>([[IShortcutService, shortcuts], [IMenuManagerService, menus]])
    const real = { __getInjector: () => ({ get: (id: unknown) => services.get(id) }) } as unknown as Univer
    installDocProbe({ univer: real, univerAPI: fakeFacade().api, document: {} as FDocument, changeSeq: () => 0, openCheck: { ok: true }, viewState: () => undefined, viewportReady: () => false })
    expect(window.__nerveDocProbe?.shortcuts()).toEqual([{ id: bold, binding: 66, mac: undefined, win: undefined, linux: undefined, priority: 100, conditional: true }])
    bold = 'doc.command.set-inline-format-italic'
    expect(window.__nerveDocProbe?.shortcuts().map(item => item.id)).toEqual([bold])
    expect(window.__nerveDocProbe?.menus()).toEqual([{ id: 'doc.menu.image', path: 'ribbon/image', hidden: false }])
  })

  it('右键菜单：每次调用时重新读取右键菜单宿主服务里登记的 hostId（只读档案不挂正文的右键菜单，能编辑时挂上；页面自检按它判定，M6-P2 S10）', () => {
    const contextMenus = new ContextMenuHostService()
    const real = { __getInjector: () => ({ get: (id: unknown) => id === IContextMenuHostService ? contextMenus : undefined }) } as unknown as Univer
    installDocProbe({ univer: real, univerAPI: fakeFacade().api, document: {} as FDocument, changeSeq: () => 0, openCheck: { ok: true }, viewState: () => undefined, viewportReady: () => false })
    expect(window.__nerveDocProbe?.contextMenus()).toEqual([])
    const body = contextMenus.registerMenu('desktop-context-menu', () => {})
    expect(window.__nerveDocProbe?.contextMenus()).toEqual(['desktop-context-menu'])
    body.dispose()
    expect(window.__nerveDocProbe?.contextMenus()).toEqual([])
    contextMenus.dispose()
  })

  it('视图状态与主视口排好了没有：交回装探针时给的读法，每次调用时现读（M6-P2 S5 spec §10；UR-044）', () => {
    let current: DocViewState | undefined = { scroll: { x: 0, y: 120 }, selection: { start: 3, end: 5 } }
    let ready = false
    installDocProbe({ univer, univerAPI: fakeFacade().api, document: {} as FDocument, changeSeq: () => 0, openCheck: { ok: true }, viewState: () => current, viewportReady: () => ready })
    expect(window.__nerveDocProbe?.viewState()).toEqual({ scroll: { x: 0, y: 120 }, selection: { start: 3, end: 5 } })
    expect(window.__nerveDocProbe?.viewportReady()).toBe(false)
    current = undefined
    ready = true
    expect(window.__nerveDocProbe?.viewState()).toBeUndefined()
    expect(window.__nerveDocProbe?.viewportReady()).toBe(true)
  })

  it('SDK 的 `/` 菜单请求：装上时开始数这份文档的，每次调用时交回开始之后的次数；移除时不再数（M6-P3 S10）', () => {
    const requests = new BehaviorSubject<{ readonly nonce: number } | null>({ nonce: 0 })
    // 取服务的标识由 internal-api/doc-slash-menu.test.ts 核对；这里的假注入器与渲染单元对什么标识都交出同一样
    const unit = { with: () => ({ slashMenuRequest$: requests.asObservable() }) }
    const render = { getRenderUnitById: (unitId: string) => unitId === 'doc-1' ? unit : undefined }
    const real = { __getInjector: () => ({ has: () => true, get: () => render }) } as unknown as Univer
    const document = { getId: () => 'doc-1' } as unknown as FDocument
    const remove = installDocProbe({ univer: real, univerAPI: fakeFacade().api, document, changeSeq: () => 0, openCheck: { ok: true }, viewState: () => undefined, viewportReady: () => false })
    requests.next({ nonce: 1 })
    requests.next(null)
    expect(window.__nerveDocProbe?.slashMenuRequests(), '装上之前的那一个不算，装上之后、第一次读之前的算').toBe(1)
    requests.next({ nonce: 2 })
    expect(window.__nerveDocProbe?.slashMenuRequests()).toBe(2)
    remove()
    expect(requests.observed).toBe(false)
  })

  it('SDK 的 `/` 菜单请求数不了（没有渲染服务或这份文档的渲染单元）：装上照常，读的时候抛出原因，不当作 0', () => {
    installDocProbe({ univer, univerAPI: fakeFacade().api, document: {} as FDocument, changeSeq: () => 0, openCheck: { ok: true }, viewState: () => undefined, viewportReady: () => false })
    expect(window.__nerveDocProbe?.snapshot).toBeTypeOf('function')
    expect(() => window.__nerveDocProbe?.slashMenuRequests()).toThrow('数不了 SDK 的 `/` 菜单请求')
  })

  it('图片画在页面上的位置：按这份文档的 id 与图片的 id 现读（M6-P3 S4；换算由 internal-api/doc-drawing-rect.test.ts 核对）', () => {
    const asked: string[] = []
    let left = 200
    // 假注入器对什么标识都交出这个渲染服务；渲染单元只给 doc-1，按键记下取过的对象
    const unit = {
      scene: {
        getViewport: () => ({ getAbsoluteVector: (coord: { x: number, y: number }) => coord }),
        getObject: (key: string) => {
          asked.push(key)
          return { left, top: 40, width: 10, height: 20 }
        },
      },
      engine: { getCanvasElement: () => ({ getBoundingClientRect: () => ({ left: 0, top: 0 }) }) },
    }
    const render = { getRenderUnitById: (unitId: string) => unitId === 'doc-1' ? unit : undefined }
    const real = { __getInjector: () => ({ has: () => true, get: () => render }) } as unknown as Univer
    const document = { getId: () => 'doc-1' } as unknown as FDocument
    installDocProbe({ univer: real, univerAPI: fakeFacade().api, document, changeSeq: () => 0, openCheck: { ok: true }, viewState: () => undefined, viewportReady: () => false })
    expect(window.__nerveDocProbe?.drawingRect('img-1')).toEqual({ x: 200, y: 40, width: 10, height: 20 })
    left = 260
    expect(window.__nerveDocProbe?.drawingRect('img-1')?.x, '每次调用时现读').toBe(260)
    expect(asked.every(key => key.startsWith('doc-1') && key.endsWith('img-1'))).toBe(true)
  })

  it('页面上一个矩形里画着的字：这份文档现在的排版（M6-P4 S10；换算由 internal-api/doc-drawing-rect.test.ts 核对），还没有排好时为 undefined', () => {
    const glyph = (content: string, left: number) => ({ content, left, width: 10 })
    const line = { top: 0, marginTop: 0, paddingTop: 0, contentHeight: 20, divides: [{ left: 0, paddingLeft: 0, glyphGroup: [glyph('甲', 0), glyph('乙', 10)] }] }
    let pages: object[] = []
    const unit = {
      scene: { getViewport: () => ({ getAbsoluteVector: (coord: { x: number, y: number }) => coord }) },
      engine: { getCanvasElement: () => ({ getBoundingClientRect: () => ({ left: 0, top: 0 }) }) },
      mainComponent: { getOffsetConfig: () => ({ docsLeft: 100, docsTop: 0 }) },
      with: () => ({ getSkeleton: () => ({ getSkeletonData: () => ({ pages }) }) }),
    }
    const real = { __getInjector: () => ({ has: () => true, get: () => ({ getRenderUnitById: (unitId: string) => unitId === 'doc-1' ? unit : undefined }) }) } as unknown as Univer
    installDocProbe({ univer: real, univerAPI: fakeFacade().api, document: { getId: () => 'doc-1' } as unknown as FDocument, changeSeq: () => 0, openCheck: { ok: true }, viewState: () => undefined, viewportReady: () => false })
    const second = { x: 110, y: 0, width: 50, height: 20 }
    expect(window.__nerveDocProbe?.textIn(second)).toBeUndefined()
    pages = [{ marginLeft: 0, marginTop: 0, sections: [{ top: 0, columns: [{ left: 0, lines: [line] }] }] }]
    expect(window.__nerveDocProbe?.textIn(second)).toBe('乙')
  })
})
