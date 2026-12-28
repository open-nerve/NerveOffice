// 同一个功能的其余入口（M6-P6；独立审查复验 V1 点名：看得见的入口都要核对撤销、重做与保存重开）。功能本身在 format、lists、extras、tables、
// paste 里核对过；SDK 的下面几处走的是另外的命令，或者落在另外的地方，不能由那里的用例代表：
// - 段落把手：样式、列表、对齐、缩进与颜色作用在把手所在的那一段，不看光标在哪里；“在下方插入”另起一段；空段落、分割线与表格的把手各有自己的菜单；
// - 选中文字时浮出来的工具栏：样式与列表的下拉、字号、文字格式、颜色与高亮；
// - 键入即成：段首键入 `#`～`#####`、`1.`、`*` 等再按空格，成标题与列表；空的列表项上按回车退出列表、段首按退格去掉编号；
// - 快捷键：文字格式、对齐与列表；
// - 功能区列表按钮的样式下拉、取色板的“重置颜色”。
// 右键菜单与功能区的复制、剪切、粘贴在 clipboard-entries.spec.ts。
// 每一步（support/doc-format.ts 的 expectUiStep）：等命令执行完，核对写进文档的值；点功能区的“撤销”回到之前，点“重做”回到之后。落笔的地方各不相同，
// 最后保存、重新打开比的是全部改动。用到探针（只在测试构建里）：标签 @test-build
import type { Page } from '@playwright/test'
import type { DocBody, UiStep } from '../../support/doc-format.ts'
import { DOC_TABLE_TOKENS } from '@nerve-office/contracts'
import { cellAt, inserted, openDoc, QUIET_MS, stream, wait } from '../../support/doc-editing.ts'
import { bodyOf, docRibbonItem, expectSavedAndReopened, expectUiStep, LINE_INSET, offsetOf, paragraphOf, stylesOf } from '../../support/doc-format.ts'
import { comparableDocContent, contentWithoutParagraphIds, redoByShortcut, undoByShortcut } from '../../support/doc-ime.ts'
import { docCommandMark, docContentOf, docSnapshot, expectDocUnchanged, focusDoc, setDocSelection, waitForDocCommand } from '../../support/doc-probe.ts'
import { docScene } from '../../support/doc-read-only.ts'
import { DOC_SAMPLE_TEXT } from '../../support/doc-samples.ts'
import { caretPointAt, chooseFromParagraphMenu, chooseFromTableMenu, emptyTableStream, openParagraphMenu, paragraphMenuItem, pickIconFromParagraphMenu } from '../../support/doc-tables.ts'
import { expect, test } from '../../support/fixtures.ts'
import { pressUniverShortcut } from '../../support/keyboard.ts'
import { grantClipboard } from '../../support/read-only-checks.ts'
import { loginThroughApi } from '../../support/session.ts'
import { EDITOR_TEST_TIMEOUT, openAndEnterEditing } from '../../support/sheet.ts'

// 打开编辑器的用例：整份 spec 放宽时限（support/sheet.ts 里有实测数字与理由）
test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

/** 作者打开样本（各级标题、居中与右对齐的段落、文末一个空段落），进入编辑，键盘焦点在正文里；交回文档 id */
async function openSample(page: Page, prefix: string): Promise<string> {
  const { author, documentId } = await docScene(prefix)
  await loginThroughApi(page, author)
  await openAndEnterEditing(page, documentId, 'steady')
  await focusDoc(page)
  return documentId
}

/** 做一步并核对撤销、重做；之前先静候，不与上一步合成一步撤销 */
async function step(page: Page, { label, ...rest }: UiStep): Promise<string> {
  return test.step(label, async () => {
    await wait(page, QUIET_MS)
    return expectUiStep(page, { label, ...rest })
  })
}

/** text 所在段落的样式（没有时是空对象） */
function styleOf(body: DocBody, text: string): Record<string, unknown> {
  return paragraphOf(body, text).paragraphStyle ?? {}
}

/** 段落结尾在 at 的那一段 */
function paragraphAt(body: DocBody, at: number) {
  return body.paragraphs?.find(paragraph => paragraph.startIndex === at)
}

/** 一到五级标题的 namedStyleType 是 4～8，大纲层级 0～4；带上大纲用的标题 id */
function heading(level: number): unknown {
  return expect.objectContaining({ namedStyleType: level + 3, outlineLevel: level - 1, headingId: expect.stringMatching(/^[\w-]{6}$/) })
}

const NAMED_STYLE = 'doc.command.set-paragraph-named-style'

