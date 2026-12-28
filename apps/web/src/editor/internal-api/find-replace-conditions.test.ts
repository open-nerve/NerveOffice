// 查找条件变了，手上的匹配就作废（UR-092，find-replace 的补丁；两类编辑器共用）：SDK 每 200 毫秒只看最后一次改了什么，中间改的查找词会漏掉，
// 面板上是新词、匹配还是旧词的，“替换全部”照旧词改掉正文。这里查找服务、它的状态与节流都是 SDK 真的，提供者与模型是替身：
// 匹配按要找的字给，替换时记下用的是哪个字。真实的面板与正文在 E2E（doc-editor/find-replace.spec.ts、editor/features.spec.ts）
import type { IFindMatch, IFindQuery, IFindReplaceProvider } from '@univerjs/find-replace'
import { IUniverInstanceService, Univer, UniverInstanceType } from '@univerjs/core'
import { FUniver } from '@univerjs/core/facade'
import { FindModel, FindReplaceService, IFindReplaceService } from '@univerjs/find-replace'
import { Subject } from 'rxjs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { injectorOf } from './injector.ts'
import '@univerjs/sheets-find-replace/facade'

const UNIT = 'doc-1'
/** 各个字找得到几处 */
const FOUND: Readonly<Record<string, number>> = { cat: 4, cats: 2, dog: 4 }

class FakeModel extends FindModel {
  readonly unitId = UNIT
  readonly matchesUpdate$ = new Subject<IFindMatch[]>()
  readonly activelyChangingMatch$ = new Subject<IFindMatch>()
  private readonly query: IFindQuery
  private readonly replaced: string[]
  private readonly matches: readonly IFindMatch[]
  private position = -1

  constructor(query: IFindQuery, replaced: string[]) {
    super()
    this.query = query
    this.replaced = replaced
    this.matches = Array.from({ length: FOUND[query.findString] ?? 0 }, (_, range) => ({ provider: 'test', unitId: UNIT, range, replaceable: true }))
  }

  getMatches(): IFindMatch[] {
    return [...this.matches]
  }

  moveToNextMatch(): IFindMatch | null {
    this.position = (this.position + 1) % Math.max(1, this.matches.length)
    return this.matches[this.position] ?? null
  }

  moveToPreviousMatch(): IFindMatch | null {
    this.position = (this.position + this.matches.length - 1) % Math.max(1, this.matches.length)
    return this.matches[this.position] ?? null
  }

  async replace(replaceString: string): Promise<boolean> {
    this.replaced.push(`${this.query.findString} → ${replaceString}`)
    return true
  }

