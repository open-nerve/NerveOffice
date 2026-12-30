// 文字文档的输入法 E2E 的助手（M6-P3 S2 spec §4、§5.2）。
// - DEF-013 的五份记录：E2E 在 Node 里读 web 的单元测试用的同一批副本（apps/web 的 editor/testing/def013-records/），经与页面自检共用的
//   转换（ime-records.ts，不引用任何模块）得到回放；
// - 合成的输入法事件：在页面里向 SDK 的隐藏输入框派发（同页面自检的 doc-selftest-input.ts，E2E 引用不到它：它引用页面自检的 DOM 工具，
//   组字的两种提交顺序在这里照同样的序列写）；回放按记录里的间隔分组（replayGroups）；
// - 撤销、重做按 Univer 的快捷键，等命令执行完。
// 用到探针（只在测试构建里）：调用方的用例打上 @test-build
import type { ElementHandle, Page } from '@playwright/test'
import type { CompositionOrder, CompositionSegment, ImeReplay, ReplayEvent } from '../../../apps/web/src/editor/testing/ime-records.ts'
import type { DocTextRun } from './doc-format.ts'
import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { DEF013_RECORDS, imeReplayOf } from '../../../apps/web/src/editor/testing/ime-records.ts'
import { startComposition } from './composition.ts'
import { docCommandMark, docContentOf, waitForDocCommand } from './doc-probe.ts'
import { pressUniverShortcut } from './keyboard.ts'

/** 五份记录的副本所在的目录：每份是 <名字>.json（名字见 DEF013_RECORDS） */
export const DEF013_COPIES = new URL('../../../apps/web/src/editor/testing/def013-records/', import.meta.url)

/** 读副本、转换成回放，按 DEF013_RECORDS 的顺序 */
export function def013Replays(): ImeReplay[] {
  return DEF013_RECORDS.map(({ name }) => imeReplayOf(name, JSON.parse(readFileSync(new URL(`${name}.json`, DEF013_COPIES), 'utf8'))))
}

// ---- 要派发的事件 ----

/** 派发在隐藏输入框上的一个事件（可以序列化，交给页面） */
export type ImeStep
  = | { readonly type: 'compositionstart' | 'compositionupdate' | 'compositionend', readonly data: string }
    | { readonly type: 'beforeinput' | 'input', readonly inputType: string, readonly data: string | null, readonly isComposing: boolean }
    | { readonly type: 'keydown' | 'keyup', readonly key: string, readonly code: string, readonly keyCode: number, readonly isComposing: boolean, readonly shift: boolean }

/** 一组：在同一个任务里派发；组与组之间让出一个宏任务 */
export type ImeGroup = readonly ImeStep[]

/** 组字中的一步：输入法里的文字变成 text（update 与 insertCompositionText 的 input） */
function composingStep(text: string): ImeStep[] {
  return [{ type: 'compositionupdate', data: text }, { type: 'input', inputType: 'insertCompositionText', data: text, isComposing: true }]
}

/** 组字开始，之后输入法里的文字依次变成 updates 的各项：每项一组，第一项与开始同一组（真实的记录里两者同在一个任务里） */
export function composingGroups(updates: readonly string[]): ImeGroup[] {
  const [first, ...rest] = updates
  const start: ImeStep = { type: 'compositionstart', data: '' }
  if (first === undefined)
    return [[start]]
  return [[start, ...composingStep(first)], ...rest.map(composingStep)]
}

/**
 * 选定 commit、组字结束：一组（原生在同一个任务里派发）。Chrome 的顺序先派发文字为最终文字的 update 再派发 end；WebKit 的顺序是删除与插入
 * 组字文字的 input，之后 end，最后一次 update 仍是组字中的文字（spec §1.3）
 */
export function commitGroup(order: CompositionOrder, commit: string): ImeGroup {
  const end: ImeStep = { type: 'compositionend', data: commit }
  if (order === 'chrome')
    return [...composingStep(commit), end]
  return [
    { type: 'input', inputType: 'deleteCompositionText', data: null, isComposing: true },
    { type: 'input', inputType: 'insertFromComposition', data: commit, isComposing: true },
    end,
  ]
}

