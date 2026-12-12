# UR-045 面板编辑框撤销、重做之后，键盘焦点被交给单元格编辑器，接着键入的字写进单元格

状态：本项目已在固定的 `@univerjs/docs-ui@1.0.1` 补丁中修正（ADR-010 的 M6-P3 S13 补充，需求方 2026-12-13 决定）；未发送上游。发现于 M6-P3 S12（2026-12-12～13，Chromium 的实测；本项目的 DEF-099）。

## 现象

表格侧栏面板里的编辑框按撤销（Ctrl/Cmd+Z）或重做（Ctrl/Cmd+Y）之后，撤销本身在编辑框的文档里生效，键盘焦点却离开编辑框，到了单元格编辑器的隐藏输入框：

- 接着键入的字打开当前选中单元格的编辑器、写了进去，按回车就写进单元格。数据验证与条件格式的应用范围框（sheets-formula-ui 的 `RangeSelector`，画的是 docs-ui 的 `RichTextEditor`）、条件格式的公式规则与数据验证的自定义公式里的公式框（sheets-formula-ui 的 `FormulaEditor`）都是这样。
- 范围框另有一处：失去焦点时去掉范围的高亮、整份重写文档（`doc.command-replace-snapshot`）。这一次记进撤销栈、清空了重做栈；重做的键这时到了表格，点回框里再按也没有可重做的。
- 公式框失去焦点时不重写，重做照常：它按组件自己的聚焦状态登记快捷键，焦点被挪走之后仍收得到。

与输入法无关：只键入、不组字时一样。

## 根因

- 两类编辑框都经 docs-ui 导出的 `createEditorUndoRedoKeyboardConfig` 登记撤销、重做的快捷键，执行时调同样导出的 `executeEditorUndoRedoCommand`（`editor-undo-redo-keyboard.ts`）。桌面版的调用方是 docs-ui 的 `RichTextEditor` 与 sheets-formula-ui 的 `FormulaEditor`。
- 编辑框聚焦时，聚焦的单元仍是工作簿（FOCUSING_SHEET、EDITOR_ACTIVATED 都为真）。core 的撤销服务（`LocalUndoRedoService._getFocusedUnitId`）这时取的是单元格编辑器的撤销栈。为了撤销编辑框自己的栈，这个函数先把聚焦的单元切到编辑框的文档（`focusUnit`），执行撤销或重做，完成之后在 `finally` 里切回工作簿。
- 切回时 core 同步把 FOCUSING_SHEET 设回真。sheets-ui 的 `DesktopCellEditRenderController._initSheetFocusListener` 订阅这个值，单元格编辑器没有打开时，一收到真就调 `_focusCellEditorInput()`，把 DOM 焦点给单元格编辑器的隐藏输入框。这本是表格重新取得焦点时的做法，这里触发它的却是撤销自己的一次临时切走又切回。
- 范围框：`RichTextEditor` 的聚焦状态由编辑器的 `focus$`、`blur$` 与 DOM 焦点算出。变为假时，`RangeSelector` 的 `useRangesHighlight` 用 `setDocumentData` 去掉高亮，即那一次 replace-snapshot。

## 修正与验证

`executeEditorUndoRedoCommand` 切回之前聚焦的单元时，先记下那一刻 DOM 焦点所在的元素；切回之后，焦点若因这一步离开了它，而它仍在页面上（也不是 body），就把焦点还给它（`focus({ preventScroll: true })`）。

- 撤销执行期间用户点到了别处：记下的就是别处，还给别处。切回没有挪动焦点时什么也不做；元素已经离开页面（例如面板关了）时不还。
- 失焦与复焦在同一段同步代码里完成，编辑框的聚焦状态（React 的状态）合并成一次更新、仍为真，范围框不再重写文档，重做栈留着。编辑器收到 DOM 焦点时不改聚焦的单元（docs-ui 只在指针按下时切换），切回的结果不变。
- 单元格编辑器与编辑栏本来不切换聚焦的单元，不受影响。

ES 与 CJS 两份对称修改，补丁与摘要见 `patches/univer-native-focus.json`（docs-ui 1.0.1 的补丁另含 UR-039、UR-041、UR-044）。

- 真实 SDK 的单元测试（`apps/web/src/editor/internal-api/editor-undo-redo-focus.test.ts`）：替身的实例服务在切回工作簿时照 sheets-ui 的做法挪走 DOM 焦点。补丁之前撤销、重做与“执行期间焦点到了别处”3 条失败；补丁之后 7 条通过。
- 浏览器（`tests/e2e/specs/editor/panel-editor-undo.spec.ts`）：数据验证的应用范围框、条件格式的公式框，撤销之后焦点仍在框里、能重做；再撤销之后接着键入，字进框，单元格编辑器的文档仍是空的。补丁之前 Chromium 上两条都失败在“撤销之后键盘焦点仍在框里”；补丁之后 Chromium、Chrome、WebKit 都通过。`tests/e2e/specs/editor/ime.spec.ts` 里组字之后撤销的范围框两条补上重做之后，补丁之前在 Chromium 上失败在重做（没有执行重做命令），补丁之后通过。

上游修复同一处（例如切回时不触发表格的自动聚焦，或者撤销命令能按单元取栈、不必切换聚焦的单元）之后，须通过上述单元测试与浏览器用例，再移除本段补丁。

## 相关现象

- 向上游报告时可一并提出：`_focusCellEditorInput` 只看表格是否聚焦、单元格编辑器是否打开，不看键盘焦点此刻是否在别的编辑器里。凡是临时切换聚焦单元再切回的代码，都会把面板里编辑框的焦点拿走。
