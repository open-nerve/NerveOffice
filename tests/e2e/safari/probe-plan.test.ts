// 真实 Safari 的探测（probe.ts，M6-P2 S10 spec §6）里不碰进程与网络的部分：参数、探测页、页面交回的事实、四项检查的判定、结论与 GitHub 的输出、注解。
import type { DesktopFacts, PageFacts } from './probe-plan.ts'
import { describe, expect, it } from 'vitest'
import { annotationOf, conclusionOf, desktopProblems, githubOutputOf, githubTargetsOf, largestFrameGap, MAX_FRAME_GAP_MS, MAX_FRAMES, MIN_TIMEOUT_SECONDS, pageProblems, parsePageFacts, PROBE_DATA_PARAM, PROBE_PAGE, PROBE_RESULT_PATH, PROBE_WINDOW_MS, probeOptionsOf, sessionGuardOf, USABLE_REASON } from './probe-plan.ts'

const ORIGIN = 'http://127.0.0.1:4300'

/** 每 16 毫秒一帧，从 +16 到窗口结束之前 */
const STEADY_FRAMES = Array.from({ length: Math.floor((PROBE_WINDOW_MS - 1) / 16) }, (_, index) => (index + 1) * 16)

function facts(overrides: Partial<PageFacts> = {}): PageFacts {
  return { initial: 'visible', final: 'visible', changes: [], frames: STEADY_FRAMES, ticks: 20, elapsed: PROBE_WINDOW_MS + 3, focusedAtStart: true, focusedAtEnd: true, userAgent: 'Safari', ...overrides }
}

const DEFAULTS = { idleSeconds: 120, idleWaitSeconds: 1800, timeoutSeconds: 60 }

describe('参数（probeOptionsOf）', () => {
  it('不带参数时用交来的默认值；--idle、--idle-wait、--timeout 是秒数', () => {
    expect(probeOptionsOf([], DEFAULTS)).toEqual({ options: DEFAULTS })
    expect(probeOptionsOf(['--idle', '10', '--idle-wait', '0', '--timeout', '120'], DEFAULTS)).toEqual({ options: { idleSeconds: 10, idleWaitSeconds: 0, timeoutSeconds: 120 } })
  })

  it('不认得的选项、多出来的参数、不是秒数的值：参数不对（准备阶段失败），说出哪里不对', () => {
    expect(probeOptionsOf(['--idel', '10'], DEFAULTS)).toHaveProperty('problem', expect.stringMatching(/^参数不对：.*--idel/))
    expect(probeOptionsOf(['10'], DEFAULTS)).toHaveProperty('problem', expect.stringMatching(/^参数不对：/))
    expect(probeOptionsOf(['--idle', 'ten'], DEFAULTS)).toEqual({ problem: '参数不对：--idle 要是不小于 0 的秒数：ten' })
    expect(probeOptionsOf(['--idle-wait=-1'], DEFAULTS)).toEqual({ problem: '参数不对：--idle-wait 要是不小于 0 的秒数：-1' })
    // 以短横开头的值 Node 的 parseArgs 先拒（像漏写了值）
    expect(probeOptionsOf(['--idle-wait', '-1'], DEFAULTS)).toHaveProperty('problem', expect.stringMatching(/^参数不对：.*--idle-wait/))
  })

  it('--timeout 不小于 MIN_TIMEOUT_SECONDS：页面本身要约 10 秒，取窗口本身做时限必然等不到', () => {
    expect(MIN_TIMEOUT_SECONDS).toBeGreaterThanOrEqual(PROBE_WINDOW_MS / 1000 + 10)
    expect(probeOptionsOf(['--timeout', String(PROBE_WINDOW_MS / 1000)], DEFAULTS)).toEqual({ problem: `参数不对：--timeout 要是不小于 ${MIN_TIMEOUT_SECONDS} 的秒数：${PROBE_WINDOW_MS / 1000}` })
    expect(probeOptionsOf(['--timeout', String(MIN_TIMEOUT_SECONDS)], DEFAULTS)).toEqual({ options: { ...DEFAULTS, timeoutSeconds: MIN_TIMEOUT_SECONDS } })
  })
})

function resultUrl(value: unknown): URL {
  const url = new URL(PROBE_RESULT_PATH, ORIGIN)
  url.searchParams.set(PROBE_DATA_PARAM, JSON.stringify(value))
  return url
}

