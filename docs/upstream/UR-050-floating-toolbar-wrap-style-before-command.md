# UR-050 文字文档图片的浮动工具栏先改显示的环绕方式、再执行命令：命令被取消之后仍显示所选的一项

状态：本项目已在固定的 `@univerjs/drawing-ui@1.0.1` 补丁中修正（ADR-010 的 M6-P3 S4 补充，需求方 2026-12-17 决定）；未发送上游。发现于 M6-P3 S4（2026-12-14，Chromium 的实测与读代码）。

## 现象

选中一张浮动图片（例如四周型），在浮动工具栏的环绕方式下拉里选“嵌入型”。命令在执行前被取消时（宿主的守卫，例如锚点在表格单元格里的图片不允许改为内联），文档没变、图片还是浮动的，下拉却标着“嵌入型”，直到重新选中图片。图片面板里的单选按文档读，取消之后仍是原来的环绕方式。

## 根因

drawing-ui 的 `DocImageFloatingToolbar` 里，`updateWrappingStyle` 先 `setWrappingStyle(value)` 改自己显示的值，再执行 `doc.command.update-doc-drawing-wrapping-style`，不看命令的结果；被取消（执行前的监听设了 cancel）、返回 false 或失败时，显示的值都与文档不一致。

## 修正与验证

`updateWrappingStyle` 不再先改显示的值：执行命令，命令结束（执行了、被取消或失败）之后按文档重新读这张图片的环绕方式（同一个 `getWrappingStyle`）。失败照旧不在这里接住（用 `finally`，拒绝原样传出去）。

照已有的 drawing-ui 补丁只改 ES，补丁与摘要见 `patches/univer-images.json` 的 drawing-ui 一项（另含 ADR-022 的浮图加载）。

- 组件要 SDK 的依赖注入与弹出层，单元测试搭不出真实的现场，按浏览器用例先失败：`tests/e2e/specs/doc-editor/tables.spec.ts` 的“锚点在单元格里的浮动图片改为内联”（样本 `tests/e2e/support/doc-tables/floating-image-in-cell.json`），浮动工具栏的下拉选“嵌入型”被取消之后，下拉仍标着“四周型”。补丁之前 Chromium 上失败（标着“嵌入型”）。

上游修复同一处（例如命令结束之后按文档刷新，或者订阅文档的变化）之后，须通过上述浏览器用例，再移除本段补丁。
