// US-M6-02 设置文字与段落格式（M6-P2 S8；总设计的故事：标题、副标题、H1–H5；粗体、斜体、下划线、删除线、上下标、字体、字号、颜色、高亮；
// 对齐；缩进、间距、行距；格式刷、清除格式。每一项都走界面入口，撤销重做正确，保存重开一致，三个浏览器一致）。
// - 入口都在界面上：功能区（开始页签）的按钮与下拉、右键菜单的“段落设置”侧栏、格式刷之后在画布上点要刷的词。落笔的地方经探针放光标
//   或选中（同只读用例），每一项落在样本（support/doc-samples.ts）里不同的地方，保存下来的是全部改动；
// - 每一项（support/doc-format.ts 的 expectUiStep）：等这一步的命令执行完，核对写进文档的值（SDK 保存的形状，例如粗体 bl、颜色 cl.rgb、
//   段落的 namedStyleType），点功能区的“撤销”回到之前、“重做”回到之后；
// - 段落设置侧栏在撤销、重做之后会整个重建（见 expectParagraphStep）：每一步等重做引起的那次重建完，下一步才去点侧栏；
// - 每个用例最后保存、重新打开：保存的与内存里的相同，重开之后与保存的相同；
// - 三个浏览器跑同一份断言，写进文档的值是同一组常量；
// - 侧栏里攒着、还没写进文档的改动（行距），退出编辑之前先等它写进去（M6-P2 的 Codex 合并前评审 CX2，最后一组）。
// 用到探针（只在测试构建里）：标签 @test-build
import type { Page } from '@playwright/test'
import type { DocBody, UiStep } from '../../support/doc-format.ts'
import { pauseTime } from '../../support/autosave.ts'
import { bodyOf, caretPoint, chooseFromRibbon, docRibbonItem, expectSavedAndReopened, expectUiStep, LINE_INSET, paragraphOf, stylesOf } from '../../support/doc-format.ts'
import { docCommandMark, docCommands, docSnapshot, focusDoc, setDocSelection } from '../../support/doc-probe.ts'
import { docScene } from '../../support/doc-read-only.ts'
import { DOC_SAMPLE_TEXT } from '../../support/doc-samples.ts'
import { expect, test } from '../../support/fixtures.ts'
import { watch } from '../../support/read-only.ts'
import { loginThroughApi } from '../../support/session.ts'
import { EDITOR_TEST_TIMEOUT, editorSurface, exitEditButton, openAndEnterEditing, savedContent, waitForEditorAccess } from '../../support/sheet.ts'

// 打开编辑器的用例：整份 spec 放宽时限（support/sheet.ts 里有实测数字与理由）
test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

/** 打开样本、进入编辑，键盘焦点在正文里；交回文档 id 与页面的观察（保存请求、页面错误） */
async function openSample(page: Page, prefix: string): Promise<{ documentId: string, watched: ReturnType<typeof watch> }> {
  const s = await docScene(prefix)
  const watched = watch(page, s.documentId)
  await loginThroughApi(page, s.author)
  await openAndEnterEditing(page, s.documentId, 'steady')
  await focusDoc(page)
  return { documentId: s.documentId, watched }
}

/** 段落的样式（没有时是空对象） */
function paragraphStyleOf(body: DocBody, text: string): Record<string, unknown> {
  return paragraphOf(body, text).paragraphStyle ?? {}
}

/** 段落样式的下拉：名字、落笔的段落（光标放在里面）、写进段落的 namedStyleType 与 outlineLevel（一到五级是 0–4，其余没有） */
const NAMED_STYLES = [
  { name: '标题', target: '正文段落', namedStyleType: 2 },
  { name: '副标题', target: DOC_SAMPLE_TEXT.centered, namedStyleType: 3 },
  { name: '标题1', target: DOC_SAMPLE_TEXT.right, namedStyleType: 4, outlineLevel: 0 },
  { name: '标题2', target: DOC_SAMPLE_TEXT.title, namedStyleType: 5, outlineLevel: 1 },
  { name: '标题3', target: '副标题：M0', namedStyleType: 6, outlineLevel: 2 },
  { name: '标题4', target: '一级标题', namedStyleType: 7, outlineLevel: 3 },
  { name: '标题5', target: '二级标题', namedStyleType: 8, outlineLevel: 4 },
  { name: '正文', target: '三级标题', namedStyleType: 1 },
] as const

