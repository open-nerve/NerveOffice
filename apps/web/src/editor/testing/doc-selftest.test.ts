// 文字文档的页面自检（doc-selftest.ts，M6-P2 S10 spec §3）的整体行为里不依赖编辑器的部分（同表格的 selftest.test.ts）：
// 开始时页面已经隐藏，每一项记为没有做、结果说明原因；开始时看得见就照常检查，页面不是这个场景要的样子时不往下做；
// 开始时暂停定时的自动保存；没有探针、不认识的场景、编辑器页没有就绪时不跑、说明原因；地址里的 next 不是本机的地址时不跑、不跳转。
// 各项检查本身由 E2E 的校准覆盖（tests/e2e/specs/doc-editor/selftest.spec.ts）。
import type { DocEditorProbe } from './doc-probe.ts'
import type { SelftestPageHost } from './doc-selftest.ts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AUTOSAVE_CONTROL_GLOBAL, installAutosaveControl } from './autosave-control.ts'
import { runDocSelftest, runDocSelftestAndReport } from './doc-selftest.ts'

const DOCUMENT_ID = '01a0fb60-a504-7c95-8bdf-8aeaec893aaf'

function host(overrides: Partial<SelftestPageHost> = {}): SelftestPageHost {
  return {
    documentId: DOCUMENT_ID,
    surface: document.createElement('div'),
    chrome: document.createElement('div'),
    startedAt: '2026-12-04T06:13:41.000Z',
    page: { state: 'ready', readOnly: true },
    view: () => ({ mode: 'reading', surface: 'steady' }),
    subscribe: () => () => {},
    visibility: () => ['2026-12-04T06:13:41.488Z visible', '2026-12-04T06:13:43.320Z hidden'],
    allowLeave: () => {},
    pageErrors: () => [],
    consoleErrors: () => [],
    ignoredNotices: () => [],
    firstLoad: () => ({ ready: 1200, steady: 4300 }),
    ...overrides,
  }
}

/** 只够自检开始时用的探针：文档的 id 与打开时的快照 */
const PROBE = {
  document: { getId: () => 'doc-1' },
  snapshot: () => '{"id":"doc-1","body":{"dataStream":"正文\\r\\n"}}',
  commands: () => [],
  contextMenus: () => [],
  viewState: () => undefined,
  changeSeq: () => 0,
} as unknown as DocEditorProbe

afterEach(() => {
  vi.restoreAllMocks()
  delete window.__nerveDocProbe
})

describe('文字文档的页面自检开始时页面已经隐藏', () => {
  it('doc-read-only 的每一项都记为没有做、说明被隐藏，结果交回"余下的检查没有做"', async () => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    window.__nerveDocProbe = PROBE
    const report = await runDocSelftest(host(), 'doc-read-only')
    expect(report.failure).toMatch(/^页面在 \S+ 被隐藏，余下的检查没有做$/)
    expect(report.checks.map(check => check.id)).toEqual([
      'page.read-only',
      'open.server-content',
      'open.no-change-attempts',
      'chrome.toolbar.absent',
      'context-menu.unmounted',
      'context-menu.absent',
      'entry.typing',
      'notice.wording',
      'entry.delete',
      'entry.paste',
      'entry.bold',
      'facade.heading',
      'facade.list',
      'facade.table',
      'facade.image',
      'shortcut.undo-redo',
      'notice.no-protection',
      'content.final',
      'server.unchanged',
    ])
    expect(report.checks.every(check => !check.pass && check.detail.startsWith('没有做：页面在') && check.ms === 0)).toBe(true)
  })
})

describe('开始时看得见：照常检查', () => {
  it.each(['doc-format', 'doc-composition', 'doc-slash', 'doc-paste'])('%s 要在编辑时跑：页面按阅读打开时第一项不通过、说明原因，余下的不做（不是记为没有做）', async (scenario) => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    window.__nerveDocProbe = PROBE
    const report = await runDocSelftest(host(), scenario)
    expect(report.checks).toEqual([{ id: 'page.editing', pass: false, detail: '页面没有进入编辑（挂接进入编辑没有成功：被别人占用、没有编辑的权限？）', ms: expect.any(Number) as number }])
    expect(report.failure).toBeUndefined()
    expect(report.scenario).toBe(scenario)
  })
})

