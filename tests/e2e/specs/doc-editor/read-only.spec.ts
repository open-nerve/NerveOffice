// 文字文档的只读（M6-P2 S5 spec §11，P2 设计 §3.8，US-M6-12）：查看者与阅读中的编辑者只能看、不能改。
// 样本（support/doc-samples.ts）直接写进团队空间，查看者与作者分别打开：
// - 打开不改动：从就绪到 steady 没有改文档的尝试（被防火墙取消的也没有），没有保存请求；对象权限的资源为空（不配置 objectPermissionTypes，spec §3 第 6 条）；
// - M0 的 8 个入口（与页面自检共用的清单与预期，editor/testing/doc-read-only-entries.ts；逐项的步骤在 support/doc-read-only.ts）：
//   查看者与编辑者在阅读时都改不了；进入编辑作对照，每一项都确实改了（表格在 M6-P3 S4、图片在 M6-P4 S4 开放，能编辑时插入）；退出编辑时保存成功（样本与改动过得了 doc@1 的规则）；
// - SDK 拒绝时的提示是只读的说法（平台的语言包，spec §3 第 7 条），不说“保护”；
// - 归档空间里的文档：归档之前能编辑的作者打开也同样只读（M6-P6）；
// - 查找照常，查找面板里没有“替换 / 高级查找”，打开替换、功能搜索、撤销与重做被只读守卫取消（spec §3 第 3、4 条）；
// - 粘贴与拖放：网页内容（带格式、链接、图片、表格、标题与列表）、纯文字与图片文件粘贴不进来（SDK 在发出命令之前按权限拒绝），
//   拖进来的什么都不改，不向第三方发请求、不上传；
// - 逐个按遍 SDK 注册的全部快捷键（同表格的 read-only-shortcuts.spec.ts，通用部分在 support/shortcut-sweep.ts）；
// - 进入再退出编辑：编辑器以只读重建，内容一致，滚动位置与选区恢复（spec §10，阅读时用滚轮滚下去一段），重建之后 8 个入口照样改不了；
//   打开、进入、退出时交互屏障一撤掉，正文就已排好（UR-044，docs-ui 补丁）。长文档（约三十页）上选区与滚动位置在文末附近时同样恢复
//   （S11 审查 B 的推测：分帧排版时 SDK 设选区要推迟，恢复时的滚动会把它取消。doc@1 建好文档时同步排完全文，走不到这条路；
//   这条用例守着以后启用排版 Worker 的情形，见 ADR-028 §3）；
// - 退出编辑的过程中（交互屏障挂着）焦点仍在正文：SDK 的快捷键与输入策略都在窗口的捕获阶段监听，屏障在页面载入时注册、排在它们之前，
//   退格、Delete、回车与 `/` 都改不了正文（M6-P3 S10，S3 独立审查 I-1：原来以只读重建时悄悄丢掉）。
// 文字文档的 SDK 拦下操作时弹出的是消息（sonner 的 toast），不是对话框：同一个目标 3 秒内只弹一次（ui 1.0.1 的 ErrorController），
// 所以只在第一次拒绝之后核对提示的说法，逐项的结论按命令日志（确定的信号）判断。
// 用到探针（只在测试构建里）：标签 @test-build，外部模式测生产镜像时按标签排除（playwright.config.ts）
import type { Page } from '@playwright/test'
import type { DocProbeViewState } from '../../support/doc-probe.ts'
import type { DocScene } from '../../support/doc-read-only.ts'
import type { Combo, PressObservation, Surfaces } from '../../support/shortcut-sweep.ts'
import { DOC_PROTECTION_WORDING, DOC_READ_ONLY_TEXT } from '../../../../apps/web/src/editor/testing/doc-read-only-entries.ts'
import { archiveSpace } from '../../support/database.ts'
import { docCanvas, docChangeAttempts, docChanges, docCommandMark, docCommands, docContentOf, docPolicy, docShortcuts, docSnapshot, docUnitIdOf, docViewportReady, docViewState, executeDocCommand, expectDocUnchanged, focusDoc, setDocSelection, waitForDocCommand } from '../../support/doc-probe.ts'
import { DOC_ENTRIES, docScene, dropOntoDoc, expectDocEntriesChange, expectDocEntriesUnchanged, pasteIntoDoc, richTransfer } from '../../support/doc-read-only.ts'
import { DOC_SAMPLE_TEXT, docLongSampleFor, LONG_DOC_TARGET_PARAGRAPH, longDocText } from '../../support/doc-samples.ts'
import { expect, test } from '../../support/fixtures.ts'
import { pressUniverShortcut, univerPlatform } from '../../support/keyboard.ts'
import { grantClipboard } from '../../support/read-only-checks.ts'
import { LOOK_ONCE, nextFrames, watch } from '../../support/read-only.ts'
import { startTargetServer } from '../../support/servers.ts'
import { loginThroughApi } from '../../support/session.ts'
import { EDITOR_SURFACE, EDITOR_TEST_TIMEOUT, editorSurface, enterEditButton, enterEditing, exitEditing, holdLeaseRelease, openAndEnterEditing, openReader, saveButton, savedContent, saveStatus, SHORTCUT_SWEEP_TIMEOUT, startExitInPlace, waitForEditor, waitForEditorAccess } from '../../support/sheet.ts'
import { attemptOf, combosOf, dismissNotifications, expectDispatched, expectSkippedOnlyUnreachable, recordKeydowns, sentinelOf, surfaces, TOAST } from '../../support/shortcut-sweep.ts'

