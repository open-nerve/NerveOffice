// 表格编辑器页的输入策略（M6-P3 S2 spec §9、§10；DEF-097、DEF-098，需求方 2026-12-11、12-12 决定在 P3 修）。页面上的 docs-ui 编辑器
// （单元格编辑器、编辑栏，面板里的公式框、范围选择框等）都是内部文档，与文字文档走同一个组字控制器（DocIMEInputController）：WebKit 的
// 提交顺序下，撤销按拼音的长度多删、重做插回拼音（DEF-013 的 3z2rqh）。这里装上与文字文档同一个输入法事件的归一（ime/ime-normalize.ts），
// 认全部 docs-ui 编辑器的隐藏输入框：按 id 的前缀与 SDK 的标记现查（internal-api 的 isAnyDocHiddenInput），不按单元 id 逐个列举
// （面板里的编辑器单元 id 随机，调用方给的不一定带内部编辑器的前缀），装上时不需要它们已经建好。别的元素（页头、对话框里的输入框）原样放行。
// 只在编辑时装（阅读时不能输入）；在编辑器所在窗口的捕获阶段监听；编辑模式开始切换、页面挂上交互屏障之前收尾（settle，M6-P3 S10）；
// 随编辑器销毁，先于 Univer 销毁（待发的 compositionend 先补发给还在的 SDK）。
// 收尾时还没选定的拼音一并撤回（M6-P5 S8，DEF-107，同文字文档的 doc-input/input-policy.ts）：离开编辑时单元格随即提交，不等组字结束，
// 拼音就存进了表格。撤回之后照常提交，已经打好的字都在。只选中单元格、直接打拼音的例外：第一个字母让 SDK 打开单元格编辑器、清空原有的内容，
// 撤回之后这次编辑里什么也没打过，提交会把原有的内容换成空的，所以放弃这次编辑（同按 Esc）
import { normalizeImeEvents } from './ime/ime-normalize.ts'
import { isAnyDocHiddenInput } from './internal-api/common-ui.ts'

export interface SheetInputPolicyOptions {
  /** 编辑器所在的窗口 */
  readonly view: Window
  /** 单元格编辑器开着（工作簿还没建好时没有） */
  readonly cellEditorOpen: () => boolean
  /** 放弃这次单元格编辑，同按 Esc：单元格原有的内容不动 */
  readonly abortCellEdit: () => void
}

export interface SheetInputPolicy {
  /**
   * 收尾（M6-P3 S10，S3 独立审查 I-1；M6-P5 S8，DEF-107）：编辑器开始切换、交互屏障拦下输入之前调用。待发的 compositionend 当即补发
   * （屏障挂着时补发的也到不了 SDK）；还没选定的拼音撤回，这次编辑就是由它打开的，一并放弃。监听不动，可以重复调用
   */
  readonly settle: () => void
  /** 有待发的 compositionend 先补发，再撤掉监听；可以重复调用 */
  readonly dispose: () => void
}

export function installSheetInputPolicy({ view, cellEditorOpen, abortCellEdit }: SheetInputPolicyOptions): SheetInputPolicy {
  const normalizer = normalizeImeEvents(view, { isDocInput: isAnyDocHiddenInput })
  /** 最近一次组字开始时单元格编辑器还关着：之后打开的那次编辑里只有它。撤回的总是最近一次开始的，不用看是在哪个输入框里 */
  let startedClosed = false
  const onStart = (): void => {
    startedClosed = !cellEditorOpen()
  }
  view.addEventListener('compositionstart', onStart, { capture: true })
  return {
    settle: () => {
      if (normalizer.withdraw() && startedClosed && cellEditorOpen())
        abortCellEdit()
    },
    dispose: () => {
      view.removeEventListener('compositionstart', onStart, { capture: true })
      normalizer.dispose()
    },
  }
}
