// 文字文档的性能实测（M6-P6；计划书 §12.1、§12.2，总设计 §2.2 第 15 条）。不进常规的 E2E 与 CI，机器空闲时跑：
// pnpm --filter @nerve-office/e2e run measure:doc（先构建后端与测试构建；三个浏览器依次跑，一个工作进程，不重试）。
// 样本是 support/doc-perf-sample.ts 的两份：约 2 万汉字的一份（标题、列表、8 张表格、10 张图片），以及同样写法、快照约 1 MiB 的一份。
// 1. 打开：第一次打开，再刷新 OPENS 次。起点是导航开始，记主画布挂上（Rendered）与可以操作（ready）的时刻；
// 2. 键入与组字（2 万字）：每次按键、每次组合更新，从事件的 timeStamp 到光标右边那一段画布变了为止，隔 350 毫秒一次，不排队
//    （M0-P5 “画出来”的口径，spikes/m0/e2e/v13-perf.spec.ts，取画布的位置改为在事件到达时定下）；再每 40 毫秒键入一个字，记主线程最长的一次阻塞；
// 3. 保存（两份样本）：改一处、停下，等到“已保存在本机”与“已保存到云端”，ROUNDS 次。记停下到存在本机、捕获的同步耗时、捕获到存上云端、
//    一次上传从开始调度到收到回应（含排队与准备请求；本机回环，是服务端处理耗时的上界）。自动保存照常运行，持久目录与真实的发件箱 Worker；
// 4. 同 3，1 MiB 的一份，网络加上 100 毫秒往返、20 Mbps（CDP，只有 Chromium 内核）。
// 结果写在 measure/test-results/doc/<浏览器>-<哪一项>.json（下一次实测覆盖）。
// 次数：MEASURE_DOC_ROUNDS（默认 20，正式的报告至少 20）。用到探针与自动保存的日志，只能对测试构建跑
import type { BrowserContext, Page } from '@playwright/test'
import type { SwitchTimingRecorder } from '../../../apps/web/src/editor/testing/switch-timing.ts'
import { Buffer } from 'node:buffer'
import { mkdirSync, writeFileSync } from 'node:fs'
import { arch, cpus, loadavg, platform, release, totalmem } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { DOC_SWITCH_TIMING_OPTIONS, installSwitchTiming, summarizeSwitch } from '../../../apps/web/src/editor/testing/switch-timing.ts'
import { autosaveLog, capturesOf, clearAutosaveLog, uploadsOf } from '../support/autosave.ts'
import { startComposition } from '../support/composition.ts'
import { createUser } from '../support/database.ts'
import { wait } from '../support/doc-editing.ts'
import { commitGroup, composingGroups, dispatchImeGroups } from '../support/doc-ime.ts'
import { DOC_PERF_LARGE_SCALE, DOC_PERF_SCALE, docPerfTemplate } from '../support/doc-perf-sample.ts'
import { focusDoc } from '../support/doc-probe.ts'
import { createRoundtripDocument, uploadRoundtripImages } from '../support/doc-roundtrip-documents.ts'
import { ROUNDTRIP_IMAGES, ROUNDTRIP_UNIT_PLACEHOLDER } from '../support/doc-roundtrip.ts'
import { chooseAutosave, expect, test } from '../support/fixtures.ts'
import { managedOutputPath } from '../support/managed-output.ts'
import { distribution } from '../support/measure-stats.ts'
import { firstPage, launchPersistentProfile } from '../support/persistent-profile.ts'
import { loginThroughApi } from '../support/session.ts'
import { exitEditing, openAndEnterEditing, saveStatus, waitForEditorAccess } from '../support/sheet.ts'

// 性能测量保持原生存储与 HTTP 缓存。要编辑的几条用下面自己建的持久目录：WebKit 的临时上下文读不出本机存储，页面按设计不让进入编辑
test.use({ webkitStorage: 'temporary' })
test.describe.configure({ timeout: 15 * 60_000 })

const ROUNDS = Number(process.env.MEASURE_DOC_ROUNDS ?? '20')
/** 第一次打开之后再刷新几次 */
const OPENS = 5
/** 两次按键（组合更新）之间停多久：画完再按下一个（照 M0） */
const KEY_GAP_MS = 350
const RESULTS_DIR = managedOutputPath('doc')

