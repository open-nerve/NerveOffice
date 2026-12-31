# ADR-010：编辑器适配层与内部 API 登记

> 状态：已接受｜日期：2026-09-27｜来源：M1-P4｜修订：2026-09-28，M1 对抗评审（Codex CX1、CX6）与独立复验（N1、S1）之后，就绪之前的输入由编辑器页的交互屏障拦下，另外跟踪单元格里还没提交的输入；2026-09-29，M2-P3 能不能编辑在创建时决定（`access`），只读守卫与只读的界面，内部 API 加 17 项、拆出界面包的第二个出口 `ui.ts`，测试构建的探针（ADR-015）；2026-10-01，M2-P6 第 4 片复核：`@univerjs/*` 的值引用改为白名单，探针只能动态引入，内部 API 加 `IShortcutService`（只给测试构建的探针）；internal-api 之外只能经两个出口引用，登记表扫描 internal-api 的全部文件；2026-10-04，M3-P2：视图状态（`viewState`），内部 API 加 2 项（行列调整的控制器、查找面板的 DOM 标记），入口守卫按参数取消带图片的粘贴，测试构建加真实 Safari 的页面自检；2026-10-05，M3-P3：写入之前改写链接（`CELL_LINK_PROTOCOL`），档案的资源规则与平台图片地址改由 contracts 提供；2026-10-09，M3 合并前评审（Codex CX4）：还没写进模型的输入合成一个状态（`uncommittedInput`），`SheetEditor` 去掉 `hasPendingCellInput`、`onCellEditingChange`

## 背景

- 00 号计划书 §10：Univer 集中在编辑器适配层；插件档案是数据；优先用公开的稳定 API，用到内部 API 时集中封装并登记（`CLAUDE.md` 的代码与依赖约束）。
- M0 验证了几处只能靠内部约定的能力：公式收齐（mutation 的 id、执行选项、脏区服务）、`IMAGE()` 的限制（函数服务、函数基类与错误值）、取服务用的注入器（`Univer.__getInjector()`）、身份替换（ADR-009）。
- ADR-003：模块只经公开入口引用；平台页面的包里不能有 Univer。

## 决策

**适配层**（`apps/web/src/editor/`）回答"这份快照在 Univer 里怎么编辑、怎么捕获"，对外只有一个小接口：

```ts
createSheetEditor({ container, snapshot, access, viewState? }): Promise<SheetEditor>   // access：'edit' | 'read'（M2-P3）；viewState（M3-P2）
// SheetEditor：unitId、changeSeq、onChange、lifecycle、onLifecycle、isCellEditing、uncommittedInput、
//             onUncommittedInputChange（M3 合并前评审 CX4）、commitCellEditing、settleFormulas、capture、viewState（M3-P2）、dispose
```

- `createSheetEditor` 在工作簿创建、渲染完成、主线程与公式 Worker 的 `IMAGE()` 限制都装好之后才返回；任何一步失败（包括创建 Univer、注册插件）都按相反的顺序销毁已经创建的一切并抛出（每创建一样就登记它的销毁，一项销毁出错不妨碍其余各项；加载的各个阶段失败抛 `SheetEditorLoadError`，带原因，其余意外的错误原样抛出），页面显示"编辑器加载失败"。
- 就绪之前（`createSheetEditor` 返回之前）不允许编辑，由编辑器页的交互屏障保证：载入期间，页头之外的用户输入（点击、悬停、键入、输入法、粘贴与拖放）在窗口的捕获阶段一律拦下，包括 Univer 挂在 `document.body` 下的浮层（批注、链接等）；浏览器的刷新（F5、Ctrl+F5、Ctrl/Cmd+R）与 Tab 由浏览器照常处理，但同样不传给 SDK：它的快捷键也挂在窗口上，Ctrl/Cmd+R 是"向右填充"、Tab 是"选区右移"（Codex 评审 CX1，独立复验 N1、S2，第二轮复验）。
  - 不能用 `setEditable(false)` 兜底：SDK 在 Ready 时、用户变化时按授权服务初始化权限点，能编辑时编辑器身份一律允许（ADR-009），更早设的不可编辑会被改回来。只读的文档从 M2-P3 起在创建时决定（`access`）：授权服务按它回答，只读守卫在创建工作簿之前装上防火墙与撤销拦截，就绪之前同样改不动（ADR-015）；`setEditable` 已去掉。
  - 不用 `inert`：它让 Univer 初始化时的聚焦失败，就绪之后键入进不去。
- 单元格编辑器里还没提交的输入（`hasPendingCellInput`）用 Facade 的 `SheetEditStarted`、`SheetEditChanging`、`SheetEditEnded` 跟踪（`cell-editing-watch.ts`）：键入字符或退格开始编辑、编辑中的内容改动之后算有输入，只是打开（双击、F2、点编辑栏）不算；回车提交之后等这次的写入（变更检测记下的修改）再清掉，值没变时最多等 500 毫秒；页头据此显示"有未保存的修改"（Codex 评审 CX6，独立复验 S1）。`commitCellEditing` 返回时这次的提交已经写进工作簿：跨工作表的提交在 SDK 里先切表再写入，它等单元格编辑的跟踪认出写入（`settled`）再返回，保存的捕获里才有这次的提交（第二轮复验）。离开提示仍按"单元格编辑器开着"判断。M3 合并前评审（CX4）起，它与面板防抖中的输入合成一个状态 `uncommittedInput`（`uncommitted-input.ts`：`pending` 有还没写进模型的输入、`open` 单元格编辑器只是打开、`none`），保存的状态机只依赖它：`pending` 算有未保存的修改，离开提示另把 `open` 算上（原来按 `isCellEditing` 判断的保守做法照旧，改由适配层给出）；`pending` 的开始与结束各通知一次（`onUncommittedInputChange`）。`isCellEditing` 只给提交与捕获的准备用。
- 结构：`profile/`（插件档案 `sheet@1`：插件、顺序、影响数据的配置、声明的资源、语言包、样式、菜单配置（按 `access`）、入口守卫）、`identity/`（ADR-009）、`read-only/`（只读守卫，ADR-015）、`change-tracking/`（变更检测与公式收齐）、`cell-editing-watch.ts`（单元格里还没提交的输入）、`uncommitted-input.ts`（还没写进模型的输入：单元格编辑器与面板的防抖合成一个状态，M3 合并前评审 CX4）、`image-function/`（`IMAGE()` 的限制与 Worker 的回报）、`workers/`（公式 Worker 的入口）、`internal-api/`、`testing/`（E2E 的探针，只在测试构建里，ADR-015）。
- 公式 Worker 由适配层用静态的 `new Worker(new URL(…), { type: 'module' })` 创建（同源脚本，不内联成 blob），由适配层终止。
- 请求、保存状态与界面属于编辑器页（`features/sheet-editor`），不在适配层里；保存的状态机不依赖 Univer，用假的编辑器做单元测试。

**内部 API 的登记**：
- Facade 之外的 SDK 符号只能经 `internal-api/` 引用；`internal-api/registry.ts` 逐项写明用途、M0 的证据与回归用例，单元测试核对"导出的每一项都已登记"。M1 登记 10 项：注入器、公式协议（mutation id 与执行选项）、`IAuthzIoService`、`LifecycleService`、`BaseFunction`、`BaseValueObject`、`ErrorType`、`ErrorValueObject`、`IFunctionService`、`IActiveDirtyManagerService`。M2-P3 加 17 项（只读，ADR-015）：`IPermissionService`、`IUndoRedoService`、`getAllWorksheetPermissionPoint`、`getAllWorksheetPermissionPointByPointPanel`、`WorksheetViewPermission`、`WorksheetCopyPermission`、`WorkbookViewPermission`、`WorkbookCopyPermission`、`IDrawingManagerService`、`IEditorService`、`IContextService`、`FOCUSING_FX_BAR_EDITOR`、`DOCS_FORMULA_BAR_EDITOR_UNIT_ID_KEY`、`IRenderManagerService`、`HeaderFreezeRenderController`，以及 SDK 的两个 DOM 标记（`NOTE_TEXTAREA_SELECTOR`、`FORMULA_BAR_INPUT_SELECTOR`，`internal-api/dom-markers.ts`：不是公开 API，由 E2E 回归）。M2-P6 第 4 片复核加 `IShortcutService`（只给测试构建的探针读快捷键清单）。登记项另有 `sdk` 字段，列出封装用到的 SDK 符号；登记表的自测扫描 internal-api 下每个文件对 `@univerjs/*` 的引用（出口之外的文件引用的符号必须列在它实现的那一项里，列了不用的报过时，从 `index.ts` 走得到的文件不许引用界面的包），新增文件要加进 `registry.test.ts` 的 `SOURCES`：tools 的测试递归列出 internal-api 下的文件、与 `SOURCES` 双向比对，扫描又与"从两个出口顺着引用走得到的文件"互相核对。internal-api 里文件之间只认 `./<文件名>` 的引用（不建子目录），不用动态 `import()`（lint）；界面的包包括它们的子路径（`/facade` 等）；从 `index.ts` 走得到的文件连只用类型也不许引界面的包（与两个出口的分工一致；只写行内 `type` 的导入实测会让公式 Worker 从 677.4 KiB 涨到 921.0 KiB）。
- lint：受限符号清单（按包与导入名，含命名空间导入、再导出与 `import type`）与取注入器的写法（`__getInjector()` 与私有字段 `_injector`：点号访问、解构，以及这两个名字的字符串与不带插值的模板字符串，即方括号访问、字符串的键、`Reflect.get`），在 `internal-api/` 之外一律报错；类型里的 `import('@univerjs/…')` 在编辑器之外与编辑器里都报错，编辑器里的类型用 `import type`；依赖一律按包名引用，`node_modules` 里的路径报错（它绕得过按包名的限制）；三斜杠引用、`import x = require()` 与 `import.meta.glob` 一律报错，`@univerjs/*` 的包名不能带查询串与片段，任何包名都不能写成大写（`@UniverJS/…` 在不区分大小写的文件系统上照常构建，按包名的限制却认不出）。lint 看不出来、由审查保证的写法：变量作键、字符串拼接、带插值的模板字符串；方括号访问其他私有字段（`_commandService`、`_workbook` 等）；按值找注入器（`Object.values(…).find(v => v instanceof Injector)`）、按键名的前后缀查找；`import.meta.resolve`。Worker 脚本若按地址指向依赖里的文件，由 `budgets` 门禁发现（没有预算的 Worker 报违规）；`@univerjs/*` 只引用包入口、`/facade`、`/locale/<语言>` 与 `/lib/index.css`（深层路径绕得过按导入名的限制）；编辑器里的 `@univerjs/*` 只用静态导入。**值引用是白名单**（M2-P6 第 4 片复核：受限符号清单是黑名单，没登记的新内部符号照样引得进来）：编辑器里 `internal-api/` 与测试代码之外，对 `@univerjs/*` 的值引用只允许 `UNIVER_PUBLIC_VALUES` 按导入源列出的公开符号（插件类、`Univer`、`FUniver`、几个枚举、`mergeLocales`、`defaultTheme`；`/locale/<语言>` 只许默认导出；没列出的导入源任何值都不许），类型引用与副作用导入照常；受限符号清单照旧，连类型一起拦。测试代码不受白名单限制（要构造拦截器、公式值对象这类 SDK 对象），受限清单照常。`editor/testing/**`（E2E 的探针）在非测试代码里只能经动态 `import()` 引入，静态导入、`import type`、再导出都报错。internal-api 之外（测试代码也一样）只能引用 `internal-api/index.ts` 与 `ui.ts`（`nerve/editor-internal-api-exits`，按解析之后的路径；目录名大小写不同的写法由类型检查的 TS1149 拦下）。lint 看不出来、由审查保证的还有：Facade 方法返回的 SDK 内部对象（例如 `FWorkbook.getWorkbook()`）之后的调用；没登记的内部类型 `import type` 之后配合类型断言调用；测试代码里不在受限清单上的内部值；探针的动态引入在哪个分支、条件对不对；路径文字以外的写法（软链接、别名，仓库目前没有）；类型里的 `import('…/internal-api/x.ts')`。lint 有自测。

**模块边界**：只有编辑器页的入口与 `features/sheet-editor` 能引用适配层（只经 `index.ts`）；`features/sheet-editor` 只由编辑器页的入口引用；平台的应用层、其他入口与其他功能都不引用它。门禁 `budgets` 另外兜底（平台页面的预算没有因为编辑器变大）。

## 备选方案与取舍

| 方案 | 结论 | 原因 |
|---|---|---|
| A. 适配层加内部 API 的出口（数据的包 `index.ts`、界面的包 `ui.ts`）与登记表，lint 强制 | 采用 | 升级 SDK 时知道要回归哪些内部约定；平台代码不会悄悄依赖 SDK 的内部 |
| B. 需要时各处直接引用内部符号 | 否决 | 散落各处，升级时找不全；违反计划书 §10 |
| C. 只用 Facade，放弃公式收齐与 `IMAGE()` 的限制 | 否决 | 显式保存的快照里公式结果不一致（US-M1-05），外链的 `IMAGE()` 会发请求（被 CSP 拦下但出现违规，计划书 §11.3） |

## 影响

- 升级 SDK 或调整档案时：先跑登记表里的回归用例与 E2E（模板收敛、公式收齐、`IMAGE()`、入口守卫），再用 `pnpm --filter @nerve-office/e2e run update:sheet-template` 更新模板（ADR-011）。
- 新增内部依赖：先在 `internal-api/` 封装并登记（`internal-api/` 之外的值引用已由白名单拦下）；要连类型一起拦，补进受限符号清单与自测。新用到公开的值，加进 `UNIVER_PUBLIC_VALUES` 并补自测。
- M3（捕获时机、打开自检）、M4（Worker 重建、发件箱）、M5（图片与超链接的入口）都在适配层内扩展，对外的接口按需加法。

## M3-P2 的补充

- **视图状态**（阅读与编辑一律重建，ADR-015 的修订）：`SheetEditor.viewState()` 取出当前工作表、主视口左上角可见的行列（含冻结的口径）与主选区；`createSheetEditor` 的可选 `viewState` 在就绪之后恢复。全部经公开的 Facade（`FWorkbook`、`FWorksheet`、`FRange` 的方法与 sheets-ui 补进的滚动方法），不用内部 API；恢复的都是操作（`SetWorksheetActiveOperation`、`SetSelectionsOperation`、滚动），只读时照常。取不出来、工作表不在了或选区超出范围就跳过那一项（回到默认视图），Facade 意外出错时上报、编辑器照常可用。编辑器的容器带 `data-editor-access`（`read`、`edit`）。
- **内部 API 加 2 项**（只读守卫，ADR-015 决策第 9 条与第 5 条）：`HeaderResizeRenderController`（DEF-027：在它的拦截点上注册总是不允许的拦截器）、`FIND_ADVANCED_LINK_SELECTOR`（DEF-028：查找面板里"高级查找"那一块的 DOM 标记）。登记表、lint 的受限符号与自测同步。
- **入口守卫按参数判断**（DEF-035 的旁支）：`isGuardedCommand(id, params)`——清单里的命令按 id 取消；`doc.command.inner-paste` 带图片（`doc.drawings` 有项，或正文有图片的锚点 `customBlocks`；看不懂的参数按带图片算）时取消：编辑栏在编辑时粘贴图片文件或带 `<img>` 的 HTML，会把图片写进单元格。整次粘贴取消（参数由 SDK 组装，改写它要依赖它的结构），M5 开放图片时重新评估。
- **测试构建**：`testing/` 加真实 Safari 的页面自检（`selftest.ts`、`selftest-dom.ts`，由编辑器页的挂接在测试构建、地址带 `selftest` 时动态引入）与四份和 E2E、驱动脚本共用的文件（`read-only-entries.ts`、`content-compare.ts`、`selftest-report.ts`、`switch-timing.ts`，不引用任何模块——静态与动态的 `import()` 都不许，lint 的 `SELFTEST_SHARED_FILES`，复验 C3）；入口页 `selftest.html` 只在测试构建里（自给自足，ADR-008）。**生产构建里没有它们由门禁 `artifacts` 按模块来源核对**（审查 B2）：构建插件 `apps/web/build/module-sources.ts` 写出 `.vite/module-sources.json`（每个脚本由哪些模块组成，主构建与公式 Worker 都记；作为元数据不扫描、`.vite/` 不对外托管），来源在 `src/editor/testing/`、`src/entries/selftest/`、`src/entries/csp-probe/`、`features/sheet-editor/selftest-hook.ts`、`selftest.html`、`csp-probe.html` 的模块一律算测试专用——分块改名、被并进别的分块、被生产代码直接动态引入都认得出（`artifacts/test-only-source`）；产物里有清单没记下的脚本、没有清单都报错（`artifacts/unlisted-script`、`artifacts/missing-module-sources`）；分块名与禁用关键字（`__nerveEditorProbe`、自检结果的格式标识、`__nerveSwitchTiming`）作兜底。之后加入的来源与分块名以 `tools/src/gates/artifacts.ts` 的 `TEST_ONLY_SOURCES`、`TEST_ONLY_ARTIFACTS` 为准，M6-P2 S10 的见文末“M6-P2 S5、S6、S10 的补充”。

## M3-P3 的补充

- **写入之前改写链接**（DEF-021，`editor/profile/link-policy.ts`）：订阅 Facade 的 `BeforeCommandExecute`，只处理 `sheet.mutation.set-range-values`，带 `p.body.customRanges` 的单元格交给 contracts 的 `normalizeCellLinks` 就地改写（规范写法；不合法的去掉链接、保留文字；`mailto://` 修成 `mailto:`）。它覆盖键入、选中单元格粘贴纯文本、单元格编辑器里粘贴、粘贴 HTML、编辑栏里键入与粘贴纯文本，以及 `HYPERLINK()` 公式的结果——这些路径都汇合到这一条 mutation。公式结果（`fromFormula`）里 SDK 每次计算随机生成的 `rangeId` 与 `paragraphId` 换成由单元格位置与序号确定的值（`formula-<行>-<列>-<k>`、`para_formula-<行>-<列>-<j>`），重算不改变内容，"内容相同不递增"对含 `HYPERLINK()` 的表格同样成立。改写器绝不抛出（Facade 的派发没有 try/catch），装在入口守卫之后、`createWorkbook` 之前，阅读与编辑都装。
- **内部约定的登记**：`CELL_LINK_PROTOCOL`（`internal-api/cell-links.ts`：`SetRangeValuesMutation.id`、`CustomRangeType.HYPERLINK`、`fromFormula`）；"参数与处理器、撤销栈是同一个对象"的约定（M0-P5 的 C7c 与 M3-P3 的探针）；SDK 自动识别的各种写法；引用区域变化时的 `update-rich-hyper-link` 不经这条 mutation，它写的是 `#gid=…`，本来就是规范写法；链接区间的 `startIndex`、`endIndex` 都含在内（单元格编辑器里粘贴多行时 `normalizeCellLinks` 改用区间覆盖的文字修复地址，依赖这一条；SDK 改了含义时修复静默失效——链接被去掉、文字还在，回归是 `links.spec.ts` 的 G3，审查 B9）。lint 的受限符号加 `CustomRangeType`；E2E 探针暴露页面里打包的 `canonicalLink`（跨引擎用例与性质检验在三个浏览器里跑，审查 B4），E2E 的模块边界只给 contracts 的 `link-address.test-support.ts` 开口。回归：`links.spec.ts` 的六条路径与撤销重做——SDK 升级之后如果改成复制参数，改写会静默失效，这组 E2E 先失败；服务端的检查是最终防线。
- **档案的资源规则**改由 contracts 提供（`profile-resources.ts`），web 的档案引用它、类型上按名字核对；平台图片地址的判定移到 contracts（`asset-address.ts`），`IMAGE()` 的限制与服务端的图片规则共用。
- **相对地址解析用的占位源** `https://relative-link.invalid` 随改写器进编辑器的产物，登记在门禁 `artifacts` 的 `allowedAddresses`（只用来解析与比较来源，不发请求）。

## M3-P4 的补充

