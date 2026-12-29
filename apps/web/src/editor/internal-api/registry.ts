// 内部 API 登记表（P4 设计 §3.6.9，ADR-010，规范 §2.5"内部 API 集中封装并登记，每一项都有回归用例"）。
// internal-api 的四个出口（表格的 index.ts 与界面的 ui.ts，不连带表格的 common.ts 与 common-ui.ts，M6-P2 S3）导出的每一项在这里登记一次：来自哪里、做什么用、M0 的证据、升级 SDK 时先跑的回归用例。
// internal-api 之外只能经这四个出口引用（lint 的 nerve/editor-internal-api-exits，M2-P6 复验 N4）。
// 单元测试（registry.test.ts）核对导出与登记一一对应，并扫描 internal-api 下的全部文件（测试与测试辅助除外；扫描的清单与目录里的文件
// 一一对应，由 tools/src/lint/internal-api-sources.test.ts 递归列出目录核对）对 @univerjs/* 的引用：出口直接再导出的就是登记的那一项，
// 封装的一项（例如 FORMULA_PROTOCOL）用到的 SDK 符号列在它的 sdk 里，没列出的报出来。文件之间只认 ./<文件名> 的静态导入导出：
// 子目录与 ../ 绕路报为认不出的写法，动态 import() 由 lint 禁止（nerve/editor-internal-api）。新增一项时，先写回归用例，再登记
// M5-P4-S6 的列表焦点补丁只连接 SDK 内部协议，不增加本表出口项：sheets-data-validation-ui 的 LIST/MULTIPLE_LIST
// 将 autoFocusSearch: param.trigger !== 'editor-bridge' 交给 sheets-ui ListDropDown，再传给 SelectList；属性可选且缺省 true。
// React autoFocus 与延后 focus 共用该策略，effect 依赖 showSearch/autoFocusSearch 并取消本实例 timer；showSearch 和用户主动搜索保持。
// 升级回归：data-validation-dropdown-focus.test.tsx 的真实 manager → popup → 组件链，以及 data-validation-panel.test.tsx、
// data-validation-lifecycle.test.ts、data-validation-formula.test.ts、native-input-focus.test.ts、sheet-name-selection.test.ts；
// E2E capabilities-rules.spec.ts 的原下拉故事与 list-focus-observation.test.ts 校准。两包 ES/CJS/types、原始/安装/patch 摘要
// 见 patches/univer-data-validation-ui.json、patches/univer-sheet-name-selection.json；移除条件见 ADR-010。
export interface InternalApiEntry {
  /** internal-api 的四个出口之一（index.ts、ui.ts、common.ts、common-ui.ts）导出的名字 */
  readonly name: string
  /** 来自哪个包、是什么（SDK 的符号，或平台对 SDK 内部约定的封装） */
  readonly origin: string
  /**
   * 封装的一项引用的 SDK 符号：包名 → 导入名（值与类型都算）。实现这一项的文件（出口从它再导出这一项，以及它引用的同目录文件）
   * 对 Univer 的包的每一处引用都要列在这里，列出的每一个也都要还在用（registry.test.ts 扫描核对）。出口直接再导出 SDK 符号的一项不写
   */
  readonly sdk?: Readonly<Record<string, readonly string[]>>
  readonly purpose: string
  /** M0 与 P4 探针的证据（报告的章节、源码的位置） */
  readonly evidence: string
  /** 回归用例：单元测试与 E2E（S4），升级 SDK 时先跑 */
  readonly regression: string
}

/** doc-view.ts 的几项都列出这个文件用到的全部符号：doc-view.ts 取服务、视口与布局服务，injector.ts 是参数与返回值的类型 */
const DOC_VIEW_SDK = {
  '@univerjs/core': ['Injector', 'Univer'],
  '@univerjs/docs': ['DocSelectionManagerService', 'DocSkeletonManagerService'],
  '@univerjs/docs-ui': ['DocBackScrollRenderController', 'DocSelectionRenderService', 'DocsRenderService', 'VIEWPORT_KEY'],
  '@univerjs/engine-render': ['IRenderManagerService'],
  '@univerjs/ui': ['ILayoutService'],
} as const
/** doc-menu.ts 的两项都列出这个文件用到的全部符号 */
const DOC_MENU_SDK = {
  '@univerjs/core': ['Injector', 'Univer', 'UniverInstanceType'],
  '@univerjs/ui': ['ContextMenuGroup', 'ContextMenuPosition', 'getMenuHiddenObservable', 'IMenuButtonItem', 'IMenuManagerService', 'MenuItemType'],
} as const
/** 文字文档的超链接（M6-P4 S3）：几项共用的回归 */
const DOC_LINK_REGRESSION = 'doc-links/link-policy.test.ts（真实的 SDK 执行变更与撤销）；E2E tests/e2e/specs/doc-editor/links.spec.ts（US-M6-06，本机三个浏览器）'
/** 文字文档粘贴与拖放图片（M6-P4 S5）：几项共用的回归 */
const DOC_TRANSFER_REGRESSION = 'E2E tests/e2e/specs/doc-editor/image-transfer.spec.ts（US-M6-05，本机三个浏览器）'
/** 文字文档的粘贴与复制（M6-P4 S6）：几项共用的回归 */
const DOC_PASTE_REGRESSION = '单元测试 doc-paste/（网页与 Word、WPS 的样本、随机拼的内容、接线）；E2E tests/e2e/specs/doc-editor/paste.spec.ts（US-M6-11，本机三个浏览器）'
/** 文字文档表格的行列命令（M6-P4 S11）的回归 */
const DOC_TABLE_REGRESSION = 'doc-tables/（真实的 SDK 执行变更、撤销与排版；没有合并时与 SDK 自己的命令逐项对照，另有随机的一串命令）；E2E tests/e2e/specs/doc-editor/table-merges.spec.ts（US-M6-04，本机三个浏览器）'
/** 文字文档的浮动图片（M6-P4 S10）：几项共用的回归 */
const DOC_IMAGE_FLOAT_REGRESSION = 'doc-images/image-float.test.ts（真实的排版、命令、变更与撤销）；E2E tests/e2e/specs/doc-editor/image-float.spec.ts（US-M6-05，本机三个浏览器）'
/** 文字文档里裁剪过的图片（M6-P6，UR-083、UR-088）：几项共用的回归 */
const DOC_IMAGE_CROP_REGRESSION = 'internal-api/doc-image-crop.test.ts（真实的 JSONX、图片服务与 Image，真实的画布、控制点与裁剪控制器）、doc-images/image-crop.test.ts（真实的命令、变更与撤销）；E2E tests/e2e/specs/doc-editor/image-adjust.spec.ts（US-M6-05）'
/** 文字文档插入图片（M6-P4 S4）：几项共用的回归 */
const DOC_IMAGE_REGRESSION = 'doc-images/image-policy.test.ts（真实的 SDK 执行变更与撤销）；E2E tests/e2e/specs/doc-editor/images.spec.ts（US-M6-05，本机三个浏览器）'
const FORMULA_SETTLE_REGRESSION = '单元测试 change-tracking/formula-settle-tracker.test.ts（P4 探针录制的命令序列）、calculation-trigger.test.ts；E2E tests/e2e/specs/editor/save.spec.ts"改了公式的依赖立即保存""跨表引用""计算进行中又改了一处"：服务器上的缓存值与按定义算出的一致'
const IMAGE_POLICY_REGRESSION = '单元测试 image-function/restricted-image-function.test.ts、install-image-policy.test.ts；E2E（S4）"外链的 IMAGE() 显示 #VALUE!、没有 CSP 违规"，以及编辑器能就绪（主线程与 Worker 都装上才就绪）'
/** 查看者的只读加固（M2-P3）：只读守卫与授权服务共用的回归 */
const READ_ONLY_E2E = 'E2E tests/e2e/specs/editor/read-only.spec.ts（M2-P3 S3，US-M2-11）：查看者打开样本，M0 的 28 个表格编辑入口逐项无效（本机三个浏览器，公式在 Worker 里），同一批入口在能编辑时确实改动；还能切换工作表、选中、复制、查找；进入只读不产生 mutation、不写保护类资源'
const READ_ONLY_GUARD_REGRESSION = `单元测试 read-only/read-only-guard.test.ts；${READ_ONLY_E2E}`
/** 编辑栏的编辑器被聚焦就放开（P3 审查 A1）：单元测试与 E2E */
const FORMULA_BAR_RELEASE_REGRESSION = '单元测试 read-only/formula-bar.test.ts（焦点落到编辑栏的编辑器时放开、别的编辑器不管）、read-only-guard.test.ts；E2E tests/e2e/specs/editor/read-only.spec.ts"编辑栏点不进去"（点编辑框、从名称框按下在编辑框上松开之后，查找与方向键照常，编辑栏没有收到输入；本机三个浏览器）'
/** 表格编辑器页的输入法事件归一（M6-P3 S2 spec §9、§10，DEF-097、DEF-098）：单元测试与三个浏览器的 E2E */
const SHEET_INPUT_POLICY_REGRESSION = [
  '单元测试 sheet-input-policy.test.ts（单元格编辑器、编辑栏、面板里的公式框、范围选择框与不带内部编辑器前缀的编辑器，它们的隐藏输入框上 WebKit 的顺序都归成 Chrome 的；不是 docs-ui 隐藏输入框的元素原样放行）、',
  'sheet-editor.test.ts（编辑时装上、阅读时不装，随编辑器销毁）；',
  'E2E tests/e2e/specs/editor/ime.spec.ts（本机三个浏览器）：DEF-097——已有内容的单元格在单元格编辑器里、在编辑栏里开头组字，新的单元格里键入之后开头组字，只选中单元格、直接组字（编辑器随之打开），两种提交顺序都是撤销、重做正确，回车之后单元格里是选定的文字；',
  'DEF-098——条件格式的公式规则、数据验证的自定义公式的公式框里键入之后开头组字，两种提交顺序都是撤销、重做正确，数据验证的应用范围框里同样组字之后撤销正确',
].join('')
/** 只读的快捷键回归（M2-P6 复核 F1、F2 之后）：E2E 的探针经它们列出快捷键、读编辑栏 */
const READ_ONLY_SHORTCUTS_E2E = [
  'E2E tests/e2e/specs/editor/read-only-shortcuts.spec.ts：只读时在三种选区（空单元格、整行、整列）下逐个按遍 SDK 注册的全部快捷键（按页面的平台取修饰键），',
  '每按一个都核对确实按到了 SDK（浏览器收到的按键换算成这个组合、目标在编辑器的容器里，没有前提条件的一定派发，守卫取消的都被取消；',
  '扫完之后再按一次一定派发的组合作哨兵）、内容不变、没有保存请求与页面错误、',
  '编辑栏显示的与当前单元格一致、没有弹出编辑类的面板（本机三个浏览器）；取不到快捷键的清单或读不出编辑栏时失败（开头另有读编辑栏的自检）',
].join('')
/** 文字文档只读时的快捷键（M6-P2 S5）：探针经 probe-shortcuts.ts 列出快捷键 */
const DOC_READ_ONLY_SHORTCUTS_E2E = 'E2E tests/e2e/specs/doc-editor/read-only.spec.ts（US-M6-12）：查看者打开文字文档，逐个按遍 SDK 注册的全部快捷键（按页面的平台取修饰键），内容不变、没有改文档的 mutation 执行、没有保存请求，守卫取消的都被取消，没有弹出编辑类的面板（本机三个浏览器）'
/** 冻结线拖不动（P3 审查 B2）：单元测试与 E2E */
const FREEZE_LOCK_REGRESSION = '单元测试 read-only/freeze-handles.test.ts、read-only-guard.test.ts；E2E tests/e2e/specs/editor/read-only.spec.ts"拖动冻结线"（只读时光标不是可拖动的 grab、没有 set-frozen、冻结不变；能编辑时的对照冻结确实改变）'
/** 第 1 行、A 列的分隔线拖不动（DEF-027，M3-P2 S3）：单元测试与 E2E */
const HEADER_RESIZE_LOCK_REGRESSION = '单元测试 read-only/header-resize.test.ts（复现 SDK 的写法：索引 0 放行；装上之后一律不放行）、read-only-guard.test.ts；E2E tests/e2e/specs/editor/read-only.spec.ts"拖动第 1 行与 A 列的分隔线"（没有冻结的表：只读时光标不是 row-resize、col-resize，没有 delta-row-height、delta-column-width 的尝试；能编辑时的对照确实改变行高、列宽）与"拖动冻结区域的行高"'
/** 查找面板里没有"替换 / 高级查找"（DEF-028，M3-P2 S3）：单元测试与 E2E */
const ADVANCED_FIND_REGRESSION = '单元测试 read-only/advanced-find.test.ts、read-only-guard.test.ts、doc-read-only.test.ts（文字文档，M6-P2 S5）；E2E tests/e2e/specs/editor/read-only.spec.ts"查找面板没有高级查找"（只读时查找面板里看不到这个链接、查找照常；能编辑时的对照看得到）'
/** M0 的只读（阅读模式）验证：本地权限点加 mutation 防火墙 */
const M0_READ_MODE_EVIDENCE = 'M0-P3 报告 §5（V09：本地权限点加 mutation 防火墙，表格 28 个入口在三个浏览器、含公式 Worker 模式全部拦住；只靠权限点漏掉 9 个）、§7（内部 API 登记）；M0 的 harness/read-mode.ts'
/** 链接的改写（M3-P3 设计 §3.6，DEF-021）：单元测试与三个浏览器的 E2E。SDK 升级后改成复制参数时改写静默失效，这组 E2E 先失败 */
const CELL_LINK_REGRESSION = [
  '单元测试 profile/link-policy.test.ts（各条路径写出的 p 的形状、公式结果的确定的标识、只处理这一条 mutation、绝不抛出；SDK 的 CustomRangeType.HYPERLINK 等于 contracts 的 HYPERLINK_RANGE_TYPE）、',
  'sheet-editor.test.ts（阅读与编辑都在入口守卫之后、创建工作簿之前装上）；',
  'E2E tests/e2e/specs/editor/links.spec.ts（US-M3-14，本机三个浏览器）：键入、编辑栏里键入与粘贴、选中单元格粘贴纯文本、单元格编辑器里粘贴、粘贴带链接的 HTML、HYPERLINK() 之后',
  '页面里是规范写法或链接已去掉，撤销两步、重做两步之后不变，保存之后服务器上的每个链接都通过 checkCellLinks；含 HYPERLINK() 的表格强制重算、重开之后内容不变；',
  '"endIndex 含在内"（约定 3）的回归是其中单元格编辑器里粘贴两行的 G3（链接改用第二行的文字；含义变了时这一格的链接被去掉，这条先失败），',
  '另有 contracts 的 link-address.test.ts（覆盖的文字按 endIndex 含在内取，下标不合理时去掉链接）；',
  'template.spec.ts（键入、粘贴网址之后保存的是规范写法）',
].join('')

/** 打开自检的资源守卫（M3-P4 设计 §3.11）：单元测试与三个浏览器的 E2E。SDK 升级改了资源 hook 的注册时机、名字或加载路径时这组先失败 */
const RESOURCE_LOAD_GUARD_REGRESSION = [
  '单元测试 internal-api/resource-load-guard.test.ts（真实的 Univer core 带上守卫，假 hook 分别走单元加入时的 loadResources 与晚注册的 loadHookResource：',
  '解析抛错、吞成空值、加载抛错、序列化抛错各一类，空串与深层为空的输入不误报；包装只观察——异常原样抛出、返回值原样返回、this 与 toJson 的第二个参数原样交给插件）、',
  'profile/open-check.test.ts（判定）、sheet-editor.test.ts（jsdom 里真实的 Univer core 与带资源 hook 的十个数据插件：模板与各项资源都非空的快照 openCheck 通过，',
  '截断的条件格式、截断的筛选、{表:5} 的筛选给出预期的失败；守卫在 new Univer 里、捕获在 createWorkbook 刚返回时）；',
  'E2E tests/e2e/specs/editor/open-check.spec.ts（模板、只读样本与大表在本机三个浏览器里 openCheck 通过，经测试构建的探针读出）与 US-M3-15 的用例（S5）',
].join('')

