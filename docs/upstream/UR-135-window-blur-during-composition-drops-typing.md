# UR-135 打了拼音没选词就走开，回来以后打的字全都进不去

状态：不打补丁，平台在编辑器适配层里处理（DEF-168）；未发送上游。发现于 M6-P6 的人工核对（2026-12-30，真实的 Safari 27.0.1 与系统的简体拼音）。`@univerjs/docs-ui` 1.0.1 的代码，最新的 1.7.0 写法相同。

编号 UR-103～UR-134 留给 M7 的草稿，还没有入库。

## 现象

在文字文档的正文里，或者表格的单元格编辑器、编辑栏里，用拼音输入法打 `ceshi`，不选词就走开，再回来接着打字。

- **切到别的应用、别的标签页**：Safari 与 Chrome 都这样。
- **键盘焦点在页面里移走**：只有 Safari。点页头的按钮，点正文的别处、别的单元格，由程序把焦点拿走再放回来，都这样。

期望：没选词的字母留在原处，接着打的字正常。实际：接着打的字一个也进不去。

## 根因

`DocSelectionRenderService` 只在 `compositionend` 里复位 `_isIMEInputApply`，在那之前的 `keydown`、`input` 都提前返回。两种走开，它都等不到这个事件：

- **切到别的应用、别的标签页**：键盘焦点一直在 docs-ui 的隐藏输入框上，窗口失去焦点时浏览器先向它派发 `blur`，随后才结束正在进行的组字。它收到 `blur`（`focus` 也一样）就清空这个输入框（`_eventHandle` 没有带 `preserveInput`），浏览器正在组的字跟着没了，于是不再派发 `compositionend`。
- **键盘焦点在页面里移走**：Chrome 先结束组字、再派发 `blur`。Safari 焦点先移走，组字还留着，等选区变了才取消，把 `compositionend` 派发给那一刻的当前元素。27.2 及以前文字是空的，没有当前元素时不派发（[WebKit bug 304068](https://bugs.webkit.org/show_bug.cgi?id=304068)）。docs-ui 这时又清空了输入框，浏览器却以为还在组字，回来之后的键入连 `input` 都没有。

那个缺陷在 [Safari 27.3](https://developer.apple.com/documentation/safari-release-notes/safari-27_3-release-notes) 修好，之后会把组字的文字派发出来。从单元格编辑器点到编辑栏时，当前元素已经是编辑栏的输入框，`compositionend` 就派发到那里。

## 建议

组字还没有结束时，`blur`、`focus` 不清空隐藏输入框，也不要在这时把失焦告诉订阅的一方；键盘焦点真的移走时，不等 `compositionend`，自己收尾。

## 本项目的处理

两类编辑器共用的归一（`apps/web/src/editor/ime/ime-normalize.ts`）：

- 只是窗口失去焦点（输入框仍是 `document.activeElement`）：组字途中先扣下 `blur`，等 SDK 收完这次组字的结束再补给它；结束之前就切回来的，`blur` 与 `focus` 都不告诉它；
- 键盘焦点真的移走了：先撤掉选区，让浏览器当场了结这次组字；仍没有等到结束的，替它给 SDK 一个。之后再放行 `blur`，先后同 Chrome，写进去的字母留着；
- 离开编辑之前撤回没选词的拼音（DEF-107）之后，同样让浏览器了结它那边的组字，再把光标放回输入框。

## 核对

- **Safari 的引擎**：系统的 WebKit（22625.1.29.11.28，就是 Safari 27.0.1 用的）打开真实的编辑器，经系统的文字输入接口组字，走开、离开编辑再接着打，共 22 种做法。一种是点了页头没有点回来，焦点本来就不在编辑器里；其余 21 种，处理之前 14 种丢字，处理之后都对。
- **Chrome 159**：关掉测试工具的焦点模拟、换到另一个标签页，窗口就真的失去焦点。处理之前只有 `blur`，没有 `compositionend`，回来键入的字都收到了 `input`，一个也没有进正文；不让它在这时清空输入框，`blur` 之后 1 毫秒就有 `compositionend`。
- **单元测试**在 `ime-normalize.test.ts`，**浏览器用例**在 `specs/doc-editor/ime.spec.ts` 与 `specs/editor/ime.spec.ts` 的 DEF-168 两组，处理之前失败。上游修好之后，去掉这一处，浏览器用例仍须通过。
