# UR-053 查找面板展开“替换 / 高级查找”之后，查找框里按回车不跳到下一处

状态：本项目已在固定的 `@univerjs/find-replace@1.0.1` 补丁中修正（ADR-010 的 M6-P3 S5 补充，需求方 2026-12-19 决定）；未发送上游。发现于 M6-P3 S5（2026-12-19，查找替换的 E2E 与临时诊断，Chromium）。

## 现象

文字文档与表格都一样：

- 点功能区的“查找替换”或按 Ctrl/Cmd+F 打开查找面板，输入要找的词，按回车能跳到下一处；
- 点面板上的“替换 / 高级查找”展开替换，光标就在查找框里，词也还在，按回车却没有反应；
- 点一下替换框再点回查找框，回车才恢复；按 Control+H 直接打开的替换面板正常；
- 替换面板上的“查找”按钮一直可用。

## 根因

- 回车跳到下一处的快捷键（`GoToNextFindMatchShortcutItem`，Shift+回车的上一处同理），前提是上下文 `FIND_REPLACE_INPUT_FOCUS` 与 `FIND_REPLACE_DIALOG_FOCUS` 都为真。
- `FindReplaceDialog` 在挂载时订阅 `focusin`：焦点落进对话框，就把后者设为真；前者用 `focusRef.current.selectHasFocus()` 判断。`focusRef` 由当前的面板（`FindDialog` 或 `ReplaceDialog`）经 `useImperativeHandle` 交出来。
- 展开时，内容从 `FindDialog` 换成 `ReplaceDialog`。新面板里的查找框（`SearchInput`）带 `autoFocus`：React 提交时先让它取得焦点，再挂上新面板交出的 `focusRef`（都在 layout 阶段，先子后父）。focusin 处理在这一刻取到的 `focusRef.current` 是空的，于是把 `FIND_REPLACE_INPUT_FOCUS` 设为假。
- 之后焦点一直在这个框里，不再有 focusin，回车的前提一直不满足。直接按 Control+H 打开时，对话框挂载之后把两项都设为真，所以正常。
- 1.0.0 的源码（`views/dialog/FindReplaceDialog.tsx`）相同。

## 修正与验证

focusin 处理里不经 `focusRef`，直接看焦点所在的元素是不是对话框里的查找框。认的是与 `selectHasFocus` 同一种元素：`[data-u-comp=find-replace-dialog] [data-u-comp=search-input]` 里的 `document.activeElement`。

新打补丁的包，ES、CJS 两份对称修改；补丁与摘要见 `patches/univer-find-replace-focus.json`。

- 对话框组件没有导出，只由插件启动时的 `ComponentsController`（也没有导出）登记，单元测试搭不出真实的对话框，按浏览器用例先失败。
- 浏览器用例：`tests/e2e/specs/doc-editor/find-replace.spec.ts`（US-M6-07）的“替换”与“表格里的文字”两条，从查找面板展开替换，在查找框里按回车跳到一处。补丁之前 Chromium 上失败（等不到 `ui.operation.go-to-next-match`），补丁之后通过。
- 表格的查找替换用例照旧回归（结果见 P3 实施记录 S5）。

上游修复同一处之后（例如面板切换之后重新判断，或不经面板交出的句柄判断），须通过上述浏览器用例，再移除本补丁。
