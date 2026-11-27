// 编辑器页的组合（M6-P2 S4 spec §6）：两类文档的轻 kit 合成一份，编辑器页交给共用编辑会话层的启动（新建表格页只开表格，带表格的 kit，见 mount.tsx）。
// 两份都是轻的：编辑器页的入口静态引入它们，不连带两类编辑器——表格与文字文档的分块在选中那一类时才引入（tools/src/lint/doc-editor-closure.test.ts
// 核对入口的静态闭包里没有 Univer 的包；门禁 budgets 按类型统计两类编辑器页的首屏）。合成的规则见会话层的 page-kits.ts：装配表取并集、
// 加载失败取或、测试构建的加载器至多一份（表格的 kit 给出）。合并之后的类型不保留装配表的键，正好是本构建能打开的类型由这里的测试核对
import { docEditorPageKit } from '../../features/doc-editor/index.ts'
import { mergeEditorPageKits } from '../../features/document-editor/start.tsx'
import { sheetEditorPageKit } from '../../features/sheet-editor/index.ts'

export const editorPageKit = mergeEditorPageKits(sheetEditorPageKit, docEditorPageKit)
