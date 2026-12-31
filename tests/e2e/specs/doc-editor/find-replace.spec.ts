// US-M6-07 查找与替换（M6-P3 S5；P3 设计 §3.7；总设计的故事：能查找、逐个替换与全部替换，可以撤销；只读时只能查找）：
// - 打开：功能区“开始”页签的“查找替换”按钮、Ctrl/Cmd+F；替换面板另可从查找面板的“替换 / 高级查找”展开，或按 Control+H（苹果的平台上
//   也是 Control，find-replace 的 find-replace.shortcut.ts）；
// - 查找：中文的词，面板上的“第几处/共几处”；回车、Shift+回车上下跳，跳到的那一处成为正文的选区（docs-find-replace 的 _focusMatch）；
//   查找不改文档、不发保存；
// - 替换：逐个替换只换当前那一处；全部替换先弹确认，所有匹配合成一次修改（一条 mutation），功能区的“撤销”一次全部恢复、“重做”一次全部换回；
//   保存重开一致；
// - 替换不破坏相邻的格式与链接：匹配紧挨着粗体与斜体、链接正好是一处匹配、链接紧挨在匹配之前与之后。替换后的文字没有相邻的格式，链接各自仍只
//   盖住原来的文字（正好是匹配的那个盖住替换后的文字），地址不变；链接资源与正文一致，服务端收下（doc@1 的 resource-mismatch 规则）；
// - 表格里的文字也能查找与全部替换，表格的控制符不变；
// - 查找还没搜完就回到正文（M6-P5 S1，DEF-106，UR-082）：查找框停下输入 500 毫秒才搜，搜完时光标已经在正文里，就只标出来、不带走光标；
// - 替换面板里改了查找词，旧词的匹配当即作废，紧接着按回车找的就是新词（DEF-116，UR-092）：SDK 每 200 毫秒只看最后一次改了什么，手快时面板上
//   是新词、“替换全部”换掉的却是旧词。时间停住再按，几下都落在同一个 200 毫秒里；
// - 找到的词在正文里改掉，再查一个没有的词、按回车：什么也不选，页面照常响应（UR-097；原来整页卡死，按键这一步等不到回应）；
// - 只读时只能查找：P2 的 read-only.spec.ts 已经覆盖（ADR-015 的 M6-P2 补充），这里不重复。
// - 撤销：SDK 把 300 毫秒之内的编辑合成一步（docs 的 DEBOUNCE_DELAY），要分开的两步之间等 QUIET_MS。
// - 页面错误由夹具在每条用例结束时核对一条也没有。
// 用到探针与测试构建：标签 @test-build
import type { Page } from '@playwright/test'
import type { DocBody } from '../../support/doc-format.ts'
import { DOC_TABLE_TOKENS, HYPERLINK_RANGE_TYPE } from '@nerve-office/contracts'
import { createUser } from '../../support/database.ts'
import { inserted } from '../../support/doc-editing.ts'
import { closeFind, findDialog, findInput, replaceInput } from '../../support/doc-find.ts'
import { bodyOf, caretPoint, docRibbonItem, expectSavedAndReopened, LINE_INSET } from '../../support/doc-format.ts'
import { docChanges, docCommandMark, docContentOf, docSnapshot, docUnitIdOf, docViewState, expectDocUnchanged, focusDoc, setDocSelection, waitForDocCommand } from '../../support/doc-probe.ts'
import { docScene } from '../../support/doc-read-only.ts'
import { createRoundtripDocument, uploadRoundtripImages } from '../../support/doc-roundtrip-documents.ts'
import { convergedTemplate } from '../../support/doc-roundtrip.ts'
import { docSampleFor } from '../../support/doc-samples.ts'
import { expect, test } from '../../support/fixtures.ts'
import { pressUniverShortcut } from '../../support/keyboard.ts'
import { watch } from '../../support/read-only.ts'
import { loginThroughApi } from '../../support/session.ts'
import { EDITOR_TEST_TIMEOUT, openAndEnterEditing, openReader, saveAndWait, savedContent, saveStatus } from '../../support/sheet.ts'

