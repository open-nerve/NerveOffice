// 文字文档的图片侧栏里不给的两块。SDK 把侧栏与它的几块各按一个名字登记成组件，没有开关，换掉登记的那一个；只影响这个实例：
// - “层级”（M6-P4 S4 spec §2.2）：drawing-ui 画侧栏时按名字取（DrawingCommonPanel），换成什么也不画的。右键菜单里的按 M0 的清单隐藏了；
// - “位置”（S10 spec §4.6）：它没有自己的名字，接过 SDK 画好的侧栏，去掉这一块。不照着重拼一份：那要引用 docs-drawing-ui，表格页也会跟着带上它
import type { Univer } from '@univerjs/core'
import type { ReactElement, ReactNode } from 'react'
import { ComponentManager } from '@univerjs/ui'
import { createElement } from 'react'
import { injectorOf } from './injector.ts'

/** drawing-ui 的 DRAWING_ARRANGE_COMPONENT（没有导出） */
const ARRANGE = 'drawing-ui.arrange'
/** docs-drawing-ui 登记的图片侧栏（没有导出）：一个 div，里面依次是“裁剪”等几块（DrawingCommonPanel）、“文字环绕”、“位置” */
const DOC_PANEL = 'COMPONENT_DOC_DRAWING_PANEL'
/** 它画出来的：没有选中图片时什么也没画 */
type DrawnPanel = ReactElement<{ readonly children: readonly ReactNode[] }> | null | false

/** 收起“层级”；SDK 里没有这个名字时抛错：多半是升级之后改了名。插件启动之后才能调用 */
export function hideDrawingArrange(univer: Univer): void {
  const components = injectorOf(univer).get(ComponentManager)
  if (components.get(ARRANGE) === undefined)
    throw new Error(`SDK 没有登记组件 ${ARRANGE}，不能收起侧栏的“层级”`)
  // 先撤掉再登记：直接覆盖时 SDK 会提示重名
  components.delete(ARRANGE)
  components.register(ARRANGE, () => null)
}

/** 去掉“位置”；SDK 里没有这个名字时抛错，同上 */
export function hideDocDrawingPosition(univer: Univer): void {
  const components = injectorOf(univer).get(ComponentManager)
  const panel = components.get(DOC_PANEL) as ((props: object) => DrawnPanel) | undefined
  if (panel === undefined)
    throw new Error(`SDK 没有登记组件 ${DOC_PANEL}，不能去掉侧栏的“位置”`)
  components.delete(DOC_PANEL)
  components.register(DOC_PANEL, (props: object) => {
    const drawn = panel(props)
    return drawn === null || drawn === false ? drawn : createElement(drawn.type, drawn.props, ...drawn.props.children.slice(0, 2))
  })
}