// 打开编辑器的用例：整份 spec 放宽时限（support/sheet.ts 里有实测数字与理由）；按遍快捷键的一条另用 SHORTCUT_SWEEP_TIMEOUT
test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

/** 对象权限的资源（DOC_OBJECT_PERMISSION_PLUGIN）的 data：不配置 objectPermissionTypes，SDK 不写它，保持样本里的 '[]' */
function permissionResource(snapshotText: string): string | undefined {
  return (JSON.parse(snapshotText) as { resources?: readonly { name: string, data: string }[] }).resources?.find(resource => resource.name === 'DOC_OBJECT_PERMISSION_PLUGIN')?.data
}

/** 查看者打开（打开即阅读）：页头“只能查看” */
async function openAsViewer(page: Page, scene: DocScene): Promise<void> {
  await loginThroughApi(page, scene.viewer)
  await openReader(page, scene.documentId, 'steady')
  await expect(saveStatus(page)).toHaveText('只能查看')
}

/** 编辑者打开、还没进入编辑：以只读创建，页头有“编辑” */
async function openAsReadingEditor(page: Page, scene: DocScene): Promise<void> {
  await loginThroughApi(page, scene.author)
  await openReader(page, scene.documentId, 'steady')
  await expect(enterEditButton(page)).toBeVisible()
}

/** 文字文档的消息里，有这句话的（sonner 的 toast） */
function toastWith(page: Page, text: string | RegExp): ReturnType<Page['locator']> {
  return page.locator(TOAST).filter({ hasText: text })
}

/** 视图状态的核对：滚轮往下滚的距离（样本是一页 A4，长文档里选的那一段之后还有几十段，阅读与编辑时主视口都还能往下滚这么多） */
const WHEEL_DELTA = 200

/**
 * 放好视图：选中这一段（默认右对齐段落）里的两个字，等选区设上，再在画布上用滚轮往下滚一段（滚动放在后面：设选区时 SDK 把选区滚进视口；
 * 选区那一段还没排到时 SDK 推迟到之后的帧再设，期间视口被滚动就取消那一次，所以先等它设上。doc@1 建好文档时同步排完全文，走不到这条路，
 * 启用排版 Worker 之后才会）。
 * 交回这时的视图状态，先核对它确实是放好的样子：选区是设的那两个字，主视口滚下去了
 */
async function placeView(page: Page, text: string = DOC_SAMPLE_TEXT.right): Promise<DocProbeViewState> {
  await focusDoc(page)
  await setDocSelection(page, text, 1, 3)
  const at = (JSON.parse(await docSnapshot(page)) as { body: { dataStream: string } }).body.dataStream.indexOf(text)
  await expect.poll(async () => (await docViewState(page))?.selection, { message: '等选区设上' }).toEqual({ start: at + 1, end: at + 3 })
  const box = await docCanvas(page).boundingBox()
  if (box === null)
    throw new Error('看不到文字文档的画布')
  const before = (await docViewState(page))?.scroll.y ?? 0
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.wheel(0, WHEEL_DELTA)
  await expect.poll(async () => (await docViewState(page))?.scroll.y ?? 0, { message: '等主视口滚下去' }).toBeGreaterThan(before)
  await nextFrames(page)
  const view = await docViewState(page)
  expect(view?.selection, '选区是设的那两个字').toEqual({ start: at + 1, end: at + 3 })
  if (view === undefined)
    throw new Error('读不出视图状态')
  return view
}