- **销毁之后不抛错的语言服务**（main `f755729`，P3 合并之后 CI 的修复）：sheets-formula 的 `TriggerCalculationController` 在一轮计算开始时起 1 秒的进度计时器、销毁时不清，到点调语言服务的 `t()`；SDK 的 `LocaleService` 销毁时清空语言包、之后 `t()` 一律抛错。阅读与编辑之间一律重建，旧的编辑器在这 1 秒里销毁时，到点就是一条没接住的页面异常（打开含公式的表格马上点"编辑"）。`new Univer({ override })` 换上子类 `DisposalSafeLocaleService`：销毁之后（含销毁的过程中）`t()` 交回键本身，销毁之前的行为完全不变；不依赖计时器的时长、不延迟销毁、不接管 `window` 的错误事件。登记 `disposalSafeLocaleOverride`（依赖的三条 SDK 行为与 1.0.1 的证据在 `registry.ts`），lint 的受限符号加 `LocaleService`；回归：`edit-mode.spec.ts` 的"阅读时一轮计算刚开始就点'编辑'"（修之前三个浏览器各 5 次全部失败）。同一次审计找到的、不经语言服务的晚到回调与泄漏登记 DEF-056–058，上游草稿随 P4 收尾。
- **资源守卫**（打开自检，P4 设计 §3.11）：`new Univer({ override })` 以 `useFactory`（`deps: [ILogService]`）换上 `ResourceManagerService` 的子类，只覆盖 `registerPluginResource`，显式委托地包装 `parseJson`、`onLoad`（只观察、原样抛出与返回，剩余参数原样传——sheets-drawing 的 `toJson` 有第二个参数），记下 `parse-threw`（只算非空的输入）、`parse-swallowed`、`load-threw` 与异常的构造器名（不记 message），另给出表格 hook 的名字与逐个 hook 的 `toJson`。资源管理服务在注入器创建时就被资源加载服务取走，这是唯一的注入点。登记 `createResourceLoadGuard`（七条依赖的约定与 1.0.1 的证据在 `registry.ts`）；lint 的受限符号加 `ILogService`、`IResourceHook`、`IResourceManagerService`、`ResourceManagerService`。判定在 `profile/open-check.ts`（不依赖 Univer）；`SheetEditor.openCheck` 在 `createSheetEditor` 返回时就定（`createWorkbook()` 刚返回时与就绪之后两次核对合起来）。适配层只报告，能不能编辑由编辑器页决定（ADR-015 不变）；只有资源守卫没有生效（SDK 改了创建方式）时按"编辑器加载失败"。
- **测试构建的档案故障开关**（`editor/testing/profile-fault.ts`）：地址参数 `profileFault=<组>`（可以带好几个）不注册指定的插件组，组名 `core`、`numfmt`、`formula`、`drawing`、`cf`、`filter`、`hyperlink`、`dv`、`find-replace`、`note`、`sort`，认不出的组名让编辑器加载失败；只给 US-M3-15 的"档案不全"用例（`@test-build`）。门禁 `artifacts` 按来源认出、生产构建里没有。探针加 `openCheck`。
- **测试构建的交接日志**（M3-P5 S8，`editor/testing/handover-log.ts`）：`window.__nerveHandoverLog` 记下交接的各步与时刻（事件类型在 `features/sheet-editor/handover-trace.ts`），真实 Safari 的两个标签页复核与 E2E 用；不引用任何模块（`SELFTEST_SHARED_FILES`），组装处只在测试构建里动态引入，门禁按来源、分块名与关键字认出。
- **测试构建的模块没引入成**（M3-P5 收尾 E1）：编辑器里测试构建的模块（档案故障、公式模式、探针）经 `sheet-editor.ts` 的 `importTesting` 引入，没引入成（多半是整页跳转取消了加载）按编辑器建不起来处理，`SheetEditorLoadError` 的原因 `testing-module-failed`；页面在开始离开之后不上报编辑器的加载失败（`features/sheet-editor/start.tsx` 的 `loadFailureReporter`）。
- **主线程公式模式**（M3-P4 S1，测试构建的地址参数 `formula=main`）：档案按 `FormulaExecution` 组合——生产用公式 Worker；主线程是同一份档案的变体（不注册 RPC、三处 `notExecuteFormula` 为假、`UniverFormulaEnginePlugin({ intervalCount: 20 })`，M4 的退路），档案标识不变；测试构建的开关在 `editor/testing/formula-mode.ts`，门禁 `artifacts` 按来源认出。S1 核实的内部行为：主线程模式下实例在一轮计算中被销毁时，运行时把停止标记复位、旧循环在让出点之后接着跑，语法树退成 `#NAME?` 节点写进 engine-formula 模块级的语法树缓存（页内所有实例共用，键含 unitId），重建之后的编辑器命中它；规避（P4 S5，`editor/formula-round-stop.ts`）：主线程模式下销毁之前，有一轮在算就先执行停止的 mutation（`onlyLocal`）、等这一轮结束的通知再销毁，时限 30 秒、到时限照样销毁并报页面错误；`SheetEditor.dispose` 因此交回 Promise，编辑器槽位在新建之前等上一次销毁完。`FORMULA_PROTOCOL` 的登记补上约定"停止标记只在让出点检查、销毁时被复位、Worker 模式不需要"与 1.0.1 的证据。Worker 模式不受影响。M4 把主线程模式变成生产的退路时必须保留这条规避。
- **捕获时机的接线**（M3-P4 S4）：`SheetEditor` 加公式进度（`onFormulaProgress`）、组合输入（`composing`、`onCompositionChange`——只认 DOM 事件，在 document 的捕获阶段、页头以外，不认 SDK 的 DOM 标记，批注的输入框也盖得到）与面板的防抖（`settlePanels`，登记 `PANEL_DEBOUNCES`：批注浮层 300 ms、数据验证详情面板 1 秒，两者卸载时都不清、不 flush；M3 合并前评审 CX4 起另交出"防抖中"的状态与开始、到点的通知，并进 `uncommittedInput`，`settlePanels` 等调用这一刻的到点、只给捕获之前的等待用）。进入编辑时带"公式待更新"的文档以公开配置 `UniverSheetsFormulaPlugin({ initialFormulaComputing: CalculationMode.FORCED })` 创建（白名单加 `CalculationMode`）；收齐的跟踪器加兜底：没看到带 `forceCalculation === true` 的触发命令之前不算收齐（`FORMULA_PROTOCOL.forceCalculationParam`，`FormulaProgress.awaitingForcedRound`）。**DEF-020 的结论**：变更检测、公式收齐与捕获时机不按 `trigger` 区分来源——变更检测只看类型、执行选项、`unitId` 与排除名单；收齐判断调用 SDK 的 `shouldTrigger` 时读的是同一个 params 对象，`trigger` 被串改不会让两边不一致；回归在 `change-classifier`、`formula-settle-tracker`、`calculation-trigger` 的单元测试。测试构建的自动保存控制在 `editor/testing/autosave-control.ts`（`window.__nerveAutosaveControl`），门禁按来源认出。
- **编辑器适配层引用的 contracts 模块不能带 zod 的结构**：适配层引用带 zod 结构的模块时，构建把 zod 与 contracts 的几个模块拆进一个新的共享分块，它在 `zod-jitless` 之前执行，三个浏览器的编辑器页都出现一条 eval 的 CSP 违规。打开自检的失败种类与写法因此放在不引用 zod 的 `open-check-failures.ts`，请求体的结构（`open-check.ts`）只给服务端。

## M4-P5 S1 的补充：公式执行模式与 Worker 故障事实（2026-10-16）

`createSheetEditor` 接受显式 `formulaMode: 'worker' | 'main-thread'`，不给时生产仍默认 Worker。显式选择优先于测试构建的查询参数，生产不会载入测试模式开关。主线程沿用同一档案、相同 IMAGE 限制与内存存储覆盖；计算中先停下再销毁的 30 秒规避不变。

返回的 `SheetEditor` 增加 `formulaMode`、`workerFailure()` 与 `onWorkerFailure(listener)`。后两者是首错 getter 和不回放的通知；调用方先订阅、再读 getter，避免漏掉接线前的故障。`FormulaWorkerError` 是既有 `SheetEditorLoadError` 的子类，只新增有限 `failure` 分类；构造抛错、握手前后 error/messageerror、Worker IMAGE 安装失败及 20 秒握手超时可区分，浏览器不能证明的加载/脚本原因不再细分。主线程 IMAGE 与渲染失败保留原普通错误。

`worker-image-policy.ts` 的监听活到实例销毁，首错之后的回报不能覆盖结果；握手成功不代表整个编辑器已渲染，挂载等待同时观察运行期错误，不能将这段间隙的 Worker 故障误报成渲染超时。所有退出都清理启动期限与监听；捕获调用方看到的公式收齐状态在 Worker 失败后为 false，公式进度订阅也会获知变化。只接住自身 Worker 的错误事件，不添加全局异常忽略。

此处是 P5 的基础接口；保存入口由下面的 S2 接线，页面重建、页头与诊断仍在后续 Step。S1 本身不宣称自动退化已完成，不修改保存协议或重新申请编辑权。

## M4-P5 S2 的补充：替换实例时保留保存会话（2026-10-16）

`features/sheet-editor/saving-editor.ts` 只拥有保存层订阅，不拥有 SDK。`EditingSession.startSaving` 创建稳定入口，原保存协调器、自动保存与本机保存视图始终引用它；替换具体实例不重建草稿、锁或租约。旧实例的逻辑修改序号在重新绑定时保留，新实例后续修改按偏移继续计数，不用公式计算伪造用户修改。

输入全部落入模型后才允许冻结：无组字、无打开的单元格编辑器、无未提交输入。捕获成功才释放旧实例订阅；冻结期间读固定快照，公式未收齐，排队保存不能读取已销毁模型。旧回调由绑定代次隔离，旧公式等待结束时重看当前实例状态；SDK 的创建、销毁和打开自检仍由页面与槽位负责。

`Autosave.captureForFormulaRecovery()` 沿原同步捕获路径登记 `formulasPending: true`，可在挂起调度时调用。`SaveCoordinator.noteFormulaRecovery(ref)` 使用原 WorkingDraft 的 sessionId/serial 建立确认边界：只有同会话、更晚 serial、公式已收齐的捕获获确认或通过原摘要去重，才能清掉待更新状态；旧 ACK、未知请求重放与认领都不能清它。最近边界在确认后保留，重复或更早登记也不会重新标脏。无新增持久序号、请求字段或正文来源。

`EditingSession.captureEditor/freezeEditor/replaceEditor` 供 S3 使用。冻结捕获失败时回到旧源；失去原租约、本机锁或本人会话后拒绝接纳新实例。停止自动捕获后仍可读取冻结正文，结束保存后才释放绑定；来源转交的原所有权规则不变。这一步尚未使页面自动重建，不能当作整个 US-M4-13 的验收。

## M4-P5 S3 的补充：页面组织公式恢复（2026-10-16）

`formula-fallback` 包装原创建工厂，只有结构化 Worker 故障才选择本页主线程偏好并以同一内容重试一次，后续打开保持强制重算。`formula-recovery` 只组织输入等待、冻结、槽位替换、自检和资格检查，不申请编辑权，不创建第二份草稿。槽位新增按待接纳实例身份比对的 discard，迟到结果不得清空后来任务。

自动保存分别登记已有输入准备与 HTTP；恢复先等待前者，避免旧提交 await 后读到新实例面板，不等待网络。组合输入结束后才挂完整屏障，提交单元格、等待面板各自结束后都复核资格。冻结之后失败继续保留完整正文；新实例通过自检、原页面代次/账户/协调器/调度/租约/本机锁检查后，才在同步段绑定并接纳。

保存、退出、交出、接管、刷新及确认后的续行按恢复状态受控；实际标签页回应原 busy 消息，不增加协议状态。失权通过稳定 captureEditor 取正文，换人、pagehide 和销毁优先。初次主线程退路进入编辑时登记公式补存，零用户修改也能清掉待更新标记；旧请求和 ACK 沿 S2 规则收尾。S4 继续页头和诊断接线，S5 验证真实浏览器与生产快照，S3 的单元与构建结果不能代替 A18。

## M4-P5 S4 的补充：恢复说明与有限诊断（2026-10-17）

沿原 `POST /documents/:id/open-check-failures` 兼容旧报告，新增严格的 `kind: formula-worker` 变体。只有 S1 七种 failure、revision/access/trigger 与四项页面构建/格式元数据；不接收正文、公式、资源内容、Worker URL 或异常原文。Worker 枚举放在 contracts 的无 Zod 事实模块，适配层继续导出同一类型；浏览器构建器不引入 schema 的求值。

服务端先按原只读事务校验可读权限，再与资源自检共用去重和每账户 10 分钟 20 条配额，保持 10,000 键上限。日志 event 为 `formula-worker-failed`，只说页面尝试改用主线程，不宣称已恢复或禁止编辑；旧 event 与旧请求体兼容。不落库、不记审计，后台请求仍受会话、CSRF、Origin 与体积限制。

页面本轮创建显式携带 revision/access/trigger，避免刷新时从旧 shown 误取修订。首错先锁存上报标记，再发一次后台请求，不因网络错误重试或改变恢复流程。运行期与恢复后资源自检分别报告，新增 `formula-recovery` 起因；后者仍阻止不完整模型进入保存。

页头单独说明等待输入、重建、暂停、失败和主线程成功。失败时同一页面有明确重试，当前会话、模式与保存终态限制动作；重建本身不要求联网。公式、云端保存、本机保存的读屏事实独立记忆。按钮、既有接管/放弃本机修改确认框按 S3 恢复状态保护，取消和会话/失权出口保持可用。此步通过单元/相关集成与原构建门槛，真实浏览器、生产快照和性能仍由 S5 验收。

## M4-P4 的补充：SDK 偏好按编辑器实例留在内存（2026-10-14）

`editor/internal-api/memory-local-storage.ts` 实现锁定 SDK 的 `ILocalStorageService` 全部异步接口，每个注入器独立 Map，读、写和遍历克隆值；销毁清空，迟到写入不能复活数据。内部 API 登记、统一出口及 lint 限制同时更新，平台功能不引用 SDK。

覆盖必须传给实际注册服务的 `UniverUIPlugin` 的 `override` 配置。核心 `Univer` 的 override 只替换该层声明的依赖，把这个 token 放在那里不会替换 UI 服务。实际 Render/UI 档案测试核对阅读/编辑实例隔离，真实浏览器通过数字格式界面核对当前实例偏好、重建后不继承、旧库/键不再新增。

SDK 模块加载仍会打开模块私有的 `UniverLocalStorage/kv`（v1）连接，`Univer.dispose()` 不能关闭它，因此不能承诺数据库永不出现或保留编辑器时可立即删库。本项目不修改 SDK、不拦截全局 IndexedDB；旧库删除 blocked/超时交回 pending，提示关闭本站编辑器后重试。此空库不承载本项目新写的偏好，也不改变发件箱加密/清理规则。产物门禁继续保证平台和公式 Worker 不因这个实现引入 UI 依赖，原资源预算不扩大。

## M4-P5 S5 的补充：Worker 让出间隔（2026-10-17）

公式 Worker 的 `UniverFormulaEnginePlugin` 显式使用 `intervalCount: 20`，主线程既有 20 保持。独立串行实测在同一 1,020 重型公式样本上比较原默认 500 与 20/50/100，每候选每浏览器 10 轮，共 120 轮；逐轮核对实际进度间隔、计算中 STOP、被停轮无结果和重算正确性。20 的整轮计算中位数相对原默认增加约 0.8%–4.4%，三个浏览器所观察的 stop 最大值分别从 1823.0/1826.8/799.0 ms 降至 13.3/14.6/12.0 ms。选择 20 的依据是停止响应与整轮成本，不是最快单轮。

这些数值只描述本机和该样本；停止计时从第一条实际计算进度后发命令到结束通知，包含消息往返，不代表单个长公式、依赖构建或任意停止时点的上界。完整分布、环境、源码/产物散列和复现入口见 [P5-S5 自审记录](../v0.1/M4-本地优先与离线恢复/reviews/P5-S5-自审记录.md)。

DEF-072 在原间隔 500 与最终间隔 20 分别做计时器 off/on 对照，每种 12 次真实冷热打开。按既有 500 ms 停顿口径，分别从 10/12、7/12 降为 0/12、0/12；每次缓存前提成立。最终采用公式 Worker 入口的 100 ms 空计时器，随 Worker 终止而结束；不修改 SDK、不增加页面消息或持久化状态。这个代价是 Worker 存活期间增加计时唤醒，以避免空闲后首次增量额外约一秒的等待。最终组合另跑三个浏览器各 10 轮，stop 最大值为 15.9/13.2/12.0 ms；整轮中位数为 4134.6/4209.5/1962.0 ms，比早先默认批次高约 8.4%/11.4%/16.3%。这不是同时期交替对照，不能把差值全归因于计时器；上文 0.8%–4.4% 仅属于间隔实验，不能概括最终组合。采用结论接受本次观察到的计算成本，不承诺所有工作簿吞吐或电量收益。

真实 Safari 27.0 的间隔 20 off/on 各三个页面（Worker 冷/热及主线程对照）均通过。Worker 首次额外时长 off=-2/+6 ms、on=+12/-3 ms，本轮未复现基线停顿，结论限于实际浏览器回归；因果改善来自上述两套 WebKit 对照，不将少量 Safari 样本描述成保证。

## M4-P5 S6 的补充：排队恢复前复核组字（2026-10-17）

独立审查 I1 证明：上一轮 `compositionend` 到恢复宏任务之间可能开始下一轮组字。恢复必须在实际任务开始、挂完整输入屏障之前再次读取组字状态；仍在组字就回到原有等待与订阅流程，不提交、捕获或销毁。否则窗口捕获屏障可能吞掉下一轮结束事件，导致冻结失败。此检查不改变保存资源身份，也不引入额外定时器或队列。连续两次重新组字的控制器反例及真实 DOM 屏障反例均已 RED→GREEN，相关 3,166 单元和三个浏览器 21 项回归通过；整 Phase 门禁仍在 S6 验收。

## M4-P5 最终验收（2026-10-17，P6 补录）

上述实现及 I1 修复已随 main `aad47e8d` 验收，本机默认完整门禁、完整生产容器及同 SHA 六项 CI 原件全部通过，DEF-072 已关闭。有限故障契约、Safari 基线未复现、性能样本范围和未覆盖所有原生输入法的限制不变，详见 [P5 交接单](../v0.1/M4-本地优先与离线恢复/handoffs/P5-交接单.md)。

## M5-P2 S3 的补充：图片来源、命令预演和只读名称

IMAGE 包装通过公开 `BaseFunction.calculateAst` 接收实际 AST；`BaseAstNode` 类型和字面量来源识别只经 Worker 安全的 `internal-api/index.ts` 出口。固定节点种类、首参位置及展开前证明标记集中在 `image-formula-source.ts`，实际 Lexer/Parser/Interpreter、定义名称和缓存回归约束它们。新增 SDK 标记及移除条件见 [ADR-022](ADR-022-图片实例与SDK修复.md)。

图片命令协议、两份 drawing 服务的纯 JSON1 预演、目标工作表/单元格读取、结构操作及整条历史预检集中在 `image-commands`、`image-json`、`image-cells`、`image-structure`，经 `ui.ts` 暴露窄的检查能力。输入清洗与命令订阅留在图片/档案层，不向页面导出服务。登记表同时覆盖这些传递依赖，Worker 出口仍不得触达 UI 包。

普通高层写入在生成历史前归一，底层 mutation 只作接受/拒绝。Undo/Redo 的 Facade 通用事件不会触发，必须订阅专属 BeforeUndo/BeforeRedo，在首条 mutation 前检查整条记录；不能等部分执行之后再拒绝。JSON1 仅允许基础操作及已证明为纯的 text-unicode/number 子类型；TextX 原地修改行为不得进入预演。单元格检查仅访问本次目标、命名样式与图片载体，不为每次键入捕获整份快照。

旧坏图片清理在 `image-cleanup.ts` 内绑定当前 workbook、权限、对象版本和一次性确认票据；取消、过期、失败不改数据或清史。成功后仅清该 workbook 的撤销历史，并要求正式入口明确告知不可撤销。分组坏图不在该清理能力范围内。S3 仅建立能力，不开放清理或图片输入入口。

`SheetEditor.sheetName(id)` 是不捕获、不选区、不写模型的只读名称查询，经 EditMode/EditorPage 使用当前实例；销毁、重建、未知工作表及 SDK 非字符串名称返回 undefined。页面共用图片错误格式化器，用后端有界结构位置和本地名称给出说明，SDK 对象与服务端任意内容均不透出。保存、副本及原日志协议保持。


## M5-P3 S2 的补充：正式链接输入与导航

链接使用既有 contracts `canonicalLink`，不新增协议猜测或地址验证请求。适配层在 SDK 表单、四个明确写命令及点击导航三个边界应用同一规则；普通自动识别、粘贴和公式结果继续走既有单元格清洗。四命令标识集中在 `internal-api/link-input.ts`、经 `ui.ts` 导出并登记；拒绝通知使用公开 `FUniver.showMessage`，只显示固定文案，不透出用户地址。

