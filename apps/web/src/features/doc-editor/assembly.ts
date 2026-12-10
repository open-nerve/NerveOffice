// 文字文档编辑器页的分块的根（M6-P2 S4 spec §5）：轻的 kit（start.ts）在选中文字文档时动态引入这里，文字文档编辑器（适配层的公开入口 doc.ts，
// 连带文字文档的包）与文字文档的页面装配都从这里进分块，不进编辑器页入口的首屏。这里与它静态引用到的都不连带表格与公式的包
// （tools/src/lint/doc-editor-closure.test.ts 核对）；预算门禁按这个根统计文字文档编辑器页的首屏，并按构建产物核对其中没有表格与公式的插件
import { createDocEditor } from '../../editor/doc.ts'
import { docPageAssembler } from './doc-editor-page.ts'

/** 文字文档的组装：页面扩展与编辑模式的工厂，编辑器的工厂是适配层的 createDocEditor */
export const assembleDocPage = docPageAssembler(createDocEditor)
