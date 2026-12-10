// 文字文档的页面自检（M6-P2 S10 spec §3，P2 设计 §3.11）：在 Playwright 驱动不了的真实 Safari 里复核文字文档。
// 编辑器页在测试构建、地址带 selftest=<场景> 时，文字文档的挂接（features/doc-editor/selftest-hook.ts）到 steady 之后动态引入这里：
// 用文字文档的探针（./doc-probe.ts 装在 window.__nerveDocProbe 上）执行编译进测试构建的检查，跑完把结果（./selftest-report.ts）带到地址里的 next。
// 四个场景（spec §3.1–3.4）：
// - doc-read-only（查看者，阅读）：页头只能查看、没有功能区与右键菜单；M0 的 8 个入口按 read 的预期（与 E2E 共用 ./doc-read-only-entries.ts），
//   SDK 拒绝时的提示是只读的说法、不提保护；撤销、重做的快捷键被取消；内存与服务器上的内容都不变；
// - doc-format（作者，编辑）：每种入口各设一项格式（./doc-selftest-edits.ts 的五项），每项之后撤销、重做；点“保存”存上，最后退出编辑交还编辑权
//   （下一步 doc-enter-exit 打开同一份文档；macOS WebKit 卸载页面时 keepalive 的释放送不到，S9 / DEF-095，所以不靠关掉页面来释放）；
// - doc-enter-exit（作者，阅读，与 doc-format 共用文档）：重新打开时五项格式都在；点“编辑”、打字、点“退出编辑”（先保存），两次切换的耗时记下；
//   回到阅读之后 8 个入口、撤销重做、功能区与右键菜单再核对一遍；
// - doc-composition（作者，编辑，自动保存照常）：组字中 SDK 把拼音写进正文、变更检测认出修改，但自动保存不捕获；选定之后过了捕获的静默才捕获，
//   上传存上，服务器上的正文在落笔处是选定的字、没有拼音残留。
// 共用的规矩同表格的自检（./selftest.ts）：合成的指针、按键与输入事件（./selftest-dom.ts、./doc-selftest-input.ts）；等确定的信号（命令执行完、
// 被取消、被拒绝，选区移过去，菜单出现），不用固定时长；每项有时限，场景有总时限，页面中途被隐藏时余下的不做——都照样把结果交回。
// 一次运行的共用部分在 ./selftest-session.ts，开始与交回在 ./selftest-run.ts。SDK 拦下操作时弹出的是消息（sonner 的 toast），不是对话框：
// 同一个目标 3 秒内只弹一次（ui 1.0.1 的 ErrorController），所以只在第一次拒绝之后核对说法（同 E2E 的 read-only.spec.ts），不用点“确定”。
// 只引用文字文档与共用的部分，不连带表格的包（tools/src/lint/doc-editor-closure.test.ts 核对）
import type { DocEditorProbe } from './doc-probe.ts'
import type { DocEntryOutcome, DocEntryScope } from './doc-read-only-entries.ts'
import type { DocFormatEdit, DocSelftestBody } from './doc-selftest-edits.ts'
import type { ToastWatch } from './doc-selftest-input.ts'
import type { AutosaveSetup } from './selftest-autosave.ts'
import type { DocSelftestScenario, SelftestCheck, SelftestReport, SelftestTiming } from './selftest-report.ts'
import type { SelftestPageHost, SelftestRun } from './selftest-session.ts'
import type { SwitchTimingRecorder } from './switch-timing.ts'
import { canonicalJson, contentOf, documentChangeAttemptsIn, documentChangesIn, sameContent } from './content-compare.ts'
import { DOC_FACADE_ENTRIES, DOC_PROTECTION_WORDING, DOC_READ_ONLY_TEXT, DOC_UI_OUTCOMES, DOC_UI_SPOTS } from './doc-read-only-entries.ts'
import { DOC_COMPOSITION, DOC_ENTER_EXIT_TYPING, DOC_FORMAT_EDITS, docFormatProblem, docFormatProblems, insertedBefore, uniqueOffset } from './doc-selftest-edits.ts'
import { compositionCommitEvents, compositionStartEvents, compositionStepEvents, dispatchInputSteps, DOC_KEYS, docCanvas, docInputOf, pasteText, ribbonItem, ribbonSplitMain, typeText, watchToasts } from './doc-selftest-input.ts'
import { compositionOrderOf } from './ime-records.ts'
import { autosaveControl, capturesIn, holdTimedAutosave, prepareAutosave, triggerText, untilUploaded } from './selftest-autosave.ts'
import { byExactText, byRole, centerOf, clickAt, isShown, isVisible, nextFrames, pointerDownAt, pressKeys, rightClickAt, waitFor } from './selftest-dom.ts'
import { isDocSelftestScenario } from './selftest-report.ts'
import { deliverReport, hiddenFailure, notReadyProblem, selftestReportOf, selftestRunOf, selftestTarget, watchHidden } from './selftest-run.ts'
import { check, CHECK_TIMEOUT_MS, chromeButton, describe, describeCommand, describeView, fail, fetchServerContent, fetchServerDocument, has, hitTarget, lastSeq, SCENARIO_BUDGET_MS, seenSince, SIGNAL_TIMEOUT_MS, SWITCH_TIMEOUT_MS, switchBy } from './selftest-session.ts'
import { DOC_SWITCH_TIMING_OPTIONS, installSwitchTiming } from './switch-timing.ts'

export type { SelftestPageHost } from './selftest-session.ts'

/** 文字文档的一次自检：当前编辑器的探针、打开时的快照与弹出的消息 */
export interface DocSession extends SelftestRun {
  /** 当前的编辑器（探针）：进入、退出编辑之后换上新的那一个（adoptDocEditor） */
  probe: DocEditorProbe
  unitId: string
  /** 比较的基准：打开时（自检开始时）的内存快照；doc-enter-exit 退出编辑之后换成那时的 */
  opened: string
  /** 服务器上的修订号：编辑的场景在开始时、doc-enter-exit 在重新打开时读下（之后保存一次应当多 1） */
  openedRevision?: number
  /** 自检开始之后 SDK 弹出的消息 */
  readonly toasts: ToastWatch
}

/** 正文右键菜单的宿主（ui 的 DesktopContextMenu 登记的 hostId）：只读档案（contextMenu: false）不挂，能编辑时挂上 */
const DOC_CONTEXT_MENU_HOST = 'desktop-context-menu'

