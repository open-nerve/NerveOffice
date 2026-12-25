// 同一个浏览器里的标签页（M3-P5 设计 §3.1、§3.7；US-M3-08 本人接管的底座）：正在编辑的标签页从服务端批准之后直到离开编辑持有这份文档的
// 本机锁（Web Locks，先服务端、后本机锁）。锁的争用一律以服务端的事实裁决（M3-P6 设计 §3.13，Codex 评审 CX2）：申请成功的回包、本机锁都
// 说明不了这一刻的事实——服务端批准之后、回包到达之前可能已经再换代。拿锁时被本浏览器的别的标签页占着，先向服务端核对（续租一次）本页这一代
// 仍是当前的才抢，不是当前的就不抢、不释放、回到阅读；锁被抢的一方同样先核对，确实被取代才失去编辑权（说是本人在本浏览器的另一个标签页接手了，
// 没保存的修改照旧给副本与放弃），核对不了（断网）时不判自己失效、也不抢，等之后的心跳给出结论。
// 两个标签页用同一个浏览器上下文（共用 Cookie、Web Locks 与 Playwright 的时钟）；回包迟到用 route.fetch()（先执行真实的服务端事务）、扣住再送达，
// 扣住的时长要短于页面对编辑权请求的 10 秒时限（按页面时钟计）；前一个"断网、休眠"用拦下它的心跳与保存模拟（support/sheet.ts 的 disconnectTab）；
// 编辑权到期改写租约行。
// "在此编辑"的三条路、同一浏览器的先保存再交出、旧页不响应之后接手（前一个连着网：核对得知被接管，随即失去编辑权）、刷新时在途保存的等待、
// 跨设备在 handover-takeover.spec.ts（设计 §3.7）。
// 容器 E2E 也跑：修改在断开之后才做，两种构建里都存不上；另存为副本不经保存的那条路（断开只拦保存与心跳）
import type { APIResponse, Page, Request, Response, TestInfo } from '@playwright/test'
import type { Workbook } from '../../support/sheet.ts'
import { performance } from 'node:perf_hooks'
import { clickNeedingConnection } from '../../support/connection-click.ts'
import { createUser, editLeaseEpoch, editLeaseTakeover, expireEditLease } from '../../support/database.ts'
import { expect, test } from '../../support/fixtures.ts'
import { currentLocalKey, diskSnapshot, readLocalDisk } from '../../support/local-draft.ts'
import { loginThroughApi } from '../../support/session.ts'
import { awaitLostLeaseHeartbeat, cellOf, createSheetThroughApi, disconnectTab, editingNotice, EDITOR_TEST_TIMEOUT, enterEditButton, enterEditing, lostNotice, openAndEnterEditing, openReader, saveAndWait, saveButton, savedContent, takeOverHere, takeOverHereButton, typeInCell, waitForEditorAccess, waitForLostToReading } from '../../support/sheet.ts'

// 打开编辑器的用例：整份 spec 放宽时限（support/sheet.ts 里有实测数字与理由）
test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

/** 自己在本浏览器的另一个标签页里编辑时的说明 */
const IN_THIS_BROWSER = '你在本浏览器的另一个标签页里正在编辑这份文档。点"在此编辑"，那个标签页会先保存，再把编辑权交给这里'
/** 自己在别处（另一台设备或浏览器，或者刚关闭、刷新过的页面）编辑时的说明：锁不在本浏览器 */
const ELSEWHERE = '你在另一台设备或浏览器上正在编辑这份文档（也可能是刚关闭、刷新过的页面）。点"在此编辑"在这里接着编辑，那边会失去编辑权，没保存的修改可以在那边另存为副本'

/** 这份文档的编辑权的请求（…/edit-lease：申请 POST、续租 PUT、释放 DELETE、读编辑状态 GET） */
function isLeaseRequest(url: string, documentId: string): boolean {
  return new URL(url).pathname === `/api/documents/${documentId}/edit-lease`
}

/** 从现在起这个页面发出的、改动编辑权的请求（申请、续租、释放：…/edit-lease 上除了读编辑状态之外的） */
function recordLeaseWrites(page: Page, documentId: string): string[] {
  const methods: string[] = []
  page.on('request', (request) => {
    if (request.method() !== 'GET' && isLeaseRequest(request.url(), documentId))
      methods.push(request.method())
  })
  return methods
}

