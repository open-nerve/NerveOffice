# UR-059 文字文档：复制表格里的几格，链接、图片与分节符的位置错位，贴出来的文档存不了

状态：本项目的平台在复制时改对下标，没有打补丁；未发送上游。发现于 M6-P4 的设计调研（2026-12-26，`@univerjs/docs-ui` 1.0.1 的代码与单元测试）。

## 现象

选中表格里的几格（不是整张表格），复制，粘贴到正文里。

期望：贴出一张小表格，链接、图片仍在原来的格子里。实际：链接落在前面的字上，图片的占位与数据对不上，分节符的位置也不对；结构检查过不了，这份文档从此保存不了（在我们的服务端）。

## 根因

没有选满整行时，SDK 按行切：选中的每一行是一个矩形选区（`getNodePositionGroup`），各切成一段，前面补上表格开始、行开始、单元格开始三个标记（`getTableCellContentClipboardBodySlice`）。文字样式、表格与段落的下标随之后移 3，`customRanges`、`customBlocks`、`sectionBreaks` 没有移。

另外，拼出来的片段没有写 `tables`，表格的数据也不在里面。一行就是一张小表：选中 2×2 格，得到两张各一行两格的表，要由接收的一方再拼起来。

复制成 HTML 时用的是同样切出来的几份（`DocHtmlExportService`），所以贴到别的软件里，链接也落在错的字上。

## 建议

三种下标一起后移；或者先拼好数据流，再统一算一次下标。

## 本项目的处理与验证

`apps/web/src/editor/doc-paste/copied-cells.ts`：片段在 `onCopyDocData` 钩子里改对，HTML 在导出之前的转换里改对。粘贴时另外把紧挨着的几张并成一张（`body-blocks.ts`），没有改过的旧片段也读得通。

- 单元测试：`copied-cells.test.ts`、`body-blocks.test.ts`；
- 浏览器用例：`tests/e2e/specs/doc-editor/paste.spec.ts` 的“表格里的几格”。