const [FIRST_IMAGE, SECOND_IMAGE] = ROUNDTRIP_IMAGES.map(image => image.placeholder)
const PLACEHOLDERS = { unitId: ROUNDTRIP_UNIT_PLACEHOLDER, images: [FIRST_IMAGE ?? '', SECOND_IMAGE ?? ''] as const }
const SAMPLES = {
  '20k': docPerfTemplate(DOC_PERF_SCALE, PLACEHOLDERS),
  '1m': docPerfTemplate(DOC_PERF_LARGE_SCALE, PLACEHOLDERS),
} as const
type SampleId = keyof typeof SAMPLES

/** 一项的结果写成文件，连同机器、负载与样本的大小 */
function write(project: string, name: string, sample: SampleId, report: object): void {
  mkdirSync(RESULTS_DIR, { recursive: true })
  const host = { platform: platform(), release: release(), arch: arch(), cpu: cpus()[0]?.model, cores: cpus().length, memoryBytes: totalmem(), node: process.version }
  const document = { id: sample, bytes: Buffer.byteLength(SAMPLES[sample], 'utf8') }
  writeFileSync(join(RESULTS_DIR, `${project}-${name}.json`), `${JSON.stringify({ format: 'nerve-office.doc-measure.v1', project, name, document, host, load: loadavg(), finishedAt: new Date().toISOString(), ...report }, null, 2)}\n`)
}

/** 新建一位作者、登录，经接口存进样本；交回文档 id */
async function prepared(page: Page, prefix: string, sample: SampleId): Promise<string> {
  await loginThroughApi(page, await createUser(prefix, '作者'))
  return (await createRoundtripDocument(page, SAMPLES[sample], await uploadRoundtripImages(page))).documentId
}

// ---- 打开 ----

interface OpenTiming {
  /** 主画布挂上 */
  readonly rendered: number
  /** 可以操作 */
  readonly ready: number
}

async function openTiming(page: Page, navigate: () => Promise<unknown>): Promise<OpenTiming> {
  await navigate()
  await waitForEditorAccess(page, 'read', 'steady')
  const { marks, resources } = await page.evaluate((name) => {
    const recorder = (window as unknown as Record<string, SwitchTimingRecorder | undefined>)[name]
    if (recorder === undefined)
      throw new Error('页面里没有计时的记录器')
    return { marks: recorder.marks(), resources: recorder.resources() }
  }, DOC_SWITCH_TIMING_OPTIONS.globalName)
  const { rendered, ready } = summarizeSwitch('open', marks, resources)
  if (rendered === null || ready === null)
    throw new Error('没有记到主画布挂上或者可以操作的时刻')
  return { rendered, ready }
}

for (const sample of ['20k', '1m'] as const) {
  test(`打开（${sample}）：第一次，再刷新 ${OPENS} 次`, async ({ page }, testInfo) => {
    await page.addInitScript(installSwitchTiming, DOC_SWITCH_TIMING_OPTIONS)
    const id = await prepared(page, `pf-open-${sample}`, sample)
    const first = await openTiming(page, async () => page.goto(`/documents/${id}`))
    const later: OpenTiming[] = []
    for (let round = 0; round < OPENS; round += 1)
      later.push(await openTiming(page, async () => page.reload()))
    expect(later).toHaveLength(OPENS)
    write(testInfo.project.name, `open-${sample}`, sample, { first, later, summary: { rendered: distribution(later.map(entry => entry.rendered)), ready: distribution(later.map(entry => entry.ready)) } })
  })
}

// ---- 键入与组字 ----

interface PaintLog {
  readonly key: number[]
  readonly update: number[]
  /** 2 秒之内光标右边没有变化的次数 */
  missed: number
}

/** 光标放到正文中间、不在表格里、前后都是汉字的一处 */
async function caretInMiddle(page: Page): Promise<void> {
  await focusDoc(page)
  await page.evaluate(() => {
    const document = window.__nerveDocProbe?.document
    if (document === undefined)
      throw new Error('页面里没有文字文档的探针')
    const { dataStream, tables = [] } = document.getBody() as { dataStream: string, tables?: { startIndex: number, endIndex: number }[] }
    const hanzi = /[\u4E00-\u9FFF]/
    for (let at = Math.floor(dataStream.length / 2); at < dataStream.length; at += 1) {
      if (!tables.some(table => at > table.startIndex && at < table.endIndex) && hanzi.test(dataStream[at - 1] ?? '') && hanzi.test(dataStream[at] ?? '')) {
        document.setSelection(at, at)
        return
      }
    }
    throw new Error('正文中间找不到合适的位置')
  })
  await wait(page, 500)
}

