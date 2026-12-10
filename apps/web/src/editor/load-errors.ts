// 编辑器适配层按类型的公开入口之一（M6-P2 S4 spec §3）：两类编辑器的加载失败。编辑器页在知道类型之前就要认出它们（kit 的 isLoadFailure，
// 交给“页面开始离开之后不报”的上报），表格与文字文档的轻入口从这里引用——只转出两个错误类型的模块（它们都不引用别的模块），不连带编辑器。
// 表格编辑器本身在 index.ts，文字文档的在 doc.ts（eslint.config.ts 的模块边界按引用方开口子）
export { DocEditorLoadError } from './doc-editor-error.ts'
export type { DocEditorFailure } from './doc-editor-error.ts'
export { SheetEditorLoadError } from './sheet-editor-error.ts'
export type { SheetEditorFailure } from './sheet-editor-error.ts'