export const INTERNAL_API_REGISTRY: readonly InternalApiEntry[] = [
  {
    name: 'arrayFormulaAnchors',
    origin: 'engine-formula 的 FormulaDataModel.getArrayFormulaRange（数组公式锚点与其溢出范围）',
    sdk: { '@univerjs/core': ['Univer'], '@univerjs/engine-formula': ['FormulaDataModel'] },
    purpose: '只读枚举当前文档确有多格结果的数组公式锚点坐标（M5R-I-07，D-04）：捕获正文时去掉这些锚点的缓存值，重开时 SDK 默认的 WHEN_EMPTY 初次计算只重算它们，溢出结果随之恢复；不暴露服务或缓存引用',
    evidence: '固定 1.0.1 引擎只把锚点写入原 cellData，溢出结果由 SetArrayFormulaDataMutation 写入 FormulaDataModel；加载时只从单元格 ref 恢复数组数据，engine-formula/sheets-formula/sheets 都不写回 ref；初次计算在 WHEN_EMPTY 下只提交“有公式且没有缓存值”的格（getFormulaDirtyRanges）。1×1 结果不进入范围表的多格项',
    regression: 'snapshot-capture-form.test.ts（真实 SetArrayFormulaDataMutation：多格锚点去掉 v/t、1×1 与普通公式保留、跨文档/表隔离、模型不变）；E2E csv-formulas.spec.ts 的“收齐保存后常规重开”（Worker 与主线程）',
  },
  {
    name: 'csvArrayCells',
    origin: 'engine-formula 的 FormulaDataModel.getArrayFormulaCellData 与 sheets-formula 的 ArrayFormulaCellInterceptorController 协议',
    sdk: { '@univerjs/core': ['Univer', 'CellValueType'], '@univerjs/engine-formula': ['FormulaDataModel'] },
    purpose: '只读枚举当前文档/表的实际数组结果坐标与数值类型，供 CSV 有界范围和类型判断；不暴露服务或缓存引用，显示文本仍经公开 Facade。',
    evidence: '固定 1.0.1 引擎只把数组锚点写入原 cellData，溢出由 SetArrayFormulaDataMutation 更新缓存；CELL_CONTENT 覆盖 v/t、保留 p，v/t 同时 nullish 时显示 NUMBER/0。getDataRange 仍只读原存储，无法代替该查询。',
    regression: 'csv/sheet-csv.test.ts：真实 SetArrayFormulaDataMutation、Facade 显示和原始锚点对照，数组负数/格式/富文本/nullish/空结果/预算/文档表隔离/只读快照；registry 与源码清单；P5-S5 真实 SEQUENCE 的 Worker/主线程计算后导出。',
  },
  {
    name: 'CSV_SHEET_COMMAND',
    origin: 'core 的 mergeWorksheetSnapshotWithDefault 与 sheets 的 InsertSheetCommand；公开 FUniver 同步命令入口',
    sdk: { '@univerjs/core': ['IWorksheetData', 'mergeWorksheetSnapshotWithDefault'], '@univerjs/core/facade': ['FUniver'], '@univerjs/sheets': ['InsertSheetCommand'] },
    purpose: 'CSV 在完整候选通过原快照容量预算后，单次插入已显式定型的工作表并进入原撤销栈；保留命令拒绝的结果。视图激活另行处理。',
    evidence: '固定 1.0.1 sheets 的 insert-sheet.command.ts 只在 InsertSheetMutation 成功后登记一组 undo/redo；FWorkbook.insertSheet 忽略命令返回值，仍按索引激活，故不能作为原子导入出口。',
    regression: 'csv/sheet-csv.test.ts：真实 core 与原档案数据插件，整表一次撤销重做、原六类资源不变、两层拒绝无写入/历史改变、容量预检；registry.test.ts 与 tools/internal-api-sources.test.ts；P5-S5 CSV 保存重开故事。',
  },
  {
    name: 'installRichLinkShortcut',
    origin: '本实例 IShortcutService、正常单元格内部编辑器与富文本选区',
    sdk: {
      '@univerjs/core': ['IDisposable', 'Univer', 'DOCS_NORMAL_EDITOR_UNIT_ID_KEY', 'EDITOR_ACTIVATED', 'FOCUSING_FX_BAR_EDITOR', 'FOCUSING_SHEET'],
      '@univerjs/docs': ['DocSelectionManagerService'],
      '@univerjs/docs-ui': ['DocSelectionRenderService', 'IEditorService'],
      '@univerjs/engine-render': ['IRenderManagerService'],
      '@univerjs/ui': ['IShortcutService', 'KeyCode', 'MetaKeys'],
    },
    purpose: '原 SDK Ctrl/Cmd+K 排除已激活的单元格编辑器；仅为本实例可编辑、有效非折叠选区补同一工具栏命令，不在公式栏、弹窗输入、组字或只读时抢键。销毁即注销。',
    evidence: 'sheets-hyper-link-ui 1.0.1 InsertLinkShortcut 的 whenSheetEditorFocused 排除 EDITOR_ACTIVATED；本实例正常编辑器的 DocSelectionRenderService.isFocusing 与 document.activeElement 确认输入归属；隐藏输入不在 editorDOM 内。',
    regression: 'internal-api/link-shortcut.test.ts 的焦点/选区/退役；editor/link-input.spec.ts 真实富文本 Ctrl/Cmd+K；SDK 原绑定支持同一范围后，完整回归通过再删本适配。',
  },
  {
    name: 'LINK_INPUT_COMMANDS',
    origin: '@univerjs/sheets-hyper-link 的普通与富文本 Add/UpdateHyperLinkCommand',
    sdk: { '@univerjs/sheets-hyper-link': ['AddHyperLinkCommand', 'AddRichHyperLinkCommand', 'UpdateHyperLinkCommand', 'UpdateRichHyperLinkCommand'] },
    purpose: '明确链接输入在 SDK 修改显示文字、模型和撤销栈之前验证并规范化；添加读取 params.link.payload，更新读取 params.payload.payload。取消链接保持原语义，权限由独立只读守卫判断。',
    evidence: '固定 1.0.1 lib/es/index.js 的 add-hyper-link.command 与 update-hyper-link.command；M5-P3-S2 spec。地址提示使用公开 Facade.showMessage，不增加消息服务内部依赖。',
    regression: 'profile/link-input-policy.test.ts 的四命令、拒绝保留、参数不明与销毁；E2E editor/link-input.spec.ts 的正式输入、保存与导航，升级 SDK 时先核对实际参数再移除适配。',
  },
  {
    name: 'FORMULA_CLIPBOARD_MIME_TYPE',
    origin: 'sheets-ui 1.0.1 的公式剪贴板 MIME 常量，仅主线程使用',
    purpose: '系统 paste 事件和显式剪贴板读取保留 SDK 公式数据，表格委托不退化为纯文本',
    evidence: 'sheets-ui/lib/es/index.js 的 SheetClipboardService copy/paste/legacyPaste 共用同一常量',
    regression: 'images/image-input-data.test.ts；后续系统图片浏览器回归',
  },
  ...['createImageInputBridge', 'CapturedImageTarget', 'ImageInputBridgeOptions', 'ImageInputCommands', 'ImageInputIntent', 'ImageInputSelection', 'ImageTableInput', 'PreparedInputImage', 'SelectedInputImage'].map(name => ({
    name,
    origin: '系统图片输入的实例目标、焦点、命令路由与正常图片写入，仅主线程出口',
    sdk: {
      '@univerjs/core': ['IDisposable', 'IMultiCommand', 'IRange', 'Univer', 'Workbook', 'Worksheet', 'CommandType', 'CustomCommandExecutionError', 'DOCS_NORMAL_EDITOR_UNIT_ID_KEY', 'DrawingTypeEnum', 'EDITOR_ACTIVATED', 'FOCUSING_FX_BAR_EDITOR', 'FOCUSING_SHEET', 'ICommandService', 'IContextService', 'IPermissionService', 'IUniverInstanceService', 'ImageSourceType', 'UniverInstanceType', 'BooleanNumber', 'BuildTextUtils', 'CellValueType', 'createDocumentModelWithStyle', 'PositionedObjectLayoutType', 'WrapTextType'],
      '@univerjs/docs': ['buildDocTransform', 'docDrawingPositionToTransform'],
      '@univerjs/drawing': ['IDrawingManagerService', 'DRAWING_IMAGE_HEIGHT_LIMIT', 'DRAWING_IMAGE_WIDTH_LIMIT'],
      '@univerjs/sheets': ['RangeProtectionPermissionEditPoint', 'RangeProtectionPermissionViewPoint', 'SetRangeValuesCommand', 'SheetPermissionCheckController', 'SheetsSelectionsService', 'WorkbookCopyPermission', 'WorkbookEditablePermission', 'WorksheetCopyPermission', 'WorksheetEditExtraObjectPermission', 'WorksheetEditPermission', 'WorksheetSetCellStylePermission', 'WorksheetSetCellValuePermission', 'convertPositionCellToSheetOverGrid', 'SheetSkeletonService'],
      '@univerjs/sheets-drawing': ['ISheetDrawingService', 'RemoveSheetDrawingCommand', 'InsertSheetDrawingCommand'],
      '@univerjs/sheets-ui': ['ISheetClipboardService', 'PREDEFINED_HOOK_NAME_PASTE', 'SheetCopyCommand', 'SheetCutCommand', 'SheetPasteCommand', 'SheetPasteShortKeyCommand'],
    },
    purpose: '捕获原书/表/选区及实际选中图片，异步操作失效后不可复活；比原表格复制高一级的 MultiCommand 同步启动系统处理，失败以 SDK 取消错误终止回落。正式浮图/单元格图片插入的普通 Command 在 Ready 后按同 ID 替换，失败不回落原 SDK，退役时移除；文件参数仅收真实 File 列表。表格委托保留公式数据但去掉预览文件；普通剪贴板目标允许离线，确认图片后不可逆升级为联网、身份及图片专属权限检查，严格图片入口始终使用后者。上传的尺寸和规范地址经 SDK 几何及文档构造函数生成正常可撤销命令，不重新用源地址量尺寸',
    evidence: '1.0.1 core MultiCommand false 回落；sheets-ui SheetCopy/Cut/PasteCommand 的权限及捕获目标；普通剪切先按 copy 目标分类，无图片才回原 Cut 权限提示，真图片重新绑定 cut 目标。已分类表格事件以固定当前范围和空 files 同步启动 SheetPasteShortKey，其权限检查在首个 await 前执行；异步 pasteTable 不放宽目标检查。docs-ui 隐藏输入 __editor_ + DOCS_NORMAL_EDITOR_UNIT_ID_KEY 与 data-u-comp=editor；sheets-drawing-ui 的文档图片构造和单元格 2 px 留白；drawing 显示上限 500 px。实际单图 body 为带段落终止符的单一图片控制符，需核对 blockId/index',
    regression: 'internal-api/image-input.test.ts：真实命令服务、工作簿/选区/图片/权限/历史与受控剪贴板端口；images/image-input-task.test.ts：同步启动、取消/重试与迟到释放；image-production.spec.ts：正式菜单、每张图片模型和像素、受控离线普通剪贴板；原生环境证明另验',
  })),
  ...['createImageCommandPreview', 'IMAGE_COMMAND_PROTOCOL', 'imageCellValueIsSingle', 'prepareLegacyImageRemoval', 'ImageCleanupScope', 'LegacyImageRemoval'].map(name => ({
    name,
    origin: '固定 SDK 图片命令、双绘图服务的 JSON1 与撤销记录，只经主线程出口使用',
    sdk: {
      '@univerjs/core': ['Univer', 'Workbook', 'UniverInstanceType', 'isICellData', 'IUndoRedoService', 'IUniverInstanceService', 'JSON1', 'JSONXActions', 'RedoCommand', 'UndoCommand', ...(['prepareLegacyImageRemoval', 'ImageCleanupScope', 'LegacyImageRemoval'].includes(name) ? ['DrawingTypeEnum', 'ICommandService', 'IPermissionService'] : [])],
      '@univerjs/drawing': ['IDrawingManagerService'],
      '@univerjs/sheets': ['SetRangeValuesCommand', 'SetRangeValuesMutation', 'getSheetCommandTarget', 'SheetsSelectionsService', 'CopySheetCommand', 'DeleteRangeMoveLeftCommand', 'DeleteRangeMoveUpCommand', 'InsertColByRangeCommand', 'InsertColCommand', 'InsertColMutation', 'InsertRangeMoveDownCommand', 'InsertRangeMoveRightCommand', 'InsertRowByRangeCommand', 'InsertRowMutation', 'InsertSheetCommand', 'InsertSheetMutation', 'MoveColsCommand', 'MoveRangeCommand', 'MoveRangeMutation', 'MoveRowsCommand', 'RemoveColByRangeCommand', 'RemoveColCommand', 'RemoveRowByRangeCommand', 'RemoveRowCommand', 'RemoveSheetCommand', ...(['prepareLegacyImageRemoval', 'ImageCleanupScope', 'LegacyImageRemoval'].includes(name) ? ['WorkbookEditablePermission', 'WorksheetEditPermission'] : [])],
      '@univerjs/sheets-drawing': ['InsertSheetDrawingCommand', 'ISheetDrawingService', 'RemoveSheetDrawingCommand', 'SetDrawingApplyMutation', 'SetSheetDrawingCommand', 'SetWorksheetBackgroundImageCommand', 'SetWorksheetBackgroundImageMutation', ...(['prepareLegacyImageRemoval', 'ImageCleanupScope', 'LegacyImageRemoval'].includes(name) ? ['DrawingApplyType', 'ClearSheetDrawingTransformerOperation'] : [])],
    },
    purpose: '模型与历史写入前只读预演；整条 Undo/Redo 在第一条 mutation 前检查；普通写值只读相关格子，结构操作只查目标表载体与双服务操作路径；旧坏图仅经绑定编辑身份的一次确认事务删除，成功后清当前书历史',
    evidence: '1.0.1 双服务 JSON1 基础操作复制路径，text-x 原地改正文；Facade 通用事件跳过 Undo/Redo。结构后处理发生在表写入之后且不回滚，须提前核对真实目标/来源/路径；manager 的 transform 数值可合法不同。InsertRowCommand 的实际 d.ts 缺声明，集中记录 ES 的 sheet.command.insert-row。清理通知与 clearUndoRedo 均按真实服务验证',
    regression: 'internal-api/image-commands.test.ts：真实命令、两份服务、普通撤销重做、复合记录提前拒绝、TextX 副作用对照与样式间接图片；images/image-source-policy.test.ts；sheet-editor.test.ts 初始化/销毁编排',
  })),
  ...['RenderImage', 'getDrawingShapeKeyByDrawingSearch'].map(name => ({
    name,
    origin: name === 'RenderImage' ? 'engine-render.Image，仅主线程出口' : 'drawing.getDrawingShapeKeyByDrawingSearch，通用绘图键计算',
    purpose: '图片浏览器探针读取真实场景内图元的原生元素，保留元素句柄核对退役清图；不另造加载或渲染路径',
    evidence: '1.0.1 drawing-ui.DrawingRenderService 按该 key 注册 Image；Image.getNative 返回实际绘制元素',
    regression: 'tests/e2e/specs/editor/images.spec.ts：实际 SDK 图片与撤权/重建后的旧元素；internal-api 注册与 Worker 边界测试',
  })),
  ...['IImageIoService', 'IURLImageService', 'IImageIoServiceParam', 'ImageSourceType', 'ImageUploadStatusType'].map(name => ({
    name,
    origin: '@univerjs/core 的图片 IO 标识、契约及枚举；仅从主线程出口使用',
    purpose: '平台替换 drawing 插件的两个图片服务；规范相对 source、独立 drawing ID、上传状态和元素缓存对齐 SDK 契约。M5-P9（CX3）起实现另带 revisitImageSource：core 补丁让 ImageCacheMap 命中时先调用它，平台补读刷新时跳过、静默补读失败的无像素来源',
    evidence: '1.0.1 core 的 image-io.service / url-image.service；drawing/lib/es/index.js:1177 在插件 onStarting 合并 override；P2-S2 规格 §2、§4；core 补丁 ImageCacheMap.getImage 的命中分支（ADR-022 的 M5-P9 补充）',
    regression: 'images/platform-image-io.test.ts：真实 drawing 注入、两路读取、文件校验/迟到结果/进度，以及真实 ImageCacheMap 命中补读（M5-P9 CX3）；tests/e2e/specs/editor/images.spec.ts（含单元格图片首读失败、清空、刷新之后撤销重新显示）',
  })),
  ...['closeImagePreview', 'imageServiceOverride', 'invalidateImageRendering'].map(name => ({
    name,
    origin: '平台对 drawing 图片服务替换及当前场景重绘的窄封装',
    sdk: { '@univerjs/core': ['DependencyOverride', 'IImageIoService', 'IURLImageService', 'Injector', 'Univer'], '@univerjs/engine-render': ['IRenderManagerService'], '@univerjs/ui': ['IGalleryService'] },
    purpose: '替换两个完整 IO 服务，按实例释放图片后只标记仍存活场景 dirty，不写模型或变更序号；无渲染插件时不强行创建它',
    evidence: '1.0.1 drawing 的 _initDependencies，engine-render 的 getRenderAll / RenderUnit.isDisposed / Scene.makeDirty；仅 ui.ts 出口，不进入公式 Worker',
    regression: 'internal-api/image-services.test.ts、images/platform-image-io.test.ts、sheet-editor.test.ts：插件配置生效、存活场景筛选、等公式退出前同步清理；真实像素由 S2 Task4 验收',
  })),
  {
    name: 'injectorOf',
    origin: '@univerjs/core 的 Univer.__getInjector()（平台的封装）',
    // injector.ts：参数与返回值的类型
    sdk: { '@univerjs/core': ['Injector', 'Univer'] },
    purpose: '取 Facade 没有暴露的服务：IFunctionService、IActiveDirtyManagerService，Worker 里的 LifecycleService，只读守卫的 IPermissionService、IUndoRedoService、IDrawingManagerService、IRenderManagerService（冻结线与行列调整的控制器）、IEditorService、IContextService，文字文档的只读守卫的 IUndoRedoService 与粘贴钩子的 IDocClipboardService（M6-P2 S5，生产代码），以及 E2E 的探针（只在测试构建里）的 IShortcutService、IEditorService、contextMenuHosts 读的 IContextMenuHostService 与文字文档的菜单核对（testing/menu-registry.ts）的 IMenuManagerService。M6-P2 S5 起经不连带表格的出口（common.ts）导出',
    evidence: 'M0-P3 报告 §7"取服务"；M0 的 create-editor.ts 经它取各项内部服务；P4 探针 (a)–(f) 全程使用',
    regression: 'E2E（S4）编辑器能打开并就绪：任何一处取服务失败都会按加载失败处理；单元测试 install-image-policy.test.ts、calculation-trigger.test.ts 核对取的是哪项服务',
  },
  {
    name: 'FORMULA_PROTOCOL',
    origin: '@univerjs/engine-formula 的 SetFormulaCalculationStart/Stop/Result/NotificationMutation、SetTriggerFormulaCalculationStartMutation、FormulaExecutedStateType，@univerjs/sheets 的 SetRangeValuesMutation；执行选项 applyFormulaCalculationResult 与通知参数 functionsExecutedState（SDK 里的字面量）',
    // formula-protocol.ts：mutation 的 id 与完成状态取自 SDK 导出的定义
    sdk: {
      '@univerjs/engine-formula': [
        'FormulaExecutedStateType',
        'SetFormulaCalculationNotificationMutation',
        'SetFormulaCalculationResultMutation',
        'SetFormulaCalculationStartMutation',
        'SetFormulaCalculationStopMutation',
        'SetTriggerFormulaCalculationStartMutation',
      ],
      '@univerjs/sheets': ['SetRangeValuesMutation'],
    },
    purpose: [
      '公式收齐（P4 设计 §3.6.6）：认出一轮计算的开始、停止、结果、逐表写回与完成；M3-P4：认出强制全量重算的触发命令（参数里 forceCalculation 为真，进入编辑时以 FORCED 创建的那一轮，收齐之前不补存）。',
      'M3-P4（S5，设计 §3.14）：主线程公式模式下销毁编辑器之前，有一轮在算（开始了、还没有结束的通知）就同步执行停止的 mutation（带 onlyLocal），等这一轮结束的通知（completedStates，被停下的是 STOP_EXECUTION）',
      '再销毁（formula-round-stop.ts，sheet-editor.ts 的 tearDown；编辑器槽位等它销毁完才新建）。依赖的约定：(1) 停止标记只在让出点检查（每 intervalCount 个公式一次，主线程模式是 20），',
      '被停下的一轮在下一个让出点返回，随即发出结束的通知；(2) 销毁时停止标记被复位（运行时的 dispose 调 reset）——所以必须先停下、等到通知再销毁，否则旧的一轮在让出点之后接着跑，',
      '用已经清空的函数表把只会得出 #NAME? 的语法树写进模块级的 FORMULA_AST_CACHE（同一页里所有实例共用，键里有 unitId），之后重建的编辑器命中它们；(3) Worker 模式下计算与这份缓存都在 Worker 里、随它终止，不需要等',
    ].join(''),
    evidence: [
      'M0-P3 报告 §3.3、§3.4、§7；engine-formula 的 calculate.controller.ts:232-257、formula-calculation-trigger.service.ts:166-176，sheets 的 calculate-result-apply.controller.ts:90-97；M0 的 e2e/v07-formula、v07-worker-timeline；P4 探针 (f) 在三个浏览器上录制的序列；',
      'M3-P4：sheets-formula 的 _getDirtyDataByCalculationMode（update-formula.controller.ts:290-305、trigger-calculation.controller.ts:299-315；1.0.1 的 lib/es/index.js:538、:2092 同样写 forceCalculation: calculationMode === 0）。',
      'M3-P4 S1 真实 Safari 复核的 F2（reviews/P4-S1-真实Safari复核.md：四个浏览器复现，主线程模式下在计算中重建，110–350 个公式得出 #NAME?，Worker 模式不受影响）；engine-formula 1.0.1 的 lib/es/index.js：',
      ':6084 模块级的 FORMULA_AST_CACHE、:6087-6102 generateAstNode 解析之后写进它；CalculateFormulaService._apply 在让出点（requestImmediateMacroTask，:14884-14891）之后才检查 isStopExecution（:14900），',
      '停下时 markedAsStopFunctionsExecuted 并返回（:14902），execute 随即在锁里发出结束（:14796），CalculateController 把它写成 SetFormulaCalculationNotificationMutation（:15133-15145）；',
      'FormulaRuntimeService.dispose 调 reset、把 _stopState 复位为 false（:10004-10006、:10086）；停止的 mutation 由 CalculateController 的命令监听调 stopFormulaExecution（:15060），',
      '触发服务停下一轮也是这条 mutation、带 onlyLocal（formula-calculation-trigger.service.ts，:43746）；core 的 syncExecuteCommand 执行完同步送出 CommandExecuted（lib/es/index.js:2214-2245）',
    ].join(''),
    regression: [
      `${FORMULA_SETTLE_REGRESSION}；M3-P4：formula-settle-tracker.test.ts"强制全量重算"（看到触发命令之前不算收齐）与 E2E tests/e2e/specs/editor/autosave.spec.ts"带公式待更新的文档进入编辑：强制重算之后补存"；`,
      'M3-P4（S5）：单元测试 formula-round-stop.test.ts、formula-settle-tracker.test.ts"有一轮在算"、sheet-editor.test.ts"主线程模式下销毁之前停下正在算的一轮"、editor-slot.test.ts"销毁要等时"；',
      'E2E tests/e2e/specs/editor/formula-rebuild.spec.ts（主线程模式下计算中进入编辑、退出编辑，之后公式的值都对；本机三个浏览器）与页面自检的校准（selftest.spec.ts 的 formula-timing-main：',
      'formula.rebuild-during-calc 要求全部与按定义算出的一致；SDK 改了停止的做法时这几条先失败）',
    ].join(''),
  },
  {
    name: 'CELL_LINK_PROTOCOL',
    origin: '@univerjs/sheets 的 SetRangeValuesMutation（id 与参数 cellValue[行][列] 的形状），@univerjs/core 的 CustomRangeType.HYPERLINK 与单元格富文本 p.body.customRanges 的形状（区间的 rangeId、rangeType、properties.url）；执行选项 fromFormula（SDK 里的字面量）；平台对这几项内部约定的封装',
    // cell-links.ts：mutation 的 id 与链接区间的种类取自 SDK 导出的定义
    sdk: { '@univerjs/core': ['CustomRangeType'], '@univerjs/sheets': ['SetRangeValuesMutation'] },
    purpose: [
      '链接的改写（profile/link-policy.ts，M3-P3 设计 §3.6，DEF-021）：订阅 Facade 的 BeforeCommandExecute，只处理这条 mutation，参数里带 p.body.customRanges 的单元格交给 contracts 的',
      ' normalizeCellLinks 就地改成规范写法、不合法的去掉链接；带 fromFormula 的（公式的结果）再把 SDK 每次重算都随机生成的链接 rangeId 与段落 paragraphId 换成由位置与序号确定的值。',
      '依赖的约定：(1) 执行前事件交出的 params 就是命令服务交给处理器、命令放进撤销栈的同一个对象，就地改写对执行、撤销与重做都生效，不多产生 mutation；',
      '(2) SDK 自动识别出的链接都经这条 mutation 写进单元格（改写器的输入假设，各种写法见证据）；',
      '(3) 链接区间的 startIndex、endIndex 都含在内（endIndex 是区间最后一个字符的下标）：单元格编辑器里粘贴多行时 SDK 把整段文字当作地址，',
      'normalizeCellLinks 改用区间覆盖的文字（contracts 的 coveredText 按 dataStream.slice(startIndex, endIndex + 1) 取）修复地址，依赖这一条；',
      'SDK 改了含义时修复静默失效——链接被去掉、文字还在，不出错（M3-P3 审查 B9）',
    ].join(''),
    evidence: [
      '同一个对象：core 的 command.service.ts:430-448、491-509（commandInfo 带着同一个 params，先调执行前的监听再交给处理器）、facade/f-univer.ts:255-268（事件的 params 是同一个引用；',
      'f-event-registry.ts:120-125 先调完全部订阅者再看 cancel，没有 try/catch，订阅者抛出会让这条命令失败）；sheets 的 set-range-values.command.ts:101-155（执行过的参数原样放进撤销栈）、',
      'sheets-ui 的 clipboard.service.ts:1090-1180（粘贴执行过的 redoMutationsInfo 原样放进撤销栈）；set-range-values.mutation.ts:253-265（处理器把 p 深拷贝进模型）；',
      'M0-P5 报告 §7 的 C7c（文字文档的命令级：改写链接地址依赖事件参数与命令处理器是同一个对象）；P3 设计前的探索 B 的探针（三个浏览器：就地改写有效，每次编辑只有一条 set-range-values，',
      '撤销两步、重做两步之后仍是改写后的写法、改写的次数不变）。',
      'SDK 自动识别的写法（1.0.1）：键入与编辑栏里键入是 sheets-hyper-link 的 set-range.controller.ts:141-207（isLegalUrl 时 Tools.normalizeUrl：有协议原样、邮箱补 mailto://、其余补 https://，ftp:// 也识别）；',
      '选中单元格粘贴纯文本是 sheets-ui 的 clipboard.controller.ts:567-640（原文，不补协议）；单元格编辑器里粘贴是 core 的 text-x/build-utils/parse.ts:55 的 fromPlainText（整段文字，两行时带换行；',
      '区间的 endIndex 是 cursor + urlText.length - 1，含在内，:70）；',
      '粘贴带 <a> 的 HTML 是 html-to-usm/converter.ts:823-842（HTMLAnchorElement.href，about:blank 的文档里相对地址原样，rangeId 取 data-rangeid 原样）；编辑栏里粘贴 HTML 是 docs-ui 的 html-to-udm',
      '（按页面地址解析成本站的绝对地址）；HYPERLINK() 是 engine-formula 的 hyperlink-engine-formula.service.ts:36-71（isLegalUrl 时 normalizeUrl，否则原文；RichTextBuilder 每次随机生成 rangeId 与 paragraphId），',
      '经 sheets 的 calculate-result-apply.controller.ts:90-97 写回（onlyLocal、fromFormula、applyFormulaCalculationResult）。不经这条 mutation 改写链接的只有引用的区域变化时 sheets-hyper-link 的',
      ' update-rich-hyper-link（只写 #gid=…&range=… 的内部锚点，本来就是规范写法）。S2 实现时的探针：公式结果的 p 有一个段落，强制重算与重开都换新的 rangeId 与 paragraphId',
      '（初次计算是 WHEN_EMPTY，HYPERLINK() 的格子没有 v，每次打开都重算：sheets-formula 的 trigger-calculation.controller.ts:291-322、engine-formula 的 formula-data.model.ts:758-796）',
    ].join(''),
    regression: CELL_LINK_REGRESSION,
  },
  {
    name: 'createResourceLoadGuard',
    origin: '@univerjs/core 的资源管理服务（IResourceManagerService 与它的实现 ResourceManagerService）、资源 hook 的形状（IResourceHook）、ILogService、UniverInstanceType（按单元类型筛选 hook：表格 UNIVER_SHEET，文字文档 UNIVER_DOC，M6-P2 S3）；平台对资源加载与序列化的观察的封装（Facade 之外，Facade 没有资源相关的 API）',
    // resource-load-guard.ts：子类、工厂的覆盖与 hook 的类型
    sdk: { '@univerjs/core': ['DependencyOverride', 'IDisposable', 'ILogService', 'IResourceHook', 'IResourceManagerService', 'ResourceManagerService', 'UniverInstanceType'] },
    purpose: [
      '打开自检（M3-P4 设计 §3.11，US-M3-15）：new Univer({ override }) 以 useFactory（deps: ILogService）换上 ResourceManagerService 的子类，只覆盖 registerPluginResource，',
      '把每个 hook 的 parseJson、onLoad 包一层只观察的委托，记下 parse-threw（非空的输入解析时抛错）、parse-swallowed（非空的输入解析成深层为空的值）、load-threw（onLoad 抛错），',
      '只记资源名、种类与异常的构造器名；另给出这一类单元（创建守卫时给定的类型）的 hook 名（档案完整性）与逐个 hook 的 toJson（资源比较与 serialize-threw）。依赖的约定：',
      '(1) 资源管理服务在注入器创建时就被资源加载服务取走，只能在构造 Univer 时覆盖；(2) 两条加载路径——单元加入时的 loadResources 与之后注册的 hook 经 register$ 的 loadHookResource——',
      '调的都是登记进来的 hook（getAllResourceHooks 与 register$ 交出的都是交给 registerPluginResource 的那一个）；(3) loadResources 跳过空串，晚注册的路径照样把空串交给 parseJson；',
      '(4) SDK 自己吞掉 parseJson、onLoad 的异常，只记日志；(5) 保存输出的正是 business 含这一类单元（创建守卫时给定的类型：表格 UNIVER_SHEET，文字文档 UNIVER_DOC，M6-P2 S3）的各 hook 的 toJson(unitId)；',
      '(6) 表格的十个 hook 都在 createWorkbook() 同步返回之前注册并加载完（6 个在 Starting 走 loadResources，4 个在 Ready 走晚注册），之后不再注册；',
      '(7) 各 hook 的 parseJson 返回 JSON 值（JSON.parse 的结果或 {}，无环的普通对象与数组），"吞成空值"用深层为空判断才成立',
    ].join(''),
    evidence: [
      '1.0.1 的 core lib/es/index.js：ResourceManagerService :26688-26760（getResourcesByType :26709 按 business 过滤、registerPluginResource :26723 先放进表再经 register$ 发出、',
      'loadResources :26733 按名称找第一条、data 为空串时跳过、catch 只记日志）；ResourceLoaderService :28452-28548（loadHookResource :28460 找到同名的就解析、不看是否为空，',
      'catch 只打 console.error；handleHookAdd :28469；register$ 的订阅 :28501；单元加入时 loadResources :28502；saveUnit :28539 取 getResources(unitId, unit.type)）；',
      'createUniverInjector :28681-28721（默认 [IResourceManagerService, { useClass: ResourceManagerService, lazy: true }] :28705，mergeOverrideWithDependencies 按标识替换，',
      ':28719 touchDependencies 资源加载服务）；sheets 的 facade.js:7240 FWorkbook.save() 走 saveUnit。各 hook 的 parseJson（1.0.1 的 lib/es/index.js）：sheets 的区域主题 :1498、',
      '工作表保护 :16277、保护点 :16325、定义名称 :17905、区域保护 :20714，sheets-drawing :804（toJson 另有第二个参数 model），sheets-conditional-formatting :2701，',
      'sheets-note :487，data-validation :328——都是"空串给 {}、解析不了给 {}"；sheets-filter :726 是裸 JSON.parse（空串与截断的 JSON 都抛错）。',
      'P4 设计前的探索 B 的探针（三个浏览器一致，scratchpad 的 p4b-probe-summary.txt）：两条路径都经过包装，十个表格 hook 在 createWorkbook 返回之前注册并加载完、之后没有再注册；',
      '截断的筛选是解析抛错，截断的条件格式、数据验证、图片、备注、定义名称是吞成空值，{表:5} 与 {表:{a:1}} 的条件格式、数据验证是加载抛错，{表:5} 的备注静默装不进（只有资源比较认得出），',
      '{表:5} 的筛选加载不报错、之后 toJson 抛错；筛选的 data 为空串时晚注册的路径照样解析而抛错（所以空串不算）；模板、只读样本、大表无误报；只捕获资源 ≤1 ms',
    ].join(''),
    regression: RESOURCE_LOAD_GUARD_REGRESSION,
  },
  {
    name: 'IAuthzIoService',
    origin: '@univerjs/core 的授权服务标识与接口（Facade 之外）',
    purpose: '编辑器身份（ADR-009，M2-P3 设计 §3.2）：new Univer({ override }) 换成按打开方式回答的实现（能编辑时全部允许，只读时只允许查看与复制）；依赖的约定是 allowed 的结果设置工作簿的权限点（每个动作要有明确的布尔值）、batchAllowed 的返回形状、create 只由（已隐藏的）保护入口调用',
    evidence: 'P4 研究摘要 §4.8 的源码核实（core 的 univer.ts:295、authz-io-local.service.ts:65-118，sheets 的 sheet-permission-init.controller.ts:171-191、333-385：Ready 与用户变化时按 allowed 的结果设置工作簿的 22 个权限点）；P4 探针 (a)：替换前后打开、编辑、增删工作表、筛选、排序、条件格式、数据验证、备注、查找替换的结果相同，40 个权限点都允许，快照没有 SHEET_AuthzIoMockService_PLUGIN',
    regression: `单元测试 identity/editor-authz-io.service.test.ts；E2E tests/e2e/specs/editor/features.spec.ts（增删工作表、排序与筛选、条件格式与数据验证、批注与查找替换，经界面操作、按服务器上的快照核对），template.spec.ts（新建文档的快照与模板逐字节相同，资源里没有 SHEET_AuthzIoMockService_PLUGIN）；只读时：${READ_ONLY_E2E}`,
  },
  {
    name: 'memoryLocalStorageOverride',
    origin: '@univerjs/core 的 ILocalStorageService 与 DependencyOverride；平台的每编辑器内存实现',
    sdk: { '@univerjs/core': ['DependencyOverride', 'ILocalStorageService'] },
    purpose: '在 UniverUIPlugin 配置中覆盖本机存储，读写克隆且每个注入器独立，销毁清空并拒绝迟到回调留下数据；偏好不跨重建/页面保存',
    evidence: '1.0.1 ui/lib/es/index.js:26796–27015（全局浏览器驱动）、:28660–28678（UI 插件注册并应用 override）；core/lib/es/index.js:26444（只替换已声明依赖）、:28631（销毁注入器）；M4-P4 S5 规格 §2.1',
    regression: 'internal-api/memory-local-storage.test.ts 经真实档案注册 UI 插件后核对全接口、实例隔离与销毁；E2E local-drafts/cleanup-storage.spec.ts 真实 SDK 偏好与清理清单',
  },
  {
    name: 'undoFocusOf',
    origin: '平台的封装：照 @univerjs/core 的撤销服务选撤销栈的判断（undoredo.service.ts 的 _getFocusedUnitId）读出撤销与重做取哪个单元，连同给定单元的撤销栈条数',
    // undo-focus.ts：三个上下文键、两个编辑器单元的 id、上下文与聚焦单元与撤销栈的服务、参数的类型
    sdk: { '@univerjs/core': ['DOCS_FORMULA_BAR_EDITOR_UNIT_ID_KEY', 'DOCS_NORMAL_EDITOR_UNIT_ID_KEY', 'EDITOR_ACTIVATED', 'FOCUSING_FX_BAR_EDITOR', 'FOCUSING_SHEET', 'IContextService', 'IUndoRedoService', 'IUniverInstanceService', 'Univer'] },
    purpose: 'E2E 的探针（只在测试构建里，editor/testing/e2e-probe.ts 的 undoFocus）：撤销没生效时的诊断附件（M6-P2 S11，需求方 2026-12-05 定：托管 Mac #15 的 Chromium 上条件格式“公式”一份在 A1 按撤销没有生效），SDK 处理 Cmd+Z 之后（下一个任务里）记下聚焦的单元、三个上下文键、撤销取哪个单元与表格的撤销栈条数（做完之后的）。只读，不改变编辑器的状态；生产代码不引用',
    evidence: 'core 的 services/undoredo/undoredo.service.ts:419-438（_getFocusedUnitId）、IUndoRedoService.getUndoRedoStatus；1.0.1 的 lib/es/index.js:25664-25670（getUndoRedoStatus）、25807-25823（_getFocusedUnitId）、25156-25195（focusUnit 随之设 FOCUSING_SHEET）',
    regression: '单元测试 internal-api/undo-focus.test.ts（读出的单元与 SDK 的 pitchTopUndoElement 选的一致：表格聚焦时没在编辑、单元格编辑器开着、编辑栏开着、编辑栏聚焦但编辑器没开着，表格不算聚焦、聚焦另一个文档单元、没有聚焦的单元）；E2E 用例失败时的附件（tests/e2e/support/sheet-capabilities.ts 的 historyStep）',
  },
  {
    name: 'disposalSafeLocaleOverride',
    origin: '@univerjs/core 的语言服务 LocaleService（Facade 之外）与 new Univer({ override }) 的依赖替换（DependencyOverride）；平台的封装（locale-service.ts 的 DisposalSafeLocaleService）',
    sdk: { '@univerjs/core': ['DependencyOverride', 'LocaleService'] },
    purpose: [
      '销毁之后不抛错的语言服务（main 16f8a1d 的 CI 上 save.spec.ts"计算进行中又改了一处"偶发的页面异常）：核心注入器里的 LocaleService 换成子类，',
      '只改销毁之后（含销毁的过程中）的 t()——交回键本身、不抛错；销毁之前的行为完全不变（load 之前照样抛错）。',
      'SDK 里有销毁之后才到点、还会调 t() 的计时器：sheets-formula 的 TriggerCalculationController 收到一轮计算的开始通知时设 1 秒的进度计时器，',
      '算完才清、销毁不清；阅读与编辑之间的切换一律重建编辑器（M3-P2 设计 §3.1），旧的那一个在这 1 秒里销毁、这一轮又还没算完时，',
      '到点调用已销毁的语言服务，抛出"Locale not initialized"，页面里一条没接住的异常（打开含公式的表格马上点"编辑"就会遇到）。',
      '同一处替换也覆盖 SDK 里别的销毁之后才调 t() 的异步回调（都要用户操作在先：ui 的剪贴板失败提示、sheets-ui 粘贴 Excel 内容、',
      '数据验证的拒绝输入提示、超链接的复制提示、插入图片出错的提示）。依赖的约定：(1) t 是构造时定义在实例上的箭头函数，子类在 super() 之后取下它、换上自己的；(2) 核心注入器按 [LocaleService] 登记，',
      'override 按标识符替换，插件按 LocaleService 注入的都是这一个实例；(3) univer.dispose() 销毁注入器时调用实例的 dispose()',
    ].join(''),
    evidence: [
      'core 的 services/locale/locale.service.ts:41-46（销毁时 _locales = null）、:83-97（t：_locales 为空时抛错）；1.0.1 的 lib/es/index.js:25402-25442',
      '（t 由 _defineProperty 定义在实例上，:25431 抛错）、:25443-25448（销毁时清空）。sheets-formula 的 controllers/trigger-calculation.controller.ts:79-85',
      '（_startProgress 调 t）、:196-215（开始的通知：setTimeout 1000）、:266-281（算完时清）、:141-146（dispose 不清）；1.0.1 的 lib/es/index.js:392-397、',
      '466-476、514-523、438-442。core 的 univer.ts:142-163（构造时 load 语言包）、:185-188（dispose 销毁注入器）、:274-297（[LocaleService]）、',
      'services/plugin/plugin-override.ts:28-43（按标识符替换）；1.0.1 的 lib/es/index.js:28595-28612、28631-28634、28681-28684、26444-26455；',
      'redi 1.1.3 的 dist/esm/index.js:713-718（ResolvedDependencyCollection.dispose 调用实例的 dispose）。',
      '复现（修之前，本机三个浏览器各 5 次全部失败）：E2E 的回归用例；打开 1500 个没有缓存值的 SUMPRODUCT 公式的表格、就绪后立即点"编辑"同样复现（Chromium）',
    ].join(''),
    regression: [
      '单元测试 internal-api/locale-service.test.ts（销毁之前与 SDK 的 LocaleService 相同；销毁之后与销毁的过程中 t() 交回键本身；',
      'SDK 的 LocaleService 销毁之后仍抛错——不再抛时这一项可以撤掉；经 new Univer({ override }) 取到的是子类，univer.dispose() 之后 t() 不抛错）、',
      'sheet-editor.test.ts（创建的编辑器用的是它）；E2E tests/e2e/specs/editor/edit-mode.spec.ts"阅读时一轮计算刚开始就点\'编辑\'"',
      '（本机三个浏览器；去掉这项替换时失败：页面异常 Locale not initialized）',
    ].join(''),
  },
  {
    name: 'IPermissionService',
    origin: '@univerjs/core 的本地权限点服务（Facade 之外）',
    purpose: '只读守卫（M2-P3 设计 §3.3）：把每张工作表"查看""复制"之外的权限点设为不允许（不存在的先 addPermissionPoint，再 updatePermissionPoint），不创建保护规则；依赖的约定是没有保护规则的工作表不会被 SDK 改回去，用户变化时 SDK 沿用原来的值',
    evidence: `${M0_READ_MODE_EVIDENCE}（read-mode.ts:105-113）；core 的 services/permission/type.ts:53-70、permission.service.ts:48-75（重复加入打出警告；更新改的是同一个对象）、univer.ts:286；sheets 的 worksheet-permission.service.ts:50-60（创建工作簿时为每张表加入权限点，初值允许）、sheet-permission-init.controller.ts:263-331、333-385（只在有保护规则时经授权服务设置；用户变化时重新加入原来的权限点）`,
    regression: READ_ONLY_GUARD_REGRESSION,
  },
  {
    name: 'IUndoRedoService',
    origin: '@univerjs/core 的撤销栈服务（Facade 之外）',
    purpose: '只读守卫（表格与文字文档，文字文档在 M6-P2 S5）：就绪时 clearUndoRedo(unitId) 清空这份文档的撤销栈（保底：阅读与编辑之间的切换一律重建编辑器，M3-P2 设计 §3.1，以只读创建时撤销栈本来就空；这一步不依赖创建的过程里没有进撤销栈的操作）；撤销与重做本身经 Facade 的 BeforeUndo、BeforeRedo 取消。M6-P2 S5 起经不连带表格的出口（common.ts）导出',
    evidence: `${M0_READ_MODE_EVIDENCE}（read-mode.ts:76-84、141-144：四种方案都拦住撤销重做、清空撤销栈，不清空时按快捷键撤销、重做内容也不变）；core 的 services/undoredo/undoredo.service.ts:44-104（clearUndoRedo 按单元清空）、univer.ts:290`,
    regression: `${READ_ONLY_GUARD_REGRESSION}（撤销与重做无效）；单元测试 read-only/doc-read-only.test.ts（文字文档：真实的撤销栈在就绪时清空）`,
  },
  {
    name: 'getAllWorksheetPermissionPoint',
    origin: '@univerjs/sheets 导出的工作表权限点清单之一（编辑、查看、管理协作者、删除保护，Facade 之外）',
    purpose: '只读守卫：与 getAllWorksheetPermissionPointByPointPanel 合起来去重，去掉查看与复制，得到只读时关掉的工作表权限点（1.0.x 共 16 个）',
    evidence: `${M0_READ_MODE_EVIDENCE}（read-mode.ts:42-49）；sheets 的 services/permission/worksheet-permission/utils.ts:20-43（两份清单共 18 个，SDK 加入与重设权限点时用的也是它们）`,
    regression: READ_ONLY_GUARD_REGRESSION,
  },
  {
    name: 'getAllWorksheetPermissionPointByPointPanel',
    origin: '@univerjs/sheets 导出的工作表权限点清单之二（保护面板里的 14 项：复制、增删行列、筛选、排序、设置样式与值……，Facade 之外）',
    purpose: '同 getAllWorksheetPermissionPoint',
    evidence: '同 getAllWorksheetPermissionPoint',
    regression: READ_ONLY_GUARD_REGRESSION,
  },
  {
    name: 'WorksheetViewPermission',
    origin: '@univerjs/sheets 的工作表"查看"权限点类（Facade 之外）',
    purpose: '只读守卫保留的工作表权限点：查看是打开的前提',
    evidence: `${M0_READ_MODE_EVIDENCE}（保留"查看"与"复制"）；插件档案 v1 §5.2；sheets 的 services/permission/permission-point/worksheet/view.ts`,
    regression: READ_ONLY_GUARD_REGRESSION,
  },
  {
    name: 'WorksheetCopyPermission',
    origin: '@univerjs/sheets 的工作表"复制"权限点类（Facade 之外）',
    purpose: '只读守卫保留的工作表权限点：只读时可以选中与复制内容（US-M2-11）',
    evidence: `${M0_READ_MODE_EVIDENCE}；M0-P3 审查 R6：复制要求工作簿与工作表的复制权限点都为真（sheets-ui 的 commands/commands/clipboard.command.ts:155-161）；FWorksheetPermission.setReadOnly() 连它也关掉（报告 §5.3）`,
    regression: `${READ_ONLY_GUARD_REGRESSION}（复制可用）`,
  },
  {
    name: 'WorkbookViewPermission',
    origin: '@univerjs/sheets 的工作簿"查看"权限点类（Facade 之外）',
    purpose: '编辑器身份：只读时授权服务允许的动作取它的 subType（UnitAction.View），不为 UnitAction 新增 @univerjs/protocol 依赖；与只读守卫保留的工作表权限点是同一组定义',
    evidence: 'sheets 的 services/permission/permission-point/workbook/view.ts（subType 为 UnitAction.View）、workbook-permission/util.ts:21-69（Ready 时按 allowed 设置的 22 个工作簿权限点与动作）；M0-P3 报告 §5、插件档案 v1 §5.2（只读时保留查看与复制）',
    regression: `单元测试 identity/editor-authz-io.service.test.ts（只读时只允许查看与复制，取值与 UnitAction 一致）；${READ_ONLY_E2E}`,
  },
  {
    name: 'WorkbookCopyPermission',
    origin: '@univerjs/sheets 的工作簿"复制"权限点类（Facade 之外）',
    purpose: '编辑器身份：只读时授权服务允许的动作取它的 subType（UnitAction.Copy）：复制要求工作簿与工作表的复制权限点都为真',
    evidence: 'sheets 的 services/permission/permission-point/workbook/copy.ts（subType 为 UnitAction.Copy）；M0-P3 审查 R6（sheets-ui 的 commands/commands/clipboard.command.ts:155-161）',
    regression: `单元测试 identity/editor-authz-io.service.test.ts；${READ_ONLY_E2E}（复制可用）`,
  },
  {
    name: 'IDrawingManagerService',
    origin: '@univerjs/drawing 的图片管理服务（Facade 之外；与 @univerjs/sheets-drawing 的 ISheetDrawingService 是两个实例）',
    purpose: '只读守卫（M2-P3 S3 的 E2E 发现之后）：applyWorksheetPoints 同一步里 setDrawingEditable(false)，之后画出来的浮动图片不挂变换框，点不中、拖不动',
    evidence: [
      'M2-P3 S3 的 E2E：只读时浮动图片照样能选中，拖动被权限检查拦下之后图片停在拖到的位置（模型没变，换表后复原）。',
      '根因：drawing-ui 画图片时按这个服务的 getDrawingEditable() 决定是否挂变换框（services/drawing-render.service.ts:193-196，1.0.1 的 lib/es/index.js:857、915），它的初值是 true、没有别处改它；',
      'sheets-drawing-ui 的 sheet-drawing-permission.controller.ts 按工作簿与工作表的"编辑"权限点只设 ISheetDrawingService 的同名标志（:150-193、312-433，渲染不读它），另外只对当时已经画出的对象摘掉变换框，',
      '切到有图片的表时图片是之后才画的，照样挂上变换框。修复时实测：只设 ISheetDrawingService 的标志，三个浏览器上图片照样能选中、拖动；设这个服务的标志之后点不中、拖不动，能编辑时不受影响',
    ].join(''),
    regression: `单元测试 read-only/read-only-guard.test.ts（applyWorksheetPoints 之后图片不可编辑）；${READ_ONLY_E2E}（拖动与删除浮动图片：图片没有被选中，位置不变，快照不变；能编辑时的对照照常改动）`,
  },
  {
    name: 'NOTE_TEXTAREA_SELECTOR',
    origin: 'sheets-note-ui 的批注浮层给文本框的 DOM 标记 data-u-comp="note-textarea"（views/Note.tsx:156-158；design 的 Textarea 把它放在 <textarea> 上，1.0.1 的 lib/es/index.js:691）；平台对这个约定的封装',
    purpose: '只读守卫（read-only/note-popup.ts）：在页面上观察批注浮层出现，把文本框设为只读；M3-P4：面板的防抖（PANEL_DEBOUNCES 的批注一项）认出批注浮层开着',
    evidence: 'M2-P3 S3 的 E2E：批注浮层总是可以输入的文本框（Note.tsx 没有只读的开关，打开时还会被程序聚焦，:98-106），只读时键入之后写回批注的 mutation 被防火墙取消、界面复原；修复时实测：设为只读之后键入不改内容，文字照常显示',
    regression: `单元测试 read-only/note-popup.test.ts；${READ_ONLY_E2E}（悬停看到批注，文本框只读，键入之后内容不变）；M3-P4 的回归见 PANEL_DEBOUNCES`,
  },
  {
    name: 'PANEL_DEBOUNCES',
    origin: '按防抖写模型的面板的 DOM 标记与防抖时长（SDK 里的字面量）：sheets-note-ui 的批注浮层（文本框 data-u-comp="note-textarea"，ui 的 useDebounceFn 默认 300 ms）、sheets-data-validation-ui 的详情面板（根元素 data-u-comp="data-validation-detail"，lodash debounce 1000 ms）、ui 的右侧侧栏展开时（根元素 data-u-comp="sidebar" 且 aria-expanded="true"，ui 1.0.1 的 lib/es/index.js:6378；里面 docs-ui 的段落设置攒 16 ms、drawing-ui 的图片变换面板 300 ms，取最长的 300 ms，M6-P2 的 Codex 合并前评审 CX2）；平台对这些约定的封装',
    purpose: '面板的防抖（M3-P4 设计 §3.4，panel-debounce-watch.ts；表格与文字文档的编辑器都用，文字文档自 M6-P2 的 Codex 合并前评审 CX2 起；那时起经不连带表格的出口（common.ts）导出）：这些面板开着时有用户输入，就记下"SDK 的防抖到点"的时刻；退出编辑、交出与按保存的捕获之前（立即上传在按下时的准备：snapshot-capture.ts 的 settleInputs）、失去编辑权的捕获之前等到这一刻，最后的改动先写进模型再捕获、再销毁编辑器。到点之前算"还没写进模型的输入"（Codex 评审 CX4，uncommitted-input.ts）：保存的状态机据此算未保存，页头不说已保存到云端、离开提示拦下',
    evidence: [
      'ui 的 views/hooks/use-debounce.ts:19-30（组件卸载时不清计时器）与 sheets-note-ui 的 views/Note.tsx:110-143（1.0.1 的 ui lib/es/index.js:6584-6592、sheets-note-ui lib/es/index.js:648、:691）；',
      'sheets-data-validation-ui 的 DataValidationDetail 原包三种更新共用尾调用且卸载不 flush；M5-P3-S4 补丁按输入顺序积累字段增量，仅合并连续同类编辑；历史同步范围正文，范围命令的公式平移不会被旧字段覆盖。关闭/卸载同步提交，规则删除/本工作簿历史操作取消，原工作簿退役不写同 id 新对象；失败保留待办。M5-P7（M5R-I-05）：入队时剔除被同字段后续值覆盖的更早设置；提交不了的设置并入下一项设置后出队，其他种类照常提交；仍提交不了的留在待办里、字段显示错误，并按 PANEL_UNCOMMITTED_EVENT 告知平台（提交成功、失败与取消时同步派发）；详情卸载时的最后一次提交：被拒的设置照常先并入后面的设置，仍提交不了就整组丢掉条件字段（类型、运算符、两个条件值）、只带独立的“忽略空值”再试一次，还不行就丢掉整项，其余按原顺序提交（S14 审查 E1、E5 与复验）。见 patches/univer-data-validation-ui.json、ADR-010。',
      'sheets-formula-ui 的范围高亮同时登记 UR-036：按执行时的当前文本重新解析，禁止旧语法树回写新输入；UR-037 在编辑器焦点切换前保留逻辑光标，防止 blur 发出旧渲染选区覆盖新输入位置。数据验证解析结果先按原工作表核对 isValidRange。两补丁不增加公开 API，平台捕获仍等原窗口；批注关闭不提交的原行为继续由此等待保护。',
      '右侧侧栏（M6-P2 的 Codex 合并前评审 CX2）：docs-ui 的 useFirstParagraphLineSpacing 把行距与行距规则经 bufferTime(16) 攒起来才执行 DocParagraphSettingCommand、卸载时退订（1.0.1 的 lib/es/index.js:23021-23032）；drawing-ui 的 DrawingTransform 的宽、高、横纵位置经 lodash debounce（INPUT_DEBOUNCE_TIME = 300，:3663、:3759-3832）才 featurePluginUpdateNotification，表格的图片侧栏（sheets-drawing-ui 的 sidebar.operation.sheet-image）用它；文字文档的图片侧栏（docs-drawing-ui 的 sidebar.operation.doc-image）给 DrawingCommonPanel 传 hasTransform: false（docs-drawing-ui :5186），这个面板挂着但藏起来（drawing-ui :3851），文字文档里攒着再写的只有行距，300 ms 来自表格。ui 的 SidebarService.close 只把 visible 置假（:27221-27231），Sidebar 照样渲染 children（:6253-6266、:6426-6429），面板不卸载、DOM 还在，面板的根元素又没有标记，所以按侧栏的 aria-expanded（:6378-6381）认出开着、取最长的时长；文字文档档案其余界面包里的延迟（悬停、滚动、重画、查找的匹配、段落设置侧栏换 key 重建）只管界面，见 panel-debounces.ts 的文件头。',
    ].join(''),
    regression: '单元测试 data-validation-panel.test.tsx（实际 SDK 详情、队列、规则与命令）、panel-debounce-watch.test.ts、uncommitted-input.test.ts、save-coordinator.test.ts、snapshot-capture.test.ts、doc-editor.test.ts（文字文档的接线）；E2E data-validation-panel.spec.ts 的连续输入、范围、类型、关闭、删除历史、范围撤销再确认、custom 平移与重开后公式正文，autosave.spec.ts 既有的面板退出和自动保存边界，以及侧栏的两条（时间停住时改了之后立即退出编辑，服务器上是改过的）：文字文档段落设置的行距、表格图片变换面板的宽度。SDK 升级须同时复验原窗口与补丁移除条件',
  },
  ...['PANEL_UNCOMMITTED_ATTRIBUTE', 'PANEL_UNCOMMITTED_EVENT'].map(name => ({
    name,
    origin: '平台自己的 sheets-data-validation-ui 补丁（UR-033 的 M5-P7 增量，M5R-I-05）与平台之间的约定：详情根元素上的属性 data-nerve-uncommitted，与在详情所在 document 上派发的事件 nerve-panel-uncommitted（detail.uncommitted 为布尔值）',
    purpose: '数据验证详情有设置被命令拒绝（不合法的条件）、还留在待办里时，补丁挂上属性并派发 uncommitted:true；提交成功、撤销重做取消或卸载时撤下并派发 false。panel-debounce-watch.ts 据此把它算作“还没写进模型的输入”：页头不说已保存、离开提示拦下；settled 不等它（要用户改正）。M6-P2 的 Codex 合并前评审 CX2 起经不连带表格的出口（common.ts）导出',
    evidence: '补丁 patches/@univerjs__sheets-data-validation-ui@1.0.1.patch 的 DataValidationDetailInner：onFailed 置 uncommitted 并 setShowError(true)，onFlushed 清除；reportedUncommitted 只在变化时派发，卸载时补派 false。名称是平台自定，不来自上游 SDK',
    regression: '单元测试 data-validation-panel.test.tsx（实际发布包详情：被拒后属性与事件、改正后撤下、卸载时撤下）、panel-debounce-watch.test.ts（事件约定、与防抖合成、settled 不等、畸形事件不算）',
  })),
  {
    name: 'FORMULA_BAR_INPUT_SELECTOR',
    origin: 'sheets-ui 编辑栏的 DOM 标记：根元素 data-u-comp="formula-bar"、编辑框 formula-editor、左边的按钮 formula-bar-actions（views/formula-bar/FormulaBar.tsx:298-402）；平台对这个约定的封装',
    purpose: '只读守卫（read-only/formula-bar.ts）：在页面上拦下落在编辑框与按钮上的指针事件，编辑栏点不进去',
    evidence: [
      'M2-P3 S3 的 E2E：只读时点过编辑栏，查找的快捷键失效、格式的快捷键转给文字编辑器。',
      '根因：工作簿不可编辑、又没有保护规则时，FormulaBar.tsx:252-262 只聚焦编辑栏的内部编辑器，FOCUSING_FX_BAR_EDITOR 与 EDITOR_ACTIVATED（docs-ui 的 editor-manager.service.ts:197-225）置为真，',
      '复位它们的 _exitInput（editing.render-controller.ts:870-874）只在单元格编辑器关闭时执行，只读时走不到。',
      '修复时实测：sheets-ui 的 disableEdit 不行（单元格编辑器不渲染，复制与方向键失效；编辑框外层写着 pointer-events: auto，FormulaBar.tsx:374，照样点得进去）；拦下指针事件之后点编辑栏不再聚焦，查找、复制照常',
    ].join(''),
    regression: `单元测试 read-only/formula-bar.test.ts；${READ_ONLY_E2E}（编辑栏点不进去；点过编辑栏、在单元格上键入之后查找与复制照常）`,
  },
  {
    name: 'FIND_ADVANCED_LINK_SELECTOR',
    origin: 'find-replace 查找面板的 DOM 标记：根元素 data-u-comp="find-replace-dialog"（views/dialog/FindReplaceDialog.tsx:354）与它下面放着"替换 / 高级查找"链接的那一块（:110-122 的 div > a；1.0.1 的 lib/es/index.js:1632-1639）；平台对这个约定的封装',
    purpose: '只读守卫（read-only/advanced-find.ts，DEF-028）：只读时在 head 里加一条样式藏起这个链接（它执行的打开替换被只读守卫取消，点了没有反应），销毁时去掉。文字文档的查找面板是同一个组件，文字文档的只读守卫同样藏起它（M6-P2 S5，经不连带表格的出口 common.ts 导出）',
    evidence: 'M2-P3 S3 的 E2E 发现只读时链接仍显示、点了没有反应（DEF-028）；面板的组件没有藏起它的开关，面板经弹出层渲染在 body 下（ui 的 Workbench.tsx 的 portalContainer），不在编辑器的容器里；M3-P2 S3 修复时实测：只读时三个浏览器上都看不到链接，查找照常',
    regression: ADVANCED_FIND_REGRESSION,
  },
  {
    name: 'IEditorService',
    origin: '@univerjs/docs-ui 的编辑器管理服务（Facade 之外）',
    purpose: '只读守卫（read-only/formula-bar.ts 的 releaseFormulaBarEditor）：订阅 focus$，焦点落到编辑栏的编辑器（getFocusId）时 blur(true) 放开；依赖的约定是 focus 先记下焦点再送出 focus$，blur 复位 EDITOR_ACTIVATED 等上下文、移走 DOM 焦点、把当前文档换回聚焦之前的。另外 E2E 的探针（只在测试构建里，testing/e2e-probe.ts 的 formulaBarText）经 getEditor(编辑栏).getDocumentData() 读编辑栏显示的文字（M2-P6 复核 F2）',
    evidence: [
      'P3 审查 A1：在别处按下、在编辑框上松开，sheets-formula-ui 的编辑框自己的 onMouseUp（views/formula-editor/index.tsx:535-549、hooks/use-focus.ts:60）经这个服务聚焦编辑栏，',
      'EDITOR_ACTIVATED 置为真，查找与方向键失效（三个浏览器复现）；docs-ui 的 services/editor/editor-manager.service.ts（1.0.1 的 lib/es/index.js:4501-4534：',
      'focus 先 _setFocusId 再 _focus$.next，blur 复位 EDITOR_ACTIVATED、FOCUSING_EDITOR_STANDALONE、FOCUSING_COMMENT_EDITOR，编辑器的 blur 让输入元素失去焦点，',
      'preserveHostFocus 的编辑栏换回原来的当前文档）；编辑框的 useRefactorEffect 在 React 提交之后再置一次 EDITOR_ACTIVATED（sheets-formula-ui 的 lib/es/index.js:2872-2889），所以在微任务里放开',
    ].join(''),
    regression: `${FORMULA_BAR_RELEASE_REGRESSION}；探针读编辑栏：${READ_ONLY_SHORTCUTS_E2E}`,
  },
  {
    name: 'IContextService',
    origin: '@univerjs/core 的上下文服务（Facade 之外）',
    purpose: '只读守卫放开编辑栏时把 FOCUSING_FX_BAR_EDITOR 复位为假',
    evidence: 'core 的 services/context/context.service.ts；sheets-ui 结束编辑时复位的正是 FOCUSING_EDITOR_INPUT_FORMULA、EDITOR_ACTIVATED、FOCUSING_FX_BAR_EDITOR（editing.render-controller.ts:870-874，1.0.1 的 lib/es/index.js:11846-11848）',
    regression: FORMULA_BAR_RELEASE_REGRESSION,
  },
  {
    name: 'FOCUSING_FX_BAR_EDITOR',
    origin: '@univerjs/core 的上下文键：编辑栏正被聚焦（SDK 的常量）',
    purpose: '只读守卫放开编辑栏时复位它：FormulaBar 在编辑框上按下时置为真；它为真时表格的方向键、查找等快捷键不生效，编辑栏的编辑框会反复重新聚焦',
    evidence: 'sheets-ui 的 views/formula-bar/FormulaBar.tsx:252-262（1.0.1 的 lib/es/index.js:22123-22145），whenSheetEditorFocused 要求它为假（:55），结束编辑时复位（:11848）；sheets-formula-ui 的编辑框按它（isFocus）重新聚焦（lib/es/index.js:6774-6809）',
    regression: FORMULA_BAR_RELEASE_REGRESSION,
  },
  {
    name: 'DOCS_FORMULA_BAR_EDITOR_UNIT_ID_KEY',
    origin: '@univerjs/core 的常量：编辑栏内部编辑器的单元 id（"__INTERNAL_EDITOR__DOCS_FORMULA_BAR"）',
    purpose: '只读守卫认出焦点落在编辑栏的编辑器上（IEditorService.getFocusId）；E2E 的探针按它取编辑栏的编辑器、读显示的文字（M2-P6 复核 F2）',
    evidence: 'sheets-ui 的 FormulaBar.tsx 把它作为编辑框的 editorId（1.0.1 的 lib/es/index.js:22203），sheets-formula-ui 的编辑框按它注册编辑器（lib/es/index.js:6697-6700）；P3 审查 A1 的探查：聚焦之后的活动元素是 #__editor___INTERNAL_EDITOR__DOCS_FORMULA_BAR；sheets-ui 选区变化时把当前单元格的内容同步进这个编辑器的文档（lib/es/index.js:28907-28927 的 _syncFormulaEditorContent）',
    regression: `${FORMULA_BAR_RELEASE_REGRESSION}；${READ_ONLY_SHORTCUTS_E2E}`,
  },
  {
    name: 'IRenderManagerService',
    origin: '@univerjs/engine-render 的渲染管理服务（Facade 之外）',
    purpose: '只读守卫（read-only/freeze-handles.ts、header-resize.ts）：按 unitId 取这份文档的渲染单元（getRenderUnitById），再取它的冻结线控制器与行列调整控制器',
    evidence: 'engine-render 的 render-manager/render-manager.service.ts、render-unit.ts（1.0.1 的 lib/es/index.js:38583-38585 with 取渲染单元里的实例，38736-38743 渲染模块注册时加进已有的渲染单元）；P3 审查 B2',
    regression: `${FREEZE_LOCK_REGRESSION}；${HEADER_RESIZE_LOCK_REGRESSION}`,
  },
  {
    name: 'HeaderFreezeRenderController',
    origin: '@univerjs/sheets-ui 的冻结线渲染控制器（渲染模块，Facade 之外）',
    purpose: '只读守卫：在它的拦截点 FREEZE_PERMISSION_CHECK 上注册总是不允许的拦截器，冻结线移上不显示可拖动的光标、按下不开始拖动',
    evidence: [
      'P3 审查 B2：只读时冻结线照样拖得动，set-frozen 被防火墙取消，界面上的冻结线停在拖到的位置。',
      '根因：sheets-ui 的 controllers/render-controllers/freeze.render-controller.ts 在移上、按下与拖动时问 FREEZE_PERMISSION_CHECK（1.0.1 的 lib/es/index.js:14182、14306、14325、14399、14415），',
      '按权限拦它的 SheetPermissionInterceptorCanvasRenderController._initFreezePermissionInterceptor（:32070-32077）没有被调用（构造函数只调用了另外四个，:31973-31976）；',
      '冻结线控制器在插件的 onRendered 才注册为渲染模块（:36024-36088），所以就绪时装上',
    ].join(''),
    regression: FREEZE_LOCK_REGRESSION,
  },
  {
    name: 'HeaderResizeRenderController',
    origin: '@univerjs/sheets-ui 的行列调整渲染控制器（渲染模块，Facade 之外）',
    purpose: '只读守卫（read-only/header-resize.ts，DEF-027）：在它的拦截点 HEADER_RESIZE_PERMISSION_CHECK 上注册优先级高于 SDK 的、总是不允许的拦截器，只读时任何行列的分隔线都不显示调整的控制点、拖不动',
    evidence: [
      'M3-P2 S3 的 E2E 核实（没有冻结的表，只读）：第 1、2 行之间与 A、B 列之间的分隔线移上去是 row-resize、col-resize，拖得动，松开时 delta-row-height、delta-column-width 被权限检查拦下并弹出只读的提示；',
      '第 5、6 行之间与 D、E 列之间没有光标、没有命令（Chromium、WebKit）。根因：SheetPermissionInterceptorCanvasRenderController._initHeaderResizePermissionInterceptor',
      '（1.0.1 的 lib/es/index.js:31993-32008）写的是 if (rangeParams.row) … else if (rangeParams.col)，索引 0 两个条件都不成立、一律放行；',
      '行列调整控制器在移上时问这个拦截点（:15640、15660），拦截器按优先级从高到低执行（core 的 common/interceptor.ts 的 composeInterceptors），SDK 的没有优先级；',
      '控制器在插件的 onRendered 才注册为渲染模块（sheets-ui 的 plugin.ts 的 _registerRenderModules），所以就绪时装上',
    ].join(''),
    regression: HEADER_RESIZE_LOCK_REGRESSION,
  },
  {
    name: 'IShortcutService',
    origin: '@univerjs/ui 的快捷键服务（Facade 之外；Facade 的 FShortcut 只能派发按键与停用快捷键，列不出已注册的快捷键）',
    purpose: 'E2E 的探针（只在测试构建里，testing/probe-shortcuts.ts，表格与文字文档的探针共用）：getAllShortcuts 列出 SDK 当前注册的全部快捷键，只读的快捷键回归逐个按遍，SDK 升级带来的新入口由它发现（M2-P6 复核 F1、F2 之后；文字文档 M6-P2 S5）；生产代码不用它。M6-P2 S5 起经不连带表格的界面出口（common-ui.ts）导出',
    evidence: [
      'M2-P6 复核 S4：审查者对全部已注册的快捷键（1.0.1 在苹果的平台上 143 项，按页面的平台归并成 78 种组合）在只读页上逐个按，发现"搜索功能"面板（F1）与快速求和（F2）。',
      'ui 的 services/shortcut/shortcut.service.ts（1.0.1 的 lib/es/index.js:1027-1030 getAllShortcuts 给出每一项；:1109 起 _getBindingFromItem 按平台取 mac、win、linux 或 binding；',
      'PlatformService 按 navigator.appVersion 判断平台，:953-959）',
    ].join(''),
    regression: `${READ_ONLY_SHORTCUTS_E2E}；${DOC_READ_ONLY_SHORTCUTS_E2E}`,
  },
  {
    name: 'contextMenuHosts',
    origin: '@univerjs/ui 的 ContextMenuHostService 里登记的右键菜单（私有字段 _menuMap 的键，平台的封装）',
    // context-menu.ts：参数的类型与取服务的标识
    sdk: { '@univerjs/core': ['Univer'], '@univerjs/ui': ['IContextMenuHostService'] },
    purpose: 'E2E 的探针与页面自检（只在测试构建里）判断 SDK 挂没挂上单元格与工作表标签的右键菜单：只读时两个都不挂，右键不会弹出菜单，这是结构上的判定，不靠"等两帧只看一次"的时间窗；能编辑时都挂上，作为它的对照（M5-P8 托管 Mac 第 5 轮之后，需求方 2026-11-11 决定）；文字文档的探针同样给出（正文的右键菜单 desktop-context-menu，页面自检用，M6-P2 S10），所以 M6-P2 S10 起经不连带表格的界面出口（common-ui.ts）导出；生产代码不用它',
    evidence: [
      'ui 1.0.1 的 lib/es/index.js：ContextMenuHostService 的 _menuMap 是 Map，registerMenu 写入、注销时删除（:4691、:4698-4701）；AnchoredContextMenu 挂上之后在 effect 里按 hostId 登记、卸下时注销（:6082-6090）；',
      '单元格菜单的 hostId 是 desktop-context-menu（:6183），Workbench 的 contextMenu 缺省为真、为真时才渲染 DesktopContextMenu（:6732、:6851）；',
      'sheets-ui 1.0.1 的 lib/es/index.js：工作表标签菜单的 hostId 是 sheetbar-tabs-context-menu- 加 6 位随机后缀，showContextMenu 为假时只渲染标签本身（:22423-22424），它取界面插件配置的 contextMenu ?? true（:23405）；',
      '只读档案 contextMenu: false（profile/sheet-profile.ts）。',
      '托管 Mac 第 5 轮：能编辑时右键菜单在等两帧之后约 150 毫秒才渲染，原来"等两帧只看一次"的对照失败（P8 实施记录“第 5 轮产物的核对与原因”）',
    ].join(''),
    regression: '单元测试 internal-api/context-menu.test.ts（真实的 ContextMenuHostService：没有登记时为空、登记之后列出、注销之后不再列出；服务没有这个字段时抛错）与 testing/doc-probe.test.ts；E2E tests/e2e/specs/editor/read-only.spec.ts"界面没有编辑入口"（只读时两个都不在、能编辑时两个都在且右键确实弹出菜单）与 selftest.spec.ts 的页面自检（context-menu.mounted / unmounted），文字文档的页面自检 doc-editor/selftest.spec.ts（同名的两项）',
  },
  {
    name: 'LifecycleService',
    origin: '@univerjs/core 的生命周期服务',
    purpose: 'Worker 里没有 Facade：等生命周期到 Ready（主线程在 Worker 里创建工作簿副本之后）再装 IMAGE() 的限制并回报',
    evidence: 'core 的 univer.ts:202-238（第一次创建单元时进入 Ready）；M0 的 image-function-policy.ts:63-70；P4 探针 (d)：三个浏览器上 Worker 都回报安装成功，编辑器约 0.5 秒就绪',
    regression: 'E2E（S4）编辑器能就绪（收不到 Worker 的回报就按加载失败处理）、外链的 IMAGE() 显示 #VALUE!',
  },
  {
    name: 'BaseFunction',
    origin: '@univerjs/engine-formula 的公式函数基类',
    purpose: 'IMAGE() 的 restricted 包装继承它（插件档案 v1 §6.2）',
    evidence: 'M0-P4 报告 §3.2、§4；engine-formula 的 functions/lookup/image/index.ts（原执行器不读实例状态）；P4 探针 (d)',
    regression: IMAGE_POLICY_REGRESSION,
  },
  {
    name: 'imageLiteralSource',
    origin: '固定 engine-formula 的词法来源标记与 Value/Function AST 协议',
    sdk: { '@univerjs/engine-formula': ['BaseAstNode'] },
    purpose: 'IMAGE 首参同时证明是原公式字面量与当前字符串值，拒绝名称展开、拼接和计算结果；主线程与 Worker 共用',
    evidence: 'M5-P2-S3 实际解析器反例：定义名称展开后与字面量 AST 相同；补丁在展开前证明、真实拼接精确位置传递，不按调用序号配对。标记不进入快照，缺少标记默认拒绝',
    regression: 'internal-api/image-formula-source.test.ts、image-function/restricted-image-function.test.ts；实际 Lexer/Parser/Interpreter 的多个同地址调用、嵌套名称、命名尺寸、LET/LAMBDA、缓存和异步路径；E2E 两种公式模式',
  },
  {
    name: 'BaseValueObject',
    origin: '@univerjs/engine-formula 的值对象基类',
    purpose: 'IMAGE() 的 AST 包装安全收窄 getVariant 的值，保持引用转数组、缺省参数及日期语义',
    evidence: '同 BaseFunction；FunctionNode._calculateAst 提供原 _getChildVariant，传入参数为 BaseValueObject 或引用/null，不使用不安全强转；M5-P2-S3 改为证明来源后转交',
    regression: IMAGE_POLICY_REGRESSION,
  },
  {
    name: 'ErrorType',
    origin: '@univerjs/engine-formula 的错误类型枚举',
    purpose: 'IMAGE() 的包装对非平台地址返回 #VALUE!',
    evidence: 'M0-P4 报告 §3.2（restricted：外链与 data URL 显示 #VALUE!）；P4 探针 (d)',
    regression: IMAGE_POLICY_REGRESSION,
  },
  {
    name: 'ErrorValueObject',
    origin: '@univerjs/engine-formula 的错误值对象',
    purpose: 'IMAGE() 的包装构造 #VALUE! 的结果',
    evidence: '同 ErrorType',
    regression: IMAGE_POLICY_REGRESSION,
  },
  {
    name: 'IFunctionService',
    origin: '@univerjs/engine-formula 的函数服务',
    purpose: '取出原来的 IMAGE 执行器、注册同名的包装、清掉 IMAGE 的公式缓存，再核对生效的是包装',
    evidence: 'M0-P4 报告 §3.2、§4；engine-formula 的 function.service.ts:74-79（后注册的覆盖先注册的）、formula.controller.ts:135-147（内置函数在引擎插件 onReady 时注册）',
    regression: IMAGE_POLICY_REGRESSION,
  },
  {
    name: 'IActiveDirtyManagerService',
    origin: '@univerjs/engine-formula 的脏区转换服务',
    purpose: '公式收齐的"排队"判断：命令登记了脏区转换、shouldTrigger 没有排除它、脏区非空，SDK 就会开始（或排队）新的一轮',
    evidence: 'M0-P3 报告 §3.4 第 2 条、§7；engine-formula 的 formula-calculation-trigger.service.ts:85-130、265-274；P4 探针 (f)："计算进行中再改一次"时第一轮完成后仍判为排队，第二轮写回后才收齐，值与重算一致',
    regression: FORMULA_SETTLE_REGRESSION,
  },
  {
    name: 'IMenuManagerService',
    origin: '@univerjs/ui 的菜单服务（Facade 之外；Facade 的 FMenu 只能新增菜单，列不出已注册的菜单项；经不连带表格的界面出口 common-ui.ts）',
    purpose: '文字文档的 E2E 探针（只在测试构建里，testing/menu-registry.ts）：逐个位置取已注册的菜单，展开子菜单，交回每一项的 id、路径与是否隐藏。隐藏清单的 id 改名之后隐藏会悄悄失效，jsdom 里起不来界面插件，由 E2E 经它核对每个 id 在运行时存在、确实隐藏（M6-P2 S5 spec §9，P2 设计 §3.6）；生产代码不用它',
    evidence: [
      'ui 1.0.1 的 lib/es/index.js：MenuManagerService.getMenuByPositionKey 按位置名找到菜单的子树、_buildMenuSchema 逐项经注入器执行菜单项的工厂，',
      '按菜单项的 id 取界面插件配置的 menu（找不到时按位置的键），有配置时 mergeMenuConfigs 把 hidden 合进 hidden$（:1507-1560、:507-533：已有 hidden$ 时经 switchMap 换成配置的值）；',
      'M0-P5 的菜单审计同样读 hidden$ 订阅时同步给出的值（spikes/m0/src/harness/menu-audit.ts）',
    ].join(''),
    regression: '单元测试 testing/menu-registry.test.ts（展开子菜单、读出隐藏、不同步给出时为 null）；E2E tests/e2e/specs/doc-editor/guards.spec.ts 的运行时核对（隐藏清单的每一项都找得到、都已隐藏，编辑与阅读两种打开方式）',
  },
  {
    name: 'deleteFromDocBody',
    origin: '@univerjs/core 公开导出的 updateAttributeByDelete（Facade 之外，经不连带表格的出口 common.ts）',
    sdk: { '@univerjs/core': ['IDocumentBody', 'updateAttributeByDelete'] },
    purpose: '文字文档加载时的规范（M6-P2 S6 spec §3，ED/doc-normalize.ts）：删去多余的分节符字符。SDK 删字用的同一个函数，dataStream 与全部带下标的列表一并改写、落在删去范围里的条目一并去掉，下标的语义与编辑器里删字一致；就地改写调用方拷贝的正文，不经命令、不进撤销栈',
    evidence: '1.0.1 core 的 lib/es/index.js：updateAttributeByDelete 改写 renderedPageBreaks、textRuns、paragraphs、sectionBreaks、customBlocks、docxRawCustomBlocks、docxRawBlocks、docxExportExcludedRanges、tables、columnGroups、blockRanges、customRanges、customDecorations 与 dataStream（:16119-16159）；TextX.apply 的删除一步调用它（textXApply → deleteApply，:16400-16438）；M6-P2 S6 spec §2 的探查：M0 样本插入多余分节符再规范，逐字节回到原样',
    regression: '单元测试 internal-api/doc-body.test.ts（字符与条目去掉、之后各类下标前移）、doc-normalize.test.ts（插入多余分节符再规范逐字节回到原样，真实 SDK 建好之后立即捕获与规范的结果相同）；E2E tests/e2e/specs/doc-editor/normalize.spec.ts（S6 第 3 批）',
  },
  ...['previewDocBodyEdit', 'withDocParagraphs', 'insertDocParagraphs'].map(name => ({
    name,
    origin: '@univerjs/core 公开导出的 TextX、JSONX（正文变更的内部写法）的窄封装（Facade 之外，经不连带表格的出口 common.ts）',
    sdk: { '@univerjs/core': ['IDocumentBody', 'IParagraph', 'JSONXActions', 'createParagraphId', 'generateRandomId', 'JSONX', 'TextX', 'TextXActionType'] },
    purpose: '表格前后保证有段落（M6-P4 S2 spec §3、§6）：编辑时的守卫（ED/profile/doc-table-paragraph-guard.ts）在 doc.mutation.rich-text-editing 执行之前看出执行之后的 dataStream（previewDocBodyEdit），缺段落结尾时接进同一次变更、换算光标的偏移（withDocParagraphs），撤销随之是一步；加载时的规范（ED/doc-normalize.ts）直接在正文里补（insertDocParagraphs）。变更的内部写法（json1 的数组、TextX 的三种动作）只在这里认，认不出的交回 undefined、照原样放行',
    evidence: [
      '1.0.1 core 的 lib/es/index.js：JSONX.compose、invertWithDoc、apply 与 transformPosition 是对 json1 的封装（:17070-17116），TextX.apply 就地改写正文、transformPosition 的第三个参数为真时正好在插入处的偏移不动（:16848-16862）；段落 id 用 createParagraphId；',
      '执行前的监听拿到的 params 与命令自己拿到的是同一个对象（syncExecuteCommand，:2215 起；Facade 的 BeforeCommandExecute 原样转交，facade.js:1268-1280；撤销与重做执行变更时，_attachMutationTrigger 已先把 params.trigger 设成它们的 id），docs 的 RichTextEditingMutation 从 params.actions 算撤销、把它交给历史（docs 的 lib/es/index.js:1385 起）；SDK 自己也在执行时往同一次变更里接内容（includeFootnoteCleanup，:1307）；',
      '丢内容的机理：engine-render 的 parseDataStreamToTree（lib/es/index.js:13276）遇到表格开始时丢掉还没有段落结尾的文字，表格挂在它后面的段落上',
    ].join(''),
    regression: '单元测试 internal-api/doc-body-edit.test.ts（预览与真实的 JSONX.apply 逐次相同、含随机的变更；接上段落之后按真实的撤销还原）、profile/doc-table-paragraph-guard.test.ts、doc-normalize.test.ts、doc-editor.test.ts（真实的 SDK 执行变更与撤销）；E2E tests/e2e/specs/doc-editor/table-edges.spec.ts（US-M6-04、05）',
  })),
  ...['peekDocInsertPosition', 'clearDocInsertPosition', 'setDocInsertPosition'].map(name => ({
    name,
    origin: '@univerjs/docs 的 DocContentInsertService（段落菜单设下的插入位置）的窄封装：只看（取走之后原样放回）、清掉与设下（Facade 之外，经不连带表格的出口 common.ts）',
    // doc-insert-range.ts：取服务；injector.ts：参数与返回值的类型
    sdk: { '@univerjs/core': ['Injector', 'Univer'], '@univerjs/docs': ['DocContentInsertService'] },
    purpose: '文字文档的表格守卫（ED/profile/doc-table-guards.ts，M6-P3 S4 spec §4.2、§4.3）：建表格的命令不带位置参数时先取这个位置、没有才用选区，守卫按同一个位置判定（单元格里段落把手的“插入表格”，选区并不在单元格里）；守卫取消建表格时清掉它，否则留给下一条不带选区的段落样式等命令，在那里插入一个空段落（S4 的诊断）。表格的把手不设位置、只把光标放到表格后面，三种列表与分割线因此插到了下面那一段的后面，由 ED/doc-block-handle.ts 补设（M6-P6）。只交出这三样，不把服务交出去；服务不在时不抛出',
    evidence: [
      '1.0.1 docs 的 lib/es/index.js：DocContentInsertService 只有 setInsertRange、consumeInsertRange(unitId)（取走即清；位置属于别的文档时交回 null、留着不动）与 clearInsertRange（:3370-3389）；',
      'docs-ui 的 lib/es/index.js（打上 M6-P3 S4 的全部补丁、含 UR-051 之后的安装文件）：段落把手的菜单在点项时设下（悬停段落的末尾，“在下方插入”的标题等经 doc.menu.paragraph-t.insert-below.command，:28874-28884；建表格、插入图片与“在下方插入”的各项按 shouldUseInsertBelowRange，:28934、:29191）；',
      '取走它的命令：水平分割线（:9535）、在下方插入列表（:10371）、段落样式不带 textRanges 时（:10610）、建表格（:10960），docs-drawing 的插入图片（getContentInsertRange，:58、:213）；',
      'M6-P3 S4 动手之前的诊断（Chromium 真实点击）：单元格里段落把手的“插入表格”静默不建；“在下方插入 → 插入表格”的对话框取消之后，功能区的“标题2”在悬停段落之后插入了一个空的标题段落（P3 实施记录“S4 表格”）',
    ].join(''),
    regression: '单元测试 internal-api/doc-insert-range.test.ts（真实的服务：只看之后命令仍取得到同一份、别的文档的不动、清掉之后取不到、服务不在时不抛出）、profile/doc-table-guards.test.ts；E2E tests/e2e/specs/doc-editor/tables.spec.ts（M6-P3 S4，US-M6-04：单元格里段落把手的“插入表格”被拒并说明，之后选“标题2”改的是光标所在的段落）；表格的把手：doc-block-handle.test.ts、E2E entries.spec.ts（US-M6-04）',
  })),
  ...['docMainSelection', 'docMainViewport'].map(name => ({
    name,
    origin: '平台对文字文档的选区服务（@univerjs/docs 的 DocSelectionManagerService）与主视口（@univerjs/docs-ui 的 VIEWPORT_KEY.VIEW_MAIN，渲染服务 IRenderManagerService 里这份文档的场景）的窄封装（Facade 之外：docs-ui 的 FDocument 只有设选区；经不连带表格的界面出口 common-ui.ts）',
    sdk: DOC_VIEW_SDK,
    purpose: '文字文档的视图状态（M6-P2 S5 spec §10，doc-view-state.ts）：阅读与编辑之间重建编辑器时，重建之前读出正文里的主选区（标为当前的一个，没有时取第一个；页眉页脚里的不算）与主视口的滚动位置（内容坐标），等主视口排好（isViewportReady）之后经 Facade 设选区、经主视口的 scrollToViewportPos 滚回原处（越界时视口自己夹住）；被暂时的视口夹住时（页面接上编辑器之后改页头、容器变了尺寸），经渲染单元引擎的 resize 让画布现在就跟上容器、再滚到目标（不等引擎自己的空闲回调）。只交出这两样的读写，不把服务交出去；服务、渲染单元或视口不在时交回 undefined',
    evidence: [
      '1.0.1 docs 的 lib/es/index.js：DocSelectionManagerService.getTextRanges(params) 按 unitId 与 subUnitId 取这份文档的选区（:82-145，选区项带 isActive 与 segmentId）；',
      'docs-ui 的 lib/es/index.js：VIEWPORT_KEY.VIEW_MAIN 是 viewMain（:36-37），DocBackScrollRenderController 读同一个视口的 viewportScrollX/Y、视口被别处滚动时取消下一帧的滚到选区，isViewportReady 判断视口排好了没有（:11624 起；Facade 设选区用同一个判断）；',
      'docs-ui 的 lib/es/facade.js：FDocument.setSelection 设选区并把它滚进视口（:36-79）；engine-render 的 Viewport.scrollToViewportPos 按内容坐标滚动（lib/es/index.js:39307）；Engine.resize 读容器的尺寸、没变时直接返回，变了就调整画布并发出尺寸通知（:34942 起），引擎自己经 ResizeObserver 与不带超时的 requestIdleCallback 调用它（Engine.mount，:34907 起）',
    ].join(''),
    regression: '单元测试 internal-api/doc-view.test.ts（按文档取主选区、页眉页脚里的不算，主视口的读写，画布跟上容器，服务与视口不在时为 undefined）、doc-view-state.test.ts（含等版面稳定）、doc-editor.test.ts（重建时恢复、取出）；E2E tests/e2e/specs/doc-editor/read-only.spec.ts"进入再退出编辑"（交互屏障一撤掉正文就已排好，滚动位置与选区恢复，本机三个浏览器）',
  })),
  ...['docTextSelections', 'focusDoc'].map(name => ({
    name,
    origin: '平台对文字文档的选区服务（@univerjs/docs 的 DocSelectionManagerService）与布局服务（@univerjs/ui 的 ILayoutService）的窄封装（经不连带表格的界面出口 common-ui.ts）',
    sdk: DOC_VIEW_SDK,
    purpose: '文字文档的超链接（M6-P4 S3 spec §3，doc-links/link-policy.ts）：打开对话框之前读出正文里的全部文字选区（当前的在前；选中几个单元格时没有），判断是插入、给选中的文字加链接还是改已有的链接；先把键盘焦点放回这份文档，对话框关上时才有地方还（同 UR-049）。只交出这两样，服务不在时交回空的、什么也不做',
    evidence: '1.0.1 docs 的 lib/es/index.js：DocSelectionManagerService.getTextRanges 只交回文字选区，选中单元格的矩形选区另由 getRectRanges 取（:82-145）；ui 的 ILayoutService.focus(unitId) 调用 docs-ui 给这份文档登记的聚焦处理（docs-ui 的补丁 UR-049 用的同一个入口）',
    regression: `单元测试 internal-api/doc-view.test.ts、${DOC_LINK_REGRESSION}`,
  })),
  {
    name: 'openDocDialog',
    origin: '平台对 ui 的对话框服务（@univerjs/ui 的 IDialogService）的窄封装（经不连带表格的界面出口 common-ui.ts）',
    sdk: {
      '@univerjs/core': ['generateRandomId', 'Injector', 'Univer'],
      '@univerjs/ui': ['IDialogPartMethodOptions', 'IDialogService'],
    },
    purpose: '平台自己的对话框（M6-P4 S3 spec §3，doc-links/link-policy.ts 的链接表单）。不经 Facade 的 openDialog：清单里已经有别的对话框（查找面板）时，它第一次画不出来，关上时又清掉全部（UR-066）。这里打开之后让 SDK 交出一份新的清单，关上只关自己',
    evidence: '1.0.1 ui 的 lib/es/index.js：DesktopDialogService.open 遇到新的 id 就地 push、再发出同一个数组，已有的 id 走 map、交出新数组；它交回的 dispose 把清单换成空的；close(id) 只把这一个的 open 改成 false。DialogPart 用 useMemo 按数组的引用重算，children 里的 key 取走当 React 的 key。Facade 的 openDialog 把 onClose 接到 dispose 上',
    regression: `单元测试 internal-api/doc-dialog.test.ts（SDK 真实的服务，连同上面两处行为）、${DOC_LINK_REGRESSION}`,
  },
  {
    name: 'keepCaretOnLateFind',
    origin: '平台对查找服务（@univerjs/find-replace 的 IFindReplaceService、它的提供者与模型）的窄封装（经不连带表格的界面出口 common-ui.ts）',
    sdk: {
      '@univerjs/core': ['IDisposable', 'Injector', 'toDisposable', 'Univer'],
      '@univerjs/find-replace': ['FindModel', 'IFindReplaceProvider', 'IFindReplaceService'],
    },
    purpose: '文字文档的查找（M6-P5 S1，DEF-106，UR-082）：查找框停下输入 500 毫秒才搜，搜完就把正文的选区改成第一处、画面滚过去，不看用户有没有回到正文，接着打的字换掉了找到的词。在提供者登记的那一刻包一层 find：搜完、正文改动之后重新匹配时，SDK 自己挪的那几次（moveToNextMatch 不带 loop），光标已经在正文里就加 noFocus，只更新个数与高亮。用户按下一处、上一处，从面板上逐个替换照旧跳过去',
    evidence: '1.0.1 find-replace 的 lib/es/index.js：FindDialog 的 onFindStringChange 防抖 500 毫秒，FindReplaceModel 对 stateUpdates$ 节流 200 毫秒；_startSearching 等各提供者的 find 之后调用 _moveToInitialMatch，它以 { stayIfOnMatch: true, noFocus } 调用模型的 moveToNextMatch，只有正文改动之后重新匹配时 noFocus 才为真；光标后面没有匹配时交回 null，再经 _moveToNextUnitMatch 以 { ignoreSelection: true } 调一次，不带 noFocus，选区被挪到第一处；用户的下一处带 loop（只有一份文档时为真，一定找得到，走不到退路）。docs-find-replace 的 _activate 在 noFocus 时只重画高亮，否则 _focusMatch 改选区并滚动；提供者每次 find 新建一份 DocsFindModel，由 DocsFindReplaceController 在 onSteady 登记',
    regression: '单元测试 internal-api/doc-find.test.ts（真的查找服务）、doc-editor.test.ts；E2E tests/e2e/specs/doc-editor/find-replace.spec.ts 的“查找还没搜完就回到正文”（US-M6-07，本机三个浏览器）',
  },
  {
    name: 'placeDocCaretAt',
    origin: '平台对文字文档的选区渲染服务（@univerjs/docs-ui 的 DocSelectionRenderService，经渲染服务取这份文档的渲染单元）的窄封装（经不连带表格的界面出口 common-ui.ts）',
    sdk: DOC_VIEW_SDK,
    purpose: '拖放图片（M6-P4 S5 spec §4，doc-images/image-policy.ts）：先把光标放到松手的地方，再按光标插入。Facade 的 setSelection 要的是正文的偏移，由页面上的一点换成偏移只有渲染这一边会算。不在文字上时取最近的一行；选中的图片先取消选中，否则插入会当成“选中了图片”。键盘焦点在别的输入框里（查找面板）时 SDK 避让，调用方另放一次',
    evidence: '1.0.1 docs-ui 的 lib/es/index.js：DocSelectionRenderController 在触屏上点一下正文时，先 getTransformer().clearSelectedObjects()，再 setCursorManually(offsetX, offsetY, true, true, { strict: false })，坐标以画布的左上角为准；它当即写进选区服务、键盘焦点回到隐藏输入框（_shouldPreserveExternalFocus 时除外）',
    regression: `单元测试 internal-api/doc-view.test.ts、doc-images/image-policy.test.ts；${DOC_TRANSFER_REGRESSION}`,
  },
  ...['interceptDocPaste', 'plainDocPasteNext', 'DocPastePayload', 'replaceDocHtmlConverter', 'undoBrokenDocPaste', 'hookDocClipboard', 'transformCopiedHtml', 'DOC_FRAGMENT_TYPE', 'dropDocFragment'].map(name => ({
    name,
    origin: '平台对文字文档的剪贴板服务（@univerjs/docs-ui 的 IDocClipboardService）与复制成 HTML 的导出服务（DocHtmlExportService）的窄封装（Facade 之外；经不连带表格的界面出口 common-ui.ts）',
    sdk: {
      '@univerjs/core': ['IDisposable', 'IDocumentBody', 'IDocumentData', 'Injector', 'IUndoRedoItem', 'IUndoRedoService', 'JSONXActions', 'toDisposable', 'Univer'],
      '@univerjs/docs': ['DocSelectionManagerService', 'DocStateChangeManagerService', 'DocStateEmitService', 'transformDocumentTextRanges'],
      '@univerjs/docs-ui': ['DocHtmlExportService', 'IDocClipboardHook', 'IDocClipboardService'],
    },
    purpose: '文字文档的粘贴与复制（M6-P4 S5 spec §3、S6 spec §2）。interceptDocPaste 在服务实例上包一层 legacyPaste：键盘、右键、段落把手与“粘贴选项”最后都到这一个方法（浏览器不给用剪贴板接口、贴本页内存里那一份时除外），只有图片文件的交给平台的图片流程，夹带图片的先上传；“仅保留文本”的快捷键把方式先记在服务上（私有字段 _nextPasteMode），分流要按方式来，所以在这一层取走、写明，字段不在时抛错；plainDocPasteNext 给捕获阶段的监听看接着来的这一次是不是只收文字。replaceDocHtmlConverter 换掉服务私有的 HTML 转换器（_htmlToUDM）：SDK 的转换丢内容、编号与链接会错位，多行代码块会让整份文档存不了（P4 设计 §2.4）；字段不在时抛错。undoBrokenDocPaste 包一层服务私有的 _paste（每条路都经过，同步）：排版抛出来的错误它自己接住、只交回 false，这时正文已经改了，平台看历史多了一项，就用 rollback 退回粘贴之前，再把历史（core 的 LocalUndoRedoService 的私有字段 _undoStacks、_redoStacks）照写之前的放回去、重数步数（_updateStatus）；方法、字段不在时抛错。hookDocClipboard 挂上钩子：写进文档之前清洗正文与随它的数据，复制时改对片段的下标；不登记 onBeforePasteImage，SDK 就不先拆 HTML 里的 data: 图片。transformCopiedHtml 在复制成 HTML 之前把几格的下标改对，字体、颜色与地址换成规范的写法（UR-014）。DOC_FRAGMENT_TYPE 用来认出本平台复制的内容（随带的图片文件不当成要插的图片）；dropDocFragment 在夹带的图片上传好之后去掉 HTML 注释里的片段：那里面还是原来的地址，SDK 有它就不看换过地址的 HTML',
    evidence: [
      '1.0.1 docs-ui 的 lib/es/index.js：DocClipboardController 收到 paste 事件之后、DocClipboardService.pasteFromClipboard 读完剪贴板之后，都经 this 调用 legacyPaste({ html, text, internalJson, files, unitId, mode })；supportClipboard 为假时 pasteFromClipboard 直接用 _memoryClipboardData，不经过它；按 Ctrl/Cmd+Shift+V 时 DocClipboardController 先调 setNextPasteMode(\'text\')，legacyPaste 里没有写明方式的才取它，取完还原成 source；',
      '_genDocDataFromHtmlAndText 的次序是内部片段、HTML 注释里的片段、本页刚复制的那一份，都没有时才用 _htmlToUDM.convert(html, { unitId })，每次现取这个字段；粘贴选项切换方式（changePasteMode）撤销之后重新粘贴，也经过它；',
      '_paste 依次调用各钩子的 onBeforePaste(body, { documentData, targetUnitId })，以交回的正文与 documentData 的其余部分执行 doc.command.inner-paste，不能取消；钩子之后、执行之前，没有文字选区（只选中了几格）时 ensureParagraphAtStructuralGap 给正文就地补一个段落结尾，空的也补，所以空不空要在钩子里记下；',
      '有钩子登记了 onBeforePasteImage 时，_preparePaste 先经 _uploadBase64ImagesInHtml 逐张拆 HTML 里的 data: 图片，dataUrlToFile 只认“data:类型,”与“data:类型;base64,”，别的写法抛错，整次粘贴没有做成；没有登记时跳过这一步，剪贴板里的图片文件也不收；',
      '_paste 用 try 包着 syncExecuteCommand，接住之后记一行“clipboard is empty.”、交回 false，不退回；core 的 CommandService 在命令抛错时不清掉执行栈上的这一项，接着执行的变更都带上它的 trigger、记进历史（_attachMutationTrigger），所以退回的变更写明 noHistory；rollback(id, unitId) 核对最后一项的 id 之后弹出、执行它的 undoMutations，不放进重做；',
      '粘贴的变更不带 debounce，当即成为历史的最后一项，pushUndoRedo 同时清空重做，超过 50 步时挤掉最早的一步，rollback 都不还原、也不重数步数；changePasteMode 先执行撤销、再重新粘贴，没有做成时执行重做，要的正是刚撤销的那一项；',
      '复制时把选中的几段拼成一份之后调用 onCopyDocData(data, { sourceDocuments })；DocHtmlExportService 先深拷贝再依次经过登记的转换（在 onCopyDocData 之前，各份分开写）；',
      'embedInternalClipboardFragment 把片段编码之后写在 HTML 开头的注释里，extractInternalClipboardFragmentFromHtml 按同一种写法找出来',
    ].join(''),
    regression: `单元测试 internal-api/doc-clipboard.test.ts；${DOC_TRANSFER_REGRESSION}；${DOC_PASTE_REGRESSION}`,
  })),
  ...['createParagraphId', 'createSectionId', 'generateRandomId', 'validateDocBodyStructure'].map(name => ({
    name,
    origin: '@univerjs/core 公开导出的函数（经不连带表格的出口 common.ts）',
    purpose: '粘贴的内容拼成正文片段（M6-P4 S6 spec §3，doc-paste/doc-fragment.ts）：段落、分节符、图片、表格与链接的 id 照 SDK 的写法给，写进文档之前过一遍 SDK 自己的结构检查',
    evidence: '1.0.1 core 的 lib/es/index.js：createParagraphId、createSectionId 避开给定的一组 id；validateDocBodyStructure 核对文末、段落与分节符的下标、表格的标记成不成对，要的是整份正文，片段要先补上文末；大纲按段落的 headingId 找标题，SDK 设标题时每段给一个 generateRandomId(6)',
    regression: `单元测试 doc-paste/doc-fragment.test.ts、${DOC_PASTE_REGRESSION}`,
  })),
  {
    name: 'genTableSource',
    origin: '@univerjs/docs-ui 公开导出的新建表格的数据（经不连带表格的界面出口 common-ui.ts）',
    purpose: '粘贴的表格（M6-P4 S6 spec §3，doc-paste/doc-fragment.ts）：在 SDK 新建的一份上换成粘贴来的列宽、合并、底色与边框，默认的边框与内边距与直接插入的表格相同',
    evidence: '1.0.1 docs-ui 的 lib/es/index.js：CreateDocTableCommand 用它与 genEmptyTable 新建表格（每格一个段落结尾、一个分节符，tables 的 endIndex 是表格结束之后的下标）',
    regression: `单元测试 doc-paste/doc-fragment.test.ts、${DOC_PASTE_REGRESSION}`,
  },
  {
    name: 'docCaretInView',
    origin: '平台对当前选区的位置（@univerjs/docs-ui 的 DocSelectionRenderService，经渲染服务取这份文档的渲染单元）与主视口露出来的一块的窄封装（经不连带表格的界面出口 common-ui.ts）',
    sdk: DOC_VIEW_SDK,
    purpose: '插入图片时决定画面要不要跟过去（M6-P4 S4 spec §4.4，doc-images/image-policy.ts）：上传期间用户滚到了别处，光标看不见了，变更就带 isEditing: false。SDK 的变更默认算正在编辑，选区一变就把光标滚进画面，一次插几张会一次次把画面拉回来',
    evidence: '1.0.1 docs 的 lib/es/index.js：变更的 isEditing 默认为真，随选区一起交给刷新（:1349-1376）；docs-ui 的 DocBackScrollRenderController 只在它为真时滚（:11671-11694），看的是光标的内容框与主视口的 viewBound（scrollToNode :11811）；TextRange.getAbsolutePosition（:2389）给的就是这一处，SDK 摆隐藏输入框用的是同一个。光标跟在图片后面时与图片一样高（浏览器里量过），所以看它的下端',
    regression: `单元测试 internal-api/doc-view.test.ts、${DOC_IMAGE_REGRESSION}`,
  },
  {
    name: 'docLayoutFailed',
    origin: '平台对文字文档排版结果（@univerjs/docs 的 DocSkeletonManagerService，经渲染服务取）的窄封装（经不连带表格的界面出口 common-ui.ts）',
    sdk: DOC_VIEW_SDK,
    purpose: '打开之后核对 SDK 排出来了没有（M6-P4 S6 spec §4，doc-editor.ts）：没有就报 layout-failed，页面说加载失败、给出从历史恢复的入口。不核对时画面是一片空白，页头照样写着已保存、还能进入编辑',
    evidence: '1.0.1 docs-ui 的 lib/es/index.js：DocsRenderService 在文档创建时建渲染单元；docs 的 DocSkeletonManagerService 在构造时就排版（_init → recalculate），抛出的错误经订阅者冒成页面错误，渲染单元没有登记上（getRenderUnitById 取不到）；生命周期由 ui 推进，照样到 Rendered（浏览器里核对过）',
    regression: '单元测试 internal-api/doc-view.test.ts、doc-editor.test.ts；E2E tests/e2e/specs/doc-editor/open-check.spec.ts',
  },
  {
    name: 'docTextArea',
    origin: '平台对文字文档排版结果（@univerjs/docs 的 DocSkeletonManagerService，经渲染服务取）的窄封装（经不连带表格的界面出口 common-ui.ts）',
    sdk: DOC_VIEW_SDK,
    purpose: '粘贴的表格与图片按正文的宽缩（M6-P4 S6 spec §5），浮动图片的水平位置从左边的页边距算起、夹在页面的宽度里（S10 spec §4.7）：取第一页的页宽、两边的页边距。文档样式里的页边距与新式版面实际用的不同',
    evidence: '1.0.1 docs-ui 的 lib/es/index.js：新建表格时，SDK 同样按排版结果里这一页的 pageWidth、marginLeft、marginRight 算正文的宽（CreateDocTableCommand）',
    regression: `单元测试 internal-api/doc-view.test.ts、${DOC_PASTE_REGRESSION}`,
  },
  ...['namedColor', 'PASTE_LIST_TYPES', 'pasteListType', 'orderedListType', 'Numbering'].map(name => ({
    name,
    origin: '@univerjs/core 公开导出的颜色换算（ColorKit）与预设编号（PRESET_LIST_TYPE）的窄封装（经不连带表格的出口 common.ts）',
    sdk: { '@univerjs/core': ['ColorKit', 'IDocumentData', 'ListGlyphType', 'PRESET_LIST_TYPE', 'PresetListType'] },
    purpose: '粘贴清洗用到的取值（M6-P4 S6 spec §4、§5）：有名字的颜色换成 #rrggbb；网页与 Word、WPS 的编号对到 SDK 预设的几种。粘贴只带段落、不带文档自己定义的编号，别的种类画不出来',
    evidence: '1.0.1 core 的 lib/es/index.js：ColorKit 遇到 rgb(1 2 3 / 50%) 这类写法会抛错，所以只交给它名字；PresetListType 里的 ORDER_LIST_QUICK_5 没有定义（PRESET_LIST_TYPE 里没有），以后者为准；docs-ui 的 InnerPasteCommand 不收 lists',
    regression: `单元测试 internal-api/paste-values.test.ts、${DOC_PASTE_REGRESSION}`,
  })),
  {
    name: 'replaceCommand',
    origin: '平台对命令服务（@univerjs/core 的 ICommandService）的窄封装：撤掉 SDK 登记的一条命令，用同一个 id 登记平台的（经不连带表格的出口 common.ts）',
    sdk: { '@univerjs/core': ['CanceledError', 'CommandType', 'ICommandService', 'IDisposable', 'Injector', 'Univer'] },
    purpose: '接管文字文档的链接命令（M6-P4 S3 spec §2）、插入图片的两条命令（S4 spec §2）、改图片环绕方式的一条（S10 spec §4.2）与表格的行列命令（S11 spec §2）：功能区、浮动工具栏、右键、快捷键、悬停弹窗、段落把手与 `/` 菜单都按命令的 id 执行，换掉处理函数就都走平台的流程。做法同表格接管插入图片的两条命令（image-input.ts）。SDK 里没有这条命令时抛错：多半是升级之后改了名，不能悄悄登记成没人执行的命令',
    evidence: '1.0.1 core 的 lib/es/index.js：CommandService 有 hasCommand、registerCommand、unregisterCommand；docs-hyper-link-ui 的插件在 onStarting 时登记链接的几条（DocHyperLinkUIController._initCommands），docs-drawing-ui 的界面控制器登记开始插入图片的一条、docs-drawing 登记写进文档的与改环绕方式的（UpdateDocDrawingWrappingStyleCommand）；文字文档的插件在创建文档时启动，所以创建文档之后接管',
    regression: `单元测试 internal-api/commands.test.ts、${DOC_LINK_REGRESSION}；${DOC_IMAGE_REGRESSION}；${DOC_IMAGE_FLOAT_REGRESSION}；${DOC_TABLE_REGRESSION}`,
  },
  {
    name: 'addCommand',
    origin: '平台对命令服务（@univerjs/core 的 ICommandService）的窄封装：补登记一条 SDK 的菜单里有、却没有登记的命令（经不连带表格的出口 common.ts）',
    sdk: { '@univerjs/core': ['CanceledError', 'CommandType', 'ICommandService', 'IDisposable', 'Injector', 'Univer'] },
    purpose: '文字文档的“搜索功能”（M6-P6，UR-089）：把手菜单里“在下方插入”的一到五级标题与缩进的“增加”“减少”，它都列得出，选上却只抛一个错。平台按同样的 id 补登记（ED/doc-block-handle.ts），做法照把手。SDK 已经登记了时抛错，不顶替：多半是升级之后它补上了，平台的就该去掉',
    evidence: '1.0.1 docs-ui 的 lib/es/index.js：doc.menu.paragraph-t.insert-below.command、.indent.increase、.indent.decrease 三个 id 只在把手的菜单组件里认（INSERT_BELOW_COMMAND_ID、INCREASE_INDENT_COMMAND_ID、DECREASE_INDENT_COMMAND_ID），没有对应的命令；ui 的 FeatureSearch 把整棵 contextMenu 都收进去，按 commandId 执行；core 的 executeCommand 找不到时抛 “command … is not registered”，registerCommand 遇到已有的 id 自己抛错',
    regression: '单元测试 internal-api/commands.test.ts、doc-block-handle.test.ts；E2E tests/e2e/specs/doc-editor/feature-search.spec.ts（US-M6-02：列出的每一项都有命令接着）',
  },
  {
    name: 'afterCommand',
    origin: '平台对命令服务（@univerjs/core 的 ICommandService）执行完之后的监听的窄封装（经不连带表格的出口 common.ts）',
    sdk: { '@univerjs/core': ['CanceledError', 'ICommandService', 'IDisposable', 'Injector', 'Univer'] },
    purpose: '文字文档的图片数据比排版新时补排一次（M6-P4 S10 spec §4.4，doc-images/image-float.ts）：要排在 SDK 自己的监听后面，才看得出它排过没有。不用 Facade 的 CommandExecuted：它在第一个订阅者出现时就登记（创建文档之前），排在 SDK 重新排版的前面',
    evidence: '1.0.1 core 的 lib/es/index.js：CommandService.onCommandExecuted 按登记的先后存下监听、依次通知（_commandExecutedListeners）；Facade 的 registerEventHandler 在第一次 addEvent 时登记；docs-ui 的 DocRenderController 在渲染单元建好时登记（_initCommandListener），变更之后要不要重排由它判断',
    regression: `单元测试 internal-api/commands.test.ts、${DOC_IMAGE_FLOAT_REGRESSION}`,
  },
  {
    name: 'replaceDocMenuButton',
    origin: '平台对菜单服务（@univerjs/ui 的 IMenuManagerService）的窄封装：按键换掉一个菜单按钮的工厂（经不连带表格的界面出口 common-ui.ts）',
    sdk: DOC_MENU_SDK,
    purpose: '文字文档的“链接”按钮（M6-P4 S3 spec §2.2）与三个插入图片的按钮（S4 spec §2.1）：SDK 的工厂自己决定什么时候禁用，而且只在选区变化时才算（切走页签再切回来显示可用，同 UR-046）。链接的换成一直可用的，不能做时由命令说明；图片的换成平台自己算的禁用（离线、在表格里），一订阅就先算一次。菜单配置只能给固定值（mergeMenuConfigs），去不掉工厂自己给的禁用',
    evidence: '1.0.1 ui 的 lib/es/index.js：MenuManagerService.mergeMenu 找遍整棵菜单，把同一个键的每一处都合并成新的节点，工厂被换掉、先后与宫格布局留着（mergeMenuSchemaNode）；docs-hyper-link-ui 在功能区、浮动工具栏、右键与段落菜单都用命令的 id 作键；docs-drawing-ui 的三个键是 doc.menu.image、命令的 id 与它加 .below（image.menu.ts）',
    regression: `单元测试 internal-api/doc-menu.test.ts、${DOC_LINK_REGRESSION}；${DOC_IMAGE_REGRESSION}`,
  },
  {
    name: 'hideDeadDocMenuItems',
    origin: '平台对菜单服务（@univerjs/ui 的 IMenuManagerService）的窄封装：按层级换掉菜单里的一处（经不连带表格的界面出口 common-ui.ts）',
    sdk: DOC_MENU_SDK,
    purpose: '点了没有反应的两处（M6-P6）。右键菜单里的“粘贴选项”（UR-084）：SDK 把这个下拉画成普通的图标，点下去不带选的是哪一种，什么也不做。分割线把手里的“颜色”（UR-086）：改的是这一段的文字，分割线那一段没有字。只藏这两处；菜单配置按键藏，会连别处能用的一起藏掉（mergeMenuConfigs 不分位置）',
    evidence: '1.0.1 docs-ui 的 lib/es/index.js：菜单表的功能区（开始）与右键菜单的 contextMenu.quick 各有一项 doc.command.paste-special，同一个工厂，type 是 SELECTOR；命令没有 value 时直接交回 false。段落菜单的 doc.menu.paragraph-t.divider 与 .edit 各有一项 doc.menu.paragraph-t.colors，同一个工厂；分割线认的是没有字的段落（isHorizontalLineParagraph），改颜色的命令对空的范围只记下样式、不改文档。菜单表由 DocUIController 登记，它在插件的 onRendered 里才创建，所以要在渲染完成之后藏。ui 的 mergeMenu 给到的层级写到哪里就换哪里',
    regression: '单元测试 internal-api/doc-menu.test.ts（docs-ui 真实的菜单表）；E2E tests/e2e/specs/doc-editor/clipboard-entries.spec.ts（US-M6-11）、entries.spec.ts（分割线的把手）',
  },
  ...['docHandleBlock', 'moveDocCaret'].map(name => ({
    name,
    origin: '平台对 docs-ui 在每份文档的渲染单元里的段落菜单服务（DocParagraphMenuService）与版面交互服务（DocLayoutInteractionService）公开的状态，以及 docs 的选区服务（DocSelectionManagerService）的窄封装（经不连带表格的界面出口 common-ui.ts）；不交出服务',
    // doc-handle.ts：取服务，认是段落还是表格；injector.ts：参数与返回值的类型
    sdk: { '@univerjs/core': ['DocumentBlockType', 'Injector', 'Univer'], '@univerjs/docs': ['DocSelectionManagerService'], '@univerjs/docs-ui': ['DocLayoutInteractionService', 'DocParagraphMenuService'], '@univerjs/engine-render': ['IRenderManagerService'] },
    purpose: '把手菜单里的命令落在把手对着的那一块上（M6-P6，ED/doc-block-handle.ts）：剪切、复制、删除动的是光标所在的那一段（UR-087），由平台先把光标挪过去，复制完放回；表格的“在下方插入”插到了下面那一段的后面（UR-085），由平台补设插入位置。同样几条命令“搜索功能”也列得出，那时该照光标：把手的菜单有没有在用，才分得清是从哪里来的',
    evidence: [
      '1.0.1 docs-ui 的 lib/es/index.js：DocParagraphMenuService 公开 activeTarget（取 _paragraphMenu.target）；_buildParagraphMenuTarget 给段落写的 menuRange 是它的开头、moveRange 连同段落结尾，showTableMenu 给表格写的两个都是 [startIndex, endIndex)；鼠标进出把手与菜单时 setParagraphMenuActive 开始、结束一次版面交互，DocLayoutInteractionService 公开 isActive（要占住版面的浮层开着时也为真）；',
      '菜单组件的 executeParagraphMenuOption 对样式、列表、对齐与颜色先 replaceSelection（docSelectionManagerService.replaceDocRanges(ranges, undefined, false)）再执行，三条 *-current-paragraph 在 PARAGRAPH_MENU_SKIP_REPLACE_SELECTION_COMMAND_IDS 里，它们经 getCurrentParagraph 只认折叠的主选区；命令执行完才经 finishParagraphMenuCommand 收起把手（hideParagraphMenu 清掉 target）；',
      'DocSelectionRenderController 收到 refreshSelection$ 当场写回选区服务，isEditing 为假时画面不跟着滚。ui 的 FeatureSearch 把整棵 contextMenu 都收进去，按命令的 id 执行',
    ].join(''),
    regression: '单元测试 internal-api/doc-handle.test.ts、doc-block-handle.test.ts；E2E tests/e2e/specs/doc-editor/extras.spec.ts（段落把手的剪切、复制、删除，光标在别处）、entries.spec.ts（分割线与表格的把手）、feature-search.spec.ts（从“搜索功能”选同样几项）',
  })),
  {
    name: 'hideDrawingArrange',
    origin: '平台对组件登记（@univerjs/ui 的 ComponentManager）的窄封装：把 drawing-ui 登记的“层级”换成什么也不画的（经不连带表格的界面出口 common-ui.ts）',
    sdk: { '@univerjs/core': ['Injector', 'Univer'], '@univerjs/ui': ['ComponentManager'] },
    purpose: '文字文档的图片侧栏里不给“层级”（M6-P4 S4 spec §2.2）：右键菜单里的那几项按 M0 的清单隐藏了，侧栏没有开关。只影响这个编辑器实例，不打补丁。SDK 里没有这个名字时抛错：多半是升级之后改了名',
    evidence: '1.0.1 drawing-ui 的 lib/es/index.js：DRAWING_ARRANGE_COMPONENT 是 drawing-ui.arrange（没有导出），插件的界面控制器把侧栏的几块按名字登记（:3975），DrawingCommonPanel 每次画的时候按名字取（:5575）；ui 的 ComponentManager.register 覆盖同名的会在控制台提示，所以先撤掉',
    regression: `单元测试 internal-api/drawing-panel.test.ts、${DOC_IMAGE_REGRESSION}`,
  },
  {
    name: 'hideDocDrawingPosition',
    origin: '平台对组件登记（@univerjs/ui 的 ComponentManager）的窄封装：接过 docs-drawing-ui 登记的图片侧栏，去掉它画出来的“位置”一块（经不连带表格的界面出口 common-ui.ts）',
    sdk: { '@univerjs/core': ['Injector', 'Univer'], '@univerjs/ui': ['ComponentManager'] },
    purpose: '文字文档的图片侧栏里不给“位置”（M6-P4 S10 spec §4.6）：那里能选的几种“以什么为准”，绕排与画的地方对不上，改了图片就压着字。它没有自己的名字，只能从侧栏里去掉；不照着重拼一份，那要引用 docs-drawing-ui，表格页与历史预览也会带上它（多 26.8 KiB）。SDK 里没有这个名字时抛错；侧栏的几块变了由 E2E 的断言看出来',
    evidence: '1.0.1 docs-drawing-ui 的 lib/es/index.js：COMPONENT_DOC_DRAWING_PANEL（:1086，没有导出）登记的是 DocDrawingPanel（:5175）：没有选中图片时交回 false，选中时交回一个 div，children 依次是 DrawingCommonPanel、DocDrawingTextWrap、DocDrawingPosition（没有导出）',
    regression: `单元测试 internal-api/drawing-panel.test.ts、${DOC_IMAGE_REGRESSION}（“五种环绕”核对侧栏里看得见的几块）`,
  },
  ...['scaleDocImageCrops', 'keepDocImageCrops', 'docImageCropOpen'].map(name => ({
    name,
    origin: '平台对图片服务（@univerjs/drawing 的 IDrawingManagerService）、画布上的图片（@univerjs/engine-render 的 Image，经渲染服务取这份文档的场景）与正文变更的写法（@univerjs/core 的 JSON1、JSONX）的窄封装（经不连带表格的界面出口 common-ui.ts）',
    // commands.ts：裁剪框打开、关上的前后通知，拦下拖图片自己时的写入
    sdk: {
      '@univerjs/core': ['CanceledError', 'CommandType', 'DisposableCollection', 'DrawingTypeEnum', 'ICommandService', 'IDisposable', 'IDocumentData', 'IDrawingSearch', 'Injector', 'ISrcRect', 'JSON1', 'JSONX', 'JSONXActions', 'Nullable', 'toDisposable', 'Univer'],
      '@univerjs/drawing': ['getDrawingShapeKeyByDrawingSearch', 'IDrawingManagerService', 'IImageData'],
      '@univerjs/engine-render': ['BaseObject', 'Image', 'IRenderManagerService'],
    },
    purpose: '文字文档里裁剪过的图片（M6-P6，UR-083、UR-088）：裁剪范围 srcRect 随图片现在的尺寸算，SDK 改尺寸时不一起写，照数据摆放图片时画布上的又自己缩一次，画出来的偏了，接着缩放还把偏了的写进数据。scaleDocImageCrops 把裁剪范围按同样的倍数接进改尺寸的同一次变更（ED/doc-images/image-crop.ts）；keepDocImageCrops 经 keepCropFrame 在 SDK 摆好图片之后照数据放回去（ED/doc-content.ts，渲染完成之后装，阅读时也装），裁剪框开着时让它还框着图片上的同一块，拖图片自己时不写文档；docImageCropOpen 看裁剪框开着没有，分出用户裁的与拖完图片时 drawing-ui 另写的那一次',
    evidence: [
      '1.0.1 engine-render 的 lib/es/index.js：Image 订阅自己的 onTransformChange$，宽高变了就按前后之比改自己的 srcRect（_updateSrcRectByTransform）；Transformer 的 createControlForCopper 照裁剪框当时的位置画一组把手，之后不跟着它挪；',
      'drawing-ui 的 lib/es/index.js：ImageUpdateController 收到 update$ 时先按数据里的 transform 摆放、再 setSrcRect；DrawingUpdateController 收到 refreshTransform$ 时只摆放。这几个控制器在插件的 onRendered 里才创建；拖完之后 getUpdateParams 从画布上的图片读尺寸、位置与 srcRect，经 featurePluginUpdate$ 交出去；ImageCropperController 开裁剪框时在场景里放一个“图片的键加 -crop”的对象（ImageCropperObject），图片画整张（openRenderByCropper）；关上时先交出结果（docs-drawing-ui 同一步里写进文档、重摆图片），再去掉它，取消时照打开时记下的位置放回去、当场画好图片的选中框；图片重摆时它不跟着变；',
      'docs-drawing-ui 的 lib/es/index.js：DocDrawingAddRemoveController 每次变更之后把快照里的图片数据整份换进图片服务，里面的 transform 还是插入时的；DocDrawingTransformerController 拖完之后写的只有尺寸、角度与位置（_updateDrawingSize、_nonInlineDrawingTransform）；它与 drawing-ui 谁先收到“拖完”随文档打开时有没有图片而变：两边各按文档（场景）登记一次，drawing-ui 在 onRendered 里对已有的图片当场登记，docs-drawing-ui 等第一次 add$',
    ].join(''),
    regression: DOC_IMAGE_CROP_REGRESSION,
  })),
  {
    name: 'keepCropFrame',
    origin: '平台对图片服务（@univerjs/drawing 的 IDrawingManagerService）与画布上的图片、裁剪框、控制点（@univerjs/engine-render，经渲染服务取这份文档的场景）的窄封装（经不连带表格的界面出口 common-ui.ts，两类编辑器共用）',
    // commands.ts：裁剪框打开、关上的前后通知，拦下拖图片自己时的写入
    sdk: {
      '@univerjs/core': ['CanceledError', 'CommandType', 'DisposableCollection', 'DrawingTypeEnum', 'ICommandService', 'IDisposable', 'IDrawingSearch', 'Injector', 'toDisposable', 'Univer'],
      '@univerjs/drawing': ['getDrawingShapeKeyByDrawingSearch', 'IDrawingManagerService'],
      '@univerjs/engine-render': ['BaseObject', 'Image', 'IRenderManagerService'],
    },
    purpose: 'SDK 重摆图片之后，画布上的裁剪范围照数据放回去（UR-083）。图片的裁剪框开着时，图片被重摆（文字文档的页面重新居中，撤销、重做图片自己的缩放、挪动、旋转与翻转），SDK 不管裁剪框，接着确定就裁错（M6-P6，UR-088、DEF-115）。让裁剪框始终框着图片上的同一块，取消时放回重摆之后该在的地方；横跨的行列全隐藏、图片看不见了，收起裁剪框。裁剪框开着时拖图片自己（在框里按住图片，或者图片自己的把手），SDK 一松手就把整张的位置与尺寸写进数据，照它重摆之后越拖越宽：松手的那一次不让写，确定时由 SDK 按两者的相对位置一次写对；转图片自己只写角度；还没确定又重摆一次的，挪动与缩放跟着走。整张伸到边线外面时照样拖得动、不变形。确定时数据没有变的，补上 SDK 没有做的重摆。表格在 ED/sheet-editor.ts 就绪之后装；文字文档经 keepDocImageCrops',
    evidence: [
      '1.0.1 sheets-drawing 的 lib/es/index.js：SetDrawingApplyMutation 改了图片的数据（撤销与重做也是它）就发 update$，行高列宽变了发 refreshTransform$；SetSheetDrawingCommand 经 drawing 的 getBatchUpdateOp 算真的改了哪几张，没有变的不在 update$ 里；',
      'drawing-ui 的 lib/es/index.js：DrawingUpdateController、ImageUpdateController 收到之后照数据摆图片、放裁剪范围；ImageCropperController 只在开、关时管裁剪框，确定时按它与图片的相对位置算裁掉多少（getImageCropRect）；取消时放回打开时记下的样子（_restoreCropSnapshot）；确定时自己不摆图片，只放上裁剪范围，靠数据变了的通知；',
      '它的 ImageCropperObject 只有边上的 8 像素算点中（isHit、_dragPadding），打开裁剪框时又给图片自己画了一圈把手（refreshControls）。拖完之后（changeEnd$）DrawingUpdateController 从画布上读位置、尺寸、角度与裁剪范围（getUpdateParams），变过就通知 featurePluginUpdate$，sheets-drawing-ui 收到之后执行 sheet.command.set-sheet-image；文字文档另有 docs-drawing-ui 的 DocDrawingTransformerController，也在 changeEnd$ 里执行三条命令；',
      'engine-render 的 lib/es/index.js：Image 的宽高变了，按同样的倍数改自己的 srcRect（_updateSrcRectByTransform），画整张时也是；宽高到过 0 就再也乘不回来，drawing-ui 选裁剪比例时（AutoImageCropOperation）又只换画布上的，所以重摆之后要照数据放回去。Transformer 按下时发 changeStart$，松开、取消、被下一次拖动顶掉时都发 changeEnd$（_bindGestureEnd）；它不让图片越过边线（_checkMoveBoundary 拖动时夹住，_recoverySizeBoundary 松开把手时削宽高），图片自己的 transformerConfig.moveBoundaryEnabled 为 false 时两处都不做',
    ].join(''),
    regression: `internal-api/image-crop-frame.test.ts（SDK 真实的三个控制器、画布与控制点）；E2E tests/e2e/specs/editor/image-crop.spec.ts（US-M5-05）；文字文档的见 ${DOC_IMAGE_CROP_REGRESSION}`,
  },
  {
    name: 'scaleSheetImageCrops',
    origin: '平台对表格图片的命令与摆放计划（@univerjs/sheets-drawing 的 SetSheetDrawingCommand、SheetDrawingTransformPlanService）的窄封装（经表格的界面出口 ui.ts）',
    // commands.ts：命令执行之前接上；crop-range.ts：换算，与文字文档共用
    sdk: {
      '@univerjs/core': ['CanceledError', 'CommandType', 'DisposableCollection', 'ICommandService', 'IDisposable', 'Injector', 'ISrcRect', 'Nullable', 'toDisposable', 'Univer'],
      '@univerjs/drawing': ['IDrawingManagerService'],
      '@univerjs/sheets-drawing': ['ISheetDrawingService', 'ISheetImage', 'SetSheetDrawingCommand', 'SheetDrawingTransformPlanService'],
    },
    purpose: '表格里裁剪过的图片不拖把手而是别的办法改了大小（M6-P6，DEF-119）：右侧面板里填宽高，或者设成随单元格改大小之后行列变动，SDK 只写尺寸，裁掉的又露出一截。把裁剪范围按同样的倍数接进同一次变更（ED/sheet-editor.ts，编辑时装）；横跨的行列全隐藏时尺寸是 0，裁剪范围不动，再显示时同最近一次看得见的尺寸比',
    evidence: [
      '1.0.1 sheets-drawing 的 lib/es/index.js：SetSheetDrawingCommand 照参数里给的几样算变更与撤销（getBatchUpdateOp）；sheets-drawing-ui 收到 featurePluginUpdate$ 之后补齐尺寸与位置再执行它，拖把手、确定裁剪时参数里带着 srcRect，面板填的不带；',
      'SheetDrawingTransformAffectedController 在行列变动之后按格子重算图片的尺寸与位置（_finalizePlan）：写进变更之前经 SheetDrawingTransformPlanService 问一遍登记的扩展，updates 可以改；自动行高、隐藏与显示行列、改行高列宽（mode 为 refresh；后几样在 UR-096 的补丁之前另由命令先算一遍）不进撤销，refreshTransform 只把尺寸与位置直接写进数据，srcRect 不写；横跨的行列全隐藏或者被筛掉时，drawingPositionToTransform 把那一边算成 0',
    ].join(''),
    regression: 'internal-api/sheet-image-crop.test.ts（真实的表格与图片插件、命令、撤销）；E2E tests/e2e/specs/editor/image-crop.spec.ts（US-M5-05）',
  },
  {
    name: 'removeRowsAroundFiltered',
    origin: '平台接管 @univerjs/sheets 的 RemoveRowByRangeCommand，另用 @univerjs/sheets-formula 的 UpdateFormulaController 的私有方法 _getUpdateFormula（经表格的界面出口 ui.ts）',
    // commands.ts：换掉 SDK 登记的命令
    sdk: {
      '@univerjs/core': ['CommandType', 'IAccessor', 'ICommandInfo', 'ICommandService', 'IDisposable', 'IMutationInfo', 'IRange', 'IUndoRedoService', 'IUniverInstanceService', 'RANGE_TYPE', 'sequenceExecute', 'sliceMatrixArray', 'Univer'],
      '@univerjs/sheets': ['getSheetCommandTarget', 'getVisibleRanges', 'InsertRowMutation', 'IRemoveRowByRangeCommandParams', 'RemoveRowByRangeCommand', 'RemoveRowCommand', 'RemoveRowMutation', 'SetRangeValuesMutation', 'SheetInterceptorService'],
      '@univerjs/sheets-filter': ['RemoveSheetsFilterMutation', 'SetSheetsFilterCriteriaMutation', 'SetSheetsFilterRangeMutation'],
      '@univerjs/sheets-formula': ['UpdateFormulaController'],
    },
    purpose: '筛选着删除一段连着的行（M6-P6，UR-098）：SDK 只删看得见的几段，通知各个插件时给的却是整段，留下来的行上的批注、数据验证、条件格式、合并与图片没有了，下面的数据验证、图片挪错行。换成由下往上逐段删，每一段各问一遍各个插件，合成一步撤销；公式与筛选照旧整段问一次，最上面一段删完再写（ED/sheet-editor.ts，编辑时装）',
    evidence: [
      '1.0.1 sheets 的 lib/es/index.js：RemoveRowByRangeCommand 用 getVisibleRanges 逐段生成变更，onCommandExecute 与 afterCommandExecute 的参数仍是原来的 range；RemoveRowCommand（右键菜单、快捷键）与 Facade 的 deleteRows 最后都执行它；',
      '公式插件（_getUpdateFormula 经 getReferenceMoveParams）与筛选插件（_handleRemoveRowCommand 的 _getFilteredRowCount）自己会避开筛掉的行，整段问才对。逐段问的话，每一段都把下面的公式全改写一遍；筛选每改一次范围，_initZebraCrossingCacheListener 就多订阅一份、不撤，筛掉的行再变就多算一遍整张表；',
      'sheets-ui 的冻结（HeaderFreezeRenderController._interceptorCommands）一被问到就当场重画冻结线，只认 rangeType 为整行的范围：逐段问时带着，为筛选整段问的那一次不带；',
      '上游 1.7.0 改成每一段各通知一遍全部插件，公式也在内，问的范围里没有 rangeType，升级时先量零散的几百段要多久，并核对冻结',
    ].join(''),
    regression: 'internal-api/filtered-row-removal.test.ts（真实的筛选、公式、批注、数据验证与图片插件）；E2E tests/e2e/specs/editor/filter-remove-rows.spec.ts（US-M5-03）',
  },
  ...['docImageLayout', 'relayoutChangedImages'].map(name => ({
    name,
    origin: '平台对文字文档排版结果（@univerjs/docs 的 DocSkeletonManagerService）、画布上的图片（@univerjs/engine-render 的场景与 Documents 的位置）与重新排版（@univerjs/docs-ui 的 DocRenderController.reRender）的窄封装，都经渲染服务取这份文档的渲染单元（经不连带表格的界面出口 common-ui.ts）',
    sdk: {
      '@univerjs/core': ['DocumentDataModel', 'Injector', 'IUniverInstanceService', 'ObjectRelativeFromH', 'PositionedObjectLayoutType', 'Univer', 'UniverInstanceType'],
      '@univerjs/docs': ['DocSkeletonManagerService'],
      '@univerjs/docs-ui': ['DocRenderController'],
      '@univerjs/drawing': ['getDrawingShapeKeyByDrawingSearch'],
      '@univerjs/engine-render': ['Documents', 'IRenderManagerService'],
    },
    purpose: '文字文档的浮动图片留在画面上原来的、松手的地方，字绕得开（M6-P4 S10 spec §4，doc-images/image-float.ts；UR-057、UR-058、UR-068～UR-073）：图片现在占着哪里（排版结果里的、画布上的）、段落的起点（量图片离它多远）、换成数据里唯一的一种写法；图片的数据比排版用的新时重新排一次，交回排了没有。渲染单元、排版结果不在，或者分了页（连续版式只有一页）时不改写，照 SDK 的',
    evidence: [
      '1.0.1 engine-render 的 lib/es/index.js：getPositionHorizon 里以页边距为准的是 posOffset + marginLeft，getPositionVertical 里以段落为准的从 blockAnchorTop 算起，多数时候是上一行的底（_lineOperator 的 lineTop），上下型的图片取它那一行推下去之后的（newLineTop），列表项里编号与占位同一行、差得最多；记着它的 drawingAnchor 在回头重排时被 resetContext 清空，不能用；',
      'docs-drawing-ui 的 lib/es/index.js：画的时候 aLeft 再加一次页边距，以页面为准的从页面的左边量（_collectDrawingPosition，:2965）；docs-ui 的 doesDocMutationRequireLayout 认定衬于、浮于文字的图片只改位置时不用重排，docs-drawing-ui 画的却还是排版结果里的 aLeft、aTop；',
      '排版时用的图片数据（drawingOrigin）与快照里的是同一个对象，变更之后不是了就说明还没有排过；DocRenderController.reRender(unitId) 当即整份重排、刷新图片',
    ].join(''),
    regression: `单元测试 internal-api/doc-image-layout.test.ts（真实的排版：画的地方、绕排、段落的起点与这里读到的一致）、${DOC_IMAGE_FLOAT_REGRESSION}`,
  })),
  {
    name: 'installDocImageKeys',
    origin: '平台对快捷键服务（@univerjs/ui 的 IShortcutService）与图片选中状态（engine-render 场景里的 Transformer）的窄封装（经不连带表格的界面出口 common-ui.ts）',
    sdk: {
      '@univerjs/core': ['CommandType', 'FOCUSING_COMMON_DRAWINGS', 'FOCUSING_DOC', 'FOCUSING_UNIVER_EDITOR', 'ICommandService', 'IContextService', 'IDisposable', 'Injector', 'toDisposable', 'Univer'],
      '@univerjs/drawing': ['IDrawingManagerService'],
      '@univerjs/engine-render': ['IRenderManagerService'],
      '@univerjs/ui': ['IShortcutService', 'KeyCode'],
    },
    purpose: '文字文档里选中图片之后的按键（M6-P4 S4 spec §6）：SDK 的删除在 macOS 上只认 Backspace、在 Windows 与 Linux 上只认 Delete，补上另一个；SDK 没有给 Esc，平台用它取消选中，光标由调用方放到图片后面',
    evidence: [
      '1.0.1 docs-drawing-ui 的 lib/es/index.js：DeleteDrawingsShortcutItem 的 binding 是 DELETE、mac 是 BACKSPACE（:5268），前提是 whenDocDrawingFocused（:5225：焦点在文字文档的编辑器里、选中了图片）；图片被删时 SDK 自己用场景的 Transformer 的 clearSelectedObjects 取消选中（:4526、:5401）；',
      'docs-ui 的删除键在选中图片时不生效（它们的前提是没有选中图片）；drawing-ui 裁剪时的 Esc 优先级是 1000，先轮到它',
    ].join(''),
    regression: `单元测试 internal-api/doc-image-keys.test.ts、${DOC_IMAGE_REGRESSION}`,
  },
  ...['selectedDocImages', 'deselectDocImages', 'coverDocImages'].map(name => ({
    name,
    origin: '平台对选中的图片的窄封装：图片服务（@univerjs/drawing 的 IDrawingManagerService）里是哪几张，场景的 Transformer（经 engine-render 的 IRenderManagerService）取消选中，选区服务（@univerjs/docs 的 DocSelectionManagerService）把文字选区盖到占位上（经不连带表格的界面出口 common-ui.ts）',
    sdk: { '@univerjs/core': ['Injector', 'Univer'], '@univerjs/docs': ['DocSelectionManagerService'], '@univerjs/drawing': ['IDrawingManagerService'], '@univerjs/engine-render': ['IRenderManagerService'] },
    purpose: '文字文档里选中的图片跟着文字选区走（M6-P4 S4 spec §6.5，doc-images/image-selection.ts）：SDK 选中图片时让文字选区盖住它的占位，之后光标去了别处图片仍算选中，两个删除键删的是图片、回车与方向键不起作用。平台在选区不再盖着它时取消选中；Esc 用的也是它。拖动、改环绕方式之后占位搬了，选区还在原来的偏移上，接着打字会换掉那里的字：coverDocImages 把它盖到新的地方（S10 spec §4.5）',
    evidence: [
      '1.0.1 docs-drawing-ui 的 lib/es/index.js：选中的图片变了时 DocDrawingUpdateRenderController 设 FOCUSING_COMMON_DRAWINGS、让文字选区盖住占位（_focusDrawingListener :664、_setDrawingSelections :844），反过来选区变了不看图片；取消选中经 Transformer 的 clearControl$ 走到 _handleClearControl（:4571，下一个微任务里 focusDrawing(null)），图片被删时 SDK 自己也调 clearSelectedObjects（:4526、:5401）；',
      '移动、缩放、换环绕的命令写的 textRanges 是 null（:2346 起），不动选区；选中图片时 SDK 盖住占位用的也是 replaceDocRanges；drawing 的 getFocusDrawings 只交回数据还在的',
    ].join(''),
    regression: `单元测试 internal-api/doc-image-selection.test.ts、doc-images/image-selection.test.ts，${DOC_IMAGE_REGRESSION}，E2E image-transfer.spec.ts`,
  })),
  ...['insertDocImage', 'docImageDrawing'].map(name => ({
    name,
    origin: '@univerjs/core 公开导出的 TextX、JSONX 与 @univerjs/docs 公开导出的图片位置换算的窄封装：图片的数据、插入图片的变更（Facade 之外，经不连带表格的出口 common.ts）',
    sdk: {
      '@univerjs/core': ['BooleanNumber', 'createParagraphId', 'DrawingTypeEnum', 'IDocumentData', 'ImageSourceType', 'JSONX', 'JSONXActions', 'PositionedObjectLayoutType', 'TextXAction', 'TextXActionType', 'WrapTextType'],
      '@univerjs/docs': ['buildDocTransform', 'docDrawingPositionToTransform'],
    },
    purpose: '文字文档插入图片（M6-P4 S4 spec §5）：正文里的占位、图片数据与先后在同一次变更里，一张一步撤销；可以换掉选中的文字、可以单独成段。不用 core 的 BuildTextUtils.drawing.add：空白文档里它把位置 0 改成 1，图片落在第二段、前面留一个空段落，也不能单独成段。粘贴带进来的本平台图片用同一份图片数据（docImageDrawing，S6 spec §4）',
    evidence: [
      '1.0.1 docs-drawing-ui 的 lib/es/index.js：图片数据的字段照 _insertFloatImages（:494 起）写的；SDK 在变更执行之后按路径认出新加、去掉的图片，交给画面（getAddOrRemoveDrawings，:1790，用在 :1859）；',
      'core 的 lib/es/index.js：drawing.add 对折叠的选区取 Math.max(startOffset, 1)',
    ].join(''),
    regression: `单元测试 internal-api/doc-image-edit.test.ts（同一处的结果与 SDK 自己的写法逐项相同）、${DOC_IMAGE_REGRESSION}`,
  })),
  ...['changeDocImages', 'changesDocImages', 'DOC_IMAGE_WRAPS', 'isDocImageWrapStyle', 'floatingImagePosition', 'isPlacedFloating'].map(name => ({
    name,
    origin: '@univerjs/core 公开导出的 TextX、JSONX 的窄封装：改图片的环绕方式、位置与占位，认出一次变更动了图片的数据没有（Facade 之外，经不连带表格的出口 common.ts）',
    sdk: {
      '@univerjs/core': ['BooleanNumber', 'ICustomBlock', 'IDocDrawingBase', 'IDocumentData', 'JSONX', 'JSONXActions', 'JSONXPath', 'ObjectRelativeFromH', 'ObjectRelativeFromV', 'PositionedObjectLayoutType', 'TextXAction', 'TextXActionType'],
    },
    purpose: '文字文档的浮动图片（M6-P4 S10 spec §4.1、§4.2，doc-images/image-float.ts；粘贴带来的浮动图片用同一种位置，doc-paste/clean-styles.ts）：几张图片的环绕方式、位置与占位的先后在同一次变更里，一步撤销；改完量出来差多少，另一次变更补上（down），与它合成一步。位置只写一种：水平以页边距为准、竖直以占位所在的段落为准，别的写法在连续版式里绕排与画的地方对不上',
    evidence: '1.0.1 docs-drawing 的 lib/es/index.js：WRAPPING_STYLE_TO_LAYOUT_TYPE 给出五种环绕的 layoutType，UpdateDocDrawingWrappingStyleCommand 只有衬于、浮于文字时写 behindDoc（:555）；它带的位置由 docs-drawing-ui 在执行前换算（_preserveWrappingStylePosition，:1907），占位不动',
    regression: `单元测试 internal-api/doc-image-edit.test.ts（环绕的名字与取值同 SDK 导出的）、${DOC_IMAGE_FLOAT_REGRESSION}`,
  })),
  ...['platformImage', 'fitImageSize'].map(name => ({
    name,
    origin: '平台对插入图片的地址、尺寸的核对与缩放：上限用 @univerjs/drawing 公开导出的两个常量（经不连带表格的出口 common.ts）',
    sdk: { '@univerjs/drawing': ['DRAWING_IMAGE_HEIGHT_LIMIT', 'DRAWING_IMAGE_WIDTH_LIMIT'] },
    purpose: '插进文档之前核对一张图片（M6-P4 S4 spec §5，表格的浮动图片与文字文档共用）：地址只收本平台的、换成相对的，尺寸来自上传的响应、要在上传允许的范围里；等比缩到 SDK 插入图片的上限以内。不发请求、不读取来源',
    evidence: '1.0.1 drawing 导出的 DRAWING_IMAGE_WIDTH_LIMIT、DRAWING_IMAGE_HEIGHT_LIMIT 都是 500，sheets-drawing-ui 与 docs-drawing-ui 插入图片时用它们缩放',
    regression: `单元测试 internal-api/image-size.test.ts、image-input.test.ts、${DOC_IMAGE_REGRESSION}`,
  })),
  ...['docOffsetAfter', 'docRangesAfter', 'docCellsSelected', 'docPartialCellsSelected', 'docSelectedCells', 'docSelectionKey', 'onDocBodyChange', 'onDocSelectionChange', 'flushDocHistory'].map(name => ({
    name,
    origin: '@univerjs/docs 公开导出的 transformDocumentTextRanges、选区服务 DocSelectionManagerService、正文变更的通知 DocStateEmitService 与历史合并的 DocStateChangeManagerService 的窄封装（经不连带表格的出口 common.ts）',
    sdk: { '@univerjs/core': ['Injector', 'JSONXActions', 'Univer'], '@univerjs/docs': ['DocSelectionManagerService', 'DocStateChangeManagerService', 'DocStateEmitService', 'transformDocumentTextRanges'] },
    purpose: '文字文档插入图片的位置与光标（M6-P4 S4 spec §4、§5）：上传期间正文每变一次（onDocBodyChange），按那次变更换算插入位置（docOffsetAfter）；插入时光标已经移到别处的，把现在的选区换算之后原样交回（docRangesAfter），不抢光标；看是不是选中了几个单元格（docCellsSelected）；选区变了重算按钮的禁用（onDocSelectionChange）；插入之前把攒着的键入收进历史（flushDocHistory），图片自成一步撤销。粘贴（S6 spec §4、§5.4）：选中的是不是一张表格里的一部分（docPartialCellsSelected），上传图片期间选区变了没有（docSelectionKey）。表格的行列命令（S11 spec §2）：选中的是哪几行哪几列（docSelectedCells），按画出来的范围',
    evidence: [
      '1.0.1 docs 的 lib/es/index.js：transformDocumentTextRanges（:1267）是 SDK 换算别处来的变更之后的选区用的，第三个参数决定正好在插入处的偏移往哪边走；',
      'getDocRanges 是文字选区与矩形选区合在一起（:127），SDK 的变更自己取选区时也用它（:1396）；',
      '矩形选区的 startRow 等四项由 docs-ui 的 _getTableRectRangeInfo 算出，已经把合并的格子整个圈进来（expandRangeByMergedCells），画高亮用的也是这四项；startOffset、endOffset 原来是鼠标起止的两点，补丁 UR-080 之后是同一个范围；',
      'DocStateChangeManagerService 把带 trigger 的变更攒 300 毫秒再推进历史，flushPendingChanges 当即推进（:3438）；',
      'RichTextEditingMutation 改完正文就经 DocStateEmitService 通知（docStateChangeParams$，订阅时先交回最近的一次），早于各处听 onCommandExecuted 的，SDK 的排版就在其中：排版抛错时，排在它后面的都收不到这一次，却收得到接着退回的那一次',
    ].join(''),
    regression: `单元测试 internal-api/doc-offsets.test.ts、doc-images/image-place.test.ts、${DOC_IMAGE_REGRESSION}；${DOC_PASTE_REGRESSION}；${DOC_TABLE_REGRESSION}`,
  })),
  ...['editDocTable', 'emptyDocCells', 'copyDocContent', 'docContentIds', 'DocBodyPatch', 'DocContentIds', 'DocTablePatch'].map(name => ({
    name,
    origin: '@univerjs/core 公开导出的 TextX、JSONX 与正文的切片的窄封装：把增删行列要改的几处写成一次变更（Facade 之外，经不连带表格的出口 common.ts）',
    sdk: { '@univerjs/core': ['createParagraphId', 'createSectionId', 'generateRandomId', 'getBodySliceForTextXAction', 'IDocumentBody', 'IParagraphStyle', 'JSONX', 'JSONXActions', 'JSONXPath', 'TextXAction', 'TextXActionType'] },
    purpose: '文字文档表格的行列命令（M6-P4 S11 spec §4，doc-tables/）：正文与 tableSource 各改哪几处由平台算好，这里拼成 doc.mutation.rich-text-editing 要的 actions（editDocTable）；空格子的正文（emptyDocCells）；左上角的一格随着它的行列删掉时，内容拷一份挪到剩下的左上角（copyDocContent）；新造的段落与分节符的 id 不与正文里的、彼此的相同，已有的一次改动只收一遍（docContentIds）。SDK 自己的四条命令不认合并的格子，拼变更的函数也没有导出',
    evidence: [
      '1.0.1 docs-ui 的 lib/es/index.js：DocTableInsertRowCommand、DocTableInsertColumnCommand、DocTableDeleteRowsCommand、DocTableDeleteColumnsCommand 都是正文一段 TextX，加上 tableSource.<id> 下 tableRows、tableCells、tableColumns 的逐处增删，不看 rowSpan、columnSpan；空格子的正文照 getInsertRowBody；',
      '右方插入列时，正文加在所在一列的后面，属性却插在它的前面（getInsertColumnActionsParams 交回的 columnIndex 是所在的一列），格子的底色、边框随之错一列；',
      'core 的 getBodySlice 默认把包着这一段的表格也截一段带上，getBodySliceForTextXAction 只收整个落在里面的；TextX 插入段落时遇到已有的 id 会换一个，撤销时插回来的段落要与原来的 id 相同，所以拷出来的一份先换新的',
    ].join(''),
    regression: `单元测试 internal-api/doc-table-edit.test.ts、${DOC_TABLE_REGRESSION}`,
  })),
  ...['linkDocText', 'replaceWithDocLink'].map(name => ({
    name,
    origin: '@univerjs/core 公开导出的 TextX、JSONX 的窄封装：拼出链接的变更（Facade 之外，经不连带表格的出口 common.ts）',
    sdk: { '@univerjs/core': ['CustomRangeType', 'generateRandomId', 'ITextStyle', 'JSONX', 'JSONXActions', 'TextXAction', 'TextXActionType', 'UpdateDocsAttributeType'] },
    purpose: '文字文档的超链接（M6-P4 S3 spec §3.3）：给几段文字写上或去掉链接而不动文字与样式（linkDocText），或者换成带链接的新文字（replaceWithDocLink），交给 doc.mutation.rich-text-editing 执行。不用 SDK 的三条写入命令：添加时把碰到的旧链接整条换掉，修改时重写文字、只留第一种样式，取消时只去掉第一截',
    evidence: '1.0.1 core 的 lib/es/index.js：TextX 的保留动作带 customRanges 时，updateCustomRanges 先在两端把区间拆开、再把落在里面的整个换掉；mergeContinuousRanges 去掉 id 里 $ 起的部分、合并相邻且地址相同的几截，再按先后编号；docs-hyper-link-ui 的 AddDocHyperLinkCommand、UpdateDocHyperLinkCommand、DeleteDocHyperLinkCommand（:15-90）',
    regression: `单元测试 internal-api/doc-link-edit.test.ts、${DOC_LINK_REGRESSION}`,
  })),
  {
    name: 'isDocHiddenInput',
    origin: 'docs-ui 的 DocSelectionRenderService 给每份文档建的隐藏输入框的 DOM 约定：contentEditable 的 div，data-u-comp="editor"、id 为 __editor_<unitId>（_initInput）；平台对这个约定的封装（经不连带表格的界面出口 common-ui.ts）',
    purpose: '文字文档的输入策略（ED/doc-input/，M6-P3 S2 spec §2、§3）：输入法事件归一只处理这份文档的隐藏输入框上的组字事件，别的元素（页头与对话框里的输入框、SDK 的其他编辑器）上的组字原样放行；S3 的 `/` 接管同样按它认出这份文档的按键与输入；平台的 `/` 菜单锚在它的位置（SDK 把它放在光标的左上角），菜单开着时读屏的属性（aria-haspopup、aria-expanded、aria-controls、aria-activedescendant）设在它上面、关上时去掉（S3 spec §4.2、§4.3）。表格编辑器页认全部 docs-ui 编辑器，用的是 isAnyDocHiddenInput 一项',
    evidence: [
      '1.0.1 docs-ui 的 lib/es/index.js：_initDOM 建容器 univer-doc-selection-container-<unitId> 与里面的输入框，放进布局服务的根容器、没有时放在 body 下（:3696-3713）；',
      '_initInput 设 contentEditable、dataset.uComp = "editor" 与 id（:3718-3739）；_positionInput 以 position: fixed 把输入框的容器放到光标的左上角（:3439-3451，_updateInputPosition 取光标的位置，:3901-3916）；_initInputEvents 在这个元素上（目标阶段）收 keydown、input、三种组字事件、paste、focus 与 blur（:4016-4083），',
      '组字控制器 DocIMEInputController 的文字取自事件的 data（:24997-25040）。M0-P5 的平台策略同样按 id 认出它（spikes/m0/src/harness/doc-policy.ts）；',
      'DEF-013 的五份真实输入法记录里组字事件的目标都是它（spikes/m0/e2e/results/v13/ime-real/）',
    ].join(''),
    regression: `单元测试 internal-api/doc-input.test.ts（真实 SDK 的 _initInput 建出的元素认得出；别的文档的、没有标记的、id 不对的与不是元素的目标都不认）、ime/ime-normalize.test.ts；E2E tests/e2e/specs/doc-editor/ime.spec.ts（M6-P3 S2，本机三个浏览器：WebKit 顺序组字之后撤销、重做正确）、slash.spec.ts（M6-P3 S3，US-M6-09：菜单在光标旁边打开，焦点留在输入框里）`,
  },
  {
    name: 'isAnyDocHiddenInput',
    origin: '同 isDocHiddenInput 一项的 DOM 约定（docs-ui 的 DocSelectionRenderService 给每份文档建的隐藏输入框：data-u-comp="editor"、id 为 __editor_<unitId>），不论哪一份文档；平台对这个约定的封装（经不连带表格的界面出口 common-ui.ts）',
    purpose: '表格编辑器页的输入策略（ED/sheet-input-policy.ts，M6-P3 S2 spec §9、§10，DEF-097、DEF-098）：输入法事件的归一按它认出页面上全部 docs-ui 编辑器的隐藏输入框（单元格编辑器、编辑栏，面板里的公式框、范围选择框等），不按单元 id 逐个列举：面板里的编辑器单元 id 随机，调用方给的不一定带内部编辑器的前缀；不是 docs-ui 隐藏输入框的元素（页头、对话框里的输入框）原样放行',
    evidence: [
      '1.0.1 docs-ui 的 lib/es/index.js：每份文档的渲染单元各有一个 DocSelectionRenderService，_initInput 给它的输入框设 contentEditable、dataset.uComp = "editor" 与 id（:3718-3739），组字控制器 DocIMEInputController 收这个元素上的组字事件（:24997-25040）；',
      '表格编辑器页上的 docs-ui 编辑器：单元格编辑器与编辑栏（core 的 DOCS_NORMAL_EDITOR_UNIT_ID_KEY、DOCS_FORMULA_BAR_EDITOR_UNIT_ID_KEY），sheets-formula-ui 的 FormulaEditor（单元 id 为 createInternalEditorID 加 embedding_formula_editor- 与随机串，sheets-formula-ui 的 lib/es/index.js:4198、:6591），',
      'RangeSelector 画的 docs-ui RichTextEditor（:5286；单元 id 为调用方给的 propsEditorId，没有时 createInternalEditorID 加 RICH_TEXT_EDITOR- 与随机串，docs-ui 的 :30971）；',
      'M6-P3 S11、S12 改前的 E2E：条件格式的公式规则、数据验证的自定义公式的公式框与数据验证的应用范围框里，按 WebKit 的顺序组字之后撤销一次，按拼音的长度多删（DEF-098）',
    ].join(''),
    regression: `单元测试 internal-api/doc-input.test.ts（真实 SDK 的 _initInput 建出的元素不论单元 id 都认得出；没有标记的、id 不以前缀开头或只有前缀的、不是元素的目标与普通输入框都不认）；${SHEET_INPUT_POLICY_REGRESSION}`,
  },
  ...['docHiddenInputText', 'clearDocHiddenInput'].map(name => ({
    name,
    origin: 'docs-ui 的 DocSelectionRenderService 处理隐藏输入框事件的约定（_eventHandle）：先读输入框的 textContent，再按需把它清空；平台对这个约定的封装（经不连带表格的界面出口 common-ui.ts）',
    purpose: '文字文档的 `/` 接管（ED/doc-input/slash-input.ts，M6-P3 S3 spec §3.3、§3.4、§7）：SDK 的 `/` 判定读的是输入框当时的文字（input 与 compositionupdate 经 onInputBefore$），平台照同一个口径判定——组字时输入框里恰为 `/` 的 update 不交给 SDK；input 那一路拦下之后照 SDK 的做法清空输入框，免得残留的 `/` 并进下一次输入',
    evidence: [
      '1.0.1 docs-ui 的 lib/es/index.js：_eventHandle 读 this._input.textContent || ""，preserveInput 为假时 innerHTML = ""（:4100-4103）；',
      'keydown、input、compositionend 清空，compositionstart、compositionupdate 保留（_initInputEvents，:4016-4078）；',
      '段落菜单服务的 _shouldOpenSlashMenuFromInput 取 config.content（即上面读到的文字），恰为 `/`、选区折叠、可以编辑时开菜单（:27688-27694，恰为 `/` 的判定在 :27692；:27682-27687 是 keydown 那一路的 _shouldOpenSlashMenu）；',
      'M6-P3 S3 的可行性核对：Chromium 派发 compositionupdate 时输入框里还是上一次的组字文字（CDP 记下的 data|textContent，P3 实施记录 S3 一节）',
    ].join(''),
    regression: '单元测试 internal-api/doc-input.test.ts（按真实 SDK 的 _eventHandle 核对：读到的文字一致，清空之后一样）、doc-input/slash-input.test.ts；E2E tests/e2e/specs/doc-editor/slash.spec.ts（M6-P3 S3，US-M6-09，本机三个浏览器：input 那一路与组字里的 `/` 只进一次，SDK 的菜单不开）',
  })),
  {
    name: 'isDocHiddenInputScroll',
    origin: 'docs-ui 的 DocSelectionRenderService 给每份文档建的输入框容器的 DOM 约定：id 为 univer-doc-selection-container-<unitId> 的容器，里面是 1px、overflow: hidden 的父元素，再里面是隐藏输入框（_initDOM、_initInput）；平台对这个约定的封装（经不连带表格的界面出口 common-ui.ts）',
    purpose: '平台的 `/` 菜单（ED/doc-input/slash-menu.ts，M6-P3 S3 spec §4.5）：菜单开着时别的元素的 scroll 关上菜单（页面或容器滚动，菜单就不在光标旁边了），输入框容器里的 scroll 除外——真实输入法组字时，组字的文字进出隐藏输入框，浏览器随之滚动那个 1px 的父元素，清空时滚回原处；这类滚动不挪动正文在画面上的位置。Chromium 经 CDP 的真实组字在空段落里提交 `/` 时，平台菜单刚打开就被这一次滚回关上（P3 实施记录 S3）',
    evidence: [
      '1.0.1 docs-ui 的 lib/es/index.js：_initDOM 建容器（id 为 univer-doc-selection-container-<unitId>）、父元素与输入框，父元素放进容器、输入框放进父元素（:3696-3713）；',
      '_initInput 把父元素设为 position: absolute、高宽 1px、overflow: hidden（:3718-3724）；_positionInput 以 position: fixed 把容器放到光标的左上角（:3443-3451）；',
      'M6-P3 S3 的诊断：Chromium 经 CDP 组字时，输入框里有组字的文字之后父元素收到 scroll，平台插入 `/`、提交时 SDK 清空输入框之后父元素又收到一次 scroll（P3 实施记录 S3）',
    ].join(''),
    regression: '单元测试 internal-api/doc-input.test.ts（按真实 SDK 的 _initDOM 建出的元素核对：父元素 1px、overflow: hidden，容器里的 scroll 都算，容器之外的、别的文档的与输入框不在容器里的都不算）、doc-input/slash-menu.test.ts（容器里的 scroll 不关菜单，容器之外的照样关上）；E2E tests/e2e/specs/doc-editor/slash.spec.ts（M6-P3 S3，US-M6-09：Chromium 经 CDP 的真实组字在空段落里提交 `/`，平台菜单打开、在光标旁边）',
  },
  {
    name: 'watchDocSlashMenuRequests',
    origin: '@univerjs/docs-ui 的段落菜单服务（DocParagraphMenuService，渲染服务 IRenderManagerService 里这份文档的渲染单元里取）发出的 `/` 菜单请求（公开字段 slashMenuRequest$）；平台只数请求、不交出服务（经不连带表格的界面出口 common-ui.ts）',
    // doc-slash-menu.ts：取服务与请求；injector.ts：参数与返回值的类型
    sdk: { '@univerjs/core': ['Injector', 'Univer'], '@univerjs/docs-ui': ['DocParagraphMenuService'], '@univerjs/engine-render': ['IRenderManagerService'] },
    purpose: '文字文档的 E2E 探针（只在测试构建里，testing/doc-probe.ts 的 slashMenuRequests）数 SDK 自己的 `/` 菜单请求：slash.spec.ts 判断“SDK 开没开 `/` 菜单”按请求数，是结构上的判定——装了输入策略时整条用例里一次都没有，不装策略的对照用例（地址带 inputPolicy=off）里键入、Safari 的序列与 `/` 起头的组字各自让它增加；不靠“等三帧看一次”的时间窗（1.0.1 的菜单渲染出来之后可能很快被悬停的重算关上，也可能来不及渲染；M6-P3 S10 的对照用例在 Chrome 上因此失败，同 contextMenuHosts 的做法，需求方 2026-11-11 决定“同类写法逐处审查”）。生产代码不用它',
    evidence: [
      '1.0.1 docs-ui 的 lib/es/index.js：DocParagraphMenuService 的 _slashMenuRequest$ 是 BehaviorSubject(null)，公开 slashMenuRequest$ 为它的 asObservable，nonce 从 0 起（:27520-27524）；',
      '_openSlashMenu 同步取消事件的默认行为、showParagraphMenu、setParagraphMenuActive(true)，再发出带 ++nonce 的请求（:27665-27681），keydown 与 onInputBefore$ 两路都经它（:27659、:27663）；hideParagraphMenu 关上时发出 null（:27878 起，:27887）；',
      '悬停的处理只在段落菜单活动时（_paragraphMenu.active）直接返回，否则 showParagraphMenu 换到悬停的段落、先关上原来的（:27596-27612，悬停按 16 毫秒节流，:27620）；段落菜单组件卸下时把服务当时的菜单标为不活动（:28930-28937），收到请求按 nonce 只处理一次（:28938-28945）。',
      'M6-P3 S10 的诊断（Chrome，包住服务的方法记调用栈）：`/` 菜单打开时悬停菜单在别的段落上，旧组件卸下把新菜单标为不活动，约 20 毫秒后悬停的重算把它关上（P3 实施记录 S10“对照用例”一节）',
    ].join(''),
    regression: '单元测试 internal-api/doc-slash-menu.test.ts（数开始之后的请求，订阅时交出的当前值与关上时的 null 不算；退订之后不再数；没有渲染服务、没有这份文档的渲染单元时抛错）、testing/doc-probe.test.ts；E2E tests/e2e/specs/doc-editor/slash.spec.ts（M6-P3 S3、S10，US-M6-09：装了策略的各条用例里 SDK 的请求一次都没有；对照用例里键入、Safari 的序列与四种组字各自让请求增加）',
  },
  ...['docDrawingRect', 'docTextIn', 'laidOutLines'].map(name => ({
    name,
    origin: '文字文档里一张图片、一个个字画在页面上的位置：渲染服务（@univerjs/engine-render 的 IRenderManagerService）里这份文档的场景按 drawing 的键（@univerjs/drawing 的 getDrawingShapeKeyByDrawingSearch）取图片对象，经主视口（@univerjs/docs-ui 的 VIEWPORT_KEY.VIEW_MAIN）的 getAbsoluteVector 换成画布坐标，再加上画布在页面上的位置；字的位置按排版结果（@univerjs/docs 的 DocSkeletonManagerService）算（经不连带表格的界面出口 common-ui.ts）',
    // doc-drawing-rect.ts：取渲染单元、视口、对象与排版结果，Vector2 做换算；injector.ts：参数与返回值的类型
    sdk: {
      '@univerjs/core': ['Injector', 'Univer'],
      '@univerjs/docs': ['DocSkeletonManagerService'],
      '@univerjs/docs-ui': ['VIEWPORT_KEY'],
      '@univerjs/drawing': ['getDrawingShapeKeyByDrawingSearch'],
      '@univerjs/engine-render': ['Documents', 'IDocumentSkeletonPage', 'IRender', 'IRenderManagerService', 'Vector2'],
    },
    purpose: '文字文档的 E2E 探针（只在测试构建里，testing/doc-probe.ts 的 drawingRect）读图片对象在页面上的位置：tables.spec.ts 拖动图片时从这里按下，表格守卫取消“图片进单元格”之后核对图片回到了原处（M6-P3 S4 spec §5.2 第 8 条）。看的是画上去的对象，不是图片的数据：拖动时对象跟着鼠标走，数据要等命令执行才变。docTextIn（探针的 textIn）读一个矩形里画着哪些字，image-float.spec.ts 核对浮动图片下面没有字（M6-P4 S10 spec §7）；laidOutLines 是它按行读的一步，单元测试的真实排版（testing/doc-layout.test-support.ts）也用。生产代码不用它们',
    evidence: [
      '1.0.1 drawing 的 lib/es/index.js：getDrawingShapeKeyByDrawingSearch 按 unitId、subUnitId、drawingId 拼出键（:1275）；drawing-ui 的 renderImages 用同一个键在场景里建或找图片对象，按图片数据的 transform 摆放（:809 起）；',
      'engine-render 的 Viewport.getAbsoluteVector 减去视口的滚动、乘上场景的变换（:39596）；docs-ui 摆隐藏输入框时同样用主视口的 getAbsoluteVector 加上画布的位置（_updateInputPosition，:3901 起；getCanvasOffsetByEngine，:3031）',
    ].join(''),
    regression: '单元测试 internal-api/doc-drawing-rect.test.ts（按键取这份文档的对象，换算减去滚动、加上画布的位置；渲染服务、渲染单元、视口、画布或对象不在时为 undefined）；E2E tests/e2e/specs/doc-editor/tables.spec.ts（M6-P3 S4，US-M6-04：拖动内联图片与浮动图片的起点，取消之后回到原处）；internal-api/doc-drawing-rect.test.ts 的真实排版（字的位置、滚动与缩放）、image-float.spec.ts',
  })),
]
