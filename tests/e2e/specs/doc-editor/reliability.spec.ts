// US-M6-15 文字文档的可靠性（M6-P5 S6；P5 设计 §3.6）。租约、交接、自动保存与本机发件箱的规则与类型无关，逐条的用例在 specs/editor、
// specs/local-drafts（表格）；这里每样走一条，核对文字文档自己的几样：最后打的字一个不少，还没选定的拼音不留在正文里，副本是文字文档、
// 图片读得出来。浏览器进程中断之后的恢复在 specs/crash/production-recovery.spec.ts。
// 时间用 Playwright 的时钟拨；服务端的到期改租约行（support/database.ts）。要“没存上”的先拦下这一页的心跳与保存（disconnectTab）
import type { LocalKey } from '@nerve-office/contracts'
import type { Page } from '@playwright/test'
import type { TestUser } from '../../support/database.ts'
import type { DraftKey } from '../../support/outbox-probe.ts'
import { autosaveLog, holdSaves, pauseTime, recordWrites, releaseAutosave, skipAhead, uploadsOf } from '../../support/autosave.ts'
import { clickNeedingConnection } from '../../support/connection-click.ts'
import { createUser, editLeaseEndReason, expireEditLease, grantDocument, revisionOf, revokeGrant, withDatabase } from '../../support/database.ts'
import { clickAt, DOC_VIEWPORT, expectTypingAt, inserted, openDoc, paragraphEnd, stream } from '../../support/doc-editing.ts'
import { bodyOf } from '../../support/doc-format.ts'
import { expectSampleImagesPainted } from '../../support/doc-images.ts'
import { commitGroup, composingGroups, dispatchImeGroups } from '../../support/doc-ime.ts'
import { createTitledRoundtripDocument, ROUNDTRIP_REVISION } from '../../support/doc-roundtrip-documents.ts'
import { draftRow, openDraftCatalog } from '../../support/draft-catalog.ts'
import { expect, test } from '../../support/fixtures.ts'
import { currentLocalKey, diskSnapshot, readLocalDisk } from '../../support/local-draft.ts'
import { openLogoutPreview } from '../../support/logout.ts'
import { loginThroughApi } from '../../support/session.ts'
import { closeWithoutRelease, confirmRecovery, copiedDocumentId, disconnectTab, EDITOR_TEST_TIMEOUT, enterEditing, lostNotice, openAndEnterEditing, openReader, requestEditButton, requestPrompt, saveAfterLosingLease, saveAndWait, savedContent, saveStatus, statusRegion, takeOverHere, waitForEditorAccess } from '../../support/sheet.ts'

test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })
test.use({ viewport: DOC_VIEWPORT })

/** 打到一半的拼音：输入法里依次是这几串，SDK 把它写进内存里的正文 */
const PINYIN = ['n', 'ni', 'nihao']

/** 光标放到 text 所在段落的结尾。交回那里的偏移 */
async function toParagraphEnd(page: Page, text = '居中段落'): Promise<number> {
  const at = paragraphEnd(await stream(page), text)
  await clickAt(page, at)
  return at
}

/**
 * 打一半拼音停在那里，核对它在内存里的正文中（交出、失去编辑权时要从这里拿掉）。合成的组字不随失焦结束：真实的输入法在旧页失去焦点时
 * 多半先把打着的字母上屏（M6 总设计 §2.3 的核对：点工具栏时这样），成了普通的文字。所以人真会碰到的是走开、在别的设备上接手，不是切到另一个标签页
 */
async function leaveComposing(page: Page, before: string, at: number): Promise<void> {
  await dispatchImeGroups(page, composingGroups(PINYIN))
  await expect.poll(async () => stream(page), { message: '组字中 SDK 把拼音写进正文' }).toBe(inserted(before, at, PINYIN.at(-1) ?? ''))
}

/** 等本机落盘的那一份正文是 expected */
async function expectLocalStream(page: Page, key: DraftKey, secret: LocalKey, expected: string): Promise<void> {
  await expect.poll(async () => {
    const { draft } = await readLocalDisk(page, key)
    return draft === null ? undefined : bodyOf(diskSnapshot(draft, secret)).dataStream
  }, { message: '存在本机的那一份' }).toBe(expected)
}

