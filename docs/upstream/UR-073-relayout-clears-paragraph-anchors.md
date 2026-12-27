# UR-073 文字文档：文档里另有绕排的图片时，一段中间的图片改成浮动，往上跳到这一段的开头

状态：平台自己按排出来的各行算段落的起点，没有打补丁；未发送上游。发现于 M6-P4 S10（2026-12-26，浏览器里实测与 `@univerjs/engine-render`、`@univerjs/docs-drawing-ui` 1.0.1 的代码）。

## 现象

文档里有一张压着字的四周型或上下型图片。另一段文字中间有一张嵌入型的图片，不在第一行，把它改成任何一种浮动。

期望：图片留在原来的高度。实际：往上跳到这一段的开头，样本里 117 像素。文档里没有别的绕排图片时不跳。

## 根因

- 排版时，各段的起点记在 `drawingAnchor` 里。绕排的图片压着已经排好的行时要回头重排，`resetContext` 先把这张表清空，之后只补上重排过的各段。
- 嵌入型图片的 `blockAnchorTop` 从这张表取，没有时退回自己那一行的起点（`updateInlineDrawingPosition`）。
- docs-drawing-ui 改环绕方式时，用 `aTop` 减去 `blockAnchorTop` 得出离段落起点的距离（`resolveDrawingAnchorOffsets`）。减去的是图片自己那一行，算出来接近 0。

## 建议

`resetContext` 只清掉要重排的各段；或者嵌入型图片没有起点时，按这一段第一行往前算。

## 本项目的处理与验证

`apps/web/src/editor/internal-api/doc-image-layout.ts`（[S10 spec](../v0.1/M6-文字文档/specs/P4-S10-浮动图片的位置与绕排.md) §4.1）：段落的起点取上一行的底，不用这张表。

- 单元测试：`apps/web/src/editor/internal-api/doc-image-layout.test.ts` 的“段落的起点”与引擎逐种对照，`doc-images/image-float.test.ts` 的“文档里另有一张四周型的图片”；
- 浏览器用例：`tests/e2e/specs/doc-editor/image-float.spec.ts` 的“一句话中间的图片改成浮动”（样本里另有四周型的图片），处理之前 Chromium 失败（在 (530, 708)，应在 (530, 731)）。
