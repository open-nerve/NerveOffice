# M6-P2 S10 spec：文字文档的页面自检与真实 Safari 首跑

> 所属：M6-P2｜依据：[P2 设计](../02-P2-文字文档编辑器与只读.md) §3.11、§4、§6 的 S10；[总设计](../00-M6-总设计.md) §2.1 第 9 条、§2.2 第 13 条；[S4 spec](P2-S4-按类型装配与懒加载.md) §2.4（“文字文档的页面自检在 S10，到时再定两类怎样合在一起”）；DEF-008｜日期：2026-12-04

P2 设计的 S10 一行写“不需要 spec”。实际要定的有三件：两类文档的自检挂接怎样合在一起（S4 留下的），文字文档的自检做哪几项，托管 Mac 怎样探测。所以补这份 spec。

## 1. 现状（2026-12-04 读代码）

缩写：ED 为 `apps/web/src/editor/`，DE 为 `apps/web/src/features/document-editor/`。

- **页面自检整套只能跑表格**：
  - 入口页是 `selftest.html`，它登录之后跳到编辑器页，地址带 `selftest=<场景>&next=<收集端>`。
  - 挂接是 `features/sheet-editor/selftest-hook.ts`，由表格 kit 的 `selftest` 加载器在载入之前装上。它在页面开始载入时就收集页面错误、console.error 与可见性；到 steady 之后（要在编辑时跑的场景先进入编辑），动态引入 `ED/testing/selftest.ts` 跑场景，结果整页带到 `next`。
  - 场景（共 29 步）、样本与服务器上的核对都按表格写：`selftest.ts`、`selftest-session.ts` 里的 `Session` 绑着表格的探针与 Facade，计划在 `tests/e2e/support/selftest-plan.ts`。
- **kit 合并的规则**（DE/page-kits.ts，S4）：
  - `testHooks`、`selftest` 两个加载器在知道类型之前就装上，至多一份给出；两份都给时抛错。
  - 文字文档的 kit 现在没有 `selftest`。
- **挂接里与类型无关的部分**占大半：页面日志、离开提示的放行、等 steady 与先进入编辑、计时器与“开始就在后台”的处理。与表格有关的只有：
  - 场景名单；
  - 交接、刷新、崩溃与本机保存几个场景在载入之前的准备；
  - 最后引入的自检模块。
- **文字文档的现成部件**：
  - 探针 `window.__nerveDocProbe`（ED/testing/doc-probe.ts）：Facade、`FDocument`、快照、变更序号、命令日志、菜单与快捷键、视图状态；
  - 只读入口清单 `ED/testing/doc-read-only-entries.ts`（S5 写明“E2E 与页面自检共用”）；
  - 比较口径 `content-compare.ts` 已有 `doc@1`。
- **会话层不引用适配层**：DE 只有刷新诊断引用了 ED/testing 里一个不引用任何模块的格式文件。
- **真实 Safari 的驱动**（`tests/e2e/safari/selftest.ts`）：
  - `--steps` 从 29 步与 S3 的两步里选；
  - 在后台或前台 `open -a Safari`，按 `desktop.ts` 先等用户空闲、确认屏幕没锁；
  - 经 `run.py` 按 native 登记，由会话保护（`desktop_session.py`）守着桌面会话。
- **托管 Mac**：工作流 `mac.yml` 只有 no-e2e 与三个浏览器的 E2E 四个 job，没有 Safari 的步骤。M5-P8 的探测记下托管机有 Safari 与 safaridriver 26.6.2，没有试过 `open -a Safari`。

## 2. 挂接：两类怎样合在一起

### 2.1 kit 的加载器按场景认领

- `EditorPageKit.selftest` 改为 `(scenario: string) => Promise<SelftestWatch | undefined>`：
  - 这类文档认得地址里的场景，就引入自己的挂接、交回它；
  - 不认得，就交回 `undefined`；
  - 生产构建照旧整块去掉（按 `import.meta.env.MODE` 判断）。
- 认领时只引入挂接这个小分块，不引入自检模块（大块）。自检模块照旧到 steady 之后才引入，首屏的计时（`perf-baseline`）不受影响。
- **合并**（DE/page-kits.ts）：
  - 只有一份给出时，照用；
  - 两份都给出时，同时问两份：两份都认领同一个场景是组装的错误，抛错；只有一份认领，用它；都不认领，交回 `undefined`。
  - 同一类型出现两次照旧抛错，`testHooks` 仍然至多一份。
