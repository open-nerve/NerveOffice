// 文字文档页面自检的 doc-paste 场景（M6-P4 S8，P4 设计 §3.9；作者、编辑，定时的自动保存暂停）：粘贴与复制（../doc-paste/）在真实浏览器里的复核。
// - 粘贴带格式的两段，从浮出来的“粘贴选项”里改成“仅保留文本”：只剩文字与分段；
// - 网页内容粘贴进新起的空段落：标题、粗体、链接、项目符号与表格都在；外站的图片去掉并说明，页面没有去取它；
// - 本平台的内容：选中刚粘贴的一段，按快捷键复制，粘贴到最后的空段落，文字、粗体与链接都在。写剪贴板要用户真的操作，合成的按键写不了，
//   所以复制期间用替身接住（与真实的浏览器一样只收网页内容与纯文字）；真的剪贴板在人工核对里（DEF-103）；
// - 点“保存”存上，服务器上的内容是这些操作的结果。粘贴的内容与存下的正文的预期同驱动脚本的计划共用（./doc-selftest-edits.ts 的 DOC_PASTE）。
// 共用的部分在 ./doc-selftest-common.ts；只引用文字文档与共用的部分，不连带表格的包（tools/src/lint/doc-editor-closure.test.ts 从 ./doc-selftest.ts 走到这里核对）
import type { DocSession } from './doc-selftest-common.ts'
import type { PastedContent } from './doc-selftest-input.ts'
import { DOC_PASTE_TEXTS } from '../profile/doc-locale.ts'
import { bodyOf, caretAt, checkDocEditing, checkSaveButton, emptyParagraphAfter, expectStream, focusDoc, select, streamOf } from './doc-selftest-common.ts'
import { DOC_PASTE, docPastedWeb, docPasteFormatProblems, docPasteProblems, insertedAt, paragraphEndOf } from './doc-selftest-edits.ts'
import { DOC_KEYS, pasteContent } from './doc-selftest-input.ts'
import { byRole, centerOf, isShown, isVisible, pointerDownAt, pressKeys, waitFor } from './selftest-dom.ts'
import { check, fail, has, lastSeq, seenSince, SIGNAL_TIMEOUT_MS } from './selftest-session.ts'

/** 一项最多用多久：里面最多等五六个信号（新起空段落、粘贴写进正文、说明，或者打开选项、撤销之后重新粘贴） */
const PASTE_CHECK_MS = 30_000

const PASTE_COMMAND = 'doc.command.inner-paste'
const CHANGE_MODE_COMMAND = 'doc.command.change-paste-mode'

/** 从现在起页面有没有去取 host 上的东西：资源计时里记着的，与内容安全策略拦下的 */
function watchRequestsTo(host: string): { readonly seen: () => readonly string[], readonly dispose: () => void } {
  const blocked: string[] = []
  const listener = ({ blockedURI }: SecurityPolicyViolationEvent): void => {
    if (blockedURI.includes(host))
      blocked.push(blockedURI)
  }
  document.addEventListener('securitypolicyviolation', listener)
  return {
    seen: () => [...blocked, ...performance.getEntriesByType('resource').map(entry => entry.name).filter(name => name.includes(host))],
    dispose: () => document.removeEventListener('securitypolicyviolation', listener),
  }
}

/** 粘贴之后浮在旁边的按钮：不在功能区里（那里另有一个同名的） */
function floatingButton(name: string): HTMLElement | undefined {
  return byRole('button', { name }).find(button => isVisible(button) && button.closest('[role="toolbar"]') === null)
}

/** 粘贴 content，等它写进正文、正文变成 expected */
async function paste(session: DocSession, input: HTMLElement, content: PastedContent, expected: string, what: string): Promise<void> {
  const mark = lastSeq(session.probe)
  if (!pasteContent(input, content))
    fail(`粘贴${what}：SDK 没有接住粘贴（没有取消浏览器自己的粘贴）`)
  if (!await waitFor(() => has(session.probe, mark, 'executed', PASTE_COMMAND), SIGNAL_TIMEOUT_MS))
    fail(`粘贴${what}：${PASTE_COMMAND} 没有执行完；${seenSince(session.probe, mark)}`)
  await expectStream(session, expected, `粘贴${what}`)
}

/** 复制期间接住写进剪贴板的内容：别的类型（SDK 的内部片段）与真实的浏览器一样拒绝，SDK 随后改写不带它的一份 */
async function copied(session: DocSession, input: HTMLElement): Promise<PastedContent> {
  let content: PastedContent | undefined
  const read = async (item: ClipboardItem, type: string): Promise<string> => item.types.includes(type) ? (await item.getType(type)).text() : ''
  const clipboard = {
    write: async (items: readonly ClipboardItem[]): Promise<void> => {
      const [item] = items
      if (item === undefined || item.types.some(type => !['text/plain', 'text/html'].includes(type)))
        throw new DOMException('只收网页内容与纯文字', 'NotAllowedError')
      content = { html: await read(item, 'text/html'), text: await read(item, 'text/plain') }
    },
    // SDK 认不认剪贴板的接口，看的是有没有读纯文字的方法；没有就改用 execCommand。复制不会调它
    readText: async (): Promise<string> => '',
  }
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: clipboard })
  try {
    const mark = lastSeq(session.probe)
    pressKeys(input, DOC_KEYS.copy)
    if (!await waitFor(() => content !== undefined, SIGNAL_TIMEOUT_MS))
      fail(`按了复制的快捷键，没有内容写进剪贴板；${seenSince(session.probe, mark)}`)
  }
  finally {
    Reflect.deleteProperty(navigator, 'clipboard')
  }
  return content ?? {}
}