/** 文字格式：名字、落笔的文字（整段选中）、怎么设（功能区的按钮或下拉）、等哪条命令、每个字写进的样式 */
interface InlineFormat {
  readonly name: string
  readonly target: string
  readonly act: (page: Page) => Promise<void>
  readonly command: string
  readonly style: Record<string, unknown>
}

/** 功能区上的一个开关按钮（粗体等）：点它 */
function toggle(id: string): (page: Page) => Promise<void> {
  return async page => docRibbonItem(page, id).click()
}

/** 字体、字号的下拉：点按钮右边的箭头（按钮的左边是可以直接键入的输入框），选文字是 option 的一项 */
function pickFromList(id: string, option: string | RegExp, item: string): (page: Page) => Promise<void> {
  return async (page) => {
    await docRibbonItem(page, id).locator('svg').last().click()
    await page.getByRole('menu').locator(item).filter({ hasText: option }).first().click()
  }
}

/** 文字颜色、高亮：点按钮右边的箭头打开取色板，点预设里背景是 rgb 的那一格，关掉取色板 */
function pickColor(id: string, rgb: string): (page: Page) => Promise<void> {
  return async (page) => {
    await docRibbonItem(page, id).locator('[aria-haspopup="menu"]').click()
    await page.locator('[data-u-comp="color-picker-presets"]').locator(`button[style*="background-color: ${rgb}"]`).click()
    await page.keyboard.press('Escape')
    await expect(page.locator('[data-u-comp="color-picker-presets"]')).toBeHidden()
  }
}

const INLINE_FORMATS: readonly InlineFormat[] = [
  { name: '粗体', target: '正文段落', act: toggle('doc.command.set-inline-format-bold'), command: 'doc.command.set-inline-format-bold', style: { bl: 1 } },
  { name: '斜体', target: '中英文混排', act: toggle('doc.command.set-inline-format-italic'), command: 'doc.command.set-inline-format-italic', style: { it: 1 } },
  { name: '下划线', target: 'English', act: toggle('doc.command.set-inline-format-underline'), command: 'doc.command.set-inline-format-underline', style: { ul: expect.objectContaining({ s: 1 }) } },
  { name: '删除线', target: 'text', act: toggle('doc.command.set-inline-format-strikethrough'), command: 'doc.command.set-inline-format-strikethrough', style: { st: expect.objectContaining({ s: 1 }) } },
  { name: '下标', target: '与标点', act: toggle('doc.command.set-inline-format-subscript'), command: 'doc.command.set-inline-format-subscript', style: { va: 2 } },
  { name: '上标', target: '检查换行', act: toggle('doc.command.set-inline-format-superscript'), command: 'doc.command.set-inline-format-superscript', style: { va: 3 } },
  { name: '字体', target: DOC_SAMPLE_TEXT.centered, act: pickFromList('doc.command.set-inline-format-font-family', 'Times New Roman', 'li button'), command: 'doc.command.set-inline-format-font-family', style: { ff: 'Times New Roman' } },
  { name: '字号', target: DOC_SAMPLE_TEXT.right, act: pickFromList('doc.command.set-inline-format-fontsize', /^18$/, '[role="menuitem"]'), command: 'doc.command.set-inline-format-fontsize', style: { fs: 18 } },
  { name: '文字颜色', target: '二级标题', act: pickColor('doc.command.set-inline-format-text-color', 'rgb(200, 30, 30)'), command: 'doc.command.set-inline-format-text-color', style: { cl: { rgb: '#c81e1e' } } },
  { name: '高亮', target: '三级标题', act: pickColor('doc.command.set-inline-format-text-background-color', 'rgb(250, 200, 21)'), command: 'doc.command.set-inline-format-text-background-color', style: { bg: { rgb: '#fac815' } } },
]

