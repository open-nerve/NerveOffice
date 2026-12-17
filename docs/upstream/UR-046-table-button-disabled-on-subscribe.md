# UR-046 文字文档功能区的“表格”按钮切换页签之后不再禁用：光标在单元格里时仍可点开“插入表格”

状态：本项目已在固定的 `@univerjs/docs-ui@1.0.1` 补丁中修正（ADR-010 的 M6-P3 S4 补充，需求方 2026-12-14 决定）；未发送上游。发现于 M6-P3 S4（2026-12-13，Chromium 的实测；M0 在三个浏览器上读到“没禁用”是同一个原因）。

## 现象

功能区“插入”页签上的“表格”按钮（`doc.menu.table`）在光标位于表格单元格里时应当禁用（SDK 不支持嵌套表格）：

| 做法 | 按钮 |
|---|---|
| 在“插入”页签上点进单元格 | 禁用（对） |
| 在“开始”页签上点进单元格，再切到“插入”页签 | 可用（错） |
| 光标留在单元格里，切到“开始”再切回“插入” | 可用（错） |

可用时点下去，下拉里的“插入表格”照样打开对话框；点“确定”之后建表格的命令判定位置在表格里、什么也不做，也没有提示。

## 根因

- 按钮的禁用来自 docs-ui 的 `getTableDisabledObservable`：只订阅选区服务（docs 的 `DocSelectionManagerService`）的 `textSelection$`，每次选区变化时判断（没有选区、多段、不折叠、在链接里、在单元格里都禁用）。
- `textSelection$` 是不重放的 Subject。功能区只挂当前页签上的按钮，切换页签时按钮重新渲染、重新订阅，错过了已有的选区，什么也收不到，按钮按默认显示为可用，要等选区再变一次才算对。
- SDK 别处的同类条件（`hideMenuWhenSelectionInBlockRange`、`getDisableWhenSelectionNotInTableObservable`、分节设置的禁用）都在订阅时先按当前选区算一次，只有这一处漏了。
- 宿主改不了：ui 的 `mergeMenuConfigs` 把 `updateMenuConfig` 给的 `disabled` 当成固定值，不能是随选区变的条件，而且同样要等 SDK 原有的条件先发出一次。

## 修正与验证

`getTableDisabledObservable` 的判断不变，抽成订阅内的一个函数：订阅时先用选区服务存着的当前选区（`getSelectionInfo()`，与 `textSelection$` 发出的是同一份数据）判断一次，之后照旧跟着 `textSelection$`。没有选区时禁用，这是 SDK 原有的判断，补丁只让它在订阅时就生效。

ES 与 CJS 两份对称修改，补丁与摘要见 `patches/univer-native-focus.json`（docs-ui 1.0.1 的补丁另含 UR-039、UR-041、UR-044、UR-045、UR-047、UR-049）。

- 真实 SDK 的单元测试（`apps/web/src/editor/internal-api/doc-table-button-disabled.test.ts`）：工厂从导出的 `DocsUIMenuSchema` 取，选区服务用真实的类。已有的选区在单元格里、在正文里、不折叠、还没有选区，订阅时各得到一次对的值，补丁之前这 4 条都什么也收不到而失败；之后选区变化照旧跟着变（回归）。
- 浏览器（`tests/e2e/specs/doc-editor/tables.spec.ts`，US-M6-04）：在“开始”页签点进单元格再切到“插入”、切走再切回，按钮的 `aria-disabled` 都是 `true`，点回正文是 `false`。补丁之前 Chromium 上失败在第一步（读到 `false`）。

上游修复同一处（例如订阅时先算一次，或者让 `textSelection$` 重放当前选区）之后，须通过上述单元测试与浏览器用例，再移除本段补丁。
