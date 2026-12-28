// 复制、剪切、粘贴与删除的其余入口（M6-P6；独立审查复验 V1）：右键菜单、功能区的“粘贴选项”、空段落与表格的把手。键盘的入口与内容的转换在
// paste.spec.ts、image-transfer.spec.ts；这里核对这些入口真的做了、落在该在的地方，撤销重做与保存重开一致。
// 这几个入口从浏览器的剪贴板接口读：剪贴板用替身（无头 WebKit 读不了系统剪贴板，M0-P3 报告 §5.2），复制出去的再读得回来。
// 用到探针（只在测试构建里）：标签 @test-build
import type { Locator, Page } from '@playwright/test'
import { DOC_TABLE_TOKENS } from '@nerve-office/contracts'
import { cellAt, clickAt, inserted, openDoc, QUIET_MS, stream, wait } from '../../support/doc-editing.ts'
import { bodyOf, docRibbonItem, expectSavedAndReopened, LINE_INSET, stylesOf } from '../../support/doc-format.ts'
import { redoByShortcut, undoByShortcut } from '../../support/doc-ime.ts'
import { copiedText, liveClipboard } from '../../support/doc-paste.ts'
import { docCommandMark, docContentOf, docSnapshot, expectDocUnchanged, setDocSelection, waitForDocCommand } from '../../support/doc-probe.ts'
import { caretPointAt, chooseFromParagraphMenu, chooseFromTableMenu } from '../../support/doc-tables.ts'
import { expect, test } from '../../support/fixtures.ts'
import { EDITOR_TEST_TIMEOUT } from '../../support/sheet.ts'

// 打开编辑器的用例：整份 spec 放宽时限（support/sheet.ts 里有实测数字与理由）
test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

/** 在偏移 at 那一行右键，交回打开的菜单；选中了文字时 at 在选中的字里，选区不变 */
async function openContextMenu(page: Page, at: number): Promise<Locator> {
  const { x, y } = await pointOf(page, at)
  await page.mouse.click(x, y, { button: 'right' })
  const menu = page.locator('div[tabindex="-1"]').filter({ has: page.getByText('段落设置', { exact: true }) }).last()
  await expect(menu, '右键菜单打开').toBeVisible()
  return menu
}

/** 偏移 at 处画布上的一点。量的时候光标会过去：选中文字之前量 */
async function pointOf(page: Page, at: number): Promise<{ readonly x: number, readonly y: number }> {
  const { x, y } = await caretPointAt(page, at)
  return { x: x + 3, y: y + LINE_INSET }
}

/** 做 act 一步，等 command 执行完；内容与 expected 相同，撤销回到之前，重做回来 */
async function expectStep(page: Page, act: () => Promise<void>, command: string, expected: string): Promise<void> {
  await wait(page, QUIET_MS)
  const before = await docSnapshot(page)
  const mark = await docCommandMark(page)
  await act()
  await waitForDocCommand(page, mark, { phase: 'executed', id: command })
  await expect.poll(async () => stream(page), { message: command }).toBe(expected)
  const after = await docSnapshot(page)
  await wait(page, QUIET_MS)
  await undoByShortcut(page)
  expect(docContentOf(await docSnapshot(page)), '撤销').toEqual(docContentOf(before))
  await redoByShortcut(page)
  expect(docContentOf(await docSnapshot(page)), '重做').toEqual(docContentOf(after))
  await wait(page, QUIET_MS)
}