  async replaceAll(replaceString: string) {
    this.replaced.push(`全部 ${this.query.findString} → ${replaceString}`)
    return { success: this.matches.length, failure: 0 }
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

/** 过一会儿：比节流的窗口长 */
async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(250)
}

/** 窗口里的一小会儿 */
async function moment(): Promise<void> {
  await vi.advanceTimersByTimeAsync(30)
}

function setUp({ replace }: { replace: boolean }) {
  const univer = new Univer()
  cleanups.push(() => univer.dispose())
  const injector = injectorOf(univer)
  injector.add([IFindReplaceService, { useClass: FindReplaceService }])
  univer.createUnit(UniverInstanceType.UNIVER_DOC, { id: UNIT, body: { dataStream: '\r\n' }, documentStyle: {} })
  injector.get(IUniverInstanceService).focusUnit(UNIT)
  const service = injector.get(IFindReplaceService)
  const replaced: string[] = []
  const searched: string[] = []
  service.registerFindReplaceProvider({
    capabilities: { caseSensitive: true, matchesTheWholeWord: true, matchesTheWholeCell: true, findDirection: false, findScope: false, findBy: false },
    isSupported: () => true,
    find: async (query) => {
      searched.push(query.caseSensitive ? `${query.findString}（区分大小写）` : query.findString)
      return [new FakeModel(query, replaced)]
    },
    terminate: () => {},
  } satisfies IFindReplaceProvider)
  let count = 0
  service.state$.subscribe(({ matchesCount }) => {
    count = matchesCount
  })
  let replaceable = 0
  service.replaceables$.subscribe((matches) => {
    replaceable = matches.length
  })
  expect(service.start(replace)).toBe(true)
  return { univer, service, replaced, searched, matches: () => ({ count, replaceable }) }
}

/** 替换面板开着，已经找到 cat 的四处 */
async function replacePanel() {
  const f = setUp({ replace: true })
  await settle()
  f.service.changeInputtingFindString('cat')
  f.service.changeReplaceString('new')
  await settle()
  f.service.moveToNextMatch()
  await settle()
  expect(f.matches()).toEqual({ count: 4, replaceable: 4 })
  return f
}

/** 查找面板开着，已经找到 cat 的四处 */
async function findPanel() {
  const f = setUp({ replace: false })
  await settle()
  f.service.changeFindString('cat')
  await settle()
  expect(f.matches()).toEqual({ count: 4, replaceable: 4 })
  return f
}

describe('替换面板里改了查找词', () => {
  it.each([
    ['前后都改了替换词', true],
    ['之后改了替换词', false],
  ])('%s，都在一个窗口里：旧词的匹配作废，“替换全部”不改旧词', async (_name, before) => {
    const f = await replacePanel()
    if (before)
      f.service.changeReplaceString('newer')
    f.service.changeInputtingFindString('dogs')
    await moment()
    f.service.changeReplaceString('newest')
    await settle()
    expect(f.matches()).toEqual({ count: 0, replaceable: 0 })
    await f.service.replaceAll()
    expect(f.replaced).toEqual([])
  })

  it('窗口还没过去就替换：同样不改旧词', async () => {
    const f = await replacePanel()
    f.service.changeReplaceString('newer')
    f.service.changeInputtingFindString('dog')
    expect(await f.service.replace()).toBe(false)
    f.service.moveToNextMatch()
    await settle()
    f.service.changeReplaceString('newest')
    f.service.changeInputtingFindString('cats')
    expect(await f.service.replaceAll()).toEqual({ success: 0, failure: 0 })
    expect(f.replaced).toEqual([])
  })

  it.each(['moveToNextMatch', 'moveToPreviousMatch'] as const)('紧接着按回车（%s）：马上按新词找，过了窗口结果还在；随后替换的是新词', async (move) => {
    const f = await replacePanel()
    // 前一次回车刚移到下一处，窗口开着
    f.service.moveToNextMatch()
    await moment()
    f.service.changeInputtingFindString('cats')
    await moment()
    f.service[move]()
    await moment()
    expect(f.searched).toEqual(['cat', 'cats'])
    expect(f.matches()).toEqual({ count: 2, replaceable: 2 })
    await settle()
    expect(f.matches()).toEqual({ count: 2, replaceable: 2 })
    await f.service.replaceAll()
    expect(f.replaced).toEqual(['全部 cats → new'])
  })

  it('新词找到的个数与旧词一样多：按回车之后结果也留得住', async () => {
    const f = await replacePanel()
    f.service.moveToNextMatch()
    f.service.moveToPreviousMatch()
    await moment()
    f.service.changeInputtingFindString('dog')
    f.service.moveToNextMatch()
    await settle()
    expect(f.matches()).toEqual({ count: 4, replaceable: 4 })
    await f.service.replaceAll()
    expect(f.replaced).toEqual(['全部 dog → new'])
  })

  it('慢慢来的（各隔一个窗口）照旧：改了词就清掉匹配，按回车再找', async () => {
    const f = await replacePanel()
    f.service.changeInputtingFindString('cats')
    await settle()
    expect(f.matches()).toEqual({ count: 0, replaceable: 0 })
    f.service.moveToNextMatch()
    await settle()
    expect(f.matches()).toEqual({ count: 2, replaceable: 2 })
    expect(f.searched).toEqual(['cat', 'cats'])
  })
})

describe('替换面板里改了别的条件', () => {
  it('勾上区分大小写、面板随即重查：结果是新条件的，过了窗口还在', async () => {
    for (const busy of [false, true]) {
      const f = await replacePanel()
      if (busy)
        f.service.changeReplaceString('newer')
      f.service.changeCaseSensitive(true)
      f.service.find()
      await settle()
      expect(f.searched).toEqual(['cat', 'cat（区分大小写）'])
      expect(f.matches()).toEqual({ count: 4, replaceable: 4 })
    }
  })

  it('勾上匹配整个单元格（面板不自动重查）、紧接着改替换词：匹配作废', async () => {
    const f = await replacePanel()
    f.service.changeReplaceString('newer')
    f.service.changeMatchesTheWholeCell(true)
    f.service.changeReplaceString('newest')
    await settle()
    expect(f.matches()).toEqual({ count: 0, replaceable: 0 })
  })
})

describe('查找面板', () => {
  it('新词交出来的同时跳到下一处：照新词重查，不留旧词的匹配', async () => {
    const f = await findPanel()
    f.service.moveToNextMatch()
    f.service.changeFindString('cats')
    f.service.moveToNextMatch()
    await settle()
    expect(f.searched).toEqual(['cat', 'cats'])
    expect(f.matches()).toEqual({ count: 2, replaceable: 2 })
  })

  it('清空：匹配清掉，不再查', async () => {
    const f = await findPanel()
    f.service.changeFindString('')
    await settle()
    expect(f.matches()).toEqual({ count: 0, replaceable: 0 })
    expect(f.searched).toEqual(['cat'])
  })

  it('展开替换：匹配留着，不重查；收起来也一样', async () => {
    const f = await findPanel()
    f.service.revealReplace()
    await settle()
    expect(f.matches()).toEqual({ count: 4, replaceable: 4 })
    f.service.hideReplace()
    await settle()
    expect(f.matches()).toEqual({ count: 4, replaceable: 4 })
    expect(f.searched).toEqual(['cat'])
  })

  it('全部替换之后收起替换：不自己重查', async () => {
    const f = await findPanel()
    f.service.revealReplace()
    f.service.changeReplaceString('new')
    await settle()
    await f.service.replaceAll()
    await settle()
    expect(f.replaced).toEqual(['全部 cat → new'])
    f.service.hideReplace()
    await settle()
    expect(f.searched).toEqual(['cat'])
    expect(f.matches()).toEqual({ count: 0, replaceable: 0 })
  })
})

describe('经接口查找替换（Facade 的 createTextFinderAsync）：没有面板，只设查找词，从来不设“正在输入的词”', () => {
  /** 真的 Facade：自己建一份状态与模型，提供者同上 */
  async function textFinder(text: string) {
    const f = setUp({ replace: false })
    return { ...f, finder: await FUniver.newAPI(f.univer).createTextFinderAsync(text) }
  }

  it.each([
    ['找到之后马上', false],
    ['找到之后过了一个窗口再', true],
  ])('%s全部替换：四处都换掉', async (_name, later) => {
    const f = await textFinder('cat')
    if (later)
      await settle()
    expect(await f.finder?.replaceAllWithAsync('new')).toBe(4)
    expect(f.replaced).toEqual(['全部 cat → new'])
  })

  it('逐处替换：换的是当前这一处，过了窗口接着换', async () => {
    const f = await textFinder('cat')
    await f.finder?.replaceWithAsync('new')
    await settle()
    await f.finder?.replaceWithAsync('newer')
    expect(f.replaced).toEqual(['cat → new', 'cat → newer'])
  })

  it('改了条件：照新条件找过再替换', async () => {
    const f = await textFinder('cat')
    const changed = f.finder?.matchCaseAsync(true)
    await settle()
    await changed
    expect(f.searched.at(-1)).toBe('cat（区分大小写）')
    expect(await f.finder?.replaceAllWithAsync('new')).toBe(4)
    expect(f.replaced).toEqual(['全部 cat → new'])
  })
})
