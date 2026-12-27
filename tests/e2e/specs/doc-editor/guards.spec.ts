// 文字文档的守卫（M6-P2 S5 spec §11，P2 设计 §3.6，US-M6-13 的页面部分）：本期不提供的功能菜单里找不到，命令被取消并说明
// （表格在 M6-P3 S4 开放，按位置的守卫见 tables.spec.ts；链接、图片与粘贴在 M6-P4 开放，见 links.spec.ts、images.spec.ts、paste.spec.ts）。
// - 菜单：隐藏清单（探针交回页面实际用的那一份，apps/web/src/editor/profile/doc-ui-config.ts）的每一项在菜单登记里都找得到、都已隐藏，
//   编辑与阅读相同（P2 设计 §3.6：id 必须在运行时真实存在）；能编辑时功能区的每个页签都点开看，看得见的入口里没有它们；
// - 功能搜索（UR-019：父菜单隐藏之后子项仍搜得到，所以子项一并隐藏）：M0 的 14 个搜索词在编辑时都“未找到”。
//   每个词之前先搜“分割线”（右键菜单“插入”里的水平分割线，与形状、图片、表格在同一组），等结果刷新出来，“未找到”就不是上一个词留下的；
// - 命令：本期不提供的 15 个经 Facade 执行，都在执行前被取消，文档不变，每次各弹出一条说明：能编辑时说“暂不支持”，阅读时说只读；
//   只在编辑时有意义的三个（打开链接的对话框，M6-P4 S3；选图片插入与写进正文，M6-P4 S4）阅读时同样取消并说只读。
//   没有注册的命令在执行前的监听之前就报“没有注册”，执行前的记录也没有：调用方拿到 false、日志里有取消的记录，说明它们都已注册。
//   只读守卫另外取消的两个界面操作在阅读时同样被取消（只读守卫不弹说明，与表格相同）；
// - 拖进来的网页内容不改文档，不向第三方发请求（图片文件的拖放在 M6-P4 S5 开放，见 image-transfer.spec.ts）。
// 说明是 ui 的消息（sonner 的 toast），每条一个元素：从打开之后记下每条弹出的消息，按先后核对每个命令都各说明了一次。
// 用到探针（只在测试构建里）：标签 @test-build，外部模式测生产镜像时按标签排除（playwright.config.ts）
import type { Page } from '@playwright/test'
import type { DocProbeMenuItem } from '../../support/doc-probe.ts'
import { DOC_READ_ONLY_TEXT } from '../../../../apps/web/src/editor/testing/doc-read-only-entries.ts'
import { docMessages, recordDocMessages } from '../../support/doc-messages.ts'
import { docCommandMark, docCommands, docMenus, docPolicy, docSnapshot, executeDocCommand, expectDocUnchanged, focusDoc, waitForDocCommand } from '../../support/doc-probe.ts'
import { docScene, dropOntoDoc, richTransfer } from '../../support/doc-read-only.ts'
import { expect, test } from '../../support/fixtures.ts'
import { nextFrames, watch } from '../../support/read-only.ts'
import { startTargetServer } from '../../support/servers.ts'
import { loginThroughApi } from '../../support/session.ts'
import { EDITOR_TEST_TIMEOUT, openAndEnterEditing, openReader, saveStatus } from '../../support/sheet.ts'

// 打开编辑器的用例：整份 spec 放宽时限（support/sheet.ts 里有实测数字与理由）
test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

/** 入口守卫取消时的说明（apps/web/src/editor/profile/doc-locale.ts 的 DOC_UNSUPPORTED_MESSAGE） */
const UNSUPPORTED_TEXT = '文字文档暂不支持这项功能。'

/** M0 的功能搜索词（spikes/m0/e2e/v13-layout-entries.spec.ts 的 L3：每个隐藏项的标题与目录） */
const M0_SEARCH_TERMS = ['页面设置', '页眉', '分隔符', '分栏符', '分节', '形状', '矩形', '椭圆', '组合', '置于顶层', '上移一层', '水平分布', '顶部对齐', '目录']
/** 搜得到的对照：右键菜单“插入”里的水平分割线（ui 的功能搜索列出“水平分割线 / 右键菜单”） */
const SEARCH_CONTROL = { term: '分割线', result: '水平分割线' }
/** 功能搜索没有结果时的说法（ui 1.0.1 的语言包） */
const NOT_FOUND = '未找到当前可用的功能'

/**
 * 经 Facade 执行这条命令：在执行前被取消（调用方拿到 false，日志里有取消的记录：已注册），没有执行，文档与 baseline 相同；message 给出时，
 * 之后正好弹出一条这样的说明
 */
