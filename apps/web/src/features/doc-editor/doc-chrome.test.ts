// 文字文档的页头插槽（M6-P2 S4 spec §5）：P2 的文字文档没有公式恢复、CSV 与图片操作，插槽都不挡、不加东西；快照被拒按文字文档说，
// 按类型的说法是文字文档的那一份。骨架怎样用插槽由 document-editor/editor-chrome.test.tsx 核对，文字文档的说法本身由 i18n 的测试核对
import type { EditorPageReady } from '../document-editor/index.test-support.ts'
import type { DocEditorPageView } from './doc-editor-page.ts'
import { describe, expect, it } from 'vitest'
import { editorMessages } from '../../shared/i18n/zh-cn/editor.ts'
import { docChrome } from './doc-chrome.ts'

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

describe('文字文档的页头插槽（M6-P2 S4 spec §5）', () => {
  it('不挡动作，没有读屏播报的第三件事实、页头行之后的工具行与图片状态之后的说明块', () => {
    expect(docChrome.blocksActions(VIEW)).toBe(false)
    expect(docChrome.announcement(VIEW)).toBeUndefined()
    expect(docChrome.toolbar(() => {})).toBeUndefined()
    expect(docChrome.notice(VIEW, () => VIEW)).toBeUndefined()
  })

  it('图片操作的提示文字是空的：P2 的文字文档编辑器不报图片操作（P4 接入图片输入时再给说法）', () => {
    expect(docChrome.imageOperation({ kind: 'failed', operation: 'paste', reason: 'permission', completed: 0, total: 1 })).toBe('')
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
