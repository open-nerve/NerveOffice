// 编辑器页的组合（M6-P2 S4 spec §6、§7）：两类的轻 kit 合成一份交给编辑器页的启动——
// - 装配表是两类各一项，正好是本构建能打开的类型（合并之后的类型不保留键，类型齐全由这里在运行时核对），各项就是两份轻 kit 的那一项；
// - 编辑器的加载失败两类都认（交给“页面开始离开之后不报”的上报），别的错误不算；
// - 测试构建的两个加载器取表格的（文字文档的 kit 没有）。
// 合成的 kit 不用 as 就能交给 startEditorPage 由组合处的调用（mount.tsx）本身经类型检查核对；合并的规则由会话层的 page-kits.test.ts 核对
import { describe, expect, it } from 'vitest'
import { DocEditorLoadError, SheetEditorLoadError } from '../../editor/load-errors.ts'
import { docEditorPageKit } from '../../features/doc-editor/index.ts'
import { sheetEditorPageKit } from '../../features/sheet-editor/index.ts'
import { OPENABLE_DOCUMENT_TYPES } from '../../shared/api/client-format.ts'
import { editorPageKit } from './editor-kit.ts'

describe('编辑器页的组合：两类的轻 kit 合成一份（M6-P2 S4 spec §6）', () => {
  it('装配表正好是本构建能打开的类型，各项就是两份轻 kit 的那一项', () => {
    expect(Object.keys(editorPageKit.assemblies).sort()).toEqual([...OPENABLE_DOCUMENT_TYPES].sort())
    expect(editorPageKit.assemblies.sheet).toBe(sheetEditorPageKit.assemblies.sheet)
    expect(editorPageKit.assemblies.doc).toBe(docEditorPageKit.assemblies.doc)
  })

  it('编辑器的加载失败两类都认；别的错误不算', () => {
    expect(editorPageKit.isLoadFailure(new SheetEditorLoadError('worker-failed', '公式 Worker 没能启动'))).toBe(true)
    expect(editorPageKit.isLoadFailure(new DocEditorLoadError('ready-timeout', '20 秒内没有渲染完成'))).toBe(true)
    expect(editorPageKit.isLoadFailure(new TypeError('Importing a module script failed.'))).toBe(false)
    expect(editorPageKit.isLoadFailure(undefined)).toBe(false)
  })

  it('测试构建的两个加载器取表格的 kit 的（文字文档的 kit 没有）', () => {
    expect(docEditorPageKit.testHooks).toBeUndefined()
    expect(docEditorPageKit.selftest).toBeUndefined()
    expect(editorPageKit.testHooks).toBe(sheetEditorPageKit.testHooks)
    expect(editorPageKit.selftest).toBe(sheetEditorPageKit.selftest)
  })
})
