// 文字文档的页头插槽（M6-P2 S4 spec §5、M6-P4 S4 spec §7）：文字文档没有公式恢复与 CSV，插槽不挡、不加工具行；图片操作的说法与表格同一套；
// 编辑时断网说明插入图片的入口为什么灰着；快照被拒按文字文档说，按类型的说法是文字文档的那一份。骨架怎样用插槽由
// document-editor/editor-chrome.test.tsx 核对，文字文档的说法本身由 i18n 的测试核对
import type { EditorPageReady, ReadingMode } from '../document-editor/index.test-support.ts'
import type { DocEditorPageView } from './doc-editor-page.ts'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { editorMessages } from '../../shared/i18n/zh-cn/editor.ts'
import { docChrome } from './doc-chrome.tsx'

const READY: EditorPageReady = {
  kind: 'ready',
  documentId: '0199a2c4-0000-7000-8000-0000000000d2',
  title: '周记',
  space: { id: '0199a2c4-0000-7000-8000-0000000000a1', type: 'personal' },
  accessVia: 'space',
  canShare: false,
  canViewHistory: true,
  userId: '0199a2c4-0000-7000-8000-00000000000a',
}
const VIEW: DocEditorPageView = { load: READY, mode: { kind: 'editing' }, save: undefined, autosave: undefined, session: 'active', sessionProblem: undefined, confirmingSession: false, detailProblem: undefined, detailRefreshing: false, surface: 'ready' }

const CONNECTION: NonNullable<DocEditorPageView['connection']> = { available: true, browserOnline: true, problem: undefined, since: undefined, generation: 0 }
const READING: ReadingMode = { kind: 'reading', canEdit: true, holder: undefined, selfHolder: undefined, takeover: undefined, request: undefined, requestedElsewhere: false, canTakeOver: false, interruption: undefined, update: 'none', gone: false, notice: undefined, releaseUnconfirmed: false, blocked: undefined, formulasPending: false, damaged: undefined }

afterEach(cleanup)

describe('文字文档的页头插槽（M6-P2 S4 spec §5）', () => {
  it('不挡动作，没有读屏播报的第三件事实、页头行之后的工具行与图片状态之后的说明块', () => {
    expect(docChrome.blocksActions(VIEW)).toBe(false)
    expect(docChrome.announcement(VIEW)).toBeUndefined()
    expect(docChrome.toolbar(() => {})).toBeUndefined()
    expect(docChrome.notice(VIEW, () => VIEW)).toBeUndefined()
  })

  it('图片操作的提示与表格同一套说法；文字文档自己的几个原因说得出来', () => {
    expect(docChrome.imageOperation({ kind: 'busy', operation: 'insert', completed: 0, total: 1 })).toBe('正在插入图片…')
    expect(docChrome.imageOperation({ kind: 'failed', operation: 'insert', reason: 'in-table', completed: 1, total: 3 })).toBe('插入图片未完成。表格里不能放图片。已插入 1/3 张图片。')
  })

  it('编辑时断网：说明离线时不能插入图片；连着、阅读时与还不知道连接状态时不说', () => {
    render(<>{docChrome.notice({ ...VIEW, connection: { ...CONNECTION, browserOnline: false } }, () => VIEW)}</>)
    expect(screen.getByText('离线时不能插入图片，联网后可用。').dataset.slot).toBe('image-offline')
    expect(docChrome.notice({ ...VIEW, connection: CONNECTION }, () => VIEW)).toBeUndefined()
    expect(docChrome.notice({ ...VIEW, mode: READING, connection: { ...CONNECTION, browserOnline: false } }, () => VIEW)).toBeUndefined()
  })

  it('快照被拒按文字文档说：规则与段落的位置，不提表格', () => {
    expect(docChrome.snapshotProblem({ rule: 'structure' })).toBe('文字文档内容的格式不正确')
    expect(docChrome.snapshotProblem(undefined)).toBe('文字文档内容的格式不正确')
    expect(docChrome.snapshotProblem({ rule: 'link-address', linkLocations: [{ kind: 'paragraph', paragraph: 0 }, { kind: 'document' }] })).toBe('文字文档里有不能保存的链接。请检查：第 1 段；文档中的其他位置')
  })

  it('按类型的说法（容量、重新打开失败、资源名等）是文字文档的那一份', () => {
    expect(docChrome.wording).toBe(editorMessages.typeWording.doc)
  })
})
