// US-M6-04、05 的内容不丢（M6-P4 S2 spec §5；P4 设计 §3.2、§3.3）：SDK 1.0.1 排版时，表格开始之前没有段落结尾的文字画不出来，
// 紧挨着的两张表格先后颠倒，数据却还在、保存照收。这里走界面上能造出这几种形态的路：
// - 两张表格之间只有一段时，段落把手的“删除”，或者把这一段挪到别处；
// - 光标用方向键走到浮动图片（四周型）的锚点前面，再按 Delete：锚点在正文里占一个字符、宽度为 0，SDK 跳过它去删另一边的字符，不看那是不是
//   表格之前的段落结尾、是不是另一张图片。
// 平台的做法：正文的每次变更执行之前补上缺的段落（同一次变更，撤销一步回到原样）；删除键之前先把光标挪到零宽的锚点另一边。
// 旧文档里已经是这种形态的，打开时补上（加载时的规范，编辑器自己造不出来，用例直接改快照）。
// 从一段中间拖选进表格再删除、键入不在此列：SDK 连表格一起删，并留下段落结尾（改前实测，spec §1）。
// S7 另加两处 SDK 补丁的用例：从格子里选到表格下面再打字、粘贴，写在选中的地方（UR-075）；紧挨在表格下面的那一段里打字、退格，画面跟着变（UR-076）。
// 文档是回归样本 doc-all 的收敛形态：“链接”那一段、只有内联图片 H2Qtn4 与四周型的浮动图片 psivdm 的一段、3 行 3 列的空表格、两个空段落。
// 用到探针与测试构建：标签 @test-build
import type { Page } from '@playwright/test'
import { DOC_TABLE_TOKENS } from '@nerve-office/contracts'
import { createUser } from '../../support/database.ts'
import { cellAt, clickAt, DOC_VIEWPORT, expectCaret, inserted, openDoc, QUIET_MS, stream, wait, withoutChar } from '../../support/doc-editing.ts'
import { bodyOf, expectSavedAndReopened, LINE_INSET } from '../../support/doc-format.ts'
import { commitGroup, composingGroups, dispatchImeGroups, redoByShortcut, undoByShortcut } from '../../support/doc-ime.ts'
import { docCommandMark, docSnapshot, docTextIn, docUnitIdOf, executeDocCommand, expectDocUnchanged, waitForDocCommand } from '../../support/doc-probe.ts'
import { pasteIntoDoc } from '../../support/doc-read-only.ts'
import { createRoundtripDocument, uploadRoundtripImages } from '../../support/doc-roundtrip-documents.ts'
import { convergedTemplate } from '../../support/doc-roundtrip.ts'
import { caretPointAt, chooseFromParagraphMenu, emptyTableStream, tableStreamOf } from '../../support/doc-tables.ts'
import { expect, test } from '../../support/fixtures.ts'
import { pressUniverShortcut } from '../../support/keyboard.ts'
import { watch } from '../../support/read-only.ts'
import { loginThroughApi } from '../../support/session.ts'
import { EDITOR_TEST_TIMEOUT, openAndEnterEditing, openReader, saveAndWait, savedContent, saveStatus } from '../../support/sheet.ts'

test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

const { tableStart: TABLE_START, tableEnd: TABLE_END } = DOC_TABLE_TOKENS

/** 样本里的两张图片：内联的与四周型的浮动图片 */
const INLINE_IMAGE = 'H2Qtn4'
const FLOATING_IMAGE = 'psivdm'

/** 存进去的快照（用到的部分） */
interface Stored {
  body: { dataStream: string, customBlocks: { readonly blockId: string }[] }
}

/** 正文里的图片（按先后） */
async function images(page: Page): Promise<string[]> {
  return (bodyOf(await docSnapshot(page)).customBlocks ?? []).map(block => block.blockId)
}

/** 撤销一步正文回到 before，重做一步回到 after */
async function expectUndoRedo(page: Page, before: string, after: string, label: string): Promise<void> {
  await wait(page, QUIET_MS)
  await undoByShortcut(page)
  await expect.poll(async () => stream(page), { message: `${label}：撤销一步回到之前` }).toBe(before)
  await redoByShortcut(page)
  await expect.poll(async () => stream(page), { message: `${label}：重做一步回来` }).toBe(after)
  await wait(page, QUIET_MS)
}

/** 两张表格之间的一段：排成好几行，悬停在中间那一行时离两张表格都远（只有一行时，SDK 把把手给了表格） */
const BETWEEN = '两张表格之间的一段文字。'.repeat(12)

