审查者 Codex（GPT-6）｜2026-12-28｜M6-P5、P6，bea53449..11d15475｜不通过

## 结论摘要

**不通过。共 12 条，阻断 1 条、重要 7 条、一般 4 条。** 建议先修 CX1。撤权核实所依据的权限答复可能早于待删原件，旧标签页会把恢复授权后才写入的草稿当作应清理的旧记录。写墓碑和清镜像后，另一页若已关闭，用户可能再也找不回这份修改。

另有六条产品问题，涉及失去读权后的处置、分批核对图片、上传期间的选区、剪切失败与并发输入、表格翻转图片裁剪。五条检查逻辑问题中，CX5 直接影响“组字时没有存早”的验收结论。建议复验时把权限答复与本机记录、系统写入与剪切范围、裁剪边距与最终像素分别配对核对。

本次覆盖本机 48 个提交、321 个文件的差异，按调用链抽查实现、已安装的补丁版 SDK、测试与验收记录。以 `0c37dac1` 区分两个 Phase，另查 `d2c136d2..11d15475` 的八个提交。此前 CI 与使用者提供的验证结果只作背景，不能代表本次 HEAD。全程离线，未执行测试、构建、浏览器或容器。12 条均为静态确认，测试类问题确认的是给定输入下的判定结果。附录源码未执行，运行环境、实际发生频率和修复效果仍待复验。已处置事项和已知边界不另计。

> 主审核实（2026-12-28）：12 条都属实。修了 11 条，其中 CX8、CX9、CX10 改 SDK 补丁，需求方 2026-12-29 决定；CX4 对使用者没有差别，不改。
> 处理与证据写在表格最后两列，经过见 [P6 实施记录](P6-实施记录.md)的“Codex 评审”一节。

## 检查项

| 检查项 | 结果 |
|---|---|
| 正确性与边界条件 | CX1–CX4、CX8–CX10。沿 SDK 实际命令检查表格组字、查找晚到、把手、浮动锚点、裁剪和粘贴。重点复查了三份后续修复中的选区替换、整份历史还原、清洗为空、表格行组与上传期间内容变化。 |
| 模块边界与依赖方向 | 对照 ADR-008、010、027、028。历史预览按类型动态引入，过期的挂载会销毁，排版不可用单列，显示前再次授权。未发现该路径把未知类型装成表格。共用裁剪适配仍由两类编辑器装配，CX10 发生在适配层与 SDK 的坐标约定上。 |
| 测试是否真的钉住行为 | CX5–CX7、CX11、CX12。另核对 Linux WebKit 首次打开、Chromium 粘贴报告计数、分片和崩溃项目。单测中用成功替身或只在授权后核对的剪切，不能覆盖 CX8、CX9。 |
| 编辑权、只读与本机数据等业务规则 | 对照计划书 §7、M4 §6.6、ADR-020、023、027。CX1 可能删错原件，CX2 漏掉新的无权结论，CX3 漏掉已确认不可读的一批。未发现把一次普通网络失败直接当作撤权的分支。 |
| 文档与代码是否一致 | 对照架构总览第 1039、1044 行、P5 §3.4 和 P6 验收报告第 68、72、121 行。读不到即清理、剪切与图片显示的承诺需补上表中异常路径。P6 复验 R1、Z3、T1 与故事覆盖结论的缺口分别见 CX5、CX6、CX11、CX7。 |
| 资源与性能 | 复核 30 秒定时器、在途去重、串行分批、退避及销毁。并发限制按编辑器实例生效，多页独立发请求。另检查路径重解、Mac 网络时间边界、Linux 证据收集和 Chrome 克隆归属。未做性能实测或重新计算构建体积。 |

## 问题清单

路径以仓库根为准。B 表示 `apps/web/src/features/document-editor`，L 表示 `apps/web/src/shared/local-drafts`，O 表示 `apps/web/src/shared/outbox`，E 表示 `apps/web/src/editor`，SDK 包名表示 `apps/web/node_modules/@univerjs/<包>/lib/es/index.js`，T 表示 `tests/e2e`。附录补充同编号的证据。

