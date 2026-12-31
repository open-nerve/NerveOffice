// 换掉、藏掉文字文档的一个菜单按钮（doc-menu.ts，M6-P4 S3 spec §2.2、S4 spec §2.1，M6-P6）：真实的菜单管理服务与 docs-hyper-link-ui、docs-ui
// 1.0.1 真实的菜单表，实例服务与选区服务是替身
import type { Univer } from '@univerjs/core'
import type { IMenuItem, IMenuSchema } from '@univerjs/ui'
import { ConfigService, IConfigService, Injector, IPermissionService, IUniverInstanceService, PermissionService, UniverInstanceType } from '@univerjs/core'
import { DocSelectionManagerService } from '@univerjs/docs'
import { DocsHyperLinkUIMenuSchema } from '@univerjs/docs-hyper-link-ui'
import { DocsUIMenuSchema, FLOAT_TOOLBAR_MENU_POSITION } from '@univerjs/docs-ui'
import { ContextMenuGroup, ContextMenuPosition, IMenuManagerService, MenuItemType, MenuManagerService, RibbonInsertGroup, RibbonPosition } from '@univerjs/ui'
import { BehaviorSubject, of, Subject } from 'rxjs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { hideDeadDocMenuItems, replaceDocMenuButton } from './doc-menu.ts'

vi.hoisted(() => {
  // jsdom 没有 Path2D：界面包在模块求值时可能创建它。这里不渲染
  globalThis.Path2D ??= class {} as unknown as typeof Path2D
})

const LINK = 'doc.operation.show-hyper-link-edit-popup'
const OTHER = 'nerve.test.other-button'
/** SDK 放“链接”的四处 */
const POSITIONS = [RibbonPosition.INSERT, FLOAT_TOOLBAR_MENU_POSITION, ContextMenuPosition.MAIN_AREA, ContextMenuPosition.PARAGRAPH]

const disposers: (() => void)[] = []

afterEach(() => {
  for (const dispose of disposers.splice(0))
    dispose()
})

function scene() {
  const focused$ = new BehaviorSubject('doc-1')
  const typeOf = (id: string): UniverInstanceType => id.startsWith('doc') ? UniverInstanceType.UNIVER_DOC : UniverInstanceType.UNIVER_SHEET
  const instances = { focused$, getUnitType: typeOf, getFocusedUnit: () => ({ getUnitId: () => focused$.value }), getCurrentTypeOfUnit$: () => of(null) }
  const injector = new Injector()
  injector.add([IConfigService, { useClass: ConfigService }])
  injector.add([IMenuManagerService, { useClass: MenuManagerService }])
  injector.add([IUniverInstanceService, { useValue: instances as never }])
  injector.add([IPermissionService, { useClass: PermissionService }])
  injector.add([DocSelectionManagerService, { useValue: { textSelection$: new Subject() } as never }])
  const menus = injector.get(IMenuManagerService)
  // 照 DocHyperLinkUIController 的登记：先补浮动工具栏的根，再合并菜单表
  menus.appendRootMenu({ [FLOAT_TOOLBAR_MENU_POSITION]: {} })
  menus.mergeMenu(DocsHyperLinkUIMenuSchema)
  menus.mergeMenu({ [RibbonInsertGroup.MEDIA]: { [OTHER]: { order: 0, menuItemFactory: () => ({ id: OTHER, type: MenuItemType.BUTTON, title: 'other' }) } } })
  disposers.push(() => injector.dispose())
  /** 一处菜单里这个键的全部项 */
  const find = (position: string, key: string): IMenuSchema[] => {
    const all: IMenuSchema[] = []
    const pending = [...menus.getMenuByPositionKey(position)]
    for (let node = pending.shift(); node !== undefined; node = pending.shift()) {
      all.push(node)
      pending.push(...node.children ?? [])
    }
    return all.filter(node => node.key === key)
  }
  return { univer: { __getInjector: () => injector } as unknown as Univer, menus, focused$, find }
}