- **会话层的启动**（DE/start.tsx）：
  - 地址带 `selftest` 时，把场景交给 `kit.selftest`；
  - 没有哪类认领，就照常载入，同时经加载失败的上报说明“没有哪类文档认得这个场景”，同挂接引入失败时的处理；
  - 原来表格的 `runEditorSelftest` 对不认识的场景交回失败的结果，这条路改为由上报说明（驱动与校准只用名单里的场景，只影响手工调试）。
- **两类各自认领**：
  - 表格认领 `SELFTEST_SCENARIOS` 与 `crash-recovery`，即原来的全部；
  - 文字文档认领 `DOC_SELFTEST_SCENARIOS`（§3）；
  - 名单都在 `ED/testing/selftest-report.ts`，它不引用任何模块。

### 2.2 与类型无关的部分抽到会话层

- **新文件 `DE/testing/selftest-page.ts`**（只在测试构建里）。从表格的挂接原样搬来，不改行为：
  - 挂接的生命周期（`selftestLifetime`）；
  - 页面日志（异常、拒绝、console.error、ResizeObserver 的通知、可见性）；
  - 自检整页跳走时放行离开提示；
  - 加载失败的说法；
  - 等 steady：要在编辑时跑的场景先进入编辑，只进一次；90 秒没到 steady 按超时交出；开始就在后台、2 秒之后还隐藏就按“在后台”交出；第一次载入到 ready、steady 的时刻。
  - 它只用会话层的类型（`EditorPage`、`EditorPageElements`、`EditorPageLoad`），不引用 ED。交给挂接的“页面状态”与 ED/testing 的 `SelftestPage` 结构相同，由挂接拼成自检要的 host。
- **表格的挂接**改用它：
  - 交接、刷新、崩溃与本机保存几个场景的准备、交接与请求编辑要看的视图、发件箱的复核，照旧留在表格的挂接里；
  - 单元测试照旧经表格的挂接核对这些行为，不改断言。
- **文字文档的挂接** `features/doc-editor/selftest-hook.ts`（P2 设计“页面侧的挂接放在 doc-editor”）：
  - 用同一份等待与日志；
  - 要在编辑时跑的是 `doc-format`、`doc-composition`；
  - 到 steady 之后动态引入 `ED/testing/doc-selftest.ts`。
- **模块边界**（eslint.config.ts）：
  - 两个挂接可以静态引用 `DE/testing/selftest-page.ts` 与 `ED/testing/selftest-report.ts`。两个挂接本身只在测试构建里、只被动态引入，静态引用不会进生产构建；
  - 文字文档的挂接可以动态引入 `ED/testing/doc-selftest.ts`；
  - “非测试文件对 testing 只能动态引入”这条规则的例外加上文字文档的挂接。
- **门禁 artifacts**：
  - `TEST_ONLY_SOURCES` 加上 `src/features/doc-editor/selftest-hook.ts` 与 `src/features/document-editor/testing/`；
  - 生产构建里不能有它们。

## 3. 文字文档的自检场景（`ED/testing/doc-selftest.ts`）

- **共用的部分**（ED/testing/selftest-session.ts）：
  - 一次运行里与类型无关的字段（host、检查、计时、总时限、隐藏的时刻）抽成 `SelftestRun`，表格的 `Session` 扩展它。
  - 记一项检查、页头按钮、等切换、读服务器上的内容，改为接受 `SelftestRun`，表格的行为不变。
  - 结果的拼装与整页交回抽成共用的函数。
- **文字文档的一次运行** `DocSession`：
  - 在 `SelftestRun` 之上加：文字文档的探针、Facade、打开时的快照；
  - 进入、退出编辑之后换上新的探针。
- **共用的规矩照表格**：
  - 合成的指针、按键与输入事件（`selftest-dom.ts`）；
  - 等确定的信号，不用固定时长；
  - 每项有时限，场景有总时限；
  - 页面中途被隐藏时，余下的不做。
- **合成的输入**，照 M0 的做法（`spikes/m0/e2e/p5-helpers.ts`）：
  - **打字**：在 SDK 的输入框（`__editor_<unitId>`）上派发 `beforeinput` 与 `input`；
  - **组字**：派发 `compositionstart`、`compositionupdate`、`input`（isComposing）、`compositionend`。每次派发之后清空微任务队列（近似浏览器的派发）。提交顺序按浏览器选：Safari 与 WebKit 用 WebKit 的顺序，Chromium 系用 Chrome 的顺序；
  - **粘贴**：派发 `ClipboardEvent('paste')`，同 E2E；
  - **快捷键**：在输入框上派发 `keydown`、`keyup`，keyCode 照 SDK 的换算。
