// US-M6-04、US-M6-11 有合并的格子的表格（M6-P4 S11 spec §7）：从网页粘来的表格里常有合并的表头，SDK 1.0.1 增删行列、Tab 都不认它。
// 走真实的右键菜单与按键：合并的范围随着行列变大变小，剩下的格子里的字一个不丢，新的格子点得进去、打得了字；每一步撤销重做；保存重开一致。
// S7 另加 SDK 补丁的用例（UR-080）：选中碰到合并的几格时，退格、剪切、复制、加粗、粘贴都按画出来的几格；最后一格被合并掉的表格，从外面拖过去、
// 全选都选得中，复制出去不会少了它；方向键照旧跳过被合并掉的格子。P6 另加：选中整行、整张表格，贴的东西什么也不剩时，表格不能被删掉。
// 各种位置的组合在单元测试里（apps/web/src/editor/doc-tables/）。
// 用到探针与测试构建：标签 @test-build
import type { Page } from '@playwright/test'
import { DOC_TABLE_TOKENS } from '@nerve-office/contracts'
import { clickAt, openDoc, QUIET_MS, stream, wait } from '../../support/doc-editing.ts'
import { bodyOf, expectSavedAndReopened, stylesOf } from '../../support/doc-format.ts'
import { redoByShortcut, undoByShortcut } from '../../support/doc-ime.ts'
import { docMessages, recordDocMessages } from '../../support/doc-messages.ts'
import { copySelected, recordClipboard } from '../../support/doc-paste.ts'
import { docSnapshot, docViewState, setDocSelection } from '../../support/doc-probe.ts'
import { pasteIntoDoc } from '../../support/doc-read-only.ts'
import { convergedTemplate } from '../../support/doc-roundtrip.ts'
import { chooseFromCellMenu, dragAcrossCells, drawnTable, openCellMenu } from '../../support/doc-tables.ts'
import { expect, test } from '../../support/fixtures.ts'
import { pressUniverShortcut } from '../../support/keyboard.ts'
import { EDITOR_TEST_TIMEOUT } from '../../support/sheet.ts'

// 打开编辑器的用例：整份 spec 放宽时限（support/sheet.ts 里有实测数字与理由）
test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

const FIRST = 'M0 文字文档样本'
/** 标题占满一行，甲占两行，庚占两列；标题有底色 */
const TABLE = '<table><tr><th colspan="3" style="background:#1f4e79;color:#fff">标题</th></tr><tr><td rowspan="2">甲</td><td>乙</td><td>丙</td></tr><tr><td>丁</td><td>戊</td></tr><tr><td>己</td><td colspan="2">庚</td></tr></table>'
const DRAWN = [
  ['标题', '←', '←'],
  ['甲', '乙', '丙'],
  ['↑', '丁', '戊'],
  ['己', '庚', '←'],
]

/** 打开一份只有一段字的文档，在它下面粘贴这张表格 */
async function openWithTable(page: Page, prefix: string, html = TABLE): Promise<string> {
  const documentId = await openDoc(page, prefix, convergedTemplate('minimal'))
  await setDocSelection(page, FIRST, FIRST.length)
  await page.keyboard.press('Enter')
  await wait(page, QUIET_MS)
  await pasteIntoDoc(page, { html, text: '' })
  await expect.poll(async () => stream(page), { message: '表格粘进来了' }).toContain('庚')
  await wait(page, QUIET_MS)
  return documentId
}

async function drawn(page: Page): Promise<string[][]> {
  return drawnTable(await docSnapshot(page))
}

/** 撤销一次回到 before，重做一次回到 after（画出来的样子） */
async function expectOneStep(page: Page, before: string[][], after: string[][]): Promise<void> {
  await wait(page, QUIET_MS)
  await undoByShortcut(page)
  await expect.poll(async () => drawn(page), { message: '一步撤销' }).toEqual(before)
  await wait(page, QUIET_MS)
  await redoByShortcut(page)
  await expect.poll(async () => drawn(page), { message: '重做回来' }).toEqual(after)
  await wait(page, QUIET_MS)
}

/** text 所在的格子里的偏移，在它的字后面 */
async function after(page: Page, text: string): Promise<number> {
  return (await stream(page)).indexOf(text) + text.length
}

