// 撤销、重做没生效时的诊断附件（M6-P2 S11，需求方 2026-12-05 定）：托管 Mac #15 的 Chromium 上，条件格式“公式”一份在 A1 按撤销没有生效，
// trace 里看不出当时 Univer 的焦点在哪个单元。页面里装一个只读的键盘监听（window 的捕获阶段），对每次 Cmd/Ctrl+Z、Y 记两段：
// - 派发的时候：按键、修饰键、是否在组合输入、按键的目标元素（标签、id、role、aria-label、类名、带 id 的祖先，不记文字）；
// - SDK 处理这次按键之后（这次派发之后的下一个任务里）：defaultPrevented（为假说明 SDK 没有接手；为真还不够——切换期间的交互屏障同样会
//   preventDefault，接没接手以命令日志里有没有执行撤销、重做为准）、撤销取哪个单元的撤销栈（测试构建的探针 undoFocus：聚焦的单元、三个上下文键、
//   表格的撤销栈条数——撤销、重做已经做完的条数；没有探针时为 null）与焦点所在的元素。
// SDK 的快捷键监听同样挂在 window 的捕获阶段、同步执行命令（独立审查 A 的 M-6）：与我们的监听谁先谁后取决于登记的先后（重建编辑器之后会反过来），
// 所以 SDK 的状态一律在派发之后读，含义不随先后变化。按键之前不另加往返，用例的时序不变。断言失败时把这些记录与这段时间的命令日志（命令名、类别、
// 单元、阶段、是否取消与执行选项的标记，不含参数）作为附件，再原样抛出断言的错误；装监听、取证与附件都尽力而为、有时限（failure-evidence.ts），
// 不让诊断本身使用例失败。只观察：用例的操作、断言与时限都不变
import type { Page } from '@playwright/test'
import type { ProbeUndoFocus } from './editor-probe.ts'
import { evidenceWithin, rethrowWithEvidence } from './failure-evidence.ts'
import { test } from './fixtures.ts'

/** 元素：只记结构上的标识，不记文字 */
interface DescribedElement {
  readonly tag: string
  readonly id: string | undefined
  readonly role: string | undefined
  readonly label: string | undefined
  readonly className: string | undefined
  readonly editable: boolean
  /** 由近及远、带 id 的祖先（至多 6 个）：Univer 的编辑器容器带单元的 id */
  readonly within: readonly string[]
}

/** SDK 处理这次按键之后（下一个任务里）读到的 */
interface AfterKey {
  readonly at: number
  /**
   * 为假时 SDK 没有接手（目标不在编辑器的容器里、前提条件不成立、组合输入中等）：SDK 派发了快捷键才 preventDefault。为真还不能说明 SDK
   * 接手了：切换期间的交互屏障（interaction-barrier.ts）同样对 keydown preventDefault，接没接手以命令日志里有没有执行撤销、重做为准
   */
  readonly defaultPrevented: boolean
  /** 撤销、重做之后的状态：撤销栈的条数是做完之后的 */
  readonly focus: ProbeUndoFocus | null
  readonly focusError: string | undefined
  readonly active: DescribedElement | null
}

/** 一次按下撤销或重做（at 是页面的 performance.now，与命令日志的 at 同一个时钟） */
interface UndoKey {
  readonly at: number
  readonly key: string
  readonly shift: boolean
  readonly composing: boolean
  readonly target: DescribedElement | null
  after?: AfterKey
}

type WatchWindow = typeof window & { __e2eUndoKeys?: UndoKey[] }

/** 装监听的结果：since 是装上之后的页面时刻（附件里的按键与命令日志从这一刻算起），origin 是页面的 timeOrigin（与取证时的不同说明期间导航过、监听已经丢了） */
export type UndoWatch
  = | { readonly since: number, readonly origin: number }
    | { readonly unavailable: string }

/** 记下的按键至多留这么多条（同一页里用例多次撤销、重做） */
const KEPT_KEYS = 50
/** 附件里的命令日志至多这么多条（从后往前取：撤销、重做在最后） */
const ATTACHED_COMMANDS = 400

/** 装上键盘监听（一页只装一次），尽力而为：页面卡住、正在导航时不让用例因此失败，记下原因，附件照样取命令日志 */
export async function watchUndoKeys(page: Page): Promise<UndoWatch> {
  return evidenceWithin(async () => page.evaluate(({ kept }) => {
    const watching = window as WatchWindow
    if (watching.__e2eUndoKeys === undefined) {
      const keys: UndoKey[] = []
      watching.__e2eUndoKeys = keys
      const describe = (element: EventTarget | null): DescribedElement | null => {
        if (!(element instanceof Element))
          return null
        const within: string[] = []
        for (let parent = element.parentElement; parent !== null && within.length < 6; parent = parent.parentElement) {
          if (parent.id !== '')
            within.push(`${parent.tagName.toLowerCase()}#${parent.id}`)
        }
        return {
          tag: element.tagName.toLowerCase(),
          id: element.id === '' ? undefined : element.id,
          role: element.getAttribute('role') ?? undefined,
          label: element.getAttribute('aria-label') ?? undefined,
          className: typeof element.className === 'string' && element.className !== '' ? element.className.slice(0, 160) : undefined,
          editable: element instanceof HTMLElement && element.isContentEditable,
          within,
        }
      }
      window.addEventListener('keydown', (event) => {
        // 不是键盘事件的 keydown（例如自动填充派发的普通 Event）没有 key：不理会，不让诊断抛出页面错误
        if (typeof event.key !== 'string')
          return
        const key = event.key.toLowerCase()
        if ((key !== 'z' && key !== 'y') || !(event.metaKey || event.ctrlKey))
          return
        const record: UndoKey = { at: performance.now(), key, shift: event.shiftKey, composing: event.isComposing, target: describe(event.target) }
        keys.push(record)
        if (keys.length > kept)
          keys.shift()
        // 页面装了 page.clock 并停住时钟时，这一段不会执行（after 缺）；用到 historyStep 的用例现在都不装时钟
        setTimeout(() => {
          let focus: ProbeUndoFocus | null = null
          let focusError: string | undefined
          try {
            focus = window.__nerveEditorProbe?.undoFocus() ?? null
          }
          catch (error) {
            focusError = String(error)
          }
          record.after = { at: performance.now(), defaultPrevented: event.defaultPrevented, focus, focusError, active: describe(document.activeElement) }
        }, 0)
      }, { capture: true })
    }
    return { since: performance.now(), origin: performance.timeOrigin }
  }, { kept: KEPT_KEYS }))
}

/** 跑 check（含断言）；失败时附上装监听之后的按键记录与命令日志（有时限），再原样抛出 */
export async function explainUndo<T>(page: Page, name: string, watch: UndoWatch, check: () => Promise<T>): Promise<T> {
  try {
    return await check()
  }
  catch (error) {
    return rethrowWithEvidence(error, { watch }, async () => page.evaluate(({ from, limit }) => ({
      now: performance.now(),
      origin: performance.timeOrigin,
      keys: ((window as WatchWindow).__e2eUndoKeys ?? []).filter(record => record.at >= from),
      commands: (window.__nerveEditorProbe?.commands() ?? [])
        .filter(command => command.at >= from)
        .slice(-limit)
        .map(({ seq, at, phase, id, kind, canceled, unitId, flags }) => ({ seq, at: Math.round(at), phase, id, kind, canceled, unitId, flags })),
    }), { from: 'since' in watch ? watch.since : 0, limit: ATTACHED_COMMANDS }), async body => test.info().attach(`撤销诊断：${name}`, { body, contentType: 'application/json' }))
  }
}
