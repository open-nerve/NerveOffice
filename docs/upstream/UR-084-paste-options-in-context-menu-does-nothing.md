# UR-084 文字文档：右键菜单里的“粘贴选项”点下去什么也不做

状态：平台把这一项藏掉（M6-P6），没有打补丁；未发送上游。发现于 M6-P6 逐个核对入口（2026-12-28，Chromium 里实测与 `@univerjs/docs-ui`、`@univerjs/ui` 1.0.1 的代码）。

## 现象

在正文里点右键。最上面的几个小方块里有“粘贴选项”，与“复制”“粘贴”并排。点它，菜单收起，什么也没有贴进来，也没有提示。

期望：像功能区的同一个按钮那样，展开“保留源格式”“匹配目标格式”“仅保留文本”三项。

## 根因

- docs-ui 的菜单表把同一个下拉（`doc.command.paste-special`，类型是 `SELECTOR`）既放在功能区，也放在右键菜单的 `contextMenu.quick` 一组。
- ui 把这一组画成一排三个的小方块（`UIQuickTileMenuGroup`，这一组的 `quickLayout` 是 `tile`），每个都是普通的按钮，不看菜单项是不是下拉。点下去只带菜单项的 `id`，没有选了哪一种。
- `DocPasteSpecialCommand` 收不到 `value` 时直接交回 `false`。

## 建议

这一组里的下拉照样展开子菜单；或者不把它放进右键菜单的这一组。

## 本项目的处理与验证

不打补丁。渲染完成之后，照菜单的层级只把右键菜单里的这一处换成隐藏的（`apps/web/src/editor/internal-api/doc-menu.ts` 的 `hideDeadDocMenuItems`）；功能区的那一个与粘贴之后浮出来的都能用，照旧。

- 要等渲染完成：docs-ui 的 `DocUIController` 在插件的 `onRendered` 里才登记菜单表，早了会被它盖回去。
- 没有用菜单配置来藏：配置按键生效，不分位置，功能区里能用的那一个会一起没了。
- 单元测试 `doc-menu.test.ts` 用 docs-ui 真实的菜单表；浏览器用例 `specs/doc-editor/clipboard-entries.spec.ts`，处理之前失败。
- 上游修好之后，去掉这一处，右键菜单里换三种方式都要核对。
