# UR-138　数据验证面板误把编辑框的撤销当成工作簿的撤销

2026-12-31，M6-P6，DEF-175。**本项目补丁的维护记录，不作为上游缺陷提交。** 以下问题来自项目为 [UR-033](UR-033-panel-debounce-lost-edits.md) 等事项修改的 `@univerjs/sheets-data-validation-ui@1.0.1`。没有在未打补丁的 SDK 上测过。

## 现象

在 C3 设置自定义公式规则 `=C3>2` 并保存。重新打开规则，改为 `=C3>5`。保留侧栏，马上在编辑栏输入文字，按一次撤销。预期只撤销编辑栏里的文字，规则到点写入。实际面板也回到旧条件，保存后读回仍为旧条件。对照组没有按撤销，读回为新条件。见[本机记录](../v0.1/M6-文字文档/reviews/P6-编辑栏撤销与数据验证调查.md)。

## 原因和修复

数据验证详情用一秒的防抖合并修改。为避免旧输入在工作簿撤销、重做之后又生效，既有补丁在操作前清待办，操作后用工作簿里的值刷新面板。它只核对了哪份工作簿有焦点。编辑栏和单元格使用自己的历史时，聚焦单元也可能仍是这份工作簿。

两种构建入口的 `DataValidationDetailInner` 都按 `core` 选择历史的规则处理。只在聚焦单元是当前工作簿，且未同时处于表格聚焦和编辑器激活状态时，才在命令前清除待办、在命令完成时刷新面板。前后通知通过同一次命令的对象配对。面板内的公式框和范围框仍走各自的历史。

## 升级复验

核对 `LocalUndoRedoService._getFocusedUnitId`、`CommandService` 的执行前后通知以及详情组件是否仍需本地改动。若原来的队列改动可以撤掉，一起复核本项。

- [单元测试](../../apps/web/src/editor/internal-api/data-validation-panel.test.tsx)覆盖待提交、被拒设置、真正的工作簿历史、两个编辑框各自的历史、通知前切换焦点和交错命令。
- [浏览器回归](../../tests/e2e/specs/editor/panel-formula-focus.spec.ts)控制页面时钟，先验证工作簿还是旧值，两个编辑框分别撤销和重做，面板仍是同一个框、里面仍是新条件。到点后核对内存里的新值，再保存并从服务器读回。
- 同时保留[规则范围和历史](../../tests/e2e/specs/editor/data-validation-panel.spec.ts)、[规则编辑与重开](../../tests/e2e/specs/editor/capabilities-rules.spec.ts)及[实例退役](../../tests/e2e/specs/editor/data-validation-lifecycle.spec.ts)的回归。维护决定见 [ADR-010](../adr/ADR-010-编辑器适配层与内部API登记.md)。
