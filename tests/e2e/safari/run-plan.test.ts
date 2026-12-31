// 真实 Safari 的自检的驱动脚本里不碰进程与网络的部分（run-plan.ts）：一串步骤怎么接起来、收集端认哪些请求、每步的结论与退出码、
// 切换耗时的说明。
import type { SelftestReport } from '../../../apps/web/src/editor/testing/selftest-report.ts'
import type { TestUser } from '../support/database.ts'
import type { SelftestStep } from '../support/selftest-plan.ts'
import type { Received } from './run-plan.ts'
import { describe, expect, it } from 'vitest'
import { SELFTEST_REPORT_FORMAT } from '../../../apps/web/src/editor/testing/selftest-report.ts'
import { DOC_SELFTEST_STEPS, S3_WAITER_STEPS, SELFTEST_STEPS, stepsOf } from '../support/selftest-plan.ts'
import { chainOf, CLOSE_PATH, DONE_PATH, exitCodeOf, failureAnnotations, nextAfter, outcomeOf, parseReportRequest, probeReportsOf, REPORT_PATH, reportUrlOf, runStepsFor, selectSteps, serverJudgedOutcome, SHADE_COMMAND_PATH, SHADE_PAGE, SHADE_PATH, stallAnnotations, STEP_CHOICES, timingLines } from './run-plan.ts'

const ORIGIN = 'http://127.0.0.1:4100'
const COLLECTOR = 'http://127.0.0.1:4200'

function user(username: string): TestUser {
  return { id: `${username}-id`, username, displayName: username, password: 'password', personalSpaceId: 'space' }
}

/** 全部步骤（共用文档的那一步取它共用的那一步的文档）；前四步是 M3-P2 的场景 */
const ALL_STEPS = stepsOf(SELFTEST_STEPS, { author: user('author'), viewer: user('viewer') }, SELFTEST_STEPS.map(definition => definition.id === 'read-only' ? 'sample-doc' : `${definition.id}-doc`))
const STEPS = ALL_STEPS.slice(0, 4)

function report(overrides: Partial<SelftestReport> = {}): SelftestReport {
  return {
    format: SELFTEST_REPORT_FORMAT,
    scenario: 'read-only',
    documentId: 'sample-doc',
    userAgent: 'Safari',
    startedAt: '2026-10-04T01:00:00.000Z',
    finishedAt: '2026-10-04T01:00:09.000Z',
    page: { state: 'ready', readOnly: true },
    visibility: [],
    checks: [{ id: 'facade.筛选', pass: true, detail: '取消了', ms: 3 }],
    pageErrors: [],
    consoleErrors: [],
    ignoredNotices: [],
    ...overrides,
  }
}

