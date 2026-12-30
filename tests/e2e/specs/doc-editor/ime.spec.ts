// US-M6-10 中文输入（M6-P3 S2 spec §5.2；P3 设计 §3.2～§3.4、§3.11；DEF-013）：装着输入策略（输入法事件的归一）时，组字的两种提交顺序在正文
// 各处上屏、撤销、重做都正确，组字中不捕获。
// - 驱动（support/doc-ime.ts）：在页面里向 SDK 的隐藏输入框派发合成的事件，两种提交顺序的序列同页面自检；DEF-013 的五份真实记录按组字
//   分段回放；Chromium 另经 CDP 驱动浏览器自己的组字作交叉核对；
// - 文档：回归样本 doc-all 的收敛形态（support/doc-roundtrip/，经 createRoundtripDocument 建）：有标题、列表、表格、链接与格式，打开不算修改；
// - 撤销、重做按 Univer 的快捷键（主修饰键按页面的平台取，重做用两种平台都有的 Ctrl/Cmd+Y），等命令执行完再比较内存里的内容
//   （comparableDocContent：docContentOf 的口径，正文的样式段合并首尾相接、样式相同的——SDK 删除文字时不合并，粗体中间输入再撤销，
//   粗体留成两段，键入也一样，逐字的样式与之前相同）；
// - 对照（地址带 inputPolicy=off，测试构建的开关 apps/web 的 editor/testing/input-policy-switch.ts）：不装策略时 WebKit 的顺序撤销按拼音的
//   长度多删、重做插回拼音，锁定 SDK 1.0.1 的缺陷仍在（上游修好时这条报出，届时评估去掉归一）；Chrome 的顺序照样正确。
// 用到探针、自动保存的控制与测试构建的开关：标签 @test-build
import type { Page } from '@playwright/test'
import type { CompositionOrder, CompositionSegment, ImeReplay } from '../../../../apps/web/src/editor/testing/ime-records.ts'
import type { ImeComposition, PunctuationKey } from '../../support/doc-ime.ts'
import { AUTOSAVE_CAPTURE_QUIET_MS, AUTOSAVE_UPLOAD_QUIET_MS } from '@nerve-office/contracts'
import { autosaveLog, capturesOf, holdSaves, logNow, pausedNow, pauseTime, recordWrites, releaseAutosave, skipAhead, uploadsOf } from '../../support/autosave.ts'
import { startComposition } from '../../support/composition.ts'
import { clickNeedingConnection } from '../../support/connection-click.ts'
import { createUser } from '../../support/database.ts'
import { QUIET_MS, wait } from '../../support/doc-editing.ts'
import { bodyOf, expectSavedAndReopened, offsetOf } from '../../support/doc-format.ts'
import { commitGroup, comparableDocContent, composeAcrossWindowSwitch, composeHalfway, composeInDoc, composeThenLeaveInput, composingGroups, def013Replays, dispatchImeGroups, endOnCaretRestore, redoByShortcut, replayGroups, safariPunctuationGroups, undoByShortcut } from '../../support/doc-ime.ts'
import { docSnapshot, focusDoc, setDocSelection } from '../../support/doc-probe.ts'
import { createRoundtripDocument, uploadRoundtripImages } from '../../support/doc-roundtrip-documents.ts'
import { convergedTemplate } from '../../support/doc-roundtrip.ts'
import { expect, test } from '../../support/fixtures.ts'
import { loginThroughApi } from '../../support/session.ts'
import { EDITOR_TEST_TIMEOUT, enterEditButton, enterEditing, exitEditButton, exitEditing, exitingStarted, openAndEnterEditing, savedContent, saveStatus, startExitInPlace, waitForEditorAccess } from '../../support/sheet.ts'

// 打开编辑器的用例：整份 spec 放宽时限（support/sheet.ts 里有实测数字与理由）
test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

const ORDERS: readonly CompositionOrder[] = ['chrome', 'webkit']

const ORDER_NAMES: Readonly<Record<CompositionOrder, string>> = { chrome: 'Chrome 的顺序', webkit: 'WebKit 的顺序' }

/** 拼音：输入法里的文字依次是 n、ni、ni h、ni ha、ni hao，选定“你好” */
const PINYIN: ImeComposition = { updates: ['n', 'ni', 'ni h', 'ni ha', 'ni hao'], commit: '你好' }

/** 五笔式：组字中的文字是字母（“你”的编码），提交的是汉字 */
const WUBI: ImeComposition = { updates: ['w', 'wq', 'wqi', 'wqiy'], commit: '你' }

/** 中文逗号：Safari 的序列里按下与松开的是逗号键（DEF-013 的 d9rkox） */
const COMMA: PunctuationKey = { key: ',', code: 'Comma', keyCode: 188 }