/** 一个按键：key、code 与松开时的 keyCode（按下时是 229） */
export interface PunctuationKey {
  readonly key: string
  readonly code: string
  readonly keyCode: number
}

/**
 * 按 Safari 的序列输入中文标点 text（DEF-013 的 d9rkox，spec §1.3）：insertText 的 beforeinput 与 input 一组，之后 keyCode 229、isComposing
 * 为假的按下一组（记录里晚约 11 ms），松开一组（原来的 keyCode）
 */
export function safariPunctuationGroups(text: string, key: PunctuationKey): ImeGroup[] {
  const { key: name, code, keyCode } = key
  return [
    [
      { type: 'beforeinput', inputType: 'insertText', data: text, isComposing: false },
      { type: 'input', inputType: 'insertText', data: text, isComposing: false },
    ],
    [{ type: 'keydown', key: name, code, keyCode: 229, isComposing: false, shift: false }],
    [{ type: 'keyup', key: name, code, keyCode, isComposing: false, shift: false }],
  ]
}

/**
 * 回放里两条事件的间隔不到它（毫秒）时看作同一个任务里的：Safari 的记录按整毫秒记，同一次提交的几个事件相隔 0～1 毫秒；
 * 回放不按记录的间隔等（不必花上人打字的时间），只在组与组之间让出一个宏任务
 */
export const REPLAY_TASK_GAP_MS = 2

/** 回放里的一条事件对应的派发（字段原样） */
function replayStep(event: ReplayEvent): ImeStep {
  if ('keyCode' in event)
    return { type: event.type, key: event.key, code: event.code, keyCode: event.keyCode, isComposing: event.isComposing, shift: event.shift }
  if ('inputType' in event)
    return { type: event.type, inputType: event.inputType, data: event.data, isComposing: event.isComposing }
  return { type: event.type, data: event.data }
}

/**
 * 回放一次组字（segment，spec §4 的分段）要派发的事件，按记录里的间隔分组（REPLAY_TASK_GAP_MS）。不派发 standard 来源的事件（S3 的 `/` 用）
 * 与按着 Meta 的按键（记录里的快捷键）；段里有目标不是隐藏输入框的事件时报错（回放只派发在隐藏输入框上）
 */
export function replayGroups(replay: ImeReplay, segment: CompositionSegment): ImeGroup[] {
  const groups: ImeStep[][] = []
  let previous: ReplayEvent | undefined
  for (let index = segment.from; index < segment.to; index += 1) {
    const event = replay.events[index]
    if (event === undefined)
      throw new Error(`DEF-013 回放 ${replay.name}：组字的范围 [${segment.from}, ${segment.to}) 超出了 events`)
    if (event.source === 'standard' || ('meta' in event && event.meta))
      continue
    if (event.target !== 'hidden-input')
      throw new Error(`DEF-013 回放 ${replay.name} 的 events[${index}]（${event.type}）：目标不是隐藏输入框（${event.target.element}）`)
    const group = groups.at(-1)
    if (group === undefined || previous === undefined || event.at - previous.at >= REPLAY_TASK_GAP_MS)
      groups.push([replayStep(event)])
    else
      group.push(replayStep(event))
    previous = event
  }
  return groups
}

// ---- 在页面里派发 ----

/**
 * 在文字文档的隐藏输入框上依次派发几组事件（spec §5.2 的驱动，写法同页面自检的 doc-selftest-input.ts）：
 * - 合成事件不是可信的输入，浏览器不替它插入文字：insertText 的 input 先把文字写进输入框再派发（SDK 在 input 里读输入框的文字、清空它）；
 *   组字的文字 SDK 取自事件的 data，不写；
 * - 每个事件之后清空微任务：SDK 在异步流程里记下组字的文字（spec §1.1），原生派发时每个监听器之后都有微任务检查点，脚本的 dispatchEvent 没有；
 * - 组内在同一个任务里派发；组与组之间让出一个宏任务（MessageChannel：时间经 page.clock 停住时照样让得出去）。归一排下的补发计时器
 *   到没到点都行：之后的任何事件到达时先补发（spec §3.3），停住时间的用例另拨时钟让它到点；
 * - 组字相关的 beforeinput 不能取消（Input Events 的规定），别的可以；被取消的 beforeinput 之后不派发同一种 input（浏览器不执行它）
 *
 * inputId：派发到哪个隐藏输入框（docs-ui 给编辑器建的元素的 id，`__editor_` 加编辑器的单元 id）。不给时是探针给出的这份文字文档的；
 * 表格的单元格编辑器与编辑栏给它们的 id（DEF-097，specs/editor/ime.spec.ts）。
 * thenClick：派发完最后一组、在同一个任务里调用它的 click()——只派发 click，没有 pointerdown、mousedown 与失焦，归一排下的补发（下一个宏任务）
 * 还没到点。例如"退出编辑"：退出恰在补发的组字结束发出之前开始（M6-P3 S10）
 */