describe('一串步骤怎么接起来', () => {
  it('每一步的结果交回收集端的 /report?step=<序号>，收下之后去下一步的入口页，最后一步之后去结束页', () => {
    const chain = chainOf(STEPS, ORIGIN, COLLECTOR)
    expect(chain.map(link => new URLSearchParams(new URL(link.url).hash.slice(1)).get('next'))).toEqual([0, 1, 2, 3].map(index => reportUrlOf(COLLECTOR, index)))
    expect(chain.every(link => link.url.startsWith(`${ORIGIN}/selftest.html#`))).toBe(true)
    expect(nextAfter(chain, 0, COLLECTOR)).toBe(chain[1]?.url)
    expect(nextAfter(chain, 2, COLLECTOR)).toBe(chain[3]?.url)
    expect(nextAfter(chain, 3, COLLECTOR)).toBe(`${COLLECTOR}${DONE_PATH}`)
  })

  it('全部步骤：上一步带过去的到 hidden-save 为止（它之后去结束页）；交接的几步与请求编辑的两条路由驱动脚本另开（A、refresh-save、请求方与被暂停的持有者交回之后去结束页，B 去关掉自己的页）', () => {
    const chain = chainOf(ALL_STEPS, ORIGIN, COLLECTOR)
    const hidden = ALL_STEPS.findIndex(step => step.scenario === 'hidden-save')
    expect(chain.map(link => [link.step.id, link.opened, link.after]).slice(hidden)).toEqual([
      ['hidden-save', false, 'done'],
      ['takeover-holder', true, 'done'],
      ['takeover-taker', true, 'close'],
      ['takeover-deaf-holder', true, 'done'],
      ['takeover-deaf-taker', true, 'close'],
      ['refresh-save', true, 'done'],
      ['request-waiter', true, 'done'],
      ['paused-holder', true, 'done'],
    ])
    expect(chain.slice(0, hidden).every(link => !link.opened && link.after === 'next')).toBe(true)
    expect(nextAfter(chain, hidden - 1, COLLECTOR)).toBe(chain[hidden]?.url)
    expect(nextAfter(chain, hidden, COLLECTOR)).toBe(`${COLLECTOR}${DONE_PATH}`)
    expect([1, 2, 3, 4, 5, 6, 7].map(offset => nextAfter(chain, hidden + offset, COLLECTOR))).toEqual([DONE_PATH, CLOSE_PATH, DONE_PATH, CLOSE_PATH, DONE_PATH, DONE_PATH, DONE_PATH].map(path => `${COLLECTOR}${path}`))
    // 请求编辑的两步经入口页登录（作者），另一方由驱动脚本经接口扮演
    expect(chain.filter(link => link.step.scenario === 'request-waiter' || link.step.scenario === 'paused-holder').every(link => link.url.startsWith(`${ORIGIN}/selftest.html#`))).toBe(true)
  })

  it('请求编辑的路 1 遮住请求方的那一页（SHADE_PATH）：每 300 毫秒问一次 SHADE_COMMAND_PATH，回答 close 时关掉自己，关不掉时说明', () => {
    expect(SHADE_PAGE).toContain(`fetch('${SHADE_COMMAND_PATH}'`)
    expect(SHADE_PAGE).toContain('if (command !== \'close\')')
    expect(SHADE_PAGE).toContain('window.close()')
    expect(SHADE_PAGE).toContain('NerveOffice 的 Safari 复核')
    expect(SHADE_PATH).not.toBe(SHADE_COMMAND_PATH)
  })

  it('B（takeover-taker）直接打开编辑器页（同一个会话，不带账户），A 正在编辑的那一份文档；别的步骤经入口页', () => {
    const chain = chainOf(ALL_STEPS, ORIGIN, COLLECTOR)
    const holder = chain.find(link => link.step.scenario === 'takeover-holder')
    const takerIndex = chain.findIndex(link => link.step.scenario === 'takeover-taker')
    const url = new URL(chain[takerIndex]?.url ?? '')
    expect(`${url.origin}${url.pathname}`).toBe(`${ORIGIN}/documents/${holder?.step.documentId ?? '?'}`)
    expect([url.searchParams.get('selftest'), url.searchParams.get('next'), url.hash]).toEqual(['takeover-taker', reportUrlOf(COLLECTOR, takerIndex), ''])
    expect(holder?.url.startsWith(`${ORIGIN}/selftest.html#`)).toBe(true)
  })
})

