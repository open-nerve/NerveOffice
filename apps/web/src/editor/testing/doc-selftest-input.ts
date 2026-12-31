// 文字文档页面自检在正文上的操作（M6-P2 S10 spec §3，只在测试构建里，随 ./doc-selftest.ts 动态引入）：合成的输入、组字与粘贴，
// SDK 的消息，功能区的项。通用的指针、按键与按角色找元素在 ./selftest-dom.ts（表格的自检也用）。
// - 合成的输入照 M0 的做法（spikes/m0/e2e/p5-helpers.ts）：事件都派发在 SDK 的隐藏输入框上（docs-ui 的 __editor_<unitId>，SDK 在它上面
//   监听 input、组合事件与粘贴）。合成事件不是可信的输入，浏览器不替它插入文字：打字时先把文字写进输入框，SDK 在 input 里读它、清空它；
// - 组字：浏览器派发原生事件时每个监听器执行完都会清空微任务队列，脚本里的 dispatchEvent 是同步的、不会。SDK 在异步流程里记下这一次组字的
//   文字（docs-ui 的 DocIMEInputController._updateContent 等 ime-input 的命令执行完才记），所以每个事件之后清空一次微任务（近似）；同一次提交的
//   几个事件之间不让出宏任务（原生在同一个任务里派发，M0 P5 审查 G5）。提交的顺序 Chromium 系与 WebKit 不同（各浏览器实测，M0 的 P5）；
// - 粘贴同 E2E 的 support/doc-read-only.ts（pasteIntoDoc）：派发 ClipboardEvent，剪贴板里是网页内容与纯文字（纯文字的另有 pasteText）；
// - 按键的打字（typeKey）与 Safari 中文标点的序列（safariPunctuation，M6-P3 S7 的 doc-slash；同 E2E 的 support/doc-ime.ts）；
// - SDK 的消息（ui 的消息与通知都是 sonner 的 toast，每条一个元素，与 E2E 的 support/shortcut-sweep.ts 的 TOAST 相同）：按弹出的先后记下文字；
// - 功能区的项按 data-u-command（ui 的工具栏项带它，值是菜单项的 id；表格的自检已经这样用），只在看得见的工具栏里找（功能区放不下时
//   收进“更多”的项看不见），不用 SDK 的 DOM 标记 data-u-comp（它只在 internal-api 登记，lint 拦下）。
import type { DocEditorProbe } from './doc-probe.ts'
import type { CompositionOrder } from './ime-records.ts'
import type { KeyCombo } from './selftest-dom.ts'
import { byRole, dispatchKey, isVisible } from './selftest-dom.ts'

/** 文字文档的主画布（docs-ui 的 DOC_MAIN_CANVAS_ID，没有单元的后缀；与 E2E 的 support/doc-probe.ts 相同） */
export const DOC_CANVAS_SELECTOR = 'canvas#univer-doc-main-canvas'

export function docCanvas(surface: HTMLElement): HTMLCanvasElement | null {
  return surface.querySelector<HTMLCanvasElement>(DOC_CANVAS_SELECTOR)
}

/** SDK 的隐藏输入框（id 是 __editor_ 加文档的 unitId），在编辑器的容器里；没有时 null */
export function docInputOf(surface: HTMLElement, unitId: string): HTMLElement | null {
  const input = document.getElementById(`__editor_${unitId}`)
  return input !== null && surface.contains(input) ? input : null
}

/** 光标左上角往下几像素：落在这一行的文字上（行高总比它大；同 E2E 的 support/doc-format.ts 的 LINE_INSET） */
export const LINE_INSET = 6

/** 看这一行时往左右各看多远（像素）：比页面宽就行 */
const LINE_REACH = 10_000

/**
 * 量到的光标位置（SDK 隐藏输入框的左上角）左右两边画的，是不是 text 的第 offset 个字前后的两个字。正文还在重新排版时，SDK 先记下选区、
 * 排好了才挪输入框（docs-ui 1.0.1 的 DocSelectionRenderService.replaceDocRanges），只看输入框停没停稳，会把没挪走的旧位置当作到了。
 * 只用在这两个字画在同一行、中间没有不画出来的字符的地方：换行处、链接的两头，左右总有一边对不上
 */
export function caretStandsAt(textIn: DocEditorProbe['textIn'], caret: { readonly x: number, readonly y: number }, text: string, offset: number): boolean {
  const line = { y: caret.y + LINE_INSET, width: LINE_REACH, height: 2 }
  const after = textIn({ ...line, x: caret.x })
  const before = textIn({ ...line, x: caret.x - LINE_REACH })
  if (after === undefined || before === undefined)
    return false
  return after.startsWith(text.charAt(offset)) && (offset === 0 || before.endsWith(text.charAt(offset - 1)))
}