| 编号 | 严重度 | 类别 | 位置（文件:行） | 问题与影响 | 证据与等级 | 复现方法 | 建议 | 处理 | 复验证据 |
|---|---|---|---|---|---|---|---|---|---|
| CX1 | 阻断 | 潜在缺陷 | B/edit-mode.ts:2217–2225,2279–2283，L/document-recovery.ts:318–329,390–402,534–540 | A 页收到撤权通知后，核实请求的旧 404 能删除恢复授权后 B 页新写的未同步草稿。B 已关页时可能丢掉唯一副本。 | 静态确认。B/local-check.ts:63–70 交给 discover，B/editor-page.ts:970–1004 按用户和文档建键、先问权限，随后才 observe。同一用户的 B 页写入不会使 A 的 still 失效。L/recovery-reader.ts:153–184 取钥后甚至会重读。L/recovery-decision.ts:84–88 对读不到直接判删除。O/draft-store.ts:410–428 只比较观察之后的变化，若新写入早于观察，命中的是新原件，写墓碑并删除。O/draft-writer.ts:721–733 还清镜像。 | 附录 CX1。让 A 的第二个 404 在路上停留，恢复授权，B 保存到本机后关页，再交回旧响应。 | 对待删原件先固定观察，再以当前会话核实权限，仍不可读才拿这次观察条件删除。若观察变化就重新走两步。覆盖首次 404 快路和取钥后重读。 | 已修：先看清楚本机是哪一份，再问一次，仍读不到才删，删的只是问之前看到的那一份。载入时的 404、草稿页与后台维护走同一条路。草稿页与后台维护问的次数不变（批量的答复只用来开始，单独那一次挪到看过本机之后）；本机有草稿时，载入时的 404 与开着的页面各多问一次。要答复在路上停几秒、其间恢复授权、另一个标签页写了又关掉才碰得上，后果是丢内容，按重要处理 | `document-recovery.test.ts` 5 条，4 条改前失败；`draft-catalog.test.ts` 1 条；`editor-page.test.ts`、`sheet-editor-page.test.ts` 6 条原来的假服务端自相矛盾（文档 404、编辑状态可读），改成前后一致，断言不变；`editor/local-recovery.spec.ts`、`doc-editor/reliability.spec.ts`、`local-drafts/` 在 Chromium、Chrome 通过 |
| CX2 | 重要 | 潜在缺陷 | B/edit-mode.ts:2259–2290,2294–2307，B/save-coordinator.ts:565–599,616–624 | 先失去编辑权、随后才读不到时，核对未知保存结果拿到的 404 被丢掉。页面仍按可读提供副本，本机原件无人复查。 | 静态确认。首次保存结果未知，续租返回 403，lose 固定 readable 为真。B/editing-session.ts:438–455 在核对时原样抛出 404，协调器把它归为 unknown 后只返回类别。调用方只算剩余修改，直接 handOff。lost 不再轮询（B/edit-mode.ts:1073–1077），B/edit-mode.ts:441–443 看不到新结论，B/editor-chrome.tsx:724–731,756–758 仍显示另存按钮。另一路补查持有人拿到 404 也直接返回旧原因。 | 附录 CX2。与 P5 R32 的用户点击另存或重新加载不同，这里在给用户操作前已经收到了 404。 | 分开表示保存结果和访问结论。当前代次的核对拿到 404 时保留页内内容，等旧宿主关闭后触发同一复核流程，更新只读说明与可用操作。 | 已修：核对保存的结果单独分出“读不到了”。从那时起与一开始就读不到的一样：不再给副本，等旧宿主关上，清掉本机的那一份。证据里的另一路（补查现在谁在编辑）第一次漏了，产品代码的复验指出（N2），照同样的办法补上 | `edit-mode.test.ts` 3 条，404 的一条改前失败，断网、403 两条是对照；`save-coordinator.test.ts` 1 条改前失败。另一路：`edit-mode.test.ts` 12 条，得到 404 的 5 条改前失败，断网、403 与已经重新加载的 7 条是对照 |
| CX3 | 重要 | 潜在缺陷 | apps/web/src/shared/assets/asset-api.ts:128–147，E/images/image-permission-checks.ts:72–90 | 同时有超过 100 个不同的解码来源，后一批失败会把前一批已确认的撤权也丢掉。若固定一批一直失败，其他批次已失去读权的图能一直显示，放大预览也不会关。 | 静态确认。E/images/platform-image-io.ts:109–118 一次交出全部来源。客户端按 100 张串行请求，只在最后返回合集。后一个请求拒绝时整次进入 settle() 的无答复分支，已收到的结果完全没有交给 E/images/image-resources.ts:371–394。asset-api.test.ts:266–271 反而要求整体拒绝。与 ADR-023:85,97 及 P5 §3.4 的时限不符。 | 附录 CX3。第一批 200 且可读集合为空，第二批 503。 | 每批响应到达后按本批标识和解码代次立即应用，未知批次保留。普通临时失败不应饿死后面的批次，暂停、换人或销毁仍中止整轮。 | 已修：一百张一批，哪一批答了当即处理那一批，没问成的留到下一次，不耽误别的批 | `image-permission-checks.test.ts` 2 条、`asset-api.test.ts` 1 条，改前都失败；`assets/image-permission.spec.ts` 在 Chromium、Chrome 通过 |
| CX4 | 重要 | 潜在缺陷 | E/doc-images/image-place.ts:111–136，E/doc-images/image-flow.ts:63–82 | 上传中删除重复文字，再在别处补回相同字符，图片会换掉使用者后来选中的另一处文字。 | 静态确认。E/internal-api/doc-offsets.ts:9–11 与 SDK docs:1267–1280 本可把原选区按变更左移。新逻辑用整个 dataStream 作键，文字相同就跳过偏移换算，还恢复原选区的数字。以“甲甲甲乙”为例，原选第二个甲，删第一个、在乙前补甲，再选第二个甲，选到的是原第三个。spot 却交回 replaced=1。E/internal-api/doc-image-edit.ts:56–73 真正发出删除。 | 附录 CX4。P4-S4 §4.2 及 image-place.test.ts:168–197 要求变过的选区不替换。 | 仅在对应删除的撤销或粘贴回滚时恢复旧落点。普通修改按动作换算，无法确认选区身份时保留文字。 | 现象属实，不改。这时正文与开始时一字不差，选区也在同样的两个偏移，换掉的就是什么都没改时会换掉的那个字，使用者看不出差别；P4-S4 §4.2 写的正是“正文又回到那个样子就放回原处” | 照附录的例子在临时副本里跑过：`replaced` 是 1，正文与开始时相同 |
| CX5 | 重要 | 逻辑链断裂 | E/testing/selftest-autosave.ts:425–433,443–459,504–518，E/testing/doc-selftest.ts:628–656，E/testing/selftest-capture.ts:593 | 新的组字判定允许无依据的提前捕获。即使命令日志完整，第一次满 3 秒后，隔 1 ms 对同一修改再按上限存一次，也判通过。 | 静态确认。第一笔推进 previousSeq。第二笔找不到更新的修改，first 为 undefined 就跳过时限比较。日志缺项时第一笔也可这样跳过。组字中只检查原因名为 cap，之后有一次正常捕获、最终内容正确，就看不出早存。P6 审查 R1 的“上次捕获之后第一处修改加 3 秒”缺少对这处修改存在的断言。 | 附录 CX5。用完整、缺项两份时间线分别检验。 | 每笔 cap 均要求有对应新增修改及可核对的起点。日志不全应明确报前提不成立。保留整页停顿下的合法用例。 | 已修：按上限的捕获之前必须有新的、还没捕获的修改，找不到就不通过；组字、公式、行高几个场景共用这条判定 | `selftest-autosave.test.ts` 2 条，改前都判通过；`editor/selftest.spec.ts`、`doc-editor/selftest.spec.ts` 的校准在 Chromium、Chrome 通过 |
| CX6 | 一般 | 逻辑链断裂 | E/testing/selftest-session.ts:195–212,264–289，E/testing/selftest-dom.ts:36–59 | 检查超过硬截止时间仍可报通过。最后一项尤其容易漏掉，没有下一项再看总时限。 | 静态确认。先求值 run() 再装定时器，且只在定时器回调核对两种时限。页面醒来时若工作先完成，微任务直接赢得 race、清除定时器。check 只在入口查总时限，出口仅记耗时。P6 审查 Z3 所说的墙上上限在这条路径失效。 | 附录 CX6。让完成回调在首次轮询前越过 latest。 | 在采纳成功值前也检查绝对截止时间和运行时间，复用轮询的同一判定。 | 已修：做完的那一刻也看一次两种时限 | `selftest-session.test.ts` 2 条，改前都判通过 |
| CX7 | 一般 | 逻辑链断裂 | tools/src/gates/run.ts:115–137，tools/src/stories/stories.ts:9,92–94,117–131 | 故事对照会漏报动态标题里的未登记编号。没有发现现存故事因此缺测，但 P6 审查报告第 121 行的保证超出了门禁能力。 | 静态确认。预筛只认测试文件里连续的编号字面量，拼接或导入标题的文件不会传给 Vitest。unknown-title 只遍历返回的标题，未登记的故事也不会触发 active 缺测检查。Playwright 列举不受此筛选影响。 | 附录 CX7。单独放一份只有动态标题的测试，比较完整列举与门禁。 | 在完整测试作业中使用实际收集的标题再校验一次，或让预筛对无法静态判明标题的文件保守纳入。 | 已修：预筛只认前缀 `US-`，在文件里拼出来的编号也载入（今天多不出一份文件）；编号整个从别处引进来的仍认不出，写进了说明 | 照附录放一份临时的测试实跑：新写法报 `stories/unknown-title`，旧写法的清单里没有它；`run.test.ts` 按同一个前缀自己数一遍，一份不漏 |
| CX8 | 重要 | 潜在缺陷 | E/doc-block-handle.ts:41–49,100–102，SDK docs-ui:9214–9226,8767–8802，SDK ui:26095–26116 | 段落把手“剪切”时，系统拒绝写入剪贴板，段落仍被删除。用户在其他页面粘贴拿不到这段文字，删除会随正文保存。 | 静态确认。E/doc-editor.ts:375–384 在编辑时安装把手处理，执行前将光标移到目标段。docs-ui:5885–5891 取得整段，:8555–8565,8893–8895 等待剪贴板写入。ui 的两种格式都被拒绝时只通知、正常返回，复制报成功，:8777–8802 接着剪掉原文。内存片段和本页撤销仍可能救回。T/specs/doc-editor/extras.spec.ts:361–385 先授权，未覆盖此分支。 | 附录 CX8。拒绝两次写入后检查正文。 | 让系统剪贴板明确报告最终写入失败并中止删除。单独保留无剪贴板接口时约定的页内复制行为。 | 已修：属实，不只段落把手，选中文字按 Ctrl+X 是同一段代码，表格的单元格编辑器也走它。没有写成就不删（DEF-117，UR-093） | `doc-cut.test.ts` 与 `clipboard-entries.spec.ts`、`capabilities-formatting.spec.ts` 各一条，改前失败 |
| CX9 | 重要 | 潜在缺陷 | E/doc-block-handle.ts:41–49，SDK docs-ui:9218–9226,8769–8778,8795–8802,5685–5705 | 段落剪切在等待系统剪贴板期间允许继续编辑，完成后按过期下标删当前正文。期间在段首新打的字既没有进剪贴板，又会从正文消失。 | 静态确认。把手把光标移到段首。命令构造固定起止值，:8560,8894 异步等待，core:2176–2207 未串行化其他命令。返回后只复核能否编辑，仍把旧 selections 传给 inner-cut。docs-ui:5622–5628,5406–5417 对修改后的正文按旧区间生成删除。与 CX8 独立，这次写入成功。 | 附录 CX9。在写入完成前插一个字符，放行后检查新增字符。 | 在复制前记录文档及修改序号。序号变化则保留正文并说明已复制、未剪切，或只在能确认原范围身份时换算位置再删。 | 已修：等写的时候正文变了就不删。平时一次写入 0.4～13.4 毫秒，要在这之内打字才碰得上（DEF-117，UR-093） | `doc-cut.test.ts` 与 `clipboard-entries.spec.ts`（快捷键与把手），改前失败 |
| CX10 | 重要 | 潜在缺陷 | E/sheet-editor.ts:514,664–666，E/internal-api/image-crop-frame.ts:36–49，SDK drawing-ui:2269–2289,4225–4245 | 表格浮图水平翻转后，从画面左边裁掉 20，实际丢掉的是画面右边 20。垂直翻转同理。P6 新增的退出编辑自动确定也会存下相反的一边。 | 静态确认。sheets-drawing-ui:5892–5931,5466–5478 提供翻转并置 flipX。drawing-ui:4331–4335,2383–2407 按画面位置更新框，确定时从几何左边距算 srcRect.left，只修正旋转。sheets-drawing-ui:916–955 保留翻转与这份边距。engine-render:3283–3292,4142–4154,32539–32551,32597–32605 在图片自身坐标裁左，再镜像到画面。框的跟随算法也只跟角度和尺寸。T/specs/editor/image-crop.spec.ts:65–124 没有镜像样本。 | 附录 CX10。120 宽的原图水平翻转后留画面右 100，应该保留原图左 100。 | 打开、跟随、提交裁剪时统一在原图坐标与显示坐标间转换。翻转轴两边的边距互换。加不对称图，核对退出重开及撤销翻转。 | 已修：M5 起就有，翻转过的图片每次都这样。打开与写回去时按翻转换算，撤销翻转时框也换边（DEF-118，UR-094） | `image-crop-frame.test.ts` 16 条，10 条改前失败；`image-crop.spec.ts` 三条，改前失败，按截图核对留下的那一块 |
| CX11 | 一般 | 逻辑链断裂 | E/testing/selftest-session.ts:398–401,415–422,434–452,517–523，B/autosave.ts:510–531 | “退出编辑”点了没反应，若一次无关的定时上传在点击后报 stopped，整页停顿后仍会再点，第二次成功掩盖第一次失败。 | 静态确认。定时上传记录 trigger 和 startedAt，在等待 mark 时停下也能返回 stopped（B/save-coordinator.ts:691–695）。判据只按完成时间和结果过滤，没有要求出现本次 exit。P6 审查 T1 的反例只覆盖完全没有上传日志（selftest-session.test.ts:293–302）。这里确认的是判定器的缺口，未断言已有作业出现此交错。 | 附录 CX11。给原来的无反应用例加一条先开始、后停下的 quiet。 | 继续排除所有其他错误，另要求本次点击发起的对应上传确实 stopped。按动作及开始时间或操作编号配对。 | 已修：另要求这一次点击自己发起的上传（原因对得上、点了之后才开始）确实停下了 | `selftest-session.test.ts` 1 条，改前又点了一次、判通过 |
| CX12 | 一般 | 逻辑链断裂 | T/support/fixtures.ts:62–99,225,241，T/support/csp-violations.ts:23–33,57–71 | 一个上下文里未配对的图片请求，可以抵消另一个上下文的报告。前一页没有离开记录的新页面也能被标成误报。 | 静态确认。watch 丢弃绑定来源，把每个上下文的失败计入同一个计数。sortViolations 只看报告形状和总数，不看浏览器、页面与导航。当前有行号的 fetch 对照仍会失败。此处只确认夹具会错配，没有断言产品实际发生违规。 | 附录 CX12。用两个独立的上下文替身分别只发请求失败、只发同形报告。 | 限定已确认的浏览器，按上下文和页面关联离开与紧接的导航，保留同页两路通知可倒序的处理。不能配对就保留报告。 | 已修：违规与离开途中的图片都按页面记，只抵同一个页面的 | `csp-violations.test.ts` 2 条；`security/csp.spec.ts` 的真实同页对照在三个浏览器通过 |

