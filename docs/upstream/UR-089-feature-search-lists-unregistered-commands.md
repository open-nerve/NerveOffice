# UR-089 文字文档：“搜索功能”里“在下方插入”的标题、缩进的“增加”“减少”，选了只抛错

状态：平台在适配层改好（M6-P6），没有打补丁；未发送上游。发现于 M6-P6 第二次复验（2026-12-28，Chromium 里把“搜索功能”列出的各项逐个选了一遍，与 `@univerjs/docs-ui`、`@univerjs/ui` 1.0.1 的代码）。

## 现象

光标在一段里，按 Ctrl/Cmd+Shift+P 打开“搜索功能”，搜“标题1”。列出两项，名字与路径都一样（“标题1 ｜ 右键菜单”）：前一项把这一段改成标题，后一项点了什么也不发生，对话框也不关，控制台里是 `command "doc.menu.paragraph-t.insert-below.command" is not registered`。

标题1～5 各有这样一项，“缩进”下面的“增加”“减少”也一样，共 7 项。表格编辑器没有这个问题：它的“搜索功能”列出的 135 项都有命令接着。

## 根因

- `FeatureSearch` 把整棵 `contextMenu` 菜单都收进来，按菜单项的 `commandId` 执行命令；段落把手的菜单也在这棵树里。
- 这 7 项的 `commandId`（`doc.menu.paragraph-t.insert-below.command`、`doc.menu.paragraph-t.indent.increase`、`.decrease`）没有登记成命令，只有把手的菜单组件（`executeParagraphMenuOption`）自己认得。

## 建议

把这三条登记成命令，把手的菜单也走它们；或者让“搜索功能”不收把手的菜单。同名的两项最好也分得清：一项是把这一段改成标题，一项是在下面另起一段。

## 本项目的处理与验证

不打补丁。平台补登记这三条命令（`apps/web/src/editor/doc-block-handle.ts`），做法照把手，落在光标所在的那一段。SDK 以后自己登记了，平台这边会当场抛错，提醒去掉。

- 单元测试 `doc-block-handle.test.ts`：光标在一段中间、开头、最后一段、单元格里，选中了几段，各核对插在哪里；缩进加减 20、不小于 0。
- 浏览器用例 `specs/doc-editor/feature-search.spec.ts`：列出的每一项都有命令接着；五级标题与缩进各做一次，撤销、重做、保存重开都核对。处理之前失败。