describe('只跑其中几步（--steps）', () => {
  it('没有给时是全部；给了按全部步骤里的先后选出来；不认识的、只选了 B 没选 A 的交回原因', () => {
    expect(selectSteps(SELFTEST_STEPS, undefined)).toEqual({ definitions: SELFTEST_STEPS })
    const picked = selectSteps(SELFTEST_STEPS, 'refresh-save, takeover-taker,takeover-holder')
    expect('definitions' in picked ? picked.definitions.map(definition => definition.id) : picked).toEqual(['takeover-holder', 'takeover-taker', 'refresh-save'])
    expect(selectSteps(SELFTEST_STEPS, 'takeover-taker')).toEqual({ error: '--steps 选了 takeover-taker，它与 takeover-holder 共用文档，要一起选' })
    expect(selectSteps(SELFTEST_STEPS, 'read-only,nope')).toHaveProperty('error', expect.stringContaining('不认识的步骤：nope'))
    expect(selectSteps(SELFTEST_STEPS, ' , ')).toHaveProperty('error', expect.stringContaining('（空的）'))
  })

  it('只选了交接的几步：都由驱动脚本另开，没有由上一步带过去的', () => {
    const picked = selectSteps(SELFTEST_STEPS, 'takeover-holder,takeover-taker,takeover-deaf-holder,takeover-deaf-taker,refresh-save')
    const definitions = 'definitions' in picked ? picked.definitions : []
    const chain = chainOf(stepsOf(definitions, { author: user('author'), viewer: user('viewer') }, definitions.map(definition => `${definition.id}-doc`)), ORIGIN, COLLECTOR)
    expect(chain.map(link => [link.opened, link.after])).toEqual([[true, 'done'], [true, 'close'], [true, 'done'], [true, 'close'], [true, 'done']])
  })

  it('只选了请求编辑的两条路（M3-P6）：各自另开，交回之后去结束页；两步各自一份文档，可以只选其中一步', () => {
    const picked = selectSteps(SELFTEST_STEPS, 'paused-holder,request-waiter')
    const definitions = 'definitions' in picked ? picked.definitions : []
    expect(definitions.map(definition => definition.id)).toEqual(['request-waiter', 'paused-holder'])
    const chain = chainOf(stepsOf(definitions, { author: user('author'), viewer: user('viewer') }, definitions.map(definition => `${definition.id}-doc`)), ORIGIN, COLLECTOR)
    expect(chain.map(link => [link.opened, link.after])).toEqual([[true, 'done'], [true, 'done']])
    expect(selectSteps(SELFTEST_STEPS, 'paused-holder')).toHaveProperty('definitions')
  })
})

/** 选出来的定义（选不出来时用例失败） */
function definitionsOf(option: string): ReturnType<typeof stepsOf> {
  const picked = runStepsFor(option)
  if ('error' in picked)
    throw new Error(picked.error)
  return stepsOf(picked.definitions, { author: user('author'), viewer: user('viewer') }, picked.definitions.map(definition => `${definition.id}-doc`))
}