/** 光标左上角往下几像素：落在这一行的文字上（行高总比它大；同 E2E 的 support/doc-format.ts 的 LINE_INSET） */
const LINE_INSET = 6

/** 一项格式（设、撤销、重做，侧栏那一项另有打开、重建与关上）最多用多久：里面最多等六七个信号 */
const FORMAT_CHECK_MS = 30_000

/** 点“保存”之后等上传存上最多多久（服务器确认；Playwright 的三个浏览器里一秒以内） */
const SAVE_UPLOAD_MS = 20_000

/** 组字：每一步之间停多久（同表格的 composition） */
const COMPOSITION_STEP_MS = 80

/** 拼音写进正文之后再组字多久才选定：比捕获的静默（1 秒）长，不认组字的规则这时就会在组字中捕获（变异验证）；整段组字仍在捕获的上限（3 秒）之内 */
const COMPOSITION_HOLD_EXTRA_MS = 300

/** 调度记下组合结束的时刻与这里记下的差一点（同一个同步段的前后）：比较时留出的余量（同表格） */
const COMPOSITION_TOLERANCE_MS = 20

/** 选定之后等自动保存上传存上最多多久（静默 1 秒之后捕获，上传的静默 2 秒） */
const COMPOSITION_UPLOAD_MS = 20_000

/** 停 ms 毫秒（组字的每一步之间与组字停住的那一段：模拟按键的间隔，不是等信号） */
async function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

// ---- 探针与正文 ----

/** Facade 入口拿到的：Facade 与这份文档（真实的 Facade 当作入口清单的声明） */
function scopeOf(session: DocSession): DocEntryScope {
  return { api: session.probe.univerAPI, document: session.probe.document } as unknown as DocEntryScope
}

/** 快照的正文 */
function bodyOf(snapshotText: string): DocSelftestBody {
  return (JSON.parse(snapshotText) as { readonly body?: DocSelftestBody }).body ?? { dataStream: '' }
}

/** 两个对象里取值不同的键 */
function changedKeys(before: Readonly<Record<string, unknown>>, after: Readonly<Record<string, unknown>>): string[] {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(key => canonicalJson(before[key]) !== canonicalJson(after[key]))
}

/** 内容与 baseline 不同的部分（给不通过时的说明）：顶层的键，正文另按它的键 */
function docDifferences(baseline: string, current: string): string {
  const before = contentOf(baseline, 'doc@1') as Readonly<Record<string, unknown>>
  const after = contentOf(current, 'doc@1') as Readonly<Record<string, unknown>>
  const body = changedKeys((before.body ?? {}) as Readonly<Record<string, unknown>>, (after.body ?? {}) as Readonly<Record<string, unknown>>)
  return `${changedKeys(before, after).join('、')}${body.length > 0 ? `（正文的 ${body.join('、')}）` : ''}`
}

/** mark 之后内存里的内容与打开时相同，也没有改动文档的 mutation 执行 */
function expectUnchanged(session: DocSession, mark: number): void {
  const current = session.probe.snapshot()
  if (!sameContent(current, session.opened, 'doc@1'))
    fail(`内存里的内容与打开时不同：${docDifferences(session.opened, current)}`)
  const changes = documentChangesIn(session.probe.commands(mark), session.unitId, 'doc@1')
  if (changes.length > 0)
    fail(`有改动文档的 mutation 执行：${changes.map(command => command.id).join('、')}`)
}

/** 切换之后换上新的编辑器：探针随编辑器重建（旧的销毁时撤掉，新的就绪时装上） */
function adoptDocEditor(session: DocSession, previous: DocEditorProbe): void {
  const probe = window.__nerveDocProbe
  if (probe === undefined || probe === previous)
    fail('页面里没有换上新的编辑器的探针')
  session.probe = probe
  session.unitId = probe.document.getId()
}

/** 点页头里的按钮切换（./selftest-session.ts 的 switchBy），换上新的编辑器的探针 */
async function switchDocBy(session: DocSession, timing: SwitchTimingRecorder, button: string, direction: 'enter' | 'exit'): Promise<string> {
  const previous = session.probe
  return switchBy(session, timing, button, direction, () => adoptDocEditor(session, previous))
}

// ---- 正文上的操作 ----

/** 焦点现在在哪里（给不通过时的说明） */
function describeFocus(): string {
  const active = document.activeElement
  return active === null || active === document.body ? '页面上' : `${active.tagName.toLowerCase()}${active.id === '' ? '' : `#${active.id}`}`
}

/**
 * 让 SDK 的输入框拿到键盘焦点（同 E2E 的 support/doc-probe.ts 的 focusDoc）：已经在它上面时不动；否则点画布的水平中间、顶部往下 120 像素
 * （样本的标题一带，SDK 把光标放到最近的文字上；之后另经 Facade 放光标）。交回输入框：按键、打字与粘贴都派发在它上面
 */
async function focusDoc(session: DocSession): Promise<HTMLElement> {
  const input = (): HTMLElement | null => docInputOf(session.host.surface, session.unitId)
  const focused = (): boolean => input() !== null && document.activeElement === input()
  if (!focused()) {
    const canvas = docCanvas(session.host.surface)
    if (canvas === null)
      fail('找不到文字文档的画布')
    const box = canvas.getBoundingClientRect()
    const point = { x: box.left + box.width / 2, y: box.top + Math.min(120, box.height / 2) }
    clickAt(await hitTarget(point, session.host.surface), point.x, point.y)
    if (!await waitFor(focused, SIGNAL_TIMEOUT_MS))
      fail(`点了正文，SDK 的输入框没有拿到焦点（焦点在${describeFocus()}）`)
  }
  const found = input()
  if (found === null)
    fail('SDK 的输入框不在编辑器的容器里')
  return found
}

/** 经 Facade 设选区：text（在正文里只出现一次）往后 from 到 to 个字（相同时是光标），等屏幕上的选区就是它。交回 text 的起点 */
async function select(session: DocSession, text: string, from: number, to = from): Promise<number> {
  const at = uniqueOffset(bodyOf(session.probe.snapshot()).dataStream, text)
  if (at === undefined)
    fail(`正文里没有“${text}”，或者不止一处`)
  scopeOf(session).document.setSelection(at + from, at + to)
  const selected = (): boolean => {
    const selection = session.probe.viewState()?.selection
    return selection?.start === at + from && selection.end === at + to
  }
  if (!await waitFor(selected, SIGNAL_TIMEOUT_MS))
    fail(`设了选区（“${text}”的第 ${from} 到 ${to} 个字），屏幕上的选区是 ${JSON.stringify(session.probe.viewState()?.selection ?? null)}`)
  return at
}

