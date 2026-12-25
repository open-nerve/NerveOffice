// 换掉文字文档的一个菜单按钮（M6-P4 S3 spec §2.2；链接用，S4 的插入图片同样用它）：SDK 的菜单项工厂自己决定什么时候禁用，配置里只能给
// 固定值（ui 的 mergeMenuConfigs）。mergeMenu 按键找遍整棵菜单、逐处换掉工厂，位置、先后与宫格布局留着原来的，功能区、右键、
// 浮动工具栏与段落菜单里的同一个键一起换（ui 的 MenuManagerService.mergeMenu）
import type { Univer } from '@univerjs/core'
import type { IMenuButtonItem } from '@univerjs/ui'
import { UniverInstanceType } from '@univerjs/core'
import { getMenuHiddenObservable, IMenuManagerService, MenuItemType } from '@univerjs/ui'
import { injectorOf } from './injector.ts'

export interface DocMenuButton {
  /** 菜单项的键，也是点下去执行的命令 id */
  readonly id: string
  /** SDK 图标管理器里的名字 */
  readonly icon: string
  /** 语言包里的键 */
  readonly title: string
}

/** 换成平台的按钮：一直可用（不能做时由命令说明原因），焦点不在文字文档时照 SDK 的隐藏。插件启动之后才能调用 */
export function replaceDocMenuButton(univer: Univer, { id, icon, title }: DocMenuButton): void {
  injectorOf(univer).get(IMenuManagerService).mergeMenu({
    [id]: {
      menuItemFactory: (accessor): IMenuButtonItem => ({
        id,
        type: MenuItemType.BUTTON,
        icon,
        title,
        tooltip: title,
        hidden$: getMenuHiddenObservable(accessor, UniverInstanceType.UNIVER_DOC),
      }),
    },
  })
}
