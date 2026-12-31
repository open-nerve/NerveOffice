// 实际 SDK 里格式、对齐、列表这些菜单项的禁用（docs-ui 1.0.1 的 disableMenuWhenNoDocRange；UR-091，DEF-114，平台补丁
// patches/@univerjs__docs-ui@1.0.1.patch，散列在 patches/univer-native-focus.json）：原来只跟着选区服务的 textSelection$。它是不回放的
// Subject，订阅之后选区没有再变就什么也不发；“搜索功能”在有结果之前按禁用算，点一下正文再打开就列不出这些项。补丁在订阅时先按现在的选区算
// 一次，判断不变。同一个条件三十几项共用，这里用导出的“粗体”；选区服务、权限服务用真实的类，其余是替身
import type { IAccessor } from '@univerjs/core'
import { DocumentBlockRangeType, ICommandService, IPermissionService, IUniverInstanceService, PermissionService, UniverInstanceType } from '@univerjs/core'
import { DocSelectionManagerService } from '@univerjs/docs'
import { BoldMenuItemFactory } from '@univerjs/docs-ui'
import { of } from 'rxjs'
import { describe, expect, it, vi } from 'vitest'

vi.hoisted(() => {
  // jsdom 没有 Path2D：界面包在模块求值时可能创建它。这里不渲染
  globalThis.Path2D ??= class {} as unknown as typeof Path2D
})

const UNIT = 'doc-1'
const CARET = { startOffset: 5, endOffset: 5, collapsed: true, isActive: true, segmentId: '', segmentPage: -1 }

/** 一份文字文档，正文里 [20, 30] 是代码块 */
function scene() {
  const doc = { getUnitId: () => UNIT, getBody: () => ({ blockRanges: [{ blockType: DocumentBlockRangeType.CODE, startIndex: 20, endIndex: 30 }] }) }
  const instances = {
    getCurrentTypeOfUnit$: () => of(doc),
    getCurrentUnitOfType: (type: UniverInstanceType) => type === UniverInstanceType.UNIVER_DOC ? doc : null,
    focused$: of(UNIT),
    getFocusedUnit: () => doc,
    getUnitType: () => UniverInstanceType.UNIVER_DOC,
  }
  const selections = new DocSelectionManagerService({ executeCommand: vi.fn() } as never, instances as never)
  const services = new Map<unknown, unknown>([
    [DocSelectionManagerService, selections],
    [IUniverInstanceService, instances],
    [IPermissionService, new PermissionService()],
    [ICommandService, { onCommandExecuted: () => ({ dispose: () => {} }) }],
  ])
  const accessor = {
    get: (token: unknown) => {
      if (!services.has(token))
        throw new Error(`替身里没有 ${String(token)}`)
      return services.get(token)
    },
    has: (token: unknown) => services.has(token),
  } as unknown as IAccessor
  return {
    /** SDK 的选区渲染服务设下选区的那一条路：存下并经 textSelection$ 发出 */
    select: (textRanges: readonly object[], rectRanges: readonly object[] = []) => {
      selections.__replaceTextRangesWithNoRefresh({ textRanges, rectRanges, segmentId: '', segmentPage: -1, isEditing: false, style: {} } as never, { unitId: UNIT, subUnitId: UNIT })
    },
    /** 新建一次“粗体”并订阅它的禁用：交回收到的每一个值 */
    subscribe: (): unknown[] => {
      const values: unknown[] = []
      BoldMenuItemFactory(accessor).disabled$?.subscribe(value => values.push(value))
      return values
    },
  }
}

describe('实际 SDK 里格式一类的菜单项：订阅时先按现在的选区算一次禁用（UR-091）', () => {
  it('已有光标：订阅时立即得到可用', () => {
    const s = scene()
    s.select([CARET])
    expect(s.subscribe()).toEqual([false])
  })

  it('选中的是表格里的几格：订阅时立即得到可用', () => {
    const s = scene()
    s.select([], [{ ...CARET, endOffset: 12, collapsed: false }])
    expect(s.subscribe()).toEqual([false])
  })

  it('光标在代码块里、还没有选区：订阅时立即得到禁用（SDK 原有的判断）', () => {
    const s = scene()
    expect(s.subscribe()).toEqual([true])
    s.select([{ ...CARET, startOffset: 25, endOffset: 25 }])
    expect(s.subscribe()).toEqual([true])
  })

  it('之后选区变化照旧跟着变（回归）', () => {
    const s = scene()
    s.select([CARET])
    const values = s.subscribe()
    s.select([{ ...CARET, startOffset: 25, endOffset: 25 }])
    expect(values.at(-1)).toBe(true)
    s.select([CARET])
    expect(values.at(-1)).toBe(false)
  })
})