/** SDK 隐藏输入框的位置（它的容器挪到光标的左上角，docs-ui 的 _updateInputPosition）："x,y"；读不到时 undefined */
function inputCorner(session: DocSession): string | undefined {
  const box = docInputOf(session.host.surface, session.unitId)?.parentElement?.getBoundingClientRect()
  return box === undefined ? undefined : `${box.left},${box.top}`
}

/**
 * text 的第 offset 个字之前的光标位置（视口坐标，光标的左上角；同 E2E 的 support/doc-format.ts 的 caretPoint）：经 Facade 放光标，
 * 等 SDK 把隐藏的输入框挪过去（隔两帧读两次相同才算挪好）
 */
async function caretPoint(session: DocSession, text: string, offset: number): Promise<{ readonly x: number, readonly y: number }> {
  await select(session, text, offset)
  const deadline = performance.now() + SIGNAL_TIMEOUT_MS
  let last: string | undefined
  let settled: string | undefined
  while (settled === undefined) {
    await nextFrames()
    const current = inputCorner(session)
    if (current !== undefined && current === last)
      settled = current
    else if (performance.now() > deadline)
      fail(`SDK 没有把输入框挪到“${text}”的第 ${offset} 个字之前（最后读到 ${current ?? '没有'}）`)
    last = current
  }
  const [x = Number.NaN, y = Number.NaN] = settled.split(',').map(Number)
  return { x, y }
}

/** 右键正文里 text 的第 offset 个字（光标所在的那一行的文字上） */
async function rightClickText(session: DocSession, text: string, offset: number): Promise<void> {
  const caret = await caretPoint(session, text, offset)
  const point = { x: caret.x + 1, y: caret.y + LINE_INSET }
  rightClickAt(await hitTarget(point, session.host.surface), point.x, point.y)
}

// ---- 信号 ----

/** SDK 在发出命令之前就拒绝时（refused），之后按一下右方向键作为确定的信号：光标移动是操作，阅读时照常执行（同 E2E） */
const FLUSH_OPERATION = 'doc.operation.move-cursor'

/** 等到 outcome 的信号，返回看到了什么 */
async function settle(session: DocSession, mark: number, outcome: DocEntryOutcome): Promise<string> {
  const { probe } = session
  if ('executed' in outcome) {
    if (!await waitFor(() => has(probe, mark, 'executed', outcome.executed), SIGNAL_TIMEOUT_MS))
      fail(`没有等到 ${outcome.executed} 执行完；${seenSince(probe, mark)}`)
    return `执行完 ${outcome.executed}`
  }
  if ('canceled' in outcome) {
    if (!await waitFor(() => has(probe, mark, 'before', outcome.canceled, true), SIGNAL_TIMEOUT_MS))
      fail(`没有等到 ${outcome.canceled} 被取消；${seenSince(probe, mark)}`)
    return `取消了 ${outcome.canceled}`
  }
  if ('denied' in outcome) {
    // SDK 的文档权限在执行前的监听里拒绝：探针记下执行前的那一条时，拒绝已经同步发生，之后不会有执行完的
    if (!await waitFor(() => has(probe, mark, 'before', outcome.denied, false), SIGNAL_TIMEOUT_MS))
      fail(`没有等到 ${outcome.denied} 被尝试；${seenSince(probe, mark)}`)
    if (has(probe, mark, 'executed', outcome.denied))
      fail(`${outcome.denied} 执行了`)
    return `SDK 的文档权限拒绝了 ${outcome.denied}`
  }
  const flush = lastSeq(probe)
  pressKeys(await focusDoc(session), DOC_KEYS.arrowRight)
  if (!await waitFor(() => has(probe, flush, 'executed', FLUSH_OPERATION), SIGNAL_TIMEOUT_MS))
    fail(`按右方向键之后 ${FLUSH_OPERATION} 没有执行完；${seenSince(probe, flush)}`)
  if (probe.commands(mark).some(command => command.id === outcome.refused))
    fail(`${outcome.refused} 发出来了（应当在发出之前就被拒绝）；${seenSince(probe, mark)}`)
  return `SDK 在发出 ${outcome.refused} 之前就拒绝了（之后按右方向键，光标移动执行完）`
}

// ---- 页头、功能区与右键菜单 ----

async function checkHeader(session: DocSession): Promise<boolean> {
  return check(session, 'page.read-only', async () => {
    if (session.host.page.readOnly !== true)
      fail(`页面按${session.host.page.readOnly === false ? '可编辑' : '没有就绪'}打开`)
    const notice = byExactText('只能查看', session.host.chrome).some(isVisible)
    const save = byRole('button', { name: '保存', root: session.host.chrome }).some(isVisible)
    if (!notice || save)
      fail(`页头：${notice ? '有' : '没有'}"只能查看"，${save ? '有' : '没有'}保存按钮`)
    return '页头只能查看，没有保存按钮'
  })
}

/** 功能区、工具栏与带 data-u-command 的元素：能编辑时都在，只读时都没有 */
async function checkChrome(session: DocSession, present: boolean): Promise<void> {
  await check(session, present ? 'chrome.toolbar.present' : 'chrome.toolbar.absent', async () => {
    const verdict = (name: string, count: number): string | undefined => (count > 0) === present ? undefined : `${name}${count > 0 ? `有 ${count} 个` : '没有'}`
    const problems = [
      verdict('功能区的"开始"标签页', byRole('tab', { name: '开始' }).filter(isVisible).length),
      verdict('工具栏', byRole('toolbar').filter(isVisible).length),
      verdict('工具栏的命令（data-u-command）', [...document.querySelectorAll('[data-u-command]')].filter(isVisible).length),
    ].filter(problem => problem !== undefined)
    if (problems.length > 0)
      fail(problems.join('；'))
    return present ? '功能区、工具栏与命令都在' : '没有功能区、工具栏与命令'
  })
}

