// 常用的表格功能照常可用（P4 设计 §3.6.9，ADR-009，审查 B2）：编辑器的身份换成平台"全部允许"的授权服务、SDK 的当前用户保持匿名之后，
// SDK 的权限检查照常放行：界面入口可用，命令照常执行，结果随保存写到服务器上。每项都经界面操作，按接口取回的快照核对。
// 另有变更检测的两类（P4 设计 §3.6.5）：只改视图不算修改，改格式算修改。
// M6-P3 S9 加查找面板展开替换之后在查找框里按回车（find-replace 补丁 UR-053，US-M5-04，测试构建）；M6-P6 加查不到时按回车（UR-097）。
import type { Page } from '@playwright/test'
import { createUser } from '../../support/database.ts'
import { wait } from '../../support/doc-editing.ts'
import { commandMark, waitForCommand } from '../../support/editor-probe.ts'
import { expect, test } from '../../support/fixtures.ts'
import { loginThroughApi } from '../../support/session.ts'
import { appendSheet, cellOf, createSheetThroughApi, EDITOR_TEST_TIMEOUT, openAndEnterEditing, reloadAndEnterEditing, resourceOf, ribbon, saveAndWait, savedContent, saveStatus, selectCell, selectRange, sheetTab, typeInCell } from '../../support/sheet.ts'

// 打开编辑器的用例：整份 spec 放宽时限（support/sheet.ts 里有实测数字与理由）
test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

const FIRST_SHEET = 'sheet-1'

/** A1:A3 这样一列三格的区域（快照里的写法） */
const A1_TO_A3 = { startRow: 0, startColumn: 0, endRow: 2, endColumn: 0 }

async function openNewSheet(page: Page, prefix: string): Promise<string> {
  await loginThroughApi(page, await createUser(prefix))
  const documentId = await createSheetThroughApi(page)
  await openAndEnterEditing(page, documentId, 'steady')
  return documentId
}

/** 在第一张表的 A1:A3 键入 3、1、2 */
async function typeNumbers(page: Page): Promise<void> {
  await typeInCell(page, 'A1', '3')
  await typeInCell(page, 'A2', '1')
  await typeInCell(page, 'A3', '2')
}

function sidebar(page: Page) {
  return page.getByRole('complementary', { name: '侧边栏' })
}

