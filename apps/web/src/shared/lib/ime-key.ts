// 按键是否已由输入法处理（M6-P3 S2 spec §3.5，P3 设计 §3.4，总设计 §2.2 第 11 条）：keydown 的 keyCode 为 229，或 isComposing 为真，
// 表示输入法已经处理了这个键，平台不把它当普通按键。S3 的 `/` 接管与平台菜单的按键、弹窗与对话框里的 Esc（M6-P4）用它；其他按键照旧交给
// SDK（SDK 的快捷键已经跳过 isComposing 为真的按键）。keyCode 229 而 isComposing 为假的按键，只在 Safari 结束组字之后、输入中文标点之后出现（DEF-013 的记录）

/** 输入法处理过的按键的 keyCode（浏览器把交给输入法的按键报成 229） */
const IME_PROCESS_KEY_CODE = 229

/** 这个按键已由输入法处理 */
export function imeHandledKey(event: Pick<KeyboardEvent, 'keyCode' | 'isComposing'>): boolean {
  return event.isComposing || event.keyCode === IME_PROCESS_KEY_CODE
}
