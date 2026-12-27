// 测试构建的文字文档页面自检的挂接（M6-P2 S10 spec §2，真实 Safari 的复核）：文字文档的启动装配（start.ts 的 kit）只在测试构建里动态引入这里，
// 会话层的组装处在地址带 selftest、kit 认领了这个场景时，载入之前挂上它（生产构建里 MODE 是 production，那个分支与这个分块都被去掉，
// 门禁 artifacts 核对）。
// - 认领：文字文档的场景（selftest-report.ts 的 DOC_SELFTEST_SCENARIOS，M6-P4 S8 起六个）；表格的场景由表格的挂接认领，两边不重叠（page-kits.ts 核对）；
// - 与类型无关的部分（生命周期、页面日志、放行离开提示、等 steady）用会话层的 testing/selftest-page.ts，与表格的挂接相同；
// - 到 steady（或载入失败、等不到就绪、开始就在后台）之后，才动态引入编辑器的文字文档自检（editor/testing/doc-selftest.ts），
//   由它跑完检查、把结果带到地址里的 next。
// 表格的挂接另有的（交接与刷新的准备、崩溃恢复、本机保存与暂停、发件箱的复核）文字文档的场景用不着，这里没有。
// 只用页面的通用部分（视图、订阅、进入编辑），类型取会话层通用的；不引用表格的挂接与表格的自检
import type { SelftestPageHost } from '../../editor/testing/doc-selftest.ts'
import type { EditorPage, EditorPageElements, SelftestWatch } from '../document-editor/index.ts'
import { documentIdFromPagePath } from '@nerve-office/contracts'
import { isDocSelftestScenario } from '../../editor/testing/selftest-report.ts'
import { allowLeaveForReport, selftestLifetime, watchPage, watchUntilSteady } from '../document-editor/testing/selftest-page.ts'

/**
 * 要在编辑时跑的场景（spec §3）：打开即阅读，到了阅读的 steady 之后先进入编辑（与页头的“编辑”同一个入口），到了编辑的 steady 再跑。
 * doc-read-only（查看者）与 doc-enter-exit（场景里自己点“编辑”“退出编辑”）在阅读时开始
 */
export const DOC_EDITING_SCENARIOS: ReadonlySet<string> = new Set(['doc-format', 'doc-composition', 'doc-slash', 'doc-paste'])

/** 文字文档认得这个场景时交回挂接，不认得时 undefined（kit 的 selftest 加载器用它认领） */
export function docSelftestWatchOf(scenario: string): SelftestWatch | undefined {
  return isDocSelftestScenario(scenario) ? watchForDocSelftest : undefined
}

/** 地址带 selftest、文字文档认领了这个场景时（会话层的 start.tsx）：等页面到 steady，然后跑文字文档的自检 */
export function watchForDocSelftest(page: EditorPage, elements: EditorPageElements, _reloadDiagnostics?: () => unknown, signal?: AbortSignal): void {
  const lifetime = selftestLifetime(signal)
  if (lifetime.stopped())
    return
  const startedAt = new Date().toISOString()
  const documentId = documentIdFromPagePath(window.location.pathname) ?? ''
  const scenario = new URLSearchParams(window.location.search).get('selftest') ?? ''
  const log = watchPage(window, lifetime)
  const allowLeave = allowLeaveForReport(window, lifetime)
  watchUntilSteady(page, DOC_EDITING_SCENARIOS.has(scenario), (state, firstLoad) => {
    const host: SelftestPageHost = {
      documentId,
      surface: elements.surface,
      chrome: elements.chrome,
      startedAt,
      page: state,
      view: () => {
        const { mode, surface, save } = page.view()
        return { mode: mode?.kind, surface, save: save?.status }
      },
      subscribe: listener => page.subscribe(listener),
      visibility: () => log.visibility,
      allowLeave,
      pageErrors: () => log.pageErrors,
      consoleErrors: () => log.consoleErrors,
      ignoredNotices: () => log.ignoredNotices,
      firstLoad,
    }
    void import('../../editor/testing/doc-selftest.ts').then(async ({ runDocSelftestAndReport }) => {
      if (!lifetime.stopped())
        await runDocSelftestAndReport(host)
    })
  }, lifetime)
}
