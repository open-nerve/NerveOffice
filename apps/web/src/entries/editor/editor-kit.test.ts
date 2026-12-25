// 编辑器页的组合（M6-P2 S4 spec §6、§7）：两类的轻 kit 合成一份交给编辑器页的启动——
// - 装配表是两类各一项，正好是本构建能打开的类型（合并之后的类型不保留键，类型齐全由这里在运行时核对），各项就是两份轻 kit 的那一项；
// - 编辑器的加载失败两类都认（交给“页面开始离开之后不报”的上报），别的错误不算；
// - 测试构建的测试钩子取表格的（文字文档的 kit 没有）；页面自检两份都给，合成之后按场景认领（M6-P2 S10 spec §2.1）：
//   测试构建里表格的场景交回表格的挂接，文字文档的交回文字文档的挂接，不认识的没有挂接。两类的名单互不重叠由两个挂接的测试按全部场景核对
//   （sheet-editor、doc-editor 的 selftest-hook.test.ts），这里按几个场景核对合成之后的接线。
// 合成的 kit 不用 as 就能交给 startEditorPage 由组合处的调用（mount.tsx）本身经类型检查核对；合并的规则由会话层的 page-kits.test.ts 核对
import { afterEach, describe, expect, it, vi } from 'vitest'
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

  it('测试钩子取表格的 kit 的（文字文档的 kit 没有）；页面自检两份都给，合成的加载器另是一个', () => {
    expect(docEditorPageKit.testHooks).toBeUndefined()
    expect(editorPageKit.testHooks).toBe(sheetEditorPageKit.testHooks)
    expect(sheetEditorPageKit.selftest).toBeTypeOf('function')
    expect(docEditorPageKit.selftest).toBeTypeOf('function')
    expect(editorPageKit.selftest).toBeTypeOf('function')
  })

  describe('测试构建里', () => {
    afterEach(() => {
      vi.unstubAllEnvs()
    })

    it('表格的场景与崩溃恢复交回表格的挂接，文字文档的交回文字文档的挂接（只有一类认领），不认识的没有挂接', async () => {
      vi.stubEnv('MODE', 'e2e')
      for (const scenario of ['read-only', 'enter-exit', 'composition', 'crash-recovery']) {
        const watch = await sheetEditorPageKit.selftest?.(scenario)
        expect(watch, scenario).toBeTypeOf('function')
        await expect(docEditorPageKit.selftest?.(scenario), scenario).resolves.toBeUndefined()
        await expect(editorPageKit.selftest?.(scenario), scenario).resolves.toBe(watch)
      }
      for (const scenario of ['doc-read-only', 'doc-format', 'doc-enter-exit', 'doc-composition', 'doc-slash', 'doc-paste']) {
        const watch = await docEditorPageKit.selftest?.(scenario)
        expect(watch, scenario).toBeTypeOf('function')
        await expect(sheetEditorPageKit.selftest?.(scenario), scenario).resolves.toBeUndefined()
        await expect(editorPageKit.selftest?.(scenario), scenario).resolves.toBe(watch)
      }
      await expect(editorPageKit.selftest?.('no-such-scenario')).resolves.toBeUndefined()
    })
  })
})