/** 落笔的地方：text 在正文里出现处往后 offset 个字之前（经探针放光标）；name 写进断言的说明 */
interface Spot {
  readonly name: string
  readonly text: string
  readonly offset: number
}

/** 表格的开头：表格、第一行、第一格的起始标记（doc-all 的表格各格都是空的，光标放在第一格的段落里） */
const TABLE_START = '\u001A\u001B\u001C'

/** 六处（spec §5.2）：段落、标题（一级标题）、列表项、单元格、粗体文字（加粗的两个字之间）、链接文字（“外部网页”的中间） */
const SPOTS: readonly Spot[] = [
  { name: '段落', text: '正文段落', offset: 2 },
  { name: '标题', text: '一级标题', offset: 2 },
  { name: '列表项', text: '无序列表第一项', offset: 2 },
  { name: '单元格', text: TABLE_START, offset: TABLE_START.length },
  { name: '粗体文字', text: '加粗', offset: 1 },
  { name: '链接文字', text: '外部网页', offset: 2 },
]

/** 回放、标点、组字中不捕获与对照的落笔处：正文段落里“中英文混排”之前（之后十来个字都没有格式，对照里多删的落在其中） */
const PLAIN_SPOT: Spot = { name: '段落里没有格式的地方', text: '中英文混排', offset: 0 }

/** 组字中停住时比捕获的静默多等的余量：不认组字的规则这时就会在组字中捕获；整段仍在捕获的上限（3 秒）之内 */
const HOLD_EXTRA_MS = 300

/**
 * 作者经接口新建 doc-all（收敛的形态），打开、进入编辑，键盘焦点在正文里。search 是地址带的参数（例如 '?inputPolicy=off'）。
 * 交回文档 id
 */
async function openDocAll(page: Page, prefix: string, search = ''): Promise<string> {
  await loginThroughApi(page, await createUser(prefix, '作者'))
  const { documentId } = await createRoundtripDocument(page, convergedTemplate('doc-all'), await uploadRoundtripImages(page))
  if (search === '') {
    await openAndEnterEditing(page, documentId, 'steady')
  }
  else {
    await page.goto(`/documents/${documentId}${search}`)
    await waitForEditorAccess(page, 'read')
    await expect(enterEditButton(page)).toBeVisible()
    await enterEditing(page, 'steady')
  }
  await expect(saveStatus(page), '收敛的形态：打开不算修改').toHaveText('已保存到云端')
  await focusDoc(page)
  return documentId
}

/** stream 的 at 处插入 text */
function inserted(stream: string, at: number, text: string): string {
  return `${stream.slice(0, at)}${text}${stream.slice(at)}`
}

/** 快照里正文的段落数 */
function paragraphCount(snapshotText: string): number {
  return bodyOf(snapshotText).paragraphs?.length ?? 0
}

/** spot 在正文里的位置（text 只出现一次） */
function spotOffset(snapshotText: string, spot: Spot): number {
  return offsetOf(bodyOf(snapshotText), spot.text) + spot.offset
}

/** 一次输入：之前与输入之后的快照 */
interface InputResult {
  readonly before: string
  readonly after: string
}

/**
 * 光标放在 spot，compose 输入 commit，核对：commit 插在落笔处、正文别处不变（没有组字中的文字残留），段落数不变；撤销一次回到之前，
 * 重做一次回到输入之后
 */
async function expectInput(page: Page, spot: Spot, label: string, commit: string, compose: () => Promise<void>): Promise<InputResult> {
  await setDocSelection(page, spot.text, spot.offset)
  const before = await docSnapshot(page)
  await compose()
  const expected = inserted(bodyOf(before).dataStream, spotOffset(before, spot), commit)
  await expect.poll(async () => bodyOf(await docSnapshot(page)).dataStream, { message: `${label}：“${commit}”插在落笔处，正文别处不变（没有组字中的文字残留）` }).toBe(expected)
  const after = await docSnapshot(page)
  expect(paragraphCount(after), `${label}：段落数不变`).toBe(paragraphCount(before))
  await undoByShortcut(page)
  expect(comparableDocContent(await docSnapshot(page)), `${label}：撤销一次回到之前`).toEqual(comparableDocContent(before))
  await redoByShortcut(page)
  expect(comparableDocContent(await docSnapshot(page)), `${label}：重做一次回到输入之后`).toEqual(comparableDocContent(after))
  return { before, after }
}

/** 合成的组字：按 order 的顺序提交（核对同 expectInput），交回提交之后的快照 */
async function expectComposed(page: Page, spot: Spot, order: CompositionOrder, composition: ImeComposition): Promise<string> {
  const { after } = await expectInput(page, spot, `${spot.name}（${ORDER_NAMES[order]}）`, composition.commit, async () => composeInDoc(page, order, composition))
  return after
}

