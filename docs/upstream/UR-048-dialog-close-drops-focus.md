# UR-048 对话框与确认框关上之后键盘焦点落在 body：打开之前在文档或表格里的焦点没有还回去，接着键入的字丢了

状态：本项目已在固定的 `@univerjs/design@1.0.1` 补丁中修正（ADR-010 的 M6-P3 S4 补充，需求方 2026-12-17 决定）；未发送上游。发现于 M6-P3 S4（2026-12-14，Chromium 的实测与读代码）。

## 现象

- 文字文档：从功能区或宿主的菜单打开“插入表格”的对话框（打开之前焦点在文档的隐藏输入框里），点“确定”或“取消”之后，光标画在文档里，键盘焦点却在页面的 body 上：接着键入的字哪儿也不去，要先点一下正文。1.3 秒之后仍在 body。
- 表格：工作表标签的右键菜单选“删除”，确认框点“取消”之后同样落在 body，标签上的方向键不起作用；在单元格里键入被数据验证拒绝（“拒绝输入”）时弹出的提示框经同一个 `Dialog`，点“确定”之后同样会落在 body（按代码推断，补丁之前没有单独实测）。
- design 的 `Dialog` 是 SDK 所有对话框与确认框（`Confirm` 经它）共用的，sheets-ui 里约 16 处都是这样。

## 根因

- design 的 `Dialog` 经 Radix 的 Dialog 渲染（`Dialog$1` 与 `DialogContent`），不渲染触发按钮（DialogTrigger）：对话框都由服务（`IConfirmService`、`IDialogService`）打开。
- Radix 的对话框关上时（`DialogContentModal`、`DialogContentNonModal` 的 `onCloseAutoFocus`）阻止焦点范围的默认处理（还给打开之前的元素），只把焦点交给触发按钮；没有触发按钮就什么也不做。对话框里的焦点元素随之卸载，焦点落到 body。

## 修正与验证

`Dialog` 给 Radix 的 `DialogContent` 加两个回调：

- 对话框由关变开的那次渲染，记下当时的焦点元素（body 不记）；`onOpenAutoFocus` 里再看一次，那时焦点不在 body 就以它为准；
- `onCloseAutoFocus`：关上时，记下的元素还在页面上、而此时焦点在 body（或没有），就阻止 Radix 的默认处理、把焦点还给它（`preventScroll`）；调用方已把焦点移到别处、元素已不在页面上时，照旧交给 Radix。

模态与非模态（`mask: false`）都一样，`Confirm` 一并生效。ES 与 CJS 两份对称修改，补丁与摘要见 `patches/univer-dialog-focus.json`（design 1.0.1 只有这一处补丁）。

- 真实 design 组件的单元测试（`apps/web/src/editor/internal-api/design-dialog-focus.test.tsx`，jsdom 里渲染真实的 `Dialog` 与 `Confirm`）：打开之前焦点在输入框上，关上之后回到它（模态、非模态、`Confirm` 各一条），补丁之前这 3 条落在 body 而失败；关上之后调用方已把焦点移到别处时不动、记下的元素已离开页面时不动不抛出、打开之前焦点在 body 时关上之后仍在 body，补丁前后都通过（回归）。
- 浏览器：`tests/e2e/specs/doc-editor/tables.spec.ts` 的“对话框关上之后键盘焦点回到正文”三条（功能区、`/` 菜单、段落把手各一条，“确定”与“取消”各一步），`tests/e2e/specs/editor/dialog-focus.spec.ts` 两条：删除工作表的确认框点“取消”之后焦点回到右键点中的工作表标签（打开之前焦点就在那里），按 ← 切到前一张表；数据验证拒绝输入的提示框点“确定”之后焦点回到表格的隐藏输入框，接着键入的有效值进了这一格。补丁之前文字文档的三条与删除工作表那条在 Chromium 上都失败在焦点（body）；数据验证那条是补丁之后补写的。

上游修复同一处（例如没有触发按钮时不阻止默认处理，或者由打开对话框的服务记下并还回焦点）之后，须通过上述单元测试与浏览器用例，再移除本段补丁。

## 补充：里面的输入框自己取走焦点（DEF-111，M6-P6）

- **现象**：两类编辑器的“搜索功能”（Ctrl/Cmd+Shift+P），按 Esc 关掉、或者用鼠标选一项之后，键盘焦点仍落在 body。用回车选的正常。
- **原因**：这个对话框里的输入框带 React 的 `autoFocus`，在对话框挂载的途中就取走了焦点。Radix 看到焦点已经在里面，不再通知 `onOpenAutoFocus`；原来只靠它记，于是什么也没记到。
- **修正**（需求方 2026-12-28 决定）：在渲染“由关变开”的那一刻就记，那时对话框里面的元素还不存在。
- **验证**：上面的单元测试加 4 条（模态、非模态、一放上来就是打开的、关上再打开），原来的补丁上失败；浏览器用例 `tests/e2e/specs/doc-editor/feature-search.spec.ts` 与 `tests/e2e/specs/editor/dialog-focus.spec.ts` 的“搜索功能”各一条，原来的补丁上同样失败。

## 相关现象

- 段落把手的菜单在命令执行之后才收起，打开对话框时焦点可能已经不在文档里，只修本条关上时仍无处可还，见 UR-049。
