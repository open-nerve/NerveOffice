// 探针读已注册的菜单项（M6-P2 S5 spec §9，只在测试构建里，文字文档的探针用）：逐个位置取菜单服务（internal-api 的 IMenuManagerService，
// 已登记）的菜单，展开子菜单，交回每一项的 id、所在的路径与是否隐藏。隐藏清单的 id 改名之后隐藏会悄悄失效；jsdom 里起不来界面插件，
// 由 E2E 经它核对每个 id 在运行时存在、确实隐藏（P2 设计 §3.6 的“id 必须真实存在”）。
// 菜单服务每次按位置取都重新执行菜单项的工厂、合进界面插件配置的 hidden（ui 1.0.1 的 _buildMenuSchema），所以读到的就是界面上用的那一份。
// 只引用不连带表格的出口：文字文档的探针分块不带表格的包
import type { Univer } from '@univerjs/core'
import type { Observable } from 'rxjs'
import { IMenuManagerService } from '../internal-api/common-ui.ts'
import { injectorOf } from '../internal-api/common.ts'

/** 文字文档的菜单所在的位置（ui 的菜单服务的根：功能区、右键菜单（含段落菜单与图片的右键菜单）、文字文档的浮动工具栏） */
export const DOC_MENU_POSITIONS = ['ribbon', 'contextMenu', 'floatingObjectToolbar.doc'] as const

/** 已注册的一个菜单项 */
export interface ProbeMenuItem {
  readonly id: string
  /** 位置与各层的键，例如 ribbon/ribbon.start/ribbon.start.others/doc.menu.image */
  readonly path: string
  /** 是否隐藏：hidden$ 订阅时同步给出的值；没有 hidden$ 的不隐藏；不同步给出时为 null（读不出来，不当作不隐藏） */
  readonly hidden: boolean | null
}

/** 菜单服务交回的一层（ui 的 IMenuSchema，只写用到的部分） */
export interface MenuNode {
  readonly key: string
  readonly item?: { readonly id: string, readonly hidden$?: Observable<boolean> | undefined } | undefined
  readonly children?: readonly MenuNode[] | undefined
}

/** hidden$ 订阅时同步给出的最后一个值，读完就退订 */
function hiddenNow(hidden$: Observable<boolean> | undefined): boolean | null {
  if (hidden$ === undefined)
    return false
  const values: boolean[] = []
  hidden$.subscribe(value => values.push(value)).unsubscribe()
  return values.at(-1) ?? null
}

/** 一个位置下的菜单项：展开子菜单（有子菜单的一项本身有菜单项时同样列出），按出现的先后 */
export function menuItemsIn(position: string, nodes: readonly MenuNode[]): ProbeMenuItem[] {
  const items: ProbeMenuItem[] = []
  const walk = (level: readonly MenuNode[], path: string): void => {
    for (const node of level) {
      const nodePath = `${path}/${node.key}`
      if (node.item !== undefined)
        items.push({ id: node.item.id, path: nodePath, hidden: hiddenNow(node.item.hidden$) })
      if (node.children !== undefined)
        walk(node.children, nodePath)
    }
  }
  walk(nodes, position)
  return items
}

/** 这个实例里文字文档各位置已注册的菜单项（每次调用时重新读取） */
export function registeredMenus(univer: Univer): ProbeMenuItem[] {
  const menus = injectorOf(univer).get(IMenuManagerService)
  return DOC_MENU_POSITIONS.flatMap(position => menuItemsIn(position, menus.getMenuByPositionKey(position)))
}
