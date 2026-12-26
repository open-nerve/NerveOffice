# UR-077 文字文档：表格有合并的格子时，插入、删除行列之后合并的范围对不上，还会丢字

状态：平台接管这四条命令，没有打补丁；未发送上游。发现于 M6-P4（2026-12-27，浏览器里实测与 `@univerjs/docs-ui` 1.0.1 的代码）；1.7.0 仍是这样写的（只核对了代码）。

## 现象

合并的格子从网页、Word、WPS 粘贴进来，或者随导入的数据带进来。用右键菜单增删行列：

- **在合并的范围中间插入一行、一列**：合并不跟着变大。新的一格压在它下面看不见，原来被盖住的一格成了点不进去的空洞；
- **删掉占两行的格子的第一行**：这一格的字跟着没了，下面留下一个点不进去的空洞；
- **删掉它的第二行**：合并还写着两行，盖住了接下来一行的第一格；
- **选中几格，画出来是两整行，再删除行**：只删了第一行。

期望：合并的范围跟着行列变大变小，看得见的字只随整个删掉的格子去掉。

## 根因

四条命令（`DocTableInsertRowCommand`、`DocTableInsertColumnCommand`、`DocTableDeleteRowsCommand`、`DocTableDeleteColumnsCommand`）只增删 `tableRows`、`tableCells`、`tableColumns`，不看 `rowSpan`、`columnSpan`。排版（engine-render）与画高亮（docs-ui 的 `expandRangeByMergedCells`）都认得合并，两边对不上。

最后一项另有原因：命令按选区的 `startOffset`、`endOffset` 找行，选区碰到合并的格子时，那是鼠标起止的两点，不是画出来的范围。

## 建议

增删时一并改 `rowSpan`、`columnSpan`：中间插入的加一，删掉一部分的减去；左上角的一格被删时，把内容与属性挪到剩下的左上角。行列号取选区的 `startRow` 等四项，它们已经按合并扩过。

## 本项目的处理与验证

`apps/web/src/editor/doc-tables/`（[S11 spec](../v0.1/M6-文字文档/specs/P4-S11-合并的格子与行列命令.md)）：换掉四条命令的处理函数，规则见 §3，一次变更、一步撤销。

- 单元测试：`doc-tables/table-policy.test.ts`（没有合并的表格与 SDK 自己的命令逐项对照）、`table-random.test.ts`；
- 浏览器用例：`tests/e2e/specs/doc-editor/table-merges.spec.ts`。
