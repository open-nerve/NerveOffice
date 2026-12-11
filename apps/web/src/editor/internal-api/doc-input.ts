// 文字文档的隐藏输入框（M6-P3 S2 spec §2，P3 设计 §3.3）：docs-ui 的 DocSelectionRenderService 给每份文档建一个接收键盘、输入与组字的
// contentEditable 的 div（_initInput：data-u-comp="editor"、id 为 __editor_<unitId>；1.0.1 的 lib/es/index.js:3718-3727），
// SDK 在这个元素上（目标阶段）收这些事件（:4016-4083）。这是 SDK 的 DOM 约定、不是公开 API：平台的输入策略（ED/doc-input/）按它认出
// “这份文档的输入框”；表格编辑器页的输入策略（ED/sheet-input-policy.ts，DEF-097）同样按它认出单元格编辑器与编辑栏的。只看 DOM，不引用 SDK 的包；登记见 registry.ts，SDK 升级时由 doc-input.test.ts 按真实 SDK 建出的元素回归

/** SDK 给隐藏输入框的 DOM 标记（data-u-comp） */
const DOC_INPUT_MARKER = 'editor'
/** 隐藏输入框的 id：前缀加文档的 unitId */
const DOC_INPUT_ID_PREFIX = '__editor_'

/** target 是 unitId 这份文档的隐藏输入框：id 与 SDK 的标记都对上才算 */
export function isDocHiddenInput(target: EventTarget | null, unitId: string): boolean {
  return target instanceof HTMLElement && target.id === `${DOC_INPUT_ID_PREFIX}${unitId}` && target.dataset.uComp === DOC_INPUT_MARKER
}