test.describe('US-M1-05 常用的表格功能照常可用并保存（身份替换之后，ADR-009）', () => {
  test('增删工作表', async ({ page }) => {
    const documentId = await openNewSheet(page, 'features-sheets')
    await appendSheet(page)
    await expect(page.getByRole('tab', { name: '工作表2' })).toHaveAttribute('aria-selected', 'true')
    await saveAndWait(page)
    expect((await savedContent(page, documentId)).snapshot.sheetOrder).toHaveLength(2)

    await page.getByRole('tab', { name: '工作表2' }).click({ button: 'right' })
    await page.getByRole('button', { name: '删除', exact: true }).click()
    await page.getByRole('dialog', { name: '删除工作表' }).getByRole('button', { name: '确定' }).click()
    await expect(page.getByRole('tab', { name: '工作表2' })).toHaveCount(0)
    await saveAndWait(page)
    expect((await savedContent(page, documentId)).snapshot.sheetOrder).toEqual([FIRST_SHEET])
  })

  test('排序与筛选', async ({ page }) => {
    const documentId = await openNewSheet(page, 'features-sort-filter')
    await typeNumbers(page)
    await selectRange(page, 'A1', 'A3')
    const data = await ribbon(page, '数据')
    await data.getByRole('button', { name: '排序' }).click()
    await page.getByRole('menuitem', { name: '当前区域升序' }).click()
    // 筛选的按钮没有可访问的名称（SDK 的界面如此），按它的命令标记定位
    await data.locator('[data-u-command="sheet.command.smart-toggle-filter"]').filter({ visible: true }).click()
    await saveAndWait(page)

    const { snapshot } = await savedContent(page, documentId)
    expect(['A1', 'A2', 'A3'].map(a1 => cellOf(snapshot, a1)?.v)).toEqual([1, 2, 3])
    expect(resourceOf(snapshot, 'SHEET_FILTER_PLUGIN')).toMatchObject({ [FIRST_SHEET]: { ref: A1_TO_A3 } })
  })

  test('条件格式与数据验证', async ({ page }) => {
    const documentId = await openNewSheet(page, 'features-cf-dv')
    await typeNumbers(page)
    await selectRange(page, 'A1', 'A3')
    const data = await ribbon(page, '数据')
    await data.getByRole('button', { name: '条件格式' }).click()
    await page.getByRole('menuitem', { name: '突出显示单元格' }).click()
    // 默认的规则是"文本包含"：填上要包含的文字
    await sidebar(page).getByRole('textbox').fill('1')
    await sidebar(page).getByRole('button', { name: '确认' }).click()
    await sidebar(page).getByRole('button', { name: '关闭侧边栏' }).click()

    await selectCell(page, 'C3')
    await data.getByRole('button', { name: '数据验证' }).click()
    await page.getByRole('menuitem', { name: '新建规则' }).click()
    // 新建的规则是"数字等于 100"
    await sidebar(page).getByRole('button', { name: '确认' }).click()
    await saveAndWait(page)

    const { snapshot } = await savedContent(page, documentId)
    expect(resourceOf(snapshot, 'SHEET_CONDITIONAL_FORMATTING_PLUGIN')).toMatchObject({
      [FIRST_SHEET]: [{ ranges: [A1_TO_A3], rule: { type: 'highlightCell', operator: 'containsText', value: '1' } }],
    })
    expect(resourceOf(snapshot, 'SHEET_DATA_VALIDATION_PLUGIN')).toMatchObject({
      [FIRST_SHEET]: [{ type: 'decimal', operator: 'equal', formula1: '100', ranges: [{ startRow: 2, startColumn: 2, endRow: 2, endColumn: 2 }] }],
    })
  })

  test('批注与查找替换', async ({ page }) => {
    const documentId = await openNewSheet(page, 'features-note-replace')
    await typeInCell(page, 'B1', 'apple')
    await typeInCell(page, 'B2', 'apple pie')

    await selectCell(page, 'D4', { button: 'right' })
    await page.getByRole('button', { name: '添加批注' }).click()
    await page.getByRole('textbox', { name: '在此输入' }).click()
    await page.keyboard.type('check later')
    // 点别处，批注写入；查找时选中的是这一格（选中区域时只在区域里查找）
    await selectCell(page, 'F8')

    const data = await ribbon(page, '数据')
    await data.getByRole('button', { name: '查找替换' }).click()
    const find = page.getByRole('dialog', { name: '查找' })
    await find.getByText('替换 / 高级查找').click()
    await find.getByRole('textbox', { name: '输入查找内容' }).fill('apple')
    await find.getByRole('textbox', { name: '输入替换内容' }).fill('banana')
    await find.getByRole('button', { name: '查找', exact: true }).click()
    // 两处匹配（当前是第几处取决于选中的位置）
    await expect(find).toContainText(/[12]\/2/)
    await find.getByRole('button', { name: '替换全部' }).click()
    await page.getByRole('dialog', { name: '确定要替换所有的匹配项吗？' }).getByRole('button', { name: '确定' }).click()
    await find.getByRole('button', { name: 'Close' }).click()
    await saveAndWait(page)

    const { snapshot } = await savedContent(page, documentId)
    expect([cellOf(snapshot, 'B1')?.v, cellOf(snapshot, 'B2')?.v]).toEqual(['banana', 'banana pie'])
    expect(resourceOf(snapshot, 'SHEET_NOTE_PLUGIN')).toMatchObject({ [FIRST_SHEET]: { 3: { 3: { note: 'check later', row: 3, col: 3 } } } })
  })
})

