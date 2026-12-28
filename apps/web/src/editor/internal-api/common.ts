// Univer 内部 API 不连带表格的出口（非界面的一侧，M6-P2 S3，ADR-010 的 M6-P2 补充）：文字文档的编辑器与两类编辑器共用的适配件经这里引用。
// 这里与从这里走得到的同目录文件，只引用 @univerjs/core、drawing、docs 这类与表格无关的包（registry.test.ts 核对）：Univer 的包没有声明
// sideEffects，这里一旦再导出表格或公式的包，它们就去不掉，会被拖进文字文档的分块。同 index.ts，这里不从界面的包再导出（界面的一侧是
// common-ui.ts）。每一项在 registry.ts 登记；这个文件只写再导出。
// injectorOf、IUndoRedoService、FIND_ADVANCED_LINK_SELECTOR 在 M6-P2 S5 由 index.ts 挪来（文字文档的只读守卫也用；
// 表格与公式 Worker 改从这里引用，行为不变）；PANEL_DEBOUNCES、PANEL_UNCOMMITTED_ATTRIBUTE、PANEL_UNCOMMITTED_EVENT 在 M6-P2 的
// Codex 合并前评审 CX2 由 index.ts 挪来（文字文档的编辑器也接上面板的防抖；panel-debounces.ts 只引用同目录的 dom-markers.ts）
export { addCommand, afterCommand, replaceCommand } from './commands.ts'
export { insertDocParagraphs, previewDocBodyEdit, withDocParagraphs } from './doc-body-edit.ts'
export { deleteFromDocBody } from './doc-body.ts'
export { changeDocImages, changesDocImages, DOC_IMAGE_WRAPS, docImageDrawing, floatingImagePosition, insertDocImage, isDocImageWrapStyle, isPlacedFloating } from './doc-image-edit.ts'
export { clearDocInsertPosition, peekDocInsertPosition, setDocInsertPosition } from './doc-insert-range.ts'
export { linkDocText, replaceWithDocLink } from './doc-link-edit.ts'
export { docCellsSelected, docOffsetAfter, docPartialCellsSelected, docRangesAfter, docSelectedCells, docSelectionKey, flushDocHistory, onDocBodyChange, onDocSelectionChange } from './doc-offsets.ts'
export type { DocBodyPatch, DocContentIds, DocTablePatch } from './doc-table-edit.ts'
export { copyDocContent, docContentIds, editDocTable, emptyDocCells } from './doc-table-edit.ts'
export { FIND_ADVANCED_LINK_SELECTOR } from './dom-markers.ts'
export { fitImageSize, platformImage } from './image-size.ts'
export { injectorOf } from './injector.ts'
export { disposalSafeLocaleOverride } from './locale-service.ts'
export { memoryLocalStorageOverride } from './memory-local-storage.ts'
export { PANEL_DEBOUNCES, PANEL_UNCOMMITTED_ATTRIBUTE, PANEL_UNCOMMITTED_EVENT } from './panel-debounces.ts'
export type { Numbering } from './paste-values.ts'
export { namedColor, orderedListType, PASTE_LIST_TYPES, pasteListType } from './paste-values.ts'
export { createResourceLoadGuard } from './resource-load-guard.ts'
export { undoFocusOf } from './undo-focus.ts'
export { createParagraphId, createSectionId, generateRandomId, IAuthzIoService, IUndoRedoService, validateDocBodyStructure } from '@univerjs/core'