const DESKTOP: DesktopFacts = { idle: { value: 300 }, locked: { value: false }, idleReached: true, lockedAtEnd: { value: false } }

describe('探测页', () => {
  it('约 10 秒里记下开始时的可见性、每次变化与每一帧的时刻（最多 MAX_FRAMES 个），到时把结果整页带回（location.replace，历史里只有一项）', () => {
    expect(PROBE_PAGE).toContain('document.visibilityState')
    expect(PROBE_PAGE).toContain('addEventListener(\'visibilitychange\'')
    expect(PROBE_PAGE).toContain('requestAnimationFrame(frame)')
    expect(PROBE_PAGE).toContain(`if (at >= ${PROBE_WINDOW_MS})`)
    expect(PROBE_PAGE).toContain(`if (frames.length < ${MAX_FRAMES})`)
    expect(PROBE_PAGE).toContain(`}, ${PROBE_WINDOW_MS})`)
    expect(PROBE_PAGE).toContain(`location.replace('${PROBE_RESULT_PATH}?${PROBE_DATA_PARAM}=' + encodeURIComponent(JSON.stringify(facts)))`)
    expect(PROBE_PAGE).toContain('NerveOffice 的真实 Safari 探测')
  })

  it('开始时与交回结果时各记一次页面有没有键盘焦点（document.hasFocus()）', () => {
    expect(PROBE_PAGE).toContain('const focusedAtStart = document.hasFocus()')
    expect(PROBE_PAGE).toContain('focusedAtEnd: document.hasFocus()')
  })
})

describe('页面交回的事实（parsePageFacts）', () => {
  it('只认 /result?data=<JSON>：字段齐全、类型对、帧数不超过上限、帧的时刻在窗口里', () => {
    expect(parsePageFacts(resultUrl(facts()))).toEqual(facts())
    expect(parsePageFacts(new URL('/elsewhere', ORIGIN))).toEqual({ error: '不是交回结果的地址：/elsewhere' })
    expect(parsePageFacts(new URL(PROBE_RESULT_PATH, ORIGIN))).toEqual({ error: '没有结果' })
    expect(parsePageFacts(new URL(`${PROBE_RESULT_PATH}?${PROBE_DATA_PARAM}=%7Bnot-json`, ORIGIN))).toHaveProperty('error', expect.stringContaining('结果不是 JSON'))
    expect(parsePageFacts(resultUrl({ ...facts(), ticks: 'many' }))).toHaveProperty('error', expect.stringContaining('结果的格式不对'))
    expect(parsePageFacts(resultUrl({ ...facts(), extra: 1 }))).toHaveProperty('error', expect.stringContaining('结果的格式不对'))
    expect(parsePageFacts(resultUrl(facts({ frames: Array.from({ length: MAX_FRAMES + 1 }, (_, index) => index % PROBE_WINDOW_MS) })))).toHaveProperty('error', expect.stringContaining('结果的格式不对'))
    expect(parsePageFacts(resultUrl(facts({ frames: [16, PROBE_WINDOW_MS] })))).toHaveProperty('error', expect.stringContaining('结果的格式不对'))
  })
})

