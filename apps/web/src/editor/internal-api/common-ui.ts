// Univer 内部 API 不连带表格的出口（界面的一侧，M6-P2 S3，ADR-010 的 M6-P2 补充）：只在主线程引用。规则同 common.ts——这里与从这里
// 走得到的同目录文件不引用表格与公式的包（registry.test.ts 核对），文字文档的分块才不带它们。每一项在 registry.ts 登记；这个文件只写再导出
export { contextMenuHosts } from './context-menu.ts'
export { docDrawingRect } from './doc-drawing-rect.ts'
export { clearDocHiddenInput, docHiddenInputText, isAnyDocHiddenInput, isDocHiddenInput, isDocHiddenInputScroll } from './doc-input.ts'
export { replaceDocMenuButton } from './doc-menu.ts'
export { watchDocSlashMenuRequests } from './doc-slash-menu.ts'
export { docMainSelection, docMainViewport, docTextSelections, focusDoc } from './doc-view.ts'
export { closeImagePreview, imageServiceOverride, invalidateImageRendering } from './image-services.ts'
export type { IImageIoServiceParam } from '@univerjs/core'
export { IImageIoService, ImageSourceType, ImageUploadStatusType, IURLImageService } from '@univerjs/core'
export { IDocClipboardService } from '@univerjs/docs-ui'
export { IMenuManagerService, IShortcutService } from '@univerjs/ui'
