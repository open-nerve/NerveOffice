// 文字文档的页面自检在 Playwright 的浏览器里（M6-P2 S10 spec §4，DEF-008）：真实 Safari 的复核（驱动脚本 tests/e2e/safari/selftest.ts 的文字文档几步，
// 托管 Mac 或经批准的本机运行）用的是编译进测试构建的文字文档自检（apps/web/src/editor/testing/doc-selftest.ts）。这里在三个浏览器里（CI 另加 Edge）
// 跑同样的自检、同样的入口页与结果的交回，核对每项检查都通过、没有页面错误、服务器上的核对（support/selftest-plan.ts 的 storedProblems）没有问题：
// - 自检本身是对的：它与 doc-editor/read-only.spec.ts 共用只读入口的清单与预期（doc-read-only-entries.ts），格式、打字与组字落笔的地方与预期
//   与计划共用（doc-selftest-edits.ts）；合成的事件、按命令 id 与角色找界面元素的办法、观察真实的自动保存在这里校准过，
//   真实 Safari 上的不通过才说明 Safari 不同，而不是自检写错了；
// - 自检不会悄悄地坏掉：CI 每次都跑。
// 六步：doc-read-only（查看者）、doc-composition（作者，自动保存照常）、doc-slash（作者，M6-P3 S7）、doc-paste（作者，M6-P4 S8）各一条用例；doc-format 与 doc-enter-exit
// 共用文档，在同一条用例里接着跑（doc-format 保存、交还编辑权之后，同一个页面直接打开编辑器页跑 doc-enter-exit：已经以作者登录），与驱动脚本的先后相同。
// 自动保存：入口页在打开编辑器页之前写下"暂停定时的上传"，自检开始时再暂停一次、组字的场景按自己的需要放开——结果不依赖打开时的状态；
// 这里显式写明打开时暂停，E2E_AUTOSAVE=running 时打开即照常，两种都要通过（同表格的 editor/selftest.spec.ts）。
// 用到测试构建（自检的入口页与编辑器页里的自检）：标签 @test-build，外部模式测生产镜像时排除
import type { Page, TestInfo } from '@playwright/test'
import type { SelftestReport } from '../../../../apps/web/src/editor/testing/selftest-report.ts'
import type { SelftestStep } from '../../support/selftest-plan.ts'
import process from 'node:process'
import { expect, test } from '../../support/fixtures.ts'
import { DOC_SELFTEST_STEPS, problemsOf, selftestScene, serverProblemsOf } from '../../support/selftest-plan.ts'
import { reportOf, startSelftest } from '../../support/selftest-run.ts'
import { EDITOR_TEST_TIMEOUT } from '../../support/sheet.ts'

// 打开编辑器的用例：整份 spec 放宽时限（support/sheet.ts 里有实测数字与理由）
test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

// 打开编辑器页时暂停定时的自动保存（与入口页写的相同）；E2E_AUTOSAVE=running 时照常，核对自检不依赖打开时的状态（见文件开头）
test.use({ autosave: process.env.E2E_AUTOSAVE === 'running' ? 'running' : 'held' })

/**
 * 造这几步的样本与账户（同一个场景里：doc-enter-exit 与 doc-format 共用文档），按 ids 的先后交回。账户名前缀要短：用户名最长 32 个字符，
 * 后面还要加角色与随机后缀
 */
async function stepsFor(prefix: string, ids: readonly string[]): Promise<readonly SelftestStep[]> {
  const definitions = DOC_SELFTEST_STEPS.filter(definition => ids.includes(definition.id))
  const steps = (await selftestScene(prefix, definitions)).steps
  return ids.map((id) => {
    const step = steps.find(item => item.id === id)
    if (step === undefined)
      throw new Error(`文字文档的步骤里没有 ${id}`)
    return step
  })
}

/** 只有一步的场景 */
async function stepFor(prefix: string, id: string): Promise<SelftestStep> {
  const [step] = await stepsFor(prefix, [id])
  if (step === undefined)
    throw new Error(`文字文档的步骤里没有 ${id}`)
  return step
}

/** doc-format 与 doc-enter-exit：共用一份文档 */
async function formatThenEnterExit(prefix: string): Promise<{ readonly format: SelftestStep, readonly enterExit: SelftestStep }> {
  const [format, enterExit] = await stepsFor(prefix, ['doc-format', 'doc-enter-exit'])
  if (format === undefined || enterExit === undefined || format.documentId !== enterExit.documentId)
    throw new Error('doc-format 与 doc-enter-exit 两步不全，或者不是同一份文档')
  return { format, enterExit }
}

/** 跑一步，结果作为附件（真实 Safari 的复核报告与 Playwright 的 WebKit 对照时用它） */
async function runStep(page: Page, step: SelftestStep, testInfo: TestInfo): Promise<SelftestReport> {
  const report = await reportOf(await startSelftest(page, step))
  await testInfo.attach(`selftest-report-${step.id}`, { body: JSON.stringify(report, null, 2), contentType: 'application/json' })
  return report
}

/** 结果的要点：场景、页面怎么打开的、做了哪些检查（按先后）、问题（页面上的检查之外，驱动脚本另外核对的）与服务器上的文档 */
async function summaryOf(report: SelftestReport, step: SelftestStep): Promise<unknown> {
  return {
    scenario: report.scenario,
    page: report.page,
    checks: report.checks.map(check => check.id),
    problems: problemsOf(report),
    server: (await serverProblemsOf(step)).problems,
  }
}