## 其余重点路径的核对结果

- **撤权与重试。** `B/local-check.ts:46–95` 把正在核实、等条件和退避分开。无结论时立即再交一次，此后从 30 秒逐步到 8 分钟。用户手动得到结论会在退避结束时被识别。CX1 发生在一次核实内部，CX2 在进入重试流程之前就漏掉了结论，单改等待时间都无效。
- **图片权限。** `apps/api/src/modules/workspace/asset-reading.service.ts:36–58` 和 `apps/api/src/modules/documents/document-asset-access.service.ts:22–52` 以本人上传窗口、当前引用和有权查看的历史引用判断。对于合法编号，从返回集合看不区分无权与不存在。未核实物理文件可用性，批量接口按设计不读文件。`E/images/image-permission-checks.ts:64–90` 在隐藏、离线或有请求在途时不新开一轮。CX3 中已收到明确结果的批次与仍无答复的批次应当分开。
- **输入与查找。** `E/sheet-editor.ts:654–661` 经 `E/sheet-input-policy.ts:30` 和 `E/ime/ime-normalize.ts:233–242` 先处理待发结束事件，再撤回仍在组字的部分。`E/cell-editing-watch.ts` 以整次编辑的打开方式和当前是否为空决定是否放弃。真实死键、语音和失焦提交的事件顺序仍需设备验证。`E/doc-editor.ts:371–373`、`E/internal-api/doc-find.ts:14–33` 按正文焦点以及 loop 参数区分晚到结果与显式跳转，未将待决定的 DEF-116 计入。
- **预览与菜单。** `apps/web/src/features/history-preview/preview-editors.ts:26–27`、同目录 `preview-controller.ts:45–47,138–183` 把类型检查、挂载和可见前复核分开。对照 `64a611ce` 的 design、docs-ui 两套构建，打开时记住焦点和订阅时先读取当前选区均有对应改动。`E/internal-api/commands.ts:41` 的补登记与把手执行前调整光标是两条路径。CX8、CX9 都走 SDK 已有的段落命令。
- **裁剪与锚点。** `E/doc-images/image-float.ts:74–85` 对中间跨过普通文字、空段、行内图片或表格标记的情况不沿用隐藏段落。`E/profile/doc-table-guards.ts:157–164` 以尺寸或角度改变区分拖动。SDK drawing-ui:4253–4256 在切换活动表时关闭裁剪，`E/internal-api/image-crop-frame.ts:102–116` 对画布对象已消失的通知跳过。CX10 即使不换表、不缩放，也可以单独判断。
- **浏览器与证据。** `T/support/first-navigation.ts:34–63,77–86` 的重试只覆盖健康页。Linux WebKit 在这些用例里不会再走从空白页直接首开产品的进程切换，因此不能用这批结果证明该浏览器的原始首次导航缺陷已消失。`.github/workflows/ci.yml:142–144,167` 与 `T/playwright.config.ts:65–86,126–138` 对应两片浏览器及独立的崩溃、重启段，未见矩阵少列一段。Linux 证据校验还对照 config.shard。本次没有运行列举或取得各片实际清单，无法证明用例集合逐条相等。

