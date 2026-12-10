// 编辑器页的挂载（由 main.tsx 在关掉 zod 的 JIT 之后导入）。
// M6-P1 S8c（S8 spec §3.3）：这里是组合处——共用编辑会话层的启动（startEditorPage：组合处专用的窄入口，直接引用 document-editor 的 start.tsx）
// 带上启动装配（kit）；新建表格的页面收同一个启动函数。
// M6-P2 S4（spec §4、§6）：静态引入的只有会话层的启动与两类的轻 kit，两类编辑器都在选中那一类时才引入：
// - 编辑器页带两类合成的 kit（editor-kit.ts）；
// - 新建表格页只开它刚建好的表格（创建的结果先核对过是表格），正式页带表格的 kit，挂载的类型因此是表格的（新建之后的导入要用表格的成员）。
//   它先引入自己的分块，没引入成时经“页面开始离开之后不报”的上报（loadFailureReporter）上报
import { CSV_CREATE_PAGE_PATTERN } from '@nerve-office/contracts'
import { loadFailureReporter, startEditorPage } from '../../features/document-editor/start.tsx'
import { sheetEditorPageKit, startCsvCreatePage } from '../../features/sheet-editor/index.ts'
import { reloadWhenRestoredFromCache } from '../../shared/lib/back-forward-cache.ts'
import { editorPageKit } from './editor-kit.ts'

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
  void startEditorPage({ chrome, surface }, editorPageKit).catch(reportError)
}