test.describe('段落把手的菜单', { tag: '@test-build' }, () => {
  /** 正文里 text 那一段的中间 */
  const inside = async (page: Page, text: string): Promise<number> => offsetOf(bodyOf(await docSnapshot(page)), text) + 1

  test('US-M6-02 US-M6-03 段落把手：标题与普通文本、三种列表、四种对齐、缩进、文字颜色与背景色，改的是把手那一段，不看光标在哪里；撤销重做正确，保存重开一致', async ({ page }) => {
    const documentId = await openSample(page, 'den-handle')
    // 每一次光标都先放在副标题里，把手在别的段落上
    const pick = async (text: string, path: readonly string[], icon: string): Promise<void> => {
      const at = await inside(page, text)
      await setDocSelection(page, '文字文档样本', 1)
      await pickIconFromParagraphMenu(page, at, path, icon)
    }

    for (const [text, icon, expected] of [
      [DOC_SAMPLE_TEXT.centered, '标题1', heading(1)],
      [DOC_SAMPLE_TEXT.right, '标题2', heading(2)],
      ['正文段落', '标题3', heading(3)],
      ['二级标题', '标题4', heading(4)],
    ] as const) {
      await step(page, { label: `${text}：${icon}`, act: async () => pick(text, [], icon), command: NAMED_STYLE, check: body => expect(styleOf(body, text)).toEqual(expected) })
    }
    for (const [text, icon] of [['五级标题', '普通文本'], [DOC_SAMPLE_TEXT.title, '普通文本'], ['一级标题', '标题1']] as const)
      await step(page, { label: `${text}：点“${icon}”，成普通文本`, act: async () => pick(text, [], icon), command: NAMED_STYLE, check: body => expect(styleOf(body, text).namedStyleType).toBe(1) })

    for (const [text, icon, command, listType] of [
      ['三级标题', '有序列表', 'doc.command.order-list', 'ORDER_LIST'],
      ['四级标题', '无序列表', 'doc.command.bullet-list', 'BULLET_LIST'],
      ['五级标题', '任务列表', 'doc.command.check-list', 'CHECK_LIST'],
    ] as const)
      await step(page, { label: `${text}：${icon}`, act: async () => pick(text, [], icon), command, check: body => expect(paragraphOf(body, text).bullet).toMatchObject({ listType, nestingLevel: 0 }) })
    await step(page, { label: '三级标题：再点“有序列表”，退出列表', act: async () => pick('三级标题', [], '有序列表'), command: 'doc.command.order-list', check: body => expect(paragraphOf(body, '三级标题').bullet).toBeUndefined() })

    for (const [text, icon, horizontalAlign] of [
      ['正文段落', '居中对齐', 2],
      [DOC_SAMPLE_TEXT.centered, '右对齐', 3],
      [DOC_SAMPLE_TEXT.right, '两端对齐', 4],
      ['正文段落', '左对齐', 1],
    ] as const)
      await step(page, { label: `${text}：${icon}`, act: async () => pick(text, ['对齐和缩进'], icon), command: 'doc.command.align-action', check: body => expect(styleOf(body, text).horizontalAlign).toBe(horizontalAlign) })
    for (const [item, value] of [['增加', 20], ['增加', 40], ['减少', 20]] as const) {
      await step(page, {
        label: `正文段落：缩进${item}到 ${value}`,
        act: async () => {
          const at = await inside(page, '正文段落')
          await setDocSelection(page, '文字文档样本', 1)
          await chooseFromParagraphMenu(page, at, ['对齐和缩进', item])
        },
        command: 'doc-paragraph-setting.command',
        check: body => expect(styleOf(body, '正文段落').indentFirstLine).toMatchObject({ v: value }),
      })
    }

    const { right } = DOC_SAMPLE_TEXT
    const all = (body: DocBody, key: 'cl' | 'bg'): unknown[] => [...new Set(stylesOf(body, right).map(style => (style[key] as { rgb?: string | null } | undefined)?.rgb ?? null))]
    await step(page, { label: '文字颜色', act: async () => pick(right, ['颜色'], 'doc.menu.paragraph-t.text-color.0'), command: 'doc.command.set-inline-format-text-color', check: body => expect(all(body, 'cl'), '整段都是这个颜色').toEqual(['#FE4B4B']) })
    await step(page, { label: '重置文字颜色', act: async () => pick(right, ['颜色'], '重置颜色'), command: 'doc.command.set-inline-format-text-color', check: body => expect(all(body, 'cl'), '整段是主题的默认颜色（gray.900）').toEqual(['#1B1C1F']) })
    await step(page, { label: '背景色', act: async () => pick(right, ['颜色'], 'doc.menu.paragraph-t.background-color.0'), command: 'doc.command.set-inline-format-text-background-color', check: body => expect(all(body, 'bg'), '整段都是这个底色').toEqual([expect.stringMatching(/^rgb/)]) })
    await step(page, { label: '无背景色', act: async () => pick(right, ['颜色'], 'doc.command.reset-inline-format-text-background-color'), command: 'doc.command.reset-inline-format-text-background-color', check: body => expect(all(body, 'bg')).toEqual([null]) })

    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-02 US-M6-03 段落把手的“在下方插入”：一到五级标题、三种列表、水平分割线，都在这一段下面另起一段，接着键入的字进这一段；撤销重做正确，保存重开一致', async ({ page }) => {
    const documentId = await openSample(page, 'den-below')
    const below = async (icon: string): Promise<{ readonly at: number, readonly before: string }> => {
      const body = bodyOf(await docSnapshot(page))
      await pickIconFromParagraphMenu(page, offsetOf(body, '正文段落') + 1, ['在下方插入'], icon)
      return { at: paragraphOf(body, '正文段落').startIndex + 1, before: body.dataStream }
    }
    for (const [icon, command, expected] of [
      ['标题1', NAMED_STYLE, { paragraphStyle: heading(1) }],
      ['标题2', NAMED_STYLE, { paragraphStyle: heading(2) }],
      ['标题3', NAMED_STYLE, { paragraphStyle: heading(3) }],
      ['标题4', NAMED_STYLE, { paragraphStyle: heading(4) }],
      ['标题5', NAMED_STYLE, { paragraphStyle: heading(5) }],
      ['有序列表', 'doc.command.insert-order-list-bellow', { bullet: { listType: 'ORDER_LIST', nestingLevel: 0 } }],
      ['无序列表', 'doc.command.insert-bullet-list-bellow', { bullet: { listType: 'BULLET_LIST', nestingLevel: 0 } }],
      ['任务列表', 'doc.command.insert-check-list-bellow', { bullet: { listType: 'CHECK_LIST', nestingLevel: 0 } }],
      ['水平分割线', 'doc.command.horizontal-line', { paragraphStyle: { borderBottom: { width: 1 } } }],
    ] as const) {
      let place = { at: 0, before: '' }
      await step(page, {
        label: `在“正文段落”下方插入：${icon}`,
        act: async () => {
          place = await below(icon)
        },
        command,
        check: (body) => {
          expect(body.dataStream, '另起一段，别的不变').toBe(inserted(place.before, place.at, '\r'))
          expect(paragraphAt(body, place.at)).toMatchObject(expected)
        },
      })
    }
    // 三条命令各一种。分割线的光标也在那一段里（SDK 的做法），接着打的字在线的上面
    for (const icon of ['标题1', '有序列表', '水平分割线']) {
      await test.step(`${icon}：插入之后接着键入`, async () => {
        await wait(page, QUIET_MS)
        const { at, before } = await below(icon)
        await expect.poll(async () => stream(page)).toBe(inserted(before, at, '\r'))
        await page.keyboard.insertText('接着写')
        await expect.poll(async () => stream(page), { message: '字在新的那一段里' }).toBe(inserted(before, at, '接着写\r'))
      })
    }
    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-02 US-M6-03 空段落的把手：一到五级标题、三种列表、水平分割线，光标在上面一段，改的是这个空段落；撤销重做正确，保存重开一致', async ({ page }) => {
    const documentId = await openSample(page, 'den-empty')
    const at = (await stream(page)).length - 2
    for (const [icon, command, expected] of [
      ['标题1', NAMED_STYLE, { paragraphStyle: heading(1) }],
      ['标题2', NAMED_STYLE, { paragraphStyle: heading(2) }],
      ['标题3', NAMED_STYLE, { paragraphStyle: heading(3) }],
      ['标题4', NAMED_STYLE, { paragraphStyle: heading(4) }],
      ['标题5', NAMED_STYLE, { paragraphStyle: heading(5) }],
      ['有序列表', 'doc.command.order-list', { bullet: { listType: 'ORDER_LIST' } }],
      ['无序列表', 'doc.command.bullet-list', { bullet: { listType: 'BULLET_LIST' } }],
      ['任务列表', 'doc.command.check-list', { bullet: { listType: 'CHECK_LIST' } }],
      ['水平分割线', 'doc.command.horizontal-line', { paragraphStyle: { borderBottom: { width: 1 } } }],
    ] as const) {
      await step(page, {
        label: `空段落：${icon}`,
        act: async () => {
          await caretPointAt(page, at - 1)
          await pickIconFromParagraphMenu(page, at, [], icon)
        },
        command,
        check: body => expect(paragraphAt(body, at)).toMatchObject(expected),
      })
    }
    await expectSavedAndReopened(page, documentId)
  })

  test('附加能力 分割线的把手：复制不改文档，剪切、删除拿掉这条线，不看光标在哪里；“在下方插入”在它下面另起一段；没有点了没反应的“颜色”；撤销重做正确，保存重开一致', async ({ page, context, browserName }) => {
    // 浏览器不让写剪贴板时，剪切不删内容（UR-093）
    await grantClipboard(context, browserName)
    const documentId = await openSample(page, 'den-divider')
    const first = paragraphOf(bodyOf(await docSnapshot(page)), DOC_SAMPLE_TEXT.centered).startIndex + 1
    for (let count = 0; count < 2; count += 1)
      await step(page, { label: '在“居中段落”下方插入分割线', act: async () => pickIconFromParagraphMenu(page, first - 2, ['在下方插入'], '水平分割线'), command: 'doc.command.horizontal-line', check: body => expect(paragraphAt(body, first)?.paragraphStyle).toMatchObject({ borderBottom: { width: 1 } }) })
    const divided = await stream(page)

    await test.step('菜单里没有“颜色”：分割线那一段没有字，改了也看不出；普通段落的照样有', async () => {
      for (const [at, colors] of [[first, 0], [first - 2, 1]] as const) {
        await openParagraphMenu(page, at)
        await expect(paragraphMenuItem(page, '剪切'), '菜单打开').toBeVisible()
        await expect(paragraphMenuItem(page, '颜色')).toHaveCount(colors)
        await page.mouse.move(1200, 1300)
        await expect(paragraphMenuItem(page, '剪切'), '鼠标移开，菜单收起').toHaveCount(0)
      }
    })

    await test.step('复制：文档不变', async () => {
      const [before, mark] = [await docSnapshot(page), await docCommandMark(page)]
      await chooseFromParagraphMenu(page, first, ['复制'])
      await waitForDocCommand(page, mark, { phase: 'executed', id: 'doc.command.copy-current-paragraph' })
      await expectDocUnchanged(page, before, mark, '复制：')
    })

    // 分割线那一段的文字样式从中间断成两截、样式相同，按逐字的样式比
    await step(page, { label: '分割线：在下方插入标题2', content: comparableDocContent, act: async () => pickIconFromParagraphMenu(page, first, ['在下方插入'], '标题2'), command: NAMED_STYLE, check: (body) => {
      expect(body.dataStream).toBe(inserted(divided, first + 1, '\r'))
      expect(paragraphAt(body, first + 1)?.paragraphStyle).toEqual(heading(2))
    } })
    // 剪切上面一条之后，原处是刚插入的标题，下面一条跟在它后面
    for (const [item, at, command] of [['剪切', first, 'doc.command.cut-current-paragraph'], ['删除', first + 1, 'doc.command.delete-current-paragraph']] as const) {
      const before = await stream(page)
      await step(page, {
        label: `光标在标题里，分割线：${item}`,
        content: comparableDocContent,
        act: async () => {
          await setDocSelection(page, DOC_SAMPLE_TEXT.title, 1)
          await chooseFromParagraphMenu(page, at, [item])
        },
        command,
        check: body => expect(body.dataStream).toBe(`${before.slice(0, at)}${before.slice(at + 1)}`),
      })
    }
    await expectSavedAndReopened(page, documentId)
  })
})