## 附录　复现与复验建议

以下源码只放在本报告，使用相应文件已有的夹具和常量。每条的“改前”均指当前 HEAD，未运行。涉及浏览器的用例按仓库既有资源规则登记。本附录用受控事件顺序验证条件，不能据此推算出现频率。

### CX1　让权限答复晚于新原件

加在 `L/document-recovery.test.ts`，复用第 23–62 行的 fixture。A 只在阅读时也能触发，见 `B/edit-mode.ts:1236–1239,1079–1082`。A 轮询发现读不到，启动第二次核实。该次在服务端执行时仍无权，在响应到达前恢复授权，B 在同一浏览器、同一用户下进入编辑，写入新记录，还没上传就关闭。此时 A 尚未收到下一次访问状态。这里的 original 代表 B 刚写好的记录。在 A 上既没有换账号，也没有挂起恢复流程，故 generation 的检查始终成立。首次打开就返回 404 时的 `B/editor-page.ts:1259–1266,981–985` 还会直接沿用那次答复。

```ts
it('旧的无权答复不能用于删除恢复授权后才出现的原件', async () => {
  const h = await fixture()
  const late = deferred<RecoveryAccessFacts>()
  h.facts.mockReturnValueOnce(late.promise)
  let fresh = false
  h.observe.mockImplementation(async (): Promise<ObserveResult> =>
    fresh ? h.original : { ...h.original, record: { kind: 'absent' } })
  const reading = h.recovery.discover()
  await vi.waitFor(() => expect(h.facts).toHaveBeenCalledOnce())
  fresh = true
  late.resolve({ access: 'unreadable', online: true, current: undefined })
  await reading
  expect(h.remove).not.toHaveBeenCalledWith(h.original.observation)
})
```