describe('页面一直可见、动画帧一直在来（pageProblems）', () => {
  it('帧之间最长的间隔：含开始到第一帧、最后一帧到窗口结束', () => {
    expect(largestFrameGap([])).toBe(PROBE_WINDOW_MS)
    expect(largestFrameGap([300, 400, 9_900])).toBe(9_500)
    expect(largestFrameGap([1_200, 1_300])).toBe(PROBE_WINDOW_MS - 1_300)
    expect(largestFrameGap([900, 100, 500, 9_500])).toBe(9_500 - 900)
    expect(largestFrameGap(STEADY_FRAMES)).toBeLessThan(MAX_FRAME_GAP_MS)
  })

  it('一直可见、帧一直在来：没有问题；没有交回结果（超时）是不能跑的一项事实', () => {
    expect(pageProblems(facts(), 60)).toEqual([])
    expect(pageProblems(undefined, 60)).toEqual(['页面在 60 秒内没有交回结果（多半是被挡住或在后台：Safari 停了隐藏页面的计时器）'])
  })

  it('开始时不可见、期间变了、结束时不可见：页面没有一直可见（说出开始、结束与第一次变化）', () => {
    expect(pageProblems(facts({ initial: 'hidden', frames: [] }), 60)).toEqual([
      '页面没有一直可见：开始时 hidden、结束时 visible，期间变了 0 次',
      `没有拿到动画帧（${PROBE_WINDOW_MS / 1000} 秒里 0 帧）`,
    ])
    expect(pageProblems(facts({ changes: [{ at: 2_400, state: 'hidden' }, { at: 5_000, state: 'visible' }] }), 60)).toEqual([
      '页面没有一直可见：开始时 visible、结束时 visible，期间变了 2 次（第一次在 +2400 ms 变成 hidden）',
    ])
  })

  it('帧中断过（任何一段不短于 MAX_FRAME_GAP_MS）：说出最长的一段与总帧数', () => {
    expect(pageProblems(facts({ frames: [16, 32, 48, 3_048, 3_064] }), 60)).toEqual([
      `动画帧中断过：最长 ${PROBE_WINDOW_MS - 3_064} ms 没有一帧（共 5 帧；每一段都要短于 ${MAX_FRAME_GAP_MS} ms）`,
    ])
    const justUnder = Array.from({ length: 11 }, (_, index) => index * (MAX_FRAME_GAP_MS - 1))
    expect(pageProblems(facts({ frames: justUnder.filter(at => at < PROBE_WINDOW_MS) }), 60)).toEqual([])
  })

  it('交回结果时页面没有键盘焦点：说出来（文字文档的几步要在正文里放光标）；开始时没有、结束时有只作记录', () => {
    expect(pageProblems(facts({ focusedAtEnd: false }), 60)).toEqual([
      '交回结果时页面没有键盘焦点（document.hasFocus() 为假）：Safari 的窗口不在最前，或者有别的窗口挡在前面；文字文档的几步要在正文里放光标',
    ])
    expect(pageProblems(facts({ focusedAtStart: false }), 60)).toEqual([])
  })
})

describe('桌面的检查（desktopProblems）：与自检用同一套读法与门槛', () => {
  it('读得出空闲与锁屏、屏幕没锁、等到了空闲、期间没人操作、结束时也没锁：没有问题', () => {
    expect(desktopProblems(DESKTOP, 10, 120)).toEqual([])
  })

  it('读不出空闲或锁屏、ioreg 的输出里没有 HIDIdleTime、屏幕锁着：各说一句', () => {
    expect(desktopProblems({ idle: { error: 'spawn ioreg ENOENT' }, locked: { error: 'spawn ioreg ENOENT' } }, 10, 120)).toEqual([
      '读不出用户多久没有操作（ioreg）：spawn ioreg ENOENT',
      '读不出屏幕锁没锁（ioreg）：spawn ioreg ENOENT',
    ])
    expect(desktopProblems({ idle: { value: undefined }, locked: { value: true } }, 10, 120)).toEqual([
      '读不出用户多久没有操作：ioreg 的输出里没有 HIDIdleTime',
      '屏幕锁着（或者这次登录不在控制台上）：Safari 的页面都是隐藏的',
    ])
  })

  it('等不到空闲、期间有人操作、结束时锁了或读不出来：各说一句', () => {
    expect(desktopProblems({ ...DESKTOP, idleReached: false }, 10, 120)).toEqual(['等了 120 秒，用户一直不空闲（要空闲满 10 秒，与自检的门槛相同）'])
    expect(desktopProblems({ ...DESKTOP, returnedAt: '2026-12-04T09:00:05.000Z' }, 10, 120)).toEqual(['探测期间用户回来了（2026-12-04T09:00:05.000Z，键盘、鼠标有了操作）：自检遇到这种情况作废'])
    expect(desktopProblems({ ...DESKTOP, lockedAtEnd: { value: true } }, 10, 120)).toEqual(['探测结束时屏幕锁着（或者这次登录不在控制台上）'])
    expect(desktopProblems({ ...DESKTOP, lockedAtEnd: { error: 'timeout' } }, 10, 120)).toEqual(['探测结束时读不出屏幕锁没锁（ioreg）：timeout'])
  })

  it('等完空闲、打开 Safari 之前屏幕锁上了或读不出来：各说一句（这时不打开 Safari）', () => {
    expect(desktopProblems({ ...DESKTOP, lockedAfterIdle: { value: false } }, 10, 120)).toEqual([])
    expect(desktopProblems({ ...DESKTOP, lockedAfterIdle: { value: true } }, 10, 120)).toEqual(['等完空闲之后屏幕锁着（或者这次登录不在控制台上）：Safari 的页面都是隐藏的'])
    expect(desktopProblems({ ...DESKTOP, lockedAfterIdle: { error: 'timeout' } }, 10, 120)).toEqual(['等完空闲之后读不出屏幕锁没锁（ioreg）：timeout'])
  })
})

