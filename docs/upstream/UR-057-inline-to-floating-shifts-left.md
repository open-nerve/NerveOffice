# UR-057 文字文档：图片由嵌入型改成浮动时，往左跳一个页边距

状态：平台接管改环绕方式的命令，自己换算位置，没有打补丁；未发送上游。发现于 M6-P4 S4（2026-12-26，浏览器用例与 `@univerjs/docs-drawing-ui` 1.0.1 的代码）。

## 现象

文档是 MODERN 版式，图片是嵌入型，水平位置以页面为准（SDK 自己插入的图片都是这样）。从浮动工具栏改成四周型、衬于文字下方或浮于文字上方。

期望：图片留在画面上原来的地方，与竖直方向一样。实际：往左跳一个页边距，样本里是 67 像素；段落开头的图片因此有一截伸进页边。再在几种浮动之间换，不再跳。

## 根因

docs-drawing-ui 在命令执行前按排版结果换算位置（`DocDrawingAddRemoveController` 的 `_preserveWrappingStylePosition`，换算在 `resolveDrawingAnchorOffsets`）。嵌入型图片的 `aLeft` 从正文的左边量；画的时候，以页面为准的浮动图片从页面的左边量（`DocDrawingTransformUpdateController` 的 `_collectDrawingPosition`）。以页面为准的竖直位置加上了 `pageMarginTop`，水平位置没有加 `pageMarginLeft`。

## 建议

嵌入型图片换算以页面为准的水平位置时加上 `pageMarginLeft`。已经是浮动的不能加：MODERN 版式里它们的 `aLeft` 本来就从页面的左边量。

以页面为准时，绕排与拖动另有问题，见 UR-068。

## 本项目的处理与验证

`apps/web/src/editor/doc-images/image-float.ts`（[S10 spec](../v0.1/M6-文字文档/specs/P4-S10-浮动图片的位置与绕排.md) §4.2）：接管 `doc.command.update-doc-drawing-wrapping-style`，按排版结果把位置写成以页边距为准的绝对值。

- 单元测试：`apps/web/src/editor/doc-images/image-float.test.ts`；
- 浏览器用例：`tests/e2e/specs/doc-editor/images.spec.ts` 的“由嵌入型改成浮动”，处理之前 Chromium 失败（在 307，应在 374）；`image-float.spec.ts` 另核对一段中间的图片。