test.describe('选中文字时的浮动工具栏', { tag: '@test-build' }, () => {
  /** 按住鼠标选中 text：浮动工具栏出来 */
  async function selectByMouse(page: Page, text: string) {
    const start = offsetOf(bodyOf(await docSnapshot(page)), text)
    const from = await caretPointAt(page, start)
    const to = await caretPointAt(page, start + text.length)
    await page.mouse.move(from.x + 1, from.y + LINE_INSET)
    await page.mouse.down()
    await page.mouse.move((from.x + to.x) / 2, to.y + LINE_INSET, { steps: 5 })
    await page.mouse.move(to.x + 1, to.y + LINE_INSET, { steps: 5 })
    await page.mouse.up()
    const toolbar = page.locator('[data-doc-float-toolbar]')
    await expect(toolbar, '浮动工具栏出来').toBeVisible()
    return toolbar
  }

  test('US-M6-02 US-M6-03 样式与列表的下拉、字号、粗体等六种文字格式、文字颜色与高亮：都作用在选中的文字上；撤销重做正确，保存重开一致', async ({ page }) => {
    const documentId = await openSample(page, 'den-float')
    const item = (id: string) => page.locator(`[data-doc-float-toolbar] [data-u-command="${id}"]`)

    for (const [target, option, command, check] of [
      ['正文段落', '标题3', NAMED_STYLE, (body: DocBody) => expect(styleOf(body, '正文段落')).toEqual(heading(3))],
      ['五级标题', '普通文本', NAMED_STYLE, (body: DocBody) => expect(styleOf(body, '五级标题').namedStyleType).toBe(1)],
      ['二级标题', '有序列表', 'doc.command.order-list', (body: DocBody) => expect(paragraphOf(body, '二级标题').bullet).toMatchObject({ listType: 'ORDER_LIST' })],
      ['三级标题', '无序列表', 'doc.command.bullet-list', (body: DocBody) => expect(paragraphOf(body, '三级标题').bullet).toMatchObject({ listType: 'BULLET_LIST' })],
      ['四级标题', '任务列表', 'doc.command.check-list', (body: DocBody) => expect(paragraphOf(body, '四级标题').bullet).toMatchObject({ listType: 'CHECK_LIST' })],
    ] as const) {
      await step(page, {
        label: `样式的下拉：${target} → ${option}`,
        act: async () => {
          await selectByMouse(page, target)
          await item('doc.menu.float-text-style').click()
          await page.getByRole('menuitem', { name: option, exact: true }).click()
        },
        command,
        check,
      })
    }
    await step(page, {
      label: '字号 18',
      act: async () => {
        await selectByMouse(page, DOC_SAMPLE_TEXT.right)
        await item('doc.command.set-inline-format-fontsize').locator('svg').last().click()
        await page.getByRole('menuitem', { name: '18', exact: true }).click()
      },
      command: 'doc.command.set-inline-format-fontsize',
      check: body => expect(stylesOf(body, DOC_SAMPLE_TEXT.right)).toEqual([...DOC_SAMPLE_TEXT.right].map(() => expect.objectContaining({ fs: 18 }))),
    })
    for (const [label, suffix, target, style] of [
      ['粗体', 'bold', '中英文混排', { bl: 1 }],
      ['斜体', 'italic', 'English', { it: 1 }],
      ['下划线', 'underline', 'text', { ul: expect.objectContaining({ s: 1 }) }],
      ['删除线', 'strikethrough', '与标点', { st: expect.objectContaining({ s: 1 }) }],
      ['下标', 'subscript', '检查', { va: 2 }],
      ['上标', 'superscript', '换行', { va: 3 }],
    ] as const) {
      const command = `doc.command.set-inline-format-${suffix}`
      await step(page, {
        label,
        act: async () => {
          await selectByMouse(page, target)
          await item(command).click()
        },
        command,
        check: body => expect(stylesOf(body, target)).toEqual([...target].map(() => expect.objectContaining(style))),
      })
    }
    for (const [label, command, rgb, style] of [
      ['文字颜色', 'doc.command.set-inline-format-text-color', 'rgb(200, 30, 30)', { cl: { rgb: '#c81e1e' } }],
      ['高亮', 'doc.command.set-inline-format-text-background-color', 'rgb(250, 200, 21)', { bg: { rgb: '#fac815' } }],
    ] as const) {
      const target = DOC_SAMPLE_TEXT.centered
      await step(page, {
        label,
        act: async () => {
          await selectByMouse(page, target)
          await item(command).locator('[aria-haspopup="menu"]').click()
          await page.locator('[data-u-comp="color-picker-presets"]').locator(`button[style*="background-color: ${rgb}"]`).click()
          await page.keyboard.press('Escape')
          await expect(page.locator('[data-u-comp="color-picker-presets"]')).toBeHidden()
        },
        command,
        check: body => expect(stylesOf(body, target)).toEqual([...target].map(() => expect.objectContaining(style))),
      })
    }
    await expectSavedAndReopened(page, documentId)
  })
})