/** 重建之后的视图状态与放好时相同：选区一致，滚动位置相差不到 1 像素（视口按设备像素取整） */
function expectSameView(now: DocProbeViewState | undefined, placed: DocProbeViewState, label: string): void {
  expect(now?.selection, `${label}：选区恢复`).toEqual(placed.selection)
  expect(Math.abs((now?.scroll.y ?? Number.NaN) - placed.scroll.y), `${label}：纵向的滚动位置恢复（放好时 ${placed.scroll.y}，现在 ${now?.scroll.y}）`).toBeLessThanOrEqual(1)
  expect(Math.abs((now?.scroll.x ?? Number.NaN) - placed.scroll.x), `${label}：横向的滚动位置恢复`).toBeLessThanOrEqual(1)
}

test.describe('US-M6-12 查看者与阅读中的编辑者只能看文字文档、不能改', { tag: '@test-build' }, () => {
  test('打开不改动：从就绪到 steady 没有改文档的尝试，没有保存请求与页面错误；对象权限的资源为空（不配置 objectPermissionTypes）', async ({ page }) => {
    const s = await docScene('dro-open')
    const watched = watch(page, s.documentId)
    await openAsViewer(page, s)
    const snapshot = await docSnapshot(page)
    // 探针在就绪时装上：从就绪到 steady，没有改动文档的 mutation 的尝试（被防火墙取消的也没有）
    expect(await docChangeAttempts(page, 0, docUnitIdOf(snapshot))).toEqual([])
    expect(permissionResource(snapshot)).toBe('[]')
    const stored = await savedContent(page, s.documentId)
    expect(docContentOf(snapshot), '内存里的内容与服务器上的相同').toEqual(docContentOf(stored.text))
    expect(watched.saves).toEqual([])
    expect(watched.pageErrors).toEqual([])
  })

  test('查看者：M0 的 8 个入口（键入、删除、粘贴、加粗，标题、列表、表格、图片）都改不了，没有保存请求；SDK 拒绝时的提示是只读的说法，不说“保护”', async ({ page, context, browserName }) => {
    // 与能编辑时的对照条件一致（剪贴板）
    await grantClipboard(context, browserName)
    const s = await docScene('dro-viewer')
    const watched = watch(page, s.documentId)
    await openAsViewer(page, s)
    const opened = await docSnapshot(page)
    // 第一项是键入：被 SDK 的文档权限拒绝，弹出提示（同一个目标 3 秒内只弹一次，之后的不再核对说法）
    await expectDocEntriesUnchanged(page, DOC_ENTRIES.slice(0, 1), opened)
    await expect(toastWith(page, DOC_READ_ONLY_TEXT).first()).toBeVisible()
    await expect(toastWith(page, DOC_PROTECTION_WORDING)).toHaveCount(0)
    await expectDocEntriesUnchanged(page, DOC_ENTRIES.slice(1), opened)
    await expect(toastWith(page, DOC_PROTECTION_WORDING)).toHaveCount(0)
    expect(watched.saves).toEqual([])
    expect(watched.pageErrors).toEqual([])
  })

  test('编辑者在阅读时（还没进入编辑）：同样的 8 个入口都改不了，没有保存请求', async ({ page, context, browserName }) => {
    await grantClipboard(context, browserName)
    const s = await docScene('dro-reader')
    const watched = watch(page, s.documentId)
    await openAsReadingEditor(page, s)
    await expectDocEntriesUnchanged(page, DOC_ENTRIES, await docSnapshot(page))
    expect(watched.saves).toEqual([])
    expect(watched.pageErrors).toEqual([])
  })

  test('归档空间里的文档：归档之前能编辑的作者（空间管理员）打开也只能查看，没有“编辑”、“保存”与工具栏，8 个入口都改不了，没有保存请求', async ({ page, context, browserName }) => {
    await grantClipboard(context, browserName)
    const s = await docScene('dro-archive')
    await loginThroughApi(page, s.author)
    await openAndEnterEditing(page, s.documentId, 'steady')
    await expect(saveButton(page), '归档之前能编辑').toBeVisible()
    await archiveSpace(s.spaceId)

    const watched = watch(page, s.documentId)
    await openReader(page, s.documentId, 'steady')
    await expect(saveStatus(page)).toHaveText('只能查看')
    await expect(enterEditButton(page)).toHaveCount(0)
    await expect(saveButton(page)).toHaveCount(0)
    await expect(page.getByRole('toolbar')).toHaveCount(0)
    await expectDocEntriesUnchanged(page, DOC_ENTRIES, await docSnapshot(page))
    expect(watched.saves).toEqual([])
    expect(watched.pageErrors).toEqual([])
  })

  test('对照：进入编辑之后，键入、删除、粘贴、加粗、标题、列表、表格与图片都改了内容；退出编辑时保存成功，对象权限的资源仍为空', async ({ page, context, browserName }) => {
    await grantClipboard(context, browserName)
    const s = await docScene('dro-edit')
    const watched = watch(page, s.documentId)
    await loginThroughApi(page, s.author)
    const initial = await savedContent(page, s.documentId)
    await openAndEnterEditing(page, s.documentId, 'steady')
    await expectDocEntriesChange(page, DOC_ENTRIES)
    const edited = await docSnapshot(page)
    // 退出编辑：先保存、释放编辑权、以只读重建（M3-P2）。保存过得了服务端 doc@1 的规则，服务器上是改过的内容
    await exitEditing(page, 'steady')
    const stored = await savedContent(page, s.documentId)
    expect(stored.revision, '退出编辑时保存了新的一版').toBeGreaterThan(initial.revision)
    expect(watched.saves.length, '退出编辑时保存').toBeGreaterThan(0)
    expect(docContentOf(stored.text), '服务器上是改过的内容').toEqual(docContentOf(edited))
    expect(permissionResource(stored.text)).toBe('[]')
    expect(docContentOf(await docSnapshot(page)), '以只读重建之后显示的是保存的内容').toEqual(docContentOf(stored.text))
    expect(watched.pageErrors).toEqual([])
  })

  test('查找照常、查找面板里没有“替换 / 高级查找”；替换的快捷键、功能搜索、撤销与重做被只读守卫取消', async ({ page }) => {
    const s = await docScene('dro-find')
    const watched = watch(page, s.documentId)
    await openAsViewer(page, s)
    const opened = await docSnapshot(page)
    await focusDoc(page)
    await setDocSelection(page, DOC_SAMPLE_TEXT.body, 2)
    let mark = await docCommandMark(page)
    await pressUniverShortcut(page, 'F')
    await waitForDocCommand(page, mark, { phase: 'executed', id: 'ui.operation.open-find-dialog' })
    const find = page.getByRole('dialog', { name: '查找' })
    await find.getByRole('textbox', { name: '输入查找内容' }).fill('段落')
    await find.getByRole('textbox', { name: '输入查找内容' }).press('Enter')
    // 样本里“段落”出现三次：正文段落、居中段落、右对齐段落
    await expect(find).toContainText(/[1-3]\/3/)
    // 链接在面板里（SDK 照常渲染它），只是藏起来了：看不见、点不到（同表格的 DEF-028）
    const advanced = find.getByText('替换 / 高级查找', { exact: true })
    await expect(advanced).toHaveCount(1)
    await expect(advanced).toBeHidden()
    await expect(find.getByRole('textbox', { name: '输入替换内容' })).toHaveCount(0)
    await find.getByRole('button', { name: 'Close' }).click()
    await expect(find).toBeHidden()
    // 替换的快捷键：苹果的平台上也是 Control+H（find-replace 的 find-replace.shortcut.ts，mac 绑定的是 MAC_CTRL）。
    // 重做按各平台都有的 Ctrl/Cmd+Y：Cmd+Shift+Z 只注册在苹果的平台（ui 的 shared-shortcut.controller.ts），Linux 上按 Control+Shift+Z，
    // SDK 收不到任何命令（分支 CI #115）。苹果平台的那一个由下面“逐个按遍 SDK 注册的全部快捷键”的用例按到
    await focusDoc(page)
    for (const [label, act, id] of [
      ['替换', async () => page.keyboard.press('Control+H'), 'ui.operation.open-replace-dialog'],
      ['功能搜索', async () => executeDocCommand(page, 'ui.operation.open-feature-search'), 'ui.operation.open-feature-search'],
      ['撤销', async () => pressUniverShortcut(page, 'Z'), 'univer.command.undo'],
      ['重做', async () => pressUniverShortcut(page, 'Y'), 'univer.command.redo'],
    ] as const) {
      mark = await docCommandMark(page)
      await act()
      await waitForDocCommand(page, mark, { phase: 'before', id, canceled: true })
      expect((await docCommands(page, mark)).filter(command => command.phase === 'executed' && command.id === id), `${label}被取消，没有执行`).toEqual([])
    }
    await expect(page.getByRole('dialog', { name: '查找' })).toHaveCount(0, LOOK_ONCE)
    await expectDocUnchanged(page, opened, 0)
    expect(watched.saves).toEqual([])
    expect(watched.pageErrors).toEqual([])
  })

  test('粘贴与拖放：带格式、链接、图片、表格、标题与列表的网页内容、纯文字和图片文件都粘贴不进来，拖进来的什么都不改；不向第三方发请求，没有上传', async ({ page }) => {
    const target = await startTargetServer()
    const uploads: string[] = []
    page.on('request', (request) => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/assets')
        uploads.push(request.url())
    })
    try {
      const s = await docScene('dro-paste')
      const watched = watch(page, s.documentId)
      await openAsViewer(page, s)
      const opened = await docSnapshot(page)
      const rich = richTransfer(target.origin)
      for (const [name, transfer] of [['网页内容', rich], ['纯文字', { text: rich.text }], ['图片文件', { imageFile: true }]] as const) {
        await test.step(`粘贴${name}`, async () => {
          await focusDoc(page)
          await setDocSelection(page, DOC_SAMPLE_TEXT.body, 2)
          const mark = await docCommandMark(page)
          await pasteIntoDoc(page, transfer)
          // SDK 在发出粘贴的命令之前按权限拒绝（同步）：之后按右方向键，等光标移动执行完，再核对没有粘贴的命令
          const flush = await docCommandMark(page)
          await page.keyboard.press('ArrowRight')
          await waitForDocCommand(page, flush, { phase: 'executed', id: 'doc.operation.move-cursor' })
          expect((await docCommands(page, mark)).map(command => command.id)).not.toContain('doc.command.inner-paste')
          await expectDocUnchanged(page, opened, mark, `粘贴${name}：`)
        })
      }
      for (const where of ['canvas', 'input'] as const) {
        for (const [name, transfer] of [['网页内容', rich], ['纯文字', { text: rich.text }], ['图片文件', { imageFile: true }]] as const) {
          await test.step(`拖进${name}（${where === 'canvas' ? '画布' : '输入框'}）`, async () => {
            await focusDoc(page)
            const mark = await docCommandMark(page)
            await dropOntoDoc(page, where, transfer)
            const flush = await docCommandMark(page)
            await page.keyboard.press('ArrowRight')
            await waitForDocCommand(page, flush, { phase: 'executed', id: 'doc.operation.move-cursor' })
            await expectDocUnchanged(page, opened, mark, `拖进${name}：`)
          })
        }
      }
      expect(target.requests(), '没有发往第三方的请求').toEqual([])
      expect(uploads, '没有上传').toEqual([])
      expect(watched.saves).toEqual([])
      expect(watched.pageErrors).toEqual([])
    }
    finally {
      await target.close()
    }
  })

  test('进入再退出编辑：编辑器以只读重建，交互屏障一撤掉正文就已排好，内容与打开时一致，滚动位置与选区恢复，对象权限的资源仍为空；重建之后 8 个入口照样改不了', async ({ page, context, browserName }) => {
    await grantClipboard(context, browserName)
    const s = await docScene('dro-rebuild')
    const watched = watch(page, s.documentId)
    // 打开、进入、退出都先只等到交互屏障撤掉（ready），这时正文就该已排好（UR-044：原来要等容器下一次变尺寸，Chromium 上空白约 1 秒）
    await loginThroughApi(page, s.author)
    await openReader(page, s.documentId, 'ready')
    expect(await docViewportReady(page), '打开、交互屏障撤掉时正文已排好').toBe(true)
    await waitForEditor(page, 'steady')
    await expect(enterEditButton(page)).toBeVisible()
    const opened = await docSnapshot(page)
    const placed = await placeView(page)
    await enterEditing(page, 'ready')
    expect(await docViewportReady(page), '进入编辑、交互屏障撤掉时正文已排好').toBe(true)
    await waitForEditor(page, 'steady')
    expectSameView(await docViewState(page), placed, '进入编辑之后')
    expect(docContentOf(await docSnapshot(page)), '进入编辑之后的内容与阅读时相同').toEqual(docContentOf(opened))
    expect(permissionResource(await docSnapshot(page))).toBe('[]')
    await exitEditing(page, 'ready')
    expect(await docViewportReady(page), '退出编辑、交互屏障撤掉时正文已排好').toBe(true)
    await waitForEditor(page, 'steady')
    expectSameView(await docViewState(page), placed, '退出编辑之后')
    const rebuilt = await docSnapshot(page)
    expect(docContentOf(rebuilt), '退出编辑之后的内容与打开时相同').toEqual(docContentOf(opened))
    expect(permissionResource(rebuilt)).toBe('[]')
    // 重建之后的只读编辑器同样装上了守卫：从就绪到 steady 没有改文档的尝试，8 个入口改不了
    expect(await docChangeAttempts(page, 0, docUnitIdOf(rebuilt))).toEqual([])
    await expectDocEntriesUnchanged(page, DOC_ENTRIES, rebuilt)
    expect(watched.saves, '没有改动，进入与退出编辑都不保存').toEqual([])
    expect(watched.pageErrors).toEqual([])
  })

  test('退出编辑的过程中（交互屏障挂着、释放编辑权的请求在途），焦点仍在正文：退格、Delete、回车与 `/` 都不改正文，平台的 `/` 菜单不出现；以只读重建之后与退出之前一致（M6-P3 S3 独立审查 I-1）', async ({ page }) => {
    const s = await docScene('dro-exit-keys')
    const watched = watch(page, s.documentId)
    await loginThroughApi(page, s.author)
    await openAndEnterEditing(page, s.documentId, 'steady')
    await focusDoc(page)
    await setDocSelection(page, DOC_SAMPLE_TEXT.right, 2)
    const before = await docSnapshot(page)
    const release = await holdLeaseRelease(page, s.documentId)
    try {
      // 不经指针开始退出：焦点留在正文的隐藏输入框（WebKit 上点按钮不移走焦点；空闲释放、被接管时没有点击）
      await startExitInPlace(page)
      await expect(editorSurface(page), '退出已经开始：交互屏障挂着').toHaveAttribute('data-editor-state', 'loading')
      await expect.poll(release.seen, { message: '没有修改：已经捕获，释放编辑权的请求在途（被扣住）' }).toBe(true)
      expect(await page.evaluate(() => document.activeElement?.id), '焦点仍在正文的隐藏输入框').toBe(`__editor_${docUnitIdOf(before)}`)
      // SDK 的快捷键（退格、Delete、回车）与输入策略（`/`）在窗口的捕获阶段监听：屏障要排在它们前面才挡得住
      for (const key of ['Backspace', 'Delete', 'Enter', '/']) {
        await page.keyboard.press(key)
        await nextFrames(page)
        expect(docContentOf(await docSnapshot(page)), `退出的过程中按 ${key} 不改正文`).toEqual(docContentOf(before))
      }
      await expect(page.locator('[data-nerve-slash-menu="menu"]'), '平台的 `/` 菜单不出现').toBeHidden()
    }
    finally {
      release.letGo()
    }
    await waitForEditorAccess(page, 'read')
    expect(docContentOf(await docSnapshot(page)), '以只读重建之后与退出之前一致').toEqual(docContentOf(before))
    expect(watched.saves, '没有修改，退出不保存').toEqual([])
    expect(watched.pageErrors).toEqual([])
  })

  test('长文档：选区与滚动位置在文末附近（几十屏之外），进入、退出编辑重建之后都恢复（doc@1 同步排完全文；守着以后启用排版 Worker 的情形，S11 审查 B 的推测）', async ({ page }) => {
    const s = await docScene('dro-long', docLongSampleFor)
    const watched = watch(page, s.documentId)
    await loginThroughApi(page, s.author)
    await openReader(page, s.documentId, 'steady')
    await expect(enterEditButton(page)).toBeVisible()
    const placed = await placeView(page, longDocText(LONG_DOC_TARGET_PARAGRAPH))
    await enterEditing(page, 'ready')
    await waitForEditor(page, 'steady')
    expectSameView(await docViewState(page), placed, '进入编辑之后')
    await exitEditing(page, 'ready')
    await waitForEditor(page, 'steady')
    expectSameView(await docViewState(page), placed, '退出编辑之后')
    expect(watched.saves, '没有改动，进入与退出编辑都不保存').toEqual([])
    expect(watched.pageErrors).toEqual([])
  })
})