async function expectGuarded(page: Page, id: string, baseline: string, message?: string): Promise<void> {
  const shown = await docMessages(page)
  const mark = await docCommandMark(page)
  expect(await executeDocCommand(page, id), `${id}：经 Facade 执行，调用方拿到 false（没有注册的命令报的是“没有注册”）`).toEqual({ result: false })
  const commands = await docCommands(page, mark)
  expect(commands, `${id}：执行前被取消`).toContainEqual(expect.objectContaining({ phase: 'before', id, canceled: true }))
  expect(commands.filter(command => command.phase === 'executed' && command.id === id), `${id}：没有执行`).toEqual([])
  await expectDocUnchanged(page, baseline, mark, `${id}：`)
  if (message !== undefined)
    await expect.poll(async () => docMessages(page), { message: `${id}：弹出一条说明“${message}”` }).toEqual([...shown, message])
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

/** 按右方向键，等光标移动执行完：拖放在 SDK 里没有处理（没有命令可等），按键按先后处理，这时它已经处理完 */
async function flush(page: Page): Promise<void> {
  const mark = await docCommandMark(page)
  await page.keyboard.press('ArrowRight')
  await waitForDocCommand(page, mark, { phase: 'executed', id: 'doc.operation.move-cursor' })
}

test.describe('US-M6-13 文字文档本期不提供的功能：菜单里找不到，命令被取消并说明', { tag: '@test-build' }, () => {
  test('能编辑时：隐藏的菜单项在菜单登记里都找得到、都已隐藏，功能区的各个页签里看不到；功能搜索找不到它们（M0 的 14 个词）', async ({ page }) => {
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

    await test.step('功能搜索：M0 的 14 个词都“未找到”', async () => {
      expect(await executeDocCommand(page, 'ui.operation.open-feature-search'), '能编辑时可以打开功能搜索').toEqual({ result: true })
      const search = page.getByRole('dialog', { name: '搜索功能' })
      await expect(search).toBeVisible()
      const input = search.getByPlaceholder(/输入功能或菜单名称/)
      const results = search.getByRole('option')
      for (const term of M0_SEARCH_TERMS) {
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

  test('能编辑时：本期不提供的 15 个命令经 Facade 执行都在执行前被取消，文档不变，每次各说明一次“暂不支持”', async ({ page }) => {
    const s = await docScene('dgd-commands')
    const watched = watch(page, s.documentId)
    await loginThroughApi(page, s.author)
    await openAndEnterEditing(page, s.documentId, 'steady')
    await recordDocMessages(page)
    const policy = await docPolicy(page)
    expect(policy.unsupportedCommands, '不提供的条数（M0 的 15 个）').toHaveLength(15)
    const opened = await docSnapshot(page)
    for (const id of policy.unsupportedCommands)
      await test.step(`不提供：${id}`, async () => expectGuarded(page, id, opened, UNSUPPORTED_TEXT))
    expect(await docMessages(page), '弹出的说明正好每个命令一条').toEqual(policy.unsupportedCommands.map(() => UNSUPPORTED_TEXT))
    expect(watched.pageErrors).toEqual([])
  })

  test('阅读时：隐藏的菜单项同样都已隐藏；两张表的命令与只读守卫另外取消的命令都在执行前被取消，文档不变，说明一律是只读的说法', async ({ page }) => {
    const s = await docScene('dgd-read')
    const watched = watch(page, s.documentId)
    await loginThroughApi(page, s.viewer)
    await openReader(page, s.documentId, 'steady')
    await expect(saveStatus(page)).toHaveText('只能查看')
    await recordDocMessages(page)
    const policy = await docPolicy(page)
    expectHiddenMenus(await docMenus(page), policy.hiddenMenus, '阅读时')
    const opened = await docSnapshot(page)
    // 只读守卫另外取消的（打开替换、功能搜索）不弹说明：先做它们，之后每条说明都对得上命令
    for (const id of policy.readOnlyCommands)
      await test.step(`只读守卫：${id}`, async () => expectGuarded(page, id, opened))
    const guarded = [...policy.unsupportedCommands, ...policy.editOnlyCommands]
    expect(policy.editOnlyCommands, '只在编辑时有意义的条数（链接的对话框 1，图片 2）').toHaveLength(3)
    for (const id of guarded)
      await test.step(`只读：${id}`, async () => expectGuarded(page, id, opened, DOC_READ_ONLY_TEXT))
    expect(await docMessages(page), '弹出的说明正好每个命令一条，都是只读的说法').toEqual(guarded.map(() => DOC_READ_ONLY_TEXT))
    expect(watched.saves).toEqual([])
    expect(watched.pageErrors).toEqual([])
  })

  test('拖进来的网页内容（带格式、链接、图片、表格）不改文档；不向第三方发请求', async ({ page }) => {
    const target = await startTargetServer()
    try {
      const s = await docScene('dgd-paste')
      const watched = watch(page, s.documentId)
      await loginThroughApi(page, s.author)
      await openAndEnterEditing(page, s.documentId, 'steady')
      const rich = richTransfer(target.origin)
      for (const where of ['canvas', 'input'] as const) {
        await test.step(`拖进网页内容（${where === 'canvas' ? '画布' : '输入框'}）：不改文档`, async () => {
          await focusDoc(page)
          const baseline = await docSnapshot(page)
          const mark = await docCommandMark(page)
          await dropOntoDoc(page, where, rich)
          await flush(page)
          await expectDocUnchanged(page, baseline, mark, '拖进网页内容：')
        })
      }
      expect(target.requests(), '没有发往第三方的请求').toEqual([])
      expect(watched.pageErrors).toEqual([])
    }
    finally {
      await target.close()
    }
  })
})
