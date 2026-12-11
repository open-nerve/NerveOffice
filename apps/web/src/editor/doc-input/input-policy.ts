// 文字文档的输入策略（M6-P3 S2 spec §2，P3 设计 §3.3）：编辑时由 doc-editor.ts 装上、随编辑器销毁。S2 只有输入法事件的归一（../ime/ime-normalize.ts，与表格编辑器页共用）；
// S3 在这里加 `/` 的接管。都在编辑器所在窗口的捕获阶段监听，按 internal-api 的 isDocHiddenInput 认这份文档的隐藏输入框：按 id 与 SDK 的标记现查，
// 输入框随文档的渲染单元建立，装上的时候不需要它已经存在。只引用不连带表格的出口（common-ui.ts）与两类编辑器共用的 ime/，不引用 React、会话层与表格的包
import { normalizeImeEvents } from '../ime/ime-normalize.ts'
import { isDocHiddenInput } from '../internal-api/common-ui.ts'

export interface DocInputPolicyOptions {
  /** 这份文档的 unitId：认它的隐藏输入框 */
  readonly unitId: string
  /** 编辑器所在的窗口：在它的捕获阶段监听 */
  readonly view: Window
}

export interface DocInputPolicy {
  /** 撤掉监听（有待发的 compositionend 先补发）；可以重复调用 */
  readonly dispose: () => void
}

/** 装上这份文档的输入策略 */
export function installDocInputPolicy({ unitId, view }: DocInputPolicyOptions): DocInputPolicy {
  const normalizer = normalizeImeEvents(view, { isDocInput: target => isDocHiddenInput(target, unitId) })
  return { dispose: () => normalizer.dispose() }
}
