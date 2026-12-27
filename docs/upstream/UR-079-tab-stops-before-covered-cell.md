# UR-079 文字文档：表格有合并的格子时，Tab 停在它前面，再按也不动

状态：平台接管 Tab 的命令，没有打补丁；未发送上游。发现于 M6-P4（2026-12-27，浏览器里实测与 `@univerjs/docs-ui` 1.0.1 的代码）；1.7.0 仍是这样写的（只核对了代码）。

## 现象

表格第一行是占三列的标题。光标在标题里按 Tab，期望到下一行的第一格；实际光标不动，按几次都一样。Shift+Tab 从另一头走过来也停住。方向键是对的，不丢内容。

## 根因

`DocTableTabCommand` 按数据流取下一格（`getCellOffsets`），被合并盖住的格子也在数据流里，光标就放进去了。那一格没有排版，偏移找不到位置，选区换不过去（`DocSelectionRenderService.replaceDocRanges`），光标留在原处；下一次按 Tab 又从原处算起。

## 建议

取下一格时跳过 `rowSpan` 或 `columnSpan` 为 0 的。

## 本项目的处理与验证

`apps/web/src/editor/doc-tables/table-policy.ts`（[S11 spec](../v0.1/M6-文字文档/specs/P4-S11-合并的格子与行列命令.md) §5）：Tab、Shift+Tab 只走看得见的格子。

- 单元测试：`doc-tables/table-policy.test.ts`；
- 浏览器用例：`tests/e2e/specs/doc-editor/table-merges.spec.ts` 的“Tab 依次走过看得见的格子”。