export async function dispatchImeGroups(page: Page, groups: readonly ImeGroup[], options: { readonly inputId?: string, readonly thenClick?: ElementHandle<HTMLElement | SVGElement> } = {}): Promise<void> {
  await page.evaluate(async ({ all, inputId, click }) => {
    const docUnitId = inputId === null ? window.__nerveDocProbe?.document.getId() : undefined
    const id = inputId ?? (docUnitId === undefined ? undefined : `__editor_${docUnitId}`)
    const input = id === undefined ? null : document.getElementById(id)
    if (input === null) {
      throw new Error(inputId === null
        ? '页面里没有文字文档的隐藏输入框：要跑测试构建（web 的 build:e2e），而且编辑器已经就绪'
        : `页面里没有隐藏输入框 ${inputId}：编辑器还没有就绪，或者 SDK 改了它的 id`)
    }
    // 每个事件之后让出的微任务轮数：SDK 记下组字的那一段是几层 async，留出几倍的余量（同页面自检）
    const drain = async (): Promise<void> => {
      for (let turn = 0; turn < 20; turn += 1)
        await Promise.resolve()
    }
    const nextTask = async (): Promise<void> => new Promise((resolve) => {
      const channel = new MessageChannel()
      channel.port1.onmessage = () => {
        channel.port1.close()
        resolve()
      }
      channel.port2.postMessage(null)
    })
    const uncancelable = new Set(['insertCompositionText', 'deleteCompositionText', 'insertFromComposition'])
    let canceled: string | undefined
    for (const [index, group] of all.entries()) {
      if (index > 0)
        await nextTask()
      for (const step of group) {
        if (step.type === 'input' && step.inputType === canceled) {
          canceled = undefined
          continue
        }
        canceled = undefined
        let event: Event
        if ('keyCode' in step) {
          event = new KeyboardEvent(step.type, { key: step.key, code: step.code, isComposing: step.isComposing, shiftKey: step.shift, bubbles: true, cancelable: true, composed: true })
          // keyCode 是遗留的只读属性，构造参数里不一定认（各浏览器不同）：在这个事件对象上定义它（同页面自检的 selftest-dom.ts）
          const { keyCode } = step
          Object.defineProperty(event, 'keyCode', { get: () => keyCode })
          Object.defineProperty(event, 'which', { get: () => keyCode })
        }
        else if ('inputType' in step) {
          if (step.type === 'input' && step.inputType === 'insertText')
            input.textContent = step.data ?? ''
          const cancelable = step.type === 'beforeinput' && !uncancelable.has(step.inputType)
          event = new InputEvent(step.type, { inputType: step.inputType, data: step.data, isComposing: step.isComposing, bubbles: true, cancelable, composed: true })
        }
        else {
          event = new CompositionEvent(step.type, { data: step.data, bubbles: true, composed: true })
        }
        input.dispatchEvent(event)
        if (step.type === 'beforeinput' && event.defaultPrevented)
          canceled = step.inputType
        await drain()
      }
    }
    if (click !== null) {
      if (!(click instanceof HTMLElement))
        throw new Error('thenClick 不是 HTML 元素')
      click.click()
    }
  }, { all: groups, inputId: options.inputId ?? null, click: options.thenClick ?? null })
}

/** 一次组字：输入法里的文字依次是 updates，选定 commit */
export interface ImeComposition {
  readonly updates: readonly string[]
  readonly commit: string
}

