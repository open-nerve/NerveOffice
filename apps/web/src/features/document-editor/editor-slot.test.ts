// 编辑器槽位：同一个容器里至多一个编辑器、至多一次创建在途（审查 A1）；视图状态交给下一个；接上之后随编辑器的生命周期。
// 销毁可能要等（例如表格在主线程公式模式下先停下正在算的一轮，M3-P4 设计 §3.14）：旧的销毁完才新建，同一个容器里不同时有两个实例。
// M6-P1 S7：槽位按编辑器的类型泛型化，假件只实现槽位要求的几样（SlotEditor，M6-P2 S11 起多了单元格编辑开着没有）；创建的选项用中性的一组，核对槽位原样交给工厂
// （表格的选项与"重算只在为真时带上"在 sheet-editor/sheet-editor-slot.ts，由 edit-mode 的用例核对）。
import type { EditorAccess, SlotEditor } from './editor-slot.ts'
import { describe, expect, it, vi } from 'vitest'
import { settle } from '../../shared/outbox/fake-lease-clock.test-support.ts'
import { createEditorSlot } from './editor-slot.ts'

/** 假件的视图状态：第几个编辑器给出的（销毁之后取不到） */
interface TestView { readonly index: number }

/** 假件的生命周期阶段（与表格编辑器的两段同名，槽位不认具体的取值） */
type TestStage = 'rendered' | 'steady'

/** 只实现槽位要求的五样 */
type TestEditor = SlotEditor<TestView | undefined, TestStage>

/** 创建的选项：中性的两项 */
interface TestOptions {
  readonly mode?: 'primary' | 'fallback'
  readonly fresh?: true
}

interface FakeEditor {
  readonly editor: TestEditor
  readonly access: EditorAccess
  readonly snapshot: string
  readonly viewState: TestView | undefined
  /** dispose 被调用了 */
  disposed: boolean
  /** 真正销毁完了（holdDispose 时要等 finishDispose） */
  gone: boolean
  enter: (stage: TestStage) => void
  /** 之后的 dispose 要等 finishDispose 才销毁完（主线程模式下等正在算的一轮停下） */
  holdDispose: () => void
  finishDispose: () => void
  /** 编辑器的视图变了（例如页面改了版面、视口把滚动夹小）：之后 viewState 交回它 */
  moveTo: (view: TestView) => void
  /** viewState 被调用的次数 */
  viewReads: () => number
  /** 单元格编辑开着（表格：键入了、还没按回车）：isCellEditing 交回它 */
  cellEditing: boolean
}

/** 第 n 个编辑器给出的视图状态 */
function viewStateOf(index: number): TestView {
  return { index }
}

/**
 * 由测试决定何时建好、建成什么样的工厂：每次创建排一个"闸"，release 放行、fail 让它失败；记下同时在建的个数，
 * 以及开始新建的那一刻还没销毁完的编辑器（应当一直是 0）
 */
