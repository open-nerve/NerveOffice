// 文字文档的编辑器页装配（M6-P2 S4 spec §5）：共用编辑会话层的通用页面（document-editor 的 editor-page.ts）加上文字文档的页面扩展。
// 页面扩展的挂点（M6-P1 S8 spec §2.4）都是给表格的 CSV 与公式恢复用的，文字文档的都不做事：环境变了、隐藏、卸载时什么也不做，
// 不挡动作、不挂交互屏障。交给使用方的成员只有页头的插槽（doc-chrome.ts）。
// 编辑模式的工厂是文字文档的（doc-edit-mode.ts）；编辑器的工厂由文字文档分块的根（assembly.ts）给出（适配层的 createDocEditor），
// 页面以 bindEditor 包上自己的绑定，它的入参与会话层的绑定同形由 assembly.ts 的类型检查核对
import type { DocEditor, DocViewState, ImageInputState } from '../../editor/doc.ts'
import type { AssembleEditorPage, CreateSlotEditor, EditorChromeSlots, EditorPageAssembly, EditorPageBindings, EditorPageExtension, EditorPageView } from '../document-editor/index.ts'
import type { DocCreateOptions, DocEditModeExtra } from './doc-edit-mode.ts'
import { docChrome } from './doc-chrome.ts'
import { createDocEditMode } from './doc-edit-mode.ts'

/** 文字文档的页面扩展交给使用方的成员：只有页头的插槽 */
export interface DocEditorPageMembers {
  readonly chrome: DocChromeSlots
}

/** 文字文档编辑器页的视图：视图里没有扩展的部分，图片操作的状态与表格同为适配层的（P4 再定） */
export type DocEditorPageView = EditorPageView<DocEditModeExtra, ImageInputState>
/** 文字文档的页头插槽 */
export type DocChromeSlots = EditorChromeSlots<DocEditModeExtra, ImageInputState>

/** 文字文档编辑器的工厂（适配层的 createDocEditor）收到的：槽位给的快照、访问方式与视图状态（没有创建的选项），加上页面的绑定 */
export type CreateDocPageEditor = (options: Parameters<CreateSlotEditor<DocEditor, DocViewState | undefined, DocCreateOptions>>[0] & EditorPageBindings<ImageInputState>) => Promise<DocEditor>

export type DocEditorAssembly = EditorPageAssembly<DocEditorPageMembers, DocEditModeExtra, ImageInputState>

/** 页面扩展的挂点：都不做事、不挡（每页一个） */
function docPageExtension(): EditorPageExtension & DocEditorPageMembers {
  return {
    environmentChanged: () => {},
    blocksActions: () => false,
    blocksInput: () => false,
    hide: () => {},
    dispose: () => {},
    chrome: docChrome,
  }
}

/**
 * 文字文档的组装：createEditor 是文字文档编辑器的工厂（文字文档分块的根 assembly.ts 给出适配层的 createDocEditor，测试给假的）。
 * 装配表里的那一项（档案与按需引入）由轻的 kit（start.ts）给出
 */
export function docPageAssembler(createEditor: CreateDocPageEditor): AssembleEditorPage<DocEditorPageMembers, DocEditModeExtra, ImageInputState> {
  return () => ({
    extension: docPageExtension(),
    createMode: ({ bindEditor, ...options }) => createDocEditMode({ ...options, createEditor: bindEditor(createEditor) }),
  })
}