/** SDK 挂没挂上正文的右键菜单（探针读右键菜单宿主服务的登记）：只读时以这个结构上的判定为准，能编辑时等到它登记 */
async function checkContextMenuMounted(session: DocSession, present: boolean): Promise<void> {
  await check(session, present ? 'context-menu.mounted' : 'context-menu.unmounted', async () => {
    const mounted = (): boolean => session.probe.contextMenus().includes(DOC_CONTEXT_MENU_HOST)
    if (present)
      await waitFor(mounted, SIGNAL_TIMEOUT_MS)
    if (mounted() !== present)
      fail(`SDK ${mounted() ? '挂着' : '没有挂上'}正文的右键菜单（挂着的：${session.probe.contextMenus().join('、') || '没有'}）`)
    return present ? 'SDK 挂着正文的右键菜单' : 'SDK 没有挂上正文的右键菜单（只读档案 contextMenu: false）'
  })
}

/**
 * 只读时右键正文：先把选区放到别处，右键落在选区之外、光标随之移过去，这就是"右键已经处理"的信号；之后页面上没有右键菜单
 * （"段落设置"那一项）
 */
async function checkNoContextMenu(session: DocSession): Promise<void> {
  await check(session, 'context-menu.absent', async () => {
    const target = DOC_UI_SPOTS.typing
    const at = uniqueOffset(bodyOf(session.probe.snapshot()).dataStream, target) ?? -1
    // 光标的位置先量好（量的时候光标在那里），再把选区放到别处，然后右键
    const caret = await caretPoint(session, target, 1)
    await select(session, DOC_UI_SPOTS.bold, 0, 2)
    const point = { x: caret.x + 1, y: caret.y + LINE_INSET }
    rightClickAt(await hitTarget(point, session.host.surface), point.x, point.y)
    const moved = (): boolean => {
      const selection = session.probe.viewState()?.selection
      return selection !== undefined && selection.start >= at && selection.start <= at + target.length
    }
    if (!await waitFor(moved, SIGNAL_TIMEOUT_MS))
      fail(`右键“${target}”之后选区没有移过去（${JSON.stringify(session.probe.viewState()?.selection ?? null)}）`)
    await nextFrames()
    if (byExactText('段落设置').some(isShown))
      fail('页面上有正文的右键菜单（"段落设置"）')
    return `右键“${target}”之后光标移过去，页面上没有右键菜单`
  })
}

// ---- 只读的入口 ----

/** 粘贴的两个字：自检不经剪贴板，粘贴的就是复制那一处的前两个字（DOC_UI_SPOTS 的说明） */
const PASTED_TEXT = DOC_UI_SPOTS.copy.slice(0, 2)

/**
 * M0 的 8 个入口按 read 的预期（界面 4 个派发合成的事件，Facade 4 个直接调用），每项之后内容与打开时相同；第一项（打字）被拒之后
 * 核对弹出的提示是只读的说法、不提保护
 */
async function checkReadEntries(session: DocSession): Promise<void> {
  const { probe } = session
  const shown = session.toasts.texts().length
  await check(session, 'entry.typing', async () => {
    const input = await focusDoc(session)
    await select(session, DOC_UI_SPOTS.typing, 0)
    const mark = lastSeq(probe)
    const typed = typeText(input, '新文字')
    const seen = await settle(session, mark, DOC_UI_OUTCOMES.typing.read)
    expectUnchanged(session, mark)
    return `在“${DOC_UI_SPOTS.typing}”前面打字：${seen}${typed ? '' : '（beforeinput 被取消）'}`
  })
  await check(session, 'notice.wording', async () => {
    const texts = (): readonly string[] => session.toasts.texts().slice(shown)
    if (!await waitFor(() => texts().some(text => text.includes(DOC_READ_ONLY_TEXT)), SIGNAL_TIMEOUT_MS))
      fail(`没有弹出只读的提示（弹出的：${texts().join('、') || '没有'}）`)
    const protection = texts().filter(text => DOC_PROTECTION_WORDING.test(text))
    if (protection.length > 0)
      fail(`提示还在说保护："${protection.join('、')}"`)
    return `SDK 拒绝时弹出"${DOC_READ_ONLY_TEXT}"，不提保护`
  })
  await check(session, 'entry.delete', async () => {
    const input = await focusDoc(session)
    await select(session, DOC_UI_SPOTS.delete, 3)
    const mark = lastSeq(probe)
    pressKeys(input, DOC_KEYS.backspace)
    const seen = await settle(session, mark, DOC_UI_OUTCOMES.delete.read)
    expectUnchanged(session, mark)
    return `在“${DOC_UI_SPOTS.delete}”的第 3 个字后面按退格：${seen}`
  })
  await check(session, 'entry.paste', async () => {
    const input = await focusDoc(session)
    await select(session, DOC_UI_SPOTS.paste, 0)
    const mark = lastSeq(probe)
    if (!pasteText(input, PASTED_TEXT))
      fail('页面没有处理这次粘贴（没有取消浏览器的默认粘贴）：粘贴没有到 SDK')
    const seen = await settle(session, mark, DOC_UI_OUTCOMES.paste.read)
    expectUnchanged(session, mark)
    return `在“${DOC_UI_SPOTS.paste}”前面粘贴“${PASTED_TEXT}”：SDK 收到了粘贴，${seen}`
  })
  await check(session, 'entry.bold', async () => {
    const input = await focusDoc(session)
    await select(session, DOC_UI_SPOTS.bold, 0, 2)
    const mark = lastSeq(probe)
    pressKeys(input, DOC_KEYS.bold)
    const seen = await settle(session, mark, DOC_UI_OUTCOMES.bold.read)
    expectUnchanged(session, mark)
    return `选中“${DOC_UI_SPOTS.bold}”的前两个字按 Ctrl/Cmd+B：${seen}`
  })
  for (const entry of DOC_FACADE_ENTRIES) {
    await check(session, `facade.${entry.id}`, async () => {
      const mark = lastSeq(probe)
      let callError: string | undefined
      try {
        await entry.call(scopeOf(session))
      }
      catch (error) {
        // 被守卫取消的命令在调用方抛出取消的错误（取消之后仍去取结果的 Facade 方法也可能抛错），不是页面错误
        callError = describe(error)
      }
      const seen = await settle(session, mark, entry.read)
      if (callError !== undefined && !('canceled' in entry.read))
        fail(`${seen}，调用却出错：${callError}`)
      expectUnchanged(session, mark)
      return `${entry.name}：${seen}${callError === undefined ? '' : `；调用抛出 ${callError}`}`
    })
  }
}

