# UR-068 文字文档：以页面为准的浮动图片，绕排空出来的地方错开一个页边距，每拖动、缩放一次又偏一个页边距

状态：平台只写以页边距为准的位置，没有打补丁；未发送上游。发现于 M6-P4 S10（2026-12-26，浏览器里实测与 `@univerjs/engine-render`、`@univerjs/docs-drawing-ui` 1.0.1 的代码）。

## 现象

文档是 MODERN 版式，图片的水平位置以页面为准（SDK 自己插入的图片都是这样）。样本里页边距是 66.7 像素。

1. 图片改成四周型。期望：字绕开图片。实际：空出来的一块在图片右边 66.7 像素处，字从图片下面穿过去。
2. 拖动或缩放四周型、上下型的图片。期望：停在松手的地方。实际：往左偏 66.7 像素，每来一次再偏一次。

## 根因

以页面为准的水平位置，三处各按各的原点算：

- **画**：`DocDrawingTransformUpdateController` 的 `_collectDrawingPosition` 从页面的左边量（`getDocsPageRelativeDrawingLeft`）；
- **绕排**：engine-render 的 `getPositionHorizon` 原样交回 `posOffset`，`_calculateSplit` 当作从正文的左边量的。TRADITIONAL 版式里 `__getDrawingPosition` 减去了 `page.marginLeft`，MODERN 里没有；
- **拖动、缩放之后**：`DocDrawingTransformerController` 的 `_getDrawingAnchor` 写回的是离正文左边的距离，只有衬于、浮于文字的图片（`shouldUseDocsDrawingOuterPageOrigin`）才从页面的左边量。

## 建议

`__getDrawingPosition` 里，以页面、页边距为准时两种版式都减去 `page.marginLeft`；画与 `_getDrawingAnchor` 按同一个原点换算。

## 本项目的处理与验证

以页边距为准时，1.0.1 的三处恰好一致（画与绕排都多加一次页边距）。平台写进文档的浮动位置只用这一种（[S10 spec](../v0.1/M6-文字文档/specs/P4-S10-浮动图片的位置与绕排.md) §4.1）：改环绕方式时自己换算，拖动、缩放在命令执行前重写，粘贴进来的也换过来（`apps/web/src/editor/doc-images/image-float.ts`、`doc-paste/clean-styles.ts`）。

- 单元测试：`apps/web/src/editor/internal-api/doc-image-layout.test.ts` 钉住 1.0.1 的几种算法，`doc-images/image-float.test.ts` 核对平台写的；
- 浏览器用例：`tests/e2e/specs/doc-editor/image-float.spec.ts` 的“四周型的图片”，处理之前 Chromium 失败（图片下面有 16 个字）；
- 上游改好之后，已有文档里的浮动图片会整体左移一个页边距，升级时要换算（DEF-105）。
