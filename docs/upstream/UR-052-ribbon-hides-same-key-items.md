# UR-052 文字文档的功能区没有“查找替换”按钮：表格专用的同键一项隐藏时，功能区把它一起拿掉

状态：本项目已在固定的 `@univerjs/ui@1.0.1` 补丁中修正（ADR-010 的 M6-P3 S5 补充，需求方 2026-12-18 决定）；未发送上游。发现于 M6-P3 S5（2026-12-18，查找替换的 E2E 第一次运行与临时诊断，Chromium）。

## 现象

文字文档同时装着 docs-find-replace 与 find-replace（文字文档的查找替换要两者一起用）：

- 功能区的“开始”“插入”两个页签都没有“查找替换”按钮；视口宽 1280 与 1920 都一样，也没有收进“更多”；
- Ctrl/Cmd+F、Control+H 照常打开查找与替换；
- 表格的功能区（“数据”页签）有这个按钮。

## 根因

- 两个插件把同一个键 `ui.operation.open-find-dialog`（`OpenFindDialogOperation.id`）登记在功能区的两处：
  - docs-find-replace 的 `DocsFindReplaceController` 放在“开始 → 其他”（`RibbonStartGroup.OTHERS`），菜单项没有 hidden$；
  - find-replace 的 `FindReplaceController._initUI` 放在“数据 → 整理”（`RibbonDataGroup.ORGANIZATION`），hidden$ 是 `getMenuHiddenObservable(accessor, UniverInstanceType.UNIVER_SHEET)`，当前不是表格时为真。
- ui 的 `DesktopRibbonService._updateRibbon` 先把 hidden$ 为真的项按键（`child.key`）记下，再按键过滤所有页签里各组的子项。文字文档里“数据”的那一项隐藏，“开始 → 其他”里同键的那一项也被拿掉。1.0.0 的源码（`services/ribbon/ribbon.service.ts`）相同。

## 修正与验证

`_updateRibbon` 改为记下隐藏的项本身（菜单结构里的节点对象），过滤时按对象判断：拿掉的只是 hidden$ 为真的那一项，别处同键的项照常显示。只换了比较的依据与两个变量名，行数不变。

ui 已有的补丁（ADR-022 的桌面右键菜单）只改 ES，这次照旧只改 ES；补丁与摘要见 `patches/univer-images.json` 的 ui 一项。

- 单元测试（真实的菜单管理、功能区与配置服务，实例服务是替身）：`apps/web/src/editor/internal-api/ui-ribbon-hidden-by-item.test.ts`，5 条。
  - “数据”里隐藏的一项不连带“开始”里同键的一项；反过来也一样；两处各自跟着自己的 hidden$ 显示与隐藏。补丁之前这三条失败：同键的另一处也被拿掉，功能区为空。
  - 两处都隐藏时都拿掉；同组里别的键的项不受影响。这两条是回归，补丁前后都通过。
- 浏览器用例：`tests/e2e/specs/doc-editor/find-replace.spec.ts`（US-M6-07）用功能区的“查找替换”按钮打开查找。补丁之前 Chromium 上点按钮那一步超时（没有这个按钮），补丁之后通过。
- 表格“数据”页签的这个按钮不受影响，表格的查找替换用例照旧回归（结果见 P3 实施记录 S5）。

上游修复同一处之后（例如按菜单路径或节点过滤），须通过上述单元测试与浏览器用例，再移除这一处补丁。