/** 组字并按 order 的顺序提交（开始与各步、提交各在一组） */
export async function composeInDoc(page: Page, order: CompositionOrder, composition: ImeComposition): Promise<void> {
  await dispatchImeGroups(page, [...composingGroups(composition.updates), commitGroup(order, composition.commit)])
}

/** 有键盘焦点的隐藏输入框的 id */
async function focusedInputId(page: Page): Promise<string> {
  return page.evaluate(() => document.activeElement?.id ?? '')
}

/**
 * 拼音没选词就切到别的应用，再切回来（DEF-168），之后由用例接着打字。在有键盘焦点的隐藏输入框里：组字；窗口失去焦点，输入框仍是页面的当前元素；
 * 组字随后结束；窗口得到焦点。两个内核的失焦、得焦都是用例派发的。Chrome 的先后取自 2026-12-30 关掉焦点模拟、切到另一个标签页的记录，
 * blur、focusout 后约 1 毫秒结束组字（P6 实施记录）。WebKit 按 FocusController 的源码模拟失焦时只发 blur，真实 Safari 的先后待人工核对。
 * 浏览器结束组字时，组字的文字还在输入框里才派发 compositionend：Chromium 的组字经 CDP，由浏览器自己判断；WebKit 没有驱动输入法的接口，
 * 照这条规则合成。SDK 收到 blur 就清空输入框，组字就是这样断的
 */
export async function composeAcrossWindowSwitch(page: Page, browserName: string, composition: ImeComposition): Promise<void> {
  const { updates, commit } = composition
  const windowFocus = async (...types: readonly ('blur' | 'focusout' | 'focus' | 'focusin')[]): Promise<void> => page.evaluate((types) => {
    for (const type of types)
      document.activeElement?.dispatchEvent(new FocusEvent(type, { bubbles: type === 'focusout' || type === 'focusin', composed: true }))
  }, types)
  if (browserName === 'chromium') {
    const native = await startComposition(page, browserName)
    for (const text of updates)
      await native.update(text)
    await windowFocus('blur', 'focusout')
    await native.commit(commit)
    await windowFocus('focus', 'focusin')
  }
  else {
    const inputId = await focusedInputId(page)
    await dispatchImeGroups(page, composingGroups(updates), { inputId })
    const composing = await page.evaluateHandle((text) => {
      const node = document.createTextNode(text)
      document.activeElement?.append(node)
      return node
    }, updates.at(-1) ?? '')
    await windowFocus('blur')
    if (await composing.evaluate(node => node.isConnected))
      await dispatchImeGroups(page, [commitGroup('webkit', commit)], { inputId })
    await windowFocus('focus')
  }
}

/**
 * 在有键盘焦点的隐藏输入框里打拼音，没选词，键盘焦点就移到页面别处（DEF-168），之后由用例点回来接着打字。用合成的组字模拟旧版 WebKit
 * 的一种情况。焦点先移走，组字后收尾，那时没有当前元素，compositionend 没有派发（WebKit bug 304068）
 */
export async function composeThenLeaveInput(page: Page, updates: readonly string[]): Promise<void> {
  const inputId = await focusedInputId(page)
  await dispatchImeGroups(page, composingGroups(updates), { inputId })
  await page.locator(`[id="${inputId}"]`).evaluate(input => input.blur())
}

/**
 * 让网页收到自动化点击时仍在组字。Chromium 内核经 CDP 组字和点击，绕过系统鼠标按下时浏览器先请求提交组字的步骤。
 * WebKit 用合成事件。两者都不能证明真实输入法在点击前没有提交字母。
 */
export async function composeHalfway(page: Page, browserName: string, updates: readonly string[]): Promise<void> {
  if (browserName === 'chromium') {
    const native = await startComposition(page, browserName)
    for (const text of updates)
      await native.update(text)
  }
  else {
    await dispatchImeGroups(page, composingGroups(updates), { inputId: await focusedInputId(page) })
  }
}

/**
 * DEF-170：系统 WebKit 在撤回高亮组字时，移除选区时没收到结束，恢复光标时才同步收到空的结束。
 * 只给这次组字的输入框补这一个事件，交回查询函数供用例确认它确实发生了。
 */
