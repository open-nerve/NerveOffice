// 文字文档的启动装配（kit，M6-P2 S4 spec §5）：装配表只有文字文档，选中时才引入文字文档分块的根；编辑器的加载失败只认适配层的
// DocEditorLoadError；没有测试构建的加载器（测试钩子与页面自检在表格的 kit 里，合并时至多一份）。
// 两份 kit 合成之后交给编辑器页的启动由组合处的测试（entries/editor/editor-kit.test.ts）核对
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DocEditorLoadError, SheetEditorLoadError } from '../../editor/load-errors.ts'
import { clientFormatOf } from '../../shared/api/client-format.ts'
import { docEditorPageKit } from './start.ts'

/** 分块的根被引入（求值）的记录 */
const imported: string[] = []

afterEach(() => {
  vi.doUnmock('./assembly.ts')
  imported.splice(0)
})

describe('文字文档的启动装配（kit，M6-P2 S4 spec §5）', () => {
  it('装配表只有文字文档一项，档案是文字文档的', () => {
    expect(Object.keys(docEditorPageKit.assemblies)).toEqual(['doc'])
    expect(docEditorPageKit.assemblies.doc?.format).toEqual(clientFormatOf('doc'))
  })

  it('装配按需引入：选中时 load() 才引入文字文档分块的根（assembly.ts），交回它的组装', async () => {
    const assembleDocPage = vi.fn()
    vi.doMock('./assembly.ts', () => {
      imported.push('assembly')
      return { assembleDocPage }
    })
    expect(imported).toEqual([])
    expect(await docEditorPageKit.assemblies.doc?.load()).toBe(assembleDocPage)
    expect(imported).toEqual(['assembly'])
  })

  it('编辑器的加载失败只认适配层的 DocEditorLoadError（交给“页面开始离开之后不报”的上报）；表格的与别的错误不算', () => {
    expect(docEditorPageKit.isLoadFailure(new DocEditorLoadError('ready-timeout', '20 秒内没有渲染完成'))).toBe(true)
    expect(docEditorPageKit.isLoadFailure(new SheetEditorLoadError('worker-failed', '公式 Worker 没能启动'))).toBe(false)
    expect(docEditorPageKit.isLoadFailure(new TypeError('Importing a module script failed.'))).toBe(false)
    expect(docEditorPageKit.isLoadFailure(undefined)).toBe(false)
  })

  it('没有测试构建的加载器：测试钩子与页面自检由表格的 kit 给出（合并 kit 时至多一份；文字文档的页面自检在 S10）', () => {
    expect(docEditorPageKit.testHooks).toBeUndefined()
    expect(docEditorPageKit.selftest).toBeUndefined()
  })
})