改前预期调用一次 remove，参数就是 B 的凭证。改后如先读本机、没有原件即结束，可去掉等请求发出的前提，另用有旧记录且中途被替换的对照，要求旧凭证删除返回 changed，重新核实时能读，不删除新原件。还应覆盖反向对照，持续无权且同一原件时数据库与镜像均清掉。

### CX2　区分续租结论和结果核对结论

加在 `B/edit-mode.test.ts` 第 630 行的 describe 内，第 15 行与 ApiError 一起导入 NetworkError。该文件第 367–370 行已经暂停定时上传。先用保存结果未知和两次请求锁定路径。

```ts
it('失去编辑权后核对旧保存才得知读不到，交给恢复流程', async () => {
  const recovery = fakeRecovery()
  const context = setup({ recovery })
  await editing(context)
  context.factory.last().edit('样例')
  context.api.save.mockRejectedValueOnce(new NetworkError('断网'))
  await context.mode.save()
  context.api.save.mockRejectedValueOnce(NOT_FOUND)
  context.editLease.renew.mockRejectedValue(DENIED)
  await context.time.advance(HEARTBEAT_MS)
  await settle()
  expect(context.api.save).toHaveBeenCalledTimes(2)
  expect(modeOf(context)).toMatchObject({ kind: 'lost', checking: false, unsaved: true })
  expect(recovery.discover).toHaveBeenCalledOnce()
  expect(modeOf(context)).toMatchObject({ readable: false })
})
```

