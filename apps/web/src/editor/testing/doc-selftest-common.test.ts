// 文字文档页面自检共用的“点保存”（doc-selftest-common.ts 的 checkSaveButton，M6-P3 S9）：托管 Mac #23 的真实 Safari 上，页面主线程停了
// 十几秒，心跳到了 10 秒的时限，页面照设计先停住保存、约 2 秒之后重新核对编辑权。这一会儿“保存”是灰的（aria-disabled），自检的合成点击
// 照样送到页面，得到一次“没做（stopped）”，被当成保存失败。人按不了灰的按钮：自检同样等它能按了再点；真的存不上照常不通过。
// 停顿正好落在点下去之后、页面正在重新核对编辑权的（M6-P6），这一次存不上，等能按了再点一次；别的没存上照实不通过。
// 其余的检查由 E2E 的校准覆盖（tests/e2e/specs/doc-editor/selftest.spec.ts）。
import type { AutosaveLogEntry } from './autosave-control.ts'
import type { DocSession } from './doc-selftest-common.ts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AUTOSAVE_CONTROL_GLOBAL, installAutosaveControl } from './autosave-control.ts'
import { checkSaveButton } from './doc-selftest-common.ts'
import { prepareAutosave } from './selftest-autosave.ts'
import { stallPage } from './stall.test-support.ts'

const DOCUMENT_ID = '01a0fb60-a504-7c95-8bdf-8aeaec893aaf'
const SNAPSHOT = '{"id":"doc-1","body":{"dataStream":"正文\\r\\n"}}'
const LIMITS = { captureQuietMs: 1000, captureMaxMs: 3000, captureSpacingFactor: 10, uploadQuietMs: 2000, uploadMaxMs: 15_000, retryInitialMs: 2000, retryMaxMs: 60_000 }
const SAVED_CONTENT = { problems: () => [], wrong: '服务器上存下的内容不对', right: '正文是预期的' }

/** 页头的一个按钮。jsdom 不做布局：给它一个布局的方框 */
function headerButton(name: string, disabled: boolean): HTMLButtonElement {
  const button = document.createElement('button')
  button.textContent = name
  button.setAttribute('aria-disabled', String(disabled))
  vi.spyOn(button as Element, 'getClientRects').mockReturnValue([{ x: 0, y: 0, width: 10, height: 10 }] as unknown as DOMRectList)
  return button
}

/**
 * 一份假的编辑器页：页头有“保存”与“退出编辑”，点“保存”时同真实的页面——灰的时候照样收到点击，得到一次没做；能按时发一次保存。
 * lateFirst 时第一次点下去 10 秒之后才有结果：rechecking 是在途的心跳到了时限，这一次没做，页面当作连不上，两个按钮都灰，2 秒之后重新核对完
 * 编辑权再恢复；server-error 是服务器报错，按钮照样能按。另几种都是心跳也到了时限、按钮灰过，可是这一次没存上是因为别的：
 * both 是服务器报错，superseded 是被别的保存取代，silent 是一直没有结果
 */
