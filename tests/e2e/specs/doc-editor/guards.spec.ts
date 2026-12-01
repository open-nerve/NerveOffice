// 文字文档的守卫（M6-P2 S5 spec §11，P2 设计 §3.6，US-M6-13 的页面部分）：本期不提供的功能与以后的 Phase 才开放的图片、链接、表格，
// 菜单里找不到，命令被取消并说明；粘贴只收纯文本（P2 的过渡期，M6-P4 换成粘贴清洗）。
// - 菜单：隐藏清单（探针交回页面实际用的那一份，apps/web/src/editor/profile/doc-ui-config.ts）的每一项在菜单登记里都找得到、都已隐藏，
//   编辑与阅读相同（P2 设计 §3.6：id 必须在运行时真实存在）；能编辑时功能区的每个页签都点开看，看得见的入口里没有它们；
// - 功能搜索（UR-019：父菜单隐藏之后子项仍搜得到，所以子项一并隐藏）：M0 的 14 个搜索词与过渡期的图片、表格、链接在编辑时都“未找到”。
//   每个词之前先搜“分割线”（右键菜单“插入”里的水平分割线，与形状、图片、表格在同一组），等结果刷新出来，“未找到”就不是上一个词留下的；
// - 命令：本期不提供的 15 个与过渡期的 7 个经 Facade 执行，都在执行前被取消，文档不变，每次各弹出一条说明：能编辑时分别说“暂不支持”
//   与“以后开放”，阅读时一律说只读。没有注册的命令在执行前的监听之前就报“没有注册”，执行前的记录也没有：调用方拿到 false、
//   日志里有取消的记录，说明它们都已注册。
//   只读守卫另外取消的两个界面操作在阅读时同样被取消（只读守卫不弹说明，与表格相同）；
// - 粘贴：带格式、链接、图片、表格、标题与列表的网页内容粘贴进来只剩文字与分段；粘贴之后的“粘贴选项”切换三种方式（SDK 撤销之后重新粘贴，
//   经过同一个剪贴板钩子，docs-ui 的 _paste）也一样；图片文件粘贴不进来；拖进来的不改文档；不向第三方发请求，没有上传。
//   过渡期的已知限制：只粘贴图片文件时，1.0.1 仍插入一个空段落（docs-ui 的 _createImagePasteHtml 在图片都被拒之后仍转出一份空文档），
//   M6-P4 的图片输入接手，这里只核对没有图片进来。
// 说明是 ui 的消息（sonner 的 toast），每条一个元素：从打开之后记下每条弹出的消息，按先后核对每个命令都各说明了一次。
// 用到探针（只在测试构建里）：标签 @test-build，外部模式测生产镜像时按标签排除（playwright.config.ts）
import type { Page } from '@playwright/test'
import type { DocProbeMenuItem } from '../../support/doc-probe.ts'
import { DOC_READ_ONLY_TEXT } from '../../../../apps/web/src/editor/testing/doc-read-only-entries.ts'
import { docCommandMark, docCommands, docMenus, docPolicy, docSnapshot, executeDocCommand, expectDocUnchanged, focusDoc, setDocSelection, waitForDocCommand } from '../../support/doc-probe.ts'
import { docScene, dropOntoDoc, pasteIntoDoc, RICH_LINES, richTransfer } from '../../support/doc-read-only.ts'
import { DOC_SAMPLE_SPOTS } from '../../support/doc-samples.ts'
import { expect, test } from '../../support/fixtures.ts'
import { nextFrames, watch } from '../../support/read-only.ts'
import { startTargetServer } from '../../support/servers.ts'
import { loginThroughApi } from '../../support/session.ts'
import { EDITOR_TEST_TIMEOUT, openAndEnterEditing, openReader, saveStatus } from '../../support/sheet.ts'
import { TOAST } from '../../support/shortcut-sweep.ts'

// 打开编辑器的用例：整份 spec 放宽时限（support/sheet.ts 里有实测数字与理由）
test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

