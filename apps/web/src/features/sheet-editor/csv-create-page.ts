// 从 CSV 新建表格页的启动（M6-P2 S4 spec §4）：新建表格页经 csv-create-controller.ts 值引用适配层的公开入口（连带表格编辑器），
// 编辑器页的入口只静态引入这里——先引入 csv-create-start.tsx 再启动。没引入成（分块没下载下来，多半是整页跳转取消了加载）时，页头说
// “编辑器加载失败，请刷新页面重试”、隐藏编辑器的容器，错误交给调用方（组合处经“页面开始离开之后不报”的上报）。
// 新建文档的请求（shared/api 的 createDocument）由这里给出：它与平台页面共用，在两个入口共用的块里；只由按需引入的分块引用时，构建把它拆成
// 单独的块，平台页面的首屏随之多一个文件（S4 实测 3 → 4 个，超出上限）。新建的控制器本来就收它作为依赖
import type { EditorPageElements } from '../document-editor/index.ts'
import type { StartSheetEditorPage } from './csv-create-start.tsx'
import { createDocument } from '../../shared/api/create-document.ts'
import { editorMessages } from '../../shared/i18n/zh-cn/editor.ts'

/** start：启动正式的编辑器页（组合处给出：会话层的 startEditorPage 带上 kit），新建之后在同一页接上 */
export async function startCsvCreatePage(elements: EditorPageElements, start: StartSheetEditorPage): Promise<void> {
  const page = await import('./csv-create-start.tsx').catch((error: unknown) => {
    elements.surface.hidden = true
    elements.chrome.textContent = editorMessages.editorFailed
    throw error
  })
  page.startCsvCreatePage(elements, start, createDocument)
}