// 打开编辑器的用例：整份 spec 放宽时限（support/sheet.ts 里有实测数字与理由）
test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

/** SDK 合并历史的间隔是 300 毫秒：等过它，之前的编辑就各自进了历史 */
const QUIET_MS = 400

/** 要找的词与换成的词（长度不同，替换之后其后的下标都要挪） */
const TERM = '旧词'
const REPLACEMENT = '新的词语'

/** 样本的几段：标题；一段只有文字、两处匹配；一段的匹配紧挨着格式与链接 */
const TITLE = '查找替换样本'
const PLAIN = `第一处${TERM}在句首附近，第二处${TERM}在句中。`
/**
 * 粗体“粗”、匹配、斜体“斜”；链接正好是一处匹配；链接“链接”之后紧跟一处匹配；一处匹配之后紧跟链接“网址”。
 * 这一段共 4 处匹配，加上 PLAIN 的 2 处，全文 6 处
 */
const MIXED = `粗${TERM}斜，${TERM}，链接${TERM}，${TERM}网址。`

/**
 * 样本里的三个链接，地址各不相同：盖住 MIXED 里 text 的第 occurrence 次出现（从 0 起）；全部替换之后应当只盖住替换后那一段里 textAfter 的
 * 第 occurrenceAfter 次出现
 */
const LINKS = [
  { id: 'fr-link-is-match', text: TERM, occurrence: 1, textAfter: REPLACEMENT, occurrenceAfter: 1, url: 'https://example.com/match' },
  { id: 'fr-link-before-match', text: '链接', occurrence: 0, textAfter: '链接', occurrenceAfter: 0, url: 'https://example.com/before' },
  { id: 'fr-link-after-match', text: '网址', occurrence: 0, textAfter: '网址', occurrenceAfter: 0, url: 'https://example.com/after' },
] as const

/** s 里 text 第 occurrence 次出现（从 0 起）的下标 */
function nthIndexOf(s: string, text: string, occurrence: number): number {
  let at = -1
  for (let i = 0; i <= occurrence; i++) {
    at = s.indexOf(text, at + 1)
    if (at < 0)
      throw new Error(`“${text}”没有第 ${occurrence + 1} 处`)
  }
  return at
}

/** s 里 text 的全部下标 */
function allIndexesOf(s: string, text: string): number[] {
  const found: number[] = []
  for (let at = s.indexOf(text); at >= 0; at = s.indexOf(text, at + text.length))
    found.push(at)
  return found
}

/** 合规的样本（support/doc-samples.ts）换上这几段正文：粗体、斜体、三个链接，链接资源与正文一致（SDK 保存的形状） */
function findReplaceSampleFor(unitId: string): string {
  const snapshot = JSON.parse(docSampleFor(unitId)) as { body: Record<string, unknown>, resources: { name: string, data: string }[] }
  const dataStream = `${TITLE}\r${PLAIN}\r${MIXED}\r\r\n`
  const mixedAt = dataStream.indexOf(MIXED)
  const ends = allIndexesOf(dataStream, '\r')
  const ranges = LINKS.map((link) => {
    const start = mixedAt + nthIndexOf(MIXED, link.text, link.occurrence)
    return { rangeId: link.id, rangeType: HYPERLINK_RANGE_TYPE, startIndex: start, endIndex: start + link.text.length - 1, properties: { url: link.url } }
  })
  snapshot.body = {
    dataStream,
    customBlocks: [],
    customRanges: ranges,
    paragraphs: ends.map((startIndex, index) => ({ startIndex, paragraphId: `fr_para_${index}`, ...(index === 0 ? { paragraphStyle: { namedStyleType: 2 } } : {}) })),
    textRuns: [
      { ts: { bl: 1 }, st: mixedAt + MIXED.indexOf('粗'), ed: mixedAt + MIXED.indexOf('粗') + 1 },
      { ts: { it: 1 }, st: mixedAt + MIXED.indexOf('斜'), ed: mixedAt + MIXED.indexOf('斜') + 1 },
    ],
    tables: [],
    sectionBreaks: [],
    customDecorations: [],
  }
  snapshot.resources = snapshot.resources.map(resource => resource.name === 'DOC_HYPER_LINK_PLUGIN'
    ? { ...resource, data: JSON.stringify({ links: LINKS.map(link => ({ id: link.id, payload: link.url })) }) }
    : resource)
  return JSON.stringify(snapshot)
}

