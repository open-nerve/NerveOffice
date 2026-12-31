# UR-091 文字文档：点一下正文再打开“搜索功能”，粗体、字号、对齐、列表、标题都搜不到

状态：本项目已在固定的 `@univerjs/docs-ui@1.0.1` 补丁中修正（ADR-010 的 M6-P6 补充，需求方 2026-12-28 决定，DEF-114）；未发送上游。发现于 M6-P6 第二次复验（2026-12-28，Chromium 里实测与 `@univerjs/docs-ui`、`@univerjs/ui` 1.0.1 的代码）。

## 现象

点一下正文，按 Ctrl/Cmd+Shift+P 打开“搜索功能”，搜“粗体”。

期望：列出“粗体”。实际：没有。粗体、斜体、下划线、删除线、上下标、各档字号、文字颜色与背景色、对齐、三种列表、标题与副标题、水平分割线，共 37 项都不在。从功能区的按钮打开也一样。

打过字之后马上打开，就都列得出来。表格编辑器没有这个问题：点一下单元格再打开，135 项一次列全。

## 根因

- 这些菜单项的禁用条件是 `disableMenuWhenNoDocRange`。它只订阅选区服务的 `textSelection$`，那是一个不重放的 `Subject`：订阅之后选区没有再变，就一直没有结果。
- `FeatureSearch` 在有结果之前按禁用算（`startWith(true)`），禁用的不列。

功能区的按钮在有结果之前按可用算，所以平时看不出来。

## 建议

`disableMenuWhenNoDocRange` 一订阅就按现在的选区先算一次。

## 本项目的处理与验证

在 docs-ui 已有的补丁里，让 `disableMenuWhenNoDocRange` 一订阅就按现在的选区先算一次，之后照旧跟着变；判断本身不变。与“表格”按钮的那一处（UR-046，M6-P3 S4）是同一种改法。ES 与 CJS 对称修改，说明文件 `patches/univer-native-focus.json`。

- 单元测试 `apps/web/src/editor/internal-api/doc-format-menu-disabled.test.ts` 用 docs-ui 真实的菜单项：已有光标、选中表格里的几格，订阅时立即得到可用，光标在代码块里立即得到禁用，这三条在原来的补丁上失败；之后选区变化照旧跟着变（回归）。
- 浏览器用例 `specs/doc-editor/feature-search.spec.ts` 第一条：点一下正文再打开就列得全，每一项都有命令接着。原来的补丁上失败。
- 上游修好之后，去掉这一处，上面的用例仍须通过。