改前预期 discover 为零次，readable 为 true。复验时另保留重放网络失败、403 两组，均不得把未确认的保存直接当作撤权删除。应由恢复流程再判断权限。

### CX3　前一批已收到结果

加在 `E/images/image-permission-checks.test.ts`。复用 setup，替换它的 readable 实现以走真实分批逻辑。将以下两个 import 放在文件顶部。

```ts
import { readableAssets } from '../../shared/assets/asset-api.ts'
import { apiError, installFakeApi, json } from '../../shared/testing/fake-api.test-support.ts'

it('后一批临时失败也及时撤下前一批已失权的图', async () => {
  const h = setup()
  const sources = Array.from({ length: 101 }, (_, i) =>
    '/api/assets/aaaaaaaa-aaaa-4aaa-8aaa-' + String(i).padStart(12, '0'))
  const key = (xs: readonly string[]) => 'GET /api/assets/readable?' +
    new URLSearchParams({ ids: xs.map(x => x.slice('/api/assets/'.length)).join(',') })
  const first = sources.slice(0, 100)
  const last = sources.slice(100)
  const api = installFakeApi({
    [key(first)]: () => json(200, { readable: [] }),
    [key(last)]: () => apiError(503, 'SERVICE_UNAVAILABLE'),
  })
  try {
    h.state.displayed = new Map(sources.map(s => [s, FIRST] as const))
    h.readable.mockImplementation((xs, signal) => readableAssets(xs, { signal }))
    h.tick()
    await vi.waitFor(() => expect(api.requests).toHaveLength(2))
    await vi.waitFor(() => expect(h.revoke).toHaveBeenCalledWith(
      new Map(first.map(s => [s, FIRST] as const))))
  }
  finally {
    h.checks.dispose()
    vi.unstubAllGlobals()
  }
})
```

改前预期两次请求都发出，revoke 零次。改后只有最后一张的状态未知。再把失败放到第一批，确认后续可独立得到答复。

### CX4　相同正文由两次普通编辑产生

加在 `E/doc-images/image-place.test.ts` 的“上传期间跟着正文走”中。第 78–108 行的 documentOf 生成真实 JSONX 变更，不需要构造虚假的撤销事件。

```ts
it('删掉选区前的字再在后面补同一个字，不是撤销', () => {
  const doc = documentOf('甲甲甲乙\r\n', [{ start: 1, end: 2 }])
  const tracker = trackDocImagePlace(
    { at: 1, replaced: 1, ownParagraph: false }, doc.tracking)
  doc.edit(0, 1, '')
  doc.edit(2, 0, '甲')
  doc.select(1, 2)
  expect(tracker.spot()).toMatchObject({ at: 1, replaced: 0, follow: false })
  tracker.stop()
})
```

改前预期 replaced 为 1、follow 为 true。按变更逐步换算，原第二个字已经在 [0,1)，后来选中的 [1,2) 必须留着。

### CX5　组字的捕获时刻必须有修改作依据

加在 `E/testing/selftest-autosave.test.ts:79–143` 的“组字前后的捕获”内。相对时间使用该组已有的毫秒单位。