- **找界面元素**：
  - 功能区的项按 `data-u-command`（SDK 给按钮的命令 id，表格的自检已经这样用）；
  - 下拉里的项按角色与名称；
  - 不用 `data-u-comp`。

### 3.1 `doc-read-only`（查看者，阅读）

1. 页头只能查看、没有保存；没有功能区、工具栏与带 `data-u-command` 的元素。
2. 右键正文（合成的指针事件），不出现右键菜单。
3. 8 个入口，按 `DOC_UI_OUTCOMES`、`DOC_FACADE_ENTRIES` 的 `read` 预期，信号与 E2E 相同：
   - 打字、退格被 SDK 的文档权限拒绝；
   - 粘贴在发命令之前被拒，之后按一下右方向键作为确定的信号；
   - Ctrl/Cmd+B 改正文的 mutation 被防火墙取消；
   - Facade 的四项：标题被拒，列表、表格、图片被取消。
   - SDK 弹出的提示是只读的说法 `DOC_READ_ONLY_TEXT`，不说“保护”。提示是消息（sonner 的 toast），不是对话框，不用点“确定”；同一个目标 3 秒内只弹一次，所以在第一次拒绝之后核对说法（第二批订正，§12）。
4. 撤销、重做的快捷键不改内容。
5. 内存里的内容与打开时相同，没有改动文档的 mutation 执行；服务器上的内容不变。

### 3.2 `doc-format`（作者，编辑）

在样本的不同地方，每种入口各设一项格式，每项之后撤销、重做：

| 项 | 入口 | 写进文档的 | 之后的撤销、重做 |
|---|---|---|---|
| 加粗 | 功能区按钮 | 选中的字 `bl: 1` | 功能区的“撤销”“重做” |
| 斜体 | 快捷键 Ctrl/Cmd+I | 选中的字 `it: 1` | 功能区 |
| 标题 1 | 功能区的段落样式下拉 | 段落的 `namedStyleType: 4` | 快捷键 Ctrl/Cmd+Z、Ctrl/Cmd+Y |
| 有序列表 | 功能区的分体按钮（左半边） | 段落的 `bullet.listType` 为有序列表 | 快捷键 |
| 左缩进 | 右键菜单 →“段落设置”侧栏的数字框 | 段落的 `indentStart` | 功能区 |

- **每一项的核对**（同 E2E 的 `expectUiStep`）：
  - 等这一步的命令执行完；
  - 内容变了，写进的值符合预期；
  - 撤销之后与之前逐项相同，重做之后与改过之后逐项相同。
- **侧栏**：合成的事件填得了它的数字框（原生的 value 设值，再派发冒泡的 input 事件），不用降级。左缩进排在五项的最后，重做之后点“关闭侧边栏”，等侧栏关上（第二批订正：原写“等侧栏重建完再做下一步”，之后已没有下一项）。
- **最后保存**：点页头的“保存”，等保存完：
  - 服务器上的内容与内存里的相同；
  - 修订号比打开时多 1。

### 3.3 `doc-enter-exit`（作者，阅读；与 `doc-format` 共用文档，直接打开编辑器页）

1. **保存重开**：打开（阅读）之后，内存里的内容与服务器上的相同，含 `doc-format` 的五项格式。
2. **进入编辑**：点“编辑”，等进入编辑的 steady，页头有“保存”“退出编辑”。
3. **编辑**：在正文里打字（合成的输入），内容里有了打的字。
4. **退出编辑**：点“退出编辑”，先保存、再重建为阅读：
   - 阅读的编辑器里与服务器上的内容相同，含打的字；
   - 两次切换的耗时照表格的 enter-exit 记下（`switch-timing.ts` 认得文字文档的画布；S11 审查 C M-1 起主画布按文档类型给出，表格页不再把编辑栏的文字文档画布当作表格画好了）。
5. **回到阅读之后**：
   - 8 个入口按 `read` 的预期再做一遍，撤销、重做不改内容；
   - 没有功能区与右键菜单。

### 3.4 `doc-composition`（作者，编辑，自动保存照常）