// ---- 只读时逐个按遍 SDK 注册的全部快捷键（同表格的 read-only-shortcuts.spec.ts；通用部分在 support/shortcut-sweep.ts）----

/** 查找面板（按可访问的名称）：查找是阅读，只读时照常 */
const FIND_DIALOG = '查找'
/** 替换面板里的输入框与按钮：替换面板与查找面板是同一个对话框、同样叫“查找”，放行查找面板时另核对里面没有这些（同表格的 M2-P6 复验 N2） */
const REPLACE_CONTROLS = ['输入替换内容', '替换', '替换全部']
/** 允许打开的侧栏（按标题）：快捷键面板只列出快捷键与说明，不能从那里执行 */
const ALLOWED_SIDEBARS = ['快捷键面板']

/**
 * 浮在文字文档之上的只有允许的：查找面板（里面没有替换）、快捷键面板；没有菜单与列表，界面部件没有多出来的；
 * 消息里没有提“保护”的（SDK 的原文）。文字文档的 SDK 拒绝时弹出的是消息，不是对话框
 */
function expectOnlyAllowed(now: Surfaces, keys: string, baseParts: readonly string[]): void {
  expect(now.dialogs.filter(dialog => dialog.name !== FIND_DIALOG).map(({ name, text }) => ({ name, text })), `${keys}：不应该弹出这些对话框`).toEqual([])
  const replaceControls = now.dialogs.flatMap(dialog => dialog.controls.filter(control => REPLACE_CONTROLS.includes(control)))
  expect(replaceControls, `${keys}：查找面板里不应该有替换的输入框与按钮`).toEqual([])
  expect(now.menus, `${keys}：不应该弹出菜单或列表`).toEqual([])
  expect([now.sidebar].filter(title => title !== null && !ALLOWED_SIDEBARS.includes(title)), `${keys}：不应该打开这个侧栏`).toEqual([])
  expect(now.parts.filter(part => !baseParts.includes(part)), `${keys}：不应该出现新的界面部件`).toEqual([])
  expect(now.toasts.filter(toast => DOC_PROTECTION_WORDING.test(toast)), `${keys}：提示不应该提“保护”`).toEqual([])
}

