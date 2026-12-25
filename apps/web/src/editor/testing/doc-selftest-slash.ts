// 文字文档页面自检的 doc-slash 场景（M6-P3 S7，P3 设计 §3.9；作者、编辑，定时的自动保存暂停）：平台的 `/`（../doc-input/）在真实浏览器里的复核。
// - 空段落里经 keydown 与 Safari 中文标点的序列（insertText 的 beforeinput，之后是 keyCode 229 的按下）各键入一次 `/`：平台插入一次、平台的菜单打开
//   （在视口里、列着全部的项、当前项是第一项、读屏属性齐全、焦点留在隐藏输入框），接着按键打字，一个字不丢、第一个字就关上菜单；
// - Esc 关上菜单，`/` 留在正文里；选“标题1”：`/` 删去、这一段成为标题 1；按 ↑ 从末尾往回选到“插入表格”：经 SDK 选行列的对话框按默认的行列建好表格；
// - 单元格与非空段落里只进一次、不开菜单；SDK 自己的 `/` 菜单始终不开（探针的请求计数，请求在事件里同步发出）；
// - 点“保存”存上，服务器上的内容是这些操作的结果。落笔的地方与存下的正文的预期同驱动脚本的计划共用（./doc-selftest-edits.ts 的 DOC_SLASH）。
// 共用的部分在 ./doc-selftest-common.ts；只引用文字文档与共用的部分，不连带表格的包（tools/src/lint/doc-editor-closure.test.ts 从 ./doc-selftest.ts 走到这里核对）
import type { DocSession } from './doc-selftest-common.ts'
import { SLASH_ITEMS } from '../doc-input/slash-items.ts'
import { SLASH_MENU_MARKER } from '../doc-input/slash-menu.ts'
import { documentChangesIn } from './content-compare.ts'
import { bodyOf, checkDocEditing, checkSaveButton, describeFocus, focusDoc, selectionIs, selectOffsets, streamOf } from './doc-selftest-common.ts'
import { DOC_SLASH, DOC_TABLE_FIRST_CELL, docSlashProblems, docTableStream, insertedAt, paragraphEndOf, streamDifference, uniqueOffset } from './doc-selftest-edits.ts'
import { DOC_KEYS, safariPunctuation, typeKey } from './doc-selftest-input.ts'
import { byRole, isVisible, nextFrames, pressKeys, waitFor } from './selftest-dom.ts'
import { check, fail, has, lastSeq, seenSince, SIGNAL_TIMEOUT_MS } from './selftest-session.ts'

/** 一项最多用多久：里面最多等七八个信号（新起空段落、插入、菜单、执行完、对话框、建好表格与光标） */
const SLASH_CHECK_MS = 30_000

/** SDK 的回车（docs-ui 的 EnterCommand：先看自动格式，再断行）：执行完时新段落已经起好 */
const ENTER_COMMAND = 'doc.command.enter'
/** “插入表格”这一项：先打开选行列的对话框（同功能区），点“确定”之后才建表格 */
const CREATE_TABLE_DIALOG = 'doc.operation.create-table'
const CREATE_TABLE_COMMAND = 'doc.command.create-table'
/** 菜单开着时设在隐藏输入框上的读屏属性（slash-menu.ts） */
const SLASH_INPUT_ATTRIBUTES = ['aria-haspopup', 'aria-expanded', 'aria-controls', 'aria-activedescendant'] as const

/** 平台的 `/` 菜单：没有开着时 undefined */
function slashMenu(): HTMLElement | undefined {
  return document.querySelector<HTMLElement>(`[${SLASH_MENU_MARKER}="menu"]`) ?? undefined
}

/**
 * 平台的菜单开着、当前项是 label（when 说明是什么之后）：看得见、整个在视口里，按先后列着全部的项；隐藏输入框上的读屏属性指着菜单与当前项；
 * 键盘焦点还在输入框里
 */
