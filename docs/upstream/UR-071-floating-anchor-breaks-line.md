# UR-071 文字文档：一段中间的图片改成四周型、上下型，这一段从图片原来的地方另起一行

状态：平台把占位挪到段首，没有打补丁；未发送上游。发现于 M6-P4 S10（2026-12-26，浏览器里实测与 `@univerjs/docs-drawing`、`@univerjs/engine-render` 1.0.1 的代码）。

## 现象

一段文字中间有一张嵌入型的图片，改成四周型或上下型。期望：文字接着排，只是绕开图片。实际：图片前面的字排到一半就换行，后面的字从下一行的开头接着排，像是多了一个段落。衬于、浮于文字的不换行。

拖动浮动图片没有这个问题：SDK 把占位搬到松手处那一段的开头。

## 根因

改环绕方式的命令（docs-drawing 的 `UpdateDocDrawingWrappingStyleCommand`）只改图片的数据，占位留在一段的中间。排版时，绕排的占位自成一行（engine-render 的 `_lineOperator`，这一行高 0.01），后面的字只好再起一行。

## 建议

改成四周型、上下型时把占位挪到段首，与拖动一致；或者排版时不让它另起一行。

## 本项目的处理与验证

`apps/web/src/editor/doc-images/image-float.ts`（[S10 spec](../v0.1/M6-文字文档/specs/P4-S10-浮动图片的位置与绕排.md) §4.2）：改成浮动时，占位在同一次变更里挪到段首，一步撤销。

- 单元测试：`apps/web/src/editor/doc-images/image-float.test.ts` 的“一段中间的嵌入型”；
- 浏览器用例：`tests/e2e/specs/doc-editor/image-float.spec.ts` 的“一句话中间的图片改成浮动”。
- 占位又到了一段中间时（例如退格把这一段并到上一段）仍会另起一行，拖一下图片就好（S10 spec §6）。