describe('会话保护在运行（sessionGuardOf）：读本轮台账', () => {
  const baseline = { consoleUid: 501, windowServer: { pid: 1 }, loginwindow: { pid: 2 } }
  const monitoring = { kind: 'native', desktopSession: { version: 1, status: 'monitoring', baseline, readCount: 2 } }

  it('按 native 登记、会话保护在监视并有基线：没有问题，台账里的状态记进结果', () => {
    expect(sessionGuardOf(monitoring)).toEqual({ record: { kind: 'native', status: 'monitoring', readCount: 2 } })
  })

  it('登记的类型不是 native、会话保护不在监视或没有基线：说明原因（探测的准备阶段失败）', () => {
    expect(sessionGuardOf({ kind: 'unit', desktopSession: { version: 1, status: 'not-applicable', reason: 'non-browser-kind' } })).toHaveProperty('problem', '这次按 unit 登记：探测要经 run.py 按 native 登记（会话保护守着桌面会话）')
    expect(sessionGuardOf({ ...monitoring, desktopSession: { version: 1, status: 'stopped', readCount: 1 } })).toHaveProperty('problem', '会话保护的状态是 stopped（应当是 monitoring）')
    expect(sessionGuardOf({ ...monitoring, desktopSession: { version: 1, status: 'monitoring', readCount: 1 } })).toHaveProperty('problem', '会话保护在监视却没有基线（WindowServer 与 loginwindow）')
    expect(sessionGuardOf({ kind: 'native' })).toHaveProperty('problem', '台账里没有会话保护的记录（desktopSession）')
  })
})

describe('结论与 GitHub 的输出、注解', () => {
  it('没有问题就能跑；有问题时原因是各项问题连起来', () => {
    expect(conclusionOf([])).toEqual({ usable: true, reason: USABLE_REASON })
    expect(conclusionOf(['甲', '乙'])).toEqual({ usable: false, reason: '甲；乙' })
  })

  it('步骤的输出：usable 与一行的 reason', () => {
    expect(githubOutputOf({ usable: true, reason: USABLE_REASON })).toBe(`usable=true\nreason=${USABLE_REASON}\n`)
    expect(githubOutputOf({ usable: false, reason: '第一行\r\n第二行' })).toBe('usable=false\nreason=第一行 第二行\n')
  })

  it('在 GitHub Actions 里结论要交给工作流：有 GITHUB_OUTPUT 就写它、并打注解；在 GitHub Actions 里却没有 GITHUB_OUTPUT 是准备阶段的问题（不让自检被悄悄跳过）', () => {
    expect(githubTargetsOf({ GITHUB_ACTIONS: 'true', GITHUB_OUTPUT: '/runner/_temp/out' })).toEqual({ targets: { output: '/runner/_temp/out', annotate: true } })
    expect(githubTargetsOf({})).toEqual({ targets: { output: undefined, annotate: false } })
    expect(githubTargetsOf({ GITHUB_OUTPUT: '/tmp/out' })).toEqual({ targets: { output: '/tmp/out', annotate: false } })
    const missing = '在 GitHub Actions 里却没有 GITHUB_OUTPUT：结论交不给工作流，自检会被悄悄跳过'
    expect(githubTargetsOf({ GITHUB_ACTIONS: 'true' })).toEqual({ problem: missing })
    expect(githubTargetsOf({ GITHUB_ACTIONS: 'true', GITHUB_OUTPUT: '' })).toEqual({ problem: missing })
  })

  it('注解：能跑是 notice，不能跑是 warning；% 与换行按 GitHub 的写法转义', () => {
    expect(annotationOf({ usable: true, reason: USABLE_REASON })).toBe(`::notice title=真实 Safari 探测::能跑：${USABLE_REASON}`)
    expect(annotationOf({ usable: false, reason: '100% 挡住\n了' })).toBe('::warning title=真实 Safari 探测::不能跑：100%25 挡住%0A了')
  })
})