/** 关掉允许出现的：查找面板、快捷键面板、能关的通知。返回关掉了什么（对话框的名称、“侧栏：标题”、“通知：文字”） */
async function closeAllowedSurfaces(page: Page, keys: string, baseParts: readonly string[]): Promise<string[]> {
  const now = await surfaces(page)
  expectOnlyAllowed(now, keys, baseParts)
  if (now.dialogs.some(dialog => dialog.name === FIND_DIALOG)) {
    const find = page.getByRole('dialog', { name: FIND_DIALOG })
    await find.getByRole('button', { name: 'Close' }).click()
    await expect(find).toBeHidden()
  }
  if (now.sidebar !== null) {
    await page.getByRole('button', { name: '关闭侧边栏' }).click()
    await expect.poll(async () => (await surfaces(page)).sidebar, { message: '等侧栏收起' }).toBeNull()
  }
  if (now.toasts.length > 0)
    await dismissNotifications(page)
  return [...now.dialogs.map(dialog => dialog.name), ...(now.sidebar === null ? [] : [`侧栏：${now.sidebar}`]), ...now.toasts.map(toast => `通知：${toast}`)]
}

/** 复位：键盘焦点回到 SDK 的输入框，光标放在正文段落里（同一处，每个组合都从这里按） */
async function resetCaret(page: Page): Promise<void> {
  await focusDoc(page)
  await setDocSelection(page, DOC_SAMPLE_TEXT.body, 2)
}

