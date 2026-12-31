// 换掉、藏掉文字文档的一个菜单按钮。换掉（M6-P4 S3 spec §2.2 的链接，S4 spec §2.1 的插入图片）：SDK 的菜单项工厂自己决定什么时候禁用，配置里只能给
// 固定值（ui 的 mergeMenuConfigs）。mergeMenu 按键找遍整棵菜单、逐处换掉工厂，位置、先后与宫格布局留着原来的，功能区、右键、
// 浮动工具栏与段落菜单里的同一个键一起换（ui 的 MenuManagerService.mergeMenu）。
// 藏掉点了没有反应的（M6-P6）：配置按键藏，别处能用的同一个键也跟着没了；照菜单的层级写到它所在的那一组，只换那一处
import type { Univer } from '@univerjs/core'
import type { IMenuButtonItem } from '@univerjs/ui'
import { UniverInstanceType } from '@univerjs/core'
import { ContextMenuGroup, ContextMenuPosition, getMenuHiddenObservable, IMenuManagerService, MenuItemType } from '@univerjs/ui'
import { Observable, of } from 'rxjs'
import { injectorOf } from './injector.ts'

/** 什么时候禁用：现在的，与什么时候要再算一次 */
export interface DocMenuDisabled {
  readonly current: () => boolean
  /** 交回退订 */
  readonly subscribe: (listener: () => void) => () => void
}

export interface DocMenuButton {
  /** 菜单项的键 */
  readonly id: string
  /** 点下去执行的命令；没有时就是 id */
  readonly command?: string | undefined
  /** SDK 图标管理器里的名字 */
  readonly icon: string
  /** 语言包里的键：按钮上的字；没有时只显示图标 */
  readonly title?: string | undefined
  /** 语言包里的键：悬停的提示 */
  readonly tooltip?: string | undefined
  /** 执行时带的参数（段落把手“在下方插入”里的项用） */
  readonly params?: Readonly<Record<string, unknown>> | undefined
  /** 没有时一直可用（不能做时由命令说明原因） */
  readonly disabled?: DocMenuDisabled | undefined
}

/** 换成平台的按钮；焦点不在文字文档时照 SDK 的隐藏。插件启动之后才能调用 */
export function replaceDocMenuButton(univer: Univer, { id, command, icon, title, tooltip, params, disabled }: DocMenuButton): void {
  // 一订阅就先算一次：SDK 自己的只在选区变化时才算，切走页签再切回来时显示可用（同 UR-046）
  const disabled$ = disabled === undefined
    ? undefined
    : new Observable<boolean>((subscriber) => {
        const update = (): void => subscriber.next(disabled.current())
        update()
        return disabled.subscribe(update)
      })
  injectorOf(univer).get(IMenuManagerService).mergeMenu({
    [id]: {
      menuItemFactory: (accessor): IMenuButtonItem => ({
        id,
        type: MenuItemType.BUTTON,
        icon,
        ...(command === undefined ? {} : { commandId: command }),
        ...(title === undefined ? {} : { title }),
        ...(tooltip === undefined ? {} : { tooltip }),
        ...(params === undefined ? {} : { params }),
        ...(disabled$ === undefined ? {} : { disabled$ }),
        hidden$: getMenuHiddenObservable(accessor, UniverInstanceType.UNIVER_DOC),
      }),
    },
  })
}

/** 看得见、点下去却什么也不做的菜单项：从哪个菜单、哪一组到哪一项（docs-ui 1.0.1 的键） */
const DEAD_MENU_ITEMS: readonly (readonly [...groups: string[], id: string])[] = [
  // 右键菜单最上面一组的“粘贴选项”（UR-084）：下拉被画成一个普通的图标，点下去不带选的是哪一种。换粘贴的方式用功能区的那一个，或者粘贴之后浮出来的
  [ContextMenuPosition.MAIN_AREA, ContextMenuGroup.QUICK, 'doc.command.paste-special'],
  // 分割线把手的“颜色”（UR-086）：改的是这一段的文字，而分割线那一段没有字
  [ContextMenuPosition.PARAGRAPH, 'doc.menu.paragraph-t.divider', 'layout', 'doc.menu.paragraph-t.colors'],
]

/** 藏掉点了没有反应的菜单项；别处的同一个键留着。渲染完成之后才能调用：docs-ui 那时才登记自己的菜单，早了会被它盖回去 */
export function hideDeadDocMenuItems(univer: Univer): void {
  const menus = injectorOf(univer).get(IMenuManagerService)
  for (const path of DEAD_MENU_ITEMS) {
    const id = path.at(-1) ?? ''
    const hidden = { menuItemFactory: (): IMenuButtonItem => ({ id, type: MenuItemType.BUTTON, hidden$: of(true) }) }
    menus.mergeMenu(path.reduceRight<object>((inner, key) => ({ [key]: inner }), hidden))
  }
}
