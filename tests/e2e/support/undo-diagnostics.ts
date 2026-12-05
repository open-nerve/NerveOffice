// 撤销、重做没生效时的诊断附件（M6-P2 S11，需求方 2026-12-05 定）：托管 Mac #15 的 Chromium 上，条件格式“公式”一份在 A1 按撤销没有生效，
// trace 里看不出当时 Univer 的焦点在哪个单元。页面里装一个只读的键盘监听（window 的捕获阶段）：按下 Cmd/Ctrl+Z、Y 的那一刻记下撤销取哪个单元的
// 撤销栈（测试构建的探针 undoFocus：聚焦的单元、三个上下文键、表格的撤销栈条数；没有探针时为 null）与焦点所在的元素（标签、id、role、
// aria-label、类名、带 id 的祖先，不记文字）。按键之前不另加往返，用例的时序不变。断言失败时把这些记录与这段时间的命令日志（命令名、类别、
// 单元、阶段、是否取消与执行选项的标记，不含参数）作为附件，再原样抛出断言的错误。只观察：用例的操作、断言与时限都不变
import type { Page } from '@playwright/test'
import type { ProbeUndoFocus } from './editor-probe.ts'
import { test } from './fixtures.ts'

/** 焦点所在的元素：只记结构上的标识，不记文字 */
interface ActiveElement {
  readonly tag: string
  readonly id: string | undefined
  readonly role: string | undefined
  readonly label: string | undefined
  readonly className: string | undefined
  readonly editable: boolean
  /** 由近及远、带 id 的祖先（至多 6 个）：Univer 的编辑器容器带单元的 id */
  readonly within: readonly string[]
}

/** 一次按下撤销或重做（at 是页面的 performance.now，与命令日志的 at 同一个时钟） */
interface UndoKey {
  readonly at: number
  readonly key: string
  readonly shift: boolean
  readonly focus: ProbeUndoFocus | null
  readonly focusError: string | undefined
  readonly active: ActiveElement | null
}

type WatchWindow = typeof window & { __e2eUndoKeys?: UndoKey[] }

/** 记下的按键至多留这么多条（同一页里用例多次撤销、重做） */
const KEPT_KEYS = 50
/** 附件里的命令日志至多这么多条（从后往前取：撤销、重做在最后） */
const ATTACHED_COMMANDS = 400

/** 装上键盘监听（一页只装一次），交回此刻（页面的 performance.now）：附件里的按键与命令日志从这一刻算起 */
export async function watchUndoKeys(page: Page): Promise<number> {
  return page.evaluate(({ kept }) => {
    const watching = window as WatchWindow
    if (watching.__e2eUndoKeys === undefined) {
      const keys: UndoKey[] = []
      watching.__e2eUndoKeys = keys
      const describe = (element: Element | null): ActiveElement | null => {
        if (element === null)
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
        const key = event.key.toLowerCase()
        if ((key !== 'z' && key !== 'y') || !(event.metaKey || event.ctrlKey))
          return
        let focus: ProbeUndoFocus | null = null
        let focusError: string | undefined
        try {
          focus = window.__nerveEditorProbe?.undoFocus() ?? null
        }
        catch (error) {
          focusError = String(error)
        }
        keys.push({ at: performance.now(), key, shift: event.shiftKey, focus, focusError, active: describe(document.activeElement) })
        if (keys.length > kept)
          keys.shift()
      }, { capture: true })
    }
    return performance.now()
  }, { kept: KEPT_KEYS })
}

/** 跑 check（含断言）；失败时附上 since 之后的按键记录与命令日志，再原样抛出 */
export async function explainUndo<T>(page: Page, name: string, since: number, check: () => Promise<T>): Promise<T> {
  try {
    return await check()
  }
  catch (error) {
    const evidence = await page.evaluate(({ from, limit }) => ({
      now: performance.now(),
      keys: ((window as WatchWindow).__e2eUndoKeys ?? []).filter(record => record.at >= from),
      commands: (window.__nerveEditorProbe?.commands() ?? [])
        .filter(command => command.at >= from)
        .slice(-limit)
        .map(({ seq, at, phase, id, kind, canceled, unitId, flags }) => ({ seq, at: Math.round(at), phase, id, kind, canceled, unitId, flags })),
    }), { from: since, limit: ATTACHED_COMMANDS }).catch((reason: unknown) => ({ unavailable: String(reason) }))
    await test.info().attach(`撤销诊断：${name}`, { body: JSON.stringify(evidence, null, 2), contentType: 'application/json' })
    throw error
  }
}