describe('文字文档的六步（M6-P2 S10 spec §5；M6-P3 S7 加 doc-slash，M6-P4 S8 加 doc-paste）', () => {
  it('不带 --steps 仍是表格的 29 步（原来的运行不变）；带了从文字文档的六步、表格的 29 步与 S3 的两步里选，按选择范围里的先后', () => {
    expect(runStepsFor(undefined)).toEqual({ definitions: SELFTEST_STEPS })
    expect(SELFTEST_STEPS).toHaveLength(29)
    expect(STEP_CHOICES.map(definition => definition.id).sort()).toEqual([...DOC_SELFTEST_STEPS, ...SELFTEST_STEPS, ...S3_WAITER_STEPS].map(definition => definition.id).sort())
    expect(definitionsOf('doc-paste,doc-slash,doc-composition,doc-enter-exit,doc-read-only,doc-format').map(step => step.id)).toEqual(['doc-read-only', 'doc-format', 'doc-enter-exit', 'doc-composition', 'doc-slash', 'doc-paste'])
    expect(definitionsOf('doc-slash').map(step => step.id)).toEqual(['doc-slash'])
    expect(definitionsOf('request-waiter-expired').map(step => step.id)).toEqual(['request-waiter-expired'])
    expect(runStepsFor('doc-enter-exit')).toEqual({ error: '--steps 选了 doc-enter-exit，它与 doc-format 共用文档，要一起选' })
    expect(runStepsFor('doc-nope')).toHaveProperty('error', expect.stringContaining('不认识的步骤：doc-nope'))
  })

  it('六步都由上一步带过去，依次交回之后去结束页；doc-enter-exit 直接打开 doc-format 那份文档的编辑器页（同一个浏览器里已经以作者登录）', () => {
    const chain = chainOf(definitionsOf('doc-read-only,doc-format,doc-enter-exit,doc-composition,doc-slash,doc-paste'), ORIGIN, COLLECTOR)
    expect(chain.map(link => [link.step.id, link.opened, link.after])).toEqual([
      ['doc-read-only', false, 'next'],
      ['doc-format', false, 'next'],
      ['doc-enter-exit', false, 'next'],
      ['doc-composition', false, 'next'],
      ['doc-slash', false, 'next'],
      ['doc-paste', false, 'done'],
    ])
    expect(chain.map(link => link.url.startsWith(`${ORIGIN}/selftest.html#`))).toEqual([true, true, false, true, true, true])
    const editor = new URL(chain[2]?.url ?? '')
    expect(editor.pathname).toBe('/documents/doc-format-doc')
    expect(editor.searchParams.get('selftest')).toBe('doc-enter-exit')
    expect(nextAfter(chain, 1, COLLECTOR)).toBe(chain[2]?.url)
    expect(nextAfter(chain, 3, COLLECTOR)).toBe(chain[4]?.url)
    expect(nextAfter(chain, 4, COLLECTOR)).toBe(chain[5]?.url)
    expect(nextAfter(chain, 5, COLLECTOR)).toBe(`${COLLECTOR}${DONE_PATH}`)
  })

  /**
   * 驱动脚本按这个顺序编排：先等由上一步带过去的几步（前 chained 步）交回，hidden-save 是其中最后一步，之后另开交接与请求编辑的几步。
   * 文字文档的几步排在选择范围的最前，任何选法（选择范围的子序列）都保持这个顺序；排在表格另开的几步之后时，它们永远等不到
   */
  it('选择范围里由上一步带过去的步骤都在另开的步骤之前，hidden-save 是其中最后一步；与表格的步骤一起选时文字文档的排在前面', () => {
    const chain = chainOf(stepsOf(STEP_CHOICES, { author: user('author'), viewer: user('viewer') }, STEP_CHOICES.map(definition => `${definition.id}-doc`)), ORIGIN, COLLECTOR)
    const chained = chain.filter(link => !link.opened).length
    expect(chain.slice(0, chained).every(link => !link.opened)).toBe(true)
    expect(chain[chained - 1]?.step.id).toBe('hidden-save')
    const mixed = chainOf(definitionsOf('read-only,doc-read-only,takeover-holder,takeover-taker'), ORIGIN, COLLECTOR)
    expect(mixed.map(link => [link.step.id, link.opened, link.after])).toEqual([
      ['doc-read-only', false, 'next'],
      ['read-only', false, 'done'],
      ['takeover-holder', true, 'done'],
      ['takeover-taker', true, 'close'],
    ])
  })
})

describe('收集端认哪些请求', () => {
  it('/report?step=<序号>&result=<结果>：序号在步骤的范围里', () => {
    expect(parseReportRequest(new URL(`${COLLECTOR}${REPORT_PATH}?step=2&result=abc`), 3)).toEqual({ step: 2, encoded: 'abc' })
  })

  it.each([
    ['别的路径', `${COLLECTOR}/favicon.ico`],
    ['序号超出', `${COLLECTOR}${REPORT_PATH}?step=3&result=abc`],
    ['序号不是数字', `${COLLECTOR}${REPORT_PATH}?step=1e0&result=abc`],
    ['没有序号', `${COLLECTOR}${REPORT_PATH}?result=abc`],
    ['没有结果', `${COLLECTOR}${REPORT_PATH}?step=0`],
    ['结果是空的', `${COLLECTOR}${REPORT_PATH}?step=0&result=`],
  ])('不认：%s', (_case, url) => {
    expect(parseReportRequest(new URL(url), 3)).toHaveProperty('error')
  })
})

/** 第一步（查看者的只读入口） */
function firstStep(): SelftestStep {
  const [step] = STEPS
  if (step === undefined)
    throw new Error('没有步骤')
  return step
}

