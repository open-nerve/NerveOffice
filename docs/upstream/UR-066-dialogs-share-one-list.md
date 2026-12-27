# UR-066 对话框服务：已经有一个对话框开着时，新的第一次画不出来；关掉一个，别的跟着消失

状态：本项目的平台直接用对话框服务打开、按 id 关上，绕开了两处，没有打补丁；未发送上游。发现于 M6-P4 的独立审查（2026-12-26，读 `@univerjs/ui`、`@univerjs/find-replace` 1.0.1 的代码，并在浏览器里核对）。

## 现象

1. 按 Ctrl/Cmd+F 打开查找面板，点回正文，面板一直开着。
2. 用 Facade 的 `univerAPI.openDialog({ id, title, children })` 打开自己的一个对话框。
3. 没有出现；同样的调用再来一次才出现。
4. 关上它（按 Esc、点 ×，或者调用交回的 `dispose`），查找面板跟着消失。
5. 之后 Ctrl/Cmd+F 与功能区的“查找替换”都没有反应，直到重新打开文档。

期望：第一次就出现；关上一个不影响别的。

## 根因

都在 ui 的 `DesktopDialogService`，所有对话框放在同一份清单 `_dialogOptions` 里：

- `open` 遇到新的 id 时用 `push` 就地加进清单，再发出同一个数组。画对话框的 `DialogPart` 用 `useMemo(…, [dialogOptions])`，引用没有变就不重算。清单本来是空的时候不会碰到：`useObservable` 的初值是另一个数组。
- `open` 交回的 `IDisposable` 把清单换成空的，不只去掉自己。Facade 的 `openDialog` 又把 `onClose` 接到它上面，所以 Esc 与 × 也一样。
- 查找面板被这样清掉时，`FindReplaceController.closePanel` 没有执行，`revealed` 一直为真；`OpenFindDialogOperation` 见到它为真就只去聚焦输入框，不再打开。

## 建议

`open` 换成新的数组（`[...this._dialogOptions, option]`）；交回的 `IDisposable` 只去掉自己那一个。

## 本项目的处理与验证

`apps/web/src/editor/internal-api/doc-dialog.ts`：同一个 id 连着打开两次（第二次走的是交出新数组的那一支），关上只用 `close(id)`。

- 单元测试：`apps/web/src/editor/internal-api/doc-dialog.test.ts`，用 SDK 真实的服务，另有一条核对上面两处还在；
- 浏览器用例：`tests/e2e/specs/doc-editor/links.spec.ts` 的“查找面板开着时加链接”，处理之前 Chromium 失败。