/** 入口守卫取消时的说明（apps/web/src/editor/profile/doc-locale.ts 的 DOC_UNSUPPORTED_MESSAGE、DOC_LATER_MESSAGE） */
const UNSUPPORTED_TEXT = '文字文档暂不支持这项功能。'
const LATER_TEXT = '这项功能将在后续版本开放。'

/** M0 的功能搜索词（spikes/m0/e2e/v13-layout-entries.spec.ts 的 L3：每个隐藏项的标题与目录） */
const M0_SEARCH_TERMS = ['页面设置', '页眉', '分隔符', '分栏符', '分节', '形状', '矩形', '椭圆', '组合', '置于顶层', '上移一层', '水平分布', '顶部对齐', '目录']
/** 过渡期隐藏的入口 */
const TRANSITIONAL_SEARCH_TERMS = ['图片', '表格', '链接']
/** 搜得到的对照：右键菜单“插入”里的水平分割线（ui 的功能搜索列出“水平分割线 / 右键菜单”） */
const SEARCH_CONTROL = { term: '分割线', result: '水平分割线' }
/** 功能搜索没有结果时的说法（ui 1.0.1 的语言包） */
const NOT_FOUND = '未找到当前可用的功能'

declare global {
  interface Window {
    /** 打开之后弹出的消息的文字，按先后（recordMessages） */
    __docMessages?: string[]
  }
}

/** 从现在起记下每条弹出的消息：sonner 每弹出一条，页面里加进一个元素（同一条不会再加一次） */
async function recordMessages(page: Page): Promise<void> {
  await page.evaluate((selector) => {
    const log: string[] = []
    window.__docMessages = log
    new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (!(node instanceof Element))
            continue
          for (const toast of node.matches(selector) ? [node] : node.querySelectorAll(selector))
            log.push((toast.textContent ?? '').trim())
        }
      }
    }).observe(document.body, { childList: true, subtree: true })
  }, TOAST)
}

async function messages(page: Page): Promise<string[]> {
  return page.evaluate(() => [...window.__docMessages ?? []])
}

/**
 * 经 Facade 执行这条命令：在执行前被取消（调用方拿到 false，日志里有取消的记录：已注册），没有执行，文档与 baseline 相同；message 给出时，
 * 之后正好弹出一条这样的说明
 */
async function expectGuarded(page: Page, id: string, baseline: string, message?: string): Promise<void> {
  const shown = await messages(page)
  const mark = await docCommandMark(page)
  expect(await executeDocCommand(page, id), `${id}：经 Facade 执行，调用方拿到 false（没有注册的命令报的是“没有注册”）`).toEqual({ result: false })
  const commands = await docCommands(page, mark)
  expect(commands, `${id}：执行前被取消`).toContainEqual(expect.objectContaining({ phase: 'before', id, canceled: true }))
  expect(commands.filter(command => command.phase === 'executed' && command.id === id), `${id}：没有执行`).toEqual([])
  await expectDocUnchanged(page, baseline, mark, `${id}：`)
  if (message !== undefined)
    await expect.poll(async () => messages(page), { message: `${id}：弹出一条说明“${message}”` }).toEqual([...shown, message])
}

/** 隐藏清单的每一项在菜单登记里都找得到，出现的每一处都已隐藏 */
function expectHiddenMenus(menus: readonly DocProbeMenuItem[], hidden: readonly string[], label: string): void {
  expect(menus.length, `${label}：读到了菜单登记`).toBeGreaterThan(0)
  expect(hidden.filter(id => !menus.some(item => item.id === id)), `${label}：这些隐藏项在菜单登记里找不到（SDK 改了 id？）`).toEqual([])
  expect(menus.filter(item => hidden.includes(item.id) && item.hidden !== true).map(item => `${item.path}：${String(item.hidden)}`), `${label}：这些没有隐藏`).toEqual([])
}