/** 装上“画出来”的记录：事件的 timeStamp 到光标右边那一段画布变了为止 */
async function watchPaint(page: Page): Promise<void> {
  await page.evaluate(() => {
    const paint: PaintLog = { key: [], update: [], missed: 0 }
    ;(window as unknown as { __docPaint: PaintLog }).__docPaint = paint
    const canvas = document.querySelector<HTMLCanvasElement>('canvas#univer-doc-main-canvas')
    const context = canvas?.getContext('2d')
    const caret = document.getElementById(`univer-doc-selection-container-${window.__nerveDocProbe?.document.getId()}`)
    if (canvas === null || context === null || context === undefined || caret === null)
      throw new Error('页面里没有文字文档的画布或者光标')
    // 光标右边 3～240 像素、一行高的一块（避开光标自己的闪烁）。位置在事件到达时定下，不跟着光标走：光标与正文在同一帧里一起移动时，
    // 跟着光标取的那一块前后一模一样，要等下一次按键才认得出变化（M0 的写法就有这个毛病，量出来会多一个按键间隔）
    const besideCaret = (): readonly [number, number, number, number] => {
      const box = canvas.getBoundingClientRect()
      const { left, top } = caret.getBoundingClientRect()
      const scaleX = canvas.width / box.width
      const scaleY = canvas.height / box.height
      return [Math.max(0, Math.round((left - box.left + 3) * scaleX)), Math.max(0, Math.round((top - box.top) * scaleY)), Math.round(240 * scaleX), Math.round(22 * scaleY)]
    }
    const digest = (region: readonly [number, number, number, number]): number => {
      const { data } = context.getImageData(...region)
      let value = 0
      for (let index = 0; index < data.length; index += 8)
        value = (Math.imul(value, 31) + (data[index] ?? 0) + (data[index + 1] ?? 0) * 3 + (data[index + 2] ?? 0) * 7) >>> 0
      return value
    }
    const watch = (bucket: number[], from: number): void => {
      const region = besideCaret()
      const before = digest(region)
      const poll = (): void => {
        if (digest(region) !== before)
          bucket.push(performance.now() - from)
        else if (performance.now() - from < 2_000)
          requestAnimationFrame(poll)
        else
          paint.missed += 1
      }
      requestAnimationFrame(poll)
    }
    document.addEventListener('keydown', (event) => {
      if (!event.isComposing && event.keyCode !== 229)
        watch(paint.key, event.timeStamp)
    }, true)
    document.addEventListener('compositionupdate', event => watch(paint.update, event.timeStamp), true)
  })
}

/** 组字一次：四次更新、选定“中”，每步之后停 KEY_GAP_MS。Chromium 内核经 CDP 驱动浏览器自己的组字，WebKit 派发合成的事件（照 M0） */
async function compose(page: Page, browserName: string): Promise<void> {
  const updates = ['z', 'zh', 'zho', 'zhon']
  if (browserName === 'webkit') {
    for (const group of composingGroups(updates)) {
      await dispatchImeGroups(page, [group])
      await wait(page, KEY_GAP_MS)
    }
    await dispatchImeGroups(page, [commitGroup('webkit', '中')])
  }
  else {
    const composition = await startComposition(page, browserName)
    for (const text of updates) {
      await composition.update(text)
      await wait(page, KEY_GAP_MS)
    }
    await composition.commit('中')
  }
  await wait(page, KEY_GAP_MS)
}

/** 每 40 毫秒键入一个字，主线程最长的一次阻塞（相邻两次 0 毫秒定时器之间最长隔多久） */
async function longestBlockWhileTyping(page: Page): Promise<number> {
  await page.evaluate(() => {
    let longest = 0
    let last = performance.now()
    const timer = setInterval(() => {
      const now = performance.now()
      longest = Math.max(longest, now - last)
      last = now
    }, 0)
    ;(window as unknown as { __docLongestBlock: () => number }).__docLongestBlock = () => {
      clearInterval(timer)
      return longest
    }
  })
  await page.keyboard.type('abcdefghij0123456789klmnopqrst', { delay: 40 })
  await wait(page, 500)
  return page.evaluate(() => (window as unknown as { __docLongestBlock: () => number }).__docLongestBlock())
}

