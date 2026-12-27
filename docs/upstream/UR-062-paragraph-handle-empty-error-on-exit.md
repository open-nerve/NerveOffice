# UR-062 文字文档：段落把手显示着时点过正文，之后销毁编辑器，抛出没有人接住的 `EmptyError`

状态：本项目已在固定的 `@univerjs/docs-ui@1.0.1` 补丁中修正（ADR-010 的 M6-P4 S7 补充，需求方 2026-12-27 决定）；没有发送上游，也不用再报：上游 1.7.0 已经去掉这个 `first()`（2026-12-27 核对发布包的代码，没有实跑），升级到那一版时先试着去掉这一段。发现于 M6-P4 S4（2026-12-26，Chromium 的临时诊断）。

## 现象

鼠标停在一段文字上，段落把手出现。在这一段里点一下，不再动选区，直接销毁编辑器（我们这里是点“退出编辑”）。控制台出现一条没有接住的 `EmptyError: no elements in sequence`。内容与界面不受影响，但会被宿主的错误监控当成页面错误上报。

## 根因

`DocParagraphMenuService.showParagraphMenu` 的 `onClickOutside` 用 `textSelection$.pipe(first())` 等下一次选区变化。编辑器先销毁时，这个流没有再发出值就结束了；rxjs 的 `first()` 在这种情形下报错，订阅没有写错误处理，就成了未捕获的异常。

## 修正与验证

改成 `take(1)`：等到下一次选区变化时一样，流先结束时安静地结束。ES、CJS 两份对称；补丁与摘要见 `patches/univer-native-focus.json`。

- 浏览器用例：`tests/e2e/specs/doc-editor/extras.spec.ts` 的“段落把手显示着时点一下正文，再退出编辑”。补丁之前 Chromium 上失败（用例的夹具收集未捕获的异常）。

上游修复同一处之后，须通过上述浏览器用例，再移除本段补丁。
