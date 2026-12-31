import type { AutosaveLogEntry } from './autosave-control.ts'
import type { CaptureEntry, CompositionCaptures, DetectedChange } from './selftest-autosave.ts'
import { describe, expect, it, vi } from 'vitest'
import { compositionCaptures, hiddenSavePreludeProblem, measuredWait } from './selftest-autosave.ts'

const first: AutosaveLogEntry = { kind: 'capture', trigger: 'control', at: 10, seq: 1, formulasPending: false, bytes: 20, durationMs: 1 }
const second: AutosaveLogEntry = { ...first, trigger: 'hidden', at: 30, seq: 2 }
const firstSaved: AutosaveLogEntry = { kind: 'upload', trigger: 'control', startedAt: 10, at: 40, seq: 1, outcome: { kind: 'saved', requestId: 'first' } }
const secondSaved: AutosaveLogEntry = { ...firstSaved, trigger: 'hidden', startedAt: 30, at: 50, seq: 2, outcome: { kind: 'saved', requestId: 'second' } }
const visible = { firstSeq: 1, secondSeq: 2, hiddenAt: undefined, save: 'dirty' }
const hidden = { ...visible, hiddenAt: 30, save: 'saving' }

describe('自检的首笔确认与隐藏交错', () => {
  it('先收到首笔确认、还没隐藏：第二格仍 dirty，只有第一格的控制捕获与上传', () => {
    expect(hiddenSavePreludeProblem([first, firstSaved], visible)).toBeUndefined()
  })

  it('先隐藏、才收到首笔确认：第二格确由隐藏捕获并正在保存', () => {
    expect(hiddenSavePreludeProblem([first, second, firstSaved], hidden)).toBeUndefined()
  })

  it('判定时隐藏上传也已经确认：两笔序号、原因与 clean 对应', () => {
    expect(hiddenSavePreludeProblem([first, second, firstSaved, secondSaved], { ...hidden, save: 'clean' })).toBeUndefined()
  })

  it.each(['saving', 'clean', undefined])('没隐藏时 %s 不能冒充第二格仍未保存', (save) => {
    expect(hiddenSavePreludeProblem([first, firstSaved], { ...visible, save })).toContain('应当是 dirty')
  })

  it('没有观察到隐藏时，额外捕获不能被接受', () => {
    expect(hiddenSavePreludeProblem([first, second, firstSaved], visible)).toContain('隐藏之前应当只有')
  })

  it('第二格未被检测到时失败', () => {
    expect(hiddenSavePreludeProblem([first, firstSaved], { ...visible, secondSeq: 1 })).toContain('没有被检测为修改')
  })

  it('第一笔确认的序号必须对应第一格', () => {
    expect(hiddenSavePreludeProblem([first, { ...firstSaved, seq: 2 }], visible)).toContain('第一格必须')
  })

  it.each([
    { trigger: 'quiet' },
    { seq: 1 },
    { at: 29 },
  ])('隐藏捕获的原因、序号和时间都必须匹配：%j', (change) => {
    expect(hiddenSavePreludeProblem([first, { ...second, ...change }, firstSaved], hidden)).toContain('隐藏的那一刻必须只捕获第二格')
  })

  it('已经隐藏却没捕获第二格，不能仅凭 saving 放过', () => {
    expect(hiddenSavePreludeProblem([first, firstSaved], hidden)).toContain('隐藏的那一刻必须只捕获第二格')
  })

  it('重复捕获不能被当作原来的两格', () => {
    expect(hiddenSavePreludeProblem([first, second, second, firstSaved], hidden)).toContain('不能有额外捕获')
  })

  it.each([
    { trigger: 'control' },
    { seq: 1 },
    { startedAt: 29 },
  ])('已确认的第二笔也须来自该次隐藏：%j', (change) => {
    expect(hiddenSavePreludeProblem([first, second, firstSaved, { ...secondSaved, ...change }], { ...hidden, save: 'clean' })).toContain('只能是隐藏触发的第二格上传')
  })

  it('隐藏上传失败照常失败，不能因为第一笔成功而放过', () => {
    expect(hiddenSavePreludeProblem([first, second, firstSaved, { ...secondSaved, outcome: { kind: 'failed' } }], { ...hidden, save: 'failed' })).toContain('自动保存出了问题')
  })

  it('还没确认隐藏保存时不能提前 clean，已确认后也不能仍 saving', () => {
    expect(hiddenSavePreludeProblem([first, second, firstSaved], { ...hidden, save: 'clean' })).toContain('应当是 saving')
    expect(hiddenSavePreludeProblem([first, second, firstSaved, secondSaved], hidden)).toContain('应当是 clean')
  })
})

