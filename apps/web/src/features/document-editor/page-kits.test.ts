// 两份 kit 合成一份（M6-P2 S4 spec §2.4）：装配表取并集、同一类型出现两次抛错；加载失败的判别取或；测试构建的两个加载器至多一份给出
import type { DocumentType } from '@nerve-office/contracts'
import type { EditorPageAssembly, ImageOperationState } from './editor-page.ts'
import type { EditorPageKit, InstalledTestHooks, SelftestWatch } from './start.tsx'
import { describe, expect, it } from 'vitest'
import { clientFormatOf } from '../../shared/api/client-format.ts'
import { mergeEditorPageKits } from './page-kits.ts'

/** 两类文档交给使用方的成员（类型上不同，合并之后取并集） */
interface FirstMembers {
  readonly first: true
}
interface SecondMembers {
  readonly second: true
}

class FirstFailure extends Error {}
class SecondFailure extends Error {}

function assemblyOf<Members extends object>(type: DocumentType): EditorPageAssembly<Members, object, ImageOperationState> {
  return {
    format: clientFormatOf(type),
    load: async () => {
      throw new Error(`用例里不引入 ${type} 的装配`)
    },
  }
}

const hooks = async (): Promise<((target: Window) => InstalledTestHooks) | undefined> => undefined
const selftest = async (): Promise<SelftestWatch | undefined> => undefined

function firstKit(loaders: Pick<EditorPageKit<FirstMembers, object, ImageOperationState>, 'testHooks' | 'selftest'> = {}): EditorPageKit<FirstMembers, object, ImageOperationState> {
  return { assemblies: { sheet: assemblyOf<FirstMembers>('sheet') }, isLoadFailure: error => error instanceof FirstFailure, ...loaders }
}

function secondKit(loaders: Pick<EditorPageKit<SecondMembers, object, ImageOperationState>, 'testHooks' | 'selftest'> = {}): EditorPageKit<SecondMembers, object, ImageOperationState> {
  return { assemblies: { doc: assemblyOf<SecondMembers>('doc') }, isLoadFailure: error => error instanceof SecondFailure, ...loaders }
}

describe('两份 kit 合成一份（M6-P2 S4 spec §2.4）', () => {
  it('装配表是两份的并集，各项就是原来的那一项', () => {
    const first = firstKit()
    const second = secondKit()
    const merged = mergeEditorPageKits(first, second)
    expect(Object.keys(merged.assemblies).sort()).toEqual(['doc', 'sheet'])
    expect(merged.assemblies.sheet).toBe(first.assemblies.sheet)
    expect(merged.assemblies.doc).toBe(second.assemblies.doc)
  })

  it('同一类型出现两次：抛错（组装的错误，不静默取其中一项）', () => {
    const second: EditorPageKit<SecondMembers, object, ImageOperationState> = { ...secondKit(), assemblies: { sheet: assemblyOf<SecondMembers>('sheet') } }
    expect(() => mergeEditorPageKits(firstKit(), second)).toThrow(/sheet/)
  })

  it('加载失败的判别取或：两份各自认的都算，别的错误不算', () => {
    const merged = mergeEditorPageKits(firstKit(), secondKit())
    expect(merged.isLoadFailure(new FirstFailure('表格的'))).toBe(true)
    expect(merged.isLoadFailure(new SecondFailure('文字文档的'))).toBe(true)
    expect(merged.isLoadFailure(new Error('别的'))).toBe(false)
    expect(merged.isLoadFailure(undefined)).toBe(false)
  })

  it('测试构建的两个加载器在知道类型之前就装上：只有一份给出时用它，都没有时没有', () => {
    const withLoaders = mergeEditorPageKits(firstKit({ testHooks: hooks, selftest }), secondKit())
    expect(withLoaders.testHooks).toBe(hooks)
    expect(withLoaders.selftest).toBe(selftest)
    const fromSecond = mergeEditorPageKits(firstKit(), secondKit({ testHooks: hooks }))
    expect(fromSecond.testHooks).toBe(hooks)
    expect(fromSecond.selftest).toBeUndefined()
    const without = mergeEditorPageKits(firstKit(), secondKit())
    expect(without).not.toHaveProperty('testHooks')
    expect(without).not.toHaveProperty('selftest')
  })

  it.each(['testHooks', 'selftest'] as const)('两份都给了 %s：抛错（只能有一份）', (loader) => {
    const loaders = loader === 'testHooks' ? { testHooks: hooks } : { selftest }
    expect(() => mergeEditorPageKits(firstKit(loaders), secondKit(loaders))).toThrow(loader)
  })
})