/** 按下之前：命令日志当前的最后一个序号（之后的命令都是这次按键带来的），清空按键的记录 */
async function markBeforePress(page: Page): Promise<number> {
  return page.evaluate(() => {
    const probe = window.__nerveDocProbe
    if (probe === undefined || window.__shortcutKeydowns === undefined)
      throw new Error('页面里没有文字文档的探针或按键的记录')
    window.__shortcutKeydowns.length = 0
    return probe.commands().at(-1)?.seq ?? 0
  })
}

/** 一个组合按下之后的记录（写进附件） */
interface ComboResult {
  readonly keys: string
  readonly ids: readonly string[]
  readonly mustDispatch: boolean
  readonly dispatched: string
  readonly attempted: readonly string[]
  readonly appeared: readonly string[]
  /** 复位时（下一个组合之前）关掉的 */
  readonly closedLater?: readonly string[]
}

/** 按遍快捷键的记录（写进附件）：按过的组合，开始之前复位时关掉的 */
interface SweepLog {
  readonly pressed: ComboResult[]
  readonly closedBeforeStart: string[]
}

/** 复位时关掉的（有的两帧之后才出现，同表格的第二次复验 G8）记在最后按的那个组合头上；还没按过时记进 closedBeforeStart */
function recordClosed(log: SweepLog, closed: readonly string[]): void {
  const last = log.pressed.at(-1)
  if (last === undefined) {
    log.closedBeforeStart.push(...closed)
    return
  }
  if (closed.length > 0)
    log.pressed[log.pressed.length - 1] = { ...last, closedLater: closed }
}

