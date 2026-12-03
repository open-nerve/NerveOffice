// 两份 kit 合成一份（M6-P2 S4 spec §2.4）：装配表取并集、同一类型出现两次抛错；加载失败的判别取或；测试构建的 testHooks 至多一份给出。
// 页面自检的挂接（S10 spec §2.1）按地址里的场景认领：两份都给时同时问两份，只有一份认领用它，都认领同一个场景抛错，都不认领没有挂接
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

  it('两份都给了 testHooks：抛错（只能有一份）', () => {
    expect(() => mergeEditorPageKits(firstKit({ testHooks: hooks }), secondKit({ testHooks: hooks }))).toThrow('testHooks')
  })
})

describe('页面自检的挂接按场景认领（M6-P2 S10 spec §2.1）', () => {
  const firstWatch: SelftestWatch = () => {}
  const secondWatch: SelftestWatch = () => {}
  /** 认得 names 里的场景时交回 watch 的加载器，记下被问过的场景 */
  function claiming(names: readonly string[], watch: SelftestWatch) {
    const asked: string[] = []
    const loader = async (scenario: string): Promise<SelftestWatch | undefined> => {
      asked.push(scenario)
      return names.includes(scenario) ? watch : undefined
    }
    return { loader, asked }
  }

  it('两份都给：同时问两份，认领的那一份交回它的挂接；都不认领时没有挂接', async () => {
    const first = claiming(['read-only'], firstWatch)
    const second = claiming(['doc-format'], secondWatch)
    const merged = mergeEditorPageKits(firstKit({ selftest: first.loader }), secondKit({ selftest: second.loader }))
    await expect(merged.selftest?.('read-only')).resolves.toBe(firstWatch)
    await expect(merged.selftest?.('doc-format')).resolves.toBe(secondWatch)
    await expect(merged.selftest?.('没有这个场景')).resolves.toBeUndefined()
    expect(first.asked).toEqual(['read-only', 'doc-format', '没有这个场景'])
    expect(second.asked).toEqual(['read-only', 'doc-format', '没有这个场景'])
  })

  it('两份都认领同一个场景：抛错（组装的错误，不静默取其中一份），说明是哪个场景', async () => {
    const merged = mergeEditorPageKits(firstKit({ selftest: claiming(['read-only'], firstWatch).loader }), secondKit({ selftest: claiming(['read-only'], secondWatch).loader }))
    await expect(merged.selftest?.('read-only')).rejects.toThrow('read-only')
  })

  it('一份引入挂接失败：照样失败（不当作没有认领）', async () => {
    const failing = async (): Promise<SelftestWatch | undefined> => {
      throw new Error('分块没有引入')
    }
    const merged = mergeEditorPageKits(firstKit({ selftest: failing }), secondKit({ selftest: claiming(['doc-format'], secondWatch).loader }))
    await expect(merged.selftest?.('doc-format')).rejects.toThrow('分块没有引入')
  })
})