/** 撤销一次（回到输入之前，下一次从原样开始），核对确实回去了 */
async function undoBackTo(page: Page, before: string, label: string): Promise<void> {
  await undoByShortcut(page)
  expect(comparableDocContent(await docSnapshot(page)), `${label}：撤销之后回到之前`).toEqual(comparableDocContent(before))
}

/** 两种提交顺序在 spot 各组字一次（各自核对，之后撤销回到之前）：交回两种顺序提交之后的快照 */
async function composeBothOrders(page: Page, spot: Spot, composition: ImeComposition): Promise<Readonly<Record<CompositionOrder, string>>> {
  const before = await docSnapshot(page)
  const chrome = await expectComposed(page, spot, 'chrome', composition)
  await undoBackTo(page, before, `${spot.name}（${ORDER_NAMES.chrome}）`)
  const webkit = await expectComposed(page, spot, 'webkit', composition)
  await undoBackTo(page, before, `${spot.name}（${ORDER_NAMES.webkit}）`)
  return { chrome, webkit }
}

/** 正文里 text 出现的次数 */
function countOf(snapshotText: string, text: string): number {
  return bodyOf(snapshotText).dataStream.split(text).length - 1
}

test.describe('US-M6-10 组字的两种提交顺序（装着输入策略）', { tag: '@test-build' }, () => {
  test('两种提交顺序 × 六处（段落、标题、列表项、单元格、粗体文字、链接文字）组字“ni hao”选定“你好”：上屏在原处、没有拼音残留、段落数不变；撤销一次回到之前、重做一次回到“你好”；两种顺序的内容相同；六处都留着“你好”，保存重开一致', async ({ page }) => {
    const documentId = await openDocAll(page, 'ime-spots')
    for (const spot of SPOTS) {
      await test.step(spot.name, async () => {
        const { chrome, webkit } = await composeBothOrders(page, spot, PINYIN)
        expect(comparableDocContent(webkit), `${spot.name}：两种顺序的内容相同（含粗体与链接的范围）`).toEqual(comparableDocContent(chrome))
      })
    }
    for (const spot of SPOTS)
      await expectComposed(page, spot, 'webkit', PINYIN)
    expect(countOf(await docSnapshot(page), PINYIN.commit), '六处各留着一次').toBe(SPOTS.length)
    await expectSavedAndReopened(page, documentId)
  })

  test('五笔式的组字（组字中是字母，提交汉字）：两种提交顺序各自上屏、撤销、重做正确，内容相同；保存重开一致', async ({ page }) => {
    const documentId = await openDocAll(page, 'ime-wubi')
    const { chrome, webkit } = await composeBothOrders(page, PLAIN_SPOT, WUBI)
    expect(comparableDocContent(webkit), '两种顺序的内容相同').toEqual(comparableDocContent(chrome))
    await expectComposed(page, PLAIN_SPOT, 'webkit', WUBI)
    await expectSavedAndReopened(page, documentId)
  })

  test('中文标点按 Safari 的序列（insertText 的 beforeinput 与 input，之后是 keyCode 229 的按下）：只进一个“，”；撤销、重做正确；保存重开一致', async ({ page }) => {
    const documentId = await openDocAll(page, 'ime-comma')
    const { before, after } = await expectInput(page, PLAIN_SPOT, '中文标点', '，', async () => dispatchImeGroups(page, safariPunctuationGroups('，', COMMA)))
    expect(countOf(after, '，') - countOf(before, '，'), '只进一个“，”（229 的按下没有再插一次）').toBe(1)
    await expectSavedAndReopened(page, documentId)
  })

  test('Chromium 的交叉核对：经 CDP 的 Input.imeSetComposition 驱动浏览器自己的组字，上屏、撤销、重做正确，与合成的 Chrome 顺序结果相同', async ({ page, browserName }) => {
    // eslint-disable-next-line playwright/no-skipped-test -- WebKit 没有驱动输入法的接口（CDP 的 Input.imeSetComposition 只在 Chromium 内核里有）；WebKit 上的组字由合成的两种顺序与 DEF-013 的回放核对
    test.skip(browserName !== 'chromium', '只有 Chromium 内核有 CDP 的输入法接口')
    await openDocAll(page, 'ime-cdp')
    const before = await docSnapshot(page)
    const synthetic = await expectComposed(page, PLAIN_SPOT, 'chrome', PINYIN)
    await undoBackTo(page, before, '合成的组字')
    const { after: native } = await expectInput(page, PLAIN_SPOT, '浏览器自己的组字（CDP）', PINYIN.commit, async () => {
      const composition = await startComposition(page, browserName)
      for (const text of PINYIN.updates)
        await composition.update(text)
      await composition.commit(PINYIN.commit)
    })
    expect(comparableDocContent(native), '浏览器自己的组字与合成的 Chrome 顺序结果相同').toEqual(comparableDocContent(synthetic))
  })
})