test('键入与组字（2 万字）：到画出来的耗时；快速键入时主线程最长的阻塞', async ({ playwright, browserName, cspViolations, pageErrors }, testInfo) => {
  const context = await launchPersistentProfile(playwright[browserName], testInfo, 'typing', { cspViolations, pageErrors }, true)
  try {
    await chooseAutosave(context, 'running')
    const page = await firstPage(context)
    const id = await prepared(page, 'pf-typing', '20k')
    await openAndEnterEditing(page, id, 'steady')
    await caretInMiddle(page)
    await watchPaint(page)
    await page.keyboard.type('abcdefghijklmnopqrst', { delay: KEY_GAP_MS })
    await wait(page, 800)
    for (let round = 0; round < 5; round += 1)
      await compose(page, browserName)
    const paint = await page.evaluate(() => (window as unknown as { __docPaint: PaintLog }).__docPaint)

    // 重新打开：画出来的记录每帧读画布，不能混进阻塞的测量。先退出编辑、存上，编辑权才空得出来
    await exitEditing(page)
    await openAndEnterEditing(page, id, 'steady')
    await caretInMiddle(page)
    const longestBlockMs = await longestBlockWhileTyping(page)
    write(testInfo.project.name, 'typing', '20k', { summary: { key: distribution(paint.key), update: distribution(paint.update), missed: paint.missed, longestBlockMs }, samples: paint })
    expect(paint.key.length, '键入都量到了').toBeGreaterThanOrEqual(18)
    expect(paint.update.length, '组合更新都量到了').toBeGreaterThanOrEqual(18)
  }
  finally {
    await context.close()
  }
})

// ---- 保存 ----

interface SaveSample {
  /** 停下到“已保存在本机” */
  readonly localSavedMs: number
  /** 捕获的同步耗时（阻塞界面） */
  readonly captureMs: number
  /** 开始捕获到“已保存到云端” */
  readonly captureToCloudMs: number
  /** 一次上传从开始调度到收到回应：含排队与准备请求 */
  readonly requestMs: number
}

/** 改一处、停下：正文中间那一段的末尾插入几个字，等本机与云端都存上；时刻都是页面的 performance.now() */
async function editAndWaitSaved(page: Page, text: string): Promise<{ readonly startedAt: number, readonly localAt: number, readonly cloudAt: number }> {
  return page.evaluate(async text => new Promise((resolve, reject) => {
    const local = document.querySelector('[data-slot="local-save-status"]')
    const cloud = document.querySelector('[data-slot="header-status"]')
    // 经 docs 的 Facade 插入（FDocument.insertText）：探针的类型只声明了入口清单用到的部分
    const doc = window.__nerveDocProbe?.document as unknown as { readonly getBody: () => { readonly paragraphs?: readonly { readonly startIndex: number }[] }, readonly insertText: (index: number, text: string) => boolean } | undefined
    const { paragraphs = [] } = doc?.getBody() ?? {}
    const at = paragraphs[Math.floor(paragraphs.length / 2)]?.startIndex
    if (local === null || cloud === null || doc === undefined || at === undefined) {
      reject(new Error('页面里没有保存状态、探针或者段落'))
      return
    }
    let startedAt = 0
    let localAt = 0
    let sawLocalPending = false
    let sawCloudPending = false
    let timeout: ReturnType<typeof setTimeout> | undefined
    // 改动之后先离开“已保存”、再回到“已保存”才算：本机、云端各看各的
    const observer = new MutationObserver(() => {
      const localSaved = local.getAttribute('data-local-save-state') === 'saved'
      const cloudSaved = cloud.textContent === '已保存到云端'
      sawLocalPending ||= !localSaved
      sawCloudPending ||= !cloudSaved
      if (sawLocalPending && localSaved && localAt === 0)
        localAt = performance.now()
      if (localAt === 0 || !sawCloudPending || !cloudSaved)
        return
      observer.disconnect()
      clearTimeout(timeout)
      resolve({ startedAt, localAt, cloudAt: performance.now() })
    })
    timeout = setTimeout(() => {
      observer.disconnect()
      reject(new Error(`30 秒内没有存上：本机 ${local.getAttribute('data-local-save-state')}，云端“${cloud.textContent}”`))
    }, 30_000)
    observer.observe(local, { attributes: true })
    observer.observe(cloud, { childList: true, characterData: true, subtree: true })
    startedAt = performance.now()
    doc.insertText(at, text)
  }), text)
}