/** 阅读时（查看者，或者作者退出编辑之后）的那一组检查：doc-selftest.ts 的 checkReading，8 个入口里 Facade 的 4 个按 DOC_FACADE_ENTRIES 的先后 */
const READING_CHECKS: readonly string[] = [
  'chrome.toolbar.absent',
  'context-menu.unmounted',
  'context-menu.absent',
  'entry.typing',
  'notice.wording',
  'entry.delete',
  'entry.paste',
  'entry.bold',
  'facade.heading',
  'facade.list',
  'facade.table',
  'facade.image',
  'shortcut.undo-redo',
  'notice.no-protection',
  'content.final',
]

/**
 * 每个场景都通过时做了的检查，按先后（S11 审查 C M-3）：只看“有检查、没有问题”时，误删或提前 return 掉一项，自检照样通过；
 * 名单钉在这里，场景改了要同步。doc-format 的五项格式按 doc-selftest-edits.ts 的 DOC_FORMAT_EDITS 的先后
 */
const PASSED_CHECKS: Readonly<Record<string, readonly string[]>> = {
  'doc-read-only': ['page.read-only', 'open.server-content', 'open.no-change-attempts', ...READING_CHECKS, 'server.unchanged'],
  'doc-format': ['page.editing', 'chrome.toolbar.present', 'context-menu.mounted', 'format.bold', 'format.italic', 'format.heading', 'format.list', 'format.indent', 'save.button', 'switch.exit'],
  'doc-enter-exit': ['page.reading', 'open.saved-formats', 'switch.enter', 'edit.type', 'switch.exit', 'exit.content', ...READING_CHECKS],
  'doc-composition': ['page.editing', 'composition.doc-while-composing', 'composition.capture-after-end', 'composition.undo-redo'],
  'doc-slash': ['page.editing', 'slash.keydown', 'slash.beforeinput', 'slash.escape', 'slash.heading', 'slash.table', 'slash.cell', 'slash.non-empty', 'save.button'],
  'doc-paste': ['page.editing', 'paste.text-only', 'paste.web', 'paste.own', 'paste.no-requests', 'save.button'],
}

/** 按只读打开的场景：查看者的 doc-read-only，与作者的 doc-enter-exit（它从阅读开始，自己点“编辑”“退出编辑”） */
const READING_SCENARIOS: ReadonlySet<string> = new Set(['doc-read-only', 'doc-enter-exit'])

function passed(step: SelftestStep): unknown {
  return { scenario: step.scenario, page: { state: 'ready', readOnly: READING_SCENARIOS.has(step.scenario) }, checks: PASSED_CHECKS[step.scenario], problems: [], server: [] }
}

test.describe('文字文档的页面自检（真实 Safari 复核用，M6-P2 S10）在 Playwright 的浏览器里每项都通过', { tag: '@test-build' }, () => {
  test('US-M6-12 步骤 doc-read-only：查看者打开即阅读，没有功能区与右键菜单，8 个入口与撤销重做都改不了，提示是只读的说法，服务器上没有保存', async ({ page }, testInfo) => {
    const step = await stepFor('sd-ro', 'doc-read-only')
    expect(await summaryOf(await runStep(page, step, testInfo), step)).toEqual(passed(step))
  })

  test('US-M6-02 步骤 doc-format 与 doc-enter-exit（共用文档）：各入口设五项格式、逐项撤销重做、保存；重新打开格式都在，进入编辑打字、退出时保存，回到阅读之后改不了，两次切换的耗时都交回', async ({ page }, testInfo) => {
    // 两个场景接着跑：每个场景各给一份打开编辑器的用例的时限
    test.setTimeout(2 * EDITOR_TEST_TIMEOUT)
    const { format, enterExit } = await formatThenEnterExit('sd-fmt')
    expect(await summaryOf(await runStep(page, format, testInfo), format)).toEqual(passed(format))
    expect(await summaryOf(await runStep(page, enterExit, testInfo), enterExit)).toEqual(passed(enterExit))
  })

  test('US-M6-10 步骤 doc-composition：组字进行中 SDK 写进正文、自动保存不捕获，选定之后过了静默才捕获、上传，服务器上落笔处是选定的字、没有拼音残留；撤销一次回到组字之前、重做一次回到选定的字，再上传存上（M6-P3 S7）', async ({ page }, testInfo) => {
    const step = await stepFor('sd-ime', 'doc-composition')
    expect(await summaryOf(await runStep(page, step, testInfo), step)).toEqual(passed(step))
  })

  test('US-M6-09 步骤 doc-slash（M6-P3 S7）：空段落里经 keydown 与 Safari 中文标点的序列键入 `/`，各进一次、平台菜单打开，接着打的第一个字就关上菜单、一个字不丢；Esc 关上；选“标题1”与“插入表格”；单元格与非空段落里只进一次、不开菜单；SDK 的菜单始终不开；点“保存”之后服务器上的内容是这些操作的结果', async ({ page }, testInfo) => {
    const step = await stepFor('sd-slash', 'doc-slash')
    expect(await summaryOf(await runStep(page, step, testInfo), step)).toEqual(passed(step))
  })

  test('US-M6-11 步骤 doc-paste（M6-P4 S8）：“粘贴选项”改成“仅保留文本”；粘贴网页内容，标题、粗体、链接、列表与表格都在，外站的图片去掉并说明、没有去取它；本平台的一段复制、粘贴，粗体与链接都在；点“保存”之后服务器上的内容是这些操作的结果', async ({ page }, testInfo) => {
    const step = await stepFor('sd-paste', 'doc-paste')
    expect(await summaryOf(await runStep(page, step, testInfo), step)).toEqual(passed(step))
  })
})