/** 回放的一次组字，与它之后正文该有的样子 */
interface ReplayStep {
  readonly segment: CompositionSegment
  readonly label: string
  readonly stream: string
}

/** 从 stream、光标在 caret 开始回放：提交的在光标处插入最终文字、光标随之后移，取消的不变 */
function replaySteps(replay: ImeReplay, stream: string, caret: number): ReplayStep[] {
  let current = stream
  let at = caret
  return replay.compositions.map((segment, index) => {
    if (!segment.cancelled) {
      current = inserted(current, at, segment.text)
      at += segment.text.length
    }
    return { segment, label: `第 ${index + 1} 次组字（${segment.cancelled ? '取消' : `“${segment.text}”`}）`, stream: current }
  })
}

test.describe('US-M6-10 DEF-013 的真实记录回放（装着输入策略）', { tag: '@test-build' }, () => {
  for (const replay of def013Replays()) {
    const committed = replay.compositions.filter(segment => !segment.cancelled).length
    const source = `${replay.browser === 'chrome' ? 'Chrome' : 'Safari'} 的记录，M0 ${replay.policy === 'default' ? '默认' : '平台'}的策略`

    test(`${replay.name}（${source}；${replay.compositions.length} 次组字，其中 ${replay.compositions.length - committed} 次取消）：按组字分段派发，每次提交之后正文在光标处多了最终文字、取消的不变，段落数不变；全部撤销回到回放之前，全部重做回到回放之后；保存重开一致`, async ({ page }) => {
      const documentId = await openDocAll(page, `ime-replay-${replay.name}`)
      await setDocSelection(page, PLAIN_SPOT.text, PLAIN_SPOT.offset)
      const start = await docSnapshot(page)
      for (const step of replaySteps(replay, bodyOf(start).dataStream, spotOffset(start, PLAIN_SPOT))) {
        await dispatchImeGroups(page, replayGroups(replay, step.segment))
        await expect.poll(async () => bodyOf(await docSnapshot(page)).dataStream, { message: `${step.label}之后的正文` }).toBe(step.stream)
        expect(paragraphCount(await docSnapshot(page)), `${step.label}：段落数不变`).toBe(paragraphCount(start))
      }
      const end = await docSnapshot(page)
      for (let count = 0; count < committed; count += 1)
        await undoByShortcut(page)
      expect(comparableDocContent(await docSnapshot(page)), `撤销 ${committed} 次（每次提交一次）回到回放之前`).toEqual(comparableDocContent(start))
      for (let count = 0; count < committed; count += 1)
        await redoByShortcut(page)
      expect(comparableDocContent(await docSnapshot(page)), `重做 ${committed} 次回到回放之后`).toEqual(comparableDocContent(end))
      await expectSavedAndReopened(page, documentId)
    })
  }
})

// 时间经 Playwright 的时钟停住（打开之前装上，打开之后停住）：组字中停住多久、提交在哪一刻都由用例拨，机器多忙也不会有计时器自己到点。
// 归一排下的补发（WebKit 的顺序）是 0 毫秒的计时器，提交之后让到点的计时器执行它
test.describe('US-M6-10 组字中不捕获（自动保存照常，时间停住）', { tag: '@test-build' }, () => {
  for (const order of ORDERS) {
    test(`${ORDER_NAMES[order]}：组字中停住超过捕获的静默也不捕获、没有保存请求，页头不报“已保存到云端”；提交之后才捕获，服务器上的正文在落笔处是“你好”`, async ({ page }) => {
      await page.clock.install()
      const documentId = await openDocAll(page, `ime-capture-${order}`)
      const writes = recordWrites(page, documentId)
      await releaseAutosave(page)
      await setDocSelection(page, PLAIN_SPOT.text, PLAIN_SPOT.offset)
      const base = await docSnapshot(page)
      const at = spotOffset(base, PLAIN_SPOT)
      const stream = bodyOf(base).dataStream
      await pauseTime(page)
      const captured = capturesOf(await autosaveLog(page)).length
      const uploaded = uploadsOf(await autosaveLog(page)).length
      const saves = writes.saves.length

      await dispatchImeGroups(page, composingGroups(PINYIN.updates))
      const composing = PINYIN.updates.at(-1) ?? ''
      expect(bodyOf(await docSnapshot(page)).dataStream, '组字中 SDK 把拼音写进正文（是一处修改）').toBe(inserted(stream, at, composing))
      await skipAhead(page, AUTOSAVE_CAPTURE_QUIET_MS + HOLD_EXTRA_MS)
      expect(capturesOf(await logNow(page)), '组字中停住超过捕获的静默也不捕获').toHaveLength(captured)
      expect(writes.saves, '组字中没有保存请求').toHaveLength(saves)
      await expect(saveStatus(page), '组字中页头不报已保存').not.toHaveText('已保存到云端')

      await dispatchImeGroups(page, [commitGroup(order, PINYIN.commit)])
      await page.clock.runFor(0)
      const committedAt = await pausedNow(page)
      expect(bodyOf(await docSnapshot(page)).dataStream, '提交之后正文在落笔处是“你好”').toBe(inserted(stream, at, PINYIN.commit))
      await skipAhead(page, AUTOSAVE_CAPTURE_QUIET_MS)
      await expect.poll(async () => capturesOf(await logNow(page)).length, { message: '提交之后静默到点捕获' }).toBe(captured + 1)
      expect(capturesOf(await autosaveLog(page)).at(-1)?.at, '提交之后才捕获').toBeGreaterThanOrEqual(committedAt)
      await skipAhead(page, AUTOSAVE_UPLOAD_QUIET_MS - AUTOSAVE_CAPTURE_QUIET_MS)
      await expect.poll(async () => uploadsOf(await logNow(page)).slice(uploaded), { message: '捕获之后上传存上' }).toMatchObject([{ outcome: { kind: 'saved' } }])
      expect(writes.saves).toHaveLength(saves + 1)
      await page.clock.resume()
      expect(bodyOf((await savedContent(page, documentId)).text).dataStream, '服务器上的正文在落笔处是“你好”').toBe(inserted(stream, at, PINYIN.commit))
    })
  }
})