test.describe('键入即成与快捷键', { tag: '@test-build' }, () => {
  /** 在 text 那一段后面新起一个空段落，光标在里面；交回这个空段落的偏移 */
  async function newParagraph(page: Page, text: string): Promise<number> {
    const body = bodyOf(await docSnapshot(page))
    const end = paragraphOf(body, text).startIndex
    await focusDoc(page)
    await setDocSelection(page, text, end - offsetOf(body, text))
    await wait(page, QUIET_MS)
    await page.keyboard.press('Enter')
    await expect.poll(async () => stream(page), { message: '新起一个空段落' }).toBe(inserted(body.dataStream, end, '\r'))
    return end + 1
  }

  test('US-M6-02 US-M6-03 段首键入 `#` 到 `#####`、`1.`、`a.`、`01.`、`*` 等再按空格：成标题与列表，记号去掉，接着打的字在里面；一步撤销回到记号，重做回来；保存重开一致', async ({ page }) => {
    const documentId = await openSample(page, 'den-typed')
    for (const [marker, id, expected] of [
      ['#', 'doc.command.quick-heading', { paragraphStyle: heading(1) }],
      ['##', 'doc.command.quick-heading', { paragraphStyle: heading(2) }],
      ['###', 'doc.command.quick-heading', { paragraphStyle: heading(3) }],
      ['####', 'doc.command.quick-heading', { paragraphStyle: heading(4) }],
      ['#####', 'doc.command.quick-heading', { paragraphStyle: heading(5) }],
      ['1.', 'doc.command.quick-list', { bullet: { listType: 'ORDER_LIST', nestingLevel: 0 } }],
      ['a)', 'doc.command.quick-list', { bullet: { listType: 'ORDER_LIST_QUICK_2', nestingLevel: 0 } }],
      ['a.', 'doc.command.quick-list', { bullet: { listType: 'ORDER_LIST_QUICK_3', nestingLevel: 0 } }],
      ['i.', 'doc.command.quick-list', { bullet: { listType: 'ORDER_LIST_QUICK_4', nestingLevel: 0 } }],
      ['A.', 'doc.command.quick-list', { bullet: { listType: 'ORDER_LIST_3', nestingLevel: 0 } }],
      ['I.', 'doc.command.quick-list', { bullet: { listType: 'ORDER_LIST_QUICK_6', nestingLevel: 0 } }],
      ['01.', 'doc.command.quick-list', { bullet: { listType: 'ORDER_LIST_5', nestingLevel: 0 } }],
      ['*', 'doc.command.quick-list', { bullet: { listType: 'BULLET_LIST', nestingLevel: 0 } }],
    ] as const) {
      await test.step(`键入“${marker}”再按空格`, async () => {
        const at = await newParagraph(page, DOC_SAMPLE_TEXT.body)
        const empty = await stream(page)
        await wait(page, QUIET_MS)
        await page.keyboard.type(marker)
        const typed = await docSnapshot(page)
        expect(bodyOf(typed).dataStream, '前提：记号进了正文').toBe(inserted(empty, at, marker))
        await wait(page, QUIET_MS)
        const mark = await docCommandMark(page)
        await page.keyboard.press('Space')
        await waitForDocCommand(page, mark, { phase: 'executed', id })
        const formed = await docSnapshot(page)
        expect(bodyOf(formed).dataStream, '记号与空格都去掉').toBe(empty)
        expect(paragraphAt(bodyOf(formed), at)).toMatchObject(expected)
        await wait(page, QUIET_MS)
        await undoByShortcut(page)
        expect(docContentOf(await docSnapshot(page)), '撤销一步回到记号').toEqual(docContentOf(typed))
        await redoByShortcut(page)
        expect(docContentOf(await docSnapshot(page)), '重做').toEqual(docContentOf(formed))
        await wait(page, QUIET_MS)
        await page.keyboard.insertText(`${marker}之后`)
        await expect.poll(async () => stream(page), { message: '接着打的字在这一段里' }).toBe(inserted(empty, at, `${marker}之后`))
      })
    }
    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-03 列表项里按回车接着编号；空的一项再按回车，先退回上一级，再退出列表；段首按退格去掉编号；各一步撤销重做，保存重开一致', async ({ page }) => {
    const documentId = await openSample(page, 'den-list-keys')
    const at = await newParagraph(page, DOC_SAMPLE_TEXT.body)
    const base = await stream(page)
    await page.keyboard.type('1.')
    await page.keyboard.press('Space')
    await page.keyboard.insertText('第一项')
    await wait(page, QUIET_MS)
    /** 按一个键，等 command 执行完；核对光标那一段的编号，再撤销、重做 */
    const press = async (label: string, key: string, command: string, paragraph: () => number, bullet: unknown): Promise<void> => test.step(label, async () => {
      const before = await docSnapshot(page)
      const mark = await docCommandMark(page)
      await page.keyboard.press(key)
      await waitForDocCommand(page, mark, { phase: 'executed', id: command })
      const after = await docSnapshot(page)
      expect(paragraphAt(bodyOf(after), paragraph())?.bullet, label).toEqual(bullet)
      await wait(page, QUIET_MS)
      await undoByShortcut(page)
      expect(docContentOf(await docSnapshot(page)), `${label}：撤销`).toEqual(docContentOf(before))
      await redoByShortcut(page)
      expect(docContentOf(await docSnapshot(page)), `${label}：重做`).toEqual(docContentOf(after))
      await wait(page, QUIET_MS)
    })
    const second = at + '第一项\r'.length
    const level = (nestingLevel: number): unknown => expect.objectContaining({ listType: 'ORDER_LIST', nestingLevel })
    await press('回车：接着编号', 'Enter', 'doc.command.break-line', () => second, level(0))
    await press('Tab：到下一级', 'Tab', 'doc.command.change-list-nesting-level', () => second, level(1))
    await press('空的一项按回车：退回上一级', 'Enter', 'doc.command.change-list-nesting-level', () => second, level(0))
    await press('再按回车：退出列表', 'Enter', 'doc.command.list-operation', () => second, undefined)
    expect(await stream(page), '没有多出段落').toBe(inserted(base, at, '第一项\r'))
    await setDocSelection(page, '第一项', 0)
    await press('段首按退格：去掉编号，字还在', 'Backspace', 'doc.command.delete-left', () => at + '第一项'.length, undefined)
    expect(await stream(page), '字都在').toBe(inserted(base, at, '第一项\r'))
    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-02 US-M6-03 快捷键：六种文字格式、四种对齐、两种列表、五级标题与正文、Shift+回车另起一段；撤销重做正确，保存重开一致', async ({ page }) => {
    const documentId = await openSample(page, 'den-keys')
    const press = (target: string, from: number, to: number, keys: string) => async (): Promise<void> => {
      await focusDoc(page)
      await setDocSelection(page, target, from, to)
      await pressUniverShortcut(page, keys)
    }
    for (const [label, keys, suffix, target, style] of [
      ['粗体', 'KeyB', 'bold', '中英文混排', { bl: 1 }],
      ['斜体', 'KeyI', 'italic', 'English', { it: 1 }],
      ['下划线', 'KeyU', 'underline', 'text', { ul: expect.objectContaining({ s: 1 }) }],
      ['删除线', 'Shift+KeyX', 'strikethrough', '与标点', { st: expect.objectContaining({ s: 1 }) }],
      ['下标', 'Comma', 'subscript', '检查', { va: 2 }],
      ['上标', 'Period', 'superscript', '换行', { va: 3 }],
    ] as const) {
      await step(page, {
        label,
        act: press(target, 0, target.length, keys),
        command: `doc.command.set-inline-format-${suffix}`,
        check: body => expect(stylesOf(body, target)).toEqual([...target].map(() => expect.objectContaining(style))),
      })
    }
    for (const [label, keys, target, horizontalAlign] of [
      ['居中对齐', 'Shift+KeyE', '正文段落', 2],
      ['右对齐', 'Shift+KeyR', DOC_SAMPLE_TEXT.centered, 3],
      ['两端对齐', 'Shift+KeyJ', DOC_SAMPLE_TEXT.right, 4],
      ['左对齐', 'Shift+KeyL', '正文段落', 1],
    ] as const)
      await step(page, { label, act: press(target, 1, 1, keys), command: 'doc.command.align-action', check: body => expect(styleOf(body, target).horizontalAlign).toBe(horizontalAlign) })
    for (const [label, keys, command, target, listType] of [
      ['有序列表', 'Shift+Digit7', 'doc.command.order-list', '二级标题', 'ORDER_LIST'],
      ['无序列表', 'Shift+Digit8', 'doc.command.bullet-list', '三级标题', 'BULLET_LIST'],
    ] as const)
      await step(page, { label, act: press(target, 1, 1, keys), command, check: body => expect(paragraphOf(body, target).bullet).toMatchObject({ listType, nestingLevel: 0 }) })
    for (const [level, target] of [[1, DOC_SAMPLE_TEXT.centered], [2, DOC_SAMPLE_TEXT.right], [3, '正文段落'], [4, '一级标题'], [5, '五级标题']] as const) {
      // 五级标题已经是这一级：先回到正文，再改回来
      await step(page, { label: `${target}：正文`, act: press(target, 1, 1, 'Alt+Digit0'), command: 'doc.command.normal-text-heading', check: body => expect(styleOf(body, target).namedStyleType).toBe(1) })
      await step(page, { label: `${target}：标题${level}`, act: press(target, 1, 1, `Alt+Digit${level}`), command: `doc.command.h${level}-heading`, check: body => expect(paragraphOf(body, target).paragraphStyle).toEqual(heading(level)) })
    }
    const before = await stream(page)
    await step(page, {
      // SDK 没有软换行，Shift+回车与回车一样
      label: 'Shift+回车：另起一段',
      content: contentWithoutParagraphIds,
      act: async () => {
        await setDocSelection(page, DOC_SAMPLE_TEXT.right, 2)
        await page.keyboard.press('Shift+Enter')
      },
      command: 'doc.command.break-line',
      check: body => expect(body.dataStream).toBe(inserted(before, before.indexOf(DOC_SAMPLE_TEXT.right) + 2, '\r')),
    })
    await expectSavedAndReopened(page, documentId)
  })
})

