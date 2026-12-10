// 编辑器适配层按类型的公开入口之一（M6-P2 S4 spec §3）：文字文档编辑器。只由文字文档的功能引用（eslint.config.ts 的模块边界）：
// 值引用只在文字文档分块的根（features/doc-editor/assembly.ts，编辑器页选中文字文档时动态引入），轻 kit 只引类型。
// 只转出文字文档的功能实际用到的名字（同会话层的公开入口）。这里与它静态引用到的都不连带表格与公式的包（tools/src/lint/doc-editor-closure.test.ts
// 核对；门禁 budgets 再按构建产物核对文字文档编辑器页的首屏）。表格编辑器在 index.ts，两类编辑器的加载失败在 load-errors.ts
export { createDocEditor } from './doc-editor.ts'
export type { DocEditor } from './doc-editor.ts'
export type { DocViewState } from './doc-view-state.ts'
export type { ImageInputState } from './images/system-image-input.ts'
export type { EditorLifecycle } from './lifecycle-watch.ts'