// 组字刚选定、补发的组字结束还没发出时就开始离开编辑（M6-P3 S10；S2 独立审查 Minor 2 的补发残留）。WebKit 的提交顺序下归一拦下原生的结束、
// 补发 update，结束排到下一个宏任务；离开在这之间开始（空闲释放、被接管，或不经指针的退出）时，编辑器先让输入策略收尾——补发结束——
// 页面才挂交互屏障。原来补发的结束被屏障拦下，SDK 停在组字中（docs-ui 的 _isIMEInputApply）：退出没成、留在编辑之后，键入的字 SDK 一概不收。
// 用例让退出没成：保存的请求按断网失败（同 editor/edit-mode.spec.ts 的“断网时按退出编辑”），留在编辑，接着键入
test.describe('US-M6-10 组字刚选定就开始离开编辑（装着输入策略）', { tag: '@test-build' }, () => {
  test('WebKit 的顺序：选定之后、补发的组字结束发出之前就开始退出编辑，先补发、再挂屏障；退出没成（保存失败、留在编辑）之后接着键入，字照常进正文', async ({ page }) => {
    const documentId = await openDocAll(page, 'ime-exit')
    await setDocSelection(page, PLAIN_SPOT.text, PLAIN_SPOT.offset)
    const isContent = (url: URL): boolean => url.pathname === `/api/documents/${documentId}/content`
    await page.route(isContent, async route => route.request().method() === 'PUT' ? route.abort('internetdisconnected') : route.continue())
    // 组字、选定，派发完最后一个事件就在同一个任务里点“退出编辑”（只有 click，焦点不离开正文）：这时补发的结束还没发出
    await clickNeedingConnection(page, exitEditButton(page), '退出编辑', {
      started: async () => exitingStarted(page),
      trigger: async () => dispatchImeGroups(page, [...composingGroups(PINYIN.updates), commitGroup('webkit', PINYIN.commit)], { thenClick: await exitEditButton(page).elementHandle() }),
    })
    await expect(saveStatus(page), '保存失败，留在编辑').toHaveText('保存失败，稍后自动重试')
    await waitForEditorAccess(page, 'edit')
    await page.unroute(isContent)
    const composed = bodyOf(await docSnapshot(page)).dataStream
    const landed = `${PINYIN.commit}${PLAIN_SPOT.text}`
    expect(composed, '“你好”上屏在落笔处').toContain(landed)
    // 断网之后再点的一次（DEF-096）另组了一次字：落笔处是最后那个“你好”之后
    const caret = composed.indexOf(landed) + PINYIN.commit.length
    await page.keyboard.type('x')
    await expect.poll(async () => bodyOf(await docSnapshot(page)).dataStream, { message: '接着键入的字照常进正文（SDK 没有停在组字中）' }).toBe(inserted(composed, caret, 'x'))
  })
})

