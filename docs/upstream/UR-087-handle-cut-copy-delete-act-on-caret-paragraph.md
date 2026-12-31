# UR-087 文字文档：段落把手里的剪切、复制、删除，动的是光标所在的那一段，不是把手对着的那一段

状态：平台在适配层改好（M6-P6），没有打补丁；未发送上游。发现于 M6-P6 第二次复验（2026-12-28，Chromium 里实测与 `@univerjs/docs-ui` 1.0.1 的代码）。

## 现象

光标在甲段里。把鼠标移到乙段，它的左边出来一个把手；点开，选“删除”。

期望：删掉乙段。实际：删掉甲段，乙段还在。“剪切”“复制”一样，动的也是甲段。分割线的把手同样。

光标正好在把手那一段里时看不出来，所以不容易发现。

## 根因

- 把手菜单里的样式、列表、对齐与颜色，执行之前先把选区换成把手那一段（`ParagraphMenuBase` 里的 `replaceSelection`）。
- 剪切、复制、删除三条（`doc.command.cut-current-paragraph`、`copy-current-paragraph`、`delete-current-paragraph`）列在 `PARAGRAPH_MENU_SKIP_REPLACE_SELECTION_COMMAND_IDS` 里，不换选区，也不把把手那一段的范围交过去。
- 三条命令用 `getCurrentParagraph` 取段落，它只看现在的光标。
- 表格的把手、引用与代码块的把手另有一条路，带着范围执行，没有这个问题。

## 建议

把手把那一段的范围交给这三条命令；或者像别的几项那样，先换选区再执行。

## 本项目的处理与验证

不打补丁。三条命令执行之前，把手的菜单正用在一段上、光标不在这一段里，平台先把光标挪到这一段的开头；复制完再放回原处（`apps/web/src/editor/doc-block-handle.ts`）。“搜索功能”也列得出这三条，那时把手没有在用，照 SDK 的，动光标所在的那一段。

- 单元测试 `doc-block-handle.test.ts`：“删除”用 SDK 自己的命令，光标在上面、在下面、还没有放过各一遍；`internal-api/doc-handle.test.ts` 核对把手对着哪一块怎么取。
- 浏览器用例 `specs/doc-editor/extras.spec.ts`（段落的把手）与 `entries.spec.ts`（分割线的把手）：光标先放在别的段落里，再从把手里选，撤销、重做、保存重开都核对；处理之前失败。
- 上游修好之后，去掉这一处，上面的用例仍须通过。
