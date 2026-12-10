import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { REPO_ROOT } from '../shared/repo.ts'
import { CAPACITY_FILE, CHILD_TIMEOUT_MS, ORDINARY_FILE, runCapacityFixture, TIMING_FILE } from './capacity-project.test-support.ts'

// 下面的夹具按常量造替身，真实文件改名或挪走时照样通过；而配置里的 exclude 不再命中它，它就回到普通组与其他文件并行，
// 单独成的那组匹配 0 个文件也不报错（DEF-091 审查 M-2）
it('单独成组的容量文件与计时文件在仓库里确实存在：改名或挪走时配置与这里的常量要跟着改', () => {
  for (const file of [CAPACITY_FILE, TIMING_FILE])
    expect(existsSync(join(REPO_ROOT, file)), file).toBe(true)
})

it.each(['none', 'ordinary', 'capacity', 'timing'] as const)('正式集成入口按组依次执行：普通组收完再执行容量组，容量组收完再执行计时组（DEF-091），各组错误均传出（%s）', (failure) => {
  const result = runCapacityFixture(failure)
  expect(result.scheduled.map(test => test.file).sort()).toEqual([CAPACITY_FILE, ORDINARY_FILE, TIMING_FILE].sort())
  const ordinary = result.scheduled.find(test => test.file === ORDINARY_FILE)!
  const capacity = result.scheduled.find(test => test.file === CAPACITY_FILE)!
  const timing = result.scheduled.find(test => test.file === TIMING_FILE)!
  expect(ordinary.project).toBe('integration')
  expect(capacity.project).toBe('integration-capacity')
  expect(timing.project).toBe('integration-timing')
  // 同组偶然先后跑完也不代表调度隔离；用实际 Vitest 解析的分组证明不会允许并行。
  expect(capacity.groupOrder).toBeGreaterThan(ordinary.groupOrder)
  expect(timing.groupOrder).toBeGreaterThan(capacity.groupOrder)
  expect(result.events).toEqual([
    'ordinary-test',
    'ordinary-teardown-start',
    'ordinary-teardown-finished',
    'capacity-start',
    'capacity-read-released',
    'capacity-teardown-start',
    'capacity-teardown-finished',
    'timing-start',
    'timing-read-released',
  ])
  expect(result.status).toBe(failure === 'none' ? 0 : 1)
  // 子进程的用时记进 process.json，看得出离时限还有多少余量（S11 审查 D M-2）
  expect(result.durationMs).toBeGreaterThan(0)
  expect(result.durationMs).toBeLessThan(CHILD_TIMEOUT_MS)
  expect(result.tests.map(test => `${test.title}:${test.status}`).sort()).toEqual([
    `capacity:${failure === 'capacity' ? 'failed' : 'passed'}`,
    `ordinary:${failure === 'ordinary' ? 'failed' : 'passed'}`,
    `timing:${failure === 'timing' ? 'failed' : 'passed'}`,
  ])
}, 15_000)