固定 `@univerjs/sheets-hyper-link-ui@1.0.1` 的发布 ES/CJS/声明增加可选 `urlHandler.normalizeUrl`，由 `pnpm patch` 管理，来源、散列与覆盖路径见 `patches/univer-links.json`。桌面/移动表单和纯文本粘贴读取实例配置；resolver 在原协议白名单前规范化，无配置时保持 SDK 原行为。原 `isSafeUrl` 可接受相对路径，但只检查解析后的协议，不能代替平台对凭据、控制字符和协议相对地址的约束。内部工作表/区域/定义名称导航保留 SDK 实现。

首个 Facade 入口监听保持最先安装；只有明确输入策略已安装且实例为 edit 才放行七个链接入口。read 实例仍拦快捷键与写入口，独立只读防火墙继续保护底层修改。销毁时关闭 readiness 并移除策略监听，重建重新安装。合法明确写入只规范地址，保留显示文本；非法输入在 SDK 修改文本、模型和历史之前取消。

固定 SDK 原 Ctrl/Cmd+K 排除活动单元格编辑；`internal-api/link-shortcut.ts` 在 Ready 后用本实例 `IShortcutService` 补原工具栏命令，要求可编辑、策略就绪、正常单元格文档、非折叠选区、非公式栏、非组字和真实输入归属。隐藏输入不属于 `editorDOM`，以正常文档的 `DocSelectionRenderService.isFocusing` 和事件目标等于 activeElement 核对实例。销毁时移除绑定，原 SDK 谓词和全局监听不变。SDK 升级若公开支持此场景，先通过实例/只读/组字/销毁反例和富文本真实 UI，再删除本适配及登记。

实际富文本表单 autofocus 引起 Docs `_setEditing(false)`，文本/矩形数组引用和 segment 均不变；原 hyperlink listener 会立即关表单。同包 ES/CJS 补丁只给桌面/移动两个 popup 订阅增加上述身份与数组引用去重，真正换区、清空、上下文变化和销毁仍生效。订阅沿原 `disposeWithMe` 管理，不改全局 Docs、不延时重开。14 项真实发布 controller 对照覆盖桌面/移动，三浏览器真实故事核对桌面整段与子串、历史和重开；移动单元覆盖不冒称移动 UI 验收。上游修复相同焦点通知问题后，须经过这些对照才删除此段补丁；它与 URL normalizer 有独立删除条件。

S6 真实 UI 复现了另一处生命周期缺陷：查看菜单先出现，再进入单元格编辑，其普通取消命令仍可能覆盖尚未提交的正文。用户批准后，同包 ES/CJS 的桌面/移动控制器在编辑开始时立即移除查看菜单，并阻止排队的工作表事件操作正文菜单；编辑状态结束或清空时取消旧 Docs 订阅与菜单。编辑仍可见但文档、工作表、行或列变化时，撤掉旧所属单元格的正文菜单，并经原 `endEditing` 关闭旧正文表单；保留同一单元格通知、普通表单及范围选择器的 keepVisible 语义。不主动提交正文、不改写命令类型、不增加持久化字段。真实发布类的生命周期与原焦点回归合计 45 项通过；正式 UI 分别检查未提交前后文、rich 命令、历史和保存后客户端重建。Linux/ARM64 原三故事及当前 full05 默认完整门禁、container03 生产容器已通过，最终合并 SHA 的 CI 仍待执行。移动端只验证实际类，未声称移动 UI 验收。上游修复后，须通过这些反例、三浏览器故事及原只读/导航回归才能移除此段补丁。

M5-P4 S6 的受控真实 manager 回归进一步证明：同格正文更新及撤销重做后，旧 hover 缓存仍可重放为 editing 菜单；这不补齐原 Linux CI 的具体输入时序。同包 ES/CJS 增加不导出的 `resolveCurrentEditingHyperLink`，仅在桌面延后 hover、移动 click 和原编辑状态通知处复核当前真实 normal Docs body。segment 只接受 undefined/空串；候选与当前同 ID 范围须都是 HYPERLINK，且 start/end、URL、有效 `tooltip ?? _xlsxHyperlinkTooltip` 相同，合格返回当前模型对象。既有 editing 菜单在相同边界也复核并强制退役，避免同 ID 去重保留旧值；不触碰 viewing、普通表单及 keepVisible，不新建正文订阅、DI 或公开 API，原声明保持。

`link-popup-cache-replay.test.ts` 只在真实 DocEventManager 的私有发布口受控投递真实正文对象，其他部分使用实际 controller/service、Doc/Workbook/Undo/Redo；不作为产品内部 API 导出。`link-popup-lifecycle.test.ts` 接真实 DocumentDataModel 并覆盖两端 body/segment/ID/语义换代及 canDispose=false。阶段 A/B 最终两文件 97 项、既有链接共六文件 139 项对应输入通过，web 类型/pins/lint 通过；当前 SDK 重建后的原 WebKit 三故事均首过，实际资源收尾；独立规格与质量审查通过，C/I/M 为 0/0/1，既有输出提示单列维护。移除此身份段补丁须上游同时保证当前 body 身份、有效首次重放/等价克隆和旧菜单退役，并通过本组反例、原正式浏览器故事及权限/未提交正文保护；旧 URL normalizer、焦点和 owner 各段删除条件仍各自成立。详见[本次复核](../v0.1/M5-表格能力与资源/reviews/P4-S6-链接缓存身份复核.md)。

2026-10-31 整体复核补充：真实 DocEventManager 在同 ID/start 的 URL/end/有效 tooltip 换代时截断新 hover，导致消费者拒绝旧值后无法恢复；受控真实链四类反例成立，不作为原 Linux CI 时序证明。docs-ui 1.0.1 累计 ES/CJS 现在在发布时取得语义 key，保留原 ID/segment/page/start 并比较范围类型及链接 end/URL/有效 tooltip；等价事件仍去重，原地更新不因旧对象引用变动而漏报。直接指针订阅仅在空→非空时记住原 cursor，连续命中后离开仍正确恢复。没有 dirty 清空、额外订阅/等待、公开 API 或声明变化；241 份声明及原 native-focus 补丁保持，摘要继续登记在 `patches/univer-native-focus.json`。新旧链接与原生焦点七文件 157 项通过，最终机制文件 17 项及静态检查通过；新 SDK 的原正式浏览器/完整门禁及独审仍由 root 接续，不借用旧输入通过。移除此生产者补丁须同 ID 真实链、等价去重、首次重放、cursor 和现有身份/未提交正文保护共同通过，详见[整体审查补正复核](../v0.1/M5-表格能力与资源/reviews/P4-S6-整体审查接口补正复核.md)。

外部导航只在明确点击时执行 `window.open(href, '_blank', 'noopener,noreferrer')`，回调再次检查地址，不接收内部锚点。配置、输入、保存和重开均不得引起外站预取。SDK 升级若提供相同的公开实例级规范化接点，先通过 resolver 默认行为、真实表单、富文本、只读、历史和导航回归，再删除补丁及登记；不能仅因版本变化移除。

## M5-P3 S3 的补充：数据验证异步工作的归属

固定 `sheets-data-validation@1.0.1` 的服务在插件内部直接注册，没有稳定替换配置；通过 `pnpm patch` 修改实际服务与模型，ES/CJS/声明同步，原件、安装产物与补丁散列见 `patches/univer-data-validation.json`。平台不复制插件或接管全局异常。公开四类校验方法及有效/无效语义保持，模型原三参数调用兼容新增的可选第四参数失败回调。

脏区在发出时捕获原 Workbook/Worksheet，合批和执行时都按对象身份复核；仅按 id 存在不足以隔离同 id 重建。初始缓冲在 Rendered 之后退订，避免持续持有后续脏区与已退役的对象。非当前表的 idle 句柄由服务管理，工作簿或服务退役时取消；已取消但迟到的回调仍先核对原归属。

已开始的模型计算登记取消回调，模型销毁、工作簿销毁及工作表移除命令结束本次等待；迟到结果不写缓存或发状态事件。模型按 Worksheet 的弱引用和单元格矩阵索引待办，在真实 dirtyRanges$ 发出时立即取消覆盖区域的旧任务，不等 20 ms 合批或下次计算。完成后移除对应任务；成功和失败清理还复核本格任务身份，旧值不能覆盖新 INVALID、清掉新 VALIDATING 或复活已删除规则的状态，邻格计算不受影响。

服务自身销毁终结其等待；单独销毁该服务时，仍活跃的共享模型继续维护原表缓存，不能将其等同于完整实例退役。范围/工作表方法在 await 后再次核对对象身份，再读取合并结果或取得缓存。正常取消使用内部 `DataValidationCancelledError`，不伪造 VALID；后台调度只吸收该类取消。真实计算异常传回调用方；若等待已取消，或原三参数模型调用没有失败回调，明确报告原错误一次，不因退役而改成取消。当前计算失败清除自己的 VALIDATING 状态，保留重试能力。

修复不取消底层公式引擎的共享计算；它切断退役任务的等待与结果发布。工作表单独删除会取消模型任务，已有 idle 句柄由身份检查阻止执行，在 idle 触发、工作簿或服务退役时回收。上游提供相同的调度清理、格级失效、模型失败通道和续体身份检查后，须先通过实际发布类的销毁/同 id/同格新旧值/合并区域/失败重试及迟到真实拒绝对照，以及真实页面初始与后续脏区、打开自检失败、阅读/编辑重建，才移除此补丁与登记。

DEF-057 的两条 Ready 路径分别记录：drawing 已在 P2 修复；formula 的首次建表前直接调用反例仍存在，但当前默认 Worker/主线程产品场景须按真实页面证据分类，不以该内部调用证明平台可达性。本 Step 不为未证实的默认路径修改公式引擎。

## M5-P3 S4 的补充：数据验证面板与范围高亮

UR-033 的固定包详情组件把一个尾调用防抖改成按实际输入顺序保留字段增量的有序待办，仅相邻同类编辑合并 1000 ms，不能跨范围操作合并前后两次设置。三个原 handler 已核实同步，flush 使用原 `syncExecuteCommand` 保留校验、权限和撤销。类型切换、确认、删除前提交；被拒绝时保留输入和详情，允许重试，真实异常继续可观察。

新类型可能因空公式尚不能生效：内部待办携带其类型设置草稿，只有执行时模型仍为旧类型才使用，其他情况与当前模型合并字段；在调用原命令前剥离草稿。范围/选项提交后仍保留尚未生效的类型，Undo/Redo 则以实际历史为准。最终矩阵揭示该本地遗漏后补五项反例和两项有效变异；实际组件与相关 SDK 回归共 81 项通过。

审查发现范围历史只更新草稿而没有更新编辑器正文，且范围命令平移 custom 公式后旧完整 setting 会覆盖结果。修正后历史完成即同步草稿并重建范围正文，不再留下 SDK 详情内 20 ms 的旧输入窗口；宿主原有捕获等待保持。Setting 只携带用户实际改动的字段，执行时合入当时模型；完整批次成功后同步草稿，必要时重建公式编辑器。实际公式平移只由 SDK 原命令完成，普通 bound 公式保持原语义。失败项和后续项保持顺序等待明确重试。

侧边栏 `open$` 变为 false 时同步提交，组件清理也提交仍归属原 Workbook/Worksheet 的待办。DOM 已隐藏不等于组件已卸载，不能只靠卸载清理。原工作簿或工作表退役时取消，不能向同 id 新对象提交；规则删除、本工作簿撤销/重做前取消旧待办，其他编辑器的历史不受影响。监听随组件释放。

UR-036 的范围高亮 effect 可能持有旧 sequenceNodes，却重写编辑器当前文本。`sheets-formula-ui` 改为执行时配对读取当前文本与解析结果，再调用原高亮；不新增解析器或输入层。数据验证详情在排队前和确认时用 SDK `isValidRange` 加目标工作表边界验证实际范围，保留整行/整列语义，无效输入不删除原规则。

两个包均固定 1.0.1，ES/CJS 由 pnpm patch 管理，无新增公开导出、声明或持久化字段；散列分别在 `patches/univer-data-validation-ui.json`、`patches/univer-range-highlight.json`。平台仍通过 `panel-debounce-watch` 的原窗口和单一捕获路径保存，批注原有 300 ms 等待保持。

S4 内容矩阵又发现 UR-037：`focusFormulaEditor` 先切换焦点再读选区，blur 会把尚未更新的渲染光标覆盖到刚输入后的逻辑光标，出现 `new-text`→`ew-textn`。同一 `sheets-formula-ui` 补丁在焦点切换前保存逻辑选区，之后沿原规则恢复；显式光标位置、拖选和空选区语义保持。Task 2 三浏览器兼容 21、公开 running 21 项通过；恢复原函数后两个入口在服务器内容断言失败。最终 S4 能力矩阵与相关回归见下文。

回归包括实际 SDK 组件/模型/命令、同种合并、跨种保留、关闭/退役、撤销、失败重试、范围边界，以及真实页面连续输入、列表类型、无效修正、关闭、删除历史。上游版本须通过同一组回归与三浏览器公开流程，确认上述边界后才移除补丁；UR-033/036 均未发送上游。S4 最终工程、三浏览器能力兼容 105/公开 running 99/相关兼容 291/相关 running 45/面板自动保存 18 项及单轮审查修正完成，原件绑定于 `final03-resumed-evidence.json`；P3 整体交付待 S6。

## M5-P3 S4 的补充：公式规则的计算完成与提交

完整自定义规则输入故事发现 S3 本地补丁的回归：公式结果通知也使用 dirtyRanges$，但它代表待等结果到达，不能一律按改值取消。本项不归因于上游原包。缓存事件增加可选 isFormulaResult，仅实际两个公式结果消费者设置；输入、规则和生命周期失效仍取消。模型保留同格等待者并标记计算代次；结果完成前若有更新，重新读取当前公式缓存，旧结论不发布。并发 validatorCell 等待同一次任务的最终状态，渲染查询仍同步返回 VALIDATING。真实错误继续传递，失败可重试；完成、取消、异常都释放新增等待者。

该修改仍在 `sheets-data-validation@1.0.1` 补丁内，新增缓存事件声明，未增加持久化字段或改变底层共享公式计算。实际 SDK 新 8 项与原生命周期 39 项通过；面板经审查及类型草稿补证增至 34 项（合计 81 项）；去掉代次复核、提前返回 VALIDATING 的两项变异均失败，恢复后全绿。原生 CJS 七项和新增未定义符号检查通过。独立审查修正与最终三浏览器验证完成。

UR-038 则是固定条件格式 UI 的旧错误状态：FormulaEditor 初始验证抑制期间，正确文本已更新但显示错误仍旧，beforeSubmit 因此拒绝。窄补丁让最终确认只依据当前文本的原有等号/非空/括号判定；非法输入仍拒绝，合法时清掉消息。`patches/univer-conditional-formatting-ui.json` 登记 ES/CJS。上游在同样的快速修正、错误拒绝、历史/实际绘制/重开回归通过后移除；未发送报告。

## M5-P3 S5 的补充：恢复原生输入光标

UR-039 的正式公式故事发现重命名工作表后首次文字无效：normal editor 虽已聚焦，原生 DOM Selection 仍在旧改名控件父节点。浏览器发出未取消的 beforeinput，但没有 input；SDK 没收到文字，云端保存和公式计算均发生在此后。原 `DocSelectionRenderService.focus` 对已聚焦元素只重复调用 focus，不重建原生选区。

固定 docs-ui 1.0.1 的 ES/CJS 在该入口恢复原生收字位置，仅限输入框仍实际聚焦、非 IME、且选区缺失或任一端点在框外。使用 input.ownerDocument，保留有效选区及方向、输入法草稿、焦点回调转移到其他控件。SDK 逻辑选区、正文、权限和保存通道不改，内部方法没有新增宿主接线。补丁与散列登记在 `patches/univer-native-focus.json`。

实际 SDK 单元 4 项有效 RED 后 7 项 GREEN；移除诊断后的 Chromium 六类公式整链及原有两条焦点历史通过。S5 最终三浏览器、相关保存/恢复/自检和独立审查状态见 S5 复核。上游通过相同原速输入反例、选区/IME/焦点转移边界和相关浏览器回归后方可移除补丁；未向上游发送。

## M5-P3 S5 的补充：表名全选任务的归属

UR-040 由三浏览器最终回归揭示：keepTextSelected 延后无条件全选，可能在用户原速输入“源数据”的中途重新选择已经键入的前缀，使结果成为“数据”或“据”。输入后一次读取捕获了丢前缀事实，原始失败快照也表明回车前内容已经不对；只等 DOM 聚焦不足以解决。

固定 sheets-ui 1.0.1 的同一函数保留异步初始全选，记录初始正文及 ownerDocument，并短暂监听后续键盘、beforeinput/input、compositionstart、pointerdown 和 focusout。回调先清理监听；有交互、正文改变、脱离页面、可编辑状态结束或所属 document 改变时退出。没有交互时仍正常全选；不新增公开符号、模型状态、权限或宿主输入实现。ES/CJS 对称补丁与原始/安装/patch 摘要在 `patches/univer-sheet-name-selection.json`。

该内部函数未公开导出，单元测试以 `?raw` 读取两份固定发布包，核对声明唯一后执行原函数，使用真实 DOM/Selection 和可控计时器。仅这一个测试文件明确登记原文读取及函数求值的逐行 lint 例外，目的为避免复制实现或新增生产测试出口；生产模块、依赖导入及内部 API 门禁保持原约束。既有序列化测试采用相同的限定求值方式。22 项中旧逻辑 20 项有效失败，修正后 22 项及 UR-039 7 项通过；移除交互守卫、正文守卫和所属文档读取的变异分别产生 10/2/2 项预期断言失败，恢复后 29 项通过。

无诊断的原速公式整链及 S4 工作表结构链三浏览器各三轮共 18 项通过；S5 final03 的 11,059 项单元、工程及三浏览器兼容 225/公开 running 21/自检两模式各 12 项全部通过。S5 单轮独立审查先于 UR-040，该新增补丁须由 S6 阶段审查覆盖；完整阶段门禁尚未完成。上游须通过相同反例、正常全选、输入/光标/IME、关闭/销毁/重开和跨 document 边界，以及三浏览器真实链路后，方能移除补丁；未发送上游。

## M5-P4 S6 的补充：列表编辑与搜索的焦点归属

列表非法输入的原 CI 故事曾把 `cyan` 分流到单元格与搜索框；本地被动观察确认搜索 input 的 React `autoFocus` 和零延时 timer 都会与编辑器争夺焦点。旧 SDK 的真实组件链出现 6 个行为反例，原 Chromium 故事的一次被动观察也检出了搜索取焦；这些事实不等同于重现原 CI 的完整失败。WebKit 链接问题另行调查。

固定 `sheets-data-validation-ui@1.0.1` 的 `DataValidationDropdownManagerService` 在 LIST/MULTIPLE_LIST 共用分支传 `autoFocusSearch: param.trigger !== 'editor-bridge'`。`sheets-ui@1.0.1` 的 `IListDropdownProps.autoFocusSearch?: boolean` 经真实 `SheetCellDropdownManagerService` 的 popup、`ListDropDown` 原样传到 `SelectList`，缺省为 true；显式打开及其他未传属性的调用保持自动搜索聚焦。React input 的 `autoFocus` 与延后 `focus()` 共用该策略，effect 依赖 `[showSearchOnDropdown, autoFocusSearch]`；隐藏搜索、切换策略及卸载都清理本实例 timer，包括编号为 0 的句柄。`showSearch` 仍控制搜索框是否显示；联动打开不自动取焦，用户主动进入搜索仍可过滤、选择，单选关闭和多选保留语义保持。

两包 ES/CJS、sheets-ui 声明及正常 pnpm 补丁/锁一致；数据验证的 `trigger?: 'editor-bridge'` 声明已有，无需新增宿主出口。原 UR-033 面板和 UR-040 表名修复全部保留，原始包与实际安装/patch 摘要继续登记在 `patches/univer-data-validation-ui.json`、`patches/univer-sheet-name-selection.json`。`registry.ts` 只补协议说明与回归索引；`EditorContainer`、全局焦点、校验和保存算法不变。

升级或移除本段补丁前，须通过 `data-validation-dropdown-focus.test.tsx` 的真实 manager → popup → 组件链：全过程无搜索 focusin、显式/缺省调用、主动搜索、timer 取消及实例重建；并复验原面板、验证生命周期/公式、原生光标与表名全选回归。原 `capabilities-rules.spec.ts` 下拉故事须在 Chromium、Chrome、WebKit 保留原速键入、拒绝提示、历史和保存重开断言，并让 red/cyan 各自的被动窗口真实开始、封存且零搜索事件；`list-focus-observation.test.ts` 校准 16 条、4 KiB、15,000 ms 上限及失效/异常清理。只有上游提供同等来源策略与生命周期、上述回归及原门禁通过，才移除本段补丁；旧面板与表名补丁各有独立移除条件。2026-10-31 原三浏览器故事已各一例首过，定向结果见[列表焦点复核](../v0.1/M5-表格能力与资源/reviews/P4-S6-列表编辑焦点复核.md)；独立任务审查的规格与质量均 Approved，C/I/M 均为 0；最终阶段门禁仍待，不据局部通过签署 P4 关闭。