// 还没选定就开始离开编辑（M6-P5 S6）：组字中 SDK 已经把拼音写在正文里，离开之后没有下一次捕获来覆盖它，所以输入策略收尾时先撤回这次组字。
// 离开成了的在 reliability.spec.ts（交接、被接管、空闲释放）；这里是退出没成、留在编辑
test.describe('US-M6-10 拼音打到一半就开始离开编辑（装着输入策略）', { tag: '@test-build' }, () => {
  /** 打了字，拼音打到一半（ni）停在那里。交回还没有组字时的正文与光标的位置 */
  async function stopHalfway(page: Page, prefix: string, compose: () => Promise<void>): Promise<{ readonly documentId: string, readonly typed: string, readonly caret: number }> {
    const documentId = await openDocAll(page, prefix)
    await setDocSelection(page, PLAIN_SPOT.text, PLAIN_SPOT.offset)
    const before = await docSnapshot(page)
    const at = spotOffset(before, PLAIN_SPOT)
    await page.keyboard.insertText('先打的字')
    const typed = inserted(bodyOf(before).dataStream, at, '先打的字')
    const caret = at + '先打的字'.length
    await compose()
    await expect.poll(async () => bodyOf(await docSnapshot(page)).dataStream, { message: '组字中 SDK 把拼音写进正文' }).toBe(inserted(typed, caret, 'ni'))
    return { documentId, typed, caret }
  }

  /**
   * 拼音打到一半时开始退出，保存的请求按断网失败：退出没成，留在编辑。交回还没有组字时的正文与光标的位置。press：in-place 只派发 click，焦点不离开
   * 正文（同空闲释放、被接管）；mouse 由 Playwright 点击
   */
  async function exitWhileComposing(page: Page, prefix: string, compose: () => Promise<void>, press: 'in-place' | 'mouse' = 'in-place'): Promise<{ readonly typed: string, readonly caret: number }> {
    const { documentId, typed, caret } = await stopHalfway(page, prefix, compose)
    await expectFailedExit(page, documentId, typed, press)
    return { typed, caret }
  }

  async function expectFailedExit(page: Page, documentId: string, typed: string, press: 'in-place' | 'mouse'): Promise<void> {
    const isContent = (url: URL): boolean => url.pathname === `/api/documents/${documentId}/content`
    await page.route(isContent, async route => route.request().method() === 'PUT' ? route.abort('internetdisconnected') : route.continue())
    await clickNeedingConnection(page, exitEditButton(page), '退出编辑', {
      started: async () => exitingStarted(page),
      ...(press === 'in-place' ? { trigger: async () => exitEditButton(page).evaluate((button: HTMLElement) => button.click()) } : {}),
    })
    await expect(saveStatus(page), '保存失败，留在编辑').toHaveText('保存失败，稍后自动重试')
    await waitForEditorAccess(page, 'edit')
    await page.unroute(isContent)
    expect(bodyOf(await docSnapshot(page)).dataStream, '拼音撤回，打好的字都在').toBe(typed)
  }

  test('DEF-170 恢复光标时才结束高亮组字：退出没成，副标题和换段保留，接着打字、撤销重做、保存重开一致', async ({ page }) => {
    const documentId = await openDocAll(page, 'ime-highlight')
    const title = '文档标题'
    await setDocSelection(page, title, title.length)
    const before = await docSnapshot(page)
    const at = offsetOf(bodyOf(before), title) + title.length
    const typed = inserted(bodyOf(before).dataStream, at, 'xy')
    await page.keyboard.insertText('xy')
    await wait(page, QUIET_MS)
    const beforeComposition = await docSnapshot(page)
    await dispatchImeGroups(page, composingGroups(['c', 'ce', 'ce shi']))
    await expect.poll(async () => bodyOf(await docSnapshot(page)).dataStream).toBe(inserted(typed, at + 2, 'ce shi'))
    const ended = await endOnCaretRestore(page)
    await expectFailedExit(page, documentId, typed, 'in-place')
    expect(await ended(), '恢复光标时确实派发了第二个结束').toBe(true)
    const restored = await docSnapshot(page)
    expect(comparableDocContent(restored), '撤回后全文和样式与组字前相同').toEqual(comparableDocContent(beforeComposition))
    expect(paragraphCount(restored)).toBe(paragraphCount(before))
    await page.keyboard.insertText('abc')
    await expect.poll(async () => bodyOf(await docSnapshot(page)).dataStream).toBe(inserted(typed, at + 2, 'abc'))
    const edited = await docSnapshot(page)
    await undoBackTo(page, restored, '撤销接着打的字')
    await redoByShortcut(page)
    expect(comparableDocContent(await docSnapshot(page))).toEqual(comparableDocContent(edited))
    await expectSavedAndReopened(page, documentId)
  })

  // 自动化点击只覆盖网页收到 mousedown 时仍在组字的情况。真实鼠标按下时，输入法可能先提交拼音（DEF-107）。
  test('按下时仍在组字，点“退出编辑”：拼音撤掉，存上的是打好的字', async ({ page, browserName }) => {
    const { documentId, typed } = await stopHalfway(page, 'ime-exit-click', async () => composeHalfway(page, browserName, ['n', 'ni']))
    await exitEditing(page, 'steady')
    expect(bodyOf(await docSnapshot(page)).dataStream, '回到阅读看到的').toBe(typed)
    expect(bodyOf((await savedContent(page, documentId)).text).dataStream, '存到云端的').toBe(typed)
  })

  test('按下时仍在组字，点“退出编辑”没成、留在编辑：拼音撤掉，不用再点一下正文，接着打的字照常进去', async ({ page, browserName }) => {
    const { typed, caret } = await exitWhileComposing(page, 'ime-exit-click-fail', async () => composeHalfway(page, browserName, ['n', 'ni']), 'mouse')
    await page.keyboard.type('x')
    await expect.poll(async () => bodyOf(await docSnapshot(page)).dataStream).toBe(inserted(typed, caret, 'x'))
  })

  test('退出没成、留在编辑：拼音已经撤回；同一次组字接着来，选定之后上屏在原处，之后照常打字', async ({ page }) => {
    const { typed, caret } = await exitWhileComposing(page, 'ime-exit-half', async () => dispatchImeGroups(page, composingGroups(['n', 'ni'])))
    // 模拟撤回后没有新的 compositionstart，直接是下一次 update
    const [, ...rest] = composingGroups(['ni', 'ni hao'])
    await dispatchImeGroups(page, [...rest, commitGroup('webkit', PINYIN.commit)])
    const composed = inserted(typed, caret, PINYIN.commit)
    await expect.poll(async () => bodyOf(await docSnapshot(page)).dataStream, { message: '选定之后上屏在原处' }).toBe(composed)
    await page.keyboard.insertText('x')
    await expect.poll(async () => bodyOf(await docSnapshot(page)).dataStream, { message: '之后照常打字' }).toBe(inserted(composed, caret + PINYIN.commit.length, 'x'))
  })

  test('Chromium 的交叉核对：浏览器自己的组字（CDP）打到一半，退出没成之后接着组字、选定，上屏在原处', async ({ page, browserName }) => {
    // eslint-disable-next-line playwright/no-skipped-test -- WebKit 没有驱动输入法的接口（同上）；WebKit 上由合成的事件核对
    test.skip(browserName !== 'chromium', '只有 Chromium 内核有 CDP 的输入法接口')
    let composition: Awaited<ReturnType<typeof startComposition>> | undefined
    const { typed, caret } = await exitWhileComposing(page, 'ime-exit-cdp', async () => {
      composition = await startComposition(page, browserName)
      await composition.update('n')
      await composition.update('ni')
    })
    await composition?.update('ni hao')
    await composition?.commit(PINYIN.commit)
    await expect.poll(async () => bodyOf(await docSnapshot(page)).dataStream).toBe(inserted(typed, caret, PINYIN.commit))
  })

  // 交互屏障拦下了组字的开始，SDK 没有见到（M6-P5 S8，独立审查 B-3；表格的同一条在 specs/editor/ime.spec.ts）
  test('正在存上、离开编辑的当口才开始打拼音，离开没成、留在编辑：选好的词照常进正文，在原处', async ({ page }) => {
    await openDocAll(page, 'ime-exit-late')
    await setDocSelection(page, PLAIN_SPOT.text, PLAIN_SPOT.offset)
    const before = await docSnapshot(page)
    const at = spotOffset(before, PLAIN_SPOT)
    await page.keyboard.insertText('先打的字')
    const typed = inserted(bodyOf(before).dataStream, at, '先打的字')
    const saves = await holdSaves(page)
    await startExitInPlace(page)
    await expect.poll(saves.held, { message: '正在存上，交互屏障挂着' }).toBe(1)
    await dispatchImeGroups(page, composingGroups(['n', 'ni']))
    expect(bodyOf(await docSnapshot(page)).dataStream, 'SDK 没有收到').toBe(typed)
    saves.fail()
    await expect(saveStatus(page), '保存失败，留在编辑').toHaveText('保存失败，稍后自动重试')
    await waitForEditorAccess(page, 'edit')
    await dispatchImeGroups(page, [commitGroup('webkit', PINYIN.commit)])
    await expect.poll(async () => bodyOf(await docSnapshot(page)).dataStream, { message: '选定之后上屏在原处' }).toBe(inserted(typed, at + '先打的字'.length, PINYIN.commit))
  })
})

