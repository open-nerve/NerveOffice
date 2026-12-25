// 图片侧栏里的“层级”（M6-P4 S4 spec §2.2）：drawing-ui 把侧栏的几块各按一个名字登记成组件，画侧栏时按名字取（DrawingCommonPanel）。
// 右键菜单里的“层级”按 M0 的清单隐藏了；侧栏没有开关，把这一块换成什么也不画的。只影响这个实例
import type { Univer } from '@univerjs/core'
import { ComponentManager } from '@univerjs/ui'
import { injectorOf } from './injector.ts'

/** drawing-ui 的 DRAWING_ARRANGE_COMPONENT（没有导出） */
const ARRANGE = 'drawing-ui.arrange'

/** 收起“层级”；SDK 里没有这个名字时抛错：多半是升级之后改了名。插件启动之后才能调用 */
export function hideDrawingArrange(univer: Univer): void {
  const components = injectorOf(univer).get(ComponentManager)
  if (components.get(ARRANGE) === undefined)
    throw new Error(`SDK 没有登记组件 ${ARRANGE}，不能收起侧栏的“层级”`)
  // 先撤掉再登记：直接覆盖时 SDK 会提示重名
  components.delete(ARRANGE)
  components.register(ARRANGE, () => null)
}