/** 作者打开样本、进入编辑，光标在文首、键盘焦点在正文里；交回文档 id 与页面的观察（保存请求、页面错误） */
async function openSample(page: Page, prefix: string): Promise<{ documentId: string, watched: ReturnType<typeof watch> }> {
  const s = await docScene(prefix, findReplaceSampleFor)
  const watched = watch(page, s.documentId)
  await loginThroughApi(page, s.author)
  await openAndEnterEditing(page, s.documentId, 'steady')
  await expect(saveStatus(page), '打开不算修改').toHaveText('已保存到云端')
  await focusDoc(page)
  await setDocSelection(page, TITLE, 0)
  return { documentId: s.documentId, watched }
}

/** 内存里正文的 dataStream */
async function stream(page: Page): Promise<string> {
  return bodyOf(await docSnapshot(page)).dataStream
}

/** s 里 at 处的 TERM 换成 REPLACEMENT */
function replacedAt(s: string, at: number): string {
  expect(s.slice(at, at + TERM.length), `下标 ${at} 处是要找的词`).toBe(TERM)
  return `${s.slice(0, at)}${REPLACEMENT}${s.slice(at + TERM.length)}`
}

async function wait(page: Page, ms: number): Promise<void> {
  await page.evaluate(async ms => new Promise(resolve => setTimeout(resolve, ms)), ms)
}

/** 点功能区的“查找替换”，等查找面板打开 */
async function openFindFromRibbon(page: Page): Promise<void> {
  const mark = await docCommandMark(page)
  await docRibbonItem(page, 'ui.operation.open-find-dialog').click()
  await waitForDocCommand(page, mark, { phase: 'executed', id: 'ui.operation.open-find-dialog' })
  await expect(findDialog(page)).toBeVisible()
}

/** 面板上“第几处/共几处”成了“?/total”：交回当前是第几处（从 0 起） */
async function currentIndex(page: Page, total: number): Promise<number> {
  let index = -1
  await expect.poll(async () => {
    const shown = /(\d+)\/(\d+)/.exec(await findDialog(page).textContent() ?? '')
    index = shown !== null && Number(shown[2]) === total ? Number(shown[1]) - 1 : -1
    return index
  }, { message: `面板上显示“第几处/${total}”` }).toBeGreaterThanOrEqual(0)
  return index
}

/** 当前是第 index 处（从 0 起）：面板上显示它，正文的选区正好是这一处 */
async function expectCurrent(page: Page, matches: readonly number[], index: number): Promise<void> {
  await expect(findDialog(page)).toContainText(`${index + 1}/${matches.length}`)
  const start = matches[index]!
  expect((await docViewState(page))?.selection, `第 ${index + 1} 处成为正文的选区`).toEqual({ start, end: start + TERM.length })
}

/** 在查找框里按键（回车、Shift+回车），等 id 执行完 */
async function pressInFind(page: Page, key: string, id: string): Promise<void> {
  const mark = await docCommandMark(page)
  await findInput(page).press(key)
  await waitForDocCommand(page, mark, { phase: 'executed', id })
}

/** 点功能区的撤销或重做，等它执行完 */
async function undoOrRedo(page: Page, id: 'univer.command.undo' | 'univer.command.redo'): Promise<void> {
  const mark = await docCommandMark(page)
  await docRibbonItem(page, id).click()
  await waitForDocCommand(page, mark, { phase: 'executed', id })
}

