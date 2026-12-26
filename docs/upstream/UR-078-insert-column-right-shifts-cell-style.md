# UR-078 文字文档：右方插入列之后，格子的底色、边框错开一列

状态：平台接管插入列的命令，没有打补丁；未发送上游。发现于 M6-P4（2026-12-27，浏览器里实测与 `@univerjs/docs-ui` 1.0.1 的代码）；1.7.0 仍是这样写的（只核对了代码）。

## 现象

表格的第二列有底色。光标放在第二列，右键“右方插入列”。期望：新的一列在第二列右边，第二列的底色不变。实际：文字插对了，底色到了新的一列上，第二列的字变成没有底色。

与合并的格子无关。SDK 新建的表格里各格样式相同，看不出来；粘贴进来的表格才有底色与各种边框。左方插入列是对的。

## 根因

`getInsertColumnActionsParams` 交回的 `columnIndex` 是光标所在的一列。正文按方向插在这一列的前面或后面，`tableCells`、`tableColumns` 却总插在 `columnIndex`，也就是它的前面。

## 建议

右方插入时，属性插在 `columnIndex + 1`。

## 本项目的处理与验证

`apps/web/src/editor/doc-tables/table-change.ts` 的 `insertDocTableColumn`（[S11 spec](../v0.1/M6-文字文档/specs/P4-S11-合并的格子与行列命令.md) §3）：正文与属性用同一个位置。单元测试在 `doc-tables/table-policy.test.ts`。
