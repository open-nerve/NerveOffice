# UR-060 文字文档：粘贴多行的代码块，换行原样进了正文，文档的结构随之损坏

状态：本项目的平台不用 SDK 的 HTML 转换，没有打补丁；未发送上游。发现于 M6-P4 的设计调研（2026-12-26，`@univerjs/docs-ui` 1.0.1 的代码与试算）。

## 现象

从网页复制一段有几行的代码（`<pre>`），粘贴到正文里。

期望：代码分成几行，之后照常编辑、保存。实际：看上去只有一行，正文里多出几个分节的标记，却没有对应的分节数据；按结构核对的一方（我们的服务端）拒收，这份文档从此保存不了。

最小复现：把 `<pre>a\nb</pre>` 粘贴进空白文档，看快照的 `body.dataStream`：`a` 与 `b` 之间是 `\n`，而 `sectionBreaks` 里没有这一处。

## 根因

转换 HTML 时，`<pre>` 的 `textContent` 原样接进 `dataStream`（`HtmlToUDMService` 的 `_processCodeBlock`）。`\n` 在数据流里是分节的标记。普通文字里的控制字符同样没有去掉（`normalizeTextNode`）。

## 建议

代码块按行拆成段落（每行后面一个 `\r`）；文字进数据流之前去掉小于空格的字符，只留制表符。

## 本项目的处理与验证

`apps/web/src/editor/doc-paste/`：平台自己把 HTML 变成正文，按行分段，控制字符去掉；写进文档之前另过一遍 `validateDocBodyStructure`。

- 单元测试：`html-blocks.test.ts`、`paste-random.test.ts`；
- 浏览器用例：`tests/e2e/specs/doc-editor/paste.spec.ts` 的“网页文章”，里面有一段代码。
