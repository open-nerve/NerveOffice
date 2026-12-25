// 实际 SDK 的“插入表格”操作（docs-ui 1.0.1 的 DocCreateTableOperation；平台补丁 patches/@univerjs__docs-ui@1.0.1.patch，散列在
// patches/univer-native-focus.json；M6-P3 S4 spec §3.2、§3.4）：
// - UR-047：段落把手的“在下方插入 → 插入表格”经它打开对话框。段落菜单设下的插入位置原来一直留在 docs 的 DocContentInsertService 里：
//   点“取消”之后，下一条不带位置的命令（段落样式、插入列表等）取走它，改到了别处（S4 的诊断）。补丁在打开对话框之前取走这份文档的插入位置，
//   “确定”时在建表格的命令之前放回，“取消”或关掉时丢掉；
// - UR-049：段落把手那条路打开对话框时焦点不在文档里（菜单收起时焦点落到 body），对话框关上之后无处可还（S4 的诊断）。补丁在打开之前
//   先请布局服务把焦点放回这份文档（同功能区的 ToolbarItem 执行命令之前的 layoutService.focus()）。
// 确认框、命令服务、布局服务、语言服务与文档实例是替身；插入位置的服务用 @univerjs/docs 的真实类
import type { IAccessor } from '@univerjs/core'
import { ICommandService, IConfirmService, IUniverInstanceService, LocaleService, UniverInstanceType } from '@univerjs/core'
import { DocContentInsertService } from '@univerjs/docs'
import { CreateDocTableCommand, DocCreateTableOperation } from '@univerjs/docs-ui'
import { ILayoutService } from '@univerjs/ui'
import { describe, expect, it, vi } from 'vitest'

const UNIT = 'doc-1'

/** 确认框收到的回调 */
interface TableDialog {
  readonly id: string
  readonly onConfirm: () => void
  readonly onClose: () => void
}

/** 建表格的命令执行时：参数，以及那一刻这份文档的插入位置（命令照旧取走） */
interface Executed {
  readonly id: string
  readonly params: unknown
  readonly insertRange: unknown
}

function scene(options: { readonly withInsertService?: boolean } = {}) {
  const insert = new DocContentInsertService()
  /** 布局服务的聚焦与确认框的打开按先后记下 */
  const steps: string[] = []
  const executed: Executed[] = []
  let dialog: TableDialog | undefined
  const confirm = {
    open: vi.fn((params: TableDialog) => {
      steps.push('open')
      dialog = params
      return { dispose: () => {} }
    }),
    close: vi.fn(),
  }
  const commands = {
    executeCommand: vi.fn(async (id: string, params: unknown) => {
      executed.push({ id, params, insertRange: insert.consumeInsertRange(UNIT) })
      return true
    }),
  }
  const layout = {
    focus: vi.fn((unitId?: string) => {
      steps.push(`focus ${unitId}`)
    }),
  }
  const doc = { getUnitId: () => UNIT }
  const instances = { getCurrentUnitOfType: (type: UniverInstanceType) => type === UniverInstanceType.UNIVER_DOC ? doc : null }
  const services = new Map<unknown, unknown>([
    [LocaleService, { t: (key: string) => key }],
    [IConfirmService, confirm],
    [ICommandService, commands],
    [ILayoutService, layout],
    [IUniverInstanceService, instances],
  ])
  if (options.withInsertService !== false)
    services.set(DocContentInsertService, insert)
  const accessor = {
    get: (token: unknown) => {
      if (!services.has(token))
        throw new Error(`替身里没有 ${String(token)}`)
      return services.get(token)
    },
    has: (token: unknown) => services.has(token),
  } as unknown as IAccessor
  return {
    insert,
    steps,
    executed,
    confirm,
    /** 执行“插入表格”的操作：对话框打开之后返回 */
    open: async (): Promise<unknown> => DocCreateTableOperation.handler(accessor),
    dialog: (): TableDialog => {
      if (dialog === undefined)
        throw new Error('对话框没有打开')
      return dialog
    },
  }
}

const BELOW_HOVERED = { unitId: UNIT, startOffset: 12, endOffset: 12, segmentId: '' }

describe('实际 SDK 的“插入表格”操作：对话框打开时取走插入位置，确定时交还，取消时丢掉（UR-047）', () => {
  it('段落菜单设下了插入位置：打开对话框之后服务里已经没有', async () => {
    const s = scene()
    s.insert.setInsertRange(BELOW_HOVERED)
    await expect(s.open()).resolves.toBe(true)
    expect(s.insert.consumeInsertRange(UNIT)).toBeNull()
  })

  it('点“取消”（或关掉）：插入位置丢掉，不留给之后的命令', async () => {
    const s = scene()
    s.insert.setInsertRange(BELOW_HOVERED)
    await s.open()
    s.dialog().onClose()
    expect(s.confirm.close).toHaveBeenCalledExactlyOnceWith(s.dialog().id)
    expect(s.insert.consumeInsertRange(UNIT)).toBeNull()
    expect(s.executed).toEqual([])
  })

  it('点“确定”：建表格的命令执行时插入位置已放回（命令照旧取走，表格插在段落菜单指的位置；回归）', async () => {
    const s = scene()
    s.insert.setInsertRange(BELOW_HOVERED)
    await s.open()
    s.dialog().onConfirm()
    expect(s.executed).toEqual([{ id: CreateDocTableCommand.id, params: { rowCount: 3, colCount: 5 }, insertRange: BELOW_HOVERED }])
    expect(s.confirm.close).toHaveBeenCalledExactlyOnceWith(s.dialog().id)
    expect(s.insert.consumeInsertRange(UNIT)).toBeNull()
  })

  it('没有插入位置（功能区、`/` 菜单打开的）：确定照旧执行建表格的命令（回归）', async () => {
    const s = scene()
    await s.open()
    s.dialog().onConfirm()
    expect(s.executed).toEqual([{ id: CreateDocTableCommand.id, params: { rowCount: 3, colCount: 5 }, insertRange: null }])
  })

  it('别的文档的插入位置：不取走、取消之后也不动（回归）', async () => {
    const s = scene()
    const other = { unitId: 'other', startOffset: 5, endOffset: 5, segmentId: '' }
    s.insert.setInsertRange(other)
    await s.open()
    s.dialog().onClose()
    expect(s.insert.consumeInsertRange('other')).toBe(other)
  })

  it('插入位置的服务不在：照旧打开对话框，确定照旧执行（回归）', async () => {
    const s = scene({ withInsertService: false })
    await expect(s.open()).resolves.toBe(true)
    s.dialog().onConfirm()
    expect(s.executed.map(item => item.id)).toEqual([CreateDocTableCommand.id])
  })
})

describe('实际 SDK 的“插入表格”操作：打开对话框之前先把焦点放回这份文档（UR-049）', () => {
  it('先请布局服务聚焦这份文档，再打开对话框', async () => {
    const s = scene()
    await s.open()
    expect(s.steps).toEqual([`focus ${UNIT}`, 'open'])
  })
})