/** 用到的组合键（主修饰键按 Univer 对平台的判断取，./selftest-dom.ts 的 pressKeys）。重做按两种平台都有的 Ctrl/Cmd+Y：Cmd+Shift+Z 只注册在苹果的平台 */
export const DOC_KEYS = {
  backspace: { key: 'Backspace', code: 'Backspace', keyCode: 8 },
  arrowRight: { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 },
  bold: { key: 'b', code: 'KeyB', keyCode: 66, primary: true },
  undo: { key: 'z', code: 'KeyZ', keyCode: 90, primary: true },
  redo: { key: 'y', code: 'KeyY', keyCode: 89, primary: true },
  slash: { key: '/', code: 'Slash', keyCode: 191 },
  enter: { key: 'Enter', code: 'Enter', keyCode: 13 },
  escape: { key: 'Escape', code: 'Escape', keyCode: 27 },
  arrowUp: { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 },
  copy: { key: 'c', code: 'KeyC', keyCode: 67, primary: true },
} as const satisfies Readonly<Record<string, KeyCombo>>

// ---- 打字 ----

/**
 * 打字（同 M0 的 plainInsert）：派发 beforeinput；没有被取消就把文字写进输入框，再派发 input（insertText）。交回有没有派发 input
 * （beforeinput 被取消时浏览器不插入，也没有 input 事件）
 */
export function typeText(input: HTMLElement, text: string): boolean {
  const before = new InputEvent('beforeinput', { data: text, inputType: 'insertText', bubbles: true, cancelable: true, composed: true })
  input.dispatchEvent(before)
  if (before.defaultPrevented)
    return false
  input.textContent = text
  input.dispatchEvent(new InputEvent('input', { data: text, inputType: 'insertText', bubbles: true, composed: true }))
  return true
}

/** 一个小写字母的键：key 是这个字母，code 是 Key 加大写字母，keyCode 是大写字母的码（浏览器的 KeyboardEvent） */
export function letterKey(letter: string): KeyCombo {
  if (!/^[a-z]$/.test(letter))
    throw new Error(`只认小写字母：${JSON.stringify(letter)}`)
  const upper = letter.toUpperCase()
  return { key: letter, code: `Key${upper}`, keyCode: upper.charCodeAt(0) }
}

/**
 * 按键打一个小写字母（同真实的按键）：按下这个键，派发 beforeinput 与 input（typeText），松开。交回有没有派发 input（beforeinput 被取消时没有）
 */
export function typeKey(input: HTMLElement, letter: string): boolean {
  const key = letterKey(letter)
  dispatchKey(input, 'keydown', key)
  const typed = typeText(input, letter)
  dispatchKey(input, 'keyup', key)
  return typed
}

/** 让出一个宏任务（MessageChannel，同 E2E 的 support/doc-ime.ts：真实的事件序列里各组在不同的任务里） */
async function nextTask(): Promise<void> {
  return new Promise((resolve) => {
    const channel = new MessageChannel()
    channel.port1.onmessage = () => {
      channel.port1.close()
      resolve()
    }
    channel.port2.postMessage(null)
  })
}

/**
 * Safari 中文标点的序列（M6-P3 S3 spec §1.2，同 E2E 的 support/doc-ime.ts 的 safariPunctuationGroups）：insertText 的 beforeinput 与 input
 * （beforeinput 被取消时浏览器不插入，也没有 input），下一个任务里是 keyCode 229 的按下（输入法处理过的键），再下一个任务里松开（keyCode 是这个键的）。
 * 交回 beforeinput 有没有被取消
 */
export async function safariPunctuation(input: HTMLElement, text: string, key: KeyCombo): Promise<boolean> {
  const canceled = !typeText(input, text)
  await nextTask()
  dispatchKey(input, 'keydown', { ...key, keyCode: 229 })
  await nextTask()
  dispatchKey(input, 'keyup', key)
  return canceled
}

// ---- 组字 ----
// 提交的顺序按浏览器选：判定（compositionOrderOf）在 ./ime-records.ts，DEF-013 记录的转换按同一个判定认出记录的浏览器（M6-P3 S2 spec §4）

/** 要派发的一个事件 */
export type InputStep
  = | { readonly event: 'compositionstart' | 'compositionupdate' | 'compositionend', readonly data: string }
    | { readonly event: 'input', readonly inputType: 'insertCompositionText' | 'deleteCompositionText' | 'insertFromComposition', readonly data: string | null }