// 组字中静默不算数，只有从第一处没捕获的修改起满了上限才照存一次；静默从最后一处修改与组合结束两者较晚的算起（M3-P4 设计 §3.2）。
// 时刻照自检的节奏（相对组字开始）：文字文档五次更新在 0～320 ms、选定在 1700 ms；表格的批注按 300 ms 防抖写进模型，第一处修改在 620 ms、
// 选定在 2100 ms、写进模型在 2400 ms。托管 Mac 的虚拟机里整页偶尔停十几秒，组字被拖过上限：停在哪一段，合规则的样子不同
describe('组字前后的捕获', () => {
  const START = 1_000
  const BASE_SEQ = 4
  const limits = { captureQuietMs: 1_000, captureMaxMs: 3_000 }
  /** 相对组字开始的时刻与修改的先后（第几处） */
  const changesAt = (...times: readonly number[]): DetectedChange[] => times.map((at, index) => ({ at: START + at, seq: BASE_SEQ + index + 1 }))
  const capture = (trigger: string, at: number, change: number): CaptureEntry => ({ kind: 'capture', trigger, at: START + at, seq: BASE_SEQ + change, formulasPending: false, bytes: 20, durationMs: 1 })
  const docChanges = (commitAt: number): DetectedChange[] => changesAt(0, 80, 160, 240, 320, commitAt)
  const judge = (captures: readonly CaptureEntry[], endAt: number, changes = docChanges(endAt), overrunMs = 0): CompositionCaptures =>
    compositionCaptures(captures, { startAt: START, endAt: START + endAt, overrunMs }, changes, limits, BASE_SEQ)

  it('组字比上限短：组字中一次也没有，结束之后静默满了才捕获', () => {
    const quiet = capture('quiet', 2_702, 6)
    expect(judge([quiet], 1_700)).toEqual({ problem: undefined, first: quiet, text: '组字 1700 ms（其中的等待比定的多 0 ms），组字中没有捕获' })
  })

  it('组字中静默满了就捕获：不合规则', () => {
    expect(judge([capture('quiet', 1_325, 5), capture('quiet', 2_702, 6)], 1_700).problem).toBe('组字中（+1325 ms）按“静默”捕获了一次：组字中只有满了上限才照存')
  })

  it('组合一结束就按静默捕获：不合规则，最后一处修改早就停下时也一样', () => {
    expect(judge([capture('quiet', 1_705, 6)], 1_700).problem).toContain('组合结束之后 5 ms 就按静默捕获了（应当不早于 1000 ms）')
    // 批注：选定的文字还没写进模型，这时最后一处修改在 620 ms——只按它算，2105 ms 已经满了静默
    expect(judge([capture('quiet', 2_105, 1), capture('quiet', 3_402, 2)], 2_100, changesAt(620, 2_400)).problem).toBe('组合结束之后 5 ms 就按静默捕获了（应当不早于 1000 ms）')
  })

  it('整页停在打拼音的一段：醒来在组字中照上限捕获一次，结束之后静默满了再捕获，合规则', () => {
    const quiet = capture('quiet', 17_803, 6)
    expect(judge([capture('cap', 15_202, 5), quiet], 16_800, docChanges(16_800), 15_100)).toEqual({
      problem: undefined,
      first: quiet,
      text: '组字 16800 ms（其中的等待比定的多 15100 ms），组字中按上限捕获了 1 次（+15202 ms）',
    })
  })

  it('整页停在选定之前的等待：醒来先选定，组合一结束就照上限捕获，合规则', () => {
    const cap = capture('cap', 15_906, 6)
    expect(judge([cap], 15_900, docChanges(15_900), 14_200)).toEqual({ problem: undefined, first: cap, text: '组字 15900 ms（其中的等待比定的多 14200 ms），组字中没有捕获' })
    // 批注：照上限捕获的是拼音（选定的文字 300 ms 之后才写进模型），之后静默满了再捕获一次
    const pinyin = capture('cap', 16_306, 1)
    expect(judge([pinyin, capture('quiet', 17_605, 2)], 16_300, changesAt(620, 16_600), 14_200)).toMatchObject({ problem: undefined, first: pinyin })
  })

  it('不到上限就按上限捕获：不合规则，在组字中与刚结束时都一样；上限从第一处修改算起，不从组字开始', () => {
    expect(judge([capture('cap', 2_900, 5)], 5_000).problem).toContain('上限的捕获（序号 9）在第一处没捕获的修改之后 2900 ms（应当不早于 3000 ms）')
    expect(judge([capture('cap', 1_705, 6)], 1_700).problem).toContain('在第一处没捕获的修改之后 1705 ms')
    expect(judge([capture('cap', 3_200, 1), capture('quiet', 19_005, 2)], 17_700, changesAt(620, 18_000)).problem).toContain('在第一处没捕获的修改之后 2580 ms')
  })

  it('合规则的一次上限之后，下一次照样要从之后的第一处修改起再满一个上限', () => {
    expect(judge([capture('cap', 15_202, 5), capture('cap', 16_905, 6)], 16_800).problem).toContain('上限的捕获（序号 10）在第一处没捕获的修改之后 105 ms')
  })

  // 上限从一处没捕获的修改算起：没有这样的修改，就说不出它凭什么满了上限（Codex 评审 P5P6 的 CX5）
  it('刚按上限捕获过，没有新的修改又按上限捕获一次：不合规则', () => {
    expect(judge([capture('cap', 3_010, 5), capture('cap', 3_011, 5), capture('quiet', 4_502, 6)], 3_500).problem)
      .toBe('上限的捕获（序号 9）之前没有新的、还没捕获的修改')
  })

  it('命令日志里没有它的修改：说不出从哪一处算起，不当作合规则', () => {
    expect(judge([capture('cap', 5, 1), capture('quiet', 2_702, 6)], 1_700, []).problem).toContain('上限的捕获（序号 5）之前没有新的、还没捕获的修改')
  })

  it('组合结束之后没有捕获：不合规则', () => {
    expect(judge([capture('cap', 3_005, 5)], 3_500).problem).toBe('组合结束之后没有捕获')
  })

  it('不合规则的有几处就说几处', () => {
    expect(judge([capture('quiet', 1_325, 5), capture('quiet', 1_705, 6)], 1_700).problem).toBe([
      '组字中（+1325 ms）按“静默”捕获了一次：组字中只有满了上限才照存',
      '组合结束之后 5 ms 就按静默捕获了（应当不早于 1000 ms）',
      '静默的捕获（序号 10）在最后一处修改之后 5 ms（应当不早于 1000 ms）',
    ].join('；'))
  })
})

describe('记下多等了多久的等待', () => {
  it('各次比定的多等的加起来', async () => {
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const waits = [80, 95, 15_300]
    const held = measuredWait(async () => {
      now += waits.shift() ?? 0
    })
    await held.wait(80)
    expect(held.overrunMs()).toBe(0)
    await held.wait(80)
    await held.wait(1_300)
    expect(held.overrunMs()).toBe(14_015)
    vi.restoreAllMocks()
  })
})
