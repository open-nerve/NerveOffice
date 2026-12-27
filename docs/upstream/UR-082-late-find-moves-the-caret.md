# UR-082 文字文档：查找框里刚打完字就点进正文，光标随后被带到找到的字上，接着打的字换掉了它

状态：平台在适配层改好（M6-P5 S1、S7，DEF-106），没有打补丁；未发送上游。发现于 M6-P4 收尾（2026-12-27，三个浏览器里实测与 `@univerjs/find-replace`、`@univerjs/docs-find-replace` 1.0.1 的代码）。M6-P3 开放查找起就有。

## 现象

1. 打开查找面板，在查找框里输入要找的词。
2. 半秒之内点进正文的另一处。光标先到点的地方。
3. 约半秒之后，光标被带到找到的词上，整个词成了选中的。接着打字。

期望：光标留在点的地方，字写在那里。实际：打的字换掉了找到的词。能撤销。

另一种（M6-P5 的审查查出）：查找面板开着，在正文里把最后一处要找的词改成别的字，停约半秒再接着打。光标已经被带到第一处，接着打的字换掉了它。

表格没有这个问题：找到之后只滚动过去，不改选中的单元格。

## 根因

- 查找框停下输入 500 毫秒才把要找的字交出去（`FindDialog` 的 `onFindStringChange`），之后另有 200 毫秒的节流（`FindReplaceModel` 订阅 `stateUpdates$`）。
- 搜完时把正文的选区改成第一处（docs-find-replace 的 `_focusMatch` 调用 `replaceDocRanges`），不看这段时间里用户有没有点进正文。
- 正文改动之后重新匹配时，SDK 本来想只更新个数与高亮：`_moveToInitialMatch(findModels, true)` 带着 `noFocus`。可是光标后面没有要找的词时，`moveToNextMatch` 交回 `null`，它接着调用 `_moveToNextUnitMatch`，以 `{ ignoreSelection: true }` 从头再找一次，没有把 `noFocus` 传下去，选区照样被改。

## 建议

搜完时焦点已经在正文里，就只更新个数与高亮，不动选区（`moveToNextMatch` 已有 `noFocus` 参数）；或者查找框失去焦点时，还没交出去的字当即交出去。`_moveToNextUnitMatch` 也要把 `noFocus` 传下去。

## 本项目的处理与验证

不打补丁，照上面的第一种做法在适配层处理（`apps/web/src/editor/internal-api/doc-find.ts`，M6-P5 S1，[DEF-106](../v0.1/02-延期事项登记.md)）：文字文档的提供者登记时包一层 `find`；搜完、重新匹配时，凡是 SDK 自己挪的（`moveToNextMatch` 不带 `loop`），焦点已经在正文的隐藏输入框里就加上 `noFocus`。用户按“下一处”“上一处”带着 `loop`，从面板上逐个替换时焦点不在正文里，都照旧跳过去。

- 没有采用第二种（失去焦点时当即交出去）：查找一执行就会把画面滚到找到的地方，接着处理的点击就落在别的字上。
- 三个浏览器上量过：点进正文、拖选时，按下的那一刻焦点就在隐藏输入框里。
- 单元测试 `doc-find.test.ts` 用真的查找服务；浏览器用例 `specs/doc-editor/find-replace.spec.ts` 的“查找还没搜完就回到正文”（点在句子中间、点在最后一处之后）与“把最后一处改成别的字”，处理之前在 Chromium、Chrome、WebKit 上都失败。
- 上游修好之后，去掉这一层，上面的浏览器用例仍须通过。
