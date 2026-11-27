// 表格编辑器页的分块的根（M6-P2 S4 spec §4）：轻的 kit（start.tsx）在选中表格时动态引入这里，表格编辑器（适配层的公开入口 index.ts，
// 连带表格与公式的包）与表格的页面扩展都从这里进分块，不进编辑器页入口的首屏。预算门禁按这个根统计表格编辑器页的首屏
import { createSheetEditor } from '../../editor/index.ts'
import { sheetPageAssembler } from './sheet-editor-page.ts'

/** 表格的组装：页面扩展与编辑模式的工厂，编辑器的工厂是适配层的 createSheetEditor */
export const assembleSheetPage = sheetPageAssembler(createSheetEditor)