/** 这个页面下一次续租（PUT …/edit-lease）的回答 */
async function nextRenewal(page: Page, documentId: string): Promise<Response> {
  return page.waitForResponse(response => response.request().method() === 'PUT' && isLeaseRequest(response.url(), documentId))
}

/** 扣住回包的计时：start 从扣住起算；note 返回至今的毫秒数，第一次调用（放行或被放弃时）把它记进注解 held-acquisition-ms */
function heldTimer(info: TestInfo) {
  let since = 0
  let noted = false
  return {
    start: (): void => {
      since = performance.now()
    },
    note: (): number => {
      const elapsed = Math.round(performance.now() - since)
      if (!noted) {
        noted = true
        info.annotations.push({ type: 'held-acquisition-ms', description: String(elapsed) })
      }
      return elapsed
    },
  }
}

test.describe('US-M3-08 同一个浏览器里的标签页：编辑权随本机锁，锁的争用由服务端裁决', () => {
  test('US-M3-08 回包乱序（Codex 评审 CX2）：A 的申请服务端已经提交（第 1 代）、回包迟到，B 点"在此编辑"取得第 2 代、拿锁、进入编辑；A 的回包到了——锁被 B 占着，A 向服务端核对得知第 1 代已被接管：不抢锁、不释放，回到阅读，说本浏览器的另一个标签页在编辑、照常给"在此编辑"；B 照常编辑、保存', async ({ page, context }) => {
    await loginThroughApi(page, await createUser('stale-acquire'))
    const documentId = await createSheetThroughApi(page)
    // Playwright 的时钟是上下文级的：两个标签页一起走，最后拨它核对 A 不再续租
    await page.clock.install()
    // 扣住 A 的回包的那一段要短于页面对编辑权请求的 10 秒时限（按页面时钟计，这里时钟照常走）：B 的标签页先开好（空白页），扣住期间
    // 不再新开页面；A 回到前台再打开阅读、点"编辑"，前后台与只有 A 一个标签页时相同；B 的输入放到 A 核对之后
    const other = await context.newPage()
    await page.bringToFront()
    await openReader(page, documentId)
    // A 的申请：先执行真实的服务端事务（route.fetch），回包扣住、等 B 接手之后再送达；别的请求照常
    let deliver: () => void = () => {}
    const delivered = new Promise<void>((resolve) => {
      deliver = resolve
    })
    let committed: (response: APIResponse) => void = () => {}
    let forwardFailed: (error: Error) => void = () => {}
    const acquisition = new Promise<APIResponse>((resolve, reject) => {
      committed = resolve
      forwardFailed = reject
    })
    void acquisition.catch(() => {})
    // 扣住的申请被 A 放弃（多半是到了时限），回包迟到的前提就不成立：一发生就失败、写明原因，不等 B 走完，也不空等那一次核对。
    // 两种迹象：被扣住的请求在回包送达之前被页面取消（requestfailed）；A 在它之后又发了一次申请（取消之后重新申请，或回包到时已超时）。
    // 扣住的时长（到放行或到被放弃）记进注解，各轮看得到离时限还有多远
    const timer = heldTimer(test.info())
    let held: Request | undefined
    let cancelHeld: (reason: string) => void = () => {}
    const heldCancelled = new Promise<never>((_resolve, reject) => {
      cancelHeld = reason => reject(new Error(reason))
    })
    void heldCancelled.catch(() => {})
    page.on('requestfailed', (request) => {
      if (request === held)
        cancelHeld(`A 被扣住的申请在回包送达之前被页面取消（${request.failure()?.errorText ?? '原因不明'}，已扣住 ${timer.note()} 毫秒；页面对编辑权请求的时限为 10 秒）：回包迟到的前提不成立`)
    })
    let intercepted = false
    await page.route(`**/api/documents/${documentId}/edit-lease`, async (route) => {
      if (route.request().method() === 'POST' && intercepted)
        cancelHeld(`A 在被扣住的申请之后又发了一次申请（距扣住开始 ${timer.note()} 毫秒；页面对编辑权请求的时限为 10 秒）：A 已放弃被扣住的那一次，回包迟到的前提不成立`)
      if (route.request().method() !== 'POST' || intercepted) {
        await route.continue()
        return
      }
      intercepted = true
      held = route.request()
      timer.start()
      let response: APIResponse
      try {
        response = await route.fetch()
      }
      catch (error) {
        // 真实事务没有拿到回包：前提不成立，写明原因立即失败，不空等用例总时限（M5-P9 CX5）
        forwardFailed(new Error(`A 的申请转发到服务端失败（${error instanceof Error ? error.message : String(error)}，已扣住 ${timer.note()} 毫秒）：回包迟到的前提不成立`))
        // 这次请求也了结掉，不让页面挂到自己的时限（页面正在关闭时 abort 本身会失败，忽略）
        await route.abort().catch(() => {})
        return
      }
      committed(response)
      await delivered
      await route.fulfill({ response })
    })
    // 从点击“编辑”到放行，每一步都与“被扣住的申请被放弃”竞速：A 在服务端第一次回包之前就放弃时也立即失败、写明原因（M5-P9 CX5）
    const guarded = async <T>(work: Promise<T>): Promise<T> => Promise.race([work, heldCancelled])
    try {
      await guarded(enterEditButton(page).click())
      expect((await guarded(acquisition)).status()).toBe(201)
      expect(await guarded(editLeaseEpoch(documentId))).toBe(1)

      // B（回到前台，与新开时一样）：A 还没拿到回包、没拿锁，B 读到的是自己在别处编辑；"在此编辑"以本人接管取得第 2 代、拿锁（锁空着）、进入编辑。
      // 这一整段都在扣住期间，与"A 放弃了被扣住的申请"竞速（B 没走完的步骤在页面关闭时自行失败，不另报）
      const takeover = (async () => {
        await other.bringToFront()
        await openReader(other, documentId)
        await expect(editingNotice(other)).toHaveText(ELSEWHERE)
        await takeOverHere(other)
        await expect(saveButton(other)).toBeVisible()
        expect(await editLeaseEpoch(documentId)).toBe(2)
        expect(await editLeaseTakeover(documentId)).toBe('self')
      })()
      void takeover.catch(() => {})
      await Promise.race([takeover, heldCancelled])

      // A 的回包到了：锁被 B 占着，A 核对（续租第 1 代）——服务端说第 1 代已被本人接管
      const leaseWrites = recordLeaseWrites(page, documentId)
      const verdict = nextRenewal(page, documentId)
      timer.note()
      deliver()
      const answer = await Promise.race([verdict, heldCancelled])
      expect(answer.status()).toBe(409)
      expect(await answer.json()).toMatchObject({ error: { code: 'EDIT_LEASE_LOST', details: { reason: 'taken_over', forced: false } } })

      // A 回到阅读（从没进入编辑，没有失去编辑权的说明）：本浏览器的另一个标签页在编辑，照常给"在此编辑"
      await expect(editingNotice(page)).toHaveText(IN_THIS_BROWSER)
      await expect(takeOverHereButton(page)).toBeVisible()
      await waitForEditorAccess(page, 'read')
      await expect(saveButton(page)).toHaveCount(0)
      await expect(lostNotice(page)).toHaveCount(0)

      // B 不受影响：照常编辑、保存，服务器上是 B 的修改，仍是第 2 代
      await expect(lostNotice(other)).toHaveCount(0)
      await typeInCell(other, 'A1', 'newer holder')
      await saveAndWait(other)
      expect(cellOf((await savedContent(other, documentId)).snapshot, 'A1')?.v).toBe('newer holder')
      expect(await editLeaseEpoch(documentId)).toBe(2)

      // A 只发了那一次核对：不释放（那一代已经不是它的）、不续上；之后的几个心跳周期里也不再续租
      await page.clock.fastForward(30_000)
      expect(leaseWrites).toEqual(['PUT'])
      await expect(saveButton(other)).toBeVisible()
      expect(await editLeaseEpoch(documentId)).toBe(2)
    }
    finally {
      deliver()
    }
  })

  test('US-M3-08 锁被抢时前一个断网（核对不了）：不判自己失效、不抢回锁，照常留在编辑（但不持有锁）；连上之后由心跳给出结论——那一代被换掉、续上时被本浏览器的另一个标签页占着，失去编辑权，本页没保存的修改另存为副本', async ({ page, context }) => {
    const owner = await createUser('same-browser-lock')
    await loginThroughApi(page, owner)
    const documentId = await createSheetThroughApi(page)
    // Playwright 的时钟是上下文级的：两个标签页一起走，之后拨它让前一个的心跳到点
    await page.clock.install()
    await openAndEnterEditing(page, documentId)
    // 前一个"断网、休眠"之后改了一处：存不上，它也从服务端得知不了任何事
    const asleep = await disconnectTab(page)
    await typeInCell(page, 'A1', 'only in the first tab')
    // M4-P3 的接续只采用已落盘的草稿；键入完成不等于捕获落盘，先独立解密确认这一前提。
    const key = { userId: owner.id, documentId }
    const secret = await currentLocalKey(page)
    await expect.poll(async () => {
      const draft = (await readLocalDisk(page, key)).draft
      return draft === null ? undefined : cellOf(JSON.parse(diskSnapshot(draft, secret)) as Workbook, 'A1')?.v
    }).toBe('only in the first tab')
    await expireEditLease(documentId)

    // 后一个：打开、点"编辑"，取得新的一代；锁被前一个占着，核对过这一代是当前的才抢
    const confirmation = page.waitForEvent('requestfailed', { predicate: request => request.method() === 'PUT' && isLeaseRequest(request.url(), documentId), timeout: 60_000 })
    const other = await context.newPage()
    await openReader(other, documentId)
    await enterEditing(other)
    await expect(saveButton(other)).toBeVisible()

    // 前一个得知锁被抢、向服务端核对，续租被拦下（核对不了）：不判自己失效——照常留在编辑，没有失去编辑权的说明；也不抢回锁——后一个照常
    // 编辑、保存
    await confirmation
    await expect(saveButton(page)).toBeVisible()
    await expect(lostNotice(page)).toHaveCount(0)
    await typeInCell(other, 'B1', 'second tab')
    await saveAndWait(other)
    await expect(lostNotice(other)).toHaveCount(0)

    // 前一个连上了：下一次心跳得知那一代已被换掉，续上时被本浏览器的另一个标签页占着——失去编辑权（心跳已有的处理），以只读显示本页的内容。
    // 逐段拨到下一次心跳、续租发出就不再拨：原来一跳 10 秒，连上那一刻心跳刚好到点时，续上的申请在途、被这一跳当即超时取消，失效说明要等
    // 再下一次心跳（CI #118 的 WebKit，M6-P2 实施记录“最终一轮”）
    await awaitLostLeaseHeartbeat(page, documentId, asleep.reconnect)
    const lost = lostNotice(page)
    await expect(lost).toContainText('编辑权已失效：你在另一个标签页或设备上正在编辑这份文档。本页的修改没有保存：可以另存为副本，或者放弃这些修改。')
    await expect(lost.getByRole('button', { name: '放弃本页的修改', exact: true })).toBeVisible()
    await waitForEditorAccess(page, 'read')
    await expect(saveButton(page)).toHaveCount(0)

    // 之后不再续租、不再申请
    const leaseWrites = recordLeaseWrites(page, documentId)
    await page.clock.fastForward(30_000)
    expect(leaseWrites).toEqual([])
    expect(await editLeaseEpoch(documentId)).toBe(2)

    // 前一个的修改另存为副本：副本是它的内容
    await clickNeedingConnection(page, lost.getByRole('button', { name: '另存为副本', exact: true }), '另存为副本')
    await waitForLostToReading(page)
    const copied = page.locator('#editor-chrome').getByRole('status').filter({ hasText: '已另存为副本' })
    const link = copied.getByRole('link', { name: '打开副本（新标签页）', exact: true })
    await expect(link).toBeVisible()
    const copyId = (await link.getAttribute('href') ?? '').split('/').at(-1) ?? ''
    const copiedContent = (await savedContent(page, copyId)).snapshot
    expect([cellOf(copiedContent, 'A1')?.v, cellOf(copiedContent, 'B1')]).toEqual(['only in the first tab', undefined])

    // 后一个一直在编辑；M4-P3 的统一准备入口接上本机草稿，保存同时包含恢复内容与新页输入
    await expect(saveButton(other)).toBeVisible()
    const saved = (await savedContent(other, documentId)).snapshot
    expect([cellOf(saved, 'A1')?.v, cellOf(saved, 'B1')?.v]).toEqual(['only in the first tab', 'second tab'])
  })
})
