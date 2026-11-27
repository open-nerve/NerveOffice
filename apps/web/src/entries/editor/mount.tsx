// 编辑器页的挂载（由 main.tsx 在关掉 zod 的 JIT 之后导入）。
// M6-P1 S8c（S8 spec §3.3）：这里是组合处——共用编辑会话层的启动（startEditorPage：组合处专用的窄入口，直接引用 document-editor 的 start.tsx）
// 带上表格的启动装配（kit）；新建表格的页面收同一个启动函数。
// M6-P2 S4（spec §4、§6）：静态引入的只有会话层的启动与表格的轻 kit，表格编辑器在选中表格时才引入；新建表格页先引入它的分块，没引入成时
// 经“页面开始离开之后不报”的上报（loadFailureReporter）上报。文字文档的 kit 在 S4 第四批合进来
import { CSV_CREATE_PAGE_PATTERN } from '@nerve-office/contracts'
import { loadFailureReporter, startEditorPage } from '../../features/document-editor/start.tsx'
import { sheetEditorPageKit, startCsvCreatePage } from '../../features/sheet-editor/index.ts'
import { reloadWhenRestoredFromCache } from '../../shared/lib/back-forward-cache.ts'

reloadWhenRestoredFromCache(window, () => window.location.reload())

const chrome = document.getElementById('editor-chrome')
const surface = document.getElementById('document-editor')
if (!chrome || !surface)
  throw new Error('页面缺少挂载点 #editor-chrome 或 #document-editor')

if (CSV_CREATE_PAGE_PATTERN.test(window.location.pathname)) {
  const reporter = loadFailureReporter(window)
  void startCsvCreatePage({ chrome, surface }, async elements => startEditorPage(elements, sheetEditorPageKit)).catch(reporter.report)
}
else {
  void startEditorPage({ chrome, surface }, sheetEditorPageKit).catch(reportError)
}