/** 功能区里看得见的入口（ui 的工具栏项带 data-u-command，值是菜单项的 id） */
async function visibleRibbonCommands(page: Page): Promise<string[]> {
  return page.locator('[data-u-comp="ribbon-toolbar"] [data-u-command]').evaluateAll(elements => elements.filter(element => element.checkVisibility()).map(element => element.getAttribute('data-u-command') ?? ''))
}

interface DocParts {
  readonly body: {
    readonly dataStream: string
    readonly textRuns?: readonly { readonly st: number, readonly ed: number }[]
    readonly paragraphs?: readonly ({ readonly startIndex: number } & Record<string, unknown>)[]
    readonly customRanges?: readonly unknown[]
    readonly customBlocks?: readonly unknown[]
    readonly tables?: readonly unknown[]
    readonly sectionBreaks?: readonly unknown[]
  }
  readonly drawings?: unknown
  readonly drawingsOrder?: unknown
}

function partsOf(snapshotText: string): DocParts {
  return JSON.parse(snapshotText) as DocParts
}

/** 光标在 at 时粘贴进来的正文（粘贴之前的正文在 at 前后的两部分都原样留着） */
function insertedAt(before: DocParts, after: DocParts, at: number): string {
  const head = before.body.dataStream.slice(0, at)
  const tail = before.body.dataStream.slice(at)
  expect(after.body.dataStream.startsWith(head) && after.body.dataStream.endsWith(tail), '粘贴进来的在光标处，前后的正文不变').toBe(true)
  return after.body.dataStream.slice(at, after.body.dataStream.length - tail.length)
}

/**
 * 粘贴进来的只有文字与段落：没有链接等区间、图片等块、表格、分节与图片，文字不带格式，段落只有 id（没有标题、列表与段落样式）。
 * 样本里本来就没有区间、块、表格、分节与图片（support/doc-samples.test.ts）。交回粘贴进来的各段
 */
function expectOnlyTextAndParagraphs(before: DocParts, after: DocParts, at: number, label: string): string[] {
  const inserted = insertedAt(before, after, at)
  const end = at + inserted.length
  expect(inserted.length, `${label}：粘贴进来了`).toBeGreaterThan(0)
  expect([...inserted].filter(char => char !== '\r' && char !== '\t' && char < ' '), `${label}：正文里只有文字与段落的结尾`).toEqual([])
  const { body } = after
  expect([body.customRanges ?? [], body.customBlocks ?? [], body.tables ?? [], body.sectionBreaks ?? []], `${label}：没有链接、图片、表格与分节`).toEqual([[], [], [], []])
  expect([after.drawings, after.drawingsOrder], `${label}：没有图片`).toEqual([before.drawings, before.drawingsOrder])
  expect((body.textRuns ?? []).filter(run => run.st < end && run.ed > at), `${label}：粘贴进来的文字不带格式`).toEqual([])
  const paragraphs = (body.paragraphs ?? []).filter(paragraph => paragraph.startIndex >= at && paragraph.startIndex < end)
  expect(paragraphs.map(paragraph => Object.keys(paragraph).sort()), `${label}：粘贴进来的段落只有 id，没有标题、列表与段落样式`).toEqual(paragraphs.map(() => ['paragraphId', 'startIndex']))
  return inserted.split('\r').filter(line => line !== '')
}

/**
 * 粘贴之后的“粘贴选项”（1.0.1 粘贴之后浮在旁边的按钮）切换为 mode：SDK 撤销之后按这种方式重新粘贴（docs-ui 的 changePasteMode，
 * 经过同一个剪贴板钩子）。核对确实重新粘贴了、粘贴进来的只有文字与段落，交回粘贴进来的各段（光标在 at，before 是粘贴之前）
 */