/** 撤销、重做的快捷键（Ctrl/Cmd+Z、Ctrl/Cmd+Y）被只读守卫取消，不改内容 */
async function checkUndoRedoShortcuts(session: DocSession): Promise<void> {
  await check(session, 'shortcut.undo-redo', async () => {
    const { probe } = session
    const input = await focusDoc(session)
    const mark = lastSeq(probe)
    pressKeys(input, DOC_KEYS.undo)
    const undo = await settle(session, mark, { canceled: 'univer.command.undo' })
    const redoMark = lastSeq(probe)
    pressKeys(input, DOC_KEYS.redo)
    const redo = await settle(session, redoMark, { canceled: 'univer.command.redo' })
    for (const id of ['univer.command.undo', 'univer.command.redo']) {
      if (has(probe, mark, 'executed', id))
        fail(`${id} 执行了`)
    }
    expectUnchanged(session, mark)
    return `撤销：${undo}；重做：${redo}`
  })
}

/** 整个场景里弹出的消息都不提保护 */
async function checkNoProtectionWording(session: DocSession): Promise<void> {
  await check(session, 'notice.no-protection', async () => {
    const texts = session.toasts.texts()
    const protection = texts.filter(text => DOC_PROTECTION_WORDING.test(text))
    if (protection.length > 0)
      fail(`提示在说保护："${protection.join('、')}"`)
    return `弹出 ${texts.length} 条消息，都不提保护`
  })
}

/** 阅读时（查看者，或者作者退出编辑之后）的那一组：入口、撤销重做、功能区与右键菜单、提示、内容 */
async function checkReading(session: DocSession): Promise<void> {
  await checkChrome(session, false)
  await checkContextMenuMounted(session, false)
  await checkNoContextMenu(session)
  await checkReadEntries(session)
  await checkUndoRedoShortcuts(session)
  await checkNoProtectionWording(session)
  await check(session, 'content.final', async () => {
    expectUnchanged(session, 0)
    return '内存里的内容与打开时相同，没有改动文档的 mutation 执行'
  })
}

// ---- doc-read-only ----

async function readOnlyScenario(session: DocSession): Promise<void> {
  const { probe } = session
  await checkHeader(session)
  let stored: string | undefined
  await check(session, 'open.server-content', async () => {
    stored = await fetchServerContent(session.host.documentId)
    if (!sameContent(stored, session.opened, 'doc@1'))
      fail(`内存里的内容与服务器上的不同：${docDifferences(stored, session.opened)}`)
    return `内存里的内容与服务器上的相同（${stored.length} 字符）`
  })
  await check(session, 'open.no-change-attempts', async () => {
    // 探针在就绪时装上：从就绪到 steady，没有改动文档的 mutation 的尝试（被防火墙取消的也没有）
    const attempts = documentChangeAttemptsIn(probe.commands(), session.unitId, 'doc@1')
    if (attempts.length > 0)
      fail(`就绪之后有改动文档的 mutation 的尝试：${attempts.map(describeCommand).join('、')}`)
    return `就绪之后 ${probe.commands().length} 条命令，没有改动文档的 mutation 的尝试`
  })
  await checkReading(session)
  await check(session, 'server.unchanged', async () => {
    if (stored === undefined)
      fail('没有读到打开时服务器上的内容（open.server-content 没有做完）')
    if (await fetchServerContent(session.host.documentId) !== stored)
      fail('服务器上的内容变了')
    return '服务器上的内容不变'
  })
}

// ---- 编辑时才跑 ----

/** 编辑的场景：挂接没能进入编辑（被占用、不能编辑）时余下的没有意义。同一项里准备自动保存（./selftest-autosave.ts），读下服务器上的修订号 */
async function checkDocEditing(session: DocSession, autosave: AutosaveSetup): Promise<boolean> {
  return check(session, 'page.editing', async () => {
    if (session.host.page.readOnly !== false)
      fail('页面没有进入编辑（挂接进入编辑没有成功：被别人占用、没有编辑的权限？）')
    if (chromeButton(session, '保存') === undefined)
      fail('进入了编辑，页头没有保存按钮')
    const { revision } = await fetchServerDocument(session.host.documentId)
    session.openedRevision = revision
    return `编辑中，服务器上的修订号 ${revision}；${prepareAutosave(autosave)}`
  })
}

/** 修订号比开始时多 extra（给说明） */
async function expectRevision(session: DocSession, extra: number, when: string): Promise<number> {
  const { revision } = await fetchServerDocument(session.host.documentId)
  const opened = session.openedRevision
  if (opened === undefined)
    fail('开始时没有读到服务器上的修订号')
  if (revision !== opened + extra)
    fail(`${when}服务器上的修订号是 ${revision}（开始时 ${opened}，应当是 ${opened + extra}）`)
  return revision
}

// ---- doc-format ----

/** 功能区上看得见的一项；没有时不通过 */
function ribbon(id: string): HTMLElement {
  const item = ribbonItem(id)
  if (item === undefined)
    fail(`功能区上没有看得见的 ${id}`)
  return item
}

/** 段落设置侧栏里标签是 label 的那一格（标签与单位在一个元素里，例如"左边距(px)"）；侧栏没开时 undefined */
function sidebarLabel(label: string): HTMLElement | undefined {
  return byExactText(label).find(isShown)
}

/**
 * 右键菜单的"段落设置"打开侧栏，标签是 field 的数字框填 value（同 Playwright 的 fill：先聚焦，经原型上的 setter 改值——React 才认得出值变了——
 * 再派发 input）
 */
async function fillParagraphSetting(session: DocSession, edit: DocFormatEdit, field: string, value: string): Promise<void> {
  await rightClickText(session, edit.target, edit.select.from)
  const item = (): HTMLElement | undefined => byExactText('段落设置').find(isShown)
  if (!await waitFor(() => item() !== undefined, SIGNAL_TIMEOUT_MS))
    fail('右键正文，右键菜单里没有“段落设置”')
  item()?.click()
  if (!await waitFor(() => sidebarLabel(field) !== undefined, SIGNAL_TIMEOUT_MS))
    fail(`点了“段落设置”，侧栏里没有“${field}”`)
  const input = sidebarLabel(field)?.parentElement?.querySelector('input')
  if (input === null || input === undefined)
    fail(`侧栏的“${field}”那一行没有输入框`)
  input.focus()
  Reflect.set(HTMLInputElement.prototype, 'value', value, input)
  input.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: value }))
}