/** 样本的表格后面再插一张 3 行 5 列的，中间只隔着一段 BETWEEN；交回正文与这一段的开头 */
async function twoTables(page: Page): Promise<{ readonly base: string, readonly gap: number }> {
  const opened = await stream(page)
  const gap = opened.lastIndexOf(TABLE_END) + 1
  await chooseFromParagraphMenu(page, gap, ['插入表格'])
  const empty = inserted(opened, gap + 1, `${emptyTableStream(3, 5)}\r`)
  await expect.poll(async () => stream(page), { message: '前提：两张表格之间只有一个空段落' }).toBe(empty)
  await wait(page, QUIET_MS)
  await clickAt(page, gap)
  await page.keyboard.insertText(BETWEEN)
  const base = inserted(empty, gap, BETWEEN)
  await expect.poll(async () => stream(page), { message: '前提：两张表格之间的段落里有文字' }).toBe(base)
  await wait(page, QUIET_MS)
  return { base, gap }
}

test.describe('US-M6-04 两张表格之间总有段落（M6-P4 S2）@test-build', () => {
  test('US-M6-04 两张表格之间只有一段：段落把手的“删除”删掉文字，仍隔着一个空段落，两张表格的先后不变；撤销重做；保存重开一致', async ({ page }) => {
    const documentId = await openDoc(page, 'edges-handle')
    const { base, gap } = await twoTables(page)
    const mark = await docCommandMark(page)
    await chooseFromParagraphMenu(page, gap + BETWEEN.length / 2, ['删除'])
    await waitForDocCommand(page, mark, { phase: 'executed', id: 'doc.command.delete-current-paragraph' })
    const deleted = base.replace(BETWEEN, '')
    expect(await stream(page), '文字删掉，两张表格之间仍有一个空段落').toBe(deleted)
    await expectUndoRedo(page, base, deleted, '段落把手的“删除”')
    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-04 两张表格之间只有一段：把它挪到别处，原处仍留着一个空段落；撤销重做', async ({ page }) => {
    await openDoc(page, 'edges-move')
    const { base, gap } = await twoTables(page)
    const target = base.indexOf('居中段落')
    expect(await executeDocCommand(page, 'doc.command.move-block', {
      sourceRange: { startOffset: gap, endOffset: gap + BETWEEN.length + 1 },
      targetOffset: target,
    })).toEqual({ result: true })
    const moved = inserted(base.replace(`${BETWEEN}\r`, '\r'), target, `${BETWEEN}\r`)
    await expect.poll(async () => stream(page), { message: '文字到了“居中段落”上面，两张表格之间仍有一个空段落' }).toBe(moved)
    await expectUndoRedo(page, base, moved, '挪动段落')
  })

  test('US-M6-04 把表格拖到最后一段下面：表格在文末，后面补上一个空段落；撤销重做；保存重开一致', async ({ page }) => {
    const documentId = await openDoc(page, 'edges-last')
    const base = await stream(page)
    const start = base.indexOf(TABLE_START)
    const end = base.indexOf(TABLE_END) + 1
    expect(base.slice(end), '前提：表格后面有两个空段落').toBe('\r\r\n')
    expect(await executeDocCommand(page, 'doc.command.move-block', {
      sourceRange: { startOffset: start, endOffset: end },
      targetOffset: base.length - 1,
    })).toEqual({ result: true })
    const moved = `${base.slice(0, start)}\r\r${base.slice(start, end)}\r\n`
    await expect.poll(async () => stream(page), { message: '表格到了两个空段落下面，后面另有一个空段落' }).toBe(moved)
    await expectUndoRedo(page, base, moved, '挪动表格')
    await expectSavedAndReopened(page, documentId)
  })
})

/** 点在有文字的偏移 from，再用方向键一格一格走到 to（点在图片上是选中图片，光标到不了锚点旁边） */
async function walkCaret(page: Page, from: number, to: number): Promise<void> {
  await clickAt(page, from)
  const step = to < from ? -1 : 1
  for (let offset = from + step; offset !== to + step; offset += step) {
    await page.keyboard.press(step < 0 ? 'ArrowLeft' : 'ArrowRight')
    await expectCaret(page, offset, `方向键走到偏移 ${offset}`)
  }
}