/** 一步：在 at 那一格上右键、依次选 path，表格成了 expected；有 typing 的接着打字，字落进新的一格之后是 typed */
interface Step {
  readonly at: string
  readonly path: readonly [string, string]
  readonly expected: string[][]
  readonly typing?: string
  readonly typed?: string[][]
}

/** 做一步，撤销、重做各核对一次 */
async function expectStep(page: Page, { at, path, expected, typing, typed }: Step): Promise<void> {
  const before = await drawn(page)
  await chooseFromCellMenu(page, await after(page, at), path)
  await expect.poll(async () => drawn(page), { message: '改了表格' }).toEqual(expected)
  await wait(page, QUIET_MS)
  await undoByShortcut(page)
  await expect.poll(async () => drawn(page), { message: '一步撤销' }).toEqual(before)
  await redoByShortcut(page)
  await expect.poll(async () => drawn(page), { message: '重做回来' }).toEqual(expected)
  await wait(page, QUIET_MS)
  if (typing === undefined)
    return
  await undoByShortcut(page)
  await wait(page, QUIET_MS)
  await chooseFromCellMenu(page, await after(page, at), path)
  await expect.poll(async () => drawn(page)).toEqual(expected)
  // 光标已经在新的一格里：接着打字，不用再点
  await page.keyboard.type(typing)
  await expect.poll(async () => drawn(page), { message: '字落进新的一格' }).toEqual(typed)
  await wait(page, QUIET_MS)
}