## M5-P5 S2 的补充：CSV 整表导入与显示读取

新增集中登记的 `CSV_SHEET_COMMAND`，封装固定 1.0.1 的 `mergeWorksheetSnapshotWithDefault` 与 `InsertSheetCommand`，只从 `internal-api/index.ts` 导出。公开 Facade 的 `insertSheet` 忽略同步命令的返回值，再按索引激活；CSV 需要在命令拒绝时准确报告原表未写入，因此经公开 `FUniver.syncExecuteCommand` 执行这一条整表命令。无需新依赖、SDK 补丁或 UI 包进入公式 Worker。

适配器先从最新 `workbook.save()` 建立完整候选，复用 contracts 中的原快照 UTF-8 字节、JSON 深度与累计元素预算；预检失败不执行命令。显式文本不生成公式，安全普通十进制才标记数字。身份冲突重试有界，名称按现有表去重；成功插入产生一条原撤销记录，激活仅是后续视图操作，激活异常报告原错误但仍返回已插入的表，避免误导用户重复导入。服务端原结构与资源校验仍执行。

导出从最新快照的稀疏内容确定 A1 至末个内容的矩形，格式独占格不扩大范围，先限制行列与矩形容量再分配。显示文字由公开 `getDisplayValues()` 读取；原数值类型只影响 CSV 编码边界的公式保护。禁止在公式未收齐时读取，不暴露公式源、资源或 SDK 对象。真实只读前后逐字节核对保存结果；显示读取不能用来替代正文捕获。

回归为 `editor/csv/sheet-csv.test.ts` 的真实 core、原档案数据插件、格式服务与命令/历史栈，以及原内部 API 注册表和源码清单检查。完整宿主生命周期接线、保存重开和浏览器故事仍按 P5 后续 Step 验收。升级 SDK 时先验证整表命令失败前无写入、一次撤销重做、六类既有资源不变及只读格式化无正文变更，再考虑替换此封装。


S2 独审 I1 发现：固定 SDK 的数组公式只把锚点写入原 `cellData`，溢出结果由 `SetArrayFormulaDataMutation` 写到 `FormulaDataModel`，随后 `ArrayFormulaCellInterceptorController` 提供显示值。公开 Facade 没有对应的稀疏结果枚举；`getDataRange()` 仍取原始存储范围。因此追加集中登记的 `csvArrayCells`，只按当前文档/表惰性返回实际缓存格的坐标与数值类型，既不导出服务/缓存引用/内容，也不采用可能包括失败溢出意图的 `arrayFormulaRange`。调用方在登记每格之前检查矩形预算，超过即停止。

缓存覆盖原 v/t，保留原 p 的优先级；v/t 同时 nullish 时 SDK 显示 NUMBER/0，已清除的 null 格忽略，实际空字符串公式结果仍占格。文字和数字格式始终交公开显示方法计算，不在平台重写公式或合并范围。七项真实缓存 mutation/Facade 对照覆盖范围、负数/格式/富文本、空结果、三类预算及跨文档/表隔离，另核对只读前后快照字节相同。该组证明显示通道，真实 SEQUENCE 在 Worker/主线程计算后导出的故事仍须 S5 完成，不能用受控缓存冒充计算证据。

## M5-P7 的补充：数据验证面板的被拒待办与拒绝输入的取消（M5R-I-05、M5R-M-08）

M5 整体独立审查发现 UR-033 的有序待办有一个缺口：队首的不合法设置被命令拒绝后，不会被后续合法输入覆盖，整队永远停住；确认时没有可见错误，卸载时全部清空。本次补丁增量（ES/CJS 对称）做了四处修改：

- **入队**：新设置的字段会从更早的未提交设置里去掉，某项设置因此变空就出队。不同种类命令之间的先后不变。
- **提交**：某项设置被拒、而它后面还有设置时，把它并入下一项设置（后来的字段为准）再出队，后面不同种类的输入照常提交。范围或选项被拒时，仍按原设计阻塞后续项。
- **失败反馈**：仍提交不了的那一项留在待办里，`onFailed` 打开字段错误。详情根元素挂上平台约定的 `data-nerve-uncommitted`，并在 document 上派发 `nerve-panel-uncommitted`（`detail.uncommitted`）。提交成功、撤销重做取消或卸载时撤下并派发 `false`。平台的 `panel-debounce-watch.ts` 把它算作未写进模型的输入：页头不称已保存，离开提示会拦下；`settled` 不等它。事件在提交成功、失败与取消的同一个调用里同步派发，属性仍随组件状态渲染（S14 审查 E5）：平台的计时器只比 SDK 的防抖晚 20 毫秒，等重新渲染之后的 effect 再派发，负载高时会先报“已写入”、再翻回未保存。
- **卸载**：卸载时做最后一次提交。被拒的设置照常先并入后面的设置，也许正是后面的输入把它补全（例如先填下限、后填上限）。仍提交不了时，把条件字段（类型、运算符、两个条件值）作为一组整体丢掉，只带独立的字段（“忽略空值”）再试一次；还不行就丢掉整项。条件字段互相依赖，只能整组提交或整组丢掉：拆开再与模型值拼接，会得出用户从没设过的条件（例如原规则“等于 100”，清空条件值后改运算符为“大于”，会被提交成“大于 100”）。非法的条件因此不提交，与原 SDK 对非法设置的处理一致；独立字段与排在后面的范围、选项照常提交，已提交的不受影响。用户切换了类型、草稿还没生效时，再试以类型草稿为底，提交的是最后一次输入之前用户看到过的草稿状态；草稿本身不成立就整项丢掉，原规则不变。S14 审查 E1 与三轮复验发现过三种错误：最初的实现在“清空条件 → 改范围、选项或另一项设置 → 关面板”这类顺序下，让后面合法的修改随取消一起丢失，并撤下标记、让页头可能显示已保存；中间一版卸载时不并入，让只有合并后才成立的设置提交不完整；再一版按输入先后逐段退回，拼出了用户没设过的条件。面板开着时仍停在被拒项上，等用户改正。

**M5R-M-08**：拒绝输入的写入拦截器在校验任务被取消时（撤销、规则变更或实例销毁），按“无结论”处理：返回 `false`，这次输入不写入、不弹提示，也不留下未处理的拒绝。取消错误来自 sheets-data-validation 补丁中未导出的类，按 `name === 'DataValidationCancelledError'` 识别；真实错误照常抛出。

两个约定名称登记在 `registry.ts`（`PANEL_UNCOMMITTED_ATTRIBUTE`、`PANEL_UNCOMMITTED_EVENT`）。补丁摘要更新于 `patches/univer-data-validation-ui.json`。回归见 `data-validation-panel.test.tsx`、`data-validation-reject-input.test.ts`、`panel-debounce-watch.test.ts` 与 E2E。UR-033 仍未发送上游，移除条件不变。

## M5-P7 的补充：选择性粘贴遇到纯图片剪贴板（M5R-M-12，D-08a）

普通粘贴与快捷键粘贴由平台的图片输入接管；选择性粘贴（仅值、格式、列宽、边框以外、公式）交给 SDK 自己读剪贴板。剪贴板只有图片时，sheets-ui 走 `_pasteFiles`，sheets-drawing-ui 的文件钩子不看粘贴类型，把文件包成带 `files` 的 `insert-float-image` 放进重做记录。这条命令已由平台的插图处理器接管，执行即上传一次。`_executePaste` 又以 `every(executeCommand(...))` 判断成功（Promise 恒为真值），无论命令成败都压入一条撤销记录、清空重做栈；重做时再上传一次，`File` 也被撤销栈长期持有。

只在平台的插图处理器或入口守卫里拒绝，挡得住上传，挡不住那条撤销记录。平台先自己读一次剪贴板再交给 SDK，又要读两次，Safari 每次读取都需要用户手势。因此在 sheets-ui 的 `SheetClipboardService._pasteFiles` 加最小补丁（ES/CJS 对称）：

- 粘贴类型不是 `DEFAULT_PASTE` 时不执行粘贴，返回 `false`，不进 `_executePaste`；
- 依次调用各钩子新增的可选方法 `onPasteFilesRejected({ pasteType })`，声明加在 `ISheetClipboardHook`；
- 普通粘贴的路径不变。

平台在安装图片命令接管时注册一个剪贴板钩子（`nerve-image-special-paste`），收到通知即经操作状态通道提示“选择性粘贴不支持图片，请使用普通粘贴”，随接管一起撤下。`registry.ts` 为图片输入补登 `ISheetClipboardService`。补丁摘要（含新增声明文件的原始与安装摘要）更新于 `patches/univer-sheet-name-selection.json`。

回归：

- `special-paste-images.test.ts` 直接调用已安装 sheets-ui 的 `_pasteFiles`：五种选择性粘贴都不执行、只通知钩子，普通粘贴照常；
- `image-input.test.ts` 核对钩子注册、提示与撤下；
- E2E `image-input.spec.ts` 用受控剪贴板经真实右键菜单触发：只读一次剪贴板，没有上传；撤销、重做不再上传，浮图数量不变。

移除条件：上游在选择性粘贴时不再把纯图片转为插图命令，`_executePaste` 不再为没有生效的修改压入撤销记录，并通过上述回归。

## M5-P7 的补充：粘贴样式接入页面之前去掉外部资源（M5R-M-16，D-08i）

sheets-ui 的 `HtmlToUSMService.convert` 要取粘贴 HTML 里第一个 `<style>` 的 `style.sheet.cssRules`，为此把它从惰性文档移进一个挂在 `document.body` 上的 shadow root。样式一旦接进真实页面，`@import` 立即加载，只有 CSP 的 `style-src` 拦着。

M5-P7 在真实 Chromium 中复现：无文件的普通表格快捷键粘贴与选择性粘贴各触发一条 `style-src-elem` 违规，外部请求记录里是第三方的 `@import` 地址；背景、字体与图片都没有被请求。

平台的图片输入只在菜单粘贴、带文件的快捷键粘贴时经手 HTML，另两条路径由 SDK 自己读剪贴板。所以清理放在这个唯一的接入点（ES/CJS 对称）：

- 接入之前先用不接入任何文档的可构造样式表（`new CSSStyleSheet()` 加 `replaceSync`）解析：`@import` 不加载，规则与值规范化，CSS 转义写法还原；
- 只留普通样式规则（`CSSStyleRule`），去掉值里带资源函数（`url()`、`image-set()`、`src()`、`cross-fade()`、`element()` 等）的声明；
- `@import`、`@font-face`、`@media` 等其余规则不留；解析失败时不留任何样式，不把原文接进页面；
- `mso-number-format` 仍在清理之前从原文读取，SDK 取样式规则的方式不变。

回归：

- E2E `image-input.spec.ts` 用第三方目标服务的样本走上述两条路径，断言单元格贴进、文字颜色保留、目标服务零命中、零外部请求与零 CSP 违规；修复前同一用例失败（两条 `style-src-elem` 违规）；
- 同文件旧用例补上从未断言的预览哨兵。

补丁摘要更新于 `patches/univer-sheet-name-selection.json`。移除条件：上游在接入页面之前清理粘贴样式，或者不再把它接入真实文档，并通过上述回归。

## M5-P7 的补充：捕获正文时去掉多格数组锚点的缓存值（M5R-I-07，D-04）

上文 P5 `csvArrayCells` 一节已说明：固定 SDK 的数组公式只把锚点写进 `cellData`，溢出结果由 `SetArrayFormulaDataMutation` 写进 `FormulaDataModel`，不进正文。正文里留着锚点的缓存值 `v` 时，常规重开的 WHEN_EMPTY 初次计算认为锚点已有结果而跳过，溢出区一直为空。主线程模式因 Worker 启动失败的回退本身强制全量重算，所以只在 Worker 模式复现；P7 的 Chromium 用例修复前在 Worker 模式失败（阅读态导出只剩锚点），修复后两种模式通过。

- 新增登记的 `arrayFormulaAnchors`（internal-api，`registry.ts` 已登记），从 `FormulaDataModel` 的数组范围表（`getArrayFormulaRange`）列出范围多于一格的锚点；1×1 结果与普通公式不在其中。与上文 P5 的 `csvArrayCells` 不同，这里有意使用范围表：它也含溢出失败（`#SPILL!`）的意图范围，导出不能把意图当成实际结果，所以 `csvArrayCells` 不用它；而捕获时多去掉几个锚点的缓存值，只是重开时多重算几格、结果仍正确，少去掉才会留下缺失的溢出，所以按意图范围取全集（S14 审查 E7 补记）。
- `snapshot-capture-form.ts` 捕获正文时去掉这些锚点的 `v`/`t`，其余字段原样保留，不改模型；每张表的 `cellData` 与每一行最多复制一次（S14 审查 E4：最初逐个锚点复制整张表，整列数组公式时是平方级，十万个锚点约 6 秒，每次自动保存都在主线程上）。`sheet-editor.ts` 的 `capture()` 与测试构建探针的 `snapshot()` 用同一函数。
- 正文格式与档案版本不变：“有公式、没有缓存值”本来就是合法正文。重开时阅读、编辑、Worker 与主线程都只重算这些锚点。
- D-04 (c) 的 CSV 兜底由既有的 `formula-pending` 门禁承担：修复后，数组结果不完整只会表现为锚点尚未算出、公式未收齐。按函数名或区域引用猜测会误拒 `SUM(A1:A3)` 一类普通公式的导出，不采用（理由见 P7-S8 计划 §3）。

剩余：P7 之前保存、之后从未在会话中重新计算过的正文仍带锚点缓存值。M5 尚未发布，这类正文只存在于开发库与测试样本，见 P7 交接单。移除条件：上游重开时不再因锚点缓存值跳过数组计算，或把溢出结果纳入快照，并通过上述回归。

## M5-P8 的补充：测试构建读 SDK 挂着的右键菜单

托管 Mac 第 5 轮的 Chrome 片里，只读界面用例在作者一侧“右键之后等两帧只看一次”的对照失败：菜单比两帧晚约 150 毫秒才渲染（P8 实施记录“第 5 轮产物的核对与原因”）。需求方 2026-11-11 决定改成不靠时间窗的判定：只读时“右键不弹出菜单”以 SDK 没有挂上右键菜单为准，能编辑时等菜单真的弹出。

- **读法**：`internal-api/context-menu.ts` 的 `contextMenuHosts(univer)` 经注入器取 `IContextMenuHostService`（`@univerjs/ui`），读私有字段 `_menuMap` 的键。当时经 `ui.ts` 导出；M6-P2 S10 起改经不连带表格的界面出口 `common-ui.ts`，`IContextMenuHostService` 不再由任何出口导出（见文末“M6-P2 S5、S6、S10 的补充”）。
- **为什么能这样判定**：
  - `AnchoredContextMenu` 挂上时登记自己的 hostId，卸下时注销。
  - 单元格的菜单（`desktop-context-menu`）只在界面插件的 `contextMenu` 为真时由 Workbench 渲染；工作表标签的菜单（`sheetbar-tabs-context-menu-` 加 6 位随机后缀）同样看这个开关。
  - 只读档案给 `contextMenu: false`，两个都不挂。
- **使用范围**：只给测试构建：E2E 探针的 `contextMenus()` 与页面自检（M6-P2 S10 起文字文档的探针与页面自检同样用它，看正文的右键菜单）；生产代码不用。字段不在或不是 `Map` 时抛错（SDK 升级改了登记方式），不当作“没有菜单”放行。
- **回归**：
  - `context-menu.test.ts` 用真实的 `ContextMenuHostService` 核对登记、注销与缺少字段时抛错。
  - `read-only.spec.ts` 的“界面没有编辑入口”：只读时两个都不在，能编辑时两个都在、右键确实弹出。
  - `selftest.spec.ts` 的页面自检（`context-menu.mounted` / `unmounted`）；文字文档的页面自检 `doc-editor/selftest.spec.ts`（同名的两项）。
- **移除条件**：SDK 公开“挂着哪些右键菜单”的读法（或只读档案下右键菜单的公开状态）之后，改用公开接口。

## M6-P2 S3 的补充：不连带表格的两个出口（2026-11-27）

文字文档的编辑器（M6-P2）要用资源守卫、销毁之后不抛错的语言服务、内存里的 localStorage、授权服务与图片服务，这些原来都只经 `index.ts`、`ui.ts` 导出。两个出口分别再导出 `@univerjs/sheets`、`engine-formula` 与 `sheets-ui`，Univer 的包都没有声明 `sideEffects`，引用了出口这些包就去不掉（P3 时公式 Worker 因此超出预算的先例，见 `index.ts` 开头），文字文档的分块会带上表格的包。

- **新增两个出口**：`internal-api/common.ts`（非界面）与 `common-ui.ts`（界面）。它们只再导出 `@univerjs/core`、`drawing`、`docs`、`docs-ui`、`engine-render`、`ui` 的符号，以及同目录里只引用这几个包的封装。S3 挪过来的：
  - `common.ts`：`createResourceLoadGuard`、`disposalSafeLocaleOverride`、`memoryLocalStorageOverride`、`IAuthzIoService`；
  - `common-ui.ts`：`imageServiceOverride`、`invalidateImageRendering`、`closeImagePreview`、`IImageIoService`、`IURLImageService`、`ImageSourceType`、`ImageUploadStatusType` 与类型 `IImageIoServiceParam`。
  - 每个符号只在一个出口导出，表格那边的引用跟着改路径；`index.ts`、`ui.ts` 留给表格（含公式 Worker）。别的符号等用到时再挪，例如 `injectorOf` 当时只有测试在 internal-api 之外引用，留在 `index.ts`（S5 起文字文档的生产代码也用它，挪到 `common.ts`，见文末“M6-P2 S5、S6、S10 的补充”）。
- **规则**：
  - `nerve/editor-internal-api-exits` 认四个出口；
  - 登记表与它的测试覆盖四个出口，一一对应、扫描 `@univerjs/*` 引用的规则不变；
  - 新增一条：两个新出口直接再导出的与从它们走得到的文件，都不引用表格与公式的包（`sheets*`、`engine-formula`、`rpc`），`common.ts` 走得到的也不引用界面的包。反例（再导出 `image-commands.ts`）会被报出。
- **资源守卫按单元类型**：`createResourceLoadGuard(business)` 只列、只捕获 `businesses` 含这一类的 hook（`hookNames`、`captureResources`）。表格传 `UNIVER_SHEET`，筛出的与原来逐个相同；`UniverInstanceType` 加进值引用的白名单。
- **编辑器身份不经表格的权限点**：只读允许的“查看、复制”改取 `@univerjs/protocol` 的 `UnitAction.View`、`UnitAction.Copy`，`apps/web` 把 protocol 加为直接依赖（1.0.1 原本就在锁文件里，不新增包；core 与 docs 的产物本来就从它引用这个枚举，不多打包代码），白名单加 `UnitAction`。单元测试核对两个值与表格工作簿权限点的 `subType` 逐值相同。文字文档同样替换授权服务：core 的本地实现注册的 `SHEET_AuthzIoMockService_PLUGIN` 的 businesses 含文字文档，不替换就多出一项不在 doc@1 白名单里的资源（ADR-009）。
- **共用的实例部件**：创建 Univer（`createEditorUniver`，语言包由调用方给出，override 照旧三项）、容器上的打开方式标记与就绪时限挪到 `editor-instance.ts`；`watchLifecycle` 的 IMAGE() 限制改为可选；文字文档另有只计数的 `change-tracking/change-counter.ts`（表格的 `change-tracker.ts` 在同一个订阅里推进公式收齐，不拆）。

文字文档的分块里没有表格的包，S3 由“从 `doc-editor.ts` 沿静态相对引用走一遍”的单元测试核对，S4 再按构建产物核对。

## M6-P2 S4 的补充：适配层按类型的公开入口（2026-11-27）

编辑器页改为取到文档信息之后才引入那一类编辑器（[S4 spec](../v0.1/M6-文字文档/specs/P2-S4-按类型装配与懒加载.md) §3）。原来唯一的公开入口 `index.ts` 静态转出表格编辑器，带副作用的引入（Facade、样式）让它连上就去不掉，文字文档引用它就会带上表格的包。公开入口改为三个，按引用方开口子：