```ts
it('同一处修改不能在一毫秒内连着满足两次上限', () => {
  const result = judge([
    capture('cap', 3_010, 5),
    capture('cap', 3_011, 5),
    capture('quiet', 4_502, 6),
  ], 3_500)
  expect(result.problem).toBeDefined()
})

it('缺少起点不能证明组字开始五毫秒就已经到上限', () => {
  const result = judge([
    capture('cap', 5, 1),
    capture('quiet', 2_702, 6),
  ], 1_700, [])
  expect(result.problem).toBeDefined()
})
```

改前预期两者的 problem 都是 undefined。第一条保留了完整的修改日志，第二条专门检验前提不成立。此发现不改变 P5 R9 已接受的满 3 秒时存拼音的规则。

### CX6　成功微任务先于轮询

加在 `E/testing/selftest-session.test.ts`，从该文件已有的 selftest-session 导入加上 withTimeout。利用同一轮中的微任务模拟停顿结束后的先后，不需要真的等待。

```ts
it('工作先于轮询兑现也不能越过绝对截止时间', async () => {
  let now = 0
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  const work = Promise.resolve().then(() => {
    now = 15_600
    return '完成'
  })
  await expect(withTimeout(work, 1_000, undefined, 5_000))
    .rejects.toThrow('场景的总时限')
})
```

改前预期成功返回“完成”，即使认为 15.6 秒全是停顿，绝对截止 5 秒仍已过去。另可用 1,100 毫秒和足够大的绝对截止测试运行时限。

### CX7　动态标题的反向检查

维护者可在隔离的门禁测试仓库中放入 `tools/src/stories/dynamic-title.test.ts`，只写以下内容，不把完整编号写进注释。`vitest.config.ts:39` 收录这个目录。

```ts
import { expect, it } from 'vitest'

const prefix = 'US-' + 'M999'
it(prefix + '-99 临时校验', () => {
  expect(prefix).toHaveLength(7)
})
```

完整列举的标题以 `US-M999-99` 开头，登记表没有它，应触发 `stories/unknown-title`。改前预期故事门禁的文件清单没有该文件，因而没有这条告警。仅将编号改写为连续字面量作为阳性对照。

### CX8　系统剪贴板拒绝写入

加在 `T/specs/doc-editor/extras.spec.ts:216` 的测试构建分组内。只在具备异步剪贴板的 Chromium 做。替身记录尝试次数，不读取系统剪贴板内容。

```ts
test('剪切整段时系统拒绝所有写入，原文应保留', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium')
  await openSample(page, 'dex-cut-refused')
  const before = await stream(page)
  await placeCaret(page, offsetIn(before, '一级标题') + 2)
  await page.evaluate(() => {
    let writes = 0
    Object.defineProperty(navigator.clipboard, 'write', {
      configurable: true,
      value: async () => {
        document.documentElement.dataset.cutWrites = String(++writes)
        throw new DOMException('模拟拒绝', 'NotAllowedError')
      },
    })
  })
  await chooseParagraphAction(page, offsetIn(before, '右对齐段落') + 1,
    '剪切', 'doc.command.cut-current-paragraph')
  expect(Number(await page.locator('html').getAttribute('data-cut-writes'))).toBeGreaterThan(0)
  expect(await stream(page)).toBe(before)
})
```

改前预期已尝试写入，出现权限提示，正文却等于 `withoutParagraph(before, '右对齐段落')`。兼容格式写入成功的对照仍应剪切一次。

### CX9　系统写入尚未返回时继续编辑

同一文件、同一分组。用一次受控的成功答复让切入时间可重复。用 `chooseFromParagraphMenu` 只点击，不先等剪切完成。明确验证中间那次输入已经进入模型。

```ts
test('段落剪切等待时插入的字符不能被旧下标删除', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium')
  await openSample(page, 'dex-cut-late')
  const before = await stream(page)
  const at = offsetIn(before, '右对齐段落')
  await placeCaret(page, offsetIn(before, '一级标题') + 2)
  await page.evaluate(() => {
    Object.defineProperty(navigator.clipboard, 'write', {
      configurable: true,
      value: () => new Promise<void>(resolve => {
        window.addEventListener('release-test-cut', () => resolve(), { once: true })
        document.documentElement.dataset.cutWaiting = 'yes'
      }),
    })
  })
  const mark = await docCommandMark(page)
  await chooseFromParagraphMenu(page, at + 1, ['剪切'])
  await expect(page.locator('html')).toHaveAttribute('data-cut-waiting', 'yes')
  try {
    await focusDoc(page)
    await placeCaret(page, at)
    await page.keyboard.type('Q')
    await expect.poll(() => stream(page)).toBe(before.slice(0, at) + 'Q' + before.slice(at))
  }
  finally {
    await page.evaluate(() => { window.dispatchEvent(new Event('release-test-cut')) })
  }
  await waitForDocCommand(page, mark, { phase: 'executed', id: 'doc.command.cut-current-paragraph' })
  expect(await stream(page)).toContain('Q')
})
```

