// 实际 SDK 的功能区按项隐藏（ui 1.0.1 的 DesktopRibbonService._updateRibbon；UR-052，平台补丁 patches/@univerjs__ui@1.0.1.patch，
// 散列在 patches/univer-images.json；M6-P3 S5）：原来先把 hidden$ 为真的项按键（child.key，即命令 id）记下，再按键过滤所有页签里的子项。
// find-replace 给表格放在“数据 → 整理”的“查找替换”只在表格里显示；docs-find-replace 放在“开始 → 其他”的同键一项随之被拿掉，
// 文字文档的功能区没有这个按钮（S5 的诊断）。补丁按项本身判断：拿掉的只是 hidden$ 为真的那一项。
// 菜单管理与功能区用 @univerjs/ui 的真实类，配置服务用 @univerjs/core 的真实类，实例服务是替身（功能区只用它的 focused$）
import type { Observable } from 'rxjs'
import { ConfigService, IConfigService, Injector, IUniverInstanceService } from '@univerjs/core'
import { DesktopRibbonService, IMenuManagerService, MenuItemType, MenuManagerService, RibbonDataGroup, RibbonPosition, RibbonStartGroup } from '@univerjs/ui'
import { BehaviorSubject, of } from 'rxjs'
import { afterEach, describe, expect, it } from 'vitest'

/** 两处登记同一个键：docs-find-replace 与 find-replace 的“查找替换” */
const FIND = 'ui.operation.open-find-dialog'
/** 同一组里另一个键的项 */
const OTHER = 'nerve.test.other-button'

const START_FIND = `${RibbonPosition.START}/${RibbonStartGroup.OTHERS}/${FIND}`
const DATA_FIND = `${RibbonPosition.DATA}/${RibbonDataGroup.ORGANIZATION}/${FIND}`
const START_OTHER = `${RibbonPosition.START}/${RibbonStartGroup.OTHERS}/${OTHER}`

interface RibbonNode {
  readonly key: string
  readonly children?: readonly RibbonNode[]
}

/** 一个按钮的菜单项工厂；给了 hidden$ 才带上 */
function button(id: string, hidden$?: Observable<boolean>) {
  return () => ({ id, type: MenuItemType.BUTTON, title: id, ...(hidden$ === undefined ? {} : { hidden$ }) })
}

interface Placement {
  /** “开始 → 其他”里的“查找替换”的 hidden$（不给就是不带 hidden$ 的项） */
  readonly start?: Observable<boolean>
  /** “数据 → 整理”里的“查找替换”的 hidden$；null 表示不登记这一处 */
  readonly data?: Observable<boolean> | null
  /** “开始 → 其他”里另登记一个别的键的按钮 */
  readonly other?: boolean
}

const disposers: (() => void)[] = []

afterEach(() => {
  for (const dispose of disposers.splice(0))
    dispose()
})

/** 真实的菜单管理按 placement 登记，再建真实的功能区服务 */
function ribbonOf(placement: Placement): DesktopRibbonService {
  const injector = new Injector()
  injector.add([IConfigService, { useClass: ConfigService }])
  injector.add([IMenuManagerService, { useClass: MenuManagerService }])
  injector.add([IUniverInstanceService, { useValue: { focused$: of(null) } as never }])
  const menus = injector.get(IMenuManagerService)
  menus.mergeMenu({
    [RibbonStartGroup.OTHERS]: {
      [FIND]: { order: 3, menuItemFactory: button(FIND, placement.start) },
      ...(placement.other === true ? { [OTHER]: { order: 4, menuItemFactory: button(OTHER) } } : {}),
    },
  })
  if (placement.data !== null)
    menus.mergeMenu({ [RibbonDataGroup.ORGANIZATION]: { [FIND]: { order: 2, menuItemFactory: button(FIND, placement.data) } } })
  const ribbon = injector.createInstance(DesktopRibbonService)
  disposers.push(() => {
    ribbon.dispose()
    injector.dispose()
  })
  return ribbon
}

/** 功能区此刻显示的各项：页签/组/项 */
function visible(ribbon: DesktopRibbonService): string[] {
  let groups: readonly RibbonNode[] = []
  ribbon.ribbon$.subscribe((value) => {
    groups = value
  }).unsubscribe()
  return groups.flatMap(group => (group.children ?? []).flatMap(item => (item.children ?? []).map(child => `${group.key}/${item.key}/${child.key}`)))
}

describe('功能区按项判断隐藏（UR-052）', () => {
  it('表格放在“数据”里隐藏的一项，不连带“开始”里同键的一项', () => {
    const ribbon = ribbonOf({ data: of(true) })

    expect(visible(ribbon)).toEqual([START_FIND])
  })

  it('“开始”里隐藏的一项，也不连带“数据”里同键的一项', () => {
    const ribbon = ribbonOf({ start: of(true), data: of(false) })

    expect(visible(ribbon)).toEqual([DATA_FIND])
  })

  it('两处各自跟着自己的 hidden$ 显示与隐藏', () => {
    const start = new BehaviorSubject(false)
    const data = new BehaviorSubject(true)
    const ribbon = ribbonOf({ start, data })

    expect(visible(ribbon)).toEqual([START_FIND])

    data.next(false)

    expect(visible(ribbon)).toEqual([START_FIND, DATA_FIND])

    start.next(true)

    expect(visible(ribbon)).toEqual([DATA_FIND])

    data.next(true)

    expect(visible(ribbon)).toEqual([])
  })

  it('两处都隐藏时都拿掉，没有可见项的页签不显示', () => {
    const ribbon = ribbonOf({ start: of(true), data: of(true) })

    expect(visible(ribbon)).toEqual([])
  })

  it('同组里别的键的项不受影响，只有一处登记时照旧按它的 hidden$', () => {
    const hidden = ribbonOf({ start: of(true), data: null, other: true })
    const shown = ribbonOf({ start: of(false), data: null, other: true })

    expect(visible(hidden)).toEqual([START_OTHER])
    expect(visible(shown)).toEqual([START_FIND, START_OTHER])
  })
})