function editingPage(options: { readonly disabled: boolean, readonly status?: number, readonly lateFirst?: 'rechecking' | 'server-error' | 'both' | 'superseded' | 'silent' }) {
  let revision = 1
  let save = 'dirty'
  const button = headerButton('保存', options.disabled)
  const exit = headerButton('退出编辑', false)
  const chrome = document.createElement('div')
  const surface = document.createElement('div')
  surface.setAttribute('data-editor-access', 'edit')
  chrome.append(button, exit)
  document.body.append(chrome, surface)

  // 服务器：保存、读内容、读修订号
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit): Promise<Response> => {
    const path = new URL(input, location.href).pathname
    if (init?.method === 'PUT') {
      if (options.status !== undefined)
        return new Response('', { status: options.status })
      revision += 1
      return Response.json({})
    }
    return path.endsWith('/content') ? new Response(SNAPSHOT) : Response.json({ revision, formulasPending: false })
  })

  const installed = installAutosaveControl(window, LIMITS)
  installed.attach({ flush: async () => ({ edits: true, formulas: true, outcome: undefined }) })
  prepareAutosave({ mode: 'held' })
  const uploaded = (outcome: Extract<AutosaveLogEntry, { kind: 'upload' }>['outcome'], seq: number | undefined): void => {
    installed.observe({ kind: 'upload', trigger: 'save-button', startedAt: performance.now(), at: performance.now(), seq, outcome })
  }
  let clicks = 0
  button.addEventListener('click', () => {
    clicks += 1
    if (button.getAttribute('aria-disabled') === 'true') {
      uploaded({ kind: 'skipped', reason: 'stopped' }, undefined)
      return
    }
    if (options.lateFirst !== undefined && clicks === 1) {
      const outcome = {
        'rechecking': { kind: 'skipped', reason: 'stopped' },
        'server-error': { kind: 'failed', failure: { kind: 'retry' } },
        'both': { kind: 'failed', failure: { kind: 'retry' } },
        'superseded': { kind: 'skipped', reason: 'superseded' },
        'silent': undefined,
      }[options.lateFirst]
      const disabled = (value: boolean): void => {
        for (const each of [button, exit])
          each.setAttribute('aria-disabled', String(value))
      }
      setTimeout(() => {
        disabled(options.lateFirst !== 'server-error')
        if (outcome !== undefined)
          uploaded(outcome, 1)
        setTimeout(disabled, 2_000, false)
      }, 10_000)
      return
    }
    void window.fetch(`/api/documents/${DOCUMENT_ID}/content?requestId=request-1&localSeq=1&formulasPending=false`, { method: 'PUT' }).then((response) => {
      if (!response.ok) {
        uploaded({ kind: 'failed', failure: { kind: 'retry' } }, 1)
        return
      }
      save = 'clean'
      uploaded({ kind: 'saved', requestId: 'request-1' }, 1)
    })
  })

  const session = {
    host: { documentId: DOCUMENT_ID, chrome, surface, view: () => ({ mode: 'editing', surface: 'steady', save }) },
    probe: { changeSeq: () => 1, snapshot: () => SNAPSHOT },
    openedRevision: 1,
    checks: [],
    timings: [],
    deadline: Number.POSITIVE_INFINITY,
    budgetMs: 180_000,
  } as unknown as DocSession
  return { session, button, clicks: () => clicks, observe: installed.observe }
}

