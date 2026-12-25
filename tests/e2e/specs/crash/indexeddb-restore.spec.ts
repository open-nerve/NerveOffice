// 浏览器崩溃、重开之后发件箱的库没了，草稿从 OPFS 的镜像写回（M4-P1 设计 §3.8，S9 第 5 项）。写完第 1 份 → 结束整棵浏览器进程 → 重开（数据都在）、写完
// 第 2 份 → 再结束 → 重开，登记之前经删库的接口删掉发件箱的库（同 specs/outbox/mirror.spec.ts）。发件箱 Worker 登记之前比对镜像：
// - restored：镜像里合格的那一份写回库（连同写入者的记录——代次、writerId、高水位，与提示在同一个事务里），读回的是库没了之前最后写成的那一份，
//   库里恰好一条 restored 的提示，同一个写入者接着写照常；
// - lost：两个槽位都被破坏（探针的 corruptSlot）、库里也没有——库里恰好一条"本机草稿因浏览器存储损坏丢失"（lost）的提示，读回没有。
// 提示读出之后清除。
// 只在 Chromium 系上跑：崩溃之后丢库是 Chromium 的缺陷（UR-034，docs/upstream/UR-034-chromium-indexeddb-torn-log-wipe.md），WebKit 上没有；库被删
// 之后的恢复另由 specs/outbox/mirror.spec.ts 在三个浏览器上核对。原来用崩溃工具的 tearIndexedDbLog 让 Chromium 自己删库，159.0.8154.112 起
// 上游关掉了 LevelDB 的日志复用，造不出来了：M6-P3 改用删库的接口，写回与丢失的断言不变（需求方 2026-12-19 决定，OPFS 的冗余保留）。浏览器自己
// 删库的样子由 indexeddb-log.spec.ts 核对。标签 @test-build
import type { CrashTool, PersistentLaunch } from '../../support/browser-crash.ts'
import type { CrashCheck, CrashSetup, OpenCrashProbeOptions } from '../../support/crash-probe.ts'
import { expect, expectCrashed, test } from '../../support/browser-crash.ts'
import { CRASH_CONTENT_CHARS, crashSetupFor, openCrashProbe, removeCrashMirror, removeOutboxDatabase, slotWord } from '../../support/crash-probe.ts'
import { createUser } from '../../support/database.ts'
import { loginThroughApi } from '../../support/session.ts'

/** 这条用例还开着的那一次启动上的探针：用例结束时（不论成败）关掉管道、删掉用例用户的镜像目录 */
let live: CrashCheck | undefined

test.afterEach(async () => {
  const check = live
  live = undefined
  if (check !== undefined && !check.page.isClosed())
    await removeCrashMirror(check)
})

/** 结束（空闲时）之后以同一个目录重开、打开探针（登记之前比对镜像；options.beforeRegister 在登记之前做） */
async function crashAndReopen(crashTool: CrashTool, launch: PersistentLaunch, setup: CrashSetup, options: OpenCrashProbeOptions = {}): Promise<{ launch: PersistentLaunch, check: CrashCheck }> {
  live = undefined
  const report = await crashTool.crash(launch)
  expectCrashed(report)
  const next = await crashTool.relaunch(launch, report, { cookies: 'restore' })
  const check = await openCrashProbe(next, setup, options)
  live = check
  return { launch: next, check }
}

/** 写完第 1 份 → 结束 → 重开（数据都在）、写完第 2 份（库与镜像都是它）。交回第二次启动 */
async function writtenTwice(crashTool: CrashTool, prefix: string): Promise<{ launch: PersistentLaunch, check: CrashCheck, setup: CrashSetup }> {
  const user = await createUser(prefix)
  const first = await crashTool.launch()
  await loginThroughApi(first.page, user)
  const setup = crashSetupFor(user.id, 'worker')
  const opened = await openCrashProbe(first, setup)
  live = opened
  expect(opened.registered.mirror).toBe('mirrored')
  expect(await opened.write(1)).toBe('written')
  const { launch, check } = await crashAndReopen(crashTool, first, setup)
  expect(check.registered.peek.existed).toBe(true)
  expect(await check.read()).toEqual({ kind: 'draft', seq: 1, writerSeq: 1, bytes: CRASH_CONTENT_CHARS, intact: true })
  expect(await check.write(2)).toBe('written')
  expect((await check.lastWrite())?.mirror).toBe('mirrored')
  return { launch, check, setup }
}

test.describe('崩溃、重开之后库没了，从 OPFS 的镜像写回（发件箱 Worker）', { tag: '@test-build' }, () => {
  test.beforeEach(({ browserName }) => {
    // eslint-disable-next-line playwright/no-skipped-test -- 崩溃之后丢库是 Chromium 的缺陷，WebKit（SQLite）上没有；库被删之后的恢复由 specs/outbox/mirror.spec.ts 在三个浏览器上核对
    test.skip(browserName === 'webkit', 'WebKit 的 IndexedDB 是 SQLite，没有这个缺陷')
  })

  test('restored：崩溃、重开之后库没了，最后写成的那一份连同写入者从镜像写回，提示如实，同一个写入者接着写照常', async ({ crashTool }) => {
    const written = await writtenTwice(crashTool, 'crash-restore')
    const { check } = await crashAndReopen(crashTool, written.launch, written.setup, { beforeRegister: removeOutboxDatabase })
    // 登记之前库没了；登记之前的比对把镜像里的第 2 份写回了库
    expect(check.registered.peek.existed).toBe(false)
    expect(check.registered.existing).toBe('draft')
    expect(check.registered.lastDraftSeq).toBe(2)
    expect(await check.notices()).toEqual(['restored@这份文档'])
    expect(await check.read()).toEqual({ kind: 'draft', seq: 2, writerSeq: 2, bytes: CRASH_CONTENT_CHARS, intact: true })
    // 写回之后高水位是 2：再写第 1 份（不比高水位新）被栅栏拒绝，不会把写回的第 2 份盖掉（写回连同写入者的细节由 specs/outbox/mirror.spec.ts 核对）
    expect(await check.write(1)).toBe('fenced')
    expect(await check.write(3)).toBe('written')
    expect(await check.read()).toEqual({ kind: 'draft', seq: 3, writerSeq: 3, bytes: CRASH_CONTENT_CHARS, intact: true })
    expect(await check.notices()).toEqual([])
  })

  test('lost：两个槽位都被破坏、崩溃重开之后库也没了——留下"本机草稿因浏览器存储损坏丢失"，读回没有', async ({ crashTool }) => {
    const written = await writtenTwice(crashTool, 'crash-lost')
    // 一个写进垃圾、一个截掉一半：两个都校验不过
    await written.check.corruptSlot(0, { fill: 4096, value: 0xAB })
    await written.check.corruptSlot(1, { truncate: 100 })
    expect((await written.check.mirrorSlots()).map(slotWord).map(word => word.split(':')[0])).toEqual(['invalid', 'invalid'])
    const { check } = await crashAndReopen(crashTool, written.launch, written.setup, { beforeRegister: removeOutboxDatabase })
    expect(check.registered.peek.existed).toBe(false)
    expect(check.registered.existing).toBe('none')
    expect(check.registered.lastDraftSeq).toBe(0)
    expect(await check.notices()).toEqual(['lost@这份文档'])
    expect(await check.read()).toEqual({ kind: 'absent', writerSeq: 0 })
  })
})
