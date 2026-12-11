// 文字文档的隐藏输入框（M6-P3 S2 spec §2，P3 设计 §3.3）：docs-ui 的 DocSelectionRenderService 给每份文档建一个接收键盘、输入与组字的
// contentEditable 的 div（_initInput：data-u-comp="editor"、id 为 __editor_<unitId>；1.0.1 的 lib/es/index.js:3718-3727），
// SDK 在这个元素上（目标阶段）收这些事件（:4016-4083）。这是 SDK 的 DOM 约定、不是公开 API：平台的输入策略（ED/doc-input/）按它认出
// “这份文档的输入框”；表格编辑器页的输入策略（ED/sheet-input-policy.ts，DEF-097）同样按它认出单元格编辑器与编辑栏的。只看 DOM，不引用 SDK 的包；登记见 registry.ts，SDK 升级时由 doc-input.test.ts 按真实 SDK 建出的元素回归
// M6-P3 S3（spec §7）：SDK 处理这个元素上的事件时先读它的 textContent、再按需清空（_eventHandle，:4100-4103），它的 `/` 判定读的就是这份文字。
// 平台的 `/` 接管照同一个口径读（组字时输入框里恰为 `/` 的 update 不交给 SDK），input 那一路拦下之后照 SDK 的做法清空。doc-input.test.ts 按真实 SDK 的 _eventHandle 回归

/** SDK 给隐藏输入框的 DOM 标记（data-u-comp） */
const DOC_INPUT_MARKER = 'editor'
/** 隐藏输入框的 id：前缀加文档的 unitId */
const DOC_INPUT_ID_PREFIX = '__editor_'

/** target 是 unitId 这份文档的隐藏输入框：id 与 SDK 的标记都对上才算 */
export function isDocHiddenInput(target: EventTarget | null, unitId: string): boolean {
  return target instanceof HTMLElement && target.id === `${DOC_INPUT_ID_PREFIX}${unitId}` && target.dataset.uComp === DOC_INPUT_MARKER
}

/** 隐藏输入框当时的文字：SDK 的 _eventHandle 读的就是它（textContent，没有时为空串） */
export function docHiddenInputText(input: HTMLElement): string {
  return input.textContent ?? ''
}

/** 清空隐藏输入框：SDK 处理完 keydown、input、compositionend 时同样清空（它写的是 innerHTML = ""，结果相同：没有子节点） */
export function clearDocHiddenInput(input: HTMLElement): void {
  input.replaceChildren()
}