// 没选词就走开（DEF-168，2026-12-30 的人工核对查出）：SDK 等不到 compositionend，停在组字中，回来之后打的字一概不收。表格的同一组在
// specs/editor/ime.spec.ts
// - 切到别的应用：窗口失去焦点时 SDK 清空隐藏输入框，浏览器的组字断在半路，不再派发 compositionend；
// - 键盘焦点移到页面别处：模拟旧版 WebKit 没有当前元素、未派发 compositionend 的情形
test.describe('US-M6-10 拼音没选词就走开，再回来接着打（装着输入策略，DEF-168）', { tag: '@test-build' }, () => {
  test('切到别的应用再切回来：没选词的拼音留在原处，不用再点一下，接着打的字跟在它后面；保存重开一致', async ({ page, browserName }) => {
    const documentId = await openDocAll(page, 'ime-switch')
    await setDocSelection(page, PLAIN_SPOT.text, PLAIN_SPOT.offset)
    const before = await docSnapshot(page)
    await composeAcrossWindowSwitch(page, browserName, { updates: ['c', 'ce', 'ce s', 'ce sh', 'ce shi'], commit: 'ceshi' })
    await page.keyboard.type('abc')
    await expect.poll(async () => bodyOf(await docSnapshot(page)).dataStream).toBe(inserted(bodyOf(before).dataStream, spotOffset(before, PLAIN_SPOT), 'ceshiabc'))
    await expectSavedAndReopened(page, documentId)
  })

  test('键盘焦点移到页面别处，浏览器没有给组字的结束：没选词的拼音留着，点回来接着打的字照常进正文；保存重开一致', async ({ page }) => {
    const documentId = await openDocAll(page, 'ime-away')
    await setDocSelection(page, PLAIN_SPOT.text, PLAIN_SPOT.offset)
    const before = await docSnapshot(page)
    await composeThenLeaveInput(page, ['n', 'ni'])
    await focusDoc(page)
    await setDocSelection(page, 'ni', 2)
    await page.keyboard.type('abc')
    await expect.poll(async () => bodyOf(await docSnapshot(page)).dataStream).toBe(inserted(bodyOf(before).dataStream, spotOffset(before, PLAIN_SPOT), 'niabc'))
    await expectSavedAndReopened(page, documentId)
  })
})