/** 点“替换全部”、在确认框里点“确定”，等它执行完；交回这一步执行的、会被认作修改的 mutation 条数 */
async function replaceAll(page: Page, count: number): Promise<number> {
  const unitId = docUnitIdOf(await docSnapshot(page))
  const mark = await docCommandMark(page)
  await findDialog(page).getByRole('button', { name: '替换全部', exact: true }).click()
  await page.getByRole('dialog', { name: '确定要替换所有的匹配项吗？' }).getByRole('button', { name: '确定', exact: true }).click()
  await waitForDocCommand(page, mark, { phase: 'executed', id: 'ui.command.replace-all-matches' })
  await expect(page.getByText(`已全部替换 ${count} 个匹配项`)).toBeVisible()
  return (await docChanges(page, mark, unitId)).length
}

/** 正文连同链接等区间（SDK 保存的 ICustomRange） */
type BodyWithRanges = DocBody & { readonly customRanges?: readonly Record<string, unknown>[] }

/** 正文里 rangeId 是 id 的区间（同一个 id 被拆成几段时有几个） */
function rangesWithId(body: BodyWithRanges, id: string): Record<string, unknown>[] {
  return (body.customRanges ?? []).filter(range => range.rangeId === id)
}

/** 表格的控制符 */
const TABLE_TOKENS: readonly string[] = Object.values(DOC_TABLE_TOKENS)