/** 对齐的下拉：名字、落笔的段落、写进段落的 horizontalAlign（左 1、居中 2、右 3、两端 4） */
const ALIGNMENTS = [
  { name: '居中对齐', target: '正文段落', horizontalAlign: 2 },
  { name: '右对齐', target: DOC_SAMPLE_TEXT.centered, horizontalAlign: 3 },
  { name: '两端对齐', target: DOC_SAMPLE_TEXT.right, horizontalAlign: 4 },
  { name: '左对齐', target: DOC_SAMPLE_TEXT.title, horizontalAlign: 1 },
] as const

/** 段落设置侧栏的数字框：标签、填的值、写进段落样式的键与值（缩进与段前段后是像素，{ v }；行距是倍数，规则 0 是多倍） */
const PARAGRAPH_FIELDS = [
  { label: '左边距(px)', value: '24', style: { indentStart: { v: 24 } } },
  { label: '右边距(px)', value: '12', style: { indentEnd: { v: 12 } } },
  { label: '首行(px)', value: '16', style: { indentFirstLine: { v: 16 } } },
  { label: '悬挂(px)', value: '8', style: { hanging: { v: 8 } } },
  { label: '段落前(px)', value: '6', style: { spaceAbove: { v: 6 } } },
  { label: '段落后(px)', value: '20', style: { spaceBelow: { v: 20 } } },
  { label: '行距', value: '2', style: { lineSpacing: 2, spacingRule: 0 } },
] as const

/** 段落设置侧栏 */
function paragraphSidebar(page: Page) {
  return page.locator('[data-u-comp="sidebar"]').filter({ hasText: '段落设置' })
}

/** 侧栏里标签是 label 的那一行（标签与输入框是同一行的两格） */
function sidebarRow(page: Page, label: string) {
  return paragraphSidebar(page).getByText(label, { exact: true }).locator('xpath=..')
}

/** 页面里记下段落设置侧栏每次重建的时刻的数组（window 上的名字） */
const REBUILDS = '__e2eParagraphRebuilds'

/** docs-ui 1.0.1 段落设置侧栏（ParagraphSettingIndex）的防抖：正文的改动（段落设置命令以外引起的）每次重新计时，到点换 key 重建 */
const PARAGRAPH_SIDEBAR_DEBOUNCE_MS = 300

/**
 * 侧栏打开之后开始记它的重建：“行距”那一行换了一个元素就是重建了一次，记下页面里的 performance.now()（与命令日志的 at 同一个钟）。
 * 观察整页的增删，只在记下的那一行离开页面之后才重新找
 */
async function watchParagraphRebuilds(page: Page): Promise<void> {
  await page.evaluate((key) => {
    const row = (): Element | null => {
      const sidebar = [...document.querySelectorAll('[data-u-comp="sidebar"]')].find(element => element.textContent.includes('段落设置'))
      const label = sidebar === undefined ? undefined : [...sidebar.querySelectorAll('*')].find(element => element.childElementCount === 0 && element.textContent.trim() === '行距')
      return label?.parentElement ?? null
    }
    const times: number[] = []
    let current = row()
    if (current === null)
      throw new Error('段落设置侧栏里没有“行距”那一行')
    new MutationObserver(() => {
      if (current?.isConnected === true)
        return
      const next = row()
      if (next !== null && next !== current) {
        times.push(performance.now())
        current = next
      }
    }).observe(document.body, { childList: true, subtree: true })
    Object.assign(window, { [key]: times })
  }, REBUILDS)
}