1. 光标放在一级标题这一段的开头（`DOC_COMPOSITION.before`），组字逐步变长：`n`、`ni`、`ni h`、`ni ha`、`ni hao`。
2. 组字中：
   - SDK 把组字的文字写进正文，变更检测认出修改；
   - 自动保存在组字中不捕获。停住的时间比捕获的静默（1 秒）长，不认组字的规则这时就会捕获，用来做变异验证。
3. 选定“你好”，组合结束：
   - 至少过了捕获的静默之后才第一次捕获；
   - 自动保存上传存上；
   - 服务器上的正文在落笔处是“你好”，没有拼音残留。
4. 计时记下：组字时长、结束到第一次捕获、到上传存上（同表格的 composition）。

### 3.5 共用的常量（不引用任何模块）

- **样本里落笔的文字与预期的值**放在 `ED/testing/doc-selftest-edits.ts`：
  - 自检、计划、驱动与校准共用；
  - 登记进 `SELFTEST_SHARED_FILES`。
- **样本**用 E2E 的 `docSampleFor`（`support/doc-samples.ts`）。单元测试核对：每段落笔的文字在样本里只出现一次，互不重叠。

## 4. 计划、服务器上的核对与 Playwright 的校准

- **步骤**：`support/selftest-plan.ts` 加 `DOC_SELFTEST_STEPS`，场景各一步：
  - `doc-read-only`：查看者；
  - `doc-format`：作者；
  - `doc-enter-exit`：作者，`sharesDocumentOf: 'doc-format'`，`opens: 'editor'`；
  - `doc-composition`：作者。
  - 写库时文档的类型是 `doc`，样本是 `docSampleFor`；不经表格的图片受管化。
- **服务器上该有的样子**（`storedProblems` 加文字文档）：
  - `doc-read-only`：修订号 1；
  - `doc-format`：至少 2，含五项格式。后面的 `doc-enter-exit` 共用文档，再保存一次；
  - `doc-enter-exit`：恰好 3，含五项格式与打的字；
  - `doc-composition`：至少 2，落笔处是“你好”，没有拼音残留。实现上核对正文恰是样本在一级标题之前插入“你好”，哪里都没有拼音残留。
- **结果的核对**（`problemsOf`）：`doc-enter-exit` 同 enter-exit，要交回两次切换的耗时。
- **校准**：`tests/e2e/specs/doc-editor/selftest.spec.ts`，标签 `@test-build`，在 Chromium、Chrome、WebKit 上跑（CI 另加 Edge）。
  - 照表格的 `selftest.spec.ts`：经入口页打开，拦下交回结果的那次导航，读出结果；
  - 核对：页面上的检查都通过，没有页面错误，服务器上的核对没有问题；
  - `doc-format` 与 `doc-enter-exit` 在同一条用例里接着跑，时限是两份打开编辑器的用例的时限（2 × `EDITOR_TEST_TIMEOUT`）。
  - 用例的故事编号：`doc-read-only` 是 US-M6-12，`doc-format` 与 `doc-enter-exit` 是 US-M6-02，`doc-composition` 是 US-M6-10。
  - 自动保存的两种打开状态（默认暂停、`E2E_AUTOSAVE=running`）都要通过。

## 5. 真实 Safari 的驱动

- `--steps` 的可选范围加上文字文档的四步。不带 `--steps` 时仍是表格的 29 步，原来的运行不变。
- 服务器上的核对用 §4 的同一份。
- 跑法（本机或托管 Mac）：`pnpm --filter @nerve-office/e2e run safari:selftest --steps doc-read-only,doc-format,doc-enter-exit,doc-composition`，经 `run.py` 按 native 登记。

## 6. 托管 Mac：探测与自检

- **mac.yml 新增一个 job**“Mac 真实 Safari（探测与文字文档自检）”。准备同 E2E 的 job：检出、Node、pnpm、依赖、Homebrew 的 PostgreSQL、构建后端与测试构建。之后两步：
  1. **探测**：`safari:probe`，新脚本，经 `run.py` 按 native 登记，本身就核对会话保护能运行。
     - 起一个本机的小服务，`open -a Safari` 打开它的探测页。页面约 10 秒内记下可见性的变化与动画帧数，整页带回结果。
     - 核对四件事：页面一直可见、拿到动画帧、`desktop.ts` 的空闲与锁屏检查能读出来且屏幕没锁、会话保护能运行。
     - 结论写进注解与 job 的输出（usable、原因）。
     - 探测本身出错（脚本异常、超时没有回音以外的错误）让 job 失败。“不能跑”是事实，不算失败。
  2. **自检**：只在探测结论为能跑时执行，跑 §5 的四步（`--front`，空闲只等很短）。
     - 结果文件与产物一起上传；
     - 自检不通过让 job 失败，照“未知异常即停止”处理，不重跑。