/** doc-paste 的各项（见文件开头）；进入编辑没有成功时余下的不做。本平台的内容那一项要用网页那一项粘贴进来的一段 */
export async function pasteScenario(session: DocSession): Promise<void> {
  if (!await checkDocEditing(session, { mode: 'held' }))
    return
  const { probe } = session
  const sample = bodyOf(session.opened).dataStream
  const { web, textOnly, own } = DOC_PASTE
  const requests = watchRequestsTo(web.thirdParty)
  try {
    // 放在最前面、正文靠上的地方：要点粘贴之后浮出来的按钮，这样粘贴不会引起滚动（滚动时按钮跟不跟得上由 paste.spec.ts 核对，补丁 UR-065）
    await check(session, 'paste.text-only', async () => {
      const { input, at } = await emptyParagraphAfter(session, textOnly.anchor)
      const base = streamOf(session)
      const mark = lastSeq(probe)
      if (!pasteContent(input, textOnly))
        fail('粘贴带格式的两段：SDK 没有接住粘贴')
      const trigger = (): HTMLElement | undefined => floatingButton('粘贴选项')
      if (!await waitFor(() => has(probe, mark, 'executed', PASTE_COMMAND) && trigger() !== undefined, SIGNAL_TIMEOUT_MS))
        fail(`粘贴带格式的两段之后没有出现“粘贴选项”；${seenSince(probe, mark)}`)
      const button = trigger()
      if (button !== undefined) {
        const point = centerOf(button)
        pointerDownAt(button, point.x, point.y)
      }
      const option = (): HTMLElement | undefined => byRole('menuitemcheckbox', { name: '仅保留文本' }).find(isShown)
      if (!await waitFor(() => option() !== undefined, SIGNAL_TIMEOUT_MS))
        fail('点开“粘贴选项”，里面没有“仅保留文本”')
      const changed = lastSeq(probe)
      option()?.click()
      if (!await waitFor(() => has(probe, changed, 'executed', CHANGE_MODE_COMMAND), SIGNAL_TIMEOUT_MS))
        fail(`选了“仅保留文本”，${CHANGE_MODE_COMMAND} 没有执行完；${seenSince(probe, changed)}`)
      await expectStream(session, insertedAt(base, at, textOnly.text.replaceAll('\n', '\r')), '改成“仅保留文本”')
      // SDK 照光标处写全字体、字号与颜色，粗、斜这些不带
      const styled = bodyOf(probe.snapshot()).textRuns?.filter(run => run.st >= at && run.ed <= at + textOnly.text.length && Object.keys(run.ts ?? {}).some(key => !['ff', 'fs', 'cl'].includes(key))) ?? []
      if (styled.length > 0)
        fail(`改成“仅保留文本”之后还有原来的样式：${JSON.stringify(styled)}`)
      return `“${textOnly.anchor}”之后新起的空段落里粘贴带格式的两段，从“粘贴选项”里改成“仅保留文本”：只剩文字与分段`
    }, PASTE_CHECK_MS)
    const pasted = await check(session, 'paste.web', async () => {
      const { input, at } = await emptyParagraphAfter(session, web.anchor)
      await paste(session, input, web, insertedAt(streamOf(session), at, docPastedWeb()), '网页内容')
      const problems = docPasteFormatProblems(bodyOf(probe.snapshot()), 1)
      if (problems.length > 0)
        fail(`粘贴网页内容之后：${problems.join('；')}`)
      const notice = DOC_PASTE_TEXTS.images(1)
      if (!await waitFor(() => session.toasts.texts().some(text => text.includes(notice)), SIGNAL_TIMEOUT_MS))
        fail(`外站的图片没有带进来，应当说明“${notice}”；弹出的是 ${session.toasts.texts().map(text => `“${text}”`).join('、') || '没有'}`)
      return `“${web.anchor}”之后新起的空段落里粘贴网页内容：标题 2、粗体、链接、项目符号与 2×2 的表格都在，外站的图片去掉并说明`
    }, PASTE_CHECK_MS)
    // 本平台的内容这一项复制的是网页那一项粘贴进来的一段
    if (pasted) {
      await check(session, 'paste.own', async () => {
        const base = streamOf(session)
        await focusDoc(session)
        await select(session, own.text, 0, own.text.length)
        const content = await copied(session, await focusDoc(session))
        if (content.text !== own.text)
          fail(`选中“${own.text}”复制，剪贴板里的纯文字是“${content.text ?? ''}”`)
        const at = paragraphEndOf(base, own.after) + 1
        const input = await caretAt(session, at, `“${own.after}”之后的空段落`)
        await paste(session, input, content, insertedAt(base, at, own.text), '本平台复制的一段')
        const problems = docPasteFormatProblems(bodyOf(probe.snapshot()), 2)
        if (problems.length > 0)
          fail(`粘贴本平台复制的一段之后：${problems.join('；')}`)
        return `选中刚粘贴的“${own.text}”，按快捷键复制（剪贴板用替身接住），粘贴到“${own.after}”之后的空段落：文字、粗体与链接都在`
      }, PASTE_CHECK_MS)
    }
    await check(session, 'paste.no-requests', async () => {
      const seen = requests.seen()
      if (seen.length > 0)
        fail(`页面去取了外站的图片：${seen.join('、')}`)
      return `没有去取 ${web.thirdParty} 上的图片`
    })
  }
  finally {
    requests.dispose()
  }
  await checkSaveButton(session, { problems: stored => docPasteProblems(stored, sample), wrong: '服务器上存下的内容不对', right: '正文与格式是 doc-paste 各项的结果' })
}
