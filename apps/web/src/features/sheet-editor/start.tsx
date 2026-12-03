// 表格的启动装配（kit，M6-P1 S8c，S8 spec §3.3）：表格在启动时交给编辑器页（共用编辑会话层的 start.tsx，startEditorPage）的东西——
// - 装配表：只有表格（档案与按需引入，见下），写成 satisfies Partial<Record<OpenableDocumentType, …>>：只能给本构建能打开的类型。
//   M6-P2 S4 起两类的 kit 在编辑器页的组合处（entries/editor/editor-kit.ts）合成一份，合成的装配表正好是能打开的类型由它的测试核对；
// - 编辑器的加载失败：适配层的 SheetEditorLoadError（页面开始离开之后不报，见会话层 start.tsx 的 loadFailureReporter）；
// - 测试构建的两个加载器：自动保存的控制（editor/testing/autosave-control.ts，M3-P4 设计 §3.14）与交接日志（editor/testing/handover-log.ts，
//   M3-P5 设计 §3.13 的观察钩子），组装之前装上；页面自检的挂接（selftest-hook.ts，M3-P2 设计 §3.5），载入之前挂上——M6-P2 S10 起按地址里的
//   场景认领（spec §2.1）：挂接认得这个场景才交回它，不认得交回 undefined（文字文档的场景由文字文档的 kit 认领）。两个加载器都在函数里面按
//   import.meta.env.MODE === 'e2e' 判断，import() 写在判断成立的分支里：生产构建靠常量折叠去掉这两块（门禁 artifacts 按来源、按分块名、
//   禁用关键字三道核对），别的构建里交回 undefined。两个钩子各自引入，一个没引入成不影响另一个；install(window) 时先装自动保存的控制、
//   再装交接日志（原来组装处的先后）。
// 文件名照旧，按路径写的规则少动：适配层 testing/ 的这两个文件只给这里开了动态引入的口子（eslint.config.ts 的模块边界）。
// M6-P2 S4（spec §4）：kit 变轻，编辑器页的入口静态引入它而不连带表格编辑器——不再值引用适配层的公开入口 index.ts：装配表的那一项只给档案与
// 按需引入（load 在选中表格时动态引入表格分块的根 assembly.ts），编辑器的加载失败取自适配层只转出两个错误类型的 load-errors.ts
import type { ImageInputState } from '../../editor/index.ts'
import type { OpenableDocumentType } from '../../shared/api/client-format.ts'
import type { EditorPageKit } from '../document-editor/index.ts'
import type { SheetEditModeExtra } from './sheet-edit-mode.ts'
import type { SheetEditorAssembly, SheetEditorPageMembers } from './sheet-editor-page.ts'
import { SheetEditorLoadError } from '../../editor/load-errors.ts'
import { clientFormatOf } from '../../shared/api/client-format.ts'
import { DEFAULT_AUTOSAVE_LIMITS } from '../document-editor/index.ts'

/** 表格的装配（M6-P2 S4 spec §4）：档案是表格的；选中时才引入表格分块的根，交回它的组装 */
const sheetAssembly: SheetEditorAssembly = {
  format: clientFormatOf('sheet'),
  load: async () => (await import('./assembly.ts')).assembleSheetPage,
}

export const sheetEditorPageKit: EditorPageKit<SheetEditorPageMembers, SheetEditModeExtra, ImageInputState> = {
  // 本页的装配表（M6-P1 设计 §3.4，S8 spec §2.3）：表格的装配按需引入表格编辑器；文字文档的装配在文字文档的 kit（features/doc-editor），组合处合成
  assemblies: { sheet: sheetAssembly } satisfies Partial<Record<OpenableDocumentType, SheetEditorAssembly>>,
  isLoadFailure: error => error instanceof SheetEditorLoadError,
  async testHooks() {
    if (import.meta.env.MODE === 'e2e') {
      const [control, log] = await Promise.allSettled([import('../../editor/testing/autosave-control.ts'), import('../../editor/testing/handover-log.ts')])
      return target => ({
        autosaveControl: control.status === 'fulfilled' ? control.value.installAutosaveControl(target, DEFAULT_AUTOSAVE_LIMITS) : undefined,
        handoverTrace: log.status === 'fulfilled' ? log.value.installHandoverLog(target).observe : undefined,
      })
    }
    return undefined
  },
  async selftest(scenario) {
    if (import.meta.env.MODE === 'e2e')
      return (await import('./selftest-hook.ts')).selftestWatchOf(scenario)
    return undefined
  },
}
