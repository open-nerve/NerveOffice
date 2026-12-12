// 表格编辑器页的输入策略（M6-P3 S2 spec §9，DEF-097；需求方 2026-12-11 决定在 P3 修）。单元格编辑器与编辑栏都是 docs-ui 的内部文档编辑器，
// 与文字文档走同一个组字控制器（DocIMEInputController）：WebKit 的提交顺序下，撤销按拼音的长度多删、重做插回拼音（DEF-013 的 3z2rqh）。
// 这里装上与文字文档同一个输入法事件的归一（ime/ime-normalize.ts），只认 SDK 定的表格编辑器（core 的 SHEET_EDITOR_UNITS：
// 单元格编辑器与编辑栏）的隐藏输入框：按 id 与 SDK 的标记现查（internal-api 的 isDocHiddenInput），装上时不需要它们已经建好。
// 别的 docs-ui 编辑器（面板里的公式框等，单元 id 随机）原样放行，不在 DEF-097 的范围内。
// 只在编辑时装（阅读时不能输入）；在编辑器所在窗口的捕获阶段监听；编辑模式开始切换、页面挂上交互屏障之前收尾（settle，M6-P3 S10）；
// 随编辑器销毁，先于 Univer 销毁（待发的 compositionend 先补发给还在的 SDK）
import { normalizeImeEvents } from './ime/ime-normalize.ts'
import { isDocHiddenInput } from './internal-api/common-ui.ts'
import { SHEET_EDITOR_UNITS } from './internal-api/index.ts'

export interface SheetInputPolicyOptions {
  /** 编辑器所在的窗口 */
  readonly view: Window
}

export interface SheetInputPolicy {
  /**
   * 收尾（M6-P3 S10，S3 独立审查 I-1）：编辑器开始切换、交互屏障拦下输入之前调用，待发的 compositionend 当即补发（屏障挂着时补发的也到不了 SDK）；
   * 监听不动，可以重复调用
   */
  readonly settle: () => void
  /** 有待发的 compositionend 先补发，再撤掉监听；可以重复调用 */
  readonly dispose: () => void
}

export function installSheetInputPolicy({ view }: SheetInputPolicyOptions): SheetInputPolicy {
  const normalizer = normalizeImeEvents(view, { isDocInput: target => SHEET_EDITOR_UNITS.some(unitId => isDocHiddenInput(target, unitId)) })
  return { settle: () => normalizer.settle(), dispose: () => normalizer.dispose() }
}