test.describe('US-M6-05 浮动图片旁边的删除键：不越过图片删别的东西（M6-P4 S2）@test-build', () => {
  test('US-M6-05 光标紧挨在浮动图片前面、后面是表格：按 Delete 文档不变（改前删掉段落结尾，这一段从画面上消失）', async ({ page }) => {
    await openDoc(page, 'edges-anchor')
    const opened = await stream(page)
    const inline = opened.indexOf('\b')
    await walkCaret(page, opened.indexOf('\r', inline), inline + 1)
    await page.keyboard.insertText('图注')
    const typed = inserted(opened, inline + 1, '图注')
    await expect.poll(async () => stream(page), { message: '前提：两张图片之间有文字' }).toBe(typed)
    expect(typed.slice(inline + 3, inline + 6), '前提：文字后面是浮动图片的锚点、段落结尾与表格').toBe(`\b\r${TABLE_START}`)
    await expectCaret(page, inline + 3, '前提：光标在文字后面、锚点前面')
    await wait(page, QUIET_MS)
    const baseline = await docSnapshot(page)
    const mark = await docCommandMark(page)
    await page.keyboard.press('Delete')
    await waitForDocCommand(page, mark, { phase: 'executed', id: 'doc.command.delete-right' })
    await expectDocUnchanged(page, baseline, mark, '浮动图片的前面按 Delete：')
  })

  test('US-M6-05 两张浮动图片紧挨着：在它们前面按 Delete、在它们后面按退格，图片都还在；退格照常与上一段合并；撤销重做', async ({ page }) => {
    await openDoc(page, 'edges-two-anchors')
    const opened = await stream(page)
    const first = opened.indexOf('\b')
    const unitId = docUnitIdOf(await docSnapshot(page))
    expect(await executeDocCommand(page, 'doc.command.update-doc-drawing-wrapping-style', {
      unitId,
      subUnitId: unitId,
      drawings: [{ unitId, subUnitId: unitId, drawingId: INLINE_IMAGE }],
      wrappingStyle: 'wrapSquare',
    }), '前提：内联图片改成四周型').toEqual({ result: true })
    await wait(page, QUIET_MS)
    expect(await stream(page), '前提：两个锚点紧挨着，在一段的开头').toBe(opened)
    expect(opened.charAt(first - 1)).toBe('\r')

    await walkCaret(page, first - 1, first)
    const baseline = await docSnapshot(page)
    const mark = await docCommandMark(page)
    await page.keyboard.press('Delete')
    await waitForDocCommand(page, mark, { phase: 'executed', id: 'doc.command.delete-right' })
    await expectDocUnchanged(page, baseline, mark, '两张浮动图片的前面按 Delete：')

    await walkCaret(page, first - 1, first + 2)
    await page.keyboard.press('Backspace')
    const merged = `${opened.slice(0, first - 1)}${opened.slice(first)}`
    await expect.poll(async () => stream(page), { message: '退格：这一段并进上一段，两张图片的占位都在' }).toBe(merged)
    expect(await images(page), '两张图片都在').toEqual([INLINE_IMAGE, FLOATING_IMAGE])
    await expectUndoRedo(page, opened, merged, '退格')
  })
})

test.describe('US-M6-04 旧文档里看不见的内容：打开时补上表格之前缺的段落结尾，去掉正文里没有引用的图片数据（M6-P4 S2）@test-build', () => {
  test('US-M6-04 表格之前的一段没有段落结尾、另有一张正文里没有占位的图片：阅读时就显示补好的内容，没有保存请求；进入编辑之后随第一次保存写回', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1400 })
    await loginThroughApi(page, await createUser('edges-load', '作者'))
    const converged = JSON.parse(convergedTemplate('doc-all')) as { body: { dataStream: string } }
    const dataStream = converged.body.dataStream
    const broken = JSON.parse(withoutChar(convergedTemplate('doc-all'), dataStream.indexOf(TABLE_START) - 1)) as Stored
    // 内联图片的占位换成一个普通的字：图片数据留着、正文里没有它了（选中图片时组字，SDK 就留下这个样子）
    broken.body.dataStream = broken.body.dataStream.replace('\b', '图')
    broken.body.customBlocks = broken.body.customBlocks.filter(block => block.blockId !== INLINE_IMAGE)
    const { documentId } = await createRoundtripDocument(page, JSON.stringify(broken), await uploadRoundtripImages(page))
    const stored = await savedContent(page, documentId)
    expect(stored.text, '前提：服务端照收').toContain(INLINE_IMAGE)

    const watched = watch(page, documentId)
    await openReader(page, documentId, 'steady')
    const expected = dataStream.replace('\b', '图')
    expect(await stream(page), '阅读时：表格之前有段落结尾').toBe(expected)
    expect(await docSnapshot(page), '阅读时：没有引用的图片数据去掉了').not.toContain(INLINE_IMAGE)
    expect(watched.saves, '阅读只显示、不保存').toEqual([])

    await openAndEnterEditing(page, documentId, 'steady')
    await expect(saveStatus(page), '规范改动了内容：打开就算有修改').toHaveText('有未保存的修改')
    await saveAndWait(page)
    const saved = await savedContent(page, documentId)
    expect((saved.snapshot as unknown as Stored).body.dataStream).toBe(expected)
    expect(saved.text).not.toContain(INLINE_IMAGE)
    expect(saved.text, '另一张图片还在').toContain(FLOATING_IMAGE)
  })
})