test.describe('US-M6-12 查看者打开文字文档，逐个按遍快捷键也改不了', { tag: '@test-build' }, () => {
  test('只读时逐个按遍 SDK 注册的全部快捷键：确实按到了 SDK、守卫取消的都被取消，内容不变、没有保存请求与页面错误，没有弹出编辑类的面板或对话框', async ({ page }) => {
    test.setTimeout(SHORTCUT_SWEEP_TIMEOUT)
    const s = await docScene('dro-keys')
    const watched = watch(page, s.documentId)
    await page.addInitScript(recordKeydowns, EDITOR_SURFACE)
    await openAsViewer(page, s)
    const openedSnapshot = await docSnapshot(page)
    const opened = docContentOf(openedSnapshot)
    const unitId = docUnitIdOf(openedSnapshot)
    const platform = await univerPlatform(page)
    const shortcuts = await docShortcuts(page)
    const policy = await docPolicy(page)
    // 守卫取消的命令：只读守卫另外取消的（打开替换、功能搜索）、撤销与重做，以及入口守卫的三张表（只读时都取消）
    const guarded = [...policy.readOnlyCommands, 'univer.command.undo', 'univer.command.redo', ...policy.unsupportedCommands, ...policy.editOnlyCommands]
    // 探针取到的是 SDK 的真实清单：只读守卫取消的、撤销与重做都绑着快捷键（SDK 改名或去掉它们时这里先失败，回头核对只读守卫的清单）
    expect(shortcuts.map(item => item.id)).toEqual(expect.arrayContaining([...policy.readOnlyCommands, 'univer.command.undo', 'univer.command.redo']))
    const { combos, skipped, unknown } = combosOf(shortcuts, platform, guarded)
    expect(unknown, '这些组合回归不知道怎么按：在 support/keyboard.ts 的键名表补上，不能少按').toEqual([])
    expectSkippedOnlyUnreachable(skipped, platform)
    const sentinel = sentinelOf(combos)

    await resetCaret(page)
    const baseParts = (await surfaces(page)).parts
    const log: SweepLog = { pressed: [], closedBeforeStart: [] }
    const press = async (combo: Combo): Promise<void> => {
      recordClosed(log, await closeAllowedSurfaces(page, `${log.pressed.at(-1)?.keys ?? '（开始之前）'} 之后（复位时）`, baseParts))
      await resetCaret(page)
      const mark = await markBeforePress(page)
      await page.keyboard.press(combo.keys)
      await nextFrames(page)
      const now = await surfaces(page)
      const observed: PressObservation = {
        keydowns: await page.evaluate(() => [...window.__shortcutKeydowns ?? []]),
        commands: await docCommands(page, mark),
      }
      const dispatched = observed.commands.find(command => command.phase === 'before' && combo.ids.includes(command.id))
      expectOnlyAllowed(now, combo.keys, baseParts)
      expect(docContentOf(await docSnapshot(page)), `${combo.keys}：内存里的内容与打开时相同`).toEqual(opened)
      expect(await docChanges(page, mark, unitId), `${combo.keys}：没有改动文档的 mutation 执行`).toEqual([])
      expect(watched.saves, `${combo.keys}：没有保存请求`).toEqual([])
      expect(watched.pageErrors, `${combo.keys}：没有页面错误`).toEqual([])
      expectDispatched(combo, platform, observed, dispatched, guarded)
      log.pressed.push({
        keys: combo.keys,
        ids: combo.ids,
        mustDispatch: combo.mustDispatch,
        dispatched: attemptOf(dispatched),
        attempted: observed.commands.filter(command => command.phase === 'before').map(attemptOf),
        appeared: [...now.dialogs.map(dialog => dialog.name), ...(now.sidebar === null ? [] : [`侧栏：${now.sidebar}`]), ...now.toasts.map(toast => `通知：${toast}`)],
      })
    }

    for (const combo of combos)
      await test.step(`${combo.keys}：${combo.ids.join('、')}`, async () => press(combo))

    await test.step(`哨兵：扫完之后再按 ${sentinel.keys}，SDK 仍在派发`, async () => press(sentinel))

    recordClosed(log, await closeAllowedSurfaces(page, `${sentinel.keys} 之后（结束时）`, baseParts))
    await expectDocUnchanged(page, openedSnapshot, 0, '（结束）')
    const dispatchedCount = log.pressed.slice(0, combos.length).filter(result => result.dispatched !== attemptOf(undefined)).length
    test.info().annotations.push({ type: '快捷键的覆盖', description: `${shortcuts.length} 项、${combos.length + skipped.length} 种组合：按了 ${combos.length} 种，派发到命令的 ${dispatchedCount} 种，不按的 ${skipped.length} 种；哨兵 ${sentinel.keys}` })
    await test.info().attach('快捷键的覆盖', { body: JSON.stringify({ platform, shortcuts: shortcuts.length, skipped, closedBeforeStart: log.closedBeforeStart, results: log.pressed }, null, 2), contentType: 'application/json' })
  })
})
