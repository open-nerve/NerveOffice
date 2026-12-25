# UR-056 文字文档：键盘焦点不在正文时，第一次点图片选不中

状态：本项目的平台在按下鼠标、SDK 收到之前先把焦点放回正文，没有打补丁；未发送上游。发现于 M6-P4 S4（2026-12-26，浏览器用例与 `@univerjs/docs-drawing-ui` 1.0.1 的代码）。

## 现象

1. 文字文档里有一张图片，正在编辑。
2. 点一下功能区的页签，或者页面上编辑器以外的地方（键盘焦点离开正文）。
3. 点图片。

期望：图片被选中，浮动工具栏出现。实际：没有反应，要再点一次。

## 根因

docs-drawing-ui 的 `DocDrawingUpdateRenderController`（`_updateDrawingsEditStatus`）只在隐藏输入框有焦点、或者已经选中了图片时，才把场景的 Transformer 接到图片上；输入框失去焦点时摘下来。焦点在别处时按下鼠标，图片上没有 Transformer，这一下落到正文，正文拿回焦点，Transformer 随后才接上，已经错过这一次按下。

## 建议

能不能选中图片，不看焦点；或者按下时发现焦点不在，先取回焦点、接上 Transformer，再处理这一次按下。

## 本项目的处理与验证

`apps/web/src/editor/doc-images/image-click-focus.ts`：编辑时，按下的是画布、焦点又不在这份文档的隐藏输入框里，就在捕获阶段先聚焦。

- 单元测试：`apps/web/src/editor/doc-images/image-click-focus.test.ts`；
- 浏览器用例：`tests/e2e/specs/doc-editor/images.spec.ts` 的“第一次点图片就选中它”，处理之前 Chromium 失败。