async function savedStream(page: Page, documentId: string): Promise<string> {
  return bodyOf((await savedContent(page, documentId)).text).dataStream
}

/** 作者正在编辑，另有一位编辑者 */
async function sharedDoc(page: Page, prefix: string): Promise<{ readonly author: TestUser, readonly other: TestUser, readonly documentId: string }> {
  const author = await createUser(`${prefix}-a`, '作者')
  const other = await createUser(`${prefix}-b`, '另一位编辑者')
  const documentId = await openDoc(page, prefix, undefined, author)
  await grantDocument(documentId, other, 'editor', author)
  return { author, other, documentId }
}

/** 断网时写的一份：存在了本机、没有同步，编辑页就关掉了；编辑权随即到期，之后恢复联网。page 以作者登录着，停在原处 */
async function unsyncedDoc(page: Page, author: TestUser, title: string, text: string) {
  const documentId = await createTitledRoundtripDocument(page, author, title)
  const key = { userId: author.id, documentId }
  const secret = await currentLocalKey(page)
  const editor = await page.context().newPage()
  await editor.setViewportSize(DOC_VIEWPORT)
  await openAndEnterEditing(editor, documentId, 'steady')
  const base = await stream(editor)
  const expected = inserted(base, await toParagraphEnd(editor), text)
  await page.context().setOffline(true)
  try {
    await editor.keyboard.insertText(text)
    await expectLocalStream(editor, key, secret, expected)
    await closeWithoutRelease(editor, documentId)
  }
  finally {
    await editor.close()
    await page.context().setOffline(false)
  }
  await expireEditLease(documentId)
  return { documentId, key, base, expected }
}

/** 这份文档的类型与档案 */
async function storedType(documentId: string): Promise<{ readonly type: string, readonly profile: string } | undefined> {
  return withDatabase(async client => (await client.query<{ type: string, profile: string }>('SELECT type, profile FROM documents WHERE id = $1', [documentId])).rows[0])
}