/**
 * 侧栏里的一步（expectUiStep），之后等重做引起的那次重建完。docs-ui 的段落设置侧栏（ParagraphSettingIndex）在别的命令改了正文之后
 * 防抖 300 毫秒（每次重新计时）、换 key 把整个侧栏重建一遍；撤销、重做写正文的 trigger 是撤销与重做的命令，不是段落设置的命令，所以每一步
 * 的最后都会重建，重建时已经点开的下拉菜单随旧的一份关掉（2026-12-03 诊断：Chrome 上重做之后约 300 毫秒重建，正好关掉下一步刚点开的
 * 行距规则菜单）。撤销与重做相隔超过 300 毫秒时（慢的机器上），重做之前就已经重建过一次，所以以重做的时刻为界（S11 审查 D M-1）：
 * 等到重做引起的那次重建，下一步再去点侧栏。
 * 界线放在重做之后半个防抖（S11 复验的推测）：重做之后不久也可能有一次别的重建提交到页面——撤销的防抖恰在重做之前到点、React 在重做之后
 * 才提交，或者选区变了侧栏当即换 key（不防抖），都只晚几毫秒；重做引起的那次至少晚一个防抖。SDK 改短了防抖时这里等不到、照样失败
 */
async function expectParagraphStep(page: Page, step: UiStep): Promise<void> {
  const mark = await docCommandMark(page)
  await expectUiStep(page, step)
  const redo = (await docCommands(page, mark)).filter(command => command.phase === 'executed' && command.id === 'univer.command.redo').at(-1)
  if (redo === undefined)
    throw new Error(`${step.label}：命令日志里没有执行了的重做`)
  const after = redo.at + PARAGRAPH_SIDEBAR_DEBOUNCE_MS / 2
  await expect.poll(async () => page.evaluate(([key, bound]) => ((window as unknown as Record<string, readonly number[] | undefined>)[key] ?? []).some(time => time > bound), [REBUILDS, after] as const), { message: `${step.label}：重做之后侧栏重建完` }).toBe(true)
}