// 从查找面板展开“替换 / 高级查找”之后，新的查找框在挂载时就取得焦点，SDK 1.0.1 的对话框把这一刻判成“查找框没有焦点”，焦点不离开，回车就一直不跳
// （find-replace 的补丁 UR-053，M6-P3 S5）。对话框是表格与文字文档共用的；上面的用例在展开之后点“查找”按钮，碰不到这一点
// （S9 独立审查 C Minor-2、D 观察 5：补丁之前失败的是文字文档的两条，doc-editor/find-replace.spec.ts）
test.describe('US-M5-04 查找面板展开替换之后，在查找框里按回车跳到下一处（find-replace 补丁 UR-053）', { tag: '@test-build' }, () => {
  test('US-M5-04 展开“替换 / 高级查找”，焦点留在新的查找框里填上要找的词：回车跳到一处，再按回车跳到另一处', async ({ page }) => {
    await openNewSheet(page, 'features-find-advanced')
    await typeInCell(page, 'B1', 'apple')
    await typeInCell(page, 'B2', 'apple pie')
    // 选中别处的一格：查找整张表（选中区域时只在区域里查找）
    await selectCell(page, 'F8')
    await (await ribbon(page, '数据')).getByRole('button', { name: '查找替换' }).click()
    const find = page.getByRole('dialog', { name: '查找' })
    await find.getByText('替换 / 高级查找', { exact: true }).click()
    await expect(find.getByRole('textbox', { name: '输入替换内容' })).toBeVisible()
    const input = find.getByRole('textbox', { name: '输入查找内容' })
    await expect(input, '展开之后焦点在新的查找框里（之后不再移动，对话框收不到新的 focusin）').toBeFocused()
    await input.fill('apple')
    /** 面板上“第几处/共 2 处”的第几处；没有显示时为 undefined */
    const position = async (): Promise<string | undefined> => /(\d+)\/2/.exec(await find.textContent() ?? '')?.[1]
    let last = await position()
    for (const round of ['第一次', '第二次']) {
      const mark = await commandMark(page)
      await input.press('Enter')
      await waitForCommand(page, mark, { phase: 'executed', id: 'ui.operation.go-to-next-match' })
      await expect.poll(position, { message: `${round}按回车跳到了另一处（上一次是 ${last ?? '没有'}）` }).not.toBe(last)
      last = await position()
      expect(['1', '2'], `${round}按回车之后面板上是第 1 或第 2 处`).toContain(last)
    }
  })
})

// 找到的内容清掉（或者切到没有它的工作表）之后，再查一个没有的词、按回车，SDK 一直找下去，整页卡死（find-replace 的补丁 UR-097，M6-P6）。
// 卡死时按键这一步等不到回应
test.describe('US-M5-04 查不到的时候按回车（find-replace 补丁 UR-097）', { tag: '@test-build' }, () => {
  const GONE: readonly (readonly [string, (page: Page) => Promise<void>])[] = [
    ['找到的一格清掉', async (page) => {
      await selectCell(page, 'B1')
      await page.keyboard.press('Delete')
    }],
    ['切到没有这个词的工作表', async page => appendSheet(page)],
  ]
  for (const [name, act] of GONE) {
    test(`US-M5-04 ${name}，再查一个没有的词、按回车：什么也不选，页面照常响应，接着查别的词`, async ({ page }) => {
      await openNewSheet(page, 'features-find-none')
      await typeInCell(page, 'B1', 'apple')
      await typeInCell(page, 'B2', 'pear')
      await selectCell(page, 'F8')
      await (await ribbon(page, '数据')).getByRole('button', { name: '查找替换' }).click()
      const find = page.getByRole('dialog', { name: '查找' })
      const input = find.getByRole('textbox', { name: '输入查找内容' })
      await input.fill('apple')
      await expect(find).toContainText('1/1')
      await act(page)
      await expect(find).toContainText('无结果')
      await input.fill('zebra')
      // 停下输入半秒之后 SDK 才查；查完还是“无结果”，界面上看不出来，只能等过它
      await wait(page, 900)
      await input.press('Enter', { timeout: 10_000 })
      await expect(find).toContainText('无结果')
      await sheetTab(page, '工作表1').click()
      await input.fill('pear')
      await expect(find).toContainText('1/1')
    })
  }
})

