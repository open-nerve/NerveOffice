// 文字文档的输入策略（M6-P3 S2 spec §2、S3 spec §6.1，P3 设计 §3.3、§3.5）：编辑时由 doc-editor.ts 在建 Univer 之前装上、创建文档之后接上文档，
// 编辑模式开始切换、页面挂上交互屏障之前收尾（settle，M6-P3 S10），随编辑器销毁（先于 Univer）。都在编辑器所在窗口的捕获阶段监听，按 internal-api 的 isDocHiddenInput 认这份文档的隐藏输入框：按 id 与 SDK 的标记现查，
// 输入框随文档的渲染单元建立，装上的时候不需要它已经存在。装上时依次：
// 1. 平台的 `/` 菜单（slash-menu.ts，样式进 head）；
// 2. `/` 的接管（slash-input.ts）；
// 3. 输入法事件的归一（../ime/ime-normalize.ts，与表格编辑器页共用），带上 `/` 的接管点，先注册它的监听；
// 4. 策略自己的监听，固定先后：keydown 菜单开着时先交给菜单、菜单处理了就到此为止，再交给 `/` 的接管；beforeinput、input 先关菜单、再交给接管
//    （平台写进 `/` 的那一次，浏览器的 input 已经拦下，不会关掉刚开的菜单）；compositionstart 先关菜单、再记组字开始；compositionend 记组字结束；
//    paste、cut、drop 关菜单。
// 归一的监听在前、策略的在后，都在 Univer 之前：待发的 compositionend 先补发，再判定、接管；菜单的按键与 `/` 的接管都早于 SDK 的快捷键服务
// （ui 的 ShortcutService 在构造时于窗口的捕获阶段监听 keydown，S3 spec §1.3）。每个监听都接住异常并上报，原事件照常放行（设计 §3.12）。
// 只引用不连带表格的出口（common-ui.ts）与两类编辑器共用的 ime/，不引用 React、会话层与表格的包
import type { SlashDocument } from './slash-input.ts'
import { normalizeImeEvents } from '../ime/ime-normalize.ts'
import { isDocHiddenInput } from '../internal-api/common-ui.ts'
import { createSlashInput } from './slash-input.ts'
import { SLASH_ITEMS } from './slash-items.ts'
import { createSlashMenu } from './slash-menu.ts'

export interface DocInputPolicyOptions {
  /** 这份文档的 unitId：认它的隐藏输入框 */
  readonly unitId: string
  /** 编辑器所在的窗口：在它的捕获阶段监听，菜单挂在它的文档里 */
  readonly view: Window
  /** 监听里接住的异常（默认 reportError）：只带异常本身 */
  readonly report?: (error: unknown) => void
}

export interface DocInputPolicy {
  /** 接上文档（创建文档之后）：之后才接管 `/`；可以重复调用，以最后一次为准 */
  readonly connect: (document: SlashDocument) => void
  /**
   * 收尾（M6-P3 S10，S3 独立审查 I-1）：编辑器开始切换、交互屏障拦下输入之前调用。归一当即补发待发的 compositionend（屏障挂着时补发的也到不了 SDK），
   * 还没选定的组字撤回（M6-P5 S6：不把拼音留在交出去的正文里），平台的 `/` 菜单开着就关上（之后的按键到不了它，开着就成了点不动的菜单）。
   * 监听不动；出错时上报；可以重复调用
   */
  readonly settle: () => void
  /** 先撤掉策略自己的监听，再销毁归一（有待发的 compositionend 先补发），最后销毁菜单；可以重复调用 */
  readonly dispose: () => void
}

/** 装上这份文档的输入策略 */
export function installDocInputPolicy({ unitId, view, report = error => reportError(error) }: DocInputPolicyOptions): DocInputPolicy {
  const isDocInput = (target: EventTarget | null): boolean => isDocHiddenInput(target, unitId)
  const menu = createSlashMenu({ view, items: SLASH_ITEMS, report })
  const slash = createSlashInput({ isDocInput, menu, report })
  const normalizer = normalizeImeEvents(view, { isDocInput, report, takeover: slash.takeover })

  /** 接住异常并上报，原事件照常放行 */
  const guarded = <E extends Event>(handle: (event: E) => void) => (event: Event): void => {
    try {
      handle(event as E)
    }
    catch (error) {
      report(error)
    }
  }
  const closeMenu = guarded(() => menu.close())
  const listeners: readonly (readonly [string, (event: Event) => void])[] = [
    ['keydown', guarded<KeyboardEvent>((event) => {
      if (!menu.keydown(event))
        slash.keydown(event)
    })],
    ['beforeinput', guarded<InputEvent>((event) => {
      menu.close()
      slash.beforeinput(event)
    })],
    // 听写等输入不经按键与组字，只有 input：菜单不关的话，字进了正文，接下来的回车还会被它吃掉
    ['input', guarded((event) => {
      menu.close()
      slash.input(event)
    })],
    ['compositionstart', guarded<CompositionEvent>((event) => {
      menu.close()
      slash.compositionstart(event)
    })],
    ['compositionend', guarded<CompositionEvent>(event => slash.compositionend(event))],
    ['paste', closeMenu],
    ['cut', closeMenu],
    ['drop', closeMenu],
  ]
  for (const [type, listener] of listeners)
    view.addEventListener(type, listener, { capture: true })

  let disposed = false
  return {
    connect: document => slash.connect(document),
    settle() {
      normalizer.withdraw()
      try {
        menu.close()
      }
      catch (error) {
        report(error)
      }
    },
    dispose() {
      if (disposed)
        return
      disposed = true
      for (const [type, listener] of listeners)
        view.removeEventListener(type, listener, { capture: true })
      normalizer.dispose()
      menu.dispose()
    },
  }
}
