// 文字文档页面自检的共用部分（M6-P2 S10；M6-P3 S7 起 doc-slash 分在 ./doc-selftest-slash.ts，M6-P4 S8 起 doc-paste 分在 ./doc-selftest-paste.ts，
// 与 ./doc-selftest.ts 的几个场景共用这里）：一次自检的会话（DocSession）、正文与快照、让 SDK 的输入框拿到焦点与放选区、新起一个空段落，
// 以及编辑的场景开头的前提与点“保存”的核对。
// 两类编辑器共用的部分在 ./selftest-session.ts、./selftest-dom.ts、./selftest-autosave.ts；这里只引用文字文档与共用的部分，不连带表格的包
// （tools/src/lint/doc-editor-closure.test.ts 从 ./doc-selftest.ts 走到这里核对）
import type { DocEditorProbe } from './doc-probe.ts'
import type { DocEntryScope } from './doc-read-only-entries.ts'
import type { DocSelftestBody } from './doc-selftest-edits.ts'
import type { ToastWatch } from './doc-selftest-input.ts'
import type { AutosaveSetup } from './selftest-autosave.ts'
import type { SelftestRun } from './selftest-session.ts'
import { canonicalJson, contentOf, sameContent } from './content-compare.ts'
import { insertedAt, paragraphEndOf, streamDifference, uniqueOffset } from './doc-selftest-edits.ts'
import { DOC_KEYS, docCanvas, docInputOf } from './doc-selftest-input.ts'
import { autosaveControl, prepareAutosave, triggerText, untilUploaded } from './selftest-autosave.ts'
import { clickAt, pressKeys, waitFor } from './selftest-dom.ts'
import { check, CHECK_TIMEOUT_MS, chromeButton, fail, fetchServerContent, fetchServerDocument, has, hitTarget, lastSeq, pressChromeButton, seenSince, SIGNAL_TIMEOUT_MS } from './selftest-session.ts'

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

/** SDK 的回车（docs-ui 的 EnterCommand：先看自动格式，再断行）：执行完时新段落已经起好 */
const ENTER_COMMAND = 'doc.command.enter'
/** 点“保存”之后等上传存上最多多久（服务器确认；Playwright 的三个浏览器里一秒以内） */
const SAVE_UPLOAD_MS = 20_000

// ---- 探针与正文 ----

/** Facade 入口拿到的：Facade 与这份文档（真实的 Facade 当作入口清单的声明） */
export function scopeOf(session: DocSession): DocEntryScope {
  return { api: session.probe.univerAPI, document: session.probe.document } as unknown as DocEntryScope
}

/** 快照的正文 */
export function bodyOf(snapshotText: string): DocSelftestBody {
  return (JSON.parse(snapshotText) as { readonly body?: DocSelftestBody }).body ?? { dataStream: '' }
}

/** 内存里正文的 dataStream */
export function streamOf(session: DocSession): string {
  return bodyOf(session.probe.snapshot()).dataStream
}

/** 两个对象里取值不同的键 */
function changedKeys(before: Readonly<Record<string, unknown>>, after: Readonly<Record<string, unknown>>): string[] {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(key => canonicalJson(before[key]) !== canonicalJson(after[key]))
}

/** 内容与 baseline 不同的部分（给不通过时的说明）：顶层的键，正文另按它的键 */
export function docDifferences(baseline: string, current: string): string {
  const before = contentOf(baseline, 'doc@1') as Readonly<Record<string, unknown>>
  const after = contentOf(current, 'doc@1') as Readonly<Record<string, unknown>>
  const body = changedKeys((before.body ?? {}) as Readonly<Record<string, unknown>>, (after.body ?? {}) as Readonly<Record<string, unknown>>)
  return `${changedKeys(before, after).join('、')}${body.length > 0 ? `（正文的 ${body.join('、')}）` : ''}`
}

// ---- 正文上的操作 ----

/** 焦点现在在哪里（给不通过时的说明） */
export function describeFocus(): string {
  const active = document.activeElement
  return active === null || active === document.body ? '页面上' : `${active.tagName.toLowerCase()}${active.id === '' ? '' : `#${active.id}`}`
}

/**
 * 让 SDK 的输入框拿到键盘焦点（同 E2E 的 support/doc-probe.ts 的 focusDoc）：已经在它上面时不动；否则点画布的水平中间、顶部往下 120 像素
 * （样本的标题一带，SDK 把光标放到最近的文字上；之后另经 Facade 放光标）。交回输入框：按键、打字与粘贴都派发在它上面
 */
