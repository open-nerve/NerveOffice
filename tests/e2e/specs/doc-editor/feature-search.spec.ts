// 文字文档的“搜索功能”（Ctrl/Cmd+Shift+P，M6-P6）：它列出功能区与右键菜单里的各项，连同段落把手菜单里的，按命令的 id 执行。那时把手的菜单没有在用，
// 各项都落在光标所在的那一段。SDK 1.0.1 里有几项只有把手的菜单自己认得、没有登记成命令，从这里选只抛错（UR-089），由平台补上
// （editor/doc-block-handle.ts）；点一下正文再打开时少列几十项（UR-091，docs-ui 的补丁），关上之后键盘焦点落空（DEF-111，design 的补丁）。
// 用到探针与测试构建：标签 @test-build
import type { Locator, Page } from '@playwright/test'
import type { DocBody, UiStep } from '../../support/doc-format.ts'
import { DOC_TABLE_TOKENS } from '@nerve-office/contracts'
import { clickAt, expectTypingAt, inserted, openDoc, paragraphEnd, QUIET_MS, stream, wait } from '../../support/doc-editing.ts'
import { expectSavedAndReopened, expectUiStep } from '../../support/doc-format.ts'
import { comparableDocContent } from '../../support/doc-ime.ts'
import { focusDoc, setDocSelection } from '../../support/doc-probe.ts'
import { caretPointAt, showParagraphHandle } from '../../support/doc-tables.ts'
import { expect, test } from '../../support/fixtures.ts'
import { featureSearchKeys } from '../../support/keyboard.ts'
import { nextFrames } from '../../support/read-only.ts'
import { EDITOR_TEST_TIMEOUT } from '../../support/sheet.ts'

// 打开编辑器的用例：整份 spec 放宽时限（support/sheet.ts 里有实测数字与理由）
test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

/** 键盘焦点到正文，照 place 放好光标，打开，等各项列全；open 是怎么打开，没有写明时按快捷键 */
async function openSearch(page: Page, place: () => Promise<unknown> = async () => {}, open: () => Promise<void> = async () => page.keyboard.press(await featureSearchKeys(page))): Promise<Locator> {
  await focusDoc(page)
  await place()
  await open()
  const search = page.getByRole('dialog', { name: '搜索功能' })
  await expect(search.getByRole('option').first(), '列出各项').toBeVisible()
  let last = 0
  await expect.poll(async () => {
    await nextFrames(page)
    const listed = await search.getByRole('option').count()
    const settled = listed > 0 && listed === last
    last = listed
    return settled
  }, { message: '各项列全' }).toBe(true)
  return search
}

/** 照 place 放好光标，打开，选菜单项的 id 是 item 的那一项（同名的有好几项），等对话框收起 */
async function chooseFromSearch(page: Page, place: () => Promise<unknown>, item: string, open?: () => Promise<void>): Promise<void> {
  const search = await openSearch(page, place, open)
  await search.locator(`[role="option"][data-value*="/${item}:"]`).click()
  await expect(search, '选上之后收起').toHaveCount(0)
}

/** “居中对齐”：功能区里是下拉的一个选项，编号接在“对齐”那一项后面 */
function alignCenter(search: Locator): Locator {
  return search.locator('[role="option"][data-value$=":option:doc.command.align-center"]')
}

/** 做一步并核对撤销、重做；之前先静候，不与上一步合成一步撤销。文字的样式从中间断成两截的，按逐字的样式比 */
async function step(page: Page, { label, ...rest }: UiStep): Promise<void> {
  await test.step(label, async () => {
    await wait(page, QUIET_MS)
    await expectUiStep(page, { label, content: comparableDocContent, ...rest })
  })
}

/** 段落结尾在 at 的那一段 */
function paragraphAt(body: DocBody, at: number) {
  return body.paragraphs?.find(paragraph => paragraph.startIndex === at)
}