function expectMenuOpen(input: HTMLElement, label: string, when: string): void {
  const menu = slashMenu()
  if (menu === undefined || !isVisible(menu))
    fail(`${when}，平台的 \`/\` 菜单没有打开`)
  const box = menu.getBoundingClientRect()
  if (box.left < 0 || box.top < 0 || box.right > window.innerWidth || box.bottom > window.innerHeight)
    fail(`${when}，菜单没有整个在视口里（${Math.round(box.left)},${Math.round(box.top)} 到 ${Math.round(box.right)},${Math.round(box.bottom)}，视口 ${window.innerWidth}×${window.innerHeight}）`)
  const options = [...menu.querySelectorAll<HTMLElement>('[role="option"]')]
  const labels = options.map(option => option.textContent ?? '')
  const wanted = SLASH_ITEMS.map(item => item.label)
  if (labels.join('、') !== wanted.join('、'))
    fail(`${when}，菜单里的项是 ${labels.join('、')}（应当是 ${wanted.join('、')}）`)
  const active = options.filter(option => option.getAttribute('aria-selected') === 'true')
  if (active.length !== 1 || active[0]?.textContent !== label)
    fail(`${when}，菜单的当前项是 ${active.map(option => `“${option.textContent ?? ''}”`).join('、') || '没有'}（应当是“${label}”）`)
  const aria = Object.fromEntries(SLASH_INPUT_ATTRIBUTES.map(name => [name, input.getAttribute(name)]))
  if (aria['aria-haspopup'] !== 'listbox' || aria['aria-expanded'] !== 'true' || aria['aria-controls'] !== menu.id || aria['aria-activedescendant'] !== active[0].id)
    fail(`${when}，隐藏输入框上的读屏属性是 ${JSON.stringify(aria)}（菜单 ${menu.id}，当前项 ${active[0].id}）`)
  if (document.activeElement !== input)
    fail(`${when}，键盘焦点不在隐藏输入框里（在${describeFocus()}）`)
}

/** 平台的菜单关着：页面上没有它，隐藏输入框上没有它的读屏属性 */
function expectMenuClosed(input: HTMLElement, when: string): void {
  if (slashMenu() !== undefined)
    fail(`${when}，平台的 \`/\` 菜单开着`)
  const left = SLASH_INPUT_ATTRIBUTES.filter(name => input.hasAttribute(name))
  if (left.length > 0)
    fail(`${when}，隐藏输入框上还有菜单的读屏属性 ${left.join('、')}`)
}

/** SDK 自己的 `/` 菜单没有要开：探针记下的 SDK 的请求还是 since 次（请求在事件里同步发出，不用等帧） */
function expectNoSdkMenu(session: DocSession, since: number, when: string): void {
  const requests = session.probe.slashMenuRequests() - since
  if (requests !== 0)
    fail(`${when}，SDK 要开它自己的 \`/\` 菜单（${requests} 次请求）`)
}

/** 正文变成 expected（when 说明是什么之后）：插入经命令执行，等它写进正文 */
async function expectStream(session: DocSession, expected: string, when: string): Promise<void> {
  if (!await waitFor(() => streamOf(session) === expected, SIGNAL_TIMEOUT_MS))
    fail(`${when}，正文不对：${streamDifference(streamOf(session), expected)}`)
}

/** 光标放到正文的偏移 at：先让隐藏输入框拿到焦点（点画布会移动光标），再经 Facade 放光标。交回输入框 */
async function caretAt(session: DocSession, at: number, what: string): Promise<HTMLElement> {
  const input = await focusDoc(session)
  await selectOffsets(session, at, at, what)
  return input
}