| 入口 | 内容 | 谁可以引用 |
|---|---|---|
| `index.ts` | 表格编辑器，内容不变 | 表格编辑器、历史预览的组装入口、编辑器页的入口 |
| `doc.ts` | `createDocEditor`，以及类型 `DocEditor`、`ImageInputState`、`EditorLifecycle`（S5 加 `DocViewState`）：只转出文字文档的功能实际用到的名字 | 文字文档的功能：值引用只在分块的根 `assembly.ts`，轻 kit 只引类型 |
| `load-errors.ts` | `SheetEditorLoadError`、`DocEditorLoadError` 与两个原因的类型。只转出两个错误类型的模块，它们都不引用别的模块 | 两类的轻 kit（表格的 `start.tsx`，文字文档的 `start.ts` 与它的测试），组合处的测试 `editor-kit.test.ts` |

- 编辑器页的入口在知道类型之前就要认出两类编辑器的加载失败，所以两个错误单独成一个入口，不连带编辑器。
- 只引类型的 `import type` 不进产物，按边界照常检查。
- 分块不带表格的包，有两道核对：
  - 静态走法（`tools/src/lint/doc-editor-closure.test.ts`）：
    - `doc.ts`、文字文档分块的根与 `load-errors.ts` 走得到的文件不引用表格与公式的包；
    - 编辑器页的入口走得到的文件不引用任何 `@univerjs/` 的包。
  - 构建产物：门禁 budgets 的文字文档编辑器页首屏里，不能有表格、表格界面、公式引擎与表格公式的插件名。
- 测试构建的文字文档探针（`doc-probe`）与它和表格探针共用的命令日志（`command-log`）按分块名兜底，`__nerveDocProbe` 列入禁用关键字。

## M6-P2 S6 之前的补充：文字文档的正文位置与恢复时等版面稳定（2026-12-02）

**UR-044 的补丁**（需求方 2026-12-02 选“补丁修 SDK”）：

- 现象：Chromium 上进入、退出编辑之后，编辑器已就绪，正文却空白约 1 秒。
- 根因：docs-ui 1.0.1 的 `DocResizeRenderController` 随插件的 `onRendered` 登记，晚于 ui 插件挂上画布时那一次尺寸通知。挂画布之前算出的正文位置是 -10000（没有画布），一直留到容器下一次变尺寸；那一次要等 engine-render 不带超时的 `requestIdleCallback`。
- 修正：固定 docs-ui 1.0.1 的 ES/CJS 在 `_initResize` 订阅之后立刻调一次 `_refreshLayoutAndSelection()`。它自带的判断不变（已销毁、排版还不能画时不算），内部编辑器照旧在构造时返回。补丁与摘要在 `patches/univer-native-focus.json`（同一个包的补丁另含 UR-039、UR-041），上游记录见 `docs/upstream/UR-044-doc-resize-misses-mount.md`。
- 测试：真实 SDK 的单元测试 `internal-api/doc-resize-start.test.ts` 经插件登记渲染模块的那一步取到真实的类（替身的渲染服务只记下登记的内容），补丁前 1 条有效失败、补丁后 4 条通过。浏览器用例在打开、进入编辑、退出编辑时，交互屏障一撤掉就核对 SDK 的 `isViewportReady`（探针新增 `viewportReady`）。
- 移除条件：上游修复同一先后之后，须通过上述单元测试与浏览器用例。

**恢复视图状态时等版面稳定**（文字文档编辑器内部的调整，`doc-view-state.ts`）：

- 补丁之后，渲染完成时主视口就已排好，视图状态的恢复随之提前。可这时页面还没接上编辑器、页头还是切换中的样子，容器比最终的高；接上之后页头变了，容器才缩到最终的尺寸。
- 靠近文末的滚动目标因此被暂时的视口夹住（样本在阅读时整篇放得下，被夹到 0）。补丁之前恢复恰好排在那次空闲回调之后，没有暴露。
- 做法：恢复之后滚动还没到目标时，每帧先让画布跟上容器，再滚到目标；到了就停。用户滚动或改了选区（位置、选区不是恢复留下的）说明用户接手了，也停；编辑器销毁或等满 180 帧时停，目标真的到不了（例如内容变短了）时停在最远处，不报告。
- 新的内部 API 用法：`docMainViewport` 增加 `fitContainer`，调这份文档渲染单元引擎的 `resize()`（engine-render 的 `Engine.resize`：读容器的尺寸，没变时直接返回）。登记表 `docMainSelection`/`docMainViewport` 一条随之更新用途与出处。只在恢复之后、滚动还没到目标时调用，不改 SDK。

## M6-P2 S5、S6、S10 的补充：文字文档新用的内部 API 与出口的挪动（2026-12-04）

S11 整个 Phase 的审查（A M-1、C M-4）指出：S5、S6、S10 的内部 API 变动只记在登记表里，这里没跟上。登记表（`registry.ts`）与它的测试本身是完整的，下面是对照。

- **新增的几项**（都经不连带表格的出口，见 S3 的补充）：
  - `IDocClipboardService`（`@univerjs/docs-ui`，`common-ui.ts`，S5）：文字文档的粘贴只收纯文本（P2 的过渡期，P4 换成粘贴清洗）。`addClipboardHook` 挂上 `profile/doc-paste-policy.ts` 的钩子，随编辑器销毁时摘掉。
  - `IMenuManagerService`（`@univerjs/ui`，`common-ui.ts`，S5）：只给测试构建。文字文档的 E2E 探针（`testing/menu-registry.ts`）逐个位置取已注册的菜单，核对隐藏清单的每个 id 在运行时存在、确实隐藏；生产代码不用。
  - `deleteFromDocBody`（core 公开导出的 `updateAttributeByDelete` 的封装，`common.ts`，S6）：加载时的规范删去多余的分节符字符，与编辑器里删字同一个函数，不经命令、不进撤销栈。
  - 视图状态用的 `docMainSelection`、`docMainViewport`（`common-ui.ts`，S5，`doc-view-state.ts`）：阅读与编辑之间重建编辑器时，读出正文里的主选区（标为当前的一个，没有时取第一个；页眉页脚里的不算）与主视口的滚动位置，等主视口排好之后经 Facade 设选区、滚回原处；S6 之前加的 `fitContainer` 见上一段补充。
- **从表格的出口挪到不连带表格的出口**（每个符号仍只在一个出口导出，表格那边的引用跟着改路径）：
  - 到 `common.ts`（S5）：`injectorOf`（文字文档的生产代码也用：只读守卫取 `IUndoRedoService`，粘贴钩子取 `IDocClipboardService`）、`IUndoRedoService`（文字文档的只读守卫清空撤销栈）、`FIND_ADVANCED_LINK_SELECTOR`（文字文档的查找面板是同一个组件，只读时同样藏起“替换 / 高级查找”）；
  - 到 `common-ui.ts`：`IShortcutService`（S5，表格与文字文档的探针共用的快捷键清单）、`contextMenuHosts`（S10，文字文档的探针与页面自检看正文的右键菜单）。
- **文字文档的页面自检**（S10，测试构建）：
  - 四个场景（`doc-read-only`、`doc-format`、`doc-enter-exit`、`doc-composition`）。自检本身不引用内部 API，经文字文档的探针取状态（正文的右键菜单经 `contextMenuHosts`），不新增内部 API；
  - 校准是 `tests/e2e/specs/doc-editor/selftest.spec.ts`，钉住每个场景通过时的检查项名单（S11 审查 C M-3）；
  - 真实 Safari 经驱动脚本跑这四步，托管 Mac 的 safari job 先探测、能跑才跑。
- **门禁 artifacts**：测试专用的来源加了会话层的 `features/document-editor/testing/`（挂接里与类型无关的部分，S10 第一批）与文字文档的挂接 `features/doc-editor/selftest-hook.ts`（第二批）；分块名兜底加了 `doc-selftest`、`doc-read-only-entries`。

## M6-P2 S11 的补充：撤销诊断读撤销取哪个单元（2026-12-05）

需求方 2026-12-05 定：托管 Mac #15 的 Chromium 上，条件格式“公式”一份在 A1 按撤销没有生效，只加失败时的诊断附件，断言与时限不变。为此新增一项内部 API，登记表（`registry.ts`）与它的测试已同步，这里补记（同 S11 审查 A M-1、C M-4 的要求）。

- **`undoFocusOf`**（平台的封装，`common.ts`，`internal-api/undo-focus.ts`）：照 core 撤销服务选撤销栈的判断（`undoredo.service.ts` 的 `_getFocusedUnitId`）读出撤销与重做取哪个单元：表格聚焦时，单元格编辑器开着取它的、编辑栏开着取编辑栏的，否则（以及表格不算聚焦时）取聚焦的单元。连同给定单元的撤销栈与重做栈的条数一起交回。
  - 用到的 SDK 符号：`IContextService`、`IUndoRedoService`、`IUniverInstanceService`，三个上下文键（`FOCUSING_SHEET`、`EDITOR_ACTIVATED`、`FOCUSING_FX_BAR_EDITOR`）与两个编辑器单元的 id（`DOCS_NORMAL_EDITOR_UNIT_ID_KEY`、`DOCS_FORMULA_BAR_EDITOR_UNIT_ID_KEY`）。
- **使用范围**：只给测试构建，生产代码不引用。表格探针的 `undoFocus()` 用它；E2E 的 `historyStep`（`tests/e2e/support/sheet-capabilities.ts`）在撤销、重做的断言失败时把读数作为附件。只读，不改变编辑器的状态。
- **读的时机**：SDK 的快捷键监听同步执行撤销，与 E2E 的键盘监听谁先执行取决于登记的先后。所以 E2E 的监听排到下一个任务再读，撤销栈的条数是做完之后的；同时记下 `defaultPrevented`：为假说明 SDK 没有接手（它派发了快捷键才会置上）；为真还不能说明接手了，切换期间的交互屏障同样会置上，以命令日志里有没有执行撤销、重做为准。这是 #15 之后三处改动的独立审查 A M-6 的订正（为真时的说法由 A 的复核订正）。
- **回归**：`undo-focus.test.ts` 用真实 Univer 核对读出的单元与 SDK 的 `pitchTopUndoElement` 选的一致：
  - 表格聚焦时的四种组合：没在编辑、单元格编辑器开着、编辑栏开着、编辑栏聚焦但编辑器没开着；
  - 表格不算聚焦；
  - 聚焦另一个文档单元；
  - 没有聚焦的单元。

  SDK 改了选法时，这组用例失败。

## M6-P2 合并前评审的补充：右侧侧栏里面板的防抖（2026-12-10）

Codex 合并前评审 CX2：文字文档改了“段落设置”的行距之后马上退出编辑或失去编辑权，捕获的是改之前的内容。核实之后，表格图片侧栏的变换面板有同样的缺口。需求方 2026-12-10 选“侧栏展开就等”（不改 SDK）。登记表（`registry.ts` 的 `PANEL_DEBOUNCES`）与它的测试已同步。

- **SDK 的行为**（1.0.1）：
  - docs-ui 的段落设置：行距与行距规则经 `bufferTime(16)` 攒起来，才执行 `DocParagraphSettingCommand`；卸载时退订，攒着的丢掉。缩进、段前段后立即执行。
  - drawing-ui 的图片变换面板（`DrawingTransform`）：宽、高、横纵位置经 lodash 的 `debounce(…, 300)` 才通知写模型。表格的图片侧栏用它，自 M5 有图片起同样漏等（M3-P4 S4 的审计当时记下“图片进不来”，M5 开放图片时没有补上）。文字文档的图片侧栏也挂着这个面板，但 docs-drawing-ui 传 `hasTransform: false`，面板藏起来、输入不进去；文字文档里攒着再写的只有行距（528e7a8d 的复验 M1 订正）。
  - ui 的侧栏关上时只把 `visible` 置假，里面的面板不卸载、DOM 还在；两个面板的根元素都没有标记。
- **登记**：`PANEL_DEBOUNCES` 加 `sidebar` 一项。
  - 选择器是展开着的侧栏：`[data-u-comp="sidebar"][aria-expanded="true"]`（ui 的 `Sidebar` 自己写的属性）。
  - 时长取侧栏里两个面板中最长的 300 ms（这张表两类编辑器共用）。文字文档多等不到 0.3 秒；侧栏里别的面板（条件格式等）的输入同样多等至多 0.3 秒，数据验证的详情照旧按自己的 1 秒。
  - 时长按面板写成常量再取最大，审计结论写在 `panel-debounces.ts` 的文件头，其中包括文字文档档案其余界面包里的延迟只管界面。
- **文字文档的接线**：`DocEditor` 的 `settlePanels`、`uncommittedInput`、`onUncommittedInputChange` 不再是固定值，与表格一样接 `watchPanelDebounces`。没有单元格编辑器，所以只会是 `none` 或 `pending`。见 ADR-027 的同日补充。
- **出口**：`PANEL_DEBOUNCES`、`PANEL_UNCOMMITTED_ATTRIBUTE`、`PANEL_UNCOMMITTED_EVENT` 由表格的出口 `index.ts` 挪到不连带表格的 `common.ts`（`panel-debounces.ts` 只引用同目录的 `dom-markers.ts`，每个符号仍只在一个出口导出），`panel-debounce-watch.ts` 改从那里引用。最初的接线经 `index.ts` 引用，把 `@univerjs/sheets`、`@univerjs/engine-formula` 带进了文字文档编辑器的静态引用，推送前的门禁由 `tools/src/lint/doc-editor-closure.test.ts` 拦下（见 P2 实施记录）。
- **回归**：单元测试 `panel-debounce-watch.test.ts`（清单与收起、展开）、`doc-editor.test.ts`（接线）；E2E 两条，时间停住时改了之后立即退出编辑，服务器上是改过的：文字文档段落设置的行距、表格图片变换面板的宽度。SDK 改了时长或写法时，这两条先失败。

## M6-P3 S2、S3、S10、S12 的补充：输入策略认 docs-ui 的隐藏输入框（2026-12-11～13，S9 补记）

依据 [S2 spec](../v0.1/M6-文字文档/specs/P3-S2-输入法事件归一与按键判定.md)、[S3 spec](../v0.1/M6-文字文档/specs/P3-S3-斜杠不吞字与平台菜单.md)、[S10 spec](../v0.1/M6-文字文档/specs/P3-S10-交互屏障的先后与收尾输入.md)。输入策略（`editor/doc-input/`、`editor/ime/`、`editor/sheet-input-policy.ts`）要认出 docs-ui 给每份文档建的隐藏输入框、照 SDK 的口径读与清它的文字。这些都是 docs-ui 1.0.1 的 DOM 约定或服务字段，不是公开 API，封装在 `internal-api/doc-input.ts`、`doc-slash-menu.ts`，经不连带表格的界面出口 `common-ui.ts` 导出。来源、用途、证据（安装文件的行号）与回归逐项登记在 `registry.ts`：

- `isDocHiddenInput`（S2、S3）：这份文档的隐藏输入框（`data-u-comp="editor"`、id 为 `__editor_<unitId>`）。文字文档的归一只处理它上面的组字事件；`/` 的接管按它认出这份文档的按键；平台的 `/` 菜单锚在它的位置，读屏属性设在它上面。
- `isAnyDocHiddenInput`（S12 加，DEF-097、DEF-098；取代 S2 第 5 批按 core 的 `SHEET_EDITOR_UNITS` 逐个用 `isDocHiddenInput` 的认法，不按单元 id）：页面上任一 docs-ui 编辑器的隐藏输入框，表格编辑器页的归一用它，单元格编辑器、编辑栏与面板里的编辑框都在内。
- `docHiddenInputText`、`clearDocHiddenInput`（S3）：照 SDK 的 `_eventHandle` 读输入框里的文字、拦下之后清空，`/` 的判定与 SDK 同一口径。
- `isDocHiddenInputScroll`（S3）：输入框容器里的滚动（真实组字时浏览器滚动那个 1px 的父元素），不关平台的 `/` 菜单。
- `watchDocSlashMenuRequests`（S10，只给测试构建）：数段落菜单服务（`DocParagraphMenuService.slashMenuRequest$`）发出的 `/` 菜单请求，E2E 判断“SDK 开没开 `/` 菜单”按请求数，不靠看一次的时间窗。生产代码不用。

升级 SDK 时按登记表的回归逐项复核；单元测试按真实 SDK 建出的元素核对，DOM 约定一变就先失败。移除条件：上游修复 UR-011（`/` 被吞）之后，评估去掉 `/` 的接管与平台菜单；修复 UR-012（WebKit 顺序组字之后撤销多删）之后，评估去掉归一。去掉之前须通过 `slash.spec.ts`、`ime.spec.ts`（文字文档与表格）与页面自检的 doc-slash、doc-composition 两步。

## M6-P3 S13 的补充：面板编辑框撤销之后焦点留在框里（2026-12-13）

**UR-045 的补丁**（DEF-099，需求方 2026-12-13 选“P3 里修，S4 之前”）：

- 现象：表格面板里的编辑框（数据验证、条件格式的应用范围框与公式框）按撤销、重做之后，键盘焦点到了单元格编辑器的隐藏输入框，接着键入的字写进选中的单元格；范围框另因失去焦点整份重写文档，重做栈被清空。
- 根因：docs-ui 1.0.1 的 `executeEditorUndoRedoCommand` 为了撤销编辑框自己的栈，先把聚焦的单元切到编辑框的文档，执行完在 `finally` 里切回工作簿。切回时 core 同步把 FOCUSING_SHEET 设回真，sheets-ui 的 `DesktopCellEditRenderController` 随即把 DOM 焦点给单元格编辑器（`_focusCellEditorInput`）。
- 修正：固定 docs-ui 1.0.1 的 ES/CJS 在切回之前记下 DOM 焦点所在的元素；切回之后焦点若因这一步离开了它、它仍在页面上（不是 body），就还给它（`focus({ preventScroll: true })`）。
  - 失焦与复焦在同一段同步代码里，编辑框的聚焦状态合并成一次更新、仍为真，范围框不再重写文档。
  - 单元格编辑器与编辑栏不切换聚焦的单元，不受影响。
  - 补丁与摘要在 `patches/univer-native-focus.json`（同一个包的补丁另含 UR-039、UR-041、UR-044），上游记录见 `docs/upstream/UR-045-editor-undo-moves-focus-to-cell.md`。
- 没有选的做法（S13 spec §3.1）：
  - 切回时暂停表格的自动聚焦（ui 的 `DISABLE_AUTO_FOCUS`）：上下文服务要由调用方传入，公式框在 sheets-formula-ui 里，补丁就要改两个包；
  - 不切回：功能区、菜单与快捷键会按编辑框的文档走；
  - 直接撤销编辑框的栈：core 的撤销命令只按聚焦的单元取栈。
- 测试：
  - 真实 SDK 的单元测试 `internal-api/editor-undo-redo-focus.test.ts`：替身的实例服务在切回工作簿时照 sheets-ui 挪走焦点。补丁前 3 条失败，补丁后 7 条通过。
  - E2E：`specs/editor/panel-editor-undo.spec.ts` 两条，与 `ime.spec.ts` 里 DEF-098 范围框补上重做的两条。补丁前在 Chromium 上失败，补丁后三个浏览器通过。面板编辑框的打开与读取挪到 `tests/e2e/support/panel-editors.ts`，两份 spec 共用。
- 本项目的内部 API 用法不变，登记表不动。
- 移除条件：上游修复同一处之后，须通过上述单元测试与浏览器用例。

## M6-P3 S4 的补充：表格守卫用的插入位置与六处补丁（2026-12-17，2026-12-18 加一处）

需求方 2026-12-14 定：“表格”按钮的禁用、插入表格的对话框取消之后留下的插入位置，两处都补丁修 SDK。2026-12-17 又定了三处：对话框关上之后的焦点（design、docs-ui）与浮动工具栏的环绕方式（drawing-ui），同样补丁修。2026-12-18 定了第六处：表格上面那一段的末尾按 Delete（docs-ui）。登记表（`registry.ts`）与它的测试已同步。

- **新增的内部 API**（都经不连带表格的出口）：
  - `peekDocInsertPosition`、`clearDocInsertPosition`（`common.ts`，`internal-api/doc-insert-range.ts`）：docs 的 `DocContentInsertService` 的窄封装。这个服务记的是段落菜单设下的插入位置。
    - 表格守卫（`profile/doc-table-guards.ts`）按建表格的命令会用的同一个位置判定：不带位置参数时先取它，没有才用选区。
    - 守卫取消建表格时清掉它；否则之后不带选区的段落样式命令会在那里插入一个空段落。
    - 只交出“看”与“清掉”两样，服务不在时不抛出。
  - `docDrawingRect`（`common-ui.ts`，`internal-api/doc-drawing-rect.ts`）：只给测试构建。文字文档的探针读图片对象画在页面上的位置，E2E 拖动图片从这里按下，取消之后核对图片回到原处。生产代码不用。