/** 一个 Observable 现在的值；没有给时为 undefined */
function valueOf(source: IMenuItem['hidden$'] | undefined): unknown {
  let value: unknown
  source?.subscribe((next) => {
    value = next
  }).unsubscribe()
  return value
}

describe('换掉一个菜单按钮', () => {
  it('前提：SDK 在四处放了“链接”，都带自己的禁用', () => {
    const { find } = scene()
    for (const position of POSITIONS) {
      const items = find(position, LINK)
      expect(items.length, position).toBeGreaterThan(0)
      for (const { item } of items)
        expect(item, position).toHaveProperty('disabled$')
    }
  })

  it('同一个键的每一处都换成平台的：不再禁用，先后与宫格的位置留着；别的按钮不动', () => {
    const { univer, find } = scene()
    const before = POSITIONS.map(position => find(position, LINK).map(({ order, gridLayout }) => ({ order, gridLayout })))
    replaceDocMenuButton(univer, { id: LINK, icon: 'LinkIcon', title: 'link.title', tooltip: 'link.tooltip' })
    for (const [index, position] of POSITIONS.entries()) {
      const items = find(position, LINK)
      expect(items.map(({ order, gridLayout }) => ({ order, gridLayout })), position).toEqual(before[index])
      for (const { item } of items) {
        expect(item, position).toMatchObject({ id: LINK, type: MenuItemType.BUTTON, icon: 'LinkIcon', title: 'link.title', tooltip: 'link.tooltip' })
        // 没有给的不写：执行的命令就是键，一直可用
        for (const absent of ['commandId', 'params', 'disabled$'])
          expect(item, position).not.toHaveProperty(absent)
      }
    }
    expect(find(RibbonPosition.INSERT, OTHER).map(({ item }) => (item)?.title)).toEqual(['other'])
  })

  it('焦点在文字文档时显示，不在时照 SDK 的隐藏', () => {
    const { univer, focused$, find } = scene()
    replaceDocMenuButton(univer, { id: LINK, icon: 'LinkIcon', title: 'link.title' })
    const item = find(RibbonPosition.INSERT, LINK)[0]?.item
    expect(valueOf(item?.hidden$)).toBe(false)
    focused$.next('sheet-1')
    expect(valueOf(item?.hidden$)).toBe(true)
  })

  it('键与命令不同、只显示图标、带参数的按钮：照给的写，没有给的字不写', () => {
    const { univer, find } = scene()
    replaceDocMenuButton(univer, { id: LINK, command: 'nerve.test.command', icon: 'LinkIcon', tooltip: 'link.tooltip', params: { placement: 'below' } })
    const item = find(RibbonPosition.INSERT, LINK)[0]?.item
    expect(item).toMatchObject({ id: LINK, commandId: 'nerve.test.command', icon: 'LinkIcon', tooltip: 'link.tooltip', params: { placement: 'below' } })
    expect(item).not.toHaveProperty('title')
  })

  it('平台自己算的禁用：一订阅就按当时的情形先算一次（切走页签再切回来不会显示可用），之后按通知再算；退订之后不再听', () => {
    const { univer, find } = scene()
    let disabled = true
    const listeners = new Set<() => void>()
    replaceDocMenuButton(univer, {
      id: LINK,
      icon: 'LinkIcon',
      disabled: {
        current: () => disabled,
        subscribe: (listener) => {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
      },
    })
    const item = find(RibbonPosition.INSERT, LINK)[0]?.item
    const values: unknown[] = []
    const subscription = item?.disabled$?.subscribe(value => values.push(value))
    expect(values).toEqual([true])
    disabled = false
    for (const listener of listeners)
      listener()
    expect(values).toEqual([true, false])
    disabled = true
    expect(valueOf(item?.disabled$), '另一处订阅时同样先算').toBe(true)
    subscription?.unsubscribe()
    expect(listeners.size).toBe(0)
  })
})

describe('藏掉点了没有反应的菜单项', () => {
  const PASTE_OPTIONS = 'doc.command.paste-special'
  const DIVIDER = 'doc.menu.paragraph-t.divider'
  const EDIT = 'doc.menu.paragraph-t.edit'
  const COLORS = 'doc.menu.paragraph-t.colors'
  // docs-ui 真实的菜单表
  const schema = DocsUIMenuSchema as Record<string, Record<string, Record<string, Record<string, unknown>>>>

  it('“粘贴选项”：SDK 在功能区与右键菜单各放了一个；只藏右键菜单里的，功能区的照旧，同一组里别的项不动', () => {
    const { univer, menus, find } = scene()
    const quick = (schema[ContextMenuPosition.MAIN_AREA] ?? {})[ContextMenuGroup.QUICK] ?? {}
    const ribbon = Object.entries(schema).find(([key, group]) => key !== ContextMenuPosition.MAIN_AREA && PASTE_OPTIONS in group)
    expect(ribbon, '前提：功能区里有').toBeDefined()
    expect(quick, '前提：右键菜单里有').toHaveProperty([PASTE_OPTIONS])
    menus.mergeMenu({ [ribbon?.[0] ?? '']: { [PASTE_OPTIONS]: ribbon?.[1][PASTE_OPTIONS] }, [ContextMenuPosition.MAIN_AREA]: { [ContextMenuGroup.QUICK]: { [PASTE_OPTIONS]: quick[PASTE_OPTIONS] } } } as never)
    menus.mergeMenu({ [ContextMenuPosition.MAIN_AREA]: { [ContextMenuGroup.QUICK]: { [OTHER]: { order: 9, menuItemFactory: () => ({ id: OTHER, type: MenuItemType.BUTTON, title: 'other' }) } } } })
    const place = (position: string) => find(position, PASTE_OPTIONS).map(({ order }) => order)
    const before = [place(RibbonPosition.START), place(ContextMenuPosition.MAIN_AREA)]
    hideDeadDocMenuItems(univer)
    expect(find(ContextMenuPosition.MAIN_AREA, PASTE_OPTIONS).map(({ item }) => valueOf(item?.hidden$))).toEqual([true])
    expect(find(RibbonPosition.START, PASTE_OPTIONS).map(({ item }) => [item?.type, valueOf(item?.hidden$)])).toEqual([[MenuItemType.SELECTOR, false]])
    expect(find(ContextMenuPosition.MAIN_AREA, OTHER).map(({ item }) => item?.title)).toEqual(['other'])
    expect([place(RibbonPosition.START), place(ContextMenuPosition.MAIN_AREA)]).toEqual(before)
  })

  it('分割线把手的“颜色”：只藏分割线的，普通段落的照旧', () => {
    const { univer, menus, find } = scene()
    const layout = (menu: string) => ((schema[ContextMenuPosition.PARAGRAPH] ?? {})[menu] ?? {}).layout ?? {}
    for (const menu of [DIVIDER, EDIT]) {
      expect(layout(menu), `前提：${menu} 里有`).toHaveProperty([COLORS])
      menus.mergeMenu({ [ContextMenuPosition.PARAGRAPH]: { [menu]: { layout: { [COLORS]: layout(menu)[COLORS] } } } })
    }
    /** 某一个把手菜单里的“颜色”：什么种类、藏没藏 */
    const colors = (menu: string): unknown[] => {
      const [handle] = find(ContextMenuPosition.PARAGRAPH, menu)
      const items = handle?.children?.flatMap(group => group.children ?? []).filter(({ key }) => key === COLORS) ?? []
      return items.map(({ item }) => [item?.type, valueOf(item?.hidden$)])
    }
    expect([colors(DIVIDER), colors(EDIT)], '之前两处都看得见').toEqual([[[MenuItemType.SUBITEMS, false]], [[MenuItemType.SUBITEMS, false]]])
    hideDeadDocMenuItems(univer)
    expect(colors(DIVIDER)).toEqual([[MenuItemType.BUTTON, true]])
    expect(colors(EDIT)).toEqual([[MenuItemType.SUBITEMS, false]])
  })
})
