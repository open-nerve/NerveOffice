// 页头“退出编辑”“交出”的标记（DEF-107）。只有网页收到 mousedown 时仍在组字，输入法归一才拦下焦点转移。
// 浏览器或输入法先提交的字母照常保存。其余时候允许焦点移走，工作表标签名、面板数字框等靠失焦才存。
export const LEAVES_EDITING = 'data-leaves-editing'
