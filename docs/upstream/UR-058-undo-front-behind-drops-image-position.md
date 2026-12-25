# UR-058 文字文档：图片没有选中时，撤销“衬于/浮于文字”的切换，图片跑到画布左上角

状态：本项目的平台在撤销、重做之后请 SDK 重画图片，没有打补丁；未发送上游。发现于 M6-P4 S4（2026-12-26，浏览器用例与 `@univerjs/docs-drawing-ui` 1.0.1 的代码）。

## 现象

1. 一张图片是浮于文字上方，从浮动工具栏改成衬于文字下方（反过来也一样）。
2. 点一下正文，图片不再选中。
3. 撤销。

期望：图片在原处，只是又浮在文字上方。实际：图片画在画布的左上角，直到下一次排版或者重新打开。数据里的位置是对的。

## 根因

- 这两种环绕互换不影响排版，docs-ui 的 `doesDocMutationRequireLayout` 因此不重新排版。
- 变更执行之后，docs-drawing-ui 的 `DocDrawingAddRemoveController`（`_syncDrawingDataFromSnapshot`）用快照里的图片数据换掉画面上的，快照里的 `transform` 是插入时写的，左上角为 0。
- 直接执行改环绕方式的命令时，它随后请求重画，位置改回来；撤销、重做时只在有选中的图片时才请求。

## 建议

撤销、重做动过图片时都请求重画，不看有没有选中。

## 本项目的处理与验证

`apps/web/src/editor/doc-images/image-policy.ts`：撤销、重做之后执行 `doc.command.move-inline-drawing`，只带 `needRefreshDrawings`，那一路只重画、不改文档。

- 单元测试：`apps/web/src/editor/doc-images/image-policy.test.ts`；
- 浏览器用例：`tests/e2e/specs/doc-editor/images.spec.ts` 的“浮动的图片拖到别处、换成衬于文字下方之后，点一下正文再撤销、重做”，处理之前 Chromium 失败（在 (0, 149)，应在 (487, 1193)）。