async function switchPasteMode(page: Page, mode: string, before: DocParts, at: number): Promise<string[]> {
  await page.locator('[data-u-comp="rect-popup"]').getByRole('button', { name: '粘贴选项' }).click()
  const option = page.getByRole('menu').getByRole('menuitemcheckbox', { name: mode })
  await expect(option, `切换之前不是“${mode}”`).toHaveAttribute('aria-checked', 'false')
  const mark = await docCommandMark(page)
  await option.click()
  await waitForDocCommand(page, mark, { phase: 'executed', id: 'doc.command.change-paste-mode' })
  const executed = (await docCommands(page, mark)).filter(command => command.phase === 'executed').map(command => command.id)
  expect(executed, `${mode}：确实重新粘贴了（撤销之后再粘贴）`).toEqual(expect.arrayContaining(['univer.command.undo', 'doc.command.inner-paste']))
  return expectOnlyTextAndParagraphs(before, partsOf(await docSnapshot(page)), at, mode)
}

/** 粘贴之后按右方向键，等光标移动执行完：拖放在 SDK 里没有处理（没有命令可等），按键按先后处理，这时它已经处理完 */
async function flush(page: Page): Promise<void> {
  const mark = await docCommandMark(page)
  await page.keyboard.press('ArrowRight')
  await waitForDocCommand(page, mark, { phase: 'executed', id: 'doc.operation.move-cursor' })
}

