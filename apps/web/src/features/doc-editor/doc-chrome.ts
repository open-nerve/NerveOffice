// 文字文档的页头插槽（M6-P2 S4 spec §5）：页头的通用骨架（共用编辑会话层的 editor-chrome.tsx）里按类型的 8 处，文字文档的给法——
// - 不挡动作（表格的是公式恢复期间），挡住时的说明随之用不到，给空串；
// - 读屏播报区的第三件事实、页头行之后的一行（表格的 CSV 入口）、图片状态之后的一块（表格的公式恢复）：都没有；
// - 图片操作的提示文字：P2 的文字文档编辑器不报图片操作，页面视图里没有图片操作的状态，骨架不会调用它，给空串；P4 接入图片输入时再给说法；
// - 保存被拒与副本被拒的说明：按文字文档说（会话层的 snapshot-problem.ts，位置是段落、图片与文档中的其他位置，不取工作表名）；
// - 按类型的说法：文字文档的那一份（i18n 的 typeWording.doc）。
// 插槽不读页面扩展的成员（表格的要读 CSV 控制器与工作表名，所以每页按扩展对象建一次），这里是一个模块级的对象，每页共用；不在渲染时现建
import type { DocChromeSlots } from './doc-editor-page.ts'
import { editorMessages } from '../../shared/i18n/zh-cn/editor.ts'
import { snapshotProblem } from '../document-editor/index.ts'

export const docChrome: DocChromeSlots = {
  blocksActions: () => false,
  actionBlocked: '',
  announcement: () => undefined,
  toolbar: () => undefined,
  imageOperation: () => '',
  notice: () => undefined,
  snapshotProblem: details => snapshotProblem(details, 'doc'),
  wording: editorMessages.typeWording.doc,
}