test.describe('US-M6-04 有合并的格子的表格（M6-P4 S11）@test-build', () => {
  test('US-M6-04 右键菜单插入、删除行列：合并的范围跟着变，字一个不丢；新的格子接着就能打字；每一步撤销重做；保存重开一致', async ({ page }) => {
    const documentId = await openWithTable(page, 'merges-menu')
    expect(await drawn(page), '前提：合并的格子粘进来了').toEqual(DRAWN)
    const steps: readonly Step[] = [
      {
        at: '丁',
        path: ['插入', '上方插入行'],
        expected: [['标题', '←', '←'], ['甲', '乙', '丙'], ['↑', '', ''], ['↑', '丁', '戊'], ['己', '庚', '←']],
        typing: '新',
        typed: [['标题', '←', '←'], ['甲', '乙', '丙'], ['↑', '新', ''], ['↑', '丁', '戊'], ['己', '庚', '←']],
      },
      {
        at: '标题',
        path: ['插入', '右方插入列'],
        expected: [['标题', '←', '←', ''], ['甲', '乙', '丙', ''], ['↑', '新', '', ''], ['↑', '丁', '戊', ''], ['己', '庚', '←', '']],
        typing: '备注',
        typed: [['标题', '←', '←', '备注'], ['甲', '乙', '丙', ''], ['↑', '新', '', ''], ['↑', '丁', '戊', ''], ['己', '庚', '←', '']],
      },
      {
        at: '乙',
        path: ['插入', '左方插入列'],
        expected: [['标题', '←', '←', '←', '备注'], ['甲', '', '乙', '丙', ''], ['↑', '', '新', '', ''], ['↑', '', '丁', '戊', ''], ['己', '', '庚', '←', '']],
      },
      {
        at: '乙',
        path: ['表格删除', '删除行'],
        expected: [['标题', '←', '←', '←', '备注'], ['甲', '', '新', '', ''], ['↑', '', '丁', '戊', ''], ['己', '', '庚', '←', '']],
      },
      {
        at: '甲',
        path: ['表格删除', '删除列'],
        expected: [['标题', '←', '←', '备注'], ['', '新', '', ''], ['', '丁', '戊', ''], ['', '庚', '←', '']],
      },
    ]
    for (const step of steps)
      await test.step(`在“${step.at}”上：${step.path.join(' → ')}`, async () => expectStep(page, step))
    const cells = Object.values((JSON.parse(await docSnapshot(page)) as { tableSource: Record<string, { tableRows: { tableCells: { backgroundColor?: { rgb: string } }[] }[] }> }).tableSource)[0]?.tableRows[0]?.tableCells
    expect(cells?.map(cell => cell.backgroundColor?.rgb), '底色仍在标题上').toEqual(['#1f4e79', undefined, undefined, undefined])
    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-04 拖着选中碰到合并的几格，删除行、删除列：画出来的几行、几列都删，各一步撤销重做；保存重开一致', async ({ page }) => {
    const documentId = await openWithTable(page, 'merges-drag')
    // 从丙拖到甲：画出来是两整行
    const rows = await dragAcrossCells(page, await after(page, '丙'), await after(page, '甲'))
    await openCellMenu(page, rows, ['表格删除', '删除行'])
    await expect.poll(async () => drawn(page)).toEqual([['标题', '←', '←'], ['己', '庚', '←']])
    await expectOneStep(page, DRAWN, [['标题', '←', '←'], ['己', '庚', '←']])
    await undoByShortcut(page)
    await expect.poll(async () => drawn(page)).toEqual(DRAWN)
    await wait(page, QUIET_MS)
    // 从丁拖到甲：画出来是前两列
    const columns = await dragAcrossCells(page, await after(page, '丁'), await after(page, '甲'))
    await openCellMenu(page, columns, ['表格删除', '删除列'])
    await expect.poll(async () => drawn(page)).toEqual([['标题'], ['丙'], ['戊'], ['庚']])
    await expectOneStep(page, DRAWN, [['标题'], ['丙'], ['戊'], ['庚']])
    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-04 Tab 依次走过看得见的格子，合并掉的跳过；最后一格再按在下面插入一行，一步撤销重做，接着打字；Shift+Tab 往回走；保存重开一致', async ({ page }) => {
    const documentId = await openWithTable(page, 'merges-tab')
    await setDocSelection(page, '标题', 2)
    await wait(page, QUIET_MS)
    // 每到一格都选中里面的字，打字就换掉它
    for (let index = 1; index <= 7; index += 1) {
      await page.keyboard.press('Tab')
      await wait(page, QUIET_MS)
      await page.keyboard.type(String(index))
      await wait(page, QUIET_MS)
    }
    const walked = [['标题', '←', '←'], ['1', '2', '3'], ['↑', '4', '5'], ['6', '7', '←']]
    expect(await drawn(page)).toEqual(walked)
    await page.keyboard.press('Tab')
    await expect.poll(async () => drawn(page), { message: '最后一格再按：下面插入一行' }).toHaveLength(5)
    await expectOneStep(page, walked, await drawn(page))
    await page.keyboard.type('8')
    await expect.poll(async () => (await drawn(page))[4]).toEqual(['8', '', ''])
    await wait(page, QUIET_MS)
    await page.keyboard.press('Shift+Tab')
    await wait(page, QUIET_MS)
    await page.keyboard.type('九')
    await expect.poll(async () => (await drawn(page))[3], { message: '往回一格' }).toEqual(['6', '九', '←'])
    expect(bodyOf(await docSnapshot(page)).dataStream).toContain('标题')
    await expectSavedAndReopened(page, documentId)
  })
})

/** 甲、乙、丁清空之后 */
const EMPTIED = [
  ['标题', '←', '←'],
  ['', '', '丙'],
  ['↑', '', '戊'],
  ['己', '庚', '←'],
]

/** 从甲拖到丁：画出来的是甲、乙、丁 */
async function selectMerged(page: Page): Promise<void> {
  await wait(page, QUIET_MS)
  await dragAcrossCells(page, await after(page, '甲'), await after(page, '丁'))
  await wait(page, QUIET_MS)
}

/** 加粗了的格子 */
async function boldCells(page: Page): Promise<string[]> {
  const body = bodyOf(await docSnapshot(page))
  return ['标题', '甲', '乙', '丙', '丁', '戊', '己', '庚'].filter(text => text !== '标题' && stylesOf(body, text).every(style => style.bl === 1))
}

/** 光标能停的地方，从前到后：各段、各个看得见的格子里每个字的前面与末尾。样本里只有被合并掉的格子是空的 */
function caretStops(text: string): number[] {
  const marks = [...Object.values(DOC_TABLE_TOKENS), '\n']
  return [...text].flatMap((char, at) => marks.includes(char) || (char === '\r' && text[at - 1] === DOC_TABLE_TOKENS.cellStart) ? [] : [at])
}

