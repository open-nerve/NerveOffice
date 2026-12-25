// 文字文档的隐藏输入框（M6-P3 S2 spec §2，P3 设计 §3.3）：docs-ui 的 DocSelectionRenderService 给每份文档建一个接收键盘、输入与组字的
// contentEditable 的 div（_initInput：data-u-comp="editor"、id 为 __editor_<unitId>；1.0.1 的 lib/es/index.js:3718-3727），
// SDK 在这个元素上（目标阶段）收这些事件（:4016-4083）。这是 SDK 的 DOM 约定、不是公开 API：平台的输入策略（ED/doc-input/）按它认出
// “这份文档的输入框”；表格编辑器页的输入策略（ED/sheet-input-policy.ts，DEF-097）同样按它认出单元格编辑器与编辑栏的。只看 DOM，不引用 SDK 的包；登记见 registry.ts，SDK 升级时由 doc-input.test.ts 按真实 SDK 建出的元素回归
// M6-P3 S3（spec §7）：SDK 处理这个元素上的事件时先读它的 textContent、再按需清空（_eventHandle，:4100-4103），它的 `/` 判定读的就是这份文字。
// 平台的 `/` 接管照同一个口径读（组字时输入框里恰为 `/` 的 update 不交给 SDK），input 那一路拦下之后照 SDK 的做法清空。doc-input.test.ts 按真实 SDK 的 _eventHandle 回归
// S3 spec §4.5：SDK 把输入框包在 1px、overflow: hidden 的父元素里，放进这份文档的输入框容器（_initDOM、_initInput），容器以 position: fixed 放在光标处。
// 输入框里有组字的文字时，浏览器滚动那个父元素让光标露出来，清空时滚回原处；平台的 `/` 菜单按 isDocHiddenInputScroll 认出这类滚动（不挪动正文在画面上的位置）

/** SDK 给隐藏输入框的 DOM 标记（data-u-comp） */
const DOC_INPUT_MARKER = 'editor'
/** 隐藏输入框的 id：前缀加文档的 unitId */
const DOC_INPUT_ID_PREFIX = '__editor_'
/** 输入框容器的 id：前缀加文档的 unitId（_initDOM） */
const DOC_INPUT_CONTAINER_ID_PREFIX = 'univer-doc-selection-container-'

/**
 * target 是某一份文档的隐藏输入框，不论哪一份：id 以前缀开头、前缀之后不空，并且带 SDK 的标记。表格编辑器页的输入策略
 * （ED/sheet-input-policy.ts，M6-P3 S2 spec §10，DEF-098）按它认出页面上全部 docs-ui 编辑器的输入框：单元格编辑器、编辑栏、
 * 面板里的公式框与范围选择框等。它们的单元 id 有的随机、有的由调用方给（不一定带内部编辑器的前缀），所以不按单元 id 认
 */
export function isAnyDocHiddenInput(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.id.length > DOC_INPUT_ID_PREFIX.length && target.id.startsWith(DOC_INPUT_ID_PREFIX) && target.dataset.uComp === DOC_INPUT_MARKER
}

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

/**
 * target 上的 scroll 发生在 input 所在的输入框容器里（容器本身、1px 的父元素或输入框）：input 是一份文档的隐藏输入框，并且在这份文档的
 * 输入框容器里时才可能为真。这类滚动只是输入框自己的，不挪动正文在画面上的位置
 */
export function isDocHiddenInputScroll(target: EventTarget | null, input: HTMLElement): boolean {
  if (!(target instanceof Node) || !input.id.startsWith(DOC_INPUT_ID_PREFIX))
    return false
  const container = input.ownerDocument.getElementById(`${DOC_INPUT_CONTAINER_ID_PREFIX}${input.id.slice(DOC_INPUT_ID_PREFIX.length)}`)
  return container !== null && container.contains(input) && container.contains(target)
}