test.describe('文字文档的“搜索功能”', { tag: '@test-build' }, () => {
  test('US-M6-02 列出的每一项都有命令接着，选上不会只抛一个错', async ({ page }) => {
    await openDoc(page, 'search-all')
    const search = await openSearch(page)
    expect(await search.getByRole('option').count(), '点一下正文再打开，功能区与右键菜单里的各项都列出来（UR-091）').toBeGreaterThan(70)
    for (const item of ['doc.command.set-inline-format-bold', 'doc.command.order-list', 'doc.command.horizontal-line'])
      await expect(search.locator(`[role="option"][data-value*="/${item}:"]`), item).not.toHaveCount(0)
    await expect(alignCenter(search), '下拉里的一项').toHaveCount(1)
    const { listed, chosen, missing } = await page.evaluate(async () => {
      interface Commands {
        executeCommand: (id: string) => Promise<unknown>
        readonly hasCommand: (id: string) => boolean
      }
      const { _commandService: commands } = window.__nerveDocProbe?.univerAPI as unknown as { readonly _commandService: Commands }
      const ids: string[] = []
      const execute = commands.executeCommand
      // 只记下要执行哪一条，不真的执行；没有做成时对话框留着，接着选下一项
      commands.executeCommand = async (id) => {
        ids.push(id)
        return Promise.resolve(false)
      }
      const options = [...document.querySelectorAll<HTMLElement>('[role="dialog"] [role="option"]')]
      for (const option of options) {
        option.click()
        await new Promise(resolve => setTimeout(resolve))
      }
      commands.executeCommand = execute
      return { listed: options.length, chosen: ids.length, missing: ids.filter(id => !commands.hasCommand(id)) }
    })
    expect(chosen, '前提：每一项都选到了').toBe(listed)
    expect(missing, '没有登记的命令').toEqual([])
  })

  test('US-M6-02 按 Esc 关掉、用鼠标选一项、用回车选一项之后，键盘焦点回到正文，接着打的字进光标原来的地方（DEF-111）', async ({ page }) => {
    await openDoc(page, 'search-focus')
    for (const [name, text, close] of [
      ['按 Esc 关掉', '甲', async () => page.keyboard.press('Escape')],
      ['用鼠标选“居中对齐”', '乙', async (search: Locator) => alignCenter(search).click()],
      ['用回车选“居中对齐”', '丙', async (search: Locator) => {
        await page.keyboard.insertText('居中对齐')
        await expect(alignCenter(search), '第一项就是它').toHaveAttribute('aria-selected', 'true')
        await page.keyboard.press('Enter')
      }],
    ] as const) {
      await test.step(name, async () => {
        const at = (await stream(page)).indexOf('居中') + 2
        const search = await openSearch(page, async () => clickAt(page, at))
        await close(search)
        await expect(search).toHaveCount(0)
        await expectTypingAt(page, at, text)
      })
    }
    expect(await stream(page)).toContain('居中丙乙甲段落')
  })

  test('US-M6-02 “在下方插入”的一到五级标题、缩进的“增加”“减少”：落在光标所在的那一段；撤销重做正确，保存重开一致', async ({ page }) => {
    const documentId = await openDoc(page, 'search-paragraph')
    const at = paragraphEnd(await stream(page), '居中段落')
    for (const level of [1, 2, 3, 4, 5]) {
      const before = await stream(page)
      await step(page, {
        label: `在下方插入标题${level}`,
        act: async () => chooseFromSearch(page, async () => setDocSelection(page, '居中段落', 2), `doc.menu.paragraph-t.insert-below.command.h${level}`),
        command: 'doc.command.set-paragraph-named-style',
        check: (body) => {
          expect(body.dataStream, '在这一段下面另起一段').toBe(inserted(before, at + 1, '\r'))
          expect(paragraphAt(body, at + 1)?.paragraphStyle).toMatchObject({ namedStyleType: level + 3 })
        },
      })
    }
    for (const [label, item, indent] of [['增加', 'increase', 20], ['再增加', 'increase', 40], ['减少', 'decrease', 20]] as const) {
      await step(page, {
        label: `缩进：${label}`,
        act: async () => chooseFromSearch(page, async () => setDocSelection(page, '右对齐段落', 2), `doc.menu.paragraph-t.indent.${item}`),
        command: 'doc-paragraph-setting.command',
        check: body => expect(paragraphAt(body, paragraphEnd(body.dataStream, '右对齐段落'))?.paragraphStyle).toMatchObject({ indentFirstLine: { v: indent } }),
      })
    }
    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-03 US-M6-04 光标在表格紧下面那一段的开头，选“在下方插入”的列表：插在这一段下面，不插到它与表格之间；撤销重做正确', async ({ page }) => {
    await openDoc(page, 'search-below-table')
    const opened = await stream(page)
    const after = opened.indexOf(DOC_TABLE_TOKENS.tableEnd) + 1
    await caretPointAt(page, after)
    await page.keyboard.insertText('第二章')
    const before = inserted(opened, after, '第二章')
    await expect.poll(async () => stream(page), { message: '前提：表格后面有一段字' }).toBe(before)
    for (const [label, item, listType] of [['有序列表', 'order', 'ORDER_LIST'], ['无序列表', 'bullet', 'BULLET_LIST'], ['任务列表', 'check', 'CHECK_LIST']] as const) {
      const now = await stream(page)
      await step(page, {
        label,
        act: async () => chooseFromSearch(page, async () => caretPointAt(page, after), `doc.command.insert-${item}-list-bellow`),
        command: `doc.command.insert-${item}-list-bellow`,
        check: (body) => {
          expect(body.dataStream).toBe(inserted(now, after + 4, '\r'))
          expect(paragraphAt(body, after + 4)).toMatchObject({ bullet: { listType } })
        },
      })
    }
  })

  test('US-M6-02 鼠标刚停过别的一段、那一段的把手出现过，从功能区打开、选“删除”：删掉的是光标所在的那一段；撤销重做正确', async ({ page }) => {
    await openDoc(page, 'search-delete')
    const before = await stream(page)
    await step(page, {
      label: '删除',
      act: async () => chooseFromSearch(page, async () => {
        await setDocSelection(page, '居中段落', 2)
        await showParagraphHandle(page, paragraphEnd(before, '一级标题') - 2)
      }, 'doc.command.delete-current-paragraph', async () => page.locator('[data-u-comp="ribbon-toolbar"] [data-u-command="ui.operation.open-feature-search"]').click()),
      command: 'doc.command.delete-current-paragraph',
      check: body => expect(body.dataStream).toBe(before.replace('居中段落\r', '')),
    })
  })
})
