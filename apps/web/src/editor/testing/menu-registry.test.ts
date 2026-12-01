// 探针读已注册的菜单项（menu-registry.ts，M6-P2 S5 spec §9）：展开子菜单，读出每一项的 id、路径与是否隐藏
import type { Univer } from '@univerjs/core'
import type { MenuNode } from './menu-registry.ts'
import { BehaviorSubject, NEVER, Observable, of } from 'rxjs'
import { describe, expect, it } from 'vitest'
import { DOC_MENU_POSITIONS, menuItemsIn, registeredMenus } from './menu-registry.ts'

describe('已注册的菜单项', () => {
  it('展开子菜单：有子菜单的一项本身有菜单项时同样列出；路径是位置加各层的键', () => {
    const nodes: MenuNode[] = [
      { key: 'ribbon.start', children: [
        { key: 'ribbon.start.others', children: [{ key: 'doc.menu.image', item: { id: 'doc.menu.image' }, children: [{ key: 'doc.command.insert-float-image', item: { id: 'doc.command.insert-float-image' } }] }] },
      ] },
      { key: 'bold', item: { id: 'doc.command.set-inline-format-bold' } },
    ]
    expect(menuItemsIn('ribbon', nodes).map(({ id, path }) => ({ id, path }))).toEqual([
      { id: 'doc.menu.image', path: 'ribbon/ribbon.start/ribbon.start.others/doc.menu.image' },
      { id: 'doc.command.insert-float-image', path: 'ribbon/ribbon.start/ribbon.start.others/doc.menu.image/doc.command.insert-float-image' },
      { id: 'doc.command.set-inline-format-bold', path: 'ribbon/bold' },
    ])
  })

  it('是否隐藏：hidden$ 订阅时同步给出的值（取最后一个）；没有 hidden$ 时不隐藏；不同步给出时为 null（读不出来，不当作不隐藏）', () => {
    const twice = new Observable<boolean>((subscriber) => {
      subscriber.next(false)
      subscriber.next(true)
    })
    const nodes: MenuNode[] = [
      { key: 'a', item: { id: 'a', hidden$: of(true) } },
      { key: 'b', item: { id: 'b', hidden$: new BehaviorSubject(false) } },
      { key: 'c', item: { id: 'c' } },
      { key: 'd', item: { id: 'd', hidden$: NEVER } },
      { key: 'e', item: { id: 'e', hidden$: twice } },
    ]
    expect(menuItemsIn('contextMenu', nodes).map(({ id, hidden }) => [id, hidden])).toEqual([['a', true], ['b', false], ['c', false], ['d', null], ['e', true]])
  })

  it('读完就退订：不留下订阅', () => {
    const hidden$ = new BehaviorSubject(true)
    menuItemsIn('ribbon', [{ key: 'a', item: { id: 'a', hidden$ } }])
    expect(hidden$.observed).toBe(false)
  })

  it('从这个实例的菜单服务逐个位置取：功能区、右键菜单与文字文档的浮动工具栏', () => {
    const asked: string[] = []
    const menus = {
      getMenuByPositionKey: (position: string): MenuNode[] => {
        asked.push(position)
        return [{ key: `${position}.item`, item: { id: `${position}.item` } }]
      },
    }
    const univer = { __getInjector: () => ({ get: () => menus }) } as unknown as Univer
    expect(registeredMenus(univer).map(item => item.path)).toEqual(DOC_MENU_POSITIONS.map(position => `${position}/${position}.item`))
    expect(asked).toEqual(['ribbon', 'contextMenu', 'floatingObjectToolbar.doc'])
  })
})