describe('自检开始时暂停定时的自动保存（同表格：结果不依赖打开时的状态）', () => {
  afterEach(() => {
    delete (window as unknown as Record<string, unknown>)[AUTOSAVE_CONTROL_GLOBAL]
  })

  it('打开时照常、换过节奏的页面：开始时暂停定时的上传、换回默认的节奏（doc-composition 在准备时放开）', async () => {
    const defaults = { captureQuietMs: 1000, captureMaxMs: 3000, captureSpacingFactor: 10, uploadQuietMs: 2000, uploadMaxMs: 15_000, retryInitialMs: 2000, retryMaxMs: 60_000 }
    const { control } = installAutosaveControl(window, defaults)
    control.setLimits({ captureMaxMs: 50 })
    expect(control.held()).toBe(false)
    // 页面隐藏：各项都记为没有做，这里只看开始时的那一步
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    window.__nerveDocProbe = PROBE
    await runDocSelftest(host(), 'doc-read-only')
    expect(control.held()).toBe(true)
    expect(control.limits()).toEqual(defaults)
  })
})

describe('不跑的情形：说明原因，没有检查', () => {
  it('页面里没有文字文档的探针（不是测试构建）', async () => {
    const report = await runDocSelftest(host(), 'doc-read-only')
    expect(report.failure).toBe('页面里没有文字文档的探针（不是测试构建？）')
    expect(report.checks).toEqual([])
  })

  it('不认识的场景（表格的场景也不认）', async () => {
    window.__nerveDocProbe = PROBE
    const report = await runDocSelftest(host(), 'read-only-formulas')
    expect(report.failure).toBe('不认识的场景 read-only-formulas')
    expect(report.checks).toEqual([])
    expect(report.scenario).toBe('read-only-formulas')
  })

  it('编辑器页没有就绪：说明页面的状态', async () => {
    window.__nerveDocProbe = PROBE
    const report = await runDocSelftest(host({ page: { state: 'failed', detail: '载入失败' } }), 'doc-read-only')
    expect(report.failure).toBe('编辑器页没有就绪（failed：载入失败）')
    expect(report.checks).toEqual([])
  })
})

describe('按地址跑：场景在 selftest 里，结果带到 next', () => {
  afterEach(() => {
    document.body.replaceChildren()
    history.replaceState(null, '', '/')
  })

  it('没有 next：只跑、不跳转，交回结果', async () => {
    const page = `/documents/${DOCUMENT_ID}?selftest=doc-read-only`
    history.replaceState(null, '', page)
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    window.__nerveDocProbe = PROBE
    const report = await runDocSelftestAndReport(host())
    expect(report?.scenario).toBe('doc-read-only')
    expect(report?.checks[0]?.id).toBe('page.read-only')
    expect(`${window.location.pathname}${window.location.search}`).toBe(page)
  })

  it('next 不是本机的地址：不跑（不建结果）、不跳转，原因写在页面上，返回 undefined', async () => {
    const page = `/documents/${DOCUMENT_ID}?selftest=doc-format&next=${encodeURIComponent('https://collector.example/report?step=1')}`
    history.replaceState(null, '', page)
    window.__nerveDocProbe = PROBE
    const visibility = vi.fn(() => [])
    expect(await runDocSelftestAndReport(host({ visibility }))).toBeUndefined()
    expect(visibility).not.toHaveBeenCalled()
    expect(document.body.querySelector('[role="alert"]')?.textContent).toBe('页面自检没有运行：next 只能是本机的地址（http://127.0.0.1:<端口> 或 http://localhost:<端口>），这里是 https://collector.example')
    expect(`${window.location.pathname}${window.location.search}`).toBe(page)
  })
})