test.describe('US-M6-02 设置文字与段落格式', { tag: '@test-build' }, () => {
  test('标题、副标题与一到五级标题：功能区的段落样式逐项设置，带上大纲用的标题 id；撤销重做正确，保存重开一致', async ({ page }) => {
    const { documentId, watched } = await openSample(page, 'dfm-named')
    for (const style of NAMED_STYLES) {
      await test.step(`${style.name}（${style.target}）`, async () => {
        await setDocSelection(page, style.target, 1)
        await expectUiStep(page, {
          label: style.name,
          act: async () => chooseFromRibbon(page, 'doc.command.set-paragraph-named-style', style.name),
          command: 'doc.command.set-paragraph-named-style',
          check: (body) => {
            const paragraph = paragraphStyleOf(body, style.target)
            expect(paragraph.namedStyleType, `${style.name}：段落样式`).toBe(style.namedStyleType)
            expect(paragraph.outlineLevel, `${style.name}：大纲层级`).toBe('outlineLevel' in style ? style.outlineLevel : undefined)
            // 大纲按 headingId 找到标题（SDK 设标题时随机生成 6 位）；改回正文时去掉
            expect(paragraph.headingId, `${style.name}：标题 id`).toEqual(style.namedStyleType === 1 ? undefined : expect.stringMatching(/^[\w-]{6}$/))
          },
        })
      })
    }
    await expectSavedAndReopened(page, documentId)
    expect(watched.pageErrors).toEqual([])
  })

  test('文字格式：粗体、斜体、下划线、删除线、下标、上标、字体、字号、文字颜色、高亮，都从功能区设；撤销重做正确，保存重开一致', async ({ page }) => {
    const { documentId, watched } = await openSample(page, 'dfm-inline')
    for (const format of INLINE_FORMATS) {
      await test.step(`${format.name}（${format.target}）`, async () => {
        await setDocSelection(page, format.target, 0, format.target.length)
        await expectUiStep(page, {
          label: format.name,
          act: async () => format.act(page),
          command: format.command,
          check: (body) => {
            expect(stylesOf(body, format.target), `${format.name}：选中的每个字`).toEqual([...format.target].map(() => expect.objectContaining(format.style)))
          },
        })
      })
    }
    await expectSavedAndReopened(page, documentId)
    expect(watched.pageErrors).toEqual([])
  })

  test('对齐：功能区的对齐下拉设左、居中、右与两端对齐；撤销重做正确，保存重开一致', async ({ page }) => {
    const { documentId, watched } = await openSample(page, 'dfm-align')
    for (const alignment of ALIGNMENTS) {
      await test.step(`${alignment.name}（${alignment.target}）`, async () => {
        await setDocSelection(page, alignment.target, 1)
        await expectUiStep(page, {
          label: alignment.name,
          act: async () => chooseFromRibbon(page, 'doc.command.align-action', alignment.name),
          command: 'doc.command.align-action',
          check: (body) => {
            expect(paragraphStyleOf(body, alignment.target).horizontalAlign, alignment.name).toBe(alignment.horizontalAlign)
          },
        })
      })
    }
    await expectSavedAndReopened(page, documentId)
    expect(watched.pageErrors).toEqual([])
  })

  test('缩进、间距与行距：右键菜单打开“段落设置”侧栏逐项填写，行距再换成固定值；撤销重做正确，保存重开一致', async ({ page }) => {
    const { documentId, watched } = await openSample(page, 'dfm-paragraph')
    const target = '正文段落'
    // 右键点在这一段的文字上：右键菜单里的“段落设置”打开侧栏，侧栏改的是光标所在的段落
    const point = await caretPoint(page, target, 1)
    await page.mouse.click(point.x + 1, point.y + LINE_INSET, { button: 'right' })
    await page.getByText('段落设置', { exact: true }).click()
    await expect(paragraphSidebar(page)).toBeVisible()
    await watchParagraphRebuilds(page)
    let expected: Record<string, unknown> = {}
    for (const field of PARAGRAPH_FIELDS) {
      await test.step(`${field.label} ${field.value}`, async () => {
        expected = { ...expected, ...field.style }
        await expectParagraphStep(page, {
          label: field.label,
          act: async () => sidebarRow(page, field.label).locator('input').fill(field.value),
          command: 'doc-paragraph-setting.command',
          check: (body) => {
            expect(paragraphStyleOf(body, target), field.label).toMatchObject(expected)
          },
        })
      })
    }

    await test.step('行距的规则换成固定值', async () => {
      await expectParagraphStep(page, {
        label: '固定值',
        act: async () => {
          await sidebarRow(page, '行距').locator('[data-u-comp="select"]').click()
          await page.getByRole('menu').getByText('固定值(px)', { exact: true }).click()
        },
        command: 'doc-paragraph-setting.command',
        check: (body) => {
          const style = paragraphStyleOf(body, target)
          // 固定值是 SpacingRule.EXACT（2），行距换算成像素（数值随当时的行高，只核对是正数）
          expect(style.spacingRule, '固定值的规则').toBe(2)
          expect(style.lineSpacing, '行距换成像素').toEqual(expect.any(Number))
          expect(style.lineSpacing as number).toBeGreaterThan(0)
        },
      })
    })

    await paragraphSidebar(page).getByRole('button', { name: '关闭侧边栏' }).click()
    await expect(paragraphSidebar(page)).toBeHidden()
    await expectSavedAndReopened(page, documentId)
    expect(watched.pageErrors).toEqual([])
  })

  test('格式刷与清除格式：格式刷把“加粗”的样式刷到 English 上，清除格式去掉一段文字的全部格式；撤销重做正确，保存重开一致', async ({ page }) => {
    const { documentId, watched } = await openSample(page, 'dfm-painter')

    await test.step('格式刷：选中“加粗”，点格式刷，再点 English（点在词里就刷整个词）', async () => {
      const word = await caretPoint(page, 'English', 3)
      await setDocSelection(page, '加粗', 0, 2)
      await expectUiStep(page, {
        label: '格式刷',
        act: async () => {
          await docRibbonItem(page, 'ui.operation.activate-format-painter').click()
          await page.mouse.click(word.x + 1, word.y + LINE_INSET)
        },
        command: 'doc.command.apply-format-painter',
        check: (body) => {
          expect(stylesOf(body, 'English'), '刷上了粗体').toEqual([...'English'].map(() => expect.objectContaining({ bl: 1 })))
        },
      })
    })

    await test.step('清除格式：选中从“加粗”到“大号宋体”的一段（样本的各种格式都在里面）', async () => {
      const formatted = '加粗、斜体、下划线、删除线、H2O、x2、红色、高亮、大号宋体'
      await setDocSelection(page, formatted, 0, formatted.length)
      await expectUiStep(page, {
        label: '清除格式',
        act: async () => docRibbonItem(page, 'ui.command.clear-formatting').click(),
        command: 'ui.command.clear-formatting',
        check: (body) => {
          for (const [index, style] of stylesOf(body, formatted).entries()) {
            const at = `第 ${index + 1} 个字`
            expect(style.bl ?? 0, `${at}：不是粗体`).toBe(0)
            expect(style.it ?? 0, `${at}：不是斜体`).toBe(0)
            expect((style.ul as { s?: number } | undefined)?.s ?? 0, `${at}：没有下划线`).toBe(0)
            expect((style.st as { s?: number } | undefined)?.s ?? 0, `${at}：没有删除线`).toBe(0)
            expect(style.va ?? 1, `${at}：不是上下标`).toBe(1)
            expect(style.bg ?? null, `${at}：没有高亮`).toBeNull()
            expect(style.ff, `${at}：不是宋体`).not.toBe('SimSun')
            expect(style.fs, `${at}：不是大号`).not.toBe(18)
            expect((style.cl as { rgb?: string } | undefined)?.rgb, `${at}：不是红色`).not.toBe('#dc2626')
          }
        },
      })
    })

    await expectSavedAndReopened(page, documentId)
    expect(watched.pageErrors).toEqual([])
  })
})

