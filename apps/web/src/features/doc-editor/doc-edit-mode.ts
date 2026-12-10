// 文字文档的编辑模式（M6-P2 S4 spec §5）：共用编辑会话层的通用核心（document-editor 的 edit-mode.ts）加一个空的扩展。
// 核心的扩展点（M6-P1 S8 spec §1.4）都是给表格的公式用的，文字文档没有公式：
// - 并进视图的部分是空的（view 交回同一个空对象，核心按引用比较，不会因此多通知）；
// - 不挡动作；进入编辑、本机恢复两处创建的选项是空的（不带表格的重算）；保存的状态机的"公式待更新"初值为假
//   （服务端对文字文档本来就说没有，即便说了也不当作要补存）；
// - 通知、创建之后、撤销与卸载时什么也不做。
// 编辑器的工厂由页面的组装给出（doc-editor-page.ts：适配层的 createDocEditor 包上页面的绑定），生命周期的阶段是适配层的 EditorLifecycle，
// 视图状态是适配层的 DocViewState（M6-P2 S5：正文里的主选区与滚动位置；会话层只转交，不读里面的内容）
import type { DocEditor, DocViewState, EditorLifecycle } from '../../editor/doc.ts'
import type { EditMode, EditModeExtension, EditModeOptions } from '../document-editor/index.ts'
import { createEditMode } from '../document-editor/index.ts'

/** 创建文字文档编辑器的选项：没有（表格的是 ReplaceOptions：重算与公式的模式） */
export type DocCreateOptions = Record<never, never>

/** 文字文档的编辑模式的选项：与表格的相同，编辑器的工厂与视图状态是文字文档的 */
export type DocEditModeOptions = EditModeOptions<DocEditor, DocViewState | undefined, DocCreateOptions>

/** 文字文档的扩展并进视图的部分：没有（表格的是 formulaRecovery） */
export type DocEditModeExtra = Record<never, never>

export type DocEditMode = EditMode<EditorLifecycle, DocEditModeExtra>

/** 并进视图的部分：始终是同一个空对象 */
const NO_EXTRA: DocEditModeExtra = Object.freeze({})
/** 创建的选项：始终是同一个空对象（槽位不给选项时用的也是它） */
const NO_OPTIONS: DocCreateOptions = Object.freeze({})

/** 文字文档的扩展：每个编辑模式一个（没有状态，挂点都不做事） */
function docExtension(): EditModeExtension<DocCreateOptions, DocEditModeExtra> {
  return {
    onNotify: () => {},
    afterCreate: () => {},
    blocksActions: () => false,
    view: () => NO_EXTRA,
    cancel: () => {},
    dispose: () => {},
    enterOptions: () => NO_OPTIONS,
    savingPending: () => false,
  }
}

export function createDocEditMode(options: DocEditModeOptions): DocEditMode {
  return createEditMode<DocEditor, DocViewState | undefined, EditorLifecycle, DocCreateOptions, DocEditModeExtra>({
    ...options,
    defaultOptions: NO_OPTIONS,
    extension: docExtension,
  })
}