test.describe('US-M6-13 文字文档本期不提供与以后才开放的功能：菜单里找不到，命令被取消并说明，粘贴只收纯文本', { tag: '@test-build' }, () => {
  test('能编辑时：隐藏的菜单项在菜单登记里都找得到、都已隐藏，功能区的各个页签里看不到；功能搜索找不到它们（M0 的 14 个词与图片、表格、链接）', async ({ page }) => {
    const s = await docScene('dgd-menus')
    const watched = watch(page, s.documentId)
    await loginThroughApi(page, s.author)
    await openAndEnterEditing(page, s.documentId, 'steady')
    const { hiddenMenus } = await docPolicy(page)
    expectHiddenMenus(await docMenus(page), hiddenMenus, '编辑时')

    await test.step('功能区：每个页签都点开，看得见的入口里没有隐藏的', async () => {
      const tabs = page.locator('[data-u-comp="ribbon-header-menu"]').getByRole('tab')
      const names = await tabs.allInnerTexts()
      expect(names.length, '功能区有几个页签').toBeGreaterThan(1)
      const seen = new Set<string>()
      for (const name of names) {
        const tab = tabs.filter({ hasText: name })
        await tab.click()
        await expect(tab).toHaveAttribute('aria-selected', 'true')
        await nextFrames(page)
        for (const id of await visibleRibbonCommands(page))
          seen.add(id)
      }
      // 对照：两个页签上各有看得见的入口（“开始”的加粗、“插入”的水平分割线），这里的“没有”不是空的
      expect([...seen]).toEqual(expect.arrayContaining(['doc.command.set-inline-format-bold', 'doc.command.horizontal-line']))
      expect([...seen].filter(id => hiddenMenus.includes(id)), '功能区里看得见的隐藏项').toEqual([])
    })

    await test.step('功能搜索：M0 的 14 个词与图片、表格、链接都“未找到”', async () => {
      expect(await executeDocCommand(page, 'ui.operation.open-feature-search'), '能编辑时可以打开功能搜索').toEqual({ result: true })
      const search = page.getByRole('dialog', { name: '搜索功能' })
      await expect(search).toBeVisible()
      const input = search.getByPlaceholder(/输入功能或菜单名称/)
      const results = search.getByRole('option')
      for (const term of [...M0_SEARCH_TERMS, ...TRANSITIONAL_SEARCH_TERMS]) {
        await input.fill(SEARCH_CONTROL.term)
        await expect(results.filter({ hasText: SEARCH_CONTROL.result }).first(), `对照“${SEARCH_CONTROL.term}”搜得到`).toBeVisible()
        await input.fill(term)
        await expect(search.getByText(NOT_FOUND, { exact: true }), `“${term}”找不到`).toBeVisible()
        await expect(results, `“${term}”没有结果`).toHaveCount(0)
      }
      await page.keyboard.press('Escape')
      await expect(search).toBeHidden()
    })

    expect(watched.pageErrors).toEqual([])
  })

  test('能编辑时：本期不提供的 15 个命令与过渡期的 7 个命令经 Facade 执行都在执行前被取消，文档不变，每次各说明一次“暂不支持”或“以后开放”', async ({ page }) => {
    const s = await docScene('dgd-commands')
    const watched = watch(page, s.documentId)
    await loginThroughApi(page, s.author)
    await openAndEnterEditing(page, s.documentId, 'steady')
    await recordMessages(page)
    const policy = await docPolicy(page)
    expect([policy.unsupportedCommands.length, policy.transitionalCommands.length], '两张表的条数（M0 的 15 个；图片 2、链接 3、表格 2）').toEqual([15, 7])
    const opened = await docSnapshot(page)
    for (const id of policy.unsupportedCommands)
      await test.step(`不提供：${id}`, async () => expectGuarded(page, id, opened, UNSUPPORTED_TEXT))
    for (const id of policy.transitionalCommands)
      await test.step(`过渡期：${id}`, async () => expectGuarded(page, id, opened, LATER_TEXT))
    expect(await messages(page), '弹出的说明正好每个命令一条').toEqual([...policy.unsupportedCommands.map(() => UNSUPPORTED_TEXT), ...policy.transitionalCommands.map(() => LATER_TEXT)])
    expect(watched.pageErrors).toEqual([])
  })

  test('阅读时：隐藏的菜单项同样都已隐藏；两张表的命令与只读守卫另外取消的命令都在执行前被取消，文档不变，说明一律是只读的说法', async ({ page }) => {
    const s = await docScene('dgd-read')
    const watched = watch(page, s.documentId)
    await loginThroughApi(page, s.viewer)
    await openReader(page, s.documentId, 'steady')
    await expect(saveStatus(page)).toHaveText('只能查看')
    await recordMessages(page)
    const policy = await docPolicy(page)
    expectHiddenMenus(await docMenus(page), policy.hiddenMenus, '阅读时')
    const opened = await docSnapshot(page)
    // 只读守卫另外取消的（打开替换、功能搜索）不弹说明：先做它们，之后每条说明都对得上命令
    for (const id of policy.readOnlyCommands)
      await test.step(`只读守卫：${id}`, async () => expectGuarded(page, id, opened))
    const guarded = [...policy.unsupportedCommands, ...policy.transitionalCommands]
    for (const id of guarded)
      await test.step(`只读：${id}`, async () => expectGuarded(page, id, opened, DOC_READ_ONLY_TEXT))
    expect(await messages(page), '弹出的说明正好每个命令一条，都是只读的说法').toEqual(guarded.map(() => DOC_READ_ONLY_TEXT))
    expect(watched.saves).toEqual([])
    expect(watched.pageErrors).toEqual([])
  })

  test('粘贴只收纯文本：带格式、链接、图片、表格、标题与列表的网页内容只剩文字与分段，切换粘贴选项也一样；图片文件粘贴不进来，拖进来的不改文档；不向第三方发请求，没有上传', async ({ page }) => {
    const target = await startTargetServer()
    const uploads: string[] = []
    page.on('request', (request) => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/assets')
        uploads.push(request.url())
    })
    try {
      const s = await docScene('dgd-paste')
      const watched = watch(page, s.documentId)
      await loginThroughApi(page, s.author)
      await openAndEnterEditing(page, s.documentId, 'steady')
      const rich = richTransfer(target.origin)

      // 粘贴在正文段落里不带格式的一处（样本里它前后的文字没有格式）
      await focusDoc(page)
      await setDocSelection(page, DOC_SAMPLE_SPOTS.typing, 0)
      const before = partsOf(await docSnapshot(page))
      const at = before.body.dataStream.indexOf(DOC_SAMPLE_SPOTS.typing)

      await test.step('网页内容：只剩文字与分段（默认的“保留源格式”）', async () => {
        const mark = await docCommandMark(page)
        await pasteIntoDoc(page, rich)
        await waitForDocCommand(page, mark, { phase: 'executed', id: 'doc.command.inner-paste' })
        expect(expectOnlyTextAndParagraphs(before, partsOf(await docSnapshot(page)), at, '保留源格式'), '文字与分段都在').toEqual(RICH_LINES)
      })

      await test.step('粘贴选项切换为“匹配目标格式”：SDK 撤销之后重新粘贴，仍只有文字与分段', async () => {
        expect(await switchPasteMode(page, '匹配目标格式', before, at), '分段与网页内容相同').toEqual(RICH_LINES)
      })

      await test.step('粘贴选项切换为“仅保留文本”：仍只有文字与分段', async () => {
        // SDK 按纯文本取（docs-ui 的 getClipboardPlainText：表格单元格与后一段连在一起）：文字都在、先后不变，标题与列表项仍各成一段
        const lines = await switchPasteMode(page, '仅保留文本', before, at)
        expect(lines.join(''), '文字都在').toBe(RICH_LINES.join(''))
        expect(lines, '标题与列表项各成一段').toEqual(expect.arrayContaining(['粗体链接', '大标题', '列表项']))
      })

      await test.step('粘贴选项切换回“保留源格式”：仍只有文字与分段', async () => {
        expect(await switchPasteMode(page, '保留源格式', before, at), '分段与网页内容相同').toEqual(RICH_LINES)
      })

      await test.step('图片文件：粘贴不进来（没有图片；1.0.1 只插入一个空段落，过渡期的已知限制）', async () => {
        await focusDoc(page)
        await setDocSelection(page, DOC_SAMPLE_SPOTS.delete, 0)
        const beforeImage = partsOf(await docSnapshot(page))
        const atImage = beforeImage.body.dataStream.indexOf(DOC_SAMPLE_SPOTS.delete)
        const mark = await docCommandMark(page)
        await pasteIntoDoc(page, { imageFile: true })
        // 1.0.1 仍发出粘贴（剪贴板钩子不收图片之后只剩一份空文档），等它执行完再核对
        await waitForDocCommand(page, mark, { phase: 'executed', id: 'doc.command.inner-paste' })
        const afterImage = partsOf(await docSnapshot(page))
        expect([afterImage.body.customBlocks ?? [], afterImage.drawings, afterImage.drawingsOrder], '没有图片').toEqual([beforeImage.body.customBlocks ?? [], beforeImage.drawings, beforeImage.drawingsOrder])
        expect(insertedAt(beforeImage, afterImage, atImage).replaceAll('\r', ''), '没有粘贴进文字').toBe('')
        const attempted = (await docCommands(page, mark)).map(command => command.id)
        expect(attempted.filter(id => id === 'doc.command.insert-doc-image' || id === 'doc.command.insert-float-image'), '没有尝试插入图片').toEqual([])
      })

      for (const where of ['canvas', 'input'] as const) {
        for (const [name, transfer] of [['网页内容', rich], ['图片文件', { imageFile: true as const }]] as const) {
          await test.step(`拖进${name}（${where === 'canvas' ? '画布' : '输入框'}）：不改文档`, async () => {
            await focusDoc(page)
            const baseline = await docSnapshot(page)
            const mark = await docCommandMark(page)
            await dropOntoDoc(page, where, transfer)
            await flush(page)
            await expectDocUnchanged(page, baseline, mark, `拖进${name}：`)
          })
        }
      }
      expect(target.requests(), '没有发往第三方的请求').toEqual([])
      expect(uploads, '没有上传').toEqual([])
      expect(watched.pageErrors).toEqual([])
    }
    finally {
      await target.close()
    }
  })
})
