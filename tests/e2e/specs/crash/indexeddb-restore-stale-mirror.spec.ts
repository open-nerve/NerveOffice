// 镜像比库落后一份、之后库没了（M4-P1 设计 §3.8 的"库比镜像新时登记补写镜像"；S9 第 5 项查出的缺口，乙的订正修好）：镜像在 IndexedDB 提交之后才写，
// 被结束在"库已提交、镜像还没写完"之间时，镜像比库落后一份（写一半的槽位落选，另一个是上一份）。之后登记时库比镜像新，把库里那一份补写进镜像——
// 否则在下一次写成之前库没了，从镜像写回的比最后一次提交的旧（已提交的写入丢了；修之前实测读回第 1 份）。
// 确定地造出来：写完第 1、2 份（两个槽位分别是它们）→ 把存着第 2 份的槽位改坏（等于写第 2 份的镜像时被结束）→ 结束 → 重开（登记：库里第 2 份比
// 镜像新，补写镜像）→ 结束 → 重开，登记之前经删库的接口删掉发件箱的库：从镜像写回的应当是第 2 份。只在 Chromium 系上跑，造"库没了"的做法也同
// indexeddb-restore.spec.ts（原因写在那里）。标签 @test-build
import type { CrashCheck } from '../../support/crash-probe.ts'
import { expect, expectCrashed, test } from '../../support/browser-crash.ts'
import { CRASH_CONTENT_CHARS, crashSetupFor, openCrashProbe, removeCrashMirror, removeOutboxDatabase, slotWord } from '../../support/crash-probe.ts'
import { createUser } from '../../support/database.ts'
import { loginThroughApi } from '../../support/session.ts'

let live: CrashCheck | undefined

/** 存着第 seq 份的那个槽位 */
function slotHolding(slots: readonly string[], seq: number): 0 | 1 {
  return slots[0] === `seq${seq}` ? 0 : 1
}

test.afterEach(async () => {
  const check = live
  live = undefined
  if (check !== undefined && !check.page.isClosed())
    await removeCrashMirror(check)
})

test.describe('镜像比库落后一份、之后库没了（发件箱 Worker）', { tag: '@test-build' }, () => {
  test.beforeEach(({ browserName }) => {
    // eslint-disable-next-line playwright/no-skipped-test -- 崩溃之后丢库是 Chromium 的缺陷，WebKit（SQLite）上没有
    test.skip(browserName === 'webkit', 'WebKit 的 IndexedDB 是 SQLite，没有这个缺陷')
  })

  test('写第 2 份的镜像被结束在半途、之后库没了：重开之前补写过镜像，写回的是第 2 份', async ({ crashTool }) => {
    const user = await createUser('crash-stale-mirror')
    let launch = await crashTool.launch()
    await loginThroughApi(launch.page, user)
    const setup = crashSetupFor(user.id, 'worker')
    let check = await openCrashProbe(launch, setup)
    live = check
    expect(await check.write(1)).toBe('written')
    expect(await check.write(2)).toBe('written')
    expect((await check.lastWrite())?.mirror).toBe('mirrored')
    const slots = (await check.mirrorSlots()).map(slotWord)
    expect(slots.toSorted(), JSON.stringify(slots)).toEqual(['seq1', 'seq2'])
    // 存着第 2 份的槽位改坏：等于写第 2 份的镜像时被结束（库里已经是第 2 份）
    await check.corruptSlot(slotHolding(slots, 2), { truncate: 100 })
    live = undefined
    let report = await crashTool.crash(launch)
    expectCrashed(report)

    // 重开：库里第 2 份比镜像新（登记时应当补写镜像）
    launch = await crashTool.relaunch(launch, report, { cookies: 'restore' })
    check = await openCrashProbe(launch, setup)
    live = check
    expect(check.registered.peek.existed).toBe(true)
    expect(await check.read()).toEqual({ kind: 'draft', seq: 2, writerSeq: 2, bytes: CRASH_CONTENT_CHARS, intact: true })
    live = undefined
    report = await crashTool.crash(launch)
    expectCrashed(report)

    // 再重开：登记之前库没了，从镜像写回
    launch = await crashTool.relaunch(launch, report, { cookies: 'restore' })
    check = await openCrashProbe(launch, setup, { beforeRegister: removeOutboxDatabase })
    live = check
    expect(check.registered.peek.existed).toBe(false)
    expect(await check.notices()).toEqual(['restored@这份文档'])
    expect(await check.read()).toEqual({ kind: 'draft', seq: 2, writerSeq: 2, bytes: CRASH_CONTENT_CHARS, intact: true })
  })
})