describe('每步的结论与退出码', () => {
  const step = firstStep()

  it('没有交回是 missing；解不开、交回的是别的一步、有问题是 failed；全部通过是 passed', () => {
    expect(outcomeOf(step, undefined)).toMatchObject({ status: 'missing' })
    expect(outcomeOf(step, { undecodable: '结果不是 JSON' })).toMatchObject({ status: 'failed', problems: ['交回的结果解不开：结果不是 JSON'] })
    expect(outcomeOf(step, report({ scenario: 'edit-chrome' }))).toMatchObject({ status: 'failed' })
    expect(outcomeOf(step, report({ documentId: 'other' }))).toMatchObject({ status: 'failed' })
    expect(outcomeOf(step, report({ pageErrors: ['TypeError: x'] }))).toMatchObject({ status: 'failed', problems: ['页面错误：TypeError: x'] })
    expect(outcomeOf(step, report())).toMatchObject({ id: 'read-only', status: 'passed', problems: [] })
  })

  it('退出码：有没有交回的是 2（超时），有不通过或服务器上的问题是 1，全部通过是 0', () => {
    const passed = outcomeOf(step, report())
    const failed = outcomeOf(step, report({ consoleErrors: ['x'] }))
    const missing = outcomeOf(step, undefined)
    expect(exitCodeOf([passed, passed], [])).toBe(0)
    expect(exitCodeOf([passed], ['修订号变了'])).toBe(1)
    expect(exitCodeOf([passed, failed], [])).toBe(1)
    expect(exitCodeOf([failed, missing], [])).toBe(2)
  })

  it('hidden-save 按库里的证据判定：库里对、没交回结果也算通过（说明写着证据）；库里不对或交回的结果有问题都算不通过', () => {
    const hidden = ALL_STEPS.find(step => step.scenario === 'hidden-save')
    if (hidden === undefined)
      throw new Error('没有 hidden-save 这一步')
    const hiddenReport = report({ scenario: 'hidden-save', documentId: hidden.documentId, page: { state: 'ready', readOnly: false } })
    expect(serverJudgedOutcome(hidden, undefined, [], '隐藏之后 0.8 秒存下')).toMatchObject({ status: 'passed', problems: [], evidence: '隐藏之后 0.8 秒存下' })
    expect(serverJudgedOutcome(hidden, hiddenReport, [], '证据')).toMatchObject({ status: 'passed', report: hiddenReport })
    expect(serverJudgedOutcome(hidden, undefined, ['修订号是 2'], '证据')).toMatchObject({ status: 'failed', problems: ['修订号是 2'] })
    expect(serverJudgedOutcome(hidden, report({ ...hiddenReport, consoleErrors: ['x'] }), [], '证据')).toMatchObject({ status: 'failed', problems: ['console.error：x'] })
    expect(exitCodeOf([serverJudgedOutcome(hidden, undefined, [], '证据')], [])).toBe(0)
  })

  it('主线程模式在计算中重建之后公式不对（M3-P4 S5 规避之前的已知问题）：不再豁免，算不通过', () => {
    const main = ALL_STEPS.find(item => item.id === 'formula-timing-main')
    if (main === undefined)
      throw new Error('没有 formula-timing-main 这一步')
    const poisoned = { id: 'formula.rebuild-during-calc', pass: false, detail: '在计算中重建之后，新的编辑器里强制重算，170/811 个与定义不同（其中 #NAME? ×170）：重!C331', ms: 9000 }
    const base = { scenario: 'formula-timing', documentId: main.documentId, page: { state: 'ready', readOnly: false } } as const
    expect(outcomeOf(main, report({ ...base, checks: [poisoned] }))).toEqual(expect.objectContaining({ status: 'failed', problems: [`formula.rebuild-during-calc：${poisoned.detail}`] }))
    expect(outcomeOf(main, report({ ...base, checks: [poisoned] }))).not.toHaveProperty('known')
  })
})

describe('不通过时的注解（failureAnnotations）', () => {
  const step = firstStep()
  const passed = outcomeOf(step, report())
  const failed = outcomeOf(step, report({ checks: [{ id: 'facade.筛选', pass: true, detail: '取消了', ms: 3 }, { id: 'save.button', pass: false, detail: '20 秒内没有存上', ms: 20_001 }], pageErrors: ['TypeError: x'] }))

  it('每个不通过、没有交回的步骤一条，写明步骤、几项通过与每个问题；通过的不写', () => {
    expect(failureAnnotations([passed, failed, outcomeOf(step, undefined)], [], undefined)).toEqual([
      '::error title=真实 Safari 自检（read-only）::不通过（1/2 项）：save.button：20 秒内没有存上%0A页面错误：TypeError: x',
      '::error title=真实 Safari 自检（read-only）::没有结果（0/0 项）：没有交回结果（超时）',
    ])
    expect(failureAnnotations([passed], [], undefined)).toEqual([])
  })

  it('服务器上的核对不对、这一次作废，各另写一条', () => {
    expect(failureAnnotations([passed], ['doc-format：修订号是 1', 'doc-slash：正文不同'], undefined)).toEqual([
      '::error title=真实 Safari 自检（服务器上的核对）::doc-format：修订号是 1%0Adoc-slash：正文不同',
    ])
    expect(failureAnnotations([passed], [], '用户回来了')).toEqual(['::error title=真实 Safari 自检::这一次作废：用户回来了'])
  })
})