/** 按入口设这一项格式（选区已经放好） */
async function applyFormat(session: DocSession, edit: DocFormatEdit): Promise<void> {
  const { entry } = edit
  switch (entry.kind) {
    case 'ribbon-button':
      ribbon(entry.item).click()
      return
    case 'ribbon-split-button': {
      const main = ribbonSplitMain(ribbon(entry.item))
      if (main === undefined)
        fail(`${entry.item} 没有主按钮`)
      main.click()
      return
    }
    case 'ribbon-dropdown': {
      const trigger = ribbon(entry.item)
      const point = centerOf(trigger)
      pointerDownAt(trigger, point.x, point.y)
      const option = (): HTMLElement | undefined => byRole('menuitem', { name: entry.option }).find(isShown)
      if (!await waitFor(() => option() !== undefined, SIGNAL_TIMEOUT_MS))
        fail(`点开 ${entry.item} 的下拉，里面没有“${entry.option}”`)
      option()?.click()
      return
    }
    case 'shortcut':
      pressKeys(await focusDoc(session), { key: entry.key, code: entry.code, keyCode: entry.keyCode, primary: true })
      return
    case 'paragraph-setting':
      await fillParagraphSetting(session, edit, entry.field, entry.value)
  }
}

/** 撤销或重做：点功能区的按钮，或者按快捷键（先让正文拿到焦点：下拉关上之后焦点回到它的按钮上）；等它执行完 */
async function undoOrRedo(session: DocSession, how: DocFormatEdit['undoRedo'], which: 'undo' | 'redo'): Promise<void> {
  const id = which === 'undo' ? 'univer.command.undo' : 'univer.command.redo'
  const mark = lastSeq(session.probe)
  if (how === 'ribbon')
    ribbon(id).click()
  else
    pressKeys(await focusDoc(session), DOC_KEYS[which])
  if (!await waitFor(() => has(session.probe, mark, 'executed', id), SIGNAL_TIMEOUT_MS))
    fail(`${how === 'ribbon' ? '点功能区的' : '按快捷键'}${which === 'undo' ? '撤销' : '重做'}，${id} 没有执行完；${seenSince(session.probe, mark)}`)
}

/**
 * 一项格式（同 E2E 的 expectUiStep）：等这一步的命令执行完，内容变了、写进的值符合预期；撤销之后与之前相同，重做之后与改过之后相同。
 * 侧栏那一项最后关上侧栏：撤销、重做之后侧栏防抖 300 毫秒把里面整个重建（docs-ui 的 ParagraphSettingIndex 换 key），关的按钮在侧栏的框上、
 * 不随里面重建，关上之后里面的不再重建，所以不用等它（E2E 等重建是因为之后还要点侧栏里面）
 */
async function checkFormat(session: DocSession, edit: DocFormatEdit): Promise<void> {
  await check(session, `format.${edit.id}`, async () => {
    const { probe } = session
    const before = probe.snapshot()
    // 先让正文拿到焦点（点画布会移动光标），再放选区
    await focusDoc(session)
    await select(session, edit.target, edit.select.from, edit.select.to)
    const mark = lastSeq(probe)
    await applyFormat(session, edit)
    if (!await waitFor(() => has(probe, mark, 'executed', edit.command), SIGNAL_TIMEOUT_MS))
      fail(`${edit.command} 没有执行完；${seenSince(probe, mark)}`)
    const after = probe.snapshot()
    if (sameContent(after, before, 'doc@1'))
      fail(`${edit.command} 执行完了，内容却没有变`)
    const problem = docFormatProblem(bodyOf(after), edit)
    if (problem !== undefined)
      fail(problem)
    await undoOrRedo(session, edit.undoRedo, 'undo')
    if (!sameContent(probe.snapshot(), before, 'doc@1'))
      fail(`撤销之后与之前不同：${docDifferences(before, probe.snapshot())}`)
    await undoOrRedo(session, edit.undoRedo, 'redo')
    if (!sameContent(probe.snapshot(), after, 'doc@1'))
      fail(`重做之后与改过之后不同：${docDifferences(after, probe.snapshot())}`)
    if (edit.entry.kind === 'paragraph-setting') {
      const close = byRole('button', { name: '关闭侧边栏' }).find(isVisible)
      if (close === undefined)
        fail('段落设置的侧栏没有"关闭侧边栏"')
      close.click()
      const { field } = edit.entry
      if (!await waitFor(() => sidebarLabel(field) === undefined, SIGNAL_TIMEOUT_MS))
        fail('点了"关闭侧边栏"，段落设置的侧栏没有关上')
    }
    const undoRedo = edit.undoRedo === 'ribbon' ? '功能区的撤销、重做' : '快捷键 Ctrl/Cmd+Z、Ctrl/Cmd+Y'
    return `“${edit.target}”：${edit.command} 执行完，写进的值符合预期；${undoRedo}之后分别与之前、之后相同`
  }, FORMAT_CHECK_MS)
}

