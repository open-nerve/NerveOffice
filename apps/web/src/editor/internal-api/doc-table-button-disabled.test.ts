// 实际 SDK 的“表格”按钮的禁用（docs-ui 1.0.1 的 TableMenuFactory 的 disabled$；UR-046，平台补丁 patches/@univerjs__docs-ui@1.0.1.patch，
// 散列在 patches/univer-native-focus.json；M6-P3 S4 spec §3.1）：原来只跟着选区服务的 textSelection$。它是不回放的 Subject，按钮重新订阅时
// （功能区切换页签之后重新渲染）收不到当前的选区、什么也不发，按钮就显示为可用：光标在单元格里时点它，对话框照样打开，确定之后建表格的命令
// 什么也不做（S4 的诊断）。补丁在订阅时先按选区服务存着的当前选区（getSelectionInfo）算一次，判断不变。
// 工厂从导出的 DocsUIMenuSchema 里取（“插入”页签的 doc.menu.table），选区服务用 @univerjs/docs 的真实类，其余是替身
import type { IAccessor } from '@univerjs/core'
import type { Observable } from 'rxjs'
import { IUniverInstanceService, UniverInstanceType } from '@univerjs/core'
import { DocSelectionManagerService } from '@univerjs/docs'
import { DocsUIMenuSchema } from '@univerjs/docs-ui'
import { IRenderManagerService } from '@univerjs/engine-render'
import { of } from 'rxjs'
import { describe, expect, it, vi } from 'vitest'

const UNIT = 'doc-1'
const TABLE_MENU_ID = 'doc.menu.table'

type MenuItemFactory = (accessor: IAccessor) => { readonly disabled$?: Observable<boolean> }

/** 菜单结构里键为 id 的一项的 menuItemFactory（按层找；没有时为 undefined） */
function menuItemFactory(schema: unknown, id: string): MenuItemFactory | undefined {
  if (typeof schema !== 'object' || schema === null)
    return undefined
  for (const [key, value] of Object.entries(schema as Record<string, unknown>)) {
    if (key === id && typeof value === 'object' && value !== null && 'menuItemFactory' in value)
      return value.menuItemFactory as MenuItemFactory
    const found = menuItemFactory(value, id)
    if (found !== undefined)
      return found
  }
  return undefined
}

/** 正文里一行文字上的光标（节点路径不经过单元格） */
const IN_BODY = { startOffset: 5, endOffset: 5, collapsed: true, isActive: true, segmentId: '', segmentPage: -1, startNodePosition: { path: ['pages', 0, 'sections', 0, 'columns', 0, 'lines', 0, 'divides', 0, 'glyphGroup', 0] } }
/** 单元格里的光标（节点路径经过 cells） */
const IN_CELL = { startOffset: 20, endOffset: 20, collapsed: true, isActive: true, segmentId: '', segmentPage: -1, startNodePosition: { path: ['pages', 0, 'skeTables', 't1', 'rows', 0, 'cells', 0, 'sections', 0, 'columns', 0, 'lines', 0, 'divides', 0, 'glyphGroup', 0] } }
/** 正文里选中了一段（不折叠） */
const RANGE = { ...IN_BODY, endOffset: 9, collapsed: false }

/** 替身：一份文字文档（不在链接里）、渲染单元；选区服务是真实的类，构造时取到当前文档 */
function scene() {
  const doc = { getUnitId: () => UNIT }
  const instances = {
    getCurrentTypeOfUnit$: () => of(doc),
    getCurrentUnitOfType: (type: UniverInstanceType) => type === UniverInstanceType.UNIVER_DOC ? doc : null,
    focused$: of(UNIT),
    getUnitType: () => UniverInstanceType.UNIVER_DOC,
  }
  const selections = new DocSelectionManagerService({ executeCommand: vi.fn() } as never, instances as never)
  const skeleton = { getViewModel: () => ({ getCustomRangeRaw: () => undefined }) }
  const renders = { getRenderUnitById: () => ({ with: () => skeleton }) }
  const services = new Map<unknown, unknown>([[DocSelectionManagerService, selections], [IUniverInstanceService, instances], [IRenderManagerService, renders]])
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
    select: (range: object) => {
      selections.__replaceTextRangesWithNoRefresh({ textRanges: [range], rectRanges: [], segmentId: '', segmentPage: -1, isEditing: false, style: {} } as never, { unitId: UNIT, subUnitId: UNIT })
    },
    /** 新建一次“表格”按钮并订阅它的禁用：交回收到的每一个值 */
    subscribe: (): boolean[] => {
      const factory = menuItemFactory(DocsUIMenuSchema, TABLE_MENU_ID)
      expect(factory, 'DocsUIMenuSchema 里有“表格”菜单项').toBeDefined()
      const disabled$ = factory?.(accessor).disabled$
      expect(disabled$, '“表格”菜单项有 disabled$').toBeDefined()
      const values: boolean[] = []
      disabled$?.subscribe(value => values.push(value))
      return values
    },
  }
}

describe('实际 SDK 的“表格”按钮：订阅时先按当前选区算一次禁用（UR-046）', () => {
  it('已有的选区在单元格里：订阅时立即得到禁用（切换页签之后重新订阅，仍禁用）', () => {
    const s = scene()
    s.select(IN_CELL)
    expect(s.subscribe()).toEqual([true])
  })

  it('已有的选区是正文里的光标：订阅时立即得到可用', () => {
    const s = scene()
    s.select(IN_BODY)
    expect(s.subscribe()).toEqual([false])
  })

  it('已有的选区不折叠：订阅时立即得到禁用', () => {
    const s = scene()
    s.select(RANGE)
    expect(s.subscribe()).toEqual([true])
  })

  it('还没有选区：订阅时立即得到禁用（SDK 原有的判断）', () => {
    expect(scene().subscribe()).toEqual([true])
  })

  it('之后选区变化照旧跟着变（回归）', () => {
    const s = scene()
    s.select(IN_BODY)
    const values = s.subscribe()
    s.select(IN_CELL)
    expect(values.at(-1)).toBe(true)
    s.select(IN_BODY)
    expect(values.at(-1)).toBe(false)
  })
})