test.describe('US-M6-07 文字文档的查找与替换（M6-P3 S5）@test-build', () => {
  test('US-M6-07 查找：功能区按钮与 Ctrl/Cmd+F 都能打开，中文的词共 6 处，回车与 Shift+回车上下跳、跳到的一处成为选区；查找不改文档、不保存', async ({ page }) => {
    const { watched } = await openSample(page, 'dfr-find')
    const baseline = await docSnapshot(page)
    const mark = await docCommandMark(page)
    const matches = allIndexesOf(bodyOf(baseline).dataStream, TERM)
    expect(matches, '样本里这个词共 6 处').toHaveLength(6)

    await test.step('功能区的“查找替换”：输入词、回车跳到一处，再回车下一处，Shift+回车回到上一处', async () => {
      await openFindFromRibbon(page)
      await findInput(page).fill(TERM)
      await pressInFind(page, 'Enter', 'ui.operation.go-to-next-match')
      const first = await currentIndex(page, matches.length)
      expect(first, '光标在文首，先跳到的是前两处之一（输入时可能已停在第一处）').toBeLessThan(2)
      await expectCurrent(page, matches, first)
      await pressInFind(page, 'Enter', 'ui.operation.go-to-next-match')
      await expectCurrent(page, matches, first + 1)
      await pressInFind(page, 'Shift+Enter', 'ui.operation.go-to-previous-match')
      await expectCurrent(page, matches, first)
      await closeFind(page)
    })

    await test.step('Ctrl/Cmd+F：面板打开，输入词、回车跳到一处', async () => {
      await focusDoc(page)
      const opened = await docCommandMark(page)
      await pressUniverShortcut(page, 'F')
      await waitForDocCommand(page, opened, { phase: 'executed', id: 'ui.operation.open-find-dialog' })
      await expect(findDialog(page)).toBeVisible()
      await findInput(page).fill(TERM)
      await pressInFind(page, 'Enter', 'ui.operation.go-to-next-match')
      await expectCurrent(page, matches, await currentIndex(page, matches.length))
      await closeFind(page)
    })

    await test.step('查找不改文档，不算修改、不保存', async () => {
      await expectDocUnchanged(page, baseline, mark)
      await expect(saveStatus(page)).toHaveText('已保存到云端')
      expect(watched.saves).toEqual([])
    })
  })

  test('US-M6-07 查找还没搜完就回到正文：光标留在点的地方（后面还有没有要找的词都一样），拖选的还是拖过的字，接着打的字写在那里；找到的照常标出来，按回车照旧跳到下一处（DEF-106）', async ({ page }) => {
    await page.clock.install()
    await openSample(page, 'dfr-late')
    const original = await stream(page)
    const matches = allIndexesOf(original, TERM)
    const middle = original.indexOf('句中') + 1
    const last = original.indexOf('网址。') + '网址。'.length
    expect(last, '前提：后面没有要找的词了').toBeGreaterThan(matches.at(-1)!)
    // 点的地方先算好
    const points = { middle: await caretPoint(page, '句中', 1), last: await caretPoint(page, '网址。', '网址。'.length) }
    const from = await caretPoint(page, '第二处', 0)
    const to = await caretPoint(page, '第二处', 2)
    await setDocSelection(page, TITLE, 0)
    await pressUniverShortcut(page, 'F')
    await expect(findDialog(page)).toBeVisible()

    /** 查找框停下输入 500 毫秒才搜：打完字就把页面的时间停住，做完 act 再放开，所以 act 一定在搜完之前 */
    const beforeSearched = async (text: string, act: () => Promise<void>): Promise<void> => {
      await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000))
      await findInput(page).fill(text)
      await act()
      await page.clock.resume()
    }

    for (const [name, at, caret, current] of [
      ['点在句子中间', middle, points.middle, matches.findIndex(start => start >= middle)],
      ['点在最后一处要找的词之后', last, points.last, 0],
    ] as const) {
      await test.step(`打完字就点进正文，${name}：搜完之后光标还在点的地方，接着打的字写在那里`, async () => {
        await beforeSearched(TERM, async () => page.mouse.click(caret.x + 1, caret.y + LINE_INSET))
        expect(await currentIndex(page, matches.length), '个数照常显示，从光标往后的第一处算起，后面没有就从头算').toBe(current)
        expect((await docViewState(page))?.selection, '光标还在点的地方').toEqual({ start: at, end: at })
        await page.keyboard.insertText('新')
        await expect.poll(async () => stream(page), { message: '打的字在点的地方，找到的词没有被换掉' }).toBe(inserted(original, at, '新'))
        await wait(page, QUIET_MS)
        await undoOrRedo(page, 'univer.command.undo')
        expect(await stream(page)).toBe(original)
        await findInput(page).fill('')
        await expect(findDialog(page), '清空查找框：个数不再显示').not.toContainText(`/${matches.length}`)
      })
    }

    await test.step('按着鼠标拖选的时候搜完：选中的还是拖过的字', async () => {
      const start = original.indexOf('第二处')
      await beforeSearched('网址', async () => {
        await page.mouse.move(from.x + 1, from.y + LINE_INSET)
        await page.mouse.down()
        await page.mouse.move(to.x + 1, to.y + LINE_INSET, { steps: 4 })
      })
      await expect(findDialog(page), '还没松开就搜完了').toContainText('1/1')
      await page.mouse.up()
      expect((await docViewState(page))?.selection, '选中的是拖过的两个字').toEqual({ start, end: start + 2 })
    })

    await test.step('回到查找框按回车：照旧跳过去', async () => {
      const start = original.indexOf('网址')
      await pressInFind(page, 'Enter', 'ui.operation.go-to-next-match')
      await expect.poll(async () => (await docViewState(page))?.selection).toEqual({ start, end: start + 2 })
      await closeFind(page)
    })
  })

  test('US-M6-07 查找面板开着，在正文里把最后一处改成别的字，停一下再接着打：字都写在光标那里，不会跳回第一处、换掉它（DEF-106）', async ({ page }) => {
    await openSample(page, 'dfr-edit-last')
    const original = await stream(page)
    const matches = allIndexesOf(original, TERM)
    const start = matches.at(-1)!
    const end = await caretPoint(page, '旧词网址', TERM.length)
    await setDocSelection(page, TITLE, 0)
    await openFindFromRibbon(page)
    await findInput(page).fill(TERM)
    await expectCurrent(page, matches, await currentIndex(page, matches.length))
    await pressInFind(page, 'Shift+Enter', 'ui.operation.go-to-previous-match')
    await expectCurrent(page, matches, matches.length - 1)

    await page.mouse.click(end.x + 1, end.y + LINE_INSET)
    await expect.poll(async () => (await docViewState(page))?.selection).toEqual({ start: start + TERM.length, end: start + TERM.length })
    for (const _ of TERM)
      await page.keyboard.press('Backspace')
    await page.keyboard.insertText('新')
    expect(await currentIndex(page, matches.length - 1), '重新匹配：少了一处').toBe(0)
    expect((await docViewState(page))?.selection, '光标还在刚打的字之后').toEqual({ start: start + 1, end: start + 1 })
    await page.keyboard.insertText('词语')
    await expect.poll(async () => stream(page)).toBe(`${original.slice(0, start)}新词语${original.slice(start + TERM.length)}`)
  })

  test('US-M6-07 替换：从查找面板展开替换，逐个替换只换当前一处；全部替换先确认、合成一次修改，撤销一次全部恢复、重做一次全部换回；保存重开一致', async ({ page }) => {
    const { documentId } = await openSample(page, 'dfr-replace')
    const original = await stream(page)
    const matches = allIndexesOf(original, TERM)

    let once = ''

    await test.step('展开“替换 / 高级查找”，跳到一处、点“替换”：只换这一处；撤销、重做', async () => {
      await openFindFromRibbon(page)
      await findDialog(page).getByText('替换 / 高级查找', { exact: true }).click()
      await expect(replaceInput(page)).toBeVisible()
      await findInput(page).fill(TERM)
      await pressInFind(page, 'Enter', 'ui.operation.go-to-next-match')
      const current = await currentIndex(page, matches.length)
      await expectCurrent(page, matches, current)
      await replaceInput(page).fill(REPLACEMENT)
      const mark = await docCommandMark(page)
      await findDialog(page).getByRole('button', { name: '替换', exact: true }).click()
      await waitForDocCommand(page, mark, { phase: 'executed', id: 'docs.command.replace' })
      once = replacedAt(original, matches[current]!)
      expect(await stream(page), '只换了当前这一处').toBe(once)
      await expect(findDialog(page), '剩下 5 处').toContainText(/\d+\/5/)
      await wait(page, QUIET_MS)
      await undoOrRedo(page, 'univer.command.undo')
      expect(await stream(page), '撤销之后与之前相同').toBe(original)
      await undoOrRedo(page, 'univer.command.redo')
      expect(await stream(page), '重做之后又换了这一处').toBe(once)
      await wait(page, QUIET_MS)
    })

    await test.step('“替换全部”：先确认，剩下的 5 处一次换掉（一条修改）；撤销一次全部恢复，重做一次全部换回', async () => {
      const all = original.replaceAll(TERM, REPLACEMENT)
      expect(await replaceAll(page, 5), '全部替换合成一次修改').toBe(1)
      expect(await stream(page), '全部换掉').toBe(all)
      await wait(page, QUIET_MS)
      await undoOrRedo(page, 'univer.command.undo')
      expect(await stream(page), '撤销一次，5 处全部恢复（逐个替换的那一处不动）').toBe(once)
      await undoOrRedo(page, 'univer.command.redo')
      expect(await stream(page), '重做一次，全部换回').toBe(all)
      await closeFind(page)
    })

    await test.step('保存重开一致', async () => {
      await expectSavedAndReopened(page, documentId)
    })
  })

  test('US-M6-07 替换面板里改了查找词：紧接着改替换词，旧词的匹配当即作废；紧接着按回车，找的是新词，“替换全部”只换新词（DEF-116）', async ({ page }) => {
    await page.clock.install()
    await openSample(page, 'dfr-changed-word')
    const original = await stream(page)
    const mark = await docCommandMark(page)
    await page.keyboard.press('Control+H')
    await waitForDocCommand(page, mark, { phase: 'executed', id: 'ui.operation.open-replace-dialog' })
    const all = findDialog(page).getByRole('button', { name: '替换全部', exact: true })
    /** 先找到旧词的 6 处；之后停住时间做 act，再让时间接着走，过了 SDK 的 200 毫秒 */
    const inOneMoment = async (act: () => Promise<void>): Promise<void> => {
      await findInput(page).fill(TERM)
      await pressInFind(page, 'Enter', 'ui.operation.go-to-next-match')
      await currentIndex(page, 6)
      await expect(all).toBeEnabled()
      await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000))
      await act()
      await page.clock.resume()
      await wait(page, QUIET_MS)
    }

    await test.step('紧接着改替换词：没有可以替换的，正文不变', async () => {
      await inOneMoment(async () => {
        await replaceInput(page).fill('别的')
        await findInput(page).fill('正文里没有的词')
        await replaceInput(page).fill(REPLACEMENT)
      })
      await expect(all).toBeDisabled()
      expect(await stream(page)).toBe(original)
    })

    await test.step('紧接着按回车：找到新词的 2 处，“替换全部”只换这 2 处', async () => {
      await inOneMoment(async () => {
        await findInput(page).press('Enter')
        await page.keyboard.insertText('在')
        await findInput(page).press('Enter')
      })
      await expect(findInput(page)).toHaveValue(`${TERM}在`)
      await currentIndex(page, 2)
      await replaceAll(page, 2)
      expect(await stream(page)).toBe(original.replaceAll(`${TERM}在`, REPLACEMENT))
    })
  })

  test('US-M6-07 找到的词在正文里改掉，再查一个没有的词、按回车：什么也不选，页面照常响应，接着查别的词（UR-097）', async ({ page }) => {
    await openSample(page, 'dfr-none')
    await openFindFromRibbon(page)
    await findInput(page).fill(TITLE)
    await expect(findDialog(page)).toContainText('1/1')
    await focusDoc(page)
    await setDocSelection(page, TITLE, 0, TITLE.length)
    await page.keyboard.insertText('改过的标题')
    await expect(findDialog(page)).toContainText('无结果')
    const edited = await stream(page)
    await findInput(page).fill('没有的词')
    // 停下输入半秒之后 SDK 才查；查完还是“无结果”，界面上看不出来，只能等过它
    await wait(page, 900)
    await findInput(page).press('Enter', { timeout: 10_000 })
    await expect(findDialog(page)).toContainText('无结果')
    expect(await stream(page), '正文不变').toBe(edited)
    await findInput(page).fill(TERM)
    await expect(findDialog(page)).toContainText('/6')
  })

  test('US-M6-07 替换不破坏相邻的格式与链接：Control+H 打开替换，全部替换之后粗体、斜体与三个链接各自仍只盖住原来的文字，链接资源与正文一致，服务端收下，重开一致', async ({ page }) => {
    const { documentId } = await openSample(page, 'dfr-adjacent')
    const before = await savedContent(page, documentId)

    await test.step('Control+H 打开替换面板，全部替换', async () => {
      const mark = await docCommandMark(page)
      await page.keyboard.press('Control+H')
      await waitForDocCommand(page, mark, { phase: 'executed', id: 'ui.operation.open-replace-dialog' })
      await expect(replaceInput(page)).toBeVisible()
      await findInput(page).fill(TERM)
      await pressInFind(page, 'Enter', 'ui.operation.go-to-next-match')
      await currentIndex(page, 6)
      await replaceInput(page).fill(REPLACEMENT)
      expect(await replaceAll(page, 6), '全部替换合成一次修改').toBe(1)
      await closeFind(page)
    })

    const edited = await docSnapshot(page)

    await test.step('格式与链接：替换后的文字没有相邻的格式；链接各自只盖住原来的文字，地址不变', async () => {
      const body: BodyWithRanges = bodyOf(edited)
      const s = body.dataStream
      expect(s, '6 处都换了').toBe(`${TITLE}\r${PLAIN.replaceAll(TERM, REPLACEMENT)}\r${MIXED.replaceAll(TERM, REPLACEMENT)}\r\r\n`)
      const mixed = MIXED.replaceAll(TERM, REPLACEMENT)
      const mixedAt = s.indexOf(mixed)
      const bold = mixedAt + mixed.indexOf('粗')
      const italic = mixedAt + mixed.indexOf('斜')
      expect(body.textRuns ?? [], '粗体只在“粗”上、斜体只在“斜”上，替换后的文字不带它们').toEqual([
        { ts: { bl: 1 }, st: bold, ed: bold + 1 },
        { ts: { it: 1 }, st: italic, ed: italic + 1 },
      ])
      for (const link of LINKS) {
        const start = mixedAt + nthIndexOf(mixed, link.textAfter, link.occurrenceAfter)
        expect(rangesWithId(body, link.id), `链接 ${link.id} 只盖住“${link.textAfter}”，地址不变`).toEqual([
          expect.objectContaining({ rangeType: HYPERLINK_RANGE_TYPE, startIndex: start, endIndex: start + link.textAfter.length - 1, properties: expect.objectContaining({ url: link.url }) }),
        ])
      }
      expect(body.customRanges ?? [], '正文里只有这三个链接').toHaveLength(LINKS.length)
    })

    await test.step('保存：服务端收下（链接资源与正文一致）；重开一致', async () => {
      await saveAndWait(page)
      const stored = await savedContent(page, documentId)
      expect(stored.revision, '保存了新的一版').toBeGreaterThan(before.revision)
      expect(docContentOf(stored.text), '保存的内容与内存里的相同').toEqual(docContentOf(edited))
      const links = (JSON.parse(stored.text) as { resources: { name: string, data: string }[] }).resources.find(resource => resource.name === 'DOC_HYPER_LINK_PLUGIN')
      expect(JSON.parse(links?.data ?? '{}'), '链接资源仍是这三个链接').toEqual({ links: LINKS.map(link => ({ id: link.id, payload: link.url })) })
      await openReader(page, documentId, 'steady')
      expect(docContentOf(await docSnapshot(page)), '重新打开之后与保存的相同').toEqual(docContentOf(stored.text))
    })
  })

  test('US-M6-07 表格里的文字：查找到单元格里的词，全部替换之后表格的控制符不变；撤销、重做；保存重开一致', async ({ page }) => {
    await loginThroughApi(page, await createUser('dfr-table', '作者'))
    const { documentId } = await createRoundtripDocument(page, convergedTemplate('doc-table-text'), await uploadRoundtripImages(page))
    await openAndEnterEditing(page, documentId, 'steady')
    await expect(saveStatus(page), '打开不算修改').toHaveText('已保存到云端')
    await focusDoc(page)
    const original = await stream(page)
    const word = '文'
    const replacement = '字词'
    const count = allIndexesOf(original, word).length
    expect(count, '样本的单元格里有“中文”与“文字”').toBe(2)
    const controls = (s: string): string => [...s].filter(char => TABLE_TOKENS.includes(char) || char === '\r' || char === '\n').join('')

    await openFindFromRibbon(page)
    await findDialog(page).getByText('替换 / 高级查找', { exact: true }).click()
    await findInput(page).fill(word)
    await pressInFind(page, 'Enter', 'ui.operation.go-to-next-match')
    await currentIndex(page, count)
    await replaceInput(page).fill(replacement)
    expect(await replaceAll(page, count), '全部替换合成一次修改').toBe(1)
    const all = original.replaceAll(word, replacement)
    // 先比控制符：替换弄坏了表格的结构时，报出的是这一句，不是整段正文的比对（S9 复验 M6）
    expect(controls(await stream(page)), '表格的控制符、段落结尾与分节符不变').toBe(controls(original))
    expect(await stream(page), '单元格里的词都换了').toBe(all)
    await wait(page, QUIET_MS)
    await undoOrRedo(page, 'univer.command.undo')
    expect(await stream(page), '撤销一次全部恢复').toBe(original)
    await undoOrRedo(page, 'univer.command.redo')
    expect(await stream(page), '重做一次全部换回').toBe(all)
    await closeFind(page)
    await expectSavedAndReopened(page, documentId)
  })
})