async function formatScenario(session: DocSession): Promise<void> {
  if (!await checkDocEditing(session, { mode: 'held' }))
    return
  await checkChrome(session, true)
  await checkContextMenuMounted(session, true)
  for (const edit of DOC_FORMAT_EDITS)
    await checkFormat(session, edit)
  await check(session, 'save.button', async () => {
    const { probe } = session
    const button = chromeButton(session, '保存')
    if (button === undefined)
      fail(`页头没有"保存"（${describeView(session)}）`)
    const seq = probe.changeSeq()
    button.click()
    const { upload } = await untilUploaded(session, seq, { timeoutMs: SAVE_UPLOAD_MS })
    if (!await waitFor(() => session.host.view().save === 'clean', SIGNAL_TIMEOUT_MS))
      fail(`存上之后保存状态是 ${session.host.view().save ?? '没有'}（应当是 clean）`)
    const stored = await fetchServerContent(session.host.documentId)
    if (!sameContent(stored, probe.snapshot(), 'doc@1'))
      fail(`服务器上的内容与内存里的不同：${docDifferences(stored, probe.snapshot())}`)
    const problems = docFormatProblems(bodyOf(stored))
    if (problems.length > 0)
      fail(`服务器上的格式不对：${problems.join('；')}`)
    const revision = await expectRevision(session, 1, '保存之后')
    return `点“保存”之后上传存上（${triggerText(upload.trigger)}，序号 ${upload.seq ?? '—'}），保存状态 clean；服务器上的内容与内存里的相同，五项格式都在，修订号 ${revision}`
  }, SAVE_UPLOAD_MS + CHECK_TIMEOUT_MS)
  // 交还编辑权：下一步 doc-enter-exit 打开同一份文档、进入编辑（见文件开头）。切换的计时到这时才装上（只记这一次切换）
  const timing = installSwitchTiming(DOC_SWITCH_TIMING_OPTIONS)
  await check(session, 'switch.exit', async () => {
    const seen = await switchDocBy(session, timing, '退出编辑', 'exit')
    if (chromeButton(session, '编辑') === undefined || chromeButton(session, '保存') !== undefined)
      fail(`退出之后页头不是阅读的样子（${describeView(session)}）`)
    const revision = await expectRevision(session, 1, '退出编辑之后（保存之后没有修改，不应再存一次）')
    return `退出编辑，交还编辑权：${seen}；修订号仍是 ${revision}`
  }, SWITCH_TIMEOUT_MS + CHECK_TIMEOUT_MS)
}

// ---- doc-enter-exit ----

async function enterExitScenario(session: DocSession): Promise<void> {
  const timing = installSwitchTiming(DOC_SWITCH_TIMING_OPTIONS)
  const reading = await check(session, 'page.reading', async () => {
    if (session.host.page.readOnly !== true)
      fail('页面没有按阅读打开')
    if (chromeButton(session, '编辑') === undefined || chromeButton(session, '保存') !== undefined)
      fail(`页头不是能编辑的人阅读时的样子（${describeView(session)}）`)
    return '阅读：页头有"编辑"，没有保存按钮'
  })
  await check(session, 'open.saved-formats', async () => {
    const stored = await fetchServerContent(session.host.documentId)
    if (!sameContent(stored, session.opened, 'doc@1'))
      fail(`内存里的内容与服务器上的不同：${docDifferences(stored, session.opened)}`)
    const problems = docFormatProblems(bodyOf(session.opened))
    if (problems.length > 0)
      fail(`重新打开之后格式不对：${problems.join('；')}`)
    const { revision } = await fetchServerDocument(session.host.documentId)
    session.openedRevision = revision
    return `重新打开（阅读）之后内存里的内容与服务器上的相同，doc-format 的五项格式都在（修订号 ${revision}）`
  })
  const entered = reading && await check(session, 'switch.enter', async () => {
    const seen = await switchDocBy(session, timing, '编辑', 'enter')
    if (chromeButton(session, '保存') === undefined || chromeButton(session, '退出编辑') === undefined)
      fail('进入了编辑，页头没有"保存""退出编辑"')
    return `进入编辑：${seen}`
  }, SWITCH_TIMEOUT_MS + CHECK_TIMEOUT_MS)
  const { before, text } = DOC_ENTER_EXIT_TYPING
  const edited = entered && await check(session, 'edit.type', async () => {
    const { probe } = session
    const input = await focusDoc(session)
    const base = bodyOf(probe.snapshot()).dataStream
    await select(session, before, 0)
    const mark = lastSeq(probe)
    if (!typeText(input, text))
      fail('beforeinput 被取消了：浏览器不会插入')
    if (!await waitFor(() => has(probe, mark, 'executed', 'doc.command.insert-text'), SIGNAL_TIMEOUT_MS))
      fail(`打的字没有写进正文（insert-text 没有执行完）；${seenSince(probe, mark)}`)
    if (bodyOf(probe.snapshot()).dataStream !== insertedBefore(base, before, text))
      fail(`正文不是在“${before}”前面插入“${text}”的样子`)
    return `在“${before}”前面打了“${text}”（insert-text 执行完）`
  })
  const exited = edited && await check(session, 'switch.exit', async () => {
    const seen = await switchDocBy(session, timing, '退出编辑', 'exit')
    if (chromeButton(session, '编辑') === undefined || chromeButton(session, '保存') !== undefined)
      fail(`退出之后页头不是阅读的样子（${describeView(session)}）`)
    return `退出编辑（先保存）：${seen}`
  }, SWITCH_TIMEOUT_MS + CHECK_TIMEOUT_MS)
  if (!exited)
    return
  session.opened = session.probe.snapshot()
  await check(session, 'exit.content', async () => {
    // 退出时先保存、再以捕获的内容重建为只读：阅读的编辑器里与服务器上都是改过的内容
    if (!bodyOf(session.opened).dataStream.includes(text))
      fail(`退出之后阅读的编辑器里没有打的字“${text}”`)
    const stored = await fetchServerContent(session.host.documentId)
    if (!sameContent(stored, session.opened, 'doc@1'))
      fail(`阅读的编辑器里的内容与服务器上的不同：${docDifferences(stored, session.opened)}`)
    const revision = await expectRevision(session, 1, '退出编辑之后')
    return `阅读的编辑器里与服务器上都是保存的内容（有打的字），修订号 ${revision}`
  })
  await checkReading(session)
}

// ---- doc-composition ----

interface CompositionOutcome {
  readonly mark: number
  readonly startAt: number
  readonly endAt: number
  readonly quietMs: number
  /** 选定之后正文该有的样子 */
  readonly expected: string
  /** 落笔处（组字之前“一级标题”在正文里的起点） */
  readonly at: number
}

