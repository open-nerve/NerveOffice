// US-M6-04、US-M6-11 有合并的格子的表格（M6-P4 S11 spec §7）：从网页粘来的表格里常有合并的表头，SDK 1.0.1 增删行列、Tab 都不认它。
// 走真实的右键菜单与按键：合并的范围随着行列变大变小，剩下的格子里的字一个不丢，新的格子点得进去、打得了字；每一步撤销重做；保存重开一致。
// 各种位置的组合在单元测试里（apps/web/src/editor/doc-tables/）。
// 用到探针与测试构建：标签 @test-build
import type { Page } from '@playwright/test'
import { openDoc, QUIET_MS, stream, wait } from '../../support/doc-editing.ts'
import { bodyOf, expectSavedAndReopened } from '../../support/doc-format.ts'
import { redoByShortcut, undoByShortcut } from '../../support/doc-ime.ts'
import { docSnapshot, setDocSelection } from '../../support/doc-probe.ts'
import { pasteIntoDoc } from '../../support/doc-read-only.ts'
import { convergedTemplate } from '../../support/doc-roundtrip.ts'
import { chooseFromCellMenu, dragAcrossCells, drawnTable, openCellMenu } from '../../support/doc-tables.ts'
import { expect, test } from '../../support/fixtures.ts'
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

  test('US-M6-04 拖着选中碰到合并的几格，删除行、删除列：画出来的几行、几列都删；保存重开一致', async ({ page }) => {
    const documentId = await openWithTable(page, 'merges-drag')
    // 从丙拖到甲：画出来是两整行
    const rows = await dragAcrossCells(page, await after(page, '丙'), await after(page, '甲'))
    await openCellMenu(page, rows, ['表格删除', '删除行'])
    await expect.poll(async () => drawn(page)).toEqual([['标题', '←', '←'], ['己', '庚', '←']])
    await wait(page, QUIET_MS)
    await undoByShortcut(page)
    await expect.poll(async () => drawn(page)).toEqual(DRAWN)
    await wait(page, QUIET_MS)
    // 从丁拖到甲：画出来是前两列
    const columns = await dragAcrossCells(page, await after(page, '丁'), await after(page, '甲'))
    await openCellMenu(page, columns, ['表格删除', '删除列'])
    await expect.poll(async () => drawn(page)).toEqual([['标题'], ['丙'], ['戊'], ['庚']])
    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-04 Tab 依次走过看得见的格子，合并掉的跳过；最后一格再按在下面插入一行，接着打字；Shift+Tab 往回走', async ({ page }) => {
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
    expect(await drawn(page)).toEqual([['标题', '←', '←'], ['1', '2', '3'], ['↑', '4', '5'], ['6', '7', '←']])
    await page.keyboard.press('Tab')
    await expect.poll(async () => drawn(page), { message: '最后一格再按：下面插入一行' }).toHaveLength(5)
    await wait(page, QUIET_MS)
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