- **平台的接线**：
  - `DocEditor` 只在编辑时装表格守卫，排在入口守卫之后、建文档之前，随编辑器销毁摘掉。
  - 守卫取消拖动图片之后，经 Facade 执行 `doc.command.move-inline-drawing`，只带 `needRefreshDrawings: true`（SDK 自己“锚点没变时只重画”的那一路，不改文档），请 SDK 重画图片，图片回到原处。命令 id 写在 `DOC_REDRAW_DRAWINGS_COMMAND`。
- **六处补丁**（docs-ui 与 design 的 ES、CJS 对称修改；drawing-ui 照已有补丁只改 ES）：
  1. **UR-046（docs-ui）**：`getTableDisabledObservable` 订阅时先按选区服务存着的当前选区（`getSelectionInfo()`）算一次，之后照旧跟着 `textSelection$`。判断本身不变。改前功能区切页签时按钮重新订阅，错过已有的选区，单元格里的“表格”按钮可用。
  2. **UR-047（docs-ui）**：`DocCreateTableOperation` 打开对话框之前取走当前文档的插入位置（`consumeInsertRange`，服务不在时当作没有）。点“确定”时，在执行建表格的命令之前放回去；点“取消”或关掉就丢掉。改前“取消”留下位置，之后功能区的“标题2”在悬停段落之后插入一个空的标题段落。
  3. **UR-049（docs-ui）**：同一个函数在打开对话框之前，经 `ILayoutService.focus(当前文档)` 把焦点放回这份文档。段落把手的菜单在命令执行之后才收起，对话框打开得快时焦点已在 body；放回之后三条入口打开之前的焦点都在这份文档的隐藏输入框。
  4. **UR-048（design，新打补丁的包）**：`Dialog` 给 Radix 的 `DialogContent` 加两个回调。
     - `onOpenAutoFocus` 记下打开时的焦点元素（body 不记）。
     - `onCloseAutoFocus`：记下的元素还在页面上、而此时焦点在 body（或没有）时，阻止 Radix 的默认处理，把焦点还给它（`preventScroll`）；别的情形照旧交给 Radix。
     - 改前 Radix 只把焦点还给触发按钮。SDK 的对话框都由服务打开、没有触发按钮，焦点落在 body，接着键入的字哪儿也不去。
     - 模态、非模态与 `Confirm` 一并生效。
  5. **UR-050（drawing-ui）**：`DocImageFloatingToolbar` 的 `updateWrappingStyle` 不再先改显示的值。它执行环绕方式的命令，命令结束（执行了、被取消或失败）之后按文档重新读（`finally`，失败照旧传出去）。改前命令被守卫取消之后，下拉仍标着所选的一项。
  6. **UR-051（docs-ui，2026-12-18）**：`DeleteRightCommand` 的光标折叠分支里，紧接在“段落结尾之后是分节符”那一条之后加一条：光标处是段落结尾、下一个字符是表格开始时交回 false，不执行合并。
     - 改前它执行 `MergeTwoParagraphCommand`，删掉表格上面那一段的段落结尾。这一段的内容接在表格开始之前，engine-render 的 `parseDataStreamToTree` 排版时丢掉它：整段从画面上消失，数据里还在，服务端照收，重开仍看不见。
     - 按 dataStream 判断（表格开始不是字形）；段落为空时也一样，表格上方的空行用退格删。服务端不加“表格之前必须是段落结尾”的检查，P4 开放粘贴含表格的内容时再定（需求方 2026-12-18）。
  - **说明文件**：
    - docs-ui 在 `patches/univer-native-focus.json`，同一个包另含 UR-039、UR-041、UR-044、UR-045（S4 的是 UR-046、UR-047、UR-049、UR-051）；
    - design 在新的 `patches/univer-dialog-focus.json`；
    - drawing-ui 在 `patches/univer-images.json`，同一个包另含 ADR-022 的浮图加载。
  - 打补丁的包由 16 个变为 17 个，`pnpm-workspace.yaml` 的 `patchedDependencies` 每项都写明原因。上游记录见 `docs/upstream/UR-046`～`UR-051`。
- **跨模块**：design 的 `Dialog` 两类编辑器共用，表格编辑器的对话框与确认框关上之后，焦点同样回到打开之前的元素（需求方同意）。
  - 在单元格里键入被数据验证拒绝时，提示框打开之前焦点在表格的隐藏输入框，关上之后回到它。
  - 工作表标签的右键菜单是 sheets-ui 自己的，执行命令之前不交回焦点，ADR-022 的 ui 补丁管不到它。所以删除工作表的确认框打开之前，焦点在右键点中的标签上，关上之后回到标签。
  - 用到 SDK 对话框的表格 E2E 在三个浏览器上串行回归，清单见 P3 实施记录 S4。
- **测试**：
  - 真实 SDK 的单元测试，补丁之前有效失败，补丁之后全部通过（共 24 条）：
    - `internal-api/doc-table-button-disabled.test.ts`：从 `DocsUIMenuSchema` 找到“表格”菜单项的工厂，用真实的选区服务，5 条；
    - `internal-api/doc-create-table-dialog.test.ts`：真实的 `DocContentInsertService`，替身的确认框、命令与布局服务，7 条；
    - `internal-api/design-dialog-focus.test.tsx`：真实的 `Dialog` 与 `Confirm` 渲染在测试的 DOM 里，6 条；
    - `internal-api/doc-delete-before-table.test.ts`：真实的 `DeleteRightCommand`，替身的选区、文档、排版与命令服务，6 条（补丁之前前 3 条失败，后 3 条是回归）。
  - 浮动工具栏的组件要 SDK 的依赖注入与弹出层，单元测试搭不出真实的现场，按浏览器用例先失败。
  - E2E：`specs/doc-editor/tables.spec.ts`（US-M6-04）与 `specs/editor/dialog-focus.spec.ts`。补丁之前，按钮、插入位置、三条入口的焦点、浮动工具栏、删除工作表的确认框与表格的四个边界在 Chromium 上失败。
- **移除条件**：上游修复同一处之后，须通过上述单元测试与浏览器用例，再逐项移除补丁。
- **SDK 源码的行号**（S4 独立审查 M-1）：登记表与代码注释里写的行号，是写下时安装文件（打着当时的补丁）的 `lib/es/index.js` 的。之后的补丁在前面加行，同一文件里靠后的行号就后移：S4 的 docs-ui 补丁在 `DeleteRightCommand` 一带加了 3 行（UR-051，:6288 之后）、`DocCreateTableOperation` 一带加了 17 行、`getTableDisabledObservable` 一带再加 4 行，此前写下的 docs-ui 行号凡在其后的都差这么多。升级或复核时按函数名、命令 id 与菜单 id 找，行号只作参考；本节新增的两项登记与表格守卫（`profile/doc-table-guards.ts`）引的 docs-ui 行号，已按打上 S4 全部补丁（含 UR-051）之后的安装文件改过。

## M6-P3 S5 的补充：功能区按项判断隐藏、查找框的焦点判定（2026-12-19）

两处都是需求方定的补丁修 SDK：UR-052（2026-12-18）、UR-053（2026-12-19）。

- **问题**：文字文档的功能区没有“查找替换”按钮。docs-find-replace 把它放在“开始 → 其他”，find-replace 给表格把同键（`ui.operation.open-find-dialog`）的一项放在“数据 → 整理”，后者只在表格里显示。ui 的 `DesktopRibbonService._updateRibbon` 先把隐藏的项按键记下，再按键过滤所有页签，“开始”里的那一项被一起拿掉。快捷键照常，所以 P2 没有发现；P3 设计 §2.6 写的“功能区按钮”是读代码得出的。
- **修正（ui，第七处补丁）**：`_updateRibbon` 记下隐藏的项本身（菜单结构里的节点对象），过滤时按对象判断。拿掉的只是 hidden$ 为真的那一项，别处同键的项照常显示。
  - 只换了比较的依据与两个变量名，行数不变，此前登记的 ui 行号都不受影响。
  - 照 ui 已有的补丁（ADR-022 的桌面右键菜单）只改 ES。说明文件是 `patches/univer-images.json` 的 ui 一项，CJS 仍是原件。
  - 影响范围（2026-12-19 用只读脚本逐个核对 1.0.1 各包登记到功能区的菜单结构）：桌面功能区里登记在两处的项只有这一个键。平台自己不往功能区登记菜单项；菜单配置的隐藏按 id 合进 hidden$，同 id 的几项一起隐藏，前后一样。所以表格的功能区不变，“数据”页签的“查找替换”照旧。
- **测试**：
  - 真实 SDK 的单元测试 `internal-api/ui-ribbon-hidden-by-item.test.ts`：真实的菜单管理、功能区与配置服务，5 条。补丁之前 3 条失败（同键的另一处也被拿掉），另 2 条是回归。
  - E2E：`specs/doc-editor/find-replace.spec.ts`（US-M6-07）用功能区按钮打开查找，补丁之前在 Chromium 上失败。表格的查找替换用例照旧回归。
- **移除条件**：上游修复同一处之后，须通过上述单元测试与浏览器用例，再移除这一处补丁。上游记录见 `docs/upstream/UR-052-ribbon-hides-same-key-items.md`。
- **问题（UR-053）**：从查找面板点“替换 / 高级查找”展开之后，查找框里按回车不跳到下一处，表格同样。回车的快捷键要求上下文“查找框有焦点”；find-replace 的 `FindReplaceDialog` 在 focusin 时经当前面板交出的 `focusRef` 判断。展开时新面板的查找框带 `autoFocus`，在新面板交出 `focusRef` 之前就取得焦点，这一刻判成没有焦点；之后焦点一直在框里，不再有 focusin。
- **修正（find-replace，第八处补丁，新打补丁的包）**：focusin 时不经 `focusRef`，直接看焦点所在的元素是不是对话框里的查找框（与 `selectHasFocus` 认的是同一种元素）。
  - ES、CJS 对称修改；说明文件是新的 `patches/univer-find-replace-focus.json`。打补丁的包由 17 个变为 18 个，`pnpm-workspace.yaml` 写明原因。
  - 文字文档与表格共用这个对话框，表格的查找替换一并改好（需求方同意）。直接打开的查找、替换面板不变；桌面的界面没有从替换面板收回查找面板的入口（`hideReplace` 只有移动端的设置调用）。
- **测试（UR-053）**：对话框组件没有导出，只由插件启动时的 `ComponentsController`（也没有导出）登记，单元测试搭不出真实的对话框，按浏览器用例先失败：`specs/doc-editor/find-replace.spec.ts` 的“替换”与“表格里的文字”两条，补丁之前在 Chromium 上失败。表格的查找替换用例照旧回归。
- **移除条件（UR-053）**：上游修复同一处之后，须通过上述浏览器用例，再移除本补丁。上游记录见 `docs/upstream/UR-053-find-input-focus-after-advanced.md`。

## M6-P4 S2 的补充：表格前后的段落、浮动图片旁边的删除键（2026-12-26）

- **问题**：engine-render 排版时丢掉表格开始之前没有段落结尾的文字，两张表格紧挨着时先后颠倒；数据都在，服务端照收。UR-051 只堵住了一条路，段落把手的“删除”、挪动段落、浮动图片旁边的删除键还造得出来（[S2 spec](../v0.1/M6-文字文档/specs/P4-S2-表格前后的段落与图片旁的删除.md) §1）。
- **新增登记**（都在不连带表格的出口 `common.ts`，`internal-api/doc-body-edit.ts`）：
  - `previewDocBodyEdit`：从 `doc.mutation.rich-text-editing` 的参数里读出正文的文字编辑，拼出执行之后的 `dataStream`。变更的内部写法（json1 的数组、TextX 的保留、插入、删除）只在这里认；认不出的交回 `undefined`，调用方照原样放行。
  - `withDocParagraphs`：把缺的段落结尾用 core 公开的 `JSONX.compose` 接进同一次变更，并换算光标的偏移。撤销随之是一步。
  - `insertDocParagraphs`：直接在一份正文里补，给加载时的规范用。
- **依赖的 SDK 行为**：执行前的监听拿到的 `params` 与命令自己拿到的是同一个对象（core 的 `syncExecuteCommand`），所以改 `params.actions` 就改了要执行的内容；docs 的 `RichTextEditingMutation` 从它算撤销、交给历史。撤销与重做执行变更时，`params.trigger` 是它们的命令 id，守卫据此放行。
- **平台的接线**（只在编辑时装，随编辑器销毁）：
  - `profile/doc-table-paragraph-guard.ts`：规则在 `doc-table-paragraphs.ts`，与加载时的规范共用。审查之后另加一条：缺的段落补上之后，正文仍不以段落结尾加分节符结束的，取消这次变更（UR-075 的兜底，[S2 spec](../v0.1/M6-文字文档/specs/P4-S2-表格前后的段落与图片旁的删除.md) §3）；
  - `profile/doc-anchor-delete.ts`：两条删除命令执行之前，经 Facade 把光标挪到零宽锚点的另一边。只用公开的接口，不在登记之列。
- **不打补丁**：UR-051 保留，段末按 Delete 什么也不做；没有它，守卫也不会丢内容，只是会多出一次等于没做的修改。
- **测试**：`internal-api/doc-body-edit.test.ts` 用随机的变更核对预览与真实的 `JSONX.apply` 逐次相同；`profile/doc-table-paragraph-guard.test.ts` 用真实的 SDK 执行、撤销；E2E `specs/doc-editor/table-edges.spec.ts`。
- **移除条件**：上游排版时不再丢掉表格之前的文字，或者编辑命令自己保证表格前后有段落；届时 E2E 的几条在去掉守卫之后仍通过，再移除。

## M6-P4 S3 的补充：接管文字文档的链接命令（2026-12-26）

- **问题**：SDK 的链接表单与平台的地址规则不一致，写坏 `mailto:`，没写成时丢掉输入；修改时重写文字；取消时只去掉第一截（UR-055）。要改它得给 docs-hyper-link-ui 新打补丁，而命令都按 id 执行，换掉处理函数就够（[S3 spec](../v0.1/M6-文字文档/specs/P4-S3-超链接.md) §2）。
- **新增登记**：
  - `replaceCommand`（`common.ts`，`internal-api/commands.ts`）：撤掉 SDK 登记的一条命令，用同一个 id 登记平台的。插件启动之后才能调用；SDK 里没有这条命令时抛错，升级之后改了名当场就知道。表格接管插入图片的两条命令（`image-input.ts`）用的是同一种做法，那里另有自己的登记。
  - `replaceDocMenuButton`（`common-ui.ts`，`internal-api/doc-menu.ts`）：按键换掉一个菜单按钮的工厂，先后与宫格位置不变。SDK 的工厂自己决定禁用，菜单配置只能给固定值，去不掉。
  - `linkDocText`、`replaceWithDocLink`（`common.ts`，`internal-api/doc-link-edit.ts`）：用 core 公开的 TextX、JSONX 拼出链接的变更。
  - `docTextSelections`、`focusDoc`（`common-ui.ts`，`internal-api/doc-view.ts`）：读正文里的全部文字选区；把键盘焦点放回这份文档（`ILayoutService.focus`，与 UR-049 的补丁同一个入口）。
  - `openDocDialog`（`common-ui.ts`，`internal-api/doc-dialog.ts`，审查之后加的）：平台自己的对话框直接用 ui 的 `IDialogService`。Facade 的 `openDialog` 在查找面板开着时第一次画不出来，关上时又把查找面板一起清掉（UR-066）。
- **依赖的 SDK 行为**：
  - 处理函数里执行的 mutation 带上这条命令的 id 作 `trigger`（core 的 `_attachMutationTrigger`），撤销栈与选区靠它，所以变更必须在 COMMAND 里执行；
  - 保留动作带 `customRanges` 时，SDK 先在两端把区间拆开，再把落在里面的整个换掉，给空的就是去掉；
  - `mergeContinuousRanges` 去掉 id 里 `$` 起的部分，合并相邻且地址相同的几截，再重新编号。contracts 的 `checkDocLinkRange` 据此放宽 id 的写法。
- **不打补丁**。`@univerjs/design` 的 `Button`、`Input` 加进公开值的白名单（`eslint.config.ts`），平台的对话框用它们画。
- **测试**：`internal-api/` 下 `commands`、`doc-menu`（用 docs-hyper-link-ui 真实的菜单表）、`doc-link-edit`（真实的 JSONX 执行与撤销）、`doc-view` 各一份，`doc-links/link-policy.test.ts` 用真实的 docs 插件走完整流程；E2E `specs/doc-editor/links.spec.ts`。
- **移除条件**：上游的表单改用可以由宿主给出的地址规则、写不成时留着输入，并修复 UR-055 之后，再评估退回 SDK 的表单。UR-066 修好之后，`doc-dialog.ts` 可以退回 Facade 的写法：`doc-dialog.test.ts` 有一条核对 SDK 的那两处，改了会先失败。

## M6-P4 S4 的补充：接管文字文档插入图片的命令（2026-12-26）

- **问题**：SDK 插入图片的流程有五处不能用：全部图片并行上传；另建 `Image` 加载地址量尺寸，绕过平台的读取；落点在点击时记下，上传期间改了正文就过时；段落把手设下的插入位置既不用也不清；空白文档的第一张落在第二段（[S4 spec](../v0.1/M6-文字文档/specs/P4-S4-图片.md) §1）。命令都按 id 执行，照 S3 换掉处理函数，不打补丁。
- **新增登记**（`common.ts`）：
  - `insertDocImage`（`internal-api/doc-image-edit.ts`）：拼出插入一张图片的变更，占位、图片数据与先后在同一次里。不用 core 的 `BuildTextUtils.drawing.add`：它把位置 0 改成 1，也不能单独成段；
  - `docOffsetAfter`、`docRangesAfter`（`internal-api/doc-offsets.ts`）：用 docs 公开的 `transformDocumentTextRanges` 换算一次变更之后的偏移与选区；
  - `docCellsSelected`、`onDocSelectionChange`、`flushDocHistory`（同一个文件）：选中的是不是几个单元格；选区变了的通知；把攒着的键入先收进历史；
  - `onDocBodyChange`（同一个文件，审查之后加的）：正文每变一次的通知，换算插入位置用。原来听命令执行之后的事件：SDK 的排版也听它、排在前面，排版抛错时平台收不到这一次，却收得到接着退回的那一次，记着的位置就偏了；
  - `platformImage`、`fitImageSize`（`internal-api/image-size.ts`）：插入之前对地址与尺寸的核对与缩放，从表格的 `image-input-insert.ts` 抽出来共用。
- **新增登记**（`common-ui.ts`）：
  - `installDocImageKeys`（`internal-api/doc-image-keys.ts`）：选中图片之后补上另一个删除键，加上 Esc；
  - `keepImageLeftOnWrap`（`internal-api/doc-image-wrap.ts`）：图片由嵌入型改成浮动时，按排版结果重写水平位置，留在画面上原来的地方（UR-057）。S10 改为接管整条命令，这一项去掉，见下；
  - `hideDrawingArrange`（`internal-api/drawing-panel.ts`）：把 drawing-ui 登记的组件 `drawing-ui.arrange` 换成什么也不画的，收起侧栏的“层级”；
  - `replaceDocMenuButton` 多收三样：与键不同的命令、执行时的参数、平台自己算的禁用（一订阅就先算一次）；
  - `selectedDocImages`、`deselectDocImages`（`internal-api/doc-image-selection.ts`，审查之后加的）：选中的是哪几张图片，取消选中。SDK 选中图片时让文字选区盖住占位，反过来文字选区去了别处图片仍算选中，平台据此取消（S4 spec §6.5）；
  - `docCaretInView`（`internal-api/doc-view.ts`，审查之后加的）：光标在画面里露出来没有。看不见时插入图片的变更带 `isEditing: false`，画面不被拉回光标处（S4 spec §4.4）。
- **依赖的 SDK 行为**：
  - 变更带着 `textRanges` 执行时，SDK 当即按它更新选区；给空的就不动选区；`isEditing` 不写算真，为真时把光标滚进画面；
  - `docRangesAfter` 用的换算两端同一个方向，选中了内容的，末端由平台换另一个方向再算一次；
  - 变更执行之后，SDK 按路径认出新加、去掉的图片，再交给画面（`getAddOrRemoveDrawings`）；
  - 焦点在对话框、查找框这类输入框里时，SDK 刷新选区不抢焦点（`_shouldPreserveExternalFocus`）；
  - 隐藏输入框得到焦点时，SDK 当即让图片响应点击（UR-056）；`doc.command.move-inline-drawing` 只带 `needRefreshDrawings` 时只重画图片（P3 起表格守卫就用；UR-058 起初也用它，S10 起改为补排一次）；
