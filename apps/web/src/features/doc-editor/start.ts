// 文字文档的启动装配（kit，M6-P2 S4 spec §5）：文字文档在启动时交给编辑器页（共用编辑会话层的 start.tsx，startEditorPage）的东西——
// - 装配表：只有文字文档，档案是文字文档的；load 在选中文字文档时动态引入文字文档分块的根 assembly.ts，交回它的组装；
// - 编辑器的加载失败：适配层的 DocEditorLoadError（页面开始离开之后不报，见会话层 start.tsx 的 loadFailureReporter）；
// - 没有测试构建的加载器：自动保存的控制与交接日志与类型无关，表格的 kit 给出（两份合并时至多一份）；文字文档的页面自检在 S10。
// kit 是轻的：编辑器页的入口静态引入它（经组合处 entries/editor/editor-kit.ts 与表格的合成一份），不连带文字文档编辑器——
// 对适配层只值引用只转出两个错误类型的 load-errors.ts，别的都只引类型（tools/src/lint/doc-editor-closure.test.ts 核对入口的静态闭包）
import type { ImageInputState } from '../../editor/doc.ts'
import type { OpenableDocumentType } from '../../shared/api/client-format.ts'
import type { EditorPageKit } from '../document-editor/index.ts'
import type { DocEditModeExtra } from './doc-edit-mode.ts'
import type { DocEditorAssembly, DocEditorPageMembers } from './doc-editor-page.ts'
import { DocEditorLoadError } from '../../editor/load-errors.ts'
import { clientFormatOf } from '../../shared/api/client-format.ts'

/** 文字文档的装配：档案是文字文档的；选中时才引入文字文档分块的根，交回它的组装 */
const docAssembly: DocEditorAssembly = {
  format: clientFormatOf('doc'),
  load: async () => (await import('./assembly.ts')).assembleDocPage,
}

export const docEditorPageKit: EditorPageKit<DocEditorPageMembers, DocEditModeExtra, ImageInputState> = {
  // 只能给本构建能打开的类型；两类的 kit 在组合处合成，合成的装配表正好是能打开的类型由组合处的测试核对
  assemblies: { doc: docAssembly } satisfies Partial<Record<OpenableDocumentType, DocEditorAssembly>>,
  isLoadFailure: error => error instanceof DocEditorLoadError,
}