/** 偏移 at 处的字是不是粗体 */
async function isBold(page: Page, at: number): Promise<boolean> {
  return (bodyOf(await docSnapshot(page)).textRuns ?? []).some(run => run.st <= at && at < run.ed && run.ts?.bl === 1)
}

/** 用拼音打一个“你” */
async function composeNi(page: Page): Promise<void> {
  await dispatchImeGroups(page, [...composingGroups(['n', 'ni']), commitGroup('chrome', '你')])
}

/** 按住鼠标，从偏移 from 处拖选到偏移 to 处 */
async function dragSelect(page: Page, from: number, to: number): Promise<void> {
  const start = await caretPointAt(page, from)
  const end = await caretPointAt(page, to)
  await page.mouse.move(start.x + 1, start.y + LINE_INSET)
  await page.mouse.down()
  await page.mouse.move((start.x + end.x) / 2, (start.y + end.y) / 2, { steps: 8 })
  await page.mouse.move(end.x + 1, end.y + LINE_INSET, { steps: 8 })
  await page.mouse.up()
}

test.describe('US-M6-04 从格子里选到表格下面，再写进新的内容（M6-P4 S7，UR-075）@test-build', () => {
  test('US-M6-04 打字、用拼音、粘贴文字、粘贴表格：选中的换成新的内容，写在选中的地方；一步撤销；保存重开一致', async ({ page }) => {
    const documentId = await openDoc(page, 'edges-select')
    const opened = await stream(page)
    const start = opened.indexOf(TABLE_START)
    const below = opened.lastIndexOf(TABLE_END) + 1
    await clickAt(page, below)
    await page.keyboard.insertText('下面的字')
    const base = inserted(opened, below, '下面的字')
    await expect.poll(async () => stream(page), { message: '前提：表格下面有字' }).toBe(base)
    const [above, table, rest] = [base.slice(0, start), base.slice(start, below), base.slice(below + 2)]
    expect(table, '前提：3 行 3 列的空表格').toBe(emptyTableStream(3, 3))

    for (const [name, write, text] of [
      ['打字', async () => page.keyboard.type('x'), 'x'],
      ['拼音', async () => composeNi(page), '你'],
      ['粘贴文字', async () => pasteIntoDoc(page, { text: '新' }), '新'],
      ['粘贴表格', async () => pasteIntoDoc(page, { html: '<table><tr><td>a</td><td>b</td></tr></table>' }), tableStreamOf([['a', 'b']])],
    ] as const) {
      await test.step(`整张表格与下面的两个字：${name}`, async () => {
        await wait(page, QUIET_MS)
        await dragSelect(page, cellAt(base, 0), below + 2)
        await write()
        const after = `${above}${text}${rest}`
        await expect.poll(async () => stream(page), { message: '换成新的内容' }).toBe(after)
        await expectUndoRedo(page, base, after, name)
        await undoByShortcut(page)
        await expect.poll(async () => stream(page), { message: '再撤销，接着下一种' }).toBe(base)
      })
    }

    await test.step('最后一行与下面的两个字：前面的行留着，写在表格后面', async () => {
      await wait(page, QUIET_MS)
      await dragSelect(page, cellAt(base, 6), below + 2)
      await page.keyboard.type('x')
      await expect.poll(async () => stream(page), { message: '换成新的内容' }).toBe(`${above}${emptyTableStream(2, 3)}x${rest}`)
    })

    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-04 从第一格一直选到文档末尾，用拼音、打字：换成新的内容，格子里的字不会少；一步撤销；保存重开一致', async ({ page }) => {
    const documentId = await openDoc(page, 'edges-select-end', convergedTemplate('minimal'))
    const opened = (await stream(page)).slice(0, -2)
    await clickAt(page, opened.length)
    await page.keyboard.press('Enter')
    // 表格上面的一段连同它的段落结尾是粗体：新写的字不该照着它
    await pressUniverShortcut(page, 'b')
    await page.keyboard.type('bold')
    await page.keyboard.press('Enter')
    await pressUniverShortcut(page, 'b')
    await wait(page, QUIET_MS)
    const first = `${opened}\rbold`
    await expect.poll(async () => isBold(page, first.length), { message: '前提：上面一段的段落结尾是粗体' }).toBe(true)
    await pasteIntoDoc(page, { html: '<table><tr><td>一</td><td>二</td></tr><tr><td>三</td><td>四</td></tr></table>' })
    await wait(page, QUIET_MS)
    // 回车把粗体带到了最后一段：关掉再写，换掉的字就都不是粗体
    await pressUniverShortcut(page, 'b')
    await page.keyboard.insertText('下面的字')
    const base = `${first}\r${tableStreamOf([['一', '二'], ['三', '四']])}下面的字\r\n`
    await expect.poll(async () => stream(page), { message: '前提：表格与最后一段' }).toBe(base)
    expect(await isBold(page, base.length - 3), '前提：最后一段的字不是粗体').toBe(false)
    for (const [name, write, text] of [
      ['拼音', async () => composeNi(page), '你'],
      ['打字', async () => page.keyboard.type('x'), 'x'],
    ] as const) {
      await test.step(name, async () => {
        await wait(page, QUIET_MS)
        await dragSelect(page, cellAt(base, 0), base.length - 2)
        await write()
        const after = `${first}\r${text}\r\n`
        await expect.poll(async () => stream(page), { message: '换成新的内容' }).toBe(after)
        expect(await isBold(page, after.length - 3), '新写的字不照上面那一段的粗体').toBe(false)
        await expectUndoRedo(page, base, after, name)
        await undoByShortcut(page)
        await expect.poll(async () => stream(page), { message: '再撤销，接着下一种' }).toBe(base)
      })
    }
    await expectSavedAndReopened(page, documentId)
  })
})

