// 文字文档的启动装配（kit，M6-P2 S4 spec §5）：装配表只有文字文档，选中时才引入文字文档分块的根；编辑器的加载失败只认适配层的
// DocEditorLoadError；没有测试钩子的加载器（自动保存的控制与交接日志与类型无关，在表格的 kit 里，合并时至多一份）。
// M6-P2 S10（spec §2.1）：页面自检的加载器只在测试构建里引入文字文档的挂接，把地址里的场景交给它认领（名单由 selftest-hook.test.ts 核对）。
// 两份 kit 合成之后交给编辑器页的启动由组合处的测试（entries/editor/editor-kit.test.ts）核对
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DocEditorLoadError, SheetEditorLoadError } from '../../editor/load-errors.ts'
import { clientFormatOf } from '../../shared/api/client-format.ts'
import { docEditorPageKit } from './start.ts'

/** 分块的根被引入（求值）的记录 */
const imported: string[] = []

/** 文字文档的挂接认领的场景交回的挂接（假的） */
const watch = vi.fn()

/** 挂接的认领：认得的场景交回 watch，别的交回 undefined */
const watchOf = vi.fn((scenario: string) => scenario === 'doc-format' ? watch : undefined)

afterEach(() => {
  vi.doUnmock('./assembly.ts')
  vi.doUnmock('./selftest-hook.ts')
  vi.unstubAllEnvs()
  vi.clearAllMocks()
  imported.splice(0)
})

/** 登记假的挂接模块：引入了没有，按工厂有没有被调用看 */
function mockSelftestHook(): void {
  vi.doMock('./selftest-hook.ts', () => {
    imported.push('selftest-hook')
    return { docSelftestWatchOf: watchOf }
  })
}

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

  it('没有测试钩子的加载器：自动保存的控制与交接日志由表格的 kit 给出（合并 kit 时至多一份）', () => {
    expect(docEditorPageKit.testHooks).toBeUndefined()
  })

  it('页面自检的加载器只在测试构建里引入挂接：别的构建里交回 undefined，挂接不引入（M6-P2 S10 spec §2.1）', async () => {
    mockSelftestHook()
    expect(import.meta.env.MODE).not.toBe('e2e')
    await expect(docEditorPageKit.selftest?.('doc-format')).resolves.toBeUndefined()
    expect(imported).toEqual([])
    expect(watchOf).not.toHaveBeenCalled()
  })

  it('测试构建里：页面自检的加载器把场景交给文字文档的挂接认领，认领了交回挂接，不认领交回 undefined', async () => {
    mockSelftestHook()
    vi.stubEnv('MODE', 'e2e')
    await expect(docEditorPageKit.selftest?.('doc-format')).resolves.toBe(watch)
    expect(imported).toEqual(['selftest-hook'])
    await expect(docEditorPageKit.selftest?.('read-only')).resolves.toBeUndefined()
    expect(watchOf.mock.calls).toEqual([['doc-format'], ['read-only']])
    expect(watch).not.toHaveBeenCalled()
  })
})