/** 光标从 from 起一路按 key，每按一次停在哪里，直到停过 count 处 */
async function walk(page: Page, key: string, from: number, count: number): Promise<number[]> {
  const stops = [from]
  while (stops.length < count) {
    const last = stops.at(-1) ?? from
    await page.keyboard.press(key)
    await expect.poll(async () => (await docViewState(page))?.selection?.start, { message: `在偏移 ${last} 按 ${key}，光标挪开了` }).not.toBe(last)
    stops.push((await docViewState(page))?.selection?.start ?? Number.NaN)
  }
  return stops
}

test.describe('US-M6-04 选中的几格碰到合并的格子（M6-P4 S7，UR-080）@test-build', () => {
  test('US-M6-04 方向键：一路按 →、← 依次走过每个看得见的格子，被合并掉的跳过；按住 Shift 往右选进下一行', async ({ page }) => {
    await openWithTable(page, 'merges-keys')
    const text = await stream(page)
    const stops = caretStops(text)
    const [first = Number.NaN, last = Number.NaN] = [stops[0], stops.at(-1)]
    await clickAt(page, first)
    expect(await walk(page, 'ArrowRight', first, stops.length), '一路往右').toEqual(stops)
    expect(await walk(page, 'ArrowLeft', last, stops.length), '再一路往左').toEqual(stops.toReversed())

    await clickAt(page, await after(page, '标题'))
    await page.keyboard.press('Shift+ArrowRight')
    await wait(page, QUIET_MS)
    await page.keyboard.press('Backspace')
    // 整行都选中时，SDK 的退格去掉这几行
    await expect.poll(async () => drawn(page), { message: '选中的是标题到甲占的三行，不是标题自己的字' }).toEqual([['己', '庚', '←']])
  })

  test('US-M6-04 退格、剪切、复制、加粗、粘贴：都按画出来的几格，一步撤销、一步重做；保存重开一致', async ({ page }) => {
    const documentId = await openWithTable(page, 'merges-select')
    await recordClipboard(page)

    await test.step('退格：清空画出来的几格', async () => {
      await selectMerged(page)
      await page.keyboard.press('Backspace')
      await expect.poll(async () => drawn(page)).toEqual(EMPTIED)
      await expectOneStep(page, DRAWN, EMPTIED)
      await undoByShortcut(page)
      await expect.poll(async () => drawn(page)).toEqual(DRAWN)
    })

    await test.step('复制、剪切：带走的也是这几格', async () => {
      await selectMerged(page)
      const copied = await copySelected(page)
      expect(copied.text.replaceAll(/\P{Script=Han}/gu, ''), '复制').toBe('甲乙丁')
      expect(await drawn(page), '复制不改正文').toEqual(DRAWN)
      await pressUniverShortcut(page, 'X')
      await expect.poll(async () => drawn(page), { message: '剪切' }).toEqual(EMPTIED)
      await expectOneStep(page, DRAWN, EMPTIED)
      await undoByShortcut(page)
      await expect.poll(async () => drawn(page)).toEqual(DRAWN)
    })

    await test.step('粘贴文字：换掉这几格，写进第一格', async () => {
      await selectMerged(page)
      await pasteIntoDoc(page, { text: '新' })
      await expect.poll(async () => (await drawn(page)).map(row => row.map(text => text.trim()))).toEqual([['标题', '←', '←'], ['新', '', '丙'], ['↑', '', '戊'], ['己', '庚', '←']])
      await expectOneStep(page, DRAWN, await drawn(page))
      await undoByShortcut(page)
      await expect.poll(async () => drawn(page)).toEqual(DRAWN)
    })

    await test.step('加粗：只有这几格；接着再按一次，还是这几格', async () => {
      await selectMerged(page)
      await pressUniverShortcut(page, 'B')
      await expect.poll(async () => boldCells(page)).toEqual(['甲', '乙', '丁'])
      await wait(page, QUIET_MS)
      await pressUniverShortcut(page, 'B')
      await expect.poll(async () => boldCells(page), { message: '选区没有变，再按一次取消加粗' }).toEqual([])
      await wait(page, QUIET_MS)
      await pressUniverShortcut(page, 'B')
      await expect.poll(async () => boldCells(page)).toEqual(['甲', '乙', '丁'])
    })

    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-04 最后一格被合并掉的表格：从上面拖到下面选得中它，退格一起去掉；全选再复制，粘到文末仍有这张表格；保存重开一致', async ({ page }) => {
    const LAST_COVERED = '<p>前面</p><table><tr><td>一</td><td>二</td></tr><tr><td>三</td><td rowspan="2">四</td></tr><tr><td>五</td></tr></table><p>后面</p>'
    const TABLE_DRAWN = [['一', '二'], ['三', '四'], ['五', '↑']]
    const documentId = await openDoc(page, 'merges-last', convergedTemplate('minimal'))
    await recordClipboard(page)
    await setDocSelection(page, FIRST, FIRST.length)
    await page.keyboard.press('Enter')
    await wait(page, QUIET_MS)
    await pasteIntoDoc(page, { html: LAST_COVERED, text: '' })
    await expect.poll(async () => stream(page)).toContain('后面')
    expect(await drawn(page), '前提：最后一格被四盖住').toEqual(TABLE_DRAWN)

    await test.step('从“前面”中间拖到“后面”中间，退格', async () => {
      await wait(page, QUIET_MS)
      await dragAcrossCells(page, await after(page, '前'), await after(page, '后'))
      await wait(page, QUIET_MS)
      await page.keyboard.press('Backspace')
      await expect.poll(async () => drawn(page), { message: '表格一起去掉' }).toEqual([])
      expect(await stream(page)).toContain('前\r面')
      await wait(page, QUIET_MS)
      await undoByShortcut(page)
      await expect.poll(async () => drawn(page), { message: '一步撤销' }).toEqual(TABLE_DRAWN)
    })

    await test.step('全选、复制，粘到文末', async () => {
      await wait(page, QUIET_MS)
      await setDocSelection(page, '前面', 0)
      // 第一次选中这一段，第二次是整篇
      await pressUniverShortcut(page, 'A')
      await wait(page, QUIET_MS)
      await pressUniverShortcut(page, 'A')
      await wait(page, QUIET_MS)
      const copied = await copySelected(page)
      expect(copied.text.replaceAll(/\P{Script=Han}/gu, '')).toBe('文字文档样本前面一二三四五后面')
      const end = (await stream(page)).length - 2
      await page.evaluate(at => window.__nerveDocProbe?.document.setSelection(at, at), end)
      await wait(page, QUIET_MS)
      await pasteIntoDoc(page, copied)
      await expect.poll(async () => (await stream(page)).split('一').length - 1, { message: '两张表格' }).toBe(2)
    })

    await expectSavedAndReopened(page, documentId)
  })
})