describe('整页停住过的提示（stallAnnotations，M6-P6）', () => {
  it('停过、又点过的步骤各一条，通过的也写；没停过的不写', () => {
    const step = firstStep()
    const outcomes = [outcomeOf(step, report()), outcomeOf(step, report({ stalls: { count: 2, ms: 31_300, clickedAgain: 1 } })), outcomeOf(step, undefined)]
    expect(stallAnnotations(outcomes)).toEqual(['::notice title=真实 Safari 自检（read-only）::整页停住过 2 次，共 31.3 秒；停住时没做成、等能按了又点了 1 次'])
  })
})

describe('切换耗时的说明', () => {
  it('每次切换一行：点击到可以操作、到 steady，其中页头、网络与重建（毫秒取整，缺的写成"—"）', () => {
    expect(timingLines([
      { id: 'switch.enter', ms: { ready: 431.4, steady: 3390.6, header: 431.6, network: 21.2, rebuild: 397 } },
      { id: 'switch.exit', ms: { ready: 512, steady: null, header: 512, network: null } },
    ])).toEqual([
      'switch.enter：点击到可以操作 431 ms、到 steady 3391 ms（页头 432 ms，网络 21 ms，重建 397 ms）',
      'switch.exit：点击到可以操作 512 ms、到 steady —（页头 512 ms，网络 —，重建 —）',
    ])
    expect(timingLines([])).toEqual([])
  })

  it('捕获时机的时间线：逐段列出（毫秒取整，缺的写成"—"）', () => {
    expect(timingLines([{ id: 'formula.chain', ms: { firstStart: 11.6, lastResult: null, capture: 1013.2 } }])).toEqual(['formula.chain：firstStart 12 ms、lastResult —、capture 1013 ms'])
  })
})

describe('真实浏览器的前置复核（M4-P1 S1）交给判定的结果', () => {
  it('只取复核的几步、解得开的结果，按步骤的先后；由上一步带过去的第一步是冷的（这次运行里第一次打开编辑器页）', () => {
    const selection = selectSteps(SELFTEST_STEPS, 'perf-worker,perf-main,storage,worker-stall')
    if ('error' in selection)
      throw new Error(selection.error)
    const steps = stepsOf(selection.definitions, { author: user('author'), viewer: user('viewer') }, selection.definitions.map(definition => `${definition.id}-doc`), 40)
    const chain = chainOf(steps, ORIGIN, COLLECTOR)
    const received = new Map<number, Received>([
      [0, report({ scenario: 'perf-baseline', documentId: 'perf-worker-doc' })],
      [1, report({ scenario: 'perf-baseline', documentId: 'perf-main-doc' })],
      [2, { undecodable: '不是 gzip' }],
    ])
    expect(probeReportsOf(chain, received).map(entry => [entry.stepId, entry.cold])).toEqual([['perf-worker', true], ['perf-main', false]])
  })

  it('全部步骤时第一步是 M3 的只读入口：复核的几步都是热的；不是复核的几步不交给判定', () => {
    const chain = chainOf(ALL_STEPS, ORIGIN, COLLECTOR)
    const perf = ALL_STEPS.findIndex(step => step.id === 'perf-worker')
    const received = new Map<number, Received>([[0, report()], [perf, report({ scenario: 'perf-baseline', documentId: 'perf-worker-doc' })]])
    expect(probeReportsOf(chain, received).map(entry => [entry.stepId, entry.cold])).toEqual([['perf-worker', false]])
  })
})