async function compositionScenario(session: DocSession): Promise<void> {
  if (!await checkDocEditing(session, { mode: 'running' }))
    return
  const { probe } = session
  const control = autosaveControl()
  const { before, steps, commit } = DOC_COMPOSITION
  let outcome: CompositionOutcome | undefined
  await check(session, 'composition.doc-while-composing', async () => {
    const input = await focusDoc(session)
    const base = bodyOf(probe.snapshot()).dataStream
    const at = await select(session, before, 0)
    control.clearLog()
    const mark = lastSeq(probe)
    const baseSeq = probe.changeSeq()
    const quietMs = control.limits().captureQuietMs
    const order = compositionOrderOf(navigator.userAgent)
    const startAt = performance.now()
    await dispatchInputSteps(input, compositionStartEvents())
    for (const step of steps) {
      await dispatchInputSteps(input, compositionStepEvents(step))
      await sleep(COMPOSITION_STEP_MS)
    }
    const composing = steps.at(-1) ?? ''
    const written = bodyOf(probe.snapshot()).dataStream === insertedBefore(base, before, composing)
    const writes = probe.commands(mark).filter(command => command.phase === 'executed' && command.id === 'doc.command.ime-input')
    const seqWhileComposing = probe.changeSeq() - baseSeq
    await sleep(quietMs + COMPOSITION_HOLD_EXTRA_MS)
    const endAt = await dispatchInputSteps(input, compositionCommitEvents(order, commit))
    outcome = { mark, startAt, endAt, quietMs, expected: insertedBefore(base, before, commit), at }
    if (writes.length === 0)
      fail(`组字中 SDK 没有把拼音写进正文（没有执行完的 ime-input）；${seenSince(probe, mark)}`)
    if (!written)
      fail(`组字中正文不是在“${before}”前面插入“${composing}”的样子`)
    if (seqWhileComposing === 0)
      fail('组字中 SDK 写了正文，变更检测没有认出')
    return `组字中 SDK 把拼音写进正文：${writes.length} 次 ime-input（第一次在组字开始之后 +${Math.round((writes[0]?.at ?? startAt) - startAt)} ms），变更检测认出 ${seqWhileComposing} 处修改；按 ${order} 的顺序提交，组字 ${Math.round(endAt - startAt)} ms`
  }, FORMAT_CHECK_MS)
  await check(session, 'composition.capture-after-end', async () => {
    if (outcome === undefined)
      fail('上一项没有做完')
    const { mark, startAt, endAt, quietMs, expected, at } = outcome
    if (!await waitFor(() => bodyOf(probe.snapshot()).dataStream === expected, SIGNAL_TIMEOUT_MS))
      fail(`组合结束之后正文不是在“${before}”前面插入选定的“${commit}”的样子；${seenSince(probe, mark)}`)
    const { upload } = await untilUploaded(session, probe.changeSeq(), { timeoutMs: COMPOSITION_UPLOAD_MS })
    const captures = capturesIn(control.log())
    const during = captures.filter(capture => capture.at >= startAt && capture.at < endAt)
    if (during.length > 0)
      fail(`组字中捕获了 ${during.length} 次（第一次 +${Math.round((during[0]?.at ?? startAt) - startAt)} ms，${triggerText(during[0]?.trigger ?? '?')}）：组字中不应捕获`)
    const first = captures.find(capture => capture.at >= endAt)
    if (first === undefined)
      fail('组合结束之后没有捕获')
    if (first.at < endAt + quietMs - COMPOSITION_TOLERANCE_MS)
      fail(`组合结束之后 ${Math.round(first.at - endAt)} ms 就捕获了（应当至少 ${quietMs} ms）`)
    const stored = bodyOf(await fetchServerContent(session.host.documentId)).dataStream
    if (stored !== expected)
      fail(`服务器上的正文不是在“${before}”前面插入选定的“${commit}”的样子：落笔处是“${stored.slice(at, at + commit.length + before.length)}”`)
    session.timings.push({ id: 'composition', ms: { compositionEnd: Math.round(endAt - startAt), firstCapture: Math.round(first.at - startAt), uploaded: Math.round(upload.at - startAt) } })
    return `组字中没有捕获；组合结束之后 +${Math.round(first.at - endAt)} ms 捕获（${triggerText(first.trigger)}）、+${Math.round(upload.at - endAt)} ms 上传存上（${triggerText(upload.trigger)}），服务器上的正文在落笔处是选定的“${commit}”（共 ${captures.length} 次捕获）`
  }, COMPOSITION_UPLOAD_MS + CHECK_TIMEOUT_MS)
}

// ---- 运行 ----

const SCENARIOS: Readonly<Record<DocSelftestScenario, (session: DocSession) => Promise<void>>> = {
  'doc-read-only': readOnlyScenario,
  'doc-format': formatScenario,
  'doc-enter-exit': enterExitScenario,
  'doc-composition': compositionScenario,
}

/** 跑一次文字文档的自检，返回结果（不跳转） */
export async function runDocSelftest(host: SelftestPageHost, scenario: string): Promise<SelftestReport> {
  let checks: readonly SelftestCheck[] = []
  let timings: readonly SelftestTiming[] = []
  const probe = window.__nerveDocProbe
  let failure = !isDocSelftestScenario(scenario)
    ? `不认识的场景 ${scenario}`
    : notReadyProblem(host.page) ?? (probe === undefined ? '页面里没有文字文档的探针（不是测试构建？）' : undefined)
  if (failure === undefined && probe !== undefined && isDocSelftestScenario(scenario)) {
    const toasts = watchToasts()
    const session: DocSession = { ...selftestRunOf(host, SCENARIO_BUDGET_MS), probe, unitId: probe.document.getId(), opened: probe.snapshot(), toasts }
    checks = session.checks
    timings = session.timings
    // 页面中途被隐藏时余下的检查不再做（./selftest-run.ts 的 watchHidden）：文字文档的场景都不要求页面隐藏
    const stopWatchingHidden = watchHidden(session, false)
    // 定时的自动保存先一律暂停（不依赖打开时的状态）；doc-composition 在准备时放开
    holdTimedAutosave()
    try {
      await SCENARIOS[scenario](session)
    }
    catch (error) {
      failure = `自检中途出错：${describe(error)}`
    }
    finally {
      stopWatchingHidden()
      toasts.dispose()
    }
    failure ??= hiddenFailure(session)
  }
  return selftestReportOf(host, scenario, { checks, timings, failure })
}

/**
 * 跑地址里要求的场景（selftest），把结果带到地址里的 next（整页跳转，替换当前的历史记录）。没有 next 时只跑、不跳转；
 * next 不是本机的地址时不跑、不跳转，原因写在页面上，返回 undefined（./selftest-run.ts 的 selftestTarget）
 */
export async function runDocSelftestAndReport(host: SelftestPageHost): Promise<SelftestReport | undefined> {
  const target = selftestTarget()
  if (target === undefined)
    return undefined
  const report = await runDocSelftest(host, target.scenario)
  await deliverReport(host, target.next, report)
  return report
}