test.describe('功能区下拉里的其余选项', { tag: '@test-build' }, () => {
  test('US-M6-03 有序、无序列表的样式：下拉里选一种，写进去的是它；撤销重做正确，保存重开一致', async ({ page }) => {
    const documentId = await openSample(page, 'den-list-style')
    for (const [target, command, index, listType] of [
      [DOC_SAMPLE_TEXT.centered, 'doc.command.order-list', 3, 'ORDER_LIST_3'],
      [DOC_SAMPLE_TEXT.right, 'doc.command.bullet-list', 2, 'BULLET_LIST_2'],
      [DOC_SAMPLE_TEXT.centered, 'doc.command.order-list', 5, 'ORDER_LIST_5'],
    ] as const) {
      await step(page, {
        label: `${target}：${listType}`,
        act: async () => {
          await setDocSelection(page, target, 1)
          await docRibbonItem(page, command).locator('svg').last().click()
          await page.locator('[data-u-comp="list-type-preview"]').nth(index).click()
        },
        command,
        check: body => expect(paragraphOf(body, target).bullet).toMatchObject({ listType, nestingLevel: 0 }),
      })
    }
    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-02 取色板的“重置颜色”：文字颜色回到黑色，高亮去掉；撤销重做正确，保存重开一致', async ({ page }) => {
    const documentId = await openSample(page, 'den-reset-color')
    const reset = (id: string, target: string) => async (): Promise<void> => {
      await setDocSelection(page, target, 0, target.length)
      await docRibbonItem(page, id).locator('[aria-haspopup="menu"]').click()
      await page.getByText('重置颜色', { exact: true }).filter({ visible: true }).click()
    }
    const colorOf = (body: DocBody, target: string, key: 'cl' | 'bg'): unknown[] => stylesOf(body, target).map(style => (style[key] as { rgb?: string | null } | undefined)?.rgb ?? null)
    const before = bodyOf(await docSnapshot(page))
    expect([colorOf(before, '红色', 'cl'), colorOf(before, '高亮', 'bg')], '前提：样本里有红色与高亮').toEqual([['#dc2626', '#dc2626'], [expect.stringMatching(/^#/), expect.stringMatching(/^#/)]])
    await step(page, { label: '文字颜色', act: reset('doc.command.set-inline-format-text-color', '红色'), command: 'doc.command.reset-inline-format-text-color', check: body => expect(colorOf(body, '红色', 'cl'), '不另设颜色，画出来是默认的黑色').toEqual([null, null]) })
    await step(page, { label: '高亮', act: reset('doc.command.set-inline-format-text-background-color', '高亮'), command: 'doc.command.reset-inline-format-text-background-color', check: body => expect(colorOf(body, '高亮', 'bg'), '没有底色').toEqual([null, null]) })
    await expectSavedAndReopened(page, documentId)
  })
})

test.describe('表格的把手', { tag: '@test-build' }, () => {
  test('US-M6-04 表格的把手：“在下方插入”三种列表、分割线与表格，紧接在表格下面；“删除”去掉整张表格；撤销重做正确，保存重开一致', async ({ page }) => {
    const documentId = await openDoc(page, 'den-table')
    const { tableStart, tableEnd } = DOC_TABLE_TOKENS
    const opened = await stream(page)
    const after = opened.indexOf(tableEnd) + 1
    await page.evaluate(at => window.__nerveDocProbe?.document.setSelection(at, at), after)
    await page.keyboard.insertText('第二章')
    await expect.poll(async () => stream(page), { message: '前提：表格后面有一段字' }).toBe(inserted(opened, after, '第二章'))
    // 撤销之后文字的样式从中间断成两截、样式相同，按逐字的样式比
    for (const [item, command, expected] of [
      ['有序列表', 'doc.command.insert-order-list-bellow', { bullet: { listType: 'ORDER_LIST' } }],
      ['无序列表', 'doc.command.insert-bullet-list-bellow', { bullet: { listType: 'BULLET_LIST' } }],
      ['任务列表', 'doc.command.insert-check-list-bellow', { bullet: { listType: 'CHECK_LIST' } }],
      ['水平分割线', 'doc.command.horizontal-line', { paragraphStyle: { borderBottom: { width: 1 } } }],
    ] as const) {
      const before = await stream(page)
      await step(page, {
        label: `表格下方插入：${item}`,
        content: comparableDocContent,
        act: async () => chooseFromTableMenu(page, cellAt(before, 0), ['在下方插入', item]),
        command,
        check: (body) => {
          expect(body.dataStream, '紧接在表格下面').toBe(inserted(before, after, '\r'))
          expect(paragraphAt(body, after)).toMatchObject(expected)
        },
      })
    }

    await test.step('有序列表：插入之后接着键入', async () => {
      const before = await stream(page)
      await wait(page, QUIET_MS)
      await chooseFromTableMenu(page, cellAt(before, 0), ['在下方插入', '有序列表'])
      await expect.poll(async () => stream(page)).toBe(inserted(before, after, '\r'))
      await page.keyboard.insertText('接着写')
      await expect.poll(async () => stream(page), { message: '字在新的那一段里' }).toBe(inserted(before, after, '接着写\r'))
    })

    await test.step('表格下方插入：插入表格', async () => {
      const before = await stream(page)
      await step(page, {
        label: '插入表格',
        content: comparableDocContent,
        act: async () => chooseFromTableMenu(page, cellAt(before, 0), ['在下方插入', '插入表格']),
        command: 'doc.command.create-table',
        // 前一张的后面、后一段的前面都要有一个段落
        check: body => expect(body.dataStream).toBe(inserted(before, after, `\r${emptyTableStream(3, 5)}\r`)),
      })
    })

    const before = await stream(page)
    await step(page, {
      label: '删除整张表格',
      content: comparableDocContent,
      act: async () => chooseFromTableMenu(page, cellAt(before, 0), ['删除']),
      command: 'doc.table.delete-table',
      check: body => expect(body.dataStream).toBe(`${before.slice(0, before.indexOf(tableStart))}${before.slice(after)}`),
    })
    await expectSavedAndReopened(page, documentId)
  })
})