function fakeFactory() {
  const created: FakeEditor[] = []
  const gates: { release: () => void, fail: (error: unknown) => void }[] = []
  let building = 0
  let mostBuilding = 0
  const aliveAtCreate: number[] = []
  /** 第几次创建出的编辑器一开始就让销毁要等 */
  const heldFromStart = new Set<number>()
  const createEditor = vi.fn(async (options: { readonly snapshot: string, readonly access: EditorAccess, readonly viewState?: TestView | undefined } & TestOptions): Promise<TestEditor> => {
    aliveAtCreate.push(created.filter(fake => fake.disposed && !fake.gone).length)
    building += 1
    mostBuilding = Math.max(mostBuilding, building)
    try {
      await new Promise<void>((resolve, reject) => {
        gates.push({ release: resolve, fail: reject })
      })
    }
    finally {
      building -= 1
    }
    const index = created.length
    let stage: TestStage = 'rendered'
    const listeners = new Set<(stage: TestStage) => void>()
    let held = heldFromStart.has(index)
    let finish: () => void = () => {}
    let view = viewStateOf(index)
    let reads = 0
    const fake: FakeEditor = {
      access: options.access,
      snapshot: options.snapshot,
      viewState: options.viewState,
      disposed: false,
      gone: false,
      enter: (next) => {
        stage = next
        listeners.forEach(listener => listener(next))
      },
      holdDispose: () => {
        held = true
      },
      finishDispose: () => finish(),
      moveTo: (next) => {
        view = next
      },
      viewReads: () => reads,
      cellEditing: false,
      editor: {
        isCellEditing: () => fake.cellEditing,
        lifecycle: () => stage,
        onLifecycle: (listener) => {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
        viewState: () => {
          reads += 1
          return fake.disposed ? undefined : view
        },
        dispose: async () => {
          fake.disposed = true
          if (held) {
            await new Promise<void>((resolve) => {
              finish = resolve
            })
          }
          fake.gone = true
        },
      },
    }
    created.push(fake)
    return fake.editor
  })
  return {
    createEditor,
    created,
    /** 第 n 次创建（从 0 数）放行或失败 */
    gate: (index: number) => {
      const gate = gates[index]
      if (gate === undefined)
        throw new Error(`第 ${index} 次创建还没开始`)
      return gate
    },
    /** 同时在建的最多个数 */
    mostBuilding: () => mostBuilding,
    /** 每次开始新建的那一刻，已经开始销毁、还没销毁完的编辑器个数 */
    aliveAtCreate: () => [...aliveAtCreate],
    /** 第 n 次创建（从 0 数）出的编辑器，销毁要等它的 finishDispose */
    holdDisposeOf: (index: number) => {
      heldFromStart.add(index)
    },
  }
}

function setup() {
  const factory = fakeFactory()
  const onChange = vi.fn()
  const reportError = vi.fn()
  const slot = createEditorSlot<TestEditor, TestView | undefined, TestStage, TestOptions>({ createEditor: factory.createEditor, defaultOptions: {}, onChange, reportError })
  return { slot, factory, onChange, reportError }
}

/** 换一次并接上：交回接上的编辑器 */
async function replaced(context: ReturnType<typeof setup>, access: EditorAccess, snapshot: string): Promise<FakeEditor> {
  const replacing = context.slot.replace(access, snapshot)
  await settle()
  context.factory.gate(context.factory.createEditor.mock.calls.length - 1).release()
  const created = await replacing
  if (created === undefined)
    throw new Error('没有建好')
  context.slot.attach(created)
  const fake = context.factory.created.at(-1)
  if (fake === undefined)
    throw new Error('没有建好')
  return fake
}

describe('编辑器槽位（审查 A1）', () => {
  it('创建的选项几项一起原样交给工厂（表格的公式模式与强制重算就是这样交出去的）', async () => {
    const context = setup()
    const replacing = context.slot.replace('edit', 'A', { mode: 'fallback', fresh: true })
    await settle()
    context.factory.gate(0).release()
    const created = await replacing
    expect(context.factory.createEditor).toHaveBeenCalledExactlyOnceWith({ snapshot: 'A', access: 'edit', viewState: undefined, mode: 'fallback', fresh: true })
    context.slot.discard(created!)
  })

  it('只丢弃待接纳结果；下一次创建等待其异步销毁并保留原视图', async () => {
    const context = setup()
    await replaced(context, 'read', '原内容')
    const replacing = context.slot.replace('edit', '重建内容')
    await settle()
    context.factory.gate(1).release()
    const created = await replacing
    expect(created).toBeDefined()
    const rejected = context.factory.created[1]!
    rejected.holdDispose()
    context.slot.discard(created!)
    expect([rejected.disposed, rejected.gone]).toEqual([true, false])
    expect([context.slot.surface(), context.slot.editor()]).toEqual(['none', undefined])
    const retrying = context.slot.replace('edit', '保留的内容')
    context.slot.discard(created!)
    await settle()
    expect(context.factory.createEditor).toHaveBeenCalledTimes(2)
    expect(context.slot.surface()).toBe('creating')
    rejected.finishDispose()
    await settle()
    context.factory.gate(2).release()
    const retried = await retrying
    expect(retried).toBeDefined()
    context.slot.attach(retried!)
    expect(context.factory.created[2]!.viewState).toEqual(viewStateOf(0))
    expect(context.factory.aliveAtCreate()).toEqual([0, 0, 0])
    context.slot.clear()
  })

  it('丢弃已接纳或旧结果不影响后来创建的实例或 ticket', async () => {
    const context = setup()
    const old = await replaced(context, 'read', 'A')
    context.slot.discard(old.editor)
    expect(old.disposed).toBe(false)
    expect(context.slot.editor()).toBe(old.editor)
    const replacing = context.slot.replace('edit', 'B')
    await settle()
    context.slot.discard(old.editor)
    context.factory.gate(1).release()
    const created = await replacing
    expect(created).toBeDefined()
    context.slot.discard(old.editor)
    expect(context.factory.created[1]!.disposed).toBe(false)
    context.slot.attach(created!)
    context.slot.discard(created!)
    expect(context.slot.editor()).toBe(created)
    expect(context.factory.created[1]!.disposed).toBe(false)
    context.slot.clear()
  })

  it('换编辑器：新建期间是 creating（还没有接上的编辑器）；建好交回、接上之后随它的生命周期；再换时先取出视图状态、销毁旧的', async () => {
    const context = setup()
    expect([context.slot.surface(), context.slot.editor()]).toEqual(['none', undefined])
    const replacing = context.slot.replace('read', 'A')
    expect(context.slot.surface()).toBe('creating')
    await settle()
    context.factory.gate(0).release()
    const created = await replacing
    // 交回了、还没接上：仍是 creating（页面的屏障挂着），调用方先建好要的东西再接上
    expect([context.slot.surface(), context.slot.editor()]).toEqual(['creating', undefined])
    context.slot.attach(created as TestEditor)
    expect([context.slot.surface(), context.slot.editor()]).toEqual(['rendered', created])
    const first = context.factory.created[0] as FakeEditor
    first.enter('steady')
    expect(context.slot.surface()).toBe('steady')

    const second = await replaced(context, 'edit', 'B')
    expect(first.disposed).toBe(true)
    expect([second.access, second.snapshot, second.viewState]).toEqual(['edit', 'B', viewStateOf(0)])
    // 旧的编辑器的生命周期不再改 surface
    first.enter('rendered')
    expect(context.slot.surface()).toBe('rendered')
    second.enter('steady')
    expect(context.slot.surface()).toBe('steady')
    expect(context.onChange).toHaveBeenCalled()
  })

  it('创建的选项（例如表格的强制全量重算，M3-P4 设计 §3.5）：replace 给的交给工厂；不给时不多任何一项', async () => {
    const context = setup()
    await replaced(context, 'read', 'A')
    const recalculating = context.slot.replace('edit', 'B', { fresh: true })
    await settle()
    context.factory.gate(1).release()
    await recalculating
    expect(context.factory.createEditor.mock.calls.map(call => call[0])).toEqual([
      { snapshot: 'A', access: 'read', viewState: undefined },
      { snapshot: 'B', access: 'edit', viewState: viewStateOf(0), fresh: true },
    ])
    expect(Object.keys(context.factory.createEditor.mock.calls[0]?.[0] ?? {}).sort()).toEqual(['access', 'snapshot', 'viewState'])
  })

  it('单飞：上一次创建还在途时再换，先等它结束、销毁它的结果（它交回 undefined），再建新的——同一时刻至多一次创建、至多一个编辑器', async () => {
    const context = setup()
    const reader = await replaced(context, 'read', 'A')
    const refreshing = context.slot.replace('read', 'B')
    await settle()
    const entering = context.slot.replace('edit', 'A')
    await settle()
    // 第二次还没开始建：等第一次
    expect(context.factory.createEditor).toHaveBeenCalledTimes(2)
    context.factory.gate(1).release()
    expect(await refreshing).toBeUndefined()
    await settle()
    expect(context.factory.createEditor).toHaveBeenCalledTimes(3)
    context.factory.gate(2).release()
    const writer = await entering
    expect(writer).toBeDefined()
    context.slot.attach(writer as TestEditor)
    expect(context.factory.mostBuilding()).toBe(1)
    expect(context.factory.created.map(fake => [fake.access, fake.disposed])).toEqual([['read', true], ['read', true], ['edit', false]])
    // 被取代的那次没有接上过：视图状态照旧是最初那个编辑器的
    expect(context.factory.created[2]?.viewState).toEqual(viewStateOf(0))
    expect(reader.disposed).toBe(true)
    expect(context.slot.editor()).toBe(writer)
  })

  it('等着的不止一次：只有最后一次真的新建，中间的直接交回 undefined', async () => {
    const context = setup()
    const first = context.slot.replace('read', 'A')
    await settle()
    const second = context.slot.replace('read', 'B')
    const third = context.slot.replace('edit', 'C')
    context.factory.gate(0).release()
    expect(await first).toBeUndefined()
    expect(await second).toBeUndefined()
    await settle()
    context.factory.gate(1).release()
    expect(await third).toBeDefined()
    expect(context.factory.createEditor.mock.calls.map(call => call[0].snapshot)).toEqual(['A', 'C'])
    expect(context.factory.mostBuilding()).toBe(1)
  })

  it('交回之后、接上之前又换了：交回的那个由槽位销毁，再接上它什么也不做', async () => {
    const context = setup()
    const replacing = context.slot.replace('read', 'A')
    await settle()
    context.factory.gate(0).release()
    const stale = await replacing as TestEditor
    const next = context.slot.replace('read', 'B')
    await settle()
    expect(context.factory.created[0]?.disposed).toBe(true)
    context.slot.attach(stale)
    expect([context.slot.surface(), context.slot.editor()]).toEqual(['creating', undefined])
    context.factory.gate(1).release()
    context.slot.attach(await next as TestEditor)
    expect(context.slot.surface()).toBe('rendered')
  })

  it('新建失败：上报，surface 为 none、没有编辑器，交回 undefined；下一次照样恢复失败之前那个编辑器的视图状态', async () => {
    const context = setup()
    const reader = await replaced(context, 'read', 'A')
    const failing = context.slot.replace('edit', 'A')
    await settle()
    const error = new Error('Worker 起不来')
    context.factory.gate(1).fail(error)
    expect(await failing).toBeUndefined()
    expect(context.reportError).toHaveBeenCalledExactlyOnceWith(error)
    expect([context.slot.surface(), context.slot.editor()]).toEqual(['none', undefined])
    expect(reader.disposed).toBe(true)
    const fallback = await replaced(context, 'read', 'A')
    expect(fallback.viewState).toEqual(viewStateOf(0))
  })

  it('被取代的那次创建失败：不上报（没有人再关心它），不改 surface', async () => {
    const context = setup()
    const first = context.slot.replace('read', 'A')
    await settle()
    const second = context.slot.replace('read', 'B')
    context.factory.gate(0).fail(new Error('超时'))
    expect(await first).toBeUndefined()
    await settle()
    expect(context.reportError).not.toHaveBeenCalled()
    expect(context.slot.surface()).toBe('creating')
    context.factory.gate(1).release()
    expect(await second).toBeDefined()
  })

  it('清空（读不到了、页面卸载）：销毁现在的编辑器，在途的创建建好之后随即销毁，surface 为 none', async () => {
    const context = setup()
    const reader = await replaced(context, 'read', 'A')
    context.slot.clear()
    expect(reader.disposed).toBe(true)
    expect([context.slot.surface(), context.slot.editor()]).toEqual(['none', undefined])
    const replacing = context.slot.replace('read', 'B')
    await settle()
    context.slot.clear()
    context.factory.gate(1).release()
    expect(await replacing).toBeUndefined()
    expect(context.factory.created[1]?.disposed).toBe(true)
    expect(context.slot.surface()).toBe('none')
  })
})

describe('销毁要等时（M3-P4 设计 §3.14：主线程模式下先停下正在算的一轮）', () => {
  it('换编辑器：旧的销毁完才新建，等的期间 surface 已是 creating；同一个容器里不同时有两个实例', async () => {
    const context = setup()
    const reader = await replaced(context, 'read', 'A')
    reader.holdDispose()
    const entering = context.slot.replace('edit', 'A')
    expect(context.slot.surface()).toBe('creating')
    await settle()
    // 旧的还在销毁：没有开始新建
    expect(reader.disposed).toBe(true)
    expect(context.factory.createEditor).toHaveBeenCalledTimes(1)
    reader.finishDispose()
    await settle()
    expect(context.factory.createEditor).toHaveBeenCalledTimes(2)
    context.factory.gate(1).release()
    expect(await entering).toBeDefined()
    expect(context.factory.aliveAtCreate()).toEqual([0, 0])
  })

  it('等旧的销毁的期间又换了一次：这一次不建了（交回 undefined），最后一次在旧的销毁完之后才建', async () => {
    const context = setup()
    const reader = await replaced(context, 'read', 'A')
    reader.holdDispose()
    const first = context.slot.replace('edit', 'A')
    await settle()
    const second = context.slot.replace('read', 'B')
    await settle()
    expect(context.factory.createEditor).toHaveBeenCalledTimes(1)
    reader.finishDispose()
    expect(await first).toBeUndefined()
    await settle()
    expect(context.factory.createEditor).toHaveBeenCalledTimes(2)
    context.factory.gate(1).release()
    expect(await second).toBeDefined()
    expect(context.factory.createEditor.mock.calls.map(call => call[0].snapshot)).toEqual(['A', 'B'])
    expect(context.factory.aliveAtCreate()).toEqual([0, 0])
  })

  it('被取代的那次创建建好之后由槽位销毁：它销毁完之前不新建', async () => {
    const context = setup()
    context.factory.holdDisposeOf(0)
    const first = context.slot.replace('read', 'A')
    await settle()
    const second = context.slot.replace('read', 'B')
    context.factory.gate(0).release()
    expect(await first).toBeUndefined()
    await settle()
    // 第一次建好时已被取代：槽位开始销毁它，它还没销毁完，第二次还没开始建
    const stale = context.factory.created[0] as FakeEditor
    expect([stale.disposed, stale.gone]).toEqual([true, false])
    expect(context.factory.createEditor).toHaveBeenCalledTimes(1)
    stale.finishDispose()
    await settle()
    expect(context.factory.createEditor).toHaveBeenCalledTimes(2)
    context.factory.gate(1).release()
    expect(await second).toBeDefined()
    expect(context.factory.aliveAtCreate()).toEqual([0, 0])
  })

  it('先取后放（审查 B2）：交回了、还没接上的编辑器（可编辑的自检失败）销毁要等时，以只读重建要等它销毁完', async () => {
    const context = setup()
    context.factory.holdDisposeOf(0)
    const entering = context.slot.replace('edit', 'A')
    await settle()
    context.factory.gate(0).release()
    expect(await entering).toBeDefined()
    // 自检失败：不接上它，直接以只读重建（edit-mode.ts 的 backToReading）
    const reading = context.slot.replace('read', 'A')
    await settle()
    const handedOut = context.factory.created[0] as FakeEditor
    expect([handedOut.disposed, handedOut.gone]).toEqual([true, false])
    expect(context.factory.createEditor).toHaveBeenCalledTimes(1)
    handedOut.finishDispose()
    await settle()
    expect(context.factory.createEditor).toHaveBeenCalledTimes(2)
    context.factory.gate(1).release()
    expect(await reading).toBeDefined()
    expect(context.factory.aliveAtCreate()).toEqual([0, 0])
  })

  it('清空之后的销毁还没完：之后的换编辑器等它销毁完再建', async () => {
    const context = setup()
    const reader = await replaced(context, 'read', 'A')
    reader.holdDispose()
    context.slot.clear()
    expect([context.slot.surface(), context.slot.editor()]).toEqual(['none', undefined])
    const replacing = context.slot.replace('read', 'B')
    await settle()
    expect(context.factory.createEditor).toHaveBeenCalledTimes(1)
    reader.finishDispose()
    await settle()
    context.factory.gate(1).release()
    expect(await replacing).toBeDefined()
    expect(context.factory.aliveAtCreate()).toEqual([0, 0])
  })
})

describe('开始切换时留住视图状态（M6-P2 S5，需求方 2026-12-02 定）', () => {
  it('留住之后再换编辑器：交给下一个的是留住时的那一份，不再现取；之后视图变了（例如页面改了版面、视口把滚动夹小）也不影响', async () => {
    const context = setup()
    const reader = await replaced(context, 'read', 'A')
    context.slot.holdViewState()
    const reads = reader.viewReads()
    reader.moveTo({ index: 99 })
    const writer = await replaced(context, 'edit', 'B')
    expect(writer.viewState).toEqual(viewStateOf(0))
    expect(reader.viewReads()).toBe(reads)
  })

  it('作废之后再换：照常现取', async () => {
    const context = setup()
    const reader = await replaced(context, 'read', 'A')
    context.slot.holdViewState()
    reader.moveTo({ index: 99 })
    context.slot.dropHeldViewState()
    const writer = await replaced(context, 'edit', 'B')
    expect(writer.viewState).toEqual({ index: 99 })
  })

  it('留住的只用一次：换过之后再换，现取接上的那个编辑器的', async () => {
    const context = setup()
    await replaced(context, 'read', 'A')
    context.slot.holdViewState()
    const writer = await replaced(context, 'edit', 'B')
    writer.moveTo({ index: 7 })
    const reader = await replaced(context, 'read', 'C')
    expect(reader.viewState).toEqual({ index: 7 })
  })

  it('再留一次不覆盖第一次（开始切换那一刻的最早）；没有接上的编辑器时什么也不留', async () => {
    const context = setup()
    context.slot.holdViewState()
    const reader = await replaced(context, 'read', 'A')
    expect(reader.viewState).toBeUndefined()
    context.slot.holdViewState()
    reader.moveTo({ index: 5 })
    context.slot.holdViewState()
    const writer = await replaced(context, 'edit', 'B')
    expect(writer.viewState).toEqual(viewStateOf(0))
  })

  it('清空时用的也是留住的那一份：之后新建的照样恢复它', async () => {
    const context = setup()
    const reader = await replaced(context, 'read', 'A')
    context.slot.holdViewState()
    reader.moveTo({ index: 99 })
    context.slot.clear()
    const next = await replaced(context, 'read', 'A')
    expect(next.viewState).toEqual(viewStateOf(0))
  })
})

describe('留住视图时单元格还开着（M6-P2 S11 审查 B M-1，需求方 2026-12-04 定：表格回到 M6 之前的结果）', () => {
  it('取下之前已经提交（等同回车：选区下移，跨表引用时回到公式所在的表）：交给下一个的是提交之后现取的视图', async () => {
    const context = setup()
    const writer = await replaced(context, 'edit', 'A')
    writer.cellEditing = true
    context.slot.holdViewState()
    writer.cellEditing = false
    writer.moveTo({ index: 42 })
    const reader = await replaced(context, 'read', 'B')
    expect(reader.viewState).toEqual({ index: 42 })
  })

  it('取下时还开着（提交不了，例如失去编辑权时提交失败）：照旧用留住的那一份', async () => {
    const context = setup()
    const writer = await replaced(context, 'edit', 'A')
    writer.cellEditing = true
    context.slot.holdViewState()
    writer.moveTo({ index: 42 })
    const reader = await replaced(context, 'read', 'B')
    expect(reader.viewState).toEqual(viewStateOf(0))
  })

  it('清空时按同一条：留住时开着、清空之前已经提交，之后新建的恢复提交之后的视图', async () => {
    const context = setup()
    const writer = await replaced(context, 'edit', 'A')
    writer.cellEditing = true
    context.slot.holdViewState()
    writer.cellEditing = false
    writer.moveTo({ index: 42 })
    context.slot.clear()
    const next = await replaced(context, 'read', 'A')
    expect(next.viewState).toEqual({ index: 42 })
  })
})