/** anchor 那一段的末尾按回车新起一个空段落，光标在里面：交回隐藏输入框与光标的偏移 */
async function emptyParagraphAfter(session: DocSession, anchor: string): Promise<{ readonly input: HTMLElement, readonly at: number }> {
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

/** 按键依次打 letters（小写字母）：每个字都写进正文（at 是第一个字落下的偏移） */
async function typeLetters(session: DocSession, input: HTMLElement, at: number, letters: string): Promise<void> {
  for (const [index, letter] of [...letters].entries()) {
    const before = streamOf(session)
    if (!typeKey(input, letter))
      fail(`打“${letter}”时 beforeinput 被取消了：浏览器不会插入`)
    await expectStream(session, insertedAt(before, at + index, letter), `按键打“${letter}”之后`)
  }
}

/**
 * 空段落里键入 `/`，接着按键打字（keydown 与 beforeinput 两条路径共用）：`/` 只进一次、平台的菜单打开、当前项是第一项；打的字一个不丢，
 * 第一个字就关上菜单；SDK 的菜单不开
 */
async function slashThenType(session: DocSession, path: 'keydown' | 'beforeinput', sdkRequests: number): Promise<string> {
  const { anchor, typed } = DOC_SLASH[path]
  const { input, at } = await emptyParagraphAfter(session, anchor)
  const base = streamOf(session)
  const first = SLASH_ITEMS[0]?.label ?? ''
  if (path === 'keydown') {
    pressKeys(input, DOC_KEYS.slash)
  }
  else if (!await safariPunctuation(input, '/', DOC_KEYS.slash)) {
    fail('Safari 中文标点的序列：insertText 的 beforeinput 没有被平台取消（浏览器会再插入一次）')
  }
  await expectStream(session, insertedAt(base, at, '/'), `“${anchor}”之后的空段落里键入 \`/\``)
  expectMenuOpen(input, first, `空段落里键入 \`/\``)
  expectNoSdkMenu(session, sdkRequests, `空段落里键入 \`/\``)
  // 第一个字就关上菜单：打完第一个字当即核对，再打其余的（S9 审查 D Minor-3：原来打完三个字才看一次，第二、三个字才关也照样通过）
  const head = typed.slice(0, 1)
  if (head === '')
    fail('接着要打的字是空的')
  await typeLetters(session, input, at + 1, head)
  expectMenuClosed(input, `接着打第一个字“${head}”`)
  expectNoSdkMenu(session, sdkRequests, `接着打第一个字“${head}”`)
  await typeLetters(session, input, at + 1 + head.length, typed.slice(head.length))
  expectMenuClosed(input, `接着打完“${typed}”`)
  expectNoSdkMenu(session, sdkRequests, `接着打完“${typed}”`)
  const how = path === 'keydown' ? '按下 `/`（keydown）' : 'Safari 中文标点的序列（insertText 的 beforeinput 被平台取消、插入，之后是 keyCode 229 的按下：菜单仍开着）'
  return `“${anchor}”之后新起的空段落里${how}：\`/\` 进了一次，平台的菜单打开（在视口里、${SLASH_ITEMS.length} 项、当前项“${first}”、读屏属性齐全、焦点在隐藏输入框）；接着按键打“${typed}”，第一个字“${head}”就关上菜单，一个字不丢；SDK 的菜单没有要开`
}

/** 非空的地方（单元格、非空段落）键入 `/`：只进一次，两种菜单都不开 */
async function slashStaysPlain(session: DocSession, input: HTMLElement, at: number, send: () => Promise<void>, where: string, sdkRequests: number): Promise<void> {
  const base = streamOf(session)
  await send()
  await expectStream(session, insertedAt(base, at, '/'), `${where}键入 \`/\``)
  // 平台的菜单与插入在同一个事件里打开：插入写进了正文，开没开就已经定了
  expectMenuClosed(input, `${where}键入 \`/\``)
  expectNoSdkMenu(session, sdkRequests, `${where}键入 \`/\``)
}

/** doc-slash 的各项（见文件开头）；进入编辑没有成功时余下的不做。插入表格要用 keydown 那一路留下的那一段，单元格那一项要用建好的表格 */
export async function slashScenario(session: DocSession): Promise<void> {
  if (!await checkDocEditing(session, { mode: 'held' }))
    return
  const { probe } = session
  const sample = bodyOf(session.opened).dataStream
  const sdkRequests = probe.slashMenuRequests()
  const keydown = await check(session, 'slash.keydown', async () => slashThenType(session, 'keydown', sdkRequests), SLASH_CHECK_MS)
  await check(session, 'slash.beforeinput', async () => slashThenType(session, 'beforeinput', sdkRequests), SLASH_CHECK_MS)
  await check(session, 'slash.escape', async () => {
    const { anchor } = DOC_SLASH.escape
    const { input, at } = await emptyParagraphAfter(session, anchor)
    const base = streamOf(session)
    pressKeys(input, DOC_KEYS.slash)
    const slashed = insertedAt(base, at, '/')
    await expectStream(session, slashed, `“${anchor}”之后的空段落里按下 \`/\``)
    expectMenuOpen(input, SLASH_ITEMS[0]?.label ?? '', '按下 `/`')
    const mark = lastSeq(probe)
    pressKeys(input, DOC_KEYS.escape)
    expectMenuClosed(input, '按 Esc')
    // SDK 若收到了 Esc，它的处理在之后的帧里：等两帧再看正文与命令
    await nextFrames()
    if (streamOf(session) !== slashed)
      fail(`按 Esc 之后正文变了：${streamDifference(streamOf(session), slashed)}`)
    const changes = documentChangesIn(probe.commands(mark), session.unitId, 'doc@1')
    if (changes.length > 0)
      fail(`按 Esc 之后有改动文档的 mutation 执行：${changes.map(command => command.id).join('、')}`)
    if (document.activeElement !== input)
      fail(`按 Esc 之后键盘焦点不在隐藏输入框里（在${describeFocus()}）`)
    expectNoSdkMenu(session, sdkRequests, '按 Esc')
    return `“${anchor}”之后的空段落里按下 \`/\`，菜单打开；按 Esc 关上菜单，\`/\` 留在正文里，没有改动文档的 mutation，焦点仍在隐藏输入框`
  }, SLASH_CHECK_MS)
  await check(session, 'slash.heading', async () => {
    const { after, label, namedStyleType } = DOC_SLASH.heading
    const base = streamOf(session)
    // 样本最后的空段落：after 那一段的结尾之后紧跟着它的结尾
    const at = paragraphEndOf(base, after) + 1
    if (base.charAt(at) !== '\r')
      fail(`“${after}”之后不是一个空段落（那一段的结尾之后是 ${JSON.stringify(base.slice(at, at + 4))}）`)
    const input = await caretAt(session, at, `“${after}”之后的空段落`)
    pressKeys(input, DOC_KEYS.slash)
    await expectStream(session, insertedAt(base, at, '/'), `“${after}”之后的空段落里按下 \`/\``)
    expectMenuOpen(input, label, '按下 `/`')
    const command = SLASH_ITEMS.find(item => item.label === label)?.command ?? ''
    const mark = lastSeq(probe)
    pressKeys(input, DOC_KEYS.enter)
    if (!await waitFor(() => has(probe, mark, 'executed', command), SIGNAL_TIMEOUT_MS))
      fail(`当前项是“${label}”时按回车，${command} 没有执行完；${seenSince(probe, mark)}`)
    expectMenuClosed(input, `选了“${label}”`)
    await expectStream(session, base, `选了“${label}”（\`/\` 应当删去）`)
    const style = bodyOf(probe.snapshot()).paragraphs?.find(paragraph => paragraph.startIndex === at)?.paragraphStyle ?? {}
    if (style.namedStyleType !== namedStyleType)
      fail(`选了“${label}”之后这一段的样式是 ${JSON.stringify(style)}（应当是 namedStyleType ${namedStyleType}）`)
    expectNoSdkMenu(session, sdkRequests, `选了“${label}”`)
    return `“${after}”之后的空段落里按下 \`/\`，当前项是“${label}”时按回车：${command} 执行完，\`/\` 删去，这一段成为标题 1，菜单关上`
  }, SLASH_CHECK_MS)
  let firstCell: number | undefined
  // 插入表格的那一段是 keydown 那一路留下的（DOC_SLASH.table.anchor）
  const tabled = keydown && await check(session, 'slash.table', async () => {
    const { anchor, label, rows, cols } = DOC_SLASH.table
    const { input, at } = await emptyParagraphAfter(session, anchor)
    const base = streamOf(session)
    pressKeys(input, DOC_KEYS.slash)
    await expectStream(session, insertedAt(base, at, '/'), `“${anchor}”之后的空段落里按下 \`/\``)
    // 按 ↑ 从第一项回绕到末尾，再往回按到这一项
    for (let left = SLASH_ITEMS.length - SLASH_ITEMS.findIndex(item => item.label === label); left > 0; left -= 1)
      pressKeys(input, DOC_KEYS.arrowUp)
    expectMenuOpen(input, label, '按下 `/` 再按 ↑')
    const mark = lastSeq(probe)
    pressKeys(input, DOC_KEYS.enter)
    if (!await waitFor(() => has(probe, mark, 'executed', CREATE_TABLE_DIALOG), SIGNAL_TIMEOUT_MS))
      fail(`当前项是“${label}”时按回车，${CREATE_TABLE_DIALOG} 没有执行完；${seenSince(probe, mark)}`)
    expectMenuClosed(input, `选了“${label}”`)
    const dialog = (): HTMLElement | undefined => byRole('dialog').find(element => isVisible(element) && (element.textContent ?? '').includes(label))
    if (!await waitFor(() => dialog() !== undefined, SIGNAL_TIMEOUT_MS))
      fail(`选了“${label}”，没有打开选行列的对话框`)
    await expectStream(session, base, '对话框开着时（`/` 应当删去，别处不变）')
    const confirm = byRole('button', { name: '确定', root: dialog() }).find(isVisible)
    if (confirm === undefined)
      fail('选行列的对话框里没有“确定”')
    const created = lastSeq(probe)
    confirm.click()
    if (!await waitFor(() => has(probe, created, 'executed', CREATE_TABLE_COMMAND), SIGNAL_TIMEOUT_MS))
      fail(`点了“确定”，${CREATE_TABLE_COMMAND} 没有执行完；${seenSince(probe, created)}`)
    if (!await waitFor(() => dialog() === undefined, SIGNAL_TIMEOUT_MS))
      fail('点了“确定”，对话框没有关上')
    await expectStream(session, insertedAt(base, at, `${docTableStream(rows, cols)}\r`), `按默认的 ${rows} 行 ${cols} 列确定之后（表格插在这个空段落的位置）`)
    if (!await waitFor(() => selectionIs(session, at + DOC_TABLE_FIRST_CELL), SIGNAL_TIMEOUT_MS))
      fail(`表格建好之后光标不在第一格：选区是 ${JSON.stringify(probe.viewState()?.selection ?? null)}（应当在 ${at + DOC_TABLE_FIRST_CELL}）`)
    expectNoSdkMenu(session, sdkRequests, `选了“${label}”`)
    firstCell = at + DOC_TABLE_FIRST_CELL
    return `“${anchor}”之后新起的空段落里按下 \`/\`，按 ↑ 选到“${label}”、回车：${CREATE_TABLE_DIALOG} 打开选行列的对话框（\`/\` 已删去），点“确定”按默认的 ${rows} 行 ${cols} 列建好表格，光标在第一格`
  }, SLASH_CHECK_MS)
  // 单元格这一项用上一项建的表格
  if (tabled) {
    await check(session, 'slash.cell', async () => {
      if (firstCell === undefined)
        fail('插入表格那一项没有做完')
      const at = firstCell
      const input = await caretAt(session, at, '表格的第一格')
      await slashStaysPlain(session, input, at, async () => pressKeys(input, DOC_KEYS.slash), '表格的第一格里', sdkRequests)
      return '表格的第一格里按下 `/`：只进一次，两种菜单都不开'
    }, SLASH_CHECK_MS)
  }
  await check(session, 'slash.non-empty', async () => {
    const { text, offset } = DOC_SLASH.nonEmpty
    const start = uniqueOffset(streamOf(session), text)
    if (start === undefined)
      fail(`正文里没有“${text}”，或者不止一处`)
    const at = start + offset
    const input = await caretAt(session, at, `“${text}”的第 ${offset} 个字之后`)
    const send = async (): Promise<void> => {
      if (!await safariPunctuation(input, '/', DOC_KEYS.slash))
        fail('Safari 中文标点的序列：insertText 的 beforeinput 没有被平台取消（浏览器会再插入一次）')
    }
    await slashStaysPlain(session, input, at, send, `“${text}”的第 ${offset} 个字之后`, sdkRequests)
    return `“${text}”的第 ${offset} 个字之后按 Safari 中文标点的序列键入 \`/\`：只进一次，两种菜单都不开`
  }, SLASH_CHECK_MS)
  await checkSaveButton(session, { problems: stored => docSlashProblems(stored, sample), wrong: '服务器上存下的内容不对', right: '正文是 doc-slash 各项的结果、“五级标题”之后的空段落是标题 1' })
}