afterEach(() => {
  document.body.replaceChildren()
  // 换回原来的 fetch：自检记保存请求时在假的 fetch 外面又包了一层，一并去掉
  vi.unstubAllGlobals()
  delete (window as unknown as Record<string, unknown>)[AUTOSAVE_CONTROL_GLOBAL]
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('文字文档的页面自检点“保存”', () => {
  it('页面停顿之后正在重新核对编辑权，“保存”是灰的：等它能按了才点，存上', async () => {
    const page = editingPage({ disabled: true })
    const checking = checkSaveButton(page.session, SAVED_CONTENT)
    await new Promise(resolve => setTimeout(resolve, 60))
    expect(page.clicks()).toBe(0)
    page.button.setAttribute('aria-disabled', 'false')
    await checking
    expect(page.session.checks).toEqual([{ id: 'save.button', pass: true, detail: '点“保存”之后上传存上（保存按钮，序号 1），保存状态 clean；服务器上的内容与内存里的相同，正文是预期的，修订号 2', ms: expect.any(Number) as number }])
    expect(page.clicks()).toBe(1)
  })

  it('点下去之后整页停住，在途的心跳到了时限、这一次没做：等能按了再点一次，存上；说明里写第一次的原因与停了多久', async () => {
    vi.useFakeTimers()
    const page = editingPage({ disabled: false, lateFirst: 'rechecking' })
    const checking = checkSaveButton(page.session, SAVED_CONTENT)
    await vi.advanceTimersByTimeAsync(10)
    stallPage(15_600)
    await vi.advanceTimersByTimeAsync(3_000)
    expect(await checking).toBe(true)
    expect(page.session.checks[0]?.detail).toMatch(/^点“保存”（整页停住，页面先停住保存、重新核对编辑权，第一次没做（stopped）：自动保存出了问题：上传（保存按钮，序号 1，没做（stopped）.*；等能按了又点了一次）之后上传存上（保存按钮，序号 1），保存状态 clean；.*修订号 2（其间整页停住 15.6 秒，没有算进时限）$/)
    expect(page.clicks()).toBe(2)
  })

  it.each([20, 400])('连着停两次，中间页面只跑了 %i 毫秒，第二次醒来编辑权已经核对完：见过“保存”变灰，照样再点一次', async (between) => {
    vi.useFakeTimers()
    const page = editingPage({ disabled: false, lateFirst: 'rechecking' })
    const checking = checkSaveButton(page.session, SAVED_CONTENT)
    await vi.advanceTimersByTimeAsync(10)
    stallPage(15_600)
    await vi.advanceTimersByTimeAsync(between)
    expect(page.button.getAttribute('aria-disabled')).toBe('true')
    stallPage(15_600)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(await checking).toBe(true)
    expect(page.clicks()).toBe(2)
    expect(page.session.clickedAgain).toBe(1)
  })

  it.each([
    { lateFirst: 'server-error', why: '服务器报错' },
    { lateFirst: 'both', why: '服务器报错，页面同时也停住了保存' },
  ] as const)('整页停住过，醒来得到的是$why：照常不通过，不再点', async ({ lateFirst }) => {
    vi.useFakeTimers()
    const page = editingPage({ disabled: false, lateFirst })
    const checking = checkSaveButton(page.session, SAVED_CONTENT)
    await vi.advanceTimersByTimeAsync(10)
    stallPage(15_600)
    await vi.advanceTimersByTimeAsync(3_000)
    expect(await checking).toBe(false)
    expect(page.session.checks[0]?.detail).toMatch(/^自动保存出了问题：上传（保存按钮，序号 1，失败（retry））；.*（其间整页停住 15.6 秒，没有算进时限）$/)
    expect(page.clicks()).toBe(1)
  })

  it.each([
    { lateFirst: 'superseded', why: '没做，是因为被别的保存取代', detail: /^自动保存出了问题：上传（保存按钮，序号 1，没做（superseded））；/ },
    { lateFirst: 'silent', why: '一直没有结果', detail: /^20 秒内自动保存没有把序号 1 之前的修改上传/ },
  ] as const)('整页停住过，页面也停住过保存，可是这一次$why：照常不通过，不再点', async ({ lateFirst, detail }) => {
    vi.useFakeTimers()
    const page = editingPage({ disabled: false, lateFirst })
    const checking = checkSaveButton(page.session, SAVED_CONTENT)
    await vi.advanceTimersByTimeAsync(10)
    stallPage(15_600)
    await vi.advanceTimersByTimeAsync(25_000)
    expect(await checking).toBe(false)
    expect(page.session.checks[0]?.detail).toMatch(detail)
    expect(page.clicks()).toBe(1)
  })

  it('页面一直在跑、心跳没有回应：这一次没做，照常不通过，不再点', async () => {
    vi.useFakeTimers()
    const page = editingPage({ disabled: false, lateFirst: 'rechecking' })
    const checking = checkSaveButton(page.session, SAVED_CONTENT)
    await vi.advanceTimersByTimeAsync(13_000)
    expect(await checking).toBe(false)
    expect(page.session.checks[0]?.detail).toMatch(/^自动保存出了问题：上传（保存按钮，序号 1，没做（stopped））；/)
    expect(page.clicks()).toBe(1)
  })

  it('点之前就有没存上、捕获出错的记录：照常不通过，不在第一次点之前清掉', async () => {
    const page = editingPage({ disabled: false })
    page.observe({ kind: 'capture-failed', trigger: 'quiet', at: performance.now() })
    expect(await checkSaveButton(page.session, SAVED_CONTENT)).toBe(false)
    expect(page.session.checks[0]?.detail).toMatch(/^自动保存出了问题：捕获/)
  })

  it('能按、真的没存上：照常不通过，说明是哪一次上传', async () => {
    const page = editingPage({ disabled: false, status: 503 })
    expect(await checkSaveButton(page.session, SAVED_CONTENT)).toBe(false)
    expect(page.session.checks[0]?.detail).toMatch(/^自动保存出了问题：上传（保存按钮，序号 1，失败（retry））；/)
    expect(page.clicks()).toBe(1)
  })
})
