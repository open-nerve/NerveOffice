# UR-072 文字文档：拖动图片到别的段落之后接着打字，原来那里的段落结尾被换掉，两段并成一段

状态：平台让文字选区跟着图片走，没有打补丁；未发送上游。发现于 M6-P4 S10（2026-12-26，浏览器里实测与 `@univerjs/docs-drawing-ui` 1.0.1 的代码）。会改坏正文，撤销可以回去。

## 现象

1. 点一下图片，选中它。SDK 同时让文字选区盖住它在正文里的占位。
2. 把图片拖到前面的另一段。图片仍选中。
3. 打一个字。

期望：换掉这张图片，或者什么也不发生。实际：图片还在，原来那里的一个字符被换掉。图片原来在段首时，被换掉的正是段落的结尾，上一段与这一段并成一段。

## 根因

拖动的两条命令（docs-drawing-ui 的 `ITransformNonInlineDrawingCommand` 与 `IMoveInlineDrawingCommand`）把占位搬走，变更却带 `textRanges: null`，文字选区留在原来的偏移上。

## 建议

占位搬走之后，把文字选区放到新的占位上，与选中图片时的 `_setDrawingSelections` 一致。

## 本项目的处理与验证

`apps/web/src/editor/doc-images/image-selection.ts`（[S10 spec](../v0.1/M6-文字文档/specs/P4-S10-浮动图片的位置与绕排.md) §4.5）：选中图片期间，变更没有另带选区、占位又搬走了时，把文字选区重新盖到占位上，画面不跟着滚。改环绕方式、撤销、重做也由它管。

- 单元测试：`apps/web/src/editor/doc-images/image-selection.test.ts`；
- 浏览器用例：`tests/e2e/specs/doc-editor/image-float.spec.ts` 的“拖动图片之后接着打字”，处理之前 Chromium 失败（选区没有盖着图片）。
