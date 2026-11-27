// 两份 kit 合成一份（M6-P2 S4 spec §2.4）：编辑器页的组合处把表格与文字文档各自的 kit 合起来交给 startEditorPage（经 start.tsx 转出）。
// - 装配表取并集；同一类型出现两次是组装的错误，抛错而不是静默取其中一项；
// - 编辑器的加载失败：两份的判别取或；
// - 测试构建的两个加载器（testHooks、selftest）在知道类型之前就装上，只能有一份：至多一份给出，两份都给时抛错。
// 合并之后的类型是两份的并集（交给使用方的成员、编辑模式视图里扩展的部分、图片操作的状态），页头与启动的约束不是 F 界，并集照样满足（P1 的设计）
import type { EditorPageAssemblies, ImageOperationState } from './editor-page.ts'
import type { EditorPageKit } from './start.tsx'
import { DOCUMENT_TYPES } from '@nerve-office/contracts'

/** 至多一份给出的加载器：两份都给时抛错 */
function onlyOne<Loader>(name: string, first: Loader | undefined, second: Loader | undefined): Loader | undefined {
  if (first !== undefined && second !== undefined)
    throw new Error(`两份 kit 都给了 ${name}：它在知道类型之前就装上，只能有一份`)
  return first ?? second
}

export function mergeEditorPageKits<
  FirstExtension extends object,
  FirstExtra extends object,
  FirstImage extends ImageOperationState,
  SecondExtension extends object,
  SecondExtra extends object,
  SecondImage extends ImageOperationState,
>(first: EditorPageKit<FirstExtension, FirstExtra, FirstImage>, second: EditorPageKit<SecondExtension, SecondExtra, SecondImage>): EditorPageKit<FirstExtension | SecondExtension, FirstExtra | SecondExtra, FirstImage | SecondImage> {
  const assemblies: EditorPageAssemblies<FirstExtension | SecondExtension, FirstExtra | SecondExtra, FirstImage | SecondImage> = {}
  for (const type of DOCUMENT_TYPES) {
    const mine = first.assemblies[type]
    const theirs = second.assemblies[type]
    if (mine !== undefined && theirs !== undefined)
      throw new Error(`两份 kit 的装配表里都有 ${type}：同一类型只能有一项装配`)
    const chosen = mine ?? theirs
    if (chosen !== undefined)
      assemblies[type] = chosen
  }
  const testHooks = onlyOne('testHooks', first.testHooks, second.testHooks)
  const selftest = onlyOne('selftest', first.selftest, second.selftest)
  return {
    assemblies,
    isLoadFailure: error => first.isLoadFailure(error) || second.isLoadFailure(error),
    ...(testHooks === undefined ? {} : { testHooks }),
    ...(selftest === undefined ? {} : { selftest }),
  }
}