改前预期 Q 被删除。Q 插入段首，原段落结束符随之右移一格。旧区间仍从原段首起，覆盖了 Q，却没有覆盖右移后的结束符。可把最后一条加强为逐字比对插入后的整份正文，前提是采用“冲突则只复制”的处理。若采用跟踪范围的处理，原段剪掉后 Q 仍须存在。

### CX10　水平翻转与裁剪

加在 `T/specs/editor/image-crop.spec.ts` 现有 describe 内，图片、把手、确定流程复用第 47–93 行。`T/support/image-editor.ts:40–45` 直接返回资源里的原始数据，包括静态类型没有列出的 flipX 和 right。这里选角度 0，排除旋转误差。

```ts
test('US-M5-05 水平翻转后裁掉画面左边，退出重开应裁掉原图右边', async ({ page }) => {
  const { documentId } = await prepareImageDocument(page)
  await openAndEnterEditing(page, documentId, 'steady')
  const { rect } = await firstImage(page)
  expect(rect.width).toBeCloseTo(120, 0)
  await selectAt(page, centerOf(rect))
  await page.locator('[data-u-comp="rect-popup"] [aria-haspopup="menu"]').click()
  await page.getByRole('menuitem', { name: '水平翻转', exact: true }).click()
  await expect.poll(async () => (await firstImage(page)).data.transform)
    .toMatchObject({ flipX: true })
  await openCrop(page, 20)
  await exitEditButton(page).click()
  await waitForEditorAccess(page, 'read', 'steady')
  const expected = {
    transform: { flipX: true, width: expect.closeTo(100, 0) },
    srcRect: { left: expect.closeTo(0, 0), right: expect.closeTo(20, 0) },
  }
  expect(drawingsIn((await savedContent(page, documentId)).text).first).toMatchObject(expected)
  await reloadAndEnterEditing(page, 'steady')
  expect((await firstImage(page)).data).toMatchObject(expected)
})
```

改前预期 left 约 20、right 约 0。以画面左边为 0，镜像时屏幕区间 [20,120) 对应原图区间 [0,100)。若后续改为在渲染时转换坐标，复验应按约定的数据语义同步调整，并用两边颜色不同的截图确认。另可在 openCrop 后、退出前撤销翻转，原图右侧仍应少 20。

### CX11　先发起、晚完成的无关上传

加在 `E/testing/selftest-session.test.ts:162` 的“点‘退出编辑’之后没存上”组内。复用第 293 行的 ignored 反例，仅多一条定时上传的完成日志。

```ts
it('早先的 quiet 停下不证明这次退出真的开始了', async () => {
  vi.useFakeTimers()
  const { run, clicked, observe } = exitingRun([{ results: [], paused: 'now', ignored: true }])
  const startedAt = performance.now()
  await vi.advanceTimersByTimeAsync(50)
  const switching = switchBy(run, timing('退出编辑'), '退出编辑', 'exit', () => {})
  const checked = switching.then(() => '误通过', (error: Error) => error.message)
  await vi.advanceTimersByTimeAsync(10)
  expect(clicked).toEqual(['退出编辑'])
  stallPage(15_600)
  observe({ kind: 'upload', trigger: 'quiet', startedAt, at: performance.now(),
    seq: 1, outcome: STOPPED })
  await vi.advanceTimersByTimeAsync(8_000)
  expect(await checked).toContain('点了之后没有开始切换')
  expect(clicked).toEqual(['退出编辑'])
})
```

改前预期显示“误通过”，退出按钮被点击两次。另保留原来 exit 自己 stopped 后允许再点一次的对照。

### CX12　上下文之间不能互抵

可加在 `T/specs/security/csp.spec.ts`，从 fixtures.ts 一起导入 cspViolationCollector，从 Playwright 导入类型 BrowserContext。本例只向夹具送合成记录，使用两个上下文替身，无须触发真实违规。

```ts
test('一页的离开请求不抵另一上下文的报告', async () => {
  const collector = cspViolationCollector()
  const report = {
    directive: 'connect-src', blockedUri: 'blob', documentUri: 'https://example.invalid/b',
    sourceFile: '', line: 0, sample: '',
  }
  function source() {
    const page = {}
    let failed = (_request: object): void => {}
    let emit = (_source: object, _event: typeof report): void => {}
    const context = {
      on(_name: string, listener: typeof failed) { failed = listener },
      async exposeBinding(_name: string, listener: typeof emit) { emit = listener },
      async addInitScript() {},
    } as unknown as BrowserContext
    return {
      context,
      leave: () => failed({ url: () => 'blob:sample', resourceType: () => 'ping',
        frame: () => ({ page: () => page }) }),
      send: () => emit({ context, page }, report),
    }
  }
  const a = source()
  const b = source()
  await collector.cspViolations.watch(a.context)
  await collector.cspViolations.watch(b.context)
  a.leave()
  b.send()
  expect(collector.cspViolations.list()).toEqual([report])
})
```

改前预期 list 为空、ignored 有一条。另保留 `T/specs/security/csp.spec.ts` 的真实同页对照，确保迟到的正常通知仍能匹配。
