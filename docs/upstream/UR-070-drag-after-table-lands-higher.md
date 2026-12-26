# UR-070 文字文档：浮动图片拖到紧跟在表格、上下型图片后面的一段，停的位置高出一截

状态：平台在命令执行前重写竖直位置，没有打补丁；未发送上游。发现于 M6-P4 S10（2026-12-26，浏览器里实测与 `@univerjs/docs-drawing-ui` 1.0.1 的代码）。

## 现象

把一张浮动图片拖到紧跟在表格后面的那一段。期望：停在松手的地方。实际：高出一张表格的高度，样本里约 135 像素，图片盖在表格上。前面是上下型的图片、把这一段推了下去时也一样（按代码与单元测试里的真实排版，没有另在浏览器里量）。

## 根因

竖直位置以段落为准，两处认的段落起点不是同一处：

- 松手时，`DocDrawingTransformerController` 的 `_getDrawingAnchor` 减去这一段第一行的 `top`；
- 排版时，engine-render 从 `blockAnchorTop` 算起，它是上一行的底（`_lineOperator` 的 `lineTop`）。

前面是表格或上下型的图片时，第一行被推了下去，两者差出这一截。

## 建议

`_getDrawingAnchor` 用排版时的同一个起点。

## 本项目的处理与验证

`apps/web/src/editor/doc-images/image-float.ts`（[S10 spec](../v0.1/M6-文字文档/specs/P4-S10-浮动图片的位置与绕排.md) §4.3）：命令执行前，按画布上图片现在的位置与“上一行的底”重写竖直位置。写的是绝对的值，上游改好之后也不会多算。

- 单元测试：`apps/web/src/editor/doc-images/image-float.test.ts` 的“拖到表格后面的一段”；起点的算法另由 `internal-api/doc-image-layout.test.ts` 与引擎对照；
- 浏览器用例：`tests/e2e/specs/doc-editor/image-float.spec.ts` 的“浮于文字上方的图片”。