- **探测为不能跑时**：job 以注解说明原因、照常结束。主审据此请需求方批准在本机跑（约 20 分钟，Mac 空闲，经 `run.py` 按 native 登记），P2 设计 §3.11 已经写明。
- **结构测试**：Mac 工作流已有的结构测试加上这个 job 的检查：
  - 运行器 `macos-26`；
  - 两步都经 `run.py` 按 native 登记；
  - 自检的步骤按探测的结论执行；
  - 产物上传。

## 7. 首跑与记录

- **首跑**：本分支推送之后，托管 Mac 随推送运行。推送的时机按需求方对 Mac #13 那几项的决定。
- **首跑记录**：`reviews/P2-S10-真实Safari首跑记录.md`，内容包括：
  - 环境：在哪里跑、Safari 与 macOS 的版本；
  - 每步每项的结果、计时；
  - 与 Playwright 的 WebKit 校准结果的对照。
- **与 M0 无头 WebKit 结论不符的**：按根因修（总设计 §7 第 2 条）。需要改产品代码的，按决策边界判断要不要停下请示。

## 8. 测试

- **单元（web）**：
  - kit 合并的认领：一份、两份各认领、两份都认领时抛错、都不认领；
  - 两个挂接各自认领的名单；
  - 会话层的启动把场景交给 kit，没有认领时上报、照常载入；
  - 文字文档的挂接：到 steady 才跑、编辑场景先进入编辑、在后台与超时的处理（共用部分已经经表格的挂接测过，这里核对接线）；
  - `doc-selftest.ts` 里的纯函数：组字的事件序列按浏览器选、落笔处的定位。
- **单元（e2e 的 support）**：
  - 计划的步骤、共用文档的选择规则；
  - 文字文档四步在服务器上该有的样子（纯函数，含反例）；
  - 共用常量与样本的一致性。
- **单元（tools）**：
  - 门禁 artifacts 的测试专用来源；
  - Mac 工作流的结构测试。
- **E2E**（本机串行，经 `run.py` 按 e2e 登记）：
  - 文字文档的校准，三个浏览器；
  - 表格的挂接改用共用部分之后，表格的自检校准挑几条，在 Chromium 与 WebKit 上回归：只读、进入退出、组合输入、一对交接、崩溃各一条。
- **lint、typecheck**：全仓库照常。

## 9. 实施的批次

1. **第一批**：表格一侧的改动都在这一批，用一次表格自检的定向回归核对。
   - 挂接按场景认领；挂接里与类型无关的部分抽到会话层，表格的挂接改用它；
   - 一次运行里与类型无关的部分（§3 的 `SelftestPageHost`、`SelftestRun`，开始与交回的 `ED/testing/selftest-run.ts`），表格的自检改用它；
   - 模块边界与 artifacts；单元测试。
2. **第二批**：文字文档这一侧，只加不改表格。
   - 文字文档的挂接与 kit 的认领、四个场景、共用常量；
   - 计划与服务器上的核对、校准用例；三个浏览器的校准。
3. **第三批**：真实 Safari 的驱动接上文字文档的步骤，`safari:probe` 与 Mac 工作流的 job 及其结构测试。
4. **第四批**：推送之后的托管 Mac 首跑（或经批准的本机首跑），首跑记录，P2 设计与延期登记随之更新。

## 10. 与 P2 设计的出入

- **场景的划分**：P2 设计列的首跑覆盖不变，落到四个场景：
  - “各入口的格式设置、撤销重做”在 `doc-format`；
  - “保存重开”在 `doc-format` 保存、`doc-enter-exit` 重新打开；
  - “阅读模式”在 `doc-read-only` 与 `doc-enter-exit`；
  - “组合输入下的捕获时机”在 `doc-composition`。
- **托管 Mac 的探测与自检放在同一个 job**：探测为能跑时直接跑自检，少一轮推送。设计原写“能跑就把自检放进 Mac 工作流”，实质相同。

## 11. 不做什么