export async function focusDoc(session: DocSession): Promise<HTMLElement> {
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

/** 屏幕上的选区是正文的偏移 start 到 end */
export function selectionIs(session: DocSession, start: number, end = start): boolean {
  const selection = session.probe.viewState()?.selection
  return selection?.start === start && selection.end === end
}

/** 经 Facade 设选区：正文的偏移 start 到 end（相同时是光标），等屏幕上的选区就是它。what 说明是哪里（给不通过时的说明） */
export async function selectOffsets(session: DocSession, start: number, end: number, what: string): Promise<void> {
  scopeOf(session).document.setSelection(start, end)
  if (!await waitFor(() => selectionIs(session, start, end), SIGNAL_TIMEOUT_MS))
    fail(`设了选区（${what}），屏幕上的选区是 ${JSON.stringify(session.probe.viewState()?.selection ?? null)}`)
}

/** 经 Facade 设选区：text（在正文里只出现一次）往后 from 到 to 个字（相同时是光标），等屏幕上的选区就是它。交回 text 的起点 */
export async function select(session: DocSession, text: string, from: number, to = from): Promise<number> {
  const at = uniqueOffset(streamOf(session), text)
  if (at === undefined)
    fail(`正文里没有“${text}”，或者不止一处`)
  await selectOffsets(session, at + from, at + to, `“${text}”的第 ${from} 到 ${to} 个字`)
  return at
}

/** 正文变成 expected（when 说明是什么之后）：插入经命令执行，等它写进正文 */
export async function expectStream(session: DocSession, expected: string, when: string): Promise<void> {
  if (!await waitFor(() => streamOf(session) === expected, SIGNAL_TIMEOUT_MS))
    fail(`${when}，正文不对：${streamDifference(streamOf(session), expected)}`)
}

/** 光标放到正文的偏移 at：先让隐藏输入框拿到焦点（点画布会移动光标），再经 Facade 放光标。交回输入框 */
export async function caretAt(session: DocSession, at: number, what: string): Promise<HTMLElement> {
  const input = await focusDoc(session)
  await selectOffsets(session, at, at, what)
  return input
}

/** anchor 那一段的末尾按回车新起一个空段落，光标在里面：交回隐藏输入框与光标的偏移 */
export async function emptyParagraphAfter(session: DocSession, anchor: string): Promise<{ readonly input: HTMLElement, readonly at: number }> {
  const { probe } = session
  const before = streamOf(session)
  const end = paragraphEndOf(before, anchor)
  const input = await caretAt(session, end, `“${anchor}”那一段的末尾`)
  const mark = lastSeq(probe)
  pressKeys(input, DOC_KEYS.enter)
  if (!await waitFor(() => has(probe, mark, 'executed', ENTER_COMMAND), SIGNAL_TIMEOUT_MS))
    fail(`在“${anchor}”那一段的末尾按回车，${ENTER_COMMAND} 没有执行完；${seenSince(probe, mark)}`)
  await expectStream(session, insertedAt(before, end, '\r'), `在“${anchor}”那一段的末尾按回车（新起一个空段落）之后`)
  if (!await waitFor(() => selectionIs(session, end + 1), SIGNAL_TIMEOUT_MS))
    fail(`按回车之后光标不在新的空段落里：选区是 ${JSON.stringify(probe.viewState()?.selection ?? null)}（应当在 ${end + 1}）`)
  return { input, at: end + 1 }
}

// ---- 编辑时才跑 ----

/** 编辑的场景：挂接没能进入编辑（被占用、不能编辑）时余下的没有意义。同一项里准备自动保存（./selftest-autosave.ts），读下服务器上的修订号 */
export async function checkDocEditing(session: DocSession, autosave: AutosaveSetup): Promise<boolean> {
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
export async function expectRevision(session: DocSession, extra: number, when: string): Promise<number> {
  const { revision } = await fetchServerDocument(session.host.documentId)
  const opened = session.openedRevision
  if (opened === undefined)
    fail('开始时没有读到服务器上的修订号')
  if (revision !== opened + extra)
    fail(`${when}服务器上的修订号是 ${revision}（开始时 ${opened}，应当是 ${opened + extra}）`)
  return revision
}

/** 服务器上存下的内容怎么核对（点“保存”之后） */
export interface SavedContentCheck {
  /** 存下的正文的问题（空数组就是对的） */
  readonly problems: (stored: DocSelftestBody) => readonly string[]
  /** 不对时说明的开头 */
  readonly wrong: string
  /** 对时的说明 */
  readonly right: string
}

/** 点页头的“保存”（先等它能按）：上传存上、保存状态 clean；服务器上的内容与内存里的相同、符合 content；修订号比开始时多 1（定时的自动保存暂停） */
export async function checkSaveButton(session: DocSession, content: SavedContentCheck): Promise<boolean> {
  return check(session, 'save.button', async () => {
    const { probe } = session
    let seq = 0
    const { result: { upload }, note } = await pressChromeButton(session, {
      buttons: ['保存'],
      upload: 'save-button',
      before: (again) => {
        seq = probe.changeSeq()
        // 停住那次没存上的记录不再看：等上传时日志里有没存上的就判不通过
        if (again)
          autosaveControl().clearLog()
      },
      done: async () => untilUploaded(session, seq, { timeoutMs: SAVE_UPLOAD_MS }),
    })
    if (!await waitFor(() => session.host.view().save === 'clean', SIGNAL_TIMEOUT_MS))
      fail(`存上之后保存状态是 ${session.host.view().save ?? '没有'}（应当是 clean）`)
    const stored = await fetchServerContent(session.host.documentId)
    if (!sameContent(stored, probe.snapshot(), 'doc@1'))
      fail(`服务器上的内容与内存里的不同：${docDifferences(stored, probe.snapshot())}`)
    const problems = content.problems(bodyOf(stored))
    if (problems.length > 0)
      fail(`${content.wrong}：${problems.join('；')}`)
    const revision = await expectRevision(session, 1, '保存之后')
    return `点“保存”${note}之后上传存上（${triggerText(upload.trigger)}，序号 ${upload.seq ?? '—'}），保存状态 clean；服务器上的内容与内存里的相同，${content.right}，修订号 ${revision}`
  }, SAVE_UPLOAD_MS + CHECK_TIMEOUT_MS)
}