// 侧栏里攒着、还没写进文档的改动（M6-P2 的 Codex 合并前评审 CX2）：docs-ui 的段落设置侧栏把行距攒 16 毫秒（useFirstParagraphLineSpacing
// 的 bufferTime）才写进文档。编辑器在 SDK 的右侧侧栏展开时把其中的输入算作“还没写进模型”（internal-api 的 PANEL_DEBOUNCES，按侧栏里
// 最长的 300 毫秒等），退出编辑之前等它写进去；原来文字文档不等，16 毫秒之内退出就丢了这次改动。16 毫秒比点击与捕获之间的间隔还短，
// 真实的时间里原来的实现也常常碰巧通过：时间经 Playwright 的时钟停住（打开之前装上），改完行距之后 SDK 攒的那 16 毫秒与编辑器的等待
// 都只在恢复之后到点；页面挂上交互屏障（退出已经开始，原来这时已经捕获完、不再上传）之后再恢复
test.describe('US-M6-02 侧栏里还没写进文档的改动：退出编辑之前先写进去', { tag: '@test-build' }, () => {
  test('段落设置侧栏改了行距、SDK 攒着还没写进文档时退出编辑（时间停住）：服务器上的行距是改过的', async ({ page }) => {
    await page.clock.install()
    const { documentId, watched } = await openSample(page, 'dfm-panel-exit')
    const target = '正文段落'
    const point = await caretPoint(page, target, 1)
    await page.mouse.click(point.x + 1, point.y + LINE_INSET, { button: 'right' })
    await page.getByText('段落设置', { exact: true }).click()
    await expect(paragraphSidebar(page)).toBeVisible()
    const before = paragraphStyleOf(bodyOf(await docSnapshot(page)), target).lineSpacing
    expect(before, '前提：原来的行距不是 2').not.toBe(2)
    await pauseTime(page)
    await sidebarRow(page, '行距').locator('input').fill('2')
    expect(paragraphStyleOf(bodyOf(await docSnapshot(page)), target).lineSpacing, '前提：时间停住，行距还没写进文档').toBe(before)
    await exitEditButton(page).click()
    await expect(editorSurface(page)).toHaveAttribute('data-editor-state', 'loading')
    await page.clock.resume()
    await waitForEditorAccess(page, 'read')
    expect(paragraphStyleOf(bodyOf((await savedContent(page, documentId)).text), target), '服务器上的行距').toMatchObject({ lineSpacing: 2, spacingRule: 0 })
    expect(watched.pageErrors).toEqual([])
  })
})