- `/` 键的两条路径（P3）、粘贴清洗与“仅保留文本”（P4）、浮动图片的拖动与环绕（P4）：随各自的 Phase 加进自检，P6 验收。
- 真实输入法与拖动：只能人做，另列短清单（总设计 §2.1 第 9 条），不在页面自检里。
- 不改 Safari 的设置，不用“允许远程自动化”，只用 `open -a`。
- 表格的 29 步与它们的断言、时限不变。

## 12. 实施中的订正（第二批，2026-12-04）

实现与上文不同、已在上文订正的：只读的提示是消息不是对话框（§3.1）；重做的快捷键是 Ctrl/Cmd+Y（§3.2）；侧栏不用降级、重做之后关掉（§3.2）；组字的落笔处（§3.4）；服务器上组字的核对与校准的时限、故事编号（§4）。另有几处只在实现里：

- **粘贴**：派发合成的 `paste` 事件，不经复制那一步，粘贴的是 `DOC_UI_SPOTS.copy` 的前两个字。文档有焦点时 docs-ui 一律调用 `preventDefault`，以它作为“SDK 收到了粘贴”的确定信号；权限的拒绝在这之后（不发 `inner-paste`），再按一下右方向键作为确定的信号。
- **doc-format 的结尾**：点“退出编辑”交还编辑权，不靠离开页面时释放（macOS WebKit 卸载时的 keepalive 不可靠，DEF-095）。切换的计时到这时才装上，只记这一次切换。
- **组字的事件**：不派发 keyCode 229 的 `keydown`（照本 spec 与表格的自检；M0 的原型派发过）。
- **Facade 的入口**：不该被取消的入口，调用抛错即判失败。`DocFacadeEntry` 加 `id`，检查项名为 `facade.<id>`。
- **共用的部分**（表格的行为不变）：
  - `contextMenuHosts` 移到 `internal-api/common-ui.ts`；
  - 命令日志的类型放宽为 `CommandSource`，自动保存的控制放宽为 `AutosaveSubject`；
  - `selftest-dom.ts` 加 `pointerDownAt` 与菜单项的角色；`switch-timing.ts` 认得文字文档的画布；
  - `hitTarget` 与 `switchBy` 移到 `selftest-session.ts`，换上新编辑器的一步由调用方传入；
  - 界面入口落笔的地方 `DOC_SAMPLE_SPOTS` 改名 `DOC_UI_SPOTS`，移到 `doc-read-only-entries.ts`，自检与 E2E 共用。

## 13. 实施中的订正（第三批，2026-12-04）

- **驱动的选择范围**（§5）：`--steps` 从文字文档的四步、表格的 29 步与 P6-S3 的两步里选（`run-plan.ts` 的 `STEP_CHOICES`、`runStepsFor`），不带时仍是表格的 29 步。文字文档的四步排在最前：驱动先等由上一步带过去的几步交回（`hidden-save` 是其中最后一步），再另开交接与请求编辑的几步；排在表格另开的几步之后，与它们一起选时就永远等不到。单元测试核对选择范围的这个顺序。
- **探测比 §6 多核对两处**，都是自检的前提（原写“探测能过、自检就不会卡在这里”说得过满，见 §14）：
  - 照自检的门槛等用户空闲（`--idle`、`--idle-wait`，默认同自检），探测期间每秒看一次有没有人操作（自检遇到就作废）；
  - 桌面检查没过时不打开 Safari：锁着屏打开的也是隐藏的页面，用户在用电脑时不打扰。
- **探测怎样打开 Safari**：先 `open -a Safari` 让它起来，10 秒之后再 `open -a Safari` 打开探测页（前台）。托管 Mac 上 Safari 还没运行，之后的自检打开页面时它已经在运行，探测照那时的样子量。
- **会话保护的核对**：读本轮台账（`managed-output.ts` 的 `managedRunManifest`），要求按 native 登记、会话保护在监视并有基线。不是时准备阶段失败（退出码 3），不算“不能跑”：那是跑法不对，不是这台机器的事实。会话保护本身起不来时 `run.py` 不启动探测，这一步失败、job 失败。
- **探测的退出码**：能跑、不能跑都是 0；准备阶段失败 3；别的出错 1（含页面交回的结果解不开）。超时没有交回算不能跑。结果写 `test-results/native-safari-probe/<时间>.json`，经 `run.py` 发布到 `tests/e2e/safari-results/`。
- **工作流**：
  - 没有单独的构建一步：`safari:selftest` 自己先构建后端与测试构建，探测为不能跑时也省下构建；
  - 探测与自检两步都把 CI 置空（同门禁两片的本机模式），空闲门槛 `--idle 10 --idle-wait 120`，自检 `--timeout 1200`；
  - 上传 `tests/e2e/safari-results/`（最后一次运行的）与 `.test-resources/runs/*/reports/`（之前那次由运行器挪回它的台账目录）及台账。