test.describe('US-M6-11 选中整行、整张表格再粘贴@test-build', () => {
  test('US-M6-11 贴的东西清洗之后什么也不剩（几段都只有别处的图片）：表格原样留着，说明没有可以粘贴的；保存重开一致', async ({ page }) => {
    const grid = [['甲', '乙'], ['丙', '庚']]
    const documentId = await openWithTable(page, 'merges-paste-nothing', '<table><tr><td>甲</td><td>乙</td></tr><tr><td>丙</td><td>庚</td></tr></table>')
    expect(await drawn(page)).toEqual(grid)
    const before = await stream(page)
    await recordDocMessages(page)
    const pictures = Array.from({ length: 3 }).fill('<p><img src="https://third.example/a.png" width="90" height="90"></p>').join('<p><br></p>')
    for (const [index, [name, last]] of ([['整行', '乙'], ['整张表格', '庚']] as const).entries()) {
      await test.step(name, async () => {
        await wait(page, QUIET_MS)
        await dragAcrossCells(page, await after(page, '甲'), await after(page, last))
        await wait(page, QUIET_MS)
        await pasteIntoDoc(page, { html: pictures, text: '' })
        await expect.poll(async () => (await docMessages(page)).length, { message: '粘贴做完，说了一次' }).toBe(index + 1)
        expect(await stream(page), '正文没有变').toBe(before)
        expect(await drawn(page), '表格还在').toEqual(grid)
        expect((await docMessages(page)).at(-1)).toContain('没有可以粘贴的内容')
      })
    }
    await expectSavedAndReopened(page, documentId)
  })
})