/** 偏移 at 所在的那一行画着的字（按排版结果；单元格里的不算） */
async function lineAt(page: Page, at: number): Promise<string> {
  const { y } = await caretPointAt(page, at)
  return docTextIn(page, { x: 0, y, width: DOC_VIEWPORT.width, height: LINE_INSET * 2 })
}

test.describe('US-M6-04 紧挨在表格下面的那一段：画面与内容一致（M6-P4 S7，UR-076）@test-build', () => {
  test('US-M6-04 打字、用拼音：字就在光标那一行，撤销重做也是；保存重开一致', async ({ page }) => {
    const documentId = await openDoc(page, 'edges-below-type')
    const below = (await stream(page)).lastIndexOf(TABLE_END) + 1
    await clickAt(page, below)
    await page.keyboard.type('abc')
    await expect.poll(async () => lineAt(page, below), { message: '空段落里打字' }).toBe('abc')
    await wait(page, QUIET_MS)
    await clickAt(page, below + 1)
    await composeNi(page)
    await expect.poll(async () => lineAt(page, below), { message: '一行字中间用拼音' }).toBe('a你bc')
    await wait(page, QUIET_MS)
    await undoByShortcut(page)
    await expect.poll(async () => lineAt(page, below), { message: '撤销' }).toBe('abc')
    await redoByShortcut(page)
    await expect.poll(async () => lineAt(page, below), { message: '重做' }).toBe('a你bc')
    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-04 退格、按 Delete：删掉的字从画面上消失，不会看着还在就多删几个；撤销重做也是；保存重开一致', async ({ page }) => {
    const documentId = await openDoc(page, 'edges-below-delete')
    const below = (await stream(page)).lastIndexOf(TABLE_END) + 1
    await clickAt(page, below)
    await page.keyboard.insertText('表格下面的话')
    // 另起一段时 SDK 重新整理全文，这之前打的字在哪里都会画对
    await page.keyboard.press('Enter')
    await expect.poll(async () => lineAt(page, below), { message: '前提：打的字画在一行上' }).toBe('表格下面的话')
    await wait(page, QUIET_MS)
    await clickAt(page, below + 6)
    await page.keyboard.press('Backspace')
    await expect.poll(async () => lineAt(page, below), { message: '退格' }).toBe('表格下面的')
    await wait(page, QUIET_MS)
    await clickAt(page, below)
    await page.keyboard.press('Delete')
    await expect.poll(async () => lineAt(page, below), { message: '按 Delete' }).toBe('格下面的')
    await wait(page, QUIET_MS)
    await undoByShortcut(page)
    await expect.poll(async () => lineAt(page, below), { message: '撤销' }).toBe('表格下面的')
    await redoByShortcut(page)
    await expect.poll(async () => lineAt(page, below), { message: '重做' }).toBe('格下面的')
    await expectSavedAndReopened(page, documentId)
  })
})