// SDK 每 200 毫秒只看最后一次改了什么，手快时面板上是新词、“替换全部”换掉的却是旧词（find-replace 的补丁 UR-092，DEF-116，M6-P6）。面板与查找服务
// 两类编辑器共用，另一种次序（紧接着改替换词）在文字文档的用例里。时间停住再按，几下都落在同一个 200 毫秒里
test.describe('US-M5-04 替换面板里改了查找词、紧接着按回车（find-replace 补丁 UR-092）', { tag: '@test-build' }, () => {
  test('US-M5-04 找到的是新词，“替换全部”只换新词（DEF-116）', async ({ page }) => {
    await page.clock.install()
    const documentId = await openNewSheet(page, 'features-find-changed')
    await typeInCell(page, 'B1', 'apple')
    await typeInCell(page, 'B2', 'apple pie')
    await typeInCell(page, 'B3', 'apples')
    await selectCell(page, 'F8')
    await (await ribbon(page, '数据')).getByRole('button', { name: '查找替换' }).click()
    const find = page.getByRole('dialog', { name: '查找' })
    await find.getByText('替换 / 高级查找', { exact: true }).click()
    await find.getByRole('textbox', { name: '输入替换内容' }).fill('banana')
    const input = find.getByRole('textbox', { name: '输入查找内容' })
    await input.fill('apple')
    await input.press('Enter')
    await expect(find).toContainText('/3')
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000))
    await input.press('Enter')
    await page.keyboard.press('s')
    await input.press('Enter')
    await page.clock.resume()
    await expect(input).toHaveValue('apples')
    await expect(find).toContainText('1/1')
    await find.getByRole('button', { name: '替换全部' }).click()
    await page.getByRole('dialog', { name: '确定要替换所有的匹配项吗？' }).getByRole('button', { name: '确定' }).click()
    await find.getByRole('button', { name: 'Close' }).click()
    await saveAndWait(page)
    const { snapshot } = await savedContent(page, documentId)
    expect(['B1', 'B2', 'B3'].map(cell => cellOf(snapshot, cell)?.v)).toEqual(['apple', 'apple pie', 'banana'])
  })
})

test.describe('US-M1-05 只改视图不算修改，改格式算修改（P4 设计 §3.6.5）', () => {
  test('选中、滚动、缩放、切换工作表、查找：仍是已保存，离开不提示；加粗：有未保存的修改，保存后格式在服务器上', async ({ page }) => {
    const documentId = await openNewSheet(page, 'view-only')
    await typeInCell(page, 'A1', 'apple')
    await appendSheet(page)
    await saveAndWait(page)
    const { revision } = await savedContent(page, documentId)

    await page.getByRole('tab', { name: '工作表1' }).click()
    await selectRange(page, 'B2', 'D4')
    await selectCell(page, 'C3')
    const find = page.getByRole('dialog', { name: '查找' })
    await (await ribbon(page, '数据')).getByRole('button', { name: '查找替换' }).click()
    await find.getByRole('textbox', { name: '输入查找内容' }).fill('apple')
    await find.getByRole('textbox', { name: '输入查找内容' }).press('Enter')
    await expect(find).toContainText('1/1')
    await find.getByRole('button', { name: 'Close' }).click()
    await page.getByRole('button', { name: '放大' }).click()
    await expect(page.getByRole('textbox', { name: '缩放' })).not.toHaveValue('100%')
    await page.locator('canvas[id^="univer-sheet-main-canvas_"]').hover()
    await page.mouse.wheel(0, 600)
    await expect(saveStatus(page)).toHaveText('已保存到云端')

    // 离开时浏览器不提示：记下出现的对话框并接受（不接受的话页面不会离开）
    const dialogs: string[] = []
    page.on('dialog', (dialog) => {
      dialogs.push(dialog.type())
      void dialog.accept()
    })
    await reloadAndEnterEditing(page, 'steady')
    expect(dialogs).toEqual([])
    expect((await savedContent(page, documentId)).revision).toBe(revision)

    await page.getByRole('tab', { name: '工作表1' }).click()
    await selectCell(page, 'A1')
    await (await ribbon(page, '开始')).getByRole('button', { name: '粗体' }).click()
    await expect(saveStatus(page)).toHaveText('有未保存的修改')
    await saveAndWait(page)
    const { snapshot } = await savedContent(page, documentId)
    const style = cellOf(snapshot, 'A1')?.s
    expect(typeof style === 'string' ? snapshot.styles[style] : style).toMatchObject({ bl: 1 })
  })
})