export async function endOnCaretRestore(page: Page): Promise<() => Promise<boolean>> {
  const ended = await page.evaluateHandle(() => {
    const selection = window.getSelection()
    const input = document.activeElement
    if (selection === null || input === null || !input.id.startsWith('__editor_'))
      throw new Error('没有正在组字的隐藏输入框')
    const collapse = selection.collapse.bind(selection)
    let sent = false
    selection.collapse = (node, offset) => {
      collapse(node, offset)
      if (!sent && node === input) {
        sent = true
        Reflect.deleteProperty(selection, 'collapse')
        input.dispatchEvent(new CompositionEvent('compositionend', { data: '', bubbles: true, composed: true }))
      }
    }
    return () => sent
  })
  return async () => ended.evaluate(read => read())
}

// ---- 撤销、重做 ----

/** 按 Univer 的快捷键撤销一次（主修饰键按页面的平台取），等它执行完 */
export async function undoByShortcut(page: Page): Promise<void> {
  const mark = await docCommandMark(page)
  await pressUniverShortcut(page, 'Z')
  await waitForDocCommand(page, mark, { phase: 'executed', id: 'univer.command.undo' })
}

/** 按 Univer 的快捷键重做一次：两种平台都有的 Ctrl/Cmd+Y（Cmd+Shift+Z 只注册在苹果的平台，同 read-only.spec.ts），等它执行完 */
export async function redoByShortcut(page: Page): Promise<void> {
  const mark = await docCommandMark(page)
  await pressUniverShortcut(page, 'Y')
  await waitForDocCommand(page, mark, { phase: 'executed', id: 'univer.command.redo' })
}

// ---- 比较用的内容 ----

/** 正文里的一段样式：SDK 的 ITextRun，位置与 ts 之外还可能有 sId 等字段 */
type TextRunLike = DocTextRun & Readonly<Record<string, unknown>>

/** 两段的样式相同：位置之外的字段都按值相同，ts 没有时当作空对象（同 SDK core 的 isSameStyleTextRun） */
function sameStyle(a: TextRunLike, b: TextRunLike): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  return [...keys].every(key => key === 'st' || key === 'ed' || (key === 'ts' ? isDeepStrictEqual(a.ts ?? {}, b.ts ?? {}) : isDeepStrictEqual(a[key], b[key])))
}

/** 合并首尾相接、样式相同的段（同 SDK core 的 normalizeTextRuns 的合并；那里另去掉空的段，这里不需要） */
export function mergedTextRuns(runs: readonly TextRunLike[]): TextRunLike[] {
  const merged: TextRunLike[] = []
  for (const run of runs) {
    const previous = merged.at(-1)
    if (previous !== undefined && previous.ed >= run.st && run.ed >= previous.st && sameStyle(previous, run))
      merged[merged.length - 1] = { ...run, st: previous.st, ed: run.ed }
    else
      merged.push(run)
  }
  return merged
}

/**
 * 比较用的内容：docContentOf 的口径，正文的 textRuns 合并首尾相接、样式相同的段（mergedTextRuns）。
 * SDK 1.0.1 删除文字时不合并（core 的 deleteTextRuns；插入时才整份规范化）：输入的字带主题的文字颜色（docs-ui 的
 * DocMenuStyleService.getDefaultStyle），与两边的样式不同、不合并，在粗体中间输入再撤销，粗体就留成两段，逐字的样式与之前相同。
 * 键入与组字一样（2026-12-11 实测，P3 实施记录 S2 第 4 批），不是输入法的问题；这里按逐字的样式比较，不把这种拆分算作不同
 */
export function comparableDocContent(snapshotText: string): unknown {
  const content = docContentOf(snapshotText) as { readonly body?: { readonly textRuns?: readonly TextRunLike[] } }
  const textRuns = content.body?.textRuns
  if (textRuns === undefined)
    return content
  return { ...content, body: { ...content.body, textRuns: mergedTextRuns(textRuns) } }
}

/** 同上，另外去掉段落的 id：新起的一段、撤销时合回去的一段，SDK 都给一个随机的 id，与内容无关 */
export function contentWithoutParagraphIds(snapshotText: string): unknown {
  return JSON.parse(JSON.stringify(comparableDocContent(snapshotText)), (key: string, value: unknown) => (key === 'paragraphId' ? undefined : value)) as unknown
}