test.describe('US-M6-11 右键菜单与功能区', { tag: '@test-build' }, () => {
  test('US-M6-11 右键菜单：复制不改文档、剪切、粘贴、删除，都作用在选中的字与右键点的地方；撤销重做正确，保存重开一致', async ({ page }) => {
    const documentId = await openDoc(page, 'clip-menu')
    await liveClipboard(page)
    const base = await stream(page)
    const at = base.indexOf('居中段落')
    const select = async (from: number, to: number): Promise<{ readonly x: number, readonly y: number }> => {
      const point = await pointOf(page, at + from)
      await page.evaluate(([from, to]) => window.__nerveDocProbe?.document.setSelection(from ?? 0, to ?? 0), [at + from, at + to])
      return point
    }
    const choose = async (point: { readonly x: number, readonly y: number }, item: string): Promise<void> => {
      await page.mouse.click(point.x, point.y, { button: 'right' })
      const menu = page.locator('div[tabindex="-1"]').filter({ has: page.getByText('段落设置', { exact: true }) }).last()
      await expect(menu, '右键菜单打开').toBeVisible()
      await menu.getByText(item, { exact: true }).click()
      await expect(menu, '选了之后菜单收起').toBeHidden()
    }

    await test.step('复制“居中”：文档不变，剪贴板里是它', async () => {
      const before = await docSnapshot(page)
      const mark = await docCommandMark(page)
      await choose(await select(0, 2), '复制')
      await expect.poll(async () => copiedText(page)).toBe('居中')
      await expectDocUnchanged(page, before, mark, '复制：')
    })

    await test.step('在“段落”后面右键粘贴', async () => {
      const point = await pointOf(page, at + 4)
      await expectStep(page, async () => choose(point, '粘贴'), 'doc.command.inner-paste', inserted(base, at + 4, '居中'))
    })

    const pasted = inserted(base, at + 4, '居中')

    await test.step('剪切“段落”：剪贴板里换成它', async () => {
      const point = await select(2, 4)
      await expectStep(page, async () => choose(point, '剪切'), 'univer.command.cut', `${pasted.slice(0, at + 2)}${pasted.slice(at + 4)}`)
      expect(await copiedText(page)).toBe('段落')
    })

    const cut = `${pasted.slice(0, at + 2)}${pasted.slice(at + 4)}`

    await test.step('删除后面贴进来的“居中”', async () => {
      const point = await select(2, 4)
      await expectStep(page, async () => choose(point, '删除'), 'doc.command.delete-left', `${cut.slice(0, at + 2)}${cut.slice(at + 4)}`)
    })

    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-11 功能区的“粘贴选项”：保留源格式、匹配目标格式、仅保留文本，都落在光标处；撤销重做正确，保存重开一致', async ({ page }) => {
    const documentId = await openDoc(page, 'clip-ribbon')
    await liveClipboard(page, { html: '<p><b>粗</b>与<span style="font-size:24pt">大</span></p>', text: '粗与大' })
    for (const [option, target, bold, large] of [['保留源格式', '居中段落', 1, 24], ['匹配目标格式', '右对齐段落', 1, 11], ['仅保留文本', '无序列表第一项', undefined, 11]] as const) {
      // 后两种的字号都跟着贴到的地方（正文的 11）；匹配目标格式时加粗留着
      await test.step(`${option}：贴在“${target}”前面`, async () => {
        const base = await stream(page)
        const at = base.indexOf(target)
        await clickAt(page, at)
        await expectStep(page, async () => {
          await docRibbonItem(page, 'doc.command.paste-special').click()
          await page.getByRole('menuitem', { name: option, exact: true }).filter({ visible: true }).click()
        }, 'doc.command.inner-paste', inserted(base, at, '粗与大'))
        const body = bodyOf(await docSnapshot(page))
        const styles = [...'粗与大'].map((_, index) => body.textRuns?.find(run => run.st <= at + index && at + index < run.ed)?.ts ?? {})
        expect([styles[0]?.bl, styles[2]?.fs], '粗体与字号').toEqual([bold, large])
      })
    }
    await expectSavedAndReopened(page, documentId)
  })
})

test.describe('US-M6-11 把手里的粘贴', { tag: '@test-build' }, () => {
  test('US-M6-11 空段落的把手：“粘贴”落在这个空段落；表格的把手：“复制”不改文档，“粘贴”落在表格下面；撤销重做正确，保存重开一致', async ({ page }) => {
    const documentId = await openDoc(page, 'clip-handle')
    await liveClipboard(page, { html: '<p>一<b>二</b></p>', text: '一二' })
    const { tableEnd } = DOC_TABLE_TOKENS
    const opened = await stream(page)
    const after = opened.indexOf(tableEnd) + 1
    expect(opened.charAt(after), '前提：表格后面是空段落').toBe('\r')
    // 紧挨着表格粘贴的自成一段，后面的空段落留着：键盘粘贴也一样
    await expectStep(page, async () => chooseFromParagraphMenu(page, after, ['粘贴']), 'doc.command.inner-paste', inserted(opened, after, '一二\r'))
    expect(stylesOf(bodyOf(await docSnapshot(page)), '一二').map(style => style.bl), '第二个字加粗').toEqual([undefined, 1])

    const base = await stream(page)
    await expectStep(page, async () => chooseFromTableMenu(page, cellAt(base, 0), ['粘贴']), 'doc.command.inner-paste', inserted(base, after, '一二\r'))

    await test.step('复制表格：文档不变，剪贴板里有它', async () => {
      const before = await docSnapshot(page)
      const mark = await docCommandMark(page)
      await setDocSelection(page, '居中段落', 1)
      await chooseFromTableMenu(page, cellAt(await stream(page), 0), ['复制'])
      await expect.poll(async () => page.evaluate(() => window.__copied?.html.includes('<table') ?? false)).toBe(true)
      await expectDocUnchanged(page, before, mark, '复制：')
    })

    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-11 右键菜单里没有点了没反应的“粘贴选项”：要换方式用功能区的那一个，或者粘贴之后浮出来的', async ({ page }) => {
    await openDoc(page, 'clip-menu-items')
    const menu = await openContextMenu(page, (await stream(page)).indexOf('居中段落') + 1)
    await expect(menu.getByText('粘贴', { exact: true })).toBeVisible()
    await expect(menu.getByText('粘贴选项', { exact: true })).toHaveCount(0)
  })
})
