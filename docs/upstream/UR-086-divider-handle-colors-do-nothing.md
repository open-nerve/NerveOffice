# UR-086 文字文档：分割线把手里的“颜色”点了什么也不变

状态：平台把这一项藏掉（M6-P6），没有打补丁；未发送上游。发现于 M6-P6 逐个核对入口（2026-12-28，Chromium 里实测与 `@univerjs/docs-ui` 1.0.1 的代码）。

## 现象

插入一条水平分割线，点开它左侧的把手，菜单里有“颜色”。选文字颜色、背景色或“重置颜色”，菜单收起，分割线没有变，文档内容也没有变；接着在那一段打的字也不带刚选的颜色。

期望：改分割线的颜色；或者这个菜单里没有“颜色”。

## 根因

- docs-ui 的菜单表给分割线的把手（`doc.menu.paragraph-t.divider`）放了与普通段落同一个“颜色”子菜单（`doc.menu.paragraph-t.colors`），里面全是改文字的命令。
- 这个菜单只给没有字的分割线段落用（`isHorizontalLineParagraph` 要求这一段没有别的字符），所以改文字的范围总是空的。
- `SetInlineFormatCommand` 遇到空的范围只把样式记进 `DocMenuStyleService`，留给接着打的字；菜单做完之后恢复原来的选区，记下的也没有用上。

## 建议

分割线的“颜色”改这一段的下边框；或者从这个菜单里去掉。

## 本项目的处理与验证

不打补丁。渲染完成之后，照菜单的层级只藏分割线把手里的这一处（`apps/web/src/editor/internal-api/doc-menu.ts` 的 `hideDeadDocMenuItems`，与 [UR-084](UR-084-paste-options-in-context-menu-does-nothing.md) 同一个函数）；普通段落把手里的“颜色”照旧。

- 单元测试 `doc-menu.test.ts` 用 docs-ui 真实的菜单表；浏览器用例 `specs/doc-editor/entries.spec.ts`（分割线的把手），处理之前失败。
- 上游修好之后，去掉这一处，改分割线的颜色、撤销、保存重开都要核对。