- **结构测试**：门禁两片原有的断言不变，只作用于 `verify` 与 `e2e`；起数据库、换 python3、不起 Docker、本机模式、条件与收尾的上传对 safari job 同样要求；safari job 的接线另有一组核对与 10 条变异（去掉自检的条件、改探测的 id、探测带条件、少跑一步、不带 `--front`、绕过包脚本、换运行器，包脚本改按 unit 登记、不经 `run.py`、缺脚本）。
- **共用的搬动**：自检与探测共用的空闲门槛默认值、Safari 与 macOS 版本的读取移到 `desktop.ts`；结果文件的命名移到不引用任何模块的 `result-file.ts`，探测不必为它载入自检的计划与数据库的辅助。

## 14. 第三批独立审查之后的订正（2026-12-04）

第三批（`1e517bbd`）的同模型独立审查 0/0/6，6 条都成立，都改了（实施记录第三批的审查一节）：

- **探测核对的是自检开始之前不久的状况**（M-3）：工作流里两者之间隔着自检的构建（几分钟），这期间桌面变了（例如显示器休眠、屏保）由自检自己的空闲、锁屏与页面在后台的检查报出来，照“未知异常即停止”处理。探测另把显示器休眠、睡眠（`pmset -g` 的 `displaysleep`、`sleep` 两项的值）与屏保的 `idleTime` 记进结果，供诊断，不作判定。构建不挪到探测之前：不能跑时省下构建（§13）。
- **多判一项：交回结果时页面有键盘焦点**（M-4）：文字文档的几步要在正文里放光标，Safari 的窗口不在最前或者被挡住时算不能跑。开始时的焦点只作记录（窗口可能还在出来）。
- **等完空闲、打开 Safari 之前再看一次锁屏**（M-6），同自检；锁着就不打开。
- **参数**（M-5）：解析挪到 `probe-plan.ts` 的 `probeOptionsOf`，不认得的选项、多出来的参数、不是秒数的值都是参数不对（准备阶段失败，退出码 3，原来走“别的出错”是 1）；`--timeout` 的下限由 10 秒（页面本身的窗口，取它必然等不到）改为 20 秒。
- **结论一定交得给工作流**（M-2）：在 GitHub Actions 里却没有 `GITHUB_OUTPUT` 是准备阶段失败（`githubTargetsOf`），在打开 Safari 之前就停；工作流在探测之后、自检之前加一步核对 `usable` 是 `true` 或 `false`（经 `env` 读，没有就失败）。这样运行器以后收紧环境、两个变量都传不到探测时，job 也不会因为自检悄悄跳过而是绿的。
- **结构测试**（M-1）：
  - 探测与自检两步的参数只认得几个（探测 `--idle`、`--idle-wait`、`--timeout`；自检另有 `--front`、`--steps`），每个最多一次，秒数是整数，别的词一律不认——`|| true`、`; exit 0`、`--steps` 写两次（Node 取最后一次）都拦下；
  - 自检跑的几步取自自检计划的 `DOC_SELFTEST_STEPS`（解析 `selftest-plan.ts` 的原文，同 `playwrightBrowsers` 的做法；改了写法时报错），P3、P4 往里加步骤时工作流要跟着改；
  - 核对结论那一步要恰好一步、在探测与自检之间、不带 `if`、经 `env` 读探测的输出；
  - 补的变异：探测与自检各一种“失败也算通过”、`--steps` 写两次、秒数后面接命令、另一步直接经 `run.py` 跑驱动（原有的检查已能拦下，补上覆盖）、核对结论那一步不管结论、不读探测的输出、总是执行。
- **审查者没能核实的一点**：`pnpm --filter … run` 只选一个包时子进程的输出不加前缀（stdio 继承），注解行从第一列开始，运行器认得出来。本机用 `GITHUB_ACTIONS=true` 跑了一次不打开 Safari 的受管探测核实。
