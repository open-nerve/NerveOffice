# UR-049 从段落把手打开“插入表格”的对话框时，焦点可能已经离开文档：对话框关上之后无处可还

状态：本项目已在固定的 `@univerjs/docs-ui@1.0.1` 补丁中修正（ADR-010 的 M6-P3 S4 补充，需求方 2026-12-17 决定）；未发送上游。发现于 M6-P3 S4（2026-12-17，Chromium 的诊断与读代码）。

## 现象

段落把手的“在下方插入 → 插入表格”打开对话框：两次实测里，一次对话框打开时焦点已回到文档的隐藏输入框，另一次焦点在 body。后一种情形下，即便对话框关上时还给“打开之前的元素”（UR-048），还的也是 body，接着键入的字照样丢了。功能区与宿主的菜单两条路没有这个问题：功能区的 `ToolbarItem` 执行命令之前先 `layoutService.focus()`，宿主的菜单焦点一直在隐藏输入框里。

## 根因

- 段落把手的菜单（docs-ui 的段落菜单）在点项时执行命令，命令执行之后才收起菜单（`finishParagraphMenuCommand`），并且只在焦点还在菜单上（或菜单元素已卸载、焦点在 body）时把焦点交回文档（`restoreMenuFocus`）。
- “插入表格”的命令（`DocCreateTableOperation`）一执行就打开对话框，对话框打开得快慢决定了那一刻焦点在菜单、body 还是文档里，结果不确定。

## 修正与验证

`DocCreateTableOperation` 打开对话框之前（在 UR-047 取走插入位置之后），经 `ILayoutService.focus(当前文档的 unitId)` 把键盘焦点放回这份文档（docs-ui 自己登记的聚焦处理：`DocSelectionRenderService.focus()`；嵌入的情形照旧不抢焦点）。与功能区的做法一致：不论从哪里打开，对话框“打开之前的元素”都是这份文档的隐藏输入框，UR-048 关上时还给它。只改这一个对话框，段落把手菜单的收起时机不改。

ES 与 CJS 两份对称修改，与 UR-047 在同一个函数里，补丁与摘要见 `patches/univer-native-focus.json`。

- 真实 SDK 的单元测试（`apps/web/src/editor/internal-api/doc-create-table-dialog.test.ts`）：先请布局服务聚焦这份文档、再打开对话框，补丁之前失败（只打开了对话框）。
- 浏览器（`tests/e2e/specs/doc-editor/tables.spec.ts`）：段落把手的“在下方插入”打开的对话框，“确定”之后接着键入的字进了新表格的第一格，“取消”之后进了原来光标所在的地方。补丁之前 Chromium 上失败在焦点（body）。

上游修复同一处（例如段落菜单在执行命令之前收起并交回焦点）之后，须通过上述单元测试与浏览器用例，再移除本段补丁。
