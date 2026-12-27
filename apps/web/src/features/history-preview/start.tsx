import type { PageLocation } from '../../shared/lib/page-location.ts'
import type { SessionChannel } from '../../shared/lib/session-channel.ts'
import type { PreviewEditorModule, PreviewEditors } from './preview-editors.ts'
import { historyIdsFromPagePath } from '@nerve-office/contracts'
import { createRoot } from 'react-dom/client'
import { fetchHistoryContent, fetchHistoryDetail, HistoryContentError } from '../../shared/api/document-history.ts'
import { requestBackgroundSession, requestSession, setApiSession, setCsrfToken } from '../../shared/api/index.ts'
import { browserPageLocation } from '../../shared/lib/page-location.ts'
import { openSessionChannel } from '../../shared/lib/session-channel.ts'
import { PreviewChrome } from './preview-chrome.tsx'
import { createHistoryPreview } from './preview-controller.ts'
import { loadPreviewEditor, previewEditors } from './preview-editors.ts'

const RECHECK_MS = 30_000
export interface HistoryPreviewElements {
  readonly chrome: HTMLElement
  readonly surface: HTMLElement
  readonly pathname?: string
  readonly channel?: SessionChannel
  readonly editors?: PreviewEditors
  readonly page?: Pick<PageLocation, 'reload'>
}
/** 单独页面的唯一组装点：无 AppRuntime、编辑会话、自动保存或草稿维护。 */
export function startHistoryPreview({ chrome, surface, pathname = window.location.pathname, channel: suppliedChannel, editors = previewEditors, page = browserPageLocation }: HistoryPreviewElements): () => Promise<void> {
  const root = createRoot(chrome)
  const ids = historyIdsFromPagePath(pathname)
  if (ids === undefined) {
    surface.hidden = true
    root.render(<PreviewChrome state={{ kind: 'unavailable' }} documentId={undefined} pathname={pathname} imageProblem={false} retry={() => {}} reopen={() => {}} />)
    return async () => root.unmount()
  }
  const channel = suppliedChannel ?? openSessionChannel()
  let imageProblem = false
  let stopped = false
  let loading: Promise<PreviewEditorModule> | undefined
  let loaded: PreviewEditorModule | undefined
  const preview = createHistoryPreview({
    session: async (signal, activity) => activity === 'user' ? requestSession(signal) : requestBackgroundSession(signal),
    detail: async signal => fetchHistoryDetail(ids.documentId, ids.historyId, signal),
    content: async signal => fetchHistoryContent(ids.documentId, ids.historyId, signal),
    unusable: error => error instanceof HistoryContentError || loaded?.isDataFailure(error) === true,
    adopt: (session) => {
      if (session === undefined)
        setCsrfToken(undefined)
      else
        setApiSession(session)
    },
    prepare: (history) => {
      loading = loadPreviewEditor(editors, history.type)
      // 正文先失败时没有人再等它：失败由 mount 说明，不成为没有处理的拒绝
      loading.catch(() => {})
    },
    mount: async (snapshot, images, history) => {
      loaded = await (loading ?? loadPreviewEditor(editors, history.type))
      return loaded.mountPreview({
        container: surface,
        snapshot,
        imageAccess: images,
        onImageFailure: () => {
          imageProblem = true
          show()
        },
      })
    },
  })
  function retry(): void {
    void preview.refresh('user')
  }
  function recheck(): void {
    void preview.refresh('background')
  }
  let previous = preview.view().kind
  /**
   * 图片失败提示只在真正重新载入时清除：进入加载态时图片随之暂停，之后会重读、再报失败。
   * 就绪时的后台复核只核验、不重读图片（D-06），已报告的失败要一直显示到用户重新打开（M5R-M-04）
   */
  function changed(): void {
    const kind = preview.view().kind
    if (kind === 'loading' && previous !== 'loading')
      imageProblem = false
    previous = kind
    show()
  }
  function show(): void {
    if (stopped)
      return
    const state = preview.view()
    // 初始化 SDK 时保留布局尺寸，但在身份和资格确认完之前不显示画布。
    surface.hidden = state.kind !== 'ready' && state.kind !== 'loading'
    surface.style.visibility = state.kind === 'ready' ? 'visible' : 'hidden'
    surface.dataset.editorState = state.kind === 'ready' ? 'ready' : state.kind === 'loading' ? 'loading' : 'failed'
    root.render(<PreviewChrome state={state} documentId={ids?.documentId} pathname={pathname} imageProblem={imageProblem} retry={retry} reopen={() => page.reload()} />)
  }
  const unsubscribe = preview.subscribe(changed)
  const unlisten = channel.subscribe(recheck)
  const whenVisible = (): void => {
    if (document.visibilityState === 'visible')
      recheck()
  }
  const interval = window.setInterval(whenVisible, RECHECK_MS)
  document.addEventListener('visibilitychange', whenVisible)
  window.addEventListener('online', whenVisible)
  show()
  retry()
  return async () => {
    if (!stopped) {
      stopped = true
      surface.hidden = true
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', whenVisible)
      window.removeEventListener('online', whenVisible)
      unlisten()
      unsubscribe()
      channel.close()
      root.unmount()
    }
    await preview.dispose()
  }
}