/** 改一处、等存上，从自动保存的日志里取出这一轮的捕获与上传 */
async function saveOnce(page: Page, text: string): Promise<SaveSample> {
  await clearAutosaveLog(page)
  const { startedAt, localAt, cloudAt } = await editAndWaitSaved(page, text)
  const log = await autosaveLog(page)
  const capture = capturesOf(log).findLast(entry => entry.at >= startedAt)
  const upload = uploadsOf(log).findLast(entry => entry.startedAt >= startedAt)
  if (capture === undefined || upload === undefined || upload.outcome.kind !== 'saved')
    throw new Error(`这一轮没有捕获，或者没有上传成功：${JSON.stringify(log)}`)
  // 日志里捕获的时刻是它结束的时刻，减去耗时才是开始
  const capturedFrom = capture.at - capture.durationMs
  return { localSavedMs: localAt - startedAt, captureMs: capture.durationMs, captureToCloudMs: cloudAt - capturedFrom, requestMs: upload.at - upload.startedAt }
}

/** 100 毫秒往返、20 Mbps（计划书 §12.2 的网络条件） */
async function slowNetwork(context: BrowserContext, page: Page): Promise<void> {
  const cdp = await context.newCDPSession(page)
  await cdp.send('Network.enable')
  const throughput = 20 * 1_000_000 / 8
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 100, downloadThroughput: throughput, uploadThroughput: throughput })
}

const METRICS = ['localSavedMs', 'captureMs', 'captureToCloudMs', 'requestMs'] as const

/** 四个目标（计划书 §12.2）：1 MiB 的按目标的上限核对，2 万字的一份只核对存在本机 */
function checkTargets(samples: readonly SaveSample[], sample: SampleId, slow: boolean): void {
  const p95 = (metric: (typeof METRICS)[number]): number | undefined => distribution(samples.map(entry => entry[metric]))?.p95
  expect(samples).toHaveLength(ROUNDS)
  expect.soft(p95('localSavedMs'), '停止修改到已保存在本机 p95 ≤ 2 秒').toBeLessThanOrEqual(2_000)
  if (sample !== '1m')
    return
  expect.soft(p95('captureMs'), '1 MiB 捕获的同步耗时 p95 ≤ 100 毫秒').toBeLessThanOrEqual(100)
  if (slow)
    expect.soft(p95('captureToCloudMs'), '100 毫秒往返、20 Mbps：捕获到已保存到云端 p95 ≤ 3 秒').toBeLessThanOrEqual(3_000)
  else
    expect.soft(p95('requestMs'), '1 MiB 保存请求（服务端处理耗时的上界）p95 ≤ 1 秒').toBeLessThanOrEqual(1_000)
}

const SAVE_CASES = [
  { id: 'save-20k', sample: '20k', slow: false, network: '本机回环' },
  { id: 'save-1m', sample: '1m', slow: false, network: '本机回环' },
  { id: 'save-1m-slow', sample: '1m', slow: true, network: '100 毫秒往返、20 Mbps' },
] as const

for (const { id: name, sample, slow, network } of SAVE_CASES) {
  test(`保存（${sample}，${network}）：停下到存在本机、捕获到存上云端，${ROUNDS} 次`, async ({ playwright, browserName, cspViolations, pageErrors }, testInfo) => {
    // eslint-disable-next-line playwright/no-skipped-test -- 限速经 CDP，WebKit 没有这个接口；WebKit 上的保存由不限速的两条量
    test.skip(slow && browserName !== 'chromium', '限速经 CDP，只有 Chromium 内核有')
    const context = await launchPersistentProfile(playwright[browserName], testInfo, name, { cspViolations, pageErrors }, true)
    const samples: SaveSample[] = []
    try {
      await chooseAutosave(context, 'running')
      const page = await firstPage(context)
      const id = await prepared(page, `pf-${name}`, sample)
      await openAndEnterEditing(page, id, 'steady')
      await expect(saveStatus(page)).toHaveText('已保存到云端')
      // eslint-disable-next-line playwright/no-conditional-in-test -- 三条用例只差网络条件
      if (slow)
        await slowNetwork(context, page)
      for (let round = 1; round <= ROUNDS; round += 1)
        samples.push(await saveOnce(page, `实测${round}`))
    }
    finally {
      try {
        const summary = Object.fromEntries(METRICS.map(metric => [metric, distribution(samples.map(entry => entry[metric]))]))
        write(testInfo.project.name, name, sample, { network, rounds: ROUNDS, summary, samples })
      }
      finally {
        await context.close()
      }
    }
    checkTargets(samples, sample, slow)
  })
}