- **测试**：`internal-api/` 下 `doc-image-edit`（与 SDK 自己的写法逐项对照）、`doc-offsets`、`doc-image-keys`、`drawing-panel`、`image-size` 各一份，`doc-images/image-policy.test.ts` 用真实的 docs 插件走完整流程；E2E `specs/doc-editor/images.spec.ts`。
- **移除条件**：上游逐张上传、按上传的响应定尺寸、插入那一刻再定位置，并且会用、会清段落把手的位置之后，再评估退回 SDK 的流程。点图片之前先放回焦点（`image-click-focus.ts`）另看 UR-056：单元测试用的是替身，看不出上游改了；升级时去掉它，`images.spec.ts` 的“第一次点图片就选中它”照样通过就不用留。

## M6-P4 S5 的补充：文字文档粘贴的入口与拖放的位置（2026-12-26）

- **问题**：粘贴图片文件时，SDK 不收图片却仍插入一个空段落；拖文件进来，浏览器会打开它、离开当前页面（[S5 spec](../v0.1/M6-文字文档/specs/P4-S5-图片的粘贴与拖放.md) §1）。
- **新增登记**（`common-ui.ts`）：
  - `interceptDocPaste`（`internal-api/doc-clipboard.ts`）：在剪贴板服务的实例上包一层 `legacyPaste`。键盘、右键、段落把手与“粘贴选项”最后都到这一个方法。例外：浏览器不给用剪贴板接口时（用 http 访问），右键与段落把手贴的是本页刚复制、留在内存里的那一份，不经过它；清洗照常，只少了分流与说明，正式部署是 HTTPS，碰不到；服务自己的钩子要等内容转成正文之后才看得到，也不能取消；
  - `placeDocCaretAt`（`internal-api/doc-view.ts`）：把光标放到页面上的一点。用 docs-ui 在触屏上点一下正文时的同一个调用（`DocSelectionRenderService.setCursorManually`），选中的图片先取消选中。键盘焦点在别的输入框里时 SDK 避让，要回到正文就再用一次 `focusDoc`。
- **依赖的 SDK 行为**：`legacyPaste` 经 `this` 调用，“下一次按纯文本”的标记在它里面同步取走，所以要交给 SDK 的当即就交；SDK 的键盘粘贴只收四种图片（没有 GIF），所以键盘的分流在页面的捕获阶段做，不等到这里。
- **测试**：`internal-api/doc-clipboard.test.ts`、`doc-view.test.ts`，`doc-paste/`、`doc-images/image-transfer.test.ts`，接线在 `doc-content.test.ts`；E2E `specs/doc-editor/image-transfer.spec.ts`。
- **移除条件**：SDK 的剪贴板服务给出能在转换之前取消的钩子。

## M6-P4 S6 的补充：文字文档的粘贴与复制（2026-12-26）

- **问题**：SDK 把网页的 HTML 转成正文时丢内容（空行、删除线、`h6`），编号与链接会错位，多行代码块会让整份文档存不了（UR-060）；内部片段由任何网页都能伪造，不经清洗就写进文档；复制表格里的几格，贴出来的下标是错的（UR-059）。
- **决定**：转换与清洗由平台做，SDK 的剪贴板服务只换掉用得到的几处，“粘贴选项”、本页刚复制的内容仍由它处理（[S6 spec](../v0.1/M6-文字文档/specs/P4-S6-粘贴与复制.md) §2）。
- **新增登记**（`common-ui.ts`）：
  - `replaceDocHtmlConverter`、`hookDocClipboard`、`transformCopiedHtml`（`internal-api/doc-clipboard.ts`），连同 S5 的 `interceptDocPaste`。其中 `replaceDocHtmlConverter` 换的是服务的**私有字段** `_htmlToUDM`。平台此前没有换过 SDK 的私有字段，这是第一处；接受的理由：SDK 没有别的入口，换在这里，同页复制、内部片段与粘贴选项的切换都仍由 SDK 处理；字段不在时打开编辑器就抛错，不会悄悄用回 SDK 的转换；
  - `undoBrokenDocPaste`（同一个文件，审查之后加的）：包一层服务的**私有方法** `_paste`，方法不在时同样抛错。它自己接住排版抛出的错误、只交回 false，正文却已经改了；平台看到它说没成、历史却多了一项，就退回这一项（`rollback`），用户的上一步不动。它写的时候清空了重做，“粘贴选项”换一种方式时 SDK 正要重做先前贴的那一次，平台把那一项放回去。退回的变更写明 `noHistory`：抛错的命令留在执行栈上（UR-005），不写的话这次退回也会记成一步历史，撤销一次又把它带回来；
  - `docLayoutFailed`（`internal-api/doc-view.ts`，审查之后加的）：打开之后 SDK 排出来了没有。SDK 创建文档时排版抛错，渲染单元没有登记上，生命周期却照样走到渲染完成；
  - `DOC_FRAGMENT_TYPE`、`dropDocFragment`（同一个文件）：SDK 复制时写进剪贴板的完整片段，一份是自己的类型，一份编码之后放在 HTML 的注释里。两个写法 SDK 都没有导出；
  - `docTextArea`（`internal-api/doc-view.ts`）：排版结果里正文的宽与左边的页边距（S10 之前叫 `docContentWidth`，只有宽）；
  - `genTableSource`：docs-ui 公开导出的新建表格的数据。
- **新增登记**（`common.ts`）：
  - `createParagraphId`、`createSectionId`、`generateRandomId`、`validateDocBodyStructure`：core 公开导出，`doc-paste/doc-fragment.ts` 拼正文用；
  - `namedColor`、`pasteListType`、`orderedListType`、`PASTE_LIST_TYPES`（`internal-api/paste-values.ts`）：有名字的颜色与预设的编号；
  - `docImageDrawing`（`internal-api/doc-image-edit.ts`）、`docPartialCellsSelected`、`docSelectionKey`（`internal-api/doc-offsets.ts`）。
- **去掉登记**：`IDocClipboardService` 不再直接交出去，只剩上面几个窄接口；P2 的 `profile/doc-paste-policy.ts` 随过渡期结束删去。
- **依赖的 SDK 行为**：
  - 转换器每次粘贴现取；内部片段、HTML 注释里的片段、本页刚复制的那一份都优先于它；
  - `onBeforePaste` 能改正文与随它的数据，不能取消；`doc.command.inner-paste` 不看正文是不是空的，所以空的在执行前取消；
  - `inner-paste` 收 `tableSource` 与 `drawings`，不收 `lists`：文档自己定义的编号带不过去，换成预设的。
- **测试**：`internal-api/` 下 `doc-clipboard`、`paste-values`、`doc-view`、`doc-offsets`；`doc-paste/` 各模块一份，另有随机拼的内容；E2E `specs/doc-editor/paste.spec.ts`。SDK 升级时先看 `replaceDocHtmlConverter` 与这份用例。
- **移除条件**：SDK 给出替换 HTML 转换的公开接口之后，不再动私有字段；转换与清洗的规则是平台策略，留着。例外是 UR-059：上游修好的那次升级里就要去掉 `copied-cells.ts` 的后移，否则移两次，链接又错位。它的单元测试用 1.0.1 的手写数据，看不出上游改了；每次升级都要跑 `paste.spec.ts` 的“表格里的几格”。

## M6-P4 S10 的补充：浮动图片的位置与绕排（2026-12-26）

- **问题**：SDK 1.0.1 的浮动图片在连续版式里，画、绕排、拖动与段落的起点各按各的算法：图片压着字，松手之后跑到别处，拖动之后接着打字还会改坏正文（[S10 spec](../v0.1/M6-文字文档/specs/P4-S10-浮动图片的位置与绕排.md) §2、§3，UR-068～UR-073）。
- **决定**：不打补丁。平台写进文档的浮动位置只有一种：水平以页边距为准、竖直以段落为准，1.0.1 里只有它几处一致。改环绕方式的命令照 S3 接管；拖动的命令照旧，执行前改写它带的位置与占位；两样改完都再量一遍，竖直差多少补多少，合成一步撤销。图片的数据每变一次，比排版新就补排一次，SDK 排过的请它把图片重画一次。写的都是绝对的值，上游改好之后不会多算。
- **新增登记**（`common.ts`）：
  - `changeDocImages`、`DOC_IMAGE_WRAPS`、`isDocImageWrapStyle`、`floatingImagePosition`（`internal-api/doc-image-edit.ts`）：几张图片的环绕方式、位置与占位在同一次变更里改；
  - `isPlacedFloating`、`changesDocImages`（同一个文件，审查之后加的）：位置已经是平台的写法没有；一次变更动了图片的数据没有，只打字、只改格式的不去看排版；
  - `afterCommand`（`internal-api/commands.ts`）：命令执行完之后通知，排在 SDK 自己的监听后面。Facade 的 `CommandExecuted` 排在前面，那时 SDK 还没有重新排版。
- **新增登记**（`common-ui.ts`）：
  - `docImageLayout`、`relayoutChangedImages`（`internal-api/doc-image-layout.ts`）：从排版结果、从画布读图片的位置，段落的起点；补排一次，交回排了没有；
  - `coverDocImages`（`internal-api/doc-image-selection.ts`）：把文字选区盖到图片的占位上；
  - `hideDocDrawingPosition`（`internal-api/drawing-panel.ts`）：图片侧栏去掉“位置”；
  - `docTextIn`、`laidOutLines`（`internal-api/doc-drawing-rect.ts`）：一个矩形里画着哪些字，只给测试用。
- **去掉登记**：`keepImageLeftOnWrap`。
- **依赖的 SDK 行为**：
  - 图片的 `aLeft`、`aTop` 与各行的 `top`、`lineHeight` 是排版结果里的字段，不是公开的约定；
  - 以页边距为准的水平位置在连续版式里多加一个页边距。上游改掉时已有文档要换算（DEF-105）；
  - 变更之后，SDK 重新排过的图片数据与快照里的是同一个对象，没有排过就不是；
  - 我们的文档总是一次排完、当即排完，命令执行完的通知里读到的就是新的排版结果；
  - 带 `debounce: true` 的几次变更合成一步撤销，`flushPendingChanges` 收口；
  - 图片侧栏是一个 `div`，里面依次是三块。
- **测试**：`internal-api/doc-image-layout.test.ts` 在 jsdom 里跑 SDK 真实的排版，钉住上面几条；`doc-images/image-float.test.ts`；E2E `specs/doc-editor/image-float.spec.ts`。SDK 升级时先看这三份。
- **移除条件**：上游修好 UR-057、UR-058、UR-068～UR-073 之后，退回 SDK 的两条命令；位置的写法与 DEF-105 一起定。

## M6-P4 S11 的补充：接管文字文档表格的行列命令（2026-12-27）

- **问题**：合并的格子只能随粘贴进来，SDK 画得对，它的四条行列命令与 Tab 却不看合并：增删之后合并的范围对不上，删行时丢字，Tab 停住；右方插入列还把底色、边框错开一列（[S11 spec](../v0.1/M6-文字文档/specs/P4-S11-合并的格子与行列命令.md) §1，UR-077～UR-079）。
- **决定**：不打补丁。五条命令照 S3 换掉处理函数，要改哪几处由平台算好，正文与表格的属性在同一次变更里改，一步撤销。没有合并的表格，改出来的正文与属性、插入之后的光标都与 SDK 自己的命令相同；删除之后光标放在顶上来的那一格，SDK 总放回第一格。删除表格仍是 SDK 的。
- **新增登记**（`common.ts`）：
  - `editDocTable`、`emptyDocCells`、`copyDocContent`、`docContentIds`，类型 `DocBodyPatch`、`DocContentIds`、`DocTablePatch`（`internal-api/doc-table-edit.ts`）：拼一次变更；空格子的正文；一段正文的拷贝，段落与链接换新的 id；正文里已有的 id，一次改动只收一遍；
  - `docSelectedCells`（`internal-api/doc-offsets.ts`）：选中的是哪几行哪几列，按画出来的范围。
- **依赖的 SDK 行为**：
  - 合并写在左上角的一格（`rowSpan`、`columnSpan`），被盖住的格子也在数据流里，两项都写 0；
  - 矩形选区的 `startRow` 等四项已经按合并扩过；`startOffset`、`endOffset` 由补丁 UR-080 改成同一个范围（见 M6-P4 S7 的补充）；
  - `getBodySliceForTextXAction` 只收整个落在一段里面的表格；撤销插回来的段落遇到已有的 id 会换一个。
- **测试**：`doc-tables/` 三份（真实的变更、撤销与排版，另有随机的一串命令），`internal-api/doc-table-edit.test.ts`；E2E `specs/doc-editor/table-merges.spec.ts`。SDK 升级时先看 `table-policy.test.ts` 里与 SDK 对照的几条。
- **移除条件**：上游的命令认得合并、规则与 S11 spec §3 相当之后，退回 SDK 的。

## M6-P4 S7 的补充：十处补丁（2026-12-27）

需求方 2026-12-27 定：前面几步与审查查出、平台这边没有合适地方处理的十处 SDK 1.0.1 缺陷，都补丁修 SDK（[S7 spec](../v0.1/M6-文字文档/specs/P4-S7-SDK补丁与真实样本.md)）。打补丁的包仍是 18 个。上游最新的 1.7.0 里只有 UR-062、UR-067 修好了，升级代替不了这些补丁。

- **docs-ui**（ES、CJS 对称，说明文件 `patches/univer-native-focus.json`）：
  1. **UR-061**：`InnerPasteCommand` 算“删掉选中的文字”时改传原文的正文，与同一个包里键入、回车、替换的写法一致。原来传的是粘贴进来的正文：里面表格每一格的段落结尾受保护、不许删，原文里同一位置的字就留了下来；里面有编号时，编号落到原文的另一段上。
  2. **UR-062**：段落把手的菜单等下一次选区变化，由 `first()` 改成 `take(1)`。编辑器先销毁时，前者抛出没有人接的 `EmptyError`。
  3. **UR-063**：`getClipboardPlainText` 在表格结束、后面还有内容的地方换行。原来“仅保留文本”时，表格的最后一格与下面的文字连在一起。
  4. **UR-075**：`getDocRangeInsertOffset` 算换掉选区之后写进去的位置时，整张表格往前数 3（表格、行、格的开始标记随表格删掉），到最后一行为止的几行往前数 1（那里没有格子了，写在表格后面）。另收一个正文的参数，算写在哪里的两处调用都传；输入法命令自己的一处只看那个位置的格式与链接，不传，照旧取选区的开头。原来一律取选区的开头：写到后面的字里，字不够多时写到正文末尾的分节符后面，画面上看不见，服务端也不收，这份文档从此存不上。
  5. **UR-080**（与下面 engine-render 的一处合起来修好）：`RectRange` 新增 `getAreaOffsets`，选区碰到合并的格子时按画出来的范围给偏移：选中整行是一个范围，否则每行一个，形状与没有合并时一样。交出选区的三处都用它；重新应用选区时，每行一个的范围各自扩成整块，只留一个。方向键改看这一格有没有真的排出来（`_isRenderableCursorOffset` 用 `findNodeByCharIndex`），照旧跳过被盖住的格子。原来交出去的是鼠标起止的两点，退格、剪切、复制、改格式、粘贴只管高亮的一部分。没有碰到合并的格子时，结果逐项不变。
- **drawing-ui**（只改 ES，说明文件 `patches/univer-images.json`）：
  6. **UR-064**（DEF-100）：图片浮动工具栏的下拉（`ToolbarDropdownButton`）打开着时不显示按钮的提示框；打开时记下焦点所在的元素，关上时焦点落空就还给它。做法同 design 的 UR-048。安装文件的首行说明同时补上 UR-050 与这一处（P3 审查 R8）。
- **ui**（同上）：
  7. **UR-065**：画布上弹出层的位置，一帧里取第一个值，也取最后一个（`throttleTime` 的 `leading`、`trailing`）。原来只取第一个：粘贴引起滚动时，弹出层停在滚动之前算出的位置，那里在画布外面，就不显示。
- **engine-render**（同上）：
  8. **UR-067**：挨着的几张嵌入型图片不再并成一组，一行放不下就折到下一行；浮动图片的占位（宽度为 0）照旧与旁边的图片同组。
  9. **UR-074**：一行放不下的词一个字一个字地排，不再每排一行递归一层；末尾的空格与段落结尾留在一起，与上游后来的写法相同。收集一个词、把一组字放进一行时，也不再把全部的字当作一次调用的参数。原来词长到要排几百行，或者不换行的单元格里有十几万个字母时，栈溢出：这时正文已经改了，画面排不出来，再打开也是空白。
  10. **UR-076**：紧挨在表格下面的那一段，只改文字时从 `contentStartIndex` 数位置（`DataStreamTreeNode` 的 `insertText`、`minus`）；字正好写在表格开始处时退回去重新整理全文。原来从表格开始的地方数，打的字排到段落结尾后面，删掉的字还画着，而正文是对的。
  11. **UR-080** 的另一半：`findNodePositionByCharIndex` 遇到被合并盖住的格子，用盖住它的那一格的开头。这些格子不参加排版，原来找不到位置，经过表格的选区就整个丢掉：最后一格被合并掉的表格从外面拖不中、全选选不中，全选再复制少掉整张表格。
- **跨模块**：docs-ui、ui、engine-render 两类编辑器共用。
  - 单元格编辑器与编辑栏：选中一段再粘贴，走的就是 UR-061 改的命令，结果不变（`specs/editor/paste-images.spec.ts` 的两条对照）；单元格编辑器粘贴时只取纯文字、不带进表格，用不到 UR-063、UR-075、UR-080；
  - 弹出层：表格编辑器里链接、批注、数据验证的浮层同样取最后的位置；
  - 文字排版：表格里自动换行的富文本单元格、单元格编辑器同样。原来富文本单元格里有很长、不能断开的词时，整张表格一片空白（M5 已交付的范围），随之修好。表格的单元格图片一格只有一张，UR-067 不影响它；单元格的富文本里没有表格，UR-076 也不影响它。
- **测试**：
  - 真实 SDK 的单元测试，补丁之前有效失败：`internal-api/doc-paste-selection.test.ts`（UR-061）、`doc-table-selection.test.ts`（UR-075、080）、`doc-tables/table-selection.test.ts`（UR-080，走 SDK 真实的选区服务，另有随机造的一批）、`ui-canvas-popup-last-position.test.tsx`（UR-065）、`engine-render-inline-images-wrap.test.ts`（UR-067）、`engine-render-long-word.test.ts`（UR-074）、`engine-render-behind-table.test.ts`（UR-076，另与重新打开的排版逐字比较）；
  - 浏览器用例，补丁之前在 Chromium 上失败：`specs/doc-editor/paste.spec.ts`（UR-061、063、065、074）、`images.spec.ts`（UR-064）、`image-transfer.spec.ts`（UR-067）、`extras.spec.ts`（UR-062）、`table-edges.spec.ts`（UR-075、076）、`table-merges.spec.ts`（UR-080）、`specs/editor/capabilities-formatting.spec.ts`（UR-074 的表格一条）。
- **移除条件**：上游修复同一处之后，须通过上述用例，再逐项移除。UR-062、UR-067 在上游 1.7.0 已经修好，升级到那一版时先试着去掉；UR-064、UR-074 只修了一半。上游记录见 `docs/upstream/` 的同号文件。UR-074 移除之后，粘贴退回去的兜底（`undoBrokenDocPaste`、`docLayoutFailed`）仍留着：别的原因排不出来时照样要用。UR-075 移除之后，“写坏正文末尾的变更不执行”（`doc-table-paragraph-guard.ts`）同样留着。

## M6-P5 S1 的补充：查找的结果回来得晚（2026-12-27）

- **新登记** `keepCaretOnLateFind`（`internal-api/doc-find.ts`，经 `common-ui.ts`）：文字文档的查找框停下输入 500 毫秒才搜，搜完就把正文的选区改成第一处、画面滚过去，不看用户有没有回到正文，接着打的字换掉了找到的词（UR-082，DEF-106）。
- **做法**：查找服务有登记提供者的公开接口（`IFindReplaceService.registerFindReplaceProvider`）。docs-find-replace 在 SDK 的“稳定”阶段才登记，所以在登记的那一刻包一层 `find`；搜完、正文改动之后重新匹配时，SDK 自己挪的那几次（`moveToNextMatch` 不带 `loop`），键盘焦点已经在这份文档的隐藏输入框里，就加上 SDK 自己的 `noFocus`，只更新个数与高亮。用户按“下一处”“上一处”带着 `loop`，照旧跳过去。阅读与编辑都装。
  - S1 只认 `stayIfOnMatch` 的那一次，漏了退路：光标后面没有要找的词时，SDK 另以 `{ ignoreSelection: true }` 从头找，不带 `noFocus`。S7 的审查查出，补上。
