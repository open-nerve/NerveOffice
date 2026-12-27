// 文字文档查找的结果回来得晚（doc-find.ts，M6-P5，DEF-106）：查找服务与它的状态、节流都是 SDK 真的，提供者与模型是替身——docs-find-replace
// 只导出插件，它要真实的界面。真实的查找框、点击与高亮在 E2E（find-replace.spec.ts）
import type { IFindMatch, IFindMoveParams, IFindQuery, IFindReplaceProvider } from '@univerjs/find-replace'
import { IUniverInstanceService, Univer, UniverInstanceType } from '@univerjs/core'
import { FindModel, FindReplaceService, IFindReplaceService } from '@univerjs/find-replace'
import { Subject } from 'rxjs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { keepCaretOnLateFind } from './doc-find.ts'
import { injectorOf } from './injector.ts'

const UNIT = 'doc-1'
const MATCHES: readonly IFindMatch[] = [1, 2, 3].map(range => ({ provider: 'test', unitId: UNIT, range, replaceable: true }))

type Moved = (direction: 'next' | 'previous', params?: IFindMoveParams) => void

/** 找到三处；moved 记下每次跳转的参数 */
class FakeModel extends FindModel {
  readonly unitId = UNIT
  readonly matchesUpdate$ = new Subject<IFindMatch[]>()
  readonly activelyChangingMatch$ = new Subject<IFindMatch>()
  private readonly moved: Moved
  private position = -1

  constructor(moved: Moved) {
    super()
    this.moved = moved
  }

  getMatches(): IFindMatch[] {
    return [...MATCHES]
  }

  moveToNextMatch(params?: IFindMoveParams): IFindMatch | null {
    this.moved('next', params)
    this.position = (this.position + 1) % MATCHES.length
    return MATCHES[this.position] ?? null
  }

  moveToPreviousMatch(params?: IFindMoveParams): IFindMatch | null {
    this.moved('previous', params)
    this.position = (this.position + MATCHES.length - 1) % MATCHES.length
    return MATCHES[this.position] ?? null
  }

  async replace(): Promise<boolean> {
    return true
  }

  async replaceAll() {
    return { success: 0, failure: 0 }
  }

  focusSelection(): void {}
}

const cleanups: (() => void)[] = []

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse())
    cleanup()
  vi.useRealTimers()
})

/** 真的查找服务，面板开着；before 为真时提供者先登记、后装上 */
function setUp({ inBody, before = false, found }: { inBody: () => boolean, before?: boolean, found?: Promise<void> }) {
  const univer = new Univer()
  cleanups.push(() => univer.dispose())
  const injector = injectorOf(univer)
  injector.add([IFindReplaceService, { useClass: FindReplaceService }])
  univer.createUnit(UniverInstanceType.UNIVER_DOC, { id: UNIT, body: { dataStream: '\r\n' }, documentStyle: {} })
  injector.get(IUniverInstanceService).focusUnit(UNIT)
  const service = injector.get(IFindReplaceService)
  const moved = vi.fn<Moved>()
  const find = vi.fn(async (_query: IFindQuery): Promise<FindModel[]> => {
    await found
    return [new FakeModel(moved)]
  })
  const provider = {
    capabilities: { caseSensitive: true, matchesTheWholeWord: true, matchesTheWholeCell: false, findDirection: false, findScope: false, findBy: false },
    isSupported: () => true,
    find,
    terminate: () => {},
  } satisfies IFindReplaceProvider
  if (before)
    service.registerFindReplaceProvider(provider)
  const installed = keepCaretOnLateFind(univer, inBody)
  if (!before)
    service.registerFindReplaceProvider(provider)
  let state = { matchesCount: 0, matchesPosition: 0 }
  service.state$.subscribe(({ matchesCount, matchesPosition }) => {
    state = { matchesCount, matchesPosition }
  })
  expect(service.start()).toBe(true)
  /** 查找框把要找的字交出去，过了 SDK 的节流 */
  const search = async (text: string): Promise<void> => {
    service.changeFindString(text)
    await vi.advanceTimersByTimeAsync(250)
  }
  return { service, provider, find, installed, moved, search, state: () => state }
}

describe('查找的结果回来时', () => {
  it('焦点还在查找框里：照旧跳到第一处', async () => {
    const f = setUp({ inBody: () => false })
    await f.search('字')
    expect(f.moved.mock.calls).toEqual([['next', { stayIfOnMatch: true, noFocus: false }]])
    expect(f.state()).toEqual({ matchesCount: 3, matchesPosition: 1 })
  })

  it('已经回到正文：只更新个数与第几处，不动光标', async () => {
    const f = setUp({ inBody: () => true })
    await f.search('字')
    expect(f.moved.mock.calls).toEqual([['next', { stayIfOnMatch: true, noFocus: true }]])
    expect(f.state()).toEqual({ matchesCount: 3, matchesPosition: 1 })
  })

  it('看的是搜完的那一刻，不是交出去的那一刻', async () => {
    let inBody = false
    let finish = (): void => {}
    const found = new Promise<void>((resolve) => {
      finish = resolve
    })
    const f = setUp({ inBody: () => inBody, found })
    await f.search('字')
    expect(f.find).toHaveBeenCalledOnce()
    expect(f.moved).not.toHaveBeenCalled()
    inBody = true
    finish()
    await vi.advanceTimersByTimeAsync(0)
    expect(f.moved.mock.calls).toEqual([['next', { stayIfOnMatch: true, noFocus: true }]])
  })

  it('用户按下一处、上一处：照旧跳过去；再搜一次是新的模型，同样管着', async () => {
    const f = setUp({ inBody: () => true })
    await f.search('字')
    f.moved.mockClear()
    f.service.moveToNextMatch()
    f.service.moveToPreviousMatch()
    expect(f.moved.mock.calls).toEqual([['next', { loop: true }], ['previous', { loop: true }]])
    f.moved.mockClear()
    await f.search('词')
    expect(f.moved.mock.calls).toEqual([['next', { stayIfOnMatch: true, noFocus: true }]])
  })

  it('装上之前已经登记的提供者同样管着；撤掉之后照 SDK 原来的，之后登记的也不再管', async () => {
    const f = setUp({ inBody: () => true, before: true })
    await f.search('字')
    expect(f.moved.mock.calls).toEqual([['next', { stayIfOnMatch: true, noFocus: true }]])
    f.installed.dispose()
    f.moved.mockClear()
    await f.search('词')
    expect(f.moved.mock.calls).toEqual([['next', { stayIfOnMatch: true, noFocus: false }]])
    const later = { ...f.provider, find: f.find }
    f.service.registerFindReplaceProvider(later)
    expect(later.find).toBe(f.find)
  })
})