test.describe('US-M6-10 SDK 行为的对照：地址带 inputPolicy=off（不装输入策略）', { tag: '@test-build' }, () => {
  test('WebKit 的顺序：上屏正确，撤销却按拼音的长度多删、重做插回拼音（SDK 1.0.1 的缺陷仍在，DEF-013 的 3z2rqh；上游修好时这条报出，届时评估去掉归一）', async ({ page }) => {
    await openDocAll(page, 'ime-off-webkit', '?inputPolicy=off')
    await setDocSelection(page, PLAIN_SPOT.text, PLAIN_SPOT.offset)
    const before = await docSnapshot(page)
    const stream = bodyOf(before).dataStream
    const at = spotOffset(before, PLAIN_SPOT)
    await composeInDoc(page, 'webkit', PINYIN)
    await expect.poll(async () => bodyOf(await docSnapshot(page)).dataStream, { message: '上屏的“你好”在落笔处' }).toBe(inserted(stream, at, PINYIN.commit))
    const composing = PINYIN.updates.at(-1) ?? ''
    const extra = composing.length - PINYIN.commit.length
    const undone = `${stream.slice(0, at)}${stream.slice(at + extra)}`
    await undoByShortcut(page)
    expect(bodyOf(await docSnapshot(page)).dataStream, `撤销按拼音“${composing}”的长度删：比“${PINYIN.commit}”多删了落笔处之后的 ${extra} 个字`).toBe(undone)
    await redoByShortcut(page)
    expect(bodyOf(await docSnapshot(page)).dataStream, '重做插回的是拼音').toBe(inserted(undone, at, composing))
  })

  test('Chrome 的顺序：不装策略也上屏、撤销、重做正确（问题只在 WebKit 的顺序）', async ({ page }) => {
    await openDocAll(page, 'ime-off-chrome', '?inputPolicy=off')
    await setDocSelection(page, PLAIN_SPOT.text, PLAIN_SPOT.offset)
    const before = await docSnapshot(page)
    const stream = bodyOf(before).dataStream
    const at = spotOffset(before, PLAIN_SPOT)
    await composeInDoc(page, 'chrome', PINYIN)
    await expect.poll(async () => bodyOf(await docSnapshot(page)).dataStream, { message: '上屏的“你好”在落笔处' }).toBe(inserted(stream, at, PINYIN.commit))
    const after = await docSnapshot(page)
    await undoByShortcut(page)
    expect(comparableDocContent(await docSnapshot(page)), '撤销一次回到组字之前').toEqual(comparableDocContent(before))
    await redoByShortcut(page)
    expect(comparableDocContent(await docSnapshot(page)), '重做一次回到“你好”').toEqual(comparableDocContent(after))
  })
})