test.describe('US-M6-15 文字文档的可靠性（M6-P5）', { tag: '@test-build' }, () => {
  test('US-M6-15 A15：断网时接着写了十分钟——拼音打到一半断的网，选定的字照样进正文；每一分钟的都存在本机、说明已离线，不发保存；编辑权到期、没有人接手，恢复联网之后自动同步一次，一个字不少', async ({ page, context }) => {
    await page.clock.install()
    const author = await createUser('doc-offline', '作者')
    const documentId = await openDoc(page, 'doc-offline', undefined, author)
    const secret = await currentLocalKey(page)
    const writes = recordWrites(page, documentId)
    await releaseAutosave(page)
    const base = await stream(page)
    const at = await toParagraphEnd(page)
    await leaveComposing(page, base, at)
    let written = '你好，断网时写的'
    const expectKept = async () => {
      await expectLocalStream(page, { userId: author.id, documentId }, secret, inserted(base, at, written))
      await expect(page.locator('[data-slot="local-save-status"] summary')).toHaveText('已离线，修改已保存在本机')
    }
    await context.setOffline(true)
    try {
      await dispatchImeGroups(page, [commitGroup('webkit', '你好')])
      await page.keyboard.insertText('，断网时写的')
      expect(await stream(page)).toBe(inserted(base, at, written))
      for (let minute = 1; minute <= 10; minute += 1) {
        await expectKept()
        // 停下 2 秒就该上传了：每次拨过一分钟，再接着写
        await page.clock.fastForward(60_000)
        const more = `，第 ${minute} 分钟`
        await page.keyboard.insertText(more)
        written += more
      }
      await expectKept()
      expect(writes.saves, '断网时不发保存').toHaveLength(0)
      // 页面的时钟不代表数据库的时间：让真实的编辑权也到期
      await expireEditLease(documentId)
    }
    finally {
      await context.setOffline(false)
    }
    await expect(saveStatus(page)).toHaveText('已保存到云端')
    expect(writes.saves, '同步一次').toHaveLength(1)
    expect(await savedStream(page, documentId)).toBe(inserted(base, at, written))
  })

  test('US-M6-15 A08：保存在途时接着写——回包之后仍是“有未保存的修改”，云端是捕获那一刻的内容；停下之后再存一次，后来写的也在', async ({ page }) => {
    await page.clock.install()
    const documentId = await openDoc(page, 'doc-in-flight')
    const writes = recordWrites(page, documentId)
    const saves = await holdSaves(page)
    await releaseAutosave(page)
    const base = await stream(page)
    const at = await toParagraphEnd(page)
    const start = await pauseTime(page)
    await page.keyboard.insertText('先写的')
    await expect.poll(async () => stream(page)).toBe(inserted(base, at, '先写的'))
    await skipAhead(page, 2_000)
    await expect.poll(saves.held).toBe(1)
    await expect(saveStatus(page)).toHaveText('保存中…')

    await page.keyboard.insertText('，后写的')
    const expected = inserted(base, at, '先写的，后写的')
    await expect.poll(async () => stream(page), { message: '保存在途时照常写' }).toBe(expected)
    saves.release()
    const uploads = async () => uploadsOf(await autosaveLog(page)).map(({ trigger, startedAt, outcome }) => [trigger, startedAt - start, outcome.kind])
    await expect.poll(uploads).toEqual([['quiet', 2_000, 'saved']])
    await expect(saveStatus(page), '已保存的只到捕获时的那一处').toHaveText('有未保存的修改')
    expect(await savedStream(page, documentId), '云端是捕获那一刻的').toBe(inserted(base, at, '先写的'))
    expect(await stream(page), '回包不动正在写的').toBe(expected)

    await skipAhead(page, 2_000)
    await expect(saveStatus(page)).toHaveText('已保存到云端')
    await expect.poll(uploads).toEqual([['quiet', 2_000, 'saved'], ['quiet', 4_000, 'saved']])
    expect(await savedStream(page, documentId)).toBe(expected)
    expect(writes.saves).toHaveLength(2)
  })

  test('US-M6-15 断着网刷新了页面：联网之后从本机草稿页打开，先阅读云端的内容，说明本机有没同步的修改；明确接手才恢复，内容逐字一致，自动同步', async ({ page, context }) => {
    const author = await createUser('doc-reload', '作者')
    const documentId = await openDoc(page, 'doc-reload', undefined, author)
    const key = { userId: author.id, documentId }
    const secret = await currentLocalKey(page)
    const base = await stream(page)
    const expected = inserted(base, await toParagraphEnd(page), '没同步就刷新了')
    page.on('dialog', dialog => void dialog.accept())
    await context.setOffline(true)
    await page.keyboard.insertText('没同步就刷新了')
    await expectLocalStream(page, key, secret, expected)
    await expect(page.reload(), '断着网，页面打不开').rejects.toThrow()
    await context.setOffline(false)

    await openDraftCatalog(page)
    const row = draftRow(page, documentId)
    await expect(row).toContainText('文字文档')
    await row.getByRole('link', { name: '打开文档恢复', exact: true }).click()
    await waitForEditorAccess(page, 'read', 'steady')
    expect(await stream(page), '先阅读云端的内容').toBe(base)
    await expect(page.locator('[data-slot="recovery-notice"]')).toBeVisible()
    expect(await revisionOf(documentId)).toBe(ROUNDTRIP_REVISION)
    // 断着网离开的，编辑权放没放开随浏览器而定（Chromium 关页时发的请求不受模拟断网限制）：两种入口都要明确点一下
    await confirmRecovery(page)
    await waitForEditorAccess(page, 'edit', 'steady')
    await releaseAutosave(page)
    await expect(saveStatus(page)).toHaveText('已保存到云端')
    expect(await stream(page)).toBe(expected)
    await expectSampleImagesPainted(page)
    expect(await savedStream(page, documentId)).toBe(expected)
    await expect.poll(async () => (await readLocalDisk(page, key)).draft, { message: '同步之后本机不留' }).toBeNull()
  })

  test('US-M6-15 同一个浏览器的另一个标签页“在此编辑”：旧页存上最后打的字再交出，新页从那里接着写；拼音打到一半的不留在正文里', async ({ page, context }) => {
    const documentId = await openDoc(page, 'doc-takeover')
    const base = await stream(page)
    const at = await toParagraphEnd(page)
    await page.keyboard.insertText('旧页最后打的字')
    const expected = inserted(base, at, '旧页最后打的字')
    await leaveComposing(page, expected, at + '旧页最后打的字'.length)
    const next = await context.newPage()
    await next.setViewportSize(DOC_VIEWPORT)
    await openReader(next, documentId, 'steady')
    await takeOverHere(next, 'steady')
    await waitForEditorAccess(page, 'read')
    await expect(statusRegion(page)).toContainText('已交给本浏览器的另一个标签页')
    expect(await stream(next), '最后打的字都在，没有拼音').toBe(expected)
    const end = await toParagraphEnd(next, '旧页最后打的字')
    await expectTypingAt(next, end, '，接着写')
    await saveAndWait(next)
    expect(await savedStream(next, documentId)).toBe(inserted(expected, end, '，接着写'))
  })

  test('US-M6-15 本人在另一台设备上接手：旧页还没存上的内容留着，另存出来的副本里没有打到一半的拼音；新设备照常编辑，不受影响', async ({ page, anotherDevice }) => {
    const person = await createUser('doc-device', '作者')
    const documentId = await openDoc(page, 'doc-device', undefined, person)
    const base = await stream(page)
    const asleep = await disconnectTab(page)
    const at = await toParagraphEnd(page)
    await page.keyboard.insertText('旧设备写的')
    const mine = inserted(base, at, '旧设备写的')
    await leaveComposing(page, mine, at + '旧设备写的'.length)

    await loginThroughApi(anotherDevice, person)
    await anotherDevice.setViewportSize(DOC_VIEWPORT)
    await openReader(anotherDevice, documentId, 'steady')
    await takeOverHere(anotherDevice, 'steady')
    await expectTypingAt(anotherDevice, await toParagraphEnd(anotherDevice), '新设备写的')
    await saveAndWait(anotherDevice)

    await asleep.reconnect()
    const lost = lostNotice(page)
    await expect(lost).toContainText('编辑权已失效：你在另一台设备或浏览器上接手了编辑。本页的修改没有保存：可以另存为副本，或者放弃这些修改。', { timeout: 30_000 })
    await waitForEditorAccess(page, 'read', 'steady')
    expect(await stream(page), '本页仍是自己写的，没有拼音').toBe(mine)
    await clickNeedingConnection(page, lost.getByRole('button', { name: '另存为副本', exact: true }), '另存为副本')
    const copyId = await copiedDocumentId(page)
    expect(await savedStream(page, copyId)).toBe(mine)
    expect(await savedStream(anotherDevice, documentId), '原文档是新设备写的').toBe(inserted(base, at, '新设备写的'))
  })

  test('US-M6-15 另一位编辑者请求编辑：交出之前先存上；对方自动进入编辑，从最后的内容接着写', async ({ page, anotherDevice }) => {
    const { other, documentId } = await sharedDoc(page, 'doc-request')
    const base = await stream(page)
    const at = await toParagraphEnd(page)
    await page.keyboard.insertText('交出之前打的字')
    await loginThroughApi(anotherDevice, other)
    await anotherDevice.setViewportSize(DOC_VIEWPORT)
    await openReader(anotherDevice, documentId, 'steady')
    await clickNeedingConnection(anotherDevice, requestEditButton(anotherDevice), '请求编辑')
    await clickNeedingConnection(page, requestPrompt(page).getByRole('button', { name: '交出', exact: true }), '交出')
    await waitForEditorAccess(page, 'read')
    await waitForEditorAccess(anotherDevice, 'edit', 'steady')
    const expected = inserted(base, at, '交出之前打的字')
    expect(await stream(anotherDevice)).toBe(expected)
    const end = await toParagraphEnd(anotherDevice, '交出之前打的字')
    await expectTypingAt(anotherDevice, end, '，接着写')
    await saveAndWait(anotherDevice)
    expect(await savedStream(anotherDevice, documentId)).toBe(inserted(expected, end, '，接着写'))
  })

  test('US-M6-15 拼音打到一半走开了，10 分钟没有操作：存上再释放编辑权，回到阅读，显示的是最后的内容，没有拼音', async ({ page }) => {
    await page.clock.install()
    const documentId = await openDoc(page, 'doc-idle')
    const base = await stream(page)
    const at = await toParagraphEnd(page)
    await page.keyboard.insertText('空闲之前打的字')
    const expected = inserted(base, at, '空闲之前打的字')
    await leaveComposing(page, expected, at + '空闲之前打的字'.length)
    await page.clock.fastForward('10:00')
    await waitForEditorAccess(page, 'read', 'steady')
    await expect(statusRegion(page)).toHaveText('10 分钟没有操作，已保存并释放编辑权')
    expect(await stream(page)).toBe(expected)
    expect(await savedStream(page, documentId)).toBe(expected)
    expect(await editLeaseEndReason(documentId)).toBe('released')
  })

  test('US-M6-15 断网、编辑权到期，别人接手并保存：不覆盖对方的；另存出来的副本是文字文档，内容是自己的，图片读得出来', async ({ page, anotherDevice }) => {
    const { author, other, documentId } = await sharedDoc(page, 'doc-conflict')
    const secret = await currentLocalKey(page)
    const base = await stream(page)
    const asleep = await disconnectTab(page)
    const at = await toParagraphEnd(page)
    await page.keyboard.insertText('断网的人写的')
    const mine = inserted(base, at, '断网的人写的')
    await expectLocalStream(page, { userId: author.id, documentId }, secret, mine)

    await expireEditLease(documentId)
    await loginThroughApi(anotherDevice, other)
    await anotherDevice.setViewportSize(DOC_VIEWPORT)
    await openAndEnterEditing(anotherDevice, documentId, 'steady')
    await expectTypingAt(anotherDevice, await toParagraphEnd(anotherDevice), '接手的人写的')
    await saveAndWait(anotherDevice)

    await saveAfterLosingLease(page, documentId, asleep.reconnect)
    const lost = lostNotice(page)
    await expect(lost).toContainText('本页的修改没有保存：可以另存为副本，或者放弃这些修改。')
    await waitForEditorAccess(page, 'read', 'steady')
    expect(await stream(page), '本页仍是自己写的').toBe(mine)
    expect(await savedStream(page, documentId), '云端是对方的').toBe(inserted(base, at, '接手的人写的'))
    await clickNeedingConnection(page, lost.getByRole('button', { name: '另存为副本', exact: true }), '另存为副本')
    const copyId = await copiedDocumentId(page)
    expect(await savedStream(page, copyId)).toBe(mine)
    expect(await storedType(copyId)).toEqual({ type: 'doc', profile: 'doc@1' })
    await openReader(page, copyId, 'steady')
    await expectSampleImagesPainted(page)
  })

  test('US-M6-15 编辑时被取消授权：说明读不到了，本机没同步的那一份当场清掉；本页换成只读、还是自己的内容，没有副本；恢复授权之后照常打开', async ({ page, anotherDevice }) => {
    const { author, other, documentId } = await sharedDoc(page, 'doc-revoked')
    await saveAndWait(page)
    await page.close()
    await loginThroughApi(anotherDevice, other)
    await anotherDevice.setViewportSize(DOC_VIEWPORT)
    await openReader(anotherDevice, documentId, 'steady')
    await enterEditing(anotherDevice, 'steady')
    const base = await stream(anotherDevice)
    const key = { userId: other.id, documentId }
    const mine = inserted(base, await toParagraphEnd(anotherDevice), '撤权之前写的')
    await anotherDevice.keyboard.insertText('撤权之前写的')
    await expectLocalStream(anotherDevice, key, await currentLocalKey(anotherDevice), mine)
    await revokeGrant(documentId, other)
    await anotherDevice.keyboard.press('ControlOrMeta+s')
    const lost = lostNotice(anotherDevice)
    await expect(lost).toContainText('你已无法访问这份文档')
    await expect(lost.getByRole('button')).toHaveCount(0)
    // 不等下一次打开平台页（DEF-108）
    const recovery = anotherDevice.locator('[data-slot="recovery-notice"]')
    await expect(recovery).toHaveText('已无法访问这份文档，对应的本机草稿已清除')
    expect((await readLocalDisk(anotherDevice, key)).draft, '本机不留').toBeNull()
    await waitForEditorAccess(anotherDevice, 'read', 'steady')
    expect(await stream(anotherDevice), '还能把自己写的复制出来').toBe(mine)

    await grantDocument(documentId, other, 'editor', author)
    await openReader(anotherDevice, documentId, 'steady')
    // 失去访问时释放不了编辑权，服务端还记着自己在编辑：接手。接手之前先处理完本机没同步的：没有要恢复的，内容是云端的
    await takeOverHere(anotherDevice, 'steady')
    expect(await stream(anotherDevice)).toBe(base)
    await expect(recovery, '没有要恢复的').toHaveText('')
  })

  test('US-M6-15 本机草稿页：没同步的文字文档写着类型；另存出来的副本是文字文档，内容是本机那一份、图片读得出来；放弃之后本机不留，云端不变', async ({ page }) => {
    const author = await createUser('doc-drafts', '作者')
    await loginThroughApi(page, author)
    const copied = await unsyncedDoc(page, author, '另存的一份', '只存在本机的内容')
    const dropped = await unsyncedDoc(page, author, '放弃的一份', '不要了的内容')
    await openDraftCatalog(page)
    const copyRow = draftRow(page, copied.documentId)
    const dropRow = draftRow(page, dropped.documentId)
    await expect(copyRow).toContainText('文字文档')
    await expect(dropRow).toContainText('文字文档')

    await clickNeedingConnection(page, copyRow.getByRole('button', { name: '另存为副本', exact: true }), '另存为副本')
    const link = page.getByRole('link', { name: /^打开副本“/ })
    await expect(link).toBeVisible()
    const copyId = (await link.getAttribute('href') ?? '').split('/').at(-1) ?? ''
    expect(await savedStream(page, copyId)).toBe(copied.expected)
    expect(await storedType(copyId)).toEqual({ type: 'doc', profile: 'doc@1' })
    await expect.poll(async () => (await readLocalDisk(page, copied.key)).draft, { message: '另存之后本机不留' }).toBeNull()

    await dropRow.getByRole('button', { name: '放弃本机修改', exact: true }).click()
    await page.getByRole('dialog', { name: '放弃这份本机修改？' }).getByRole('button', { name: '确认放弃', exact: true }).click()
    await expect(dropRow).toContainText('已清除')
    expect((await readLocalDisk(page, dropped.key)).draft).toBeNull()
    expect(await savedStream(page, dropped.documentId), '云端不变').toBe(dropped.base)

    await openReader(page, copyId, 'steady')
    await expectSampleImagesPainted(page)
  })

  test('US-M6-15 退出登录：预览里列出没同步的文字文档，确认之后本机不留，云端不变', async ({ page }) => {
    const author = await createUser('doc-logout', '作者')
    await loginThroughApi(page, author)
    const { documentId, key } = await unsyncedDoc(page, author, '退出之前没同步的', '没同步的内容')
    await openLogoutPreview(page)
    await expect(page.getByText('退出之前没同步的', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: '清理本机草稿并退出', exact: true }).click()
    await expect(page.getByRole('form', { name: '登录' })).toBeVisible()
    expect(await readLocalDisk(page, key)).toEqual({ draft: null, writer: null })
    expect(await revisionOf(documentId)).toBe(ROUNDTRIP_REVISION)
  })
})
