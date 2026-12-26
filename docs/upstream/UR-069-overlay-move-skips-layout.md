# UR-069 文字文档：衬于、浮于文字的图片在一段里上下拖，松手弹回原来的高度；接着按方向键又跳回拖动之前的位置

状态：平台在图片的数据变了、SDK 没有重新排版时补排一次，没有打补丁；未发送上游。发现于 M6-P4 S10（2026-12-26，浏览器里实测与 `@univerjs/docs-ui`、`@univerjs/docs-drawing-ui` 1.0.1 的代码）。

## 现象

图片浮于文字上方（衬于文字下方也一样），竖直位置以段落为准。

1. 在同一段里往下拖 40 像素，松手。期望：停在松手的地方。实际：弹回原来的高度；重新打开文档，又在松手的地方。
2. 接着按方向键。期望：从现在的地方挪 2 像素。实际：先跳回拖动之前的位置再挪，这次连数据一起改了。

## 根因

- docs-ui 的 `doesDocMutationRequireLayout` 认定这类图片只改位置时不影响文字，不重新排版。
- docs-drawing-ui 画的时候，以页面为准的一边用数据里的新位置，别的（以段落为准的竖直位置）仍用排版结果里的 `aTop`（`DocDrawingTransformUpdateController` 的 `_collectDrawingPosition`）。
- 方向键的命令（`MoveDocDrawingsCommand`）从排版结果换算现在的位置（`resolveDrawingAnchorOffsets`），再加上 2 像素写回去。

## 建议

这类变更不重排文字可以，但要按新的数据重算这几张图片的 `aLeft`、`aTop`。

## 本项目的处理与验证

`apps/web/src/editor/doc-images/image-float.ts`（[S10 spec](../v0.1/M6-文字文档/specs/P4-S10-浮动图片的位置与绕排.md) §4.4）：正文每变一次，看排版结果里用的图片数据是不是现在的，不是就重新排一次。SDK 自己排过的不重复。

- 单元测试：`apps/web/src/editor/doc-images/image-float.test.ts` 的“重新排版”与拖动各条；
- 浏览器用例：`tests/e2e/specs/doc-editor/image-float.spec.ts` 的“浮于文字上方的图片”，处理之前 Chromium 失败（在 (460, 708)，应在 (460, 744)）。