/** 组字开始 */
export function compositionStartEvents(): InputStep[] {
  return [{ event: 'compositionstart', data: '' }]
}

/** 组字中的一步：输入法里的文字变成 text */
export function compositionStepEvents(text: string): InputStep[] {
  return [{ event: 'compositionupdate', data: text }, { event: 'input', inputType: 'insertCompositionText', data: text }]
}

/** 选定 commit、组合结束 */
export function compositionCommitEvents(order: CompositionOrder, commit: string): InputStep[] {
  if (order === 'chrome')
    return [{ event: 'compositionupdate', data: commit }, { event: 'input', inputType: 'insertCompositionText', data: commit }, { event: 'compositionend', data: commit }]
  return [{ event: 'input', inputType: 'deleteCompositionText', data: null }, { event: 'input', inputType: 'insertFromComposition', data: commit }, { event: 'compositionend', data: commit }]
}

function eventOf(step: InputStep): Event {
  if (step.event === 'input')
    return new InputEvent('input', { data: step.data, inputType: step.inputType, isComposing: true, bubbles: true, composed: true })
  return new CompositionEvent(step.event, { data: step.data, bubbles: true, composed: true })
}

/** 每个事件之后让出的微任务轮数：SDK 记下组字的那一段是几层 async（命令服务的执行与命令本身），留出几倍的余量（同 M0） */
const MICROTASK_TURNS = 20

async function drainMicrotasks(): Promise<void> {
  for (let turn = 0; turn < MICROTASK_TURNS; turn += 1)
    await Promise.resolve()
}

/** 依次派发，每个事件之后清空微任务、之间不让出宏任务（见文件开头）。交回最后一个事件派发完的时刻（清空微任务之前，performance.now()） */
export async function dispatchInputSteps(target: EventTarget, steps: readonly InputStep[]): Promise<number> {
  let last = performance.now()
  for (const step of steps) {
    target.dispatchEvent(eventOf(step))
    last = performance.now()
    await drainMicrotasks()
  }
  return last
}

// ---- 粘贴 ----

/** 剪贴板里的内容 */
export interface PastedContent {
  readonly html?: string
  readonly text?: string
}

/**
 * 粘贴（合成的 ClipboardEvent）。交回页面有没有处理它：docs-ui 的剪贴板一收到粘贴就取消浏览器的默认粘贴（不论能不能改），
 * 所以这是“粘贴到了 SDK”的正面信号；能不能改由命令日志判断
 */
export function pasteContent(target: EventTarget, { html, text }: PastedContent): boolean {
  const data = new DataTransfer()
  if (html !== undefined)
    data.setData('text/html', html)
  if (text !== undefined)
    data.setData('text/plain', text)
  const event = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true, composed: true })
  target.dispatchEvent(event)
  return event.defaultPrevented
}

/** 粘贴纯文字 */
export function pasteText(target: EventTarget, text: string): boolean {
  return pasteContent(target, { text })
}

// ---- SDK 的消息 ----

/** SDK 的消息：sonner 的 toast，每条一个元素 */
const TOAST_SELECTOR = '[data-sonner-toast]'

export interface ToastWatch {
  /** 开始看之后弹出的每条消息的文字，按先后（同一条不会再加一次元素） */
  readonly texts: () => readonly string[]
  readonly dispose: () => void
}

/** 从现在起记下每条弹出的消息（与 E2E 的 guards.spec.ts 的 recordMessages 同样的看法） */
export function watchToasts(root: Node = document.body): ToastWatch {
  const texts: string[] = []
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (!(node instanceof Element))
          continue
        for (const toast of node.matches(TOAST_SELECTOR) ? [node] : node.querySelectorAll(TOAST_SELECTOR))
          texts.push((toast.textContent ?? '').replace(/\s+/g, ' ').trim())
      }
    }
  })
  observer.observe(root, { childList: true, subtree: true })
  return { texts: () => texts, dispose: () => observer.disconnect() }
}

// ---- 功能区 ----

/** 功能区上命令 id 是 id 的一项：看得见的工具栏里、看得见的；没有时 undefined */
export function ribbonItem(id: string): HTMLElement | undefined {
  for (const toolbar of byRole('toolbar').filter(isVisible)) {
    const item = [...toolbar.querySelectorAll<HTMLElement>(`[data-u-command="${id}"]`)].find(isVisible)
    if (item !== undefined)
      return item
  }
  return undefined
}

/** 分体按钮（列表：左半边执行，右半边打开样式的下拉）的主按钮：它的第一个子元素 */
export function ribbonSplitMain(item: HTMLElement): HTMLElement | undefined {
  const main = item.firstElementChild
  return main instanceof HTMLElement ? main : undefined
}
