import type { AutosaveLogEntry } from './autosave-control.ts'
import type { CaptureEntry } from './selftest-autosave.ts'
import { describe, expect, it } from 'vitest'
import { composingCaptures, hiddenSavePreludeProblem } from './selftest-autosave.ts'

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

// 组字中不捕获，只有从第一处修改起满了上限才照存一次（M3-P4 设计 §3.2）。托管 Mac #24 上整页停了约 15 秒，自检的组字被拖过上限
describe('组字中的捕获', () => {
  const limits = { captureMaxMs: 3_000 }
  const capture = (trigger: string, at: number): CaptureEntry => ({ kind: 'capture', trigger, at, seq: 5, formulasPending: false, bytes: 20, durationMs: 1 })

  it('组字比上限短，一次也没有；组字之前与结束之后的不算', () => {
    const captures = [capture('quiet', 900), capture('quiet', 3_800)]
    expect(composingCaptures(captures, { startAt: 1_000, endAt: 2_700 }, limits)).toEqual({ problem: undefined, text: '组字中没有捕获' })
  })

  it('组字中静默满了就捕获：不合规则', () => {
    const { problem } = composingCaptures([capture('quiet', 2_400), capture('quiet', 3_800)], { startAt: 1_000, endAt: 2_700 }, limits)
    expect(problem).toBe('组字中捕获了 1 次（第一次 +1400 ms，静默）：组字中不到上限（3000 ms）不应捕获')
  })

  it('不到上限就按上限捕获：不合规则', () => {
    expect(composingCaptures([capture('cap', 3_999)], { startAt: 1_000, endAt: 5_000 }, limits).problem).toContain('组字中捕获了 1 次（第一次 +2999 ms，上限）')
  })

  it('整页停顿把组字拖过了上限，醒来照上限捕获一次：合规则，说明里如实写明', () => {
    expect(composingCaptures([capture('cap', 16_702), capture('quiet', 18_900)], { startAt: 1_000, endAt: 17_800 }, limits)).toEqual({
      problem: undefined,
      text: '组字被整页的停顿拖到 16800 ms、过了上限（3000 ms），照上限捕获了 1 次（第一次 +15702 ms），不到上限时没有捕获',
    })
  })

  it('过了上限之后，下一次照样要再满一个上限', () => {
    const span = { startAt: 1_000, endAt: 20_000 }
    expect(composingCaptures([capture('cap', 16_702), capture('cap', 17_000)], span, limits).problem).toContain('组字中捕获了 2 次')
    expect(composingCaptures([capture('cap', 16_702), capture('cap', 19_800)], span, limits).problem).toBeUndefined()
  })
})