- **不打补丁的理由**：`FindModel`、`IFindMoveParams` 与提供者都是公开的类型，`noFocus` 正是为“不该抢焦点”留的，SDK 在正文改动之后重新匹配时已经这样用。
- **测试**：`doc-find.test.ts`（真的查找服务）、`doc-editor.test.ts`；E2E `specs/doc-editor/find-replace.spec.ts` 的“查找还没搜完就回到正文”与“把最后一处改成别的字”。
- **移除条件**：上游搜完时自己看焦点在不在正文里之后，去掉这一层，上面的浏览器用例仍须通过。

## M6-P5 S3 的补充：历史预览按类型引用公开入口（2026-12-27）

历史预览原来在组装入口 `start.tsx` 里静态引用 `index.ts`，只有表格。文字文档也能预览之后，改为与编辑器页相同的做法：知道这份历史是哪一类，才引入那一类的分块。

- 分块的根各一个：`sheet-preview.ts` 引用 `index.ts`，`doc-preview.ts` 引用 `doc.ts` 与 `load-errors.ts`，各用各的，不能互引。组装入口、控制器与装配表（`preview-editors.ts`）都不引用编辑器，由 lint 与 `tools/src/lint/doc-editor-closure.test.ts` 核对。
- “这种失败还能不能预览”由分块的根判定（`isDataFailure`）：组装入口不认识任何一类编辑器的错误。
- 只读打开用的是同一个 `createDocEditor`、`createSheetEditor`，适配层没有为预览另开接口。

## M6-P6 的补充：裁剪过的图片、把手里的命令、点了没反应的菜单项（2026-12-28）

- **问题**：逐个核对看得见的入口时查出的几处，SDK 1.0.1 的做法不对，而命令、菜单与服务都够得着，不用打补丁：
  - 裁剪过的图片一改尺寸，裁剪范围对不上（[UR-083](../upstream/UR-083-crop-range-not-scaled-with-size.md)）；裁剪框开着就退出编辑，刚裁的丢掉；裁剪框开着时页面重新居中、撤销图片的缩放，框留在原地（[UR-088](../upstream/UR-088-crop-frame-stays-when-page-recenters.md)）；
  - 把手菜单里的几条命令，没有落在把手对着的那一块上（[UR-085](../upstream/UR-085-table-handle-insert-below-lands-after-next-paragraph.md)、[UR-087](../upstream/UR-087-handle-cut-copy-delete-act-on-caret-paragraph.md)）；
  - 右键菜单与分割线的把手各有一项点了没有反应（[UR-084](../upstream/UR-084-paste-options-in-context-menu-does-nothing.md)、[UR-086](../upstream/UR-086-divider-handle-colors-do-nothing.md)）；
  - “搜索功能”列得出把手菜单里的标题与缩进，选了却只抛错：那三条没有登记成命令（[UR-089](../upstream/UR-089-feature-search-lists-unregistered-commands.md)）。
- **新增登记**（`common-ui.ts`）：
  - `scaleDocImageCrops`、`keepDocImageCrops`、`docImageCropOpen`（`internal-api/doc-image-crop.ts`）：把裁剪范围接进改尺寸的同一次变更；SDK 摆好图片之后，照数据放回画布上的裁剪范围，正在裁剪的让裁剪框始终框着图片上的同一块；裁剪框开着没有；
  - `docHandleBlock`、`moveDocCaret`（`internal-api/doc-handle.ts`）：把手的菜单正用在哪一段、哪一张表格上；挪光标，画面不跟着滚；
  - `hideDeadDocMenuItems`（`internal-api/doc-menu.ts`）：照菜单的层级只藏一处，别处同一个键的照旧。
- **新增登记**（`common.ts`）：
  - `setDocInsertPosition`（`internal-api/doc-insert-range.ts`）：替表格的把手补记插入位置；
  - `addCommand`（`internal-api/commands.ts`）：补登记一条 SDK 的菜单里有、却没有登记的命令。SDK 自己登记了就抛错，提醒去掉平台的。
- **依赖的 SDK 行为**：
  - **先后**：docs-ui 的菜单表、drawing-ui 对图片服务的订阅，都在插件的 `onRendered` 里才有。藏菜单项、放回裁剪范围要排在它们后面，所以装在渲染完成之后（`DocContent.rendered`），早了会被盖回去；
  - 裁剪框是画布上的一个对象，名字是图片的键加 `-crop`。确定时先交出结果，文档当场改写、图片当场重摆，最后才去掉它。所以“正在裁剪”只算到确定的命令执行之前：按裁剪框在不在来认，会把刚裁好的图片又画成整张；
  - 段落菜单服务公开 `activeTarget`（把手对着哪一块），命令执行完才清掉；版面交互服务公开 `isActive`，鼠标进了把手或它的菜单时为真。“搜索功能”列得出同样的命令，靠它分清是从哪里来的；
  - `DocSelectionManagerService.replaceDocRanges` 当场生效。把手菜单里的样式、列表、对齐本来就这样先换选区再执行。
- **测试**：`doc-image-crop`、`doc-handle`、`doc-menu`（docs-ui 真实的菜单表）、`doc-insert-range` 各一份，`doc-images/image-crop.test.ts`、`doc-block-handle.test.ts` 用真实的 docs 插件；E2E `image-adjust`、`entries`、`extras`、`clipboard-entries`、`feature-search` 五份。核对画出来的颜色见 `tests/e2e/support/crop-colors.ts`。`doc-image-crop.test.ts` 用 SDK 真实的画布、把手与裁剪控制器（没有导出，从插件登记的依赖里取）：照它写的替身漏过“确定时先重摆图片、后去掉裁剪框”这一步，是浏览器用例查出来的。
- **移除条件**：上游修好对应的一处，去掉这一处之后上述浏览器用例仍通过。裁剪框开着就退出编辑那一处与上游无关，留着。

### 需求方 2026-12-28 的决定：两处补丁、裁剪框两类编辑器共用

打补丁的包仍是 18 个，都在已有的补丁里加。

- **design（UR-048 的补充，DEF-111）**：对话框打开之前的焦点元素，改在渲染“由关变开”的那一刻记。原来只在 Radix 的 `onOpenAutoFocus` 里记，里面有输入框自己取走焦点的对话框（两类编辑器的“搜索功能”）不会通知它，关上之后接着打的字丢了。还给谁、什么时候不还照旧。说明文件 `patches/univer-dialog-focus.json`。
- **docs-ui（UR-091，DEF-114）**：`disableMenuWhenNoDocRange` 一订阅就按现在的选区先算一次。说明文件 `patches/univer-native-focus.json`。
- **不打补丁的一处**：`keepCropFrame`（`internal-api/image-crop-frame.ts`，经 `common-ui.ts`）从 `doc-image-crop.ts` 里分出来，两类编辑器共用。图片摆在哪里、多大只看画布上的结果，裁剪范围照数据放回画布；由调用处说明这类编辑器里 SDK 重摆图片之后的通知是哪几种。表格退出编辑之前先关上裁剪框、写进去（DEF-113）。
- **拖图片自己**（产品代码的复验 N1）：裁剪框开着时，SDK 一松手就把画着的整张写进数据。`keepCropFrame` 另听画布把手的 `changeStart$`、`changeEnd$`，这期间写位置与尺寸的四条命令不让执行（`cancelCommands`，`internal-api/commands.ts`：命令执行之前先问，与 Facade 的取消一样抛 `CanceledError`）；转图片时只把角度写进数据，怎么写由调用处给。`changeEnd$` 在按下之后才订阅：SDK 各处的订阅都更早，轮到平台时它们已经写过了。
- **跨模块**：design、docs-ui 两类编辑器共用，表格的对话框、查找、面板编辑框、图片用例一起回归（Chromium 159 条）。
- **测试**：`design-dialog-focus.test.tsx` 加 4 条、`doc-format-menu-disabled.test.ts`、`image-crop-frame.test.ts`；浏览器 `doc-editor/feature-search`、`editor/dialog-focus`、`editor/image-crop`。都先看到失败。
- **移除条件**：同各自的 UR。

### 需求方 2026-12-29 的决定：Codex 评审查出的三处（UR-092～UR-094），复验时查出的两处

打补丁的包仍是 18 个，都在已有的补丁里加。

- **find-replace（UR-092，DEF-116）**：`FindReplaceModel` 记下上次搜索用的条件，面板上现在的与它不同就作废；经 Facade 查找没有面板，比查找词本身。ES 与 CJS，说明文件 `patches/univer-find-replace-focus.json`。
- **docs-ui 与 ui（UR-093，DEF-117）**：浏览器没有让写剪贴板时，`IClipboardInterfaceService.write` 交回 `false`；剪切据此不删，等写的时候正文变了也不删。`write` 的声明没有改，只有剪切看它。docs-ui 是 ES 与 CJS（`patches/univer-native-focus.json`），ui 照 ADR-022 只改 ES（`patches/univer-images.json`）。
- **drawing-ui 与 engine-render（UR-094，DEF-118）**：图片的裁剪范围记的是图片自己的上下左右；`Image` 加 `shownSrcRect`，给出画面上的，裁剪框的打开与写回按它换算。照 ADR-022 只改 ES。平台的 `keepCropFrame` 另认翻转。
- **engine-render（UR-095，DEF-120）**：图片的把手拖过边线之后，宽高从边线量起，照上游 1.7.0 的公式；整张已经在边线外面的不夹，1.7.0 没有这个条件。
- **不打补丁的一处（DEF-119）**：`scaleSheetImageCrops`（`internal-api/sheet-image-crop.ts`，经 `ui.ts`）让表格里裁剪过的图片在不拖把手改大小时，裁剪范围跟着变。换算与文字文档共用（`crop-range.ts`），横竖各算各的；随单元格改大小的一条用 SDK 留的扩展口 `SheetDrawingTransformPlanService`。横跨的行列全隐藏时 SDK 把尺寸算成 0，裁剪范围不动，再显示时同最近一次看得见的尺寸比。
- **跨模块**：五个包两类编辑器共用，查找替换、剪切、裁剪的用例两边一起回归。
- **测试**：`find-replace-conditions.test.ts`、`doc-cut.test.ts`、`image-crop-frame.test.ts`、`sheet-image-crop.test.ts`、`engine-render-page-edge.test.ts`；浏览器 `doc-editor/find-replace`、`doc-editor/clipboard-entries`、`doc-editor/image-adjust`、`editor/features`、`editor/capabilities-formatting`、`editor/image-crop`。都先看到失败。
- **移除条件**：同各自的 UR。

### 需求方 2026-12-29 的第二条决定：复验查出的四处（UR-096～UR-099，DEF-121～DEF-125）

打补丁的包仍是 18 个，都在已有的补丁里加。

- **find-replace（UR-097，DEF-123）**：新的一次查找换掉全部模型之后，马上放掉上一次的那个；一处也没有找到时，“当前这一处”也清掉。ES 与 CJS，说明文件 `patches/univer-find-replace-focus.json`。两类编辑器共用。
- **不打补丁的一处（UR-098，DEF-124）**：`removeRowsAroundFiltered`（`internal-api/filtered-row-removal.ts`，经 `ui.ts`，编辑时装）接管 `RemoveRowByRangeCommand`。筛选着删一段连着的行，由下往上逐段删，每一段都经 `SheetInterceptorService` 问一遍各个插件，合成一步撤销。公式与筛选自己会避开筛掉的行，照旧整段问一次：公式经 `UpdateFormulaController` 的私有方法 `_getUpdateFormula`，它不在时打开编辑器就报错；筛选的按三种变更的 id 认。逐段问它们，看得见的行零散成几百段时会卡几十秒。冻结只认“整行”的范围，而且一被问到就当场重画，所以逐段问时带着整行的标记，为筛选整段问的那一次不带。当中没有筛掉的行时，照旧执行 SDK 自己的。
- **core（UR-099，DEF-125）**：`sliceMatrixArray` 留着空位，撤销删行、删列时行高、列宽与隐藏回到原来的行列。照 ADR-022 只改 ES。
- **sheets-drawing、sheets-drawing-ui（UR-096，DEF-121、DEF-122）**：浮动图片只认格子，做法与理由见 ADR-022 的 M6-P6 补充。平台的 `scaleSheetImageCrops`（DEF-119）照旧接在摆放计划上；另改成按裁剪范围记住当时的大小：撤销、重做直接把裁剪范围换回去，不经过它，只记“最近一次有多大”会多乘一次。
- **测试**：`find-replace-conditions.test.ts`、`filtered-row-removal.test.ts`、`undo-removed-rows.test.ts`、`sheet-image-cells.test.ts`、`sheet-image-crop.test.ts`（都用真实的 SDK 插件、命令与撤销）；浏览器 `doc-editor/find-replace`、`editor/features`、`editor/filter-remove-rows`、`editor/image-cells`。都先看到失败。
- **移除条件**：同各自的 UR。

### Codex 评审（P3、P4）之后的改动（2026-12-28）

- **剪贴板**（`doc-clipboard.ts`）：
  - 另读剪贴板服务的 `_nextPasteMode`（`plainDocPasteNext`）。Ctrl/Cmd+Shift+V 只让 SDK 记下“下一次只要文字”，事件里没有写；平台分流之前先看它、把这一次的方式定下来，再明写着交给 SDK。
  - 排不出来退回时，历史服务的 `_undoStacks`、`_redoStacks` 照写进去之前整个放回（`keepHistory`）。原来只放回最近的一项重做。
  - 这三个字段不在时，打开编辑器就报错，不悄悄用回 SDK 的做法。
- **清洗之后什么也不剩的粘贴**按清洗的结果取消，不看命令里的正文：SDK 在 `onBeforePaste` 之后会给没有文字选区的粘贴补一个段落结尾，补的就是交给它的那一份正文，按它认。

### M6-P6 的公式补全（2026-12-31，DEF-173）

用户批准在 `@univerjs/sheets-formula-ui@1.0.1` 的已有补丁里处理 [UR-136](../upstream/UR-136-stale-function-suggestion-rewrites-formula.md)。托管 Mac 的 WebKit 首次保存时公式已经错了。本机 Chromium 受控复现时，单元格和编辑栏都已显示 `=SUM(A1:A2)`，回车却执行了候选命令，把公式改成 `=SUM(ACCRINT()`。第一次上传和读回都是这个结果。

**为什么改这里**　候选列表和替换位置由 `useFormulaSearch` 保管，接手按键的条件由候选组件注册。配置、插件、依赖注入和 Facade 没有提供按这一批候选核对原输入的入口。等到保存时，编辑器里的公式已经变了。直接关闭候选又会丢掉正常补全。

**决定**　生成列表时，从当前编辑器读取纯文本和光标，用这份文本分词。把编辑器、全文、光标、分词结果、节点下标和这一批候选一起保留。回车或 Tab 选择快捷键之前、点击候选时和实际替换之前，都核对当前编辑器、焦点、全文、光标和候选列表。候选过期后，回车和 Tab 交还给单元格，点击也不能写回。上下键和 Esc 仍能在本输入框里浏览或关闭可见列表。有效的候选仍按同一批的分词结果和下标补全。分词必须能逐字拼回对应的公式正文，保留的节点单独复制，避免别处修改共用缓存时连带改掉候选保存的引用。组件卸载或输入框销毁时及时退订，生成候选前要能取到文档，选用时仍须是同一份文档。保留 300 毫秒的等待，不改公式计算和保存流程。

**范围**　表格的单元格、编辑栏和面板公式框共用这套组件。沿用原插件，ES、CJS 两份入口做相同修改。桌面端与移动端共用生成候选的逻辑，各自注册快捷键，移动端没有实测。保留 UR-036 的范围高亮和 UR-037 的光标修复。打补丁的包仍是 18 个，摘要见 [补丁说明](../../patches/univer-range-highlight.json)。

**升级与回归**　升级时按 `useFormulaSearch`、`SearchFunctionFactory` 和 `MobileSearchFunctionFactory` 找到候选生成、快捷键和点击处理。仍有缺陷时在新版的 ES、CJS 两份入口重放对应改动，核对安装文件与补丁摘要。上游解决后，按 UR-136 列出的条件单独移除这一段。定向用例见 [formula-completion.spec.ts](../../tests/e2e/specs/editor/formula-completion.spec.ts)，原 [save.spec.ts](../../tests/e2e/specs/editor/save.spec.ts) 继续核对改依赖后立即保存的结果。

### M6-P6 的规则面板公式框（2026-12-31，DEF-174）

用户批准在 `@univerjs/sheets-formula-ui@1.0.1` 的已有补丁里处理 [UR-137](../upstream/UR-137-rule-formula-editor-focus.md)。两条原用例和本机点击时机对照见[面板焦点调查](../v0.1/M6-文字文档/reviews/P6-托管Mac面板焦点调查.md)。

**为什么改这里**　`FormulaEditor` 自己向 `IEditorService` 登记临时文档，决定是否保留宿主焦点。是否登记本框的快捷键由组件的 `isFocus` 决定，父层从它的 `onFocus` 接收通知。应用的菜单配置和 Facade 都没有接管这两处状态的接口。在页面拦截撤销会绕过当前输入框对撤销栈的选择。

**适用范围**　仅桌面组件注册时没有指定 `editorId`、挂在 `[data-u-comp="sidebar"]` 中，且 `ISidebarService` 可见并指向 `sheet.conditional.formatting.panel` 或 `DataValidationPanel` 的公式框。不能只看自动生成的编号，定义名称的公式框也会自动起编号。单元格和编辑栏有固定编号。范围输入框使用另一组件。

**决定**　上述面板的公式框注册时开启 `preserveHostFocus`，键盘输入仍由框内文档接收。松开时现场核对编辑器服务是否指向本框、本框是否有键盘焦点和活动选区。若已具备这些条件而面板还没激活，仍然设置组件状态并通知父层，保留光标或选区。父层回传聚焦状态时也避免再写一次选区。保留原有的嵌入交互、指针仍在选择时的保护和两帧焦点核对。本框的撤销、重做键设置 `NativeTextEditorShortcutBehavior.ALLOW_NATIVE`，让 docs-ui 的 `useKeyboardEvent` 核对按键目标确为本框。侧栏开着时，在名称框或编辑栏按撤销不再交给面板。本框执行命令后沿用 docs-ui 的 [UR-045](../upstream/UR-045-editor-undo-moves-focus-to-cell.md) 还焦点逻辑。

**升级和回归**　ES、CJS 对称修改，补丁包仍为 18 个，见[补丁说明](../../patches/univer-range-highlight.json)。升级时核对两处侧栏标识、DOM 标记、`FormulaEditor` 的注册和聚焦逻辑。按 [UR-137](../upstream/UR-137-rule-formula-editor-focus.md) 复验后决定撤掉还是在两份入口重放。保留 UR-036、UR-037、UR-136 各自的核对与退出条件。

### M6-P6 的数据验证面板与编辑框历史（2026-12-31，DEF-175）

用户批准在 `@univerjs/sheets-data-validation-ui@1.0.1` 的已有补丁里处理 [UR-138](../upstream/UR-138-validation-panel-history-owner.md)。[复现和保存对照](../v0.1/M6-文字文档/reviews/P6-编辑栏撤销与数据验证调查.md)表明，撤销编辑栏的输入会连带清除面板里尚未写进工作簿的条件。这违背了 [M5-P3 对不同历史的隔离要求](../v0.1/M5-表格能力与资源/specs/P3-S4-数据验证面板连续编辑.md)。

**为什么改这里**　待办队列和清理逻辑都在数据验证详情组件里，外部配置和 Facade 无法改变清理条件。靠公式框拦键会妨碍别的输入框撤销，提前提交也会改变原有的合并和拒绝处理。

**决定**　在 `DataValidationDetailInner` 中通过已有的依赖注入取得 `IContextService`。沿用 `core` 的 `LocalUndoRedoService._getFocusedUnitId` 的分界。聚焦单元为本工作簿且 `FOCUSING_SHEET` 和 `EDITOR_ACTIVATED` 没有同时为真时才处理。两者都为真时，`FOCUSING_FX_BAR_EDITOR` 只决定用编辑栏还是单元格的历史，面板都不干预。保留原有的一秒防抖、真正撤销工作簿前清待办的规则及实例销毁处理。

**前后配对**　1.0.1 的 `core` 在每次同步或异步执行时创建单独的命令信息对象，同一轮的前后通知共用该对象。在前通知中把属于本工作簿的撤销、重做对象记入当前监听使用的 `WeakSet`，后通知只在取到这一项时刷新。中间发生的嵌套命令以及焦点变化不改变此次判断。沿用原有命令失败、取消与监听卸载的处理，只有前通知时不额外持有对象。

**范围与升级**　ES 和 CJS 对称修改，见[补丁说明](../../patches/univer-data-validation-ui.json)。保留既有改动，打补丁的包仍为 18 个。升级时按 UR-138 重新核对选择历史的规则、两次回调是否共用对象和面板是否还需要配对处理，再重放或撤掉本项。
