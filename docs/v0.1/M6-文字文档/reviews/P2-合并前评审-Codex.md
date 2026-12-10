审查者：Codex（GPT-6）｜日期：2026-12-10｜范围：2dedd27f..12f9840b（M6-P2）｜结论：有条件通过

固定范围与代码尾提交 b88d9058 已核对。本次只读现有文件，仅新建本报告；不联网、不执行 Git 写操作。

## 1. 结论摘要

确认 **阻断 0 项、重要 2 项、一般 1 项**。建议合并前修复 CX1、CX2，并处理或明确裁决 CX3；本报告不代替项目既定的验收与合并门禁。

最重要的是行距设置仍在 SDK 缓冲中时，退出或异步失权会捕获旧模型，最后一次格式修改可能静默丢失（CX2）。另一个重要问题是后台采样器测试夹具在身份不可读时仍删除证据，且 SIGTERM 取消不能闭合另起会话的后台进程（CX1）。CX3 仅影响承诺支持规范化的一类异常存量快照。

在本次检查到的路径中，没有发现其他可确认的新问题：编辑进入失败后的释放等待、切换时视图状态的取得与作废、表格单元格仍打开时的例外、本人标签页交接、doc@1 插件与资源注册顺序、只读命令与 mutation 防线、图片读取的平台服务接线、正常规范结果的初始变更计数及自动保存、新建文字文档模板与请求契约、按需入口与首屏预算的静态闭包、macOS `fp.`/`err` 的打开文件核对、托管 Mac 分片覆盖。已处置的 R1～R17 及已裁决延期项未重新列报。

证据范围是源码与文档核对、77 条共用会话层单元测试、一个清理纯模型探针和两个真实 SDK 数据层规范探针断言。未运行浏览器、E2E、Docker、数据库集成测试或完整门禁；未独立复跑 CI 或测量浏览器性能。

## 2. 检查项

| 检查项 | 结果与证据 |
|---|---|
| 正确性与边界条件 | 有问题：CX2 的行距缓冲窗口、CX3 的被删除链接区间。另已核对 `edit-mode.ts`、`editor-slot.ts`、`self-takeover.ts` 的切换与交接边界，相关 3 文件 77 条单元测试通过；服务端模板、分节符结构判定未发现新的确认问题。 |
| 模块边界与依赖方向 | 未发现独立的设计不合理项。核对共用会话层经编辑器接口调用、doc@1 插件配置、`entries/` 动态装配、预算静态闭包和 SDK 内部 API 封装。CX2 是适配层对待提交能力的错误承诺；CX3 是规范化与资源自检之间遗漏的边界。 |
| 测试是否真的钉住行为 | 有缺口：行距 E2E 先等待命令执行，排除了 CX2 窗口；规范测试没有覆盖链接区间随分节符完全删除的组合；后台进程测试没有核对夹具自身的异常收尾。计时组（`vitest.config.ts:59,75–77`）、导航诊断（`navigation-diagnostics.ts:173,205–217`）、Mac 分片覆盖（`playwright-projects.test.ts:180–196`）未发现另外的确认问题。 |
| 编辑权、只读与本机数据等业务规则 | CX2 破坏失权时保留本页最后改动的保证。其余已检查的租约释放等待、只读重建、本人标签页接管和本机捕获接线未发现新问题；未发现新的只读写入绕过。 |
| 文档与代码是否一致 | CX1 与 AGENTS.md 的身份不明保留及本轮资源闭合要求不符；CX2 的空能力实现不能满足面板改动捕获约定；CX3 与 S6“规范不动资源，因此自检照旧”的前提不符。已对照总设计、Phase 设计、交接单、既有审查和 ADR-010/015/018/027/028。 |
| 资源与性能 | CX1 存在异常资源及证据处置问题。`lifecycle.py:253,286,327` 的 lsof 失败关闭、Mac 分片集合、入口依赖与预算计算未发现新问题。已核对本次 5 轮运行回执，全部完成清理；没有把既有 CI 性能结论当成本次实测。 |

## 3. 问题清单

| 编号 | 严重度 | 类别 | 位置（文件:行） | 问题与影响 | 证据与等级 | 复现或探针 | 建议 | 处理 | 复验证据 |
|---|---|---|---|---|---|---|---|---|---|
| CX1 | 重要 | 逻辑链断裂 | `tools/test-resources/test_ci_mac_processes.py:328–342` | 后台进程夹具在身份不可读时仍删除 pid、日志、样本；SIGTERM 取消测试时不能保证另起会话的采样器退出，违背异常保留与资源闭合约定。 | 已实测（纯模型）与静态确认：身份 unreadable、信号调用 0 次，三个证据文件仍被删除；SIGTERM 路径仅静态确认。 | `/tmp/codex-m6-p2-review/ci_mac_fixture_probe.py`，退出 0，`observedBug=true`；未启动后台进程。 | 将真实后台进程纳入受管登记与异常收尾；身份不明或未确认退出时保留证据，核对退出后才删除。 | 已修复（只改测试夹具，采样器不变）。`StartStopTests` 在 `run()` 里装上 `SessionProcesses`：用例期间以 `start_new_session=True` 起的进程都登记下来；收尾按登记的进程组发 SIGKILL（共用的 `signal_child_group`）并等它退出，都退出了才删记录，没退出就保留目录、按 RuntimeError 报出；收尾凭自己起的进程对象，不再读身份。用例期间收到 SIGINT、SIGTERM 时先结束登记的进程，再交回原来的处理（默认处理照原信号结束本进程，SIGINT 照常抛 KeyboardInterrupt）；起进程那一刻收到的信号推迟到登记完成之后。 | 新增 `StartStopFixtureTests` 6 条（假的 Popen、`os.killpg`、`os.kill` 与读不出的身份，不起真实进程）：前 5 条在旧夹具上都失败（回执 `89891601`，收尾没有对起的进程组发任何信号），第 6 条真发 SIGTERM，在旧代码上会结束整个测试进程，按惯例没跑；改后 6 条通过（`f5d0a216`）。整个模块 52 条通过（`d53331c6`，含真实起停后台采样器的用例），测试资源工具的完整 Python 回归 601 条通过（`6dbea199`）。同模型独立复验（推测 S1）之后补 1 条：装信号处理的中途收到信号，改前出错（`087d6e11`），改为装完再处理之后 7 条通过（`d63fb7d8`），模块 53 条（`52791a32`）、完整 Python 回归 602 条（`00a9b906`）通过。见 P2 实施记录的“Codex 合并前评审的修复”。 |
| CX2 | 重要 | 潜在缺陷 | `apps/web/src/editor/doc-editor.ts:331–339` | 适配层恒报无未提交输入且不等待面板；SDK 行距设置按 16ms 周期批量提交。在下一批排空前退出或失权，旧模型被捕获并用于只读重建，最后一次行距设置可能丢失。 | 静态确认：已核对实际 SDK hook、退出和失权捕获全链路；未做浏览器实测。 | 续租回包在行距修改后、SDK 下一批提交前报告撤权。补充 hook 探针未通过环境收集，不能作为实测证据。 | 接入实际面板待办与排空机制，在捕获前完成提交；补退出、失权的确定时序对照，不以固定睡眠替代排空。 | 已修复（需求方 12-10 选“侧栏展开就等”，不改 SDK）。`PANEL_DEBOUNCES` 加一项：右侧侧栏展开（`[data-u-comp="sidebar"][aria-expanded="true"]`）时的输入，按侧栏里最长的 300 ms（表格图片侧栏的变换面板；文字文档里攒着再写的只有段落设置的行距，16 ms）再加 20 ms 余量等。文字文档编辑器接上与表格共用的 `panel-debounce-watch.ts`：到点之前 `uncommittedInput` 为 `pending`，`settlePanels` 等到点；退出编辑、失去编辑权与按保存的捕获之前本来就调用它们。核实中另查出表格的图片变换面板（同一个 drawing-ui 面板，300 ms）自 M5 起同样漏等，由同一项一并修好。ADR-010、ADR-027 与架构总览做了同日补充。 | 单元：先写的 3 条改前失败（`d00e0559`），改后四个文件 134 条通过（`eabe968d`）。E2E：时间停住、在侧栏里改完立即退出编辑，核对服务器上的内容，文字文档的行距（`format.spec.ts:345`）与表格图片的宽度（`autosave.spec.ts:687`）；临时去掉新登记的一项时 Chromium 2 条都失败（`705e93d6`：服务器上没有行距；宽度 120 而不是 200），改后三个浏览器 6 条通过（`4904a118`）。回归：`format.spec.ts` 三个浏览器 18 条（`3bea360b`），`autosave.spec.ts` 的“面板” 21 条（`b0d66893`），Chromium 上侧栏相关的表格用例 38 条（`420e65fd`），都通过。推送前的门禁另查出接线的回归：`panel-debounce-watch.ts` 经表格的出口 `index.ts` 引用这几个常量，把表格与公式的包带进了文字文档编辑器的静态引用（`doc-editor-closure.test.ts` 改前 3 条失败，`dbe57abf`）。三个符号挪到不连带表格的 `common.ts` 之后，两个项目的全部单元 13,170 条（`66aa280c`）、侧栏的两条 E2E 在三个浏览器上 6 条（`5542ff21`）通过。 |
| CX3 | 一般 | 逻辑链断裂 | `apps/web/src/editor/doc-normalize.ts:87–100`；`apps/web/src/editor/doc-editor.ts:221–232` | 删除额外分节符时，完全落在该字符上的链接区间也被删除，资源仍保留。SDK 随后导出空链接资源，被打开自检判为 resource-emptied，阻止原本应规范后可编辑的存量文档进入编辑。 | 已实测（真实 SDK 数据层）：该用例断言通过；同轮另一文件收集失败，整轮退出 1。页面阻止编辑的后续链路为静态确认。 | `/private/tmp/codex-m6-p2-review/doc-normalize-probe/probe.test.ts` 第二例；输入 `甲\r\n乙\r\n`，唯一链接区间为 `[2,2]`。 | 让规范化引起的引用删除与资源比较一致，只处理已证明由规范化删除的引用，保留对意外资源丢失的原有自检。 | 已修复。`doc-normalize.ts` 在规范之前记下页眉、页脚与正文里所有链接区间的 id，规范之后哪里都没有了的，从链接资源里去掉对应的条目，别的条目与先后不动；规范之前就没有区间的条目、解析不了的资源原样交回，仍由打开自检与服务端判，`resource-emptied` 不放宽。新增明细 `removedLinks`，不为 0 时算作规范改过。S6 spec 两处“规范不动资源”与架构总览加订正注记。 | `doc-normalize.test.ts` 新增 6 条（含 Codex 的反例、页眉里的链接、区间缩短但还在、本来就对不上的条目、资源解析不了），`doc-editor.test.ts` 新增 3 条，用真实的链接 hook 加载，要求打开自检通过、捕获与规范结果相同。改前 11 条失败（`eef7f067`：反例报 `resource-emptied`，另两例报资源不一致，其余缺明细），改后 54 条通过（`c59f50eb`）。 |

## 4. 关键证据与影响边界

### CX1：后台记录器的测试夹具没有守住异常收尾

- `StartStopTests.setUp`（324–326）只登记 unittest 的 `addCleanup`。真实用例在 366 行调用 `sampler.main(start)`；`ci_mac_processes.py:341–343` 以 `start_new_session=True` 启动后台采样器。
- 真实用例在 `test_ci_mac_processes.py:371` 再次查询身份。若此时进程查询超时，断言失败；cleanup 再次查询仍可能得到 `UNREADABLE`，所以这不是只靠外部篡改 pid 文件才能发生的分支。
- `StartStopTests.cleanup`（328–342）读身份后，仅在 `state_of(recorded) == SAME` 时发 SIGKILL；结果是 `UNREADABLE` 时照样删除 `sampler.pid`、`sampler.log`、`samples.jsonl` 及父目录。即使发了 SIGKILL，也没有等待该进程及其写入者确已退出再删除。
- 这与 AGENTS.md 的“归属不清、句柄检查失败、仍有写入者的资源保留并报告”矛盾。损失的是测试诊断证据，不是业务文档。
- 另一个同根因窗口：`run.py:353–358` 的中断只转给登记的测试命令进程组；后台采样器另起会话，默认 SIGTERM 结束 unittest 时不会执行 `addCleanup`。外层应因打开句柄失败关闭、保留 scratch（`lifecycle.py:1261–1271,1383–1384`），但采样器仍可能运行至自身 6 小时上限，阻塞后续同类型运行。此中断链仅静态确认，未实际启动或遗留后台进程；特指默认 SIGTERM 取消，不泛指可执行 Python 清理的所有中断。
- 现有测试验证了正常 start/stop 和采样器本身身份不可读时不发送信号，没有验证测试夹具自身在身份不可读时保留证据，也没有验证外层取消时的闭合。

### CX2：行距的异步写入未接入保存与失权捕获

安装版 SDK `apps/web/node_modules/@univerjs/docs-ui/lib/es/index.js:22997–23031` 的 `setLineSpacing`、`setSpacingRule` 更新 React 状态并向 `stateChange$` 写入；`bufferTime(16)` 周期性排空后，才执行 `doc-paragraph-setting.command`。setter 的 Promise 完成不代表命令完成。这里是按 16ms 周期分桶，待提交窗口取决于修改落在周期中的位置，并非每次修改恰好等待 16ms；调度延迟还可能延长窗口。卸载时 `unsubscribe()` 不排空缓冲。

`doc-editor.ts:331–339` 却将 `uncommittedInput` 固定为 `none`、订阅固定不发通知、`settlePanels` 固定立即完成。`saving-editor.ts:93` 只转发这一能力，没有补上等待。

真实可达的失权时序：

1. 本页此前的改动已保存，续租请求在途；用户调整行距，SDK 尚未排空下一批。
2. 续租回包报告该代编辑权已被接管；`edit-mode.ts:2148` 停止捕获调度，2155 行调用 `captureLostContent`。
3. `lost-copy-flow.ts:19–24` 空等面板和公式后，立即取得旧模型快照。`inputLeft` 仍为 false；`snapshot-capture.ts:33–36` 不会等 SDK 的行距定时任务。
4. `edit-mode.ts:2178` 用这一捕获引用只读重建。即便后续等待期间旧编辑器终于执行了命令，也不会替换已经确定的捕获引用；若先卸载，缓冲直接被丢弃。只读内容遗漏最后一次行距设置，且可能被判为没有未保存改动（2177 行仍按旧变更计数与 `inputLeft=false` 判定）；若另有未保存工作而提供副本，副本也使用旧捕获引用。

此时序不要求用户在 16ms 内完成第二次点击，也不要求网络往返小于 16ms：在途续租的回包可落入这一窗口。以上属于静态确认，没有声称浏览器端到端复现。

普通退出也有同源路径：`editor-page.ts:949–954,1408–1417` 中，已确认会话可以直接请求退出；`edit-mode.ts:1416–1434` 空等面板、判断无未保存工作，捕获旧快照。释放请求期间即使命令晚到，1504 行仍使用先前快照重建。只有切换恰好跨过待提交窗口时才受影响，不是每次退出都会丢改动。

现有 `tests/e2e/specs/doc-editor/format.spec.ts:251–279` 的行距用例，经 `tests/e2e/support/doc-format.ts:95–96` 先等命令执行，再核对模型、撤销重做和保存；它不能覆盖命令尚未执行的窗口。`doc-editor.test.ts:255–256` 验证了空能力返回值，没有证明 SDK 没有待办。已有 R2/R16 处理的是 300ms 侧栏重建，与此处的内容写入批处理不同；这也不是 P3 输入法延期范围。

### CX3：规范化删除正文引用后，资源自检把预期删除判成损坏

S6 spec §4（`specs/P2-S6-加载时规范与写回.md:58`）说明“打开自检的资源比较照旧（规范不动资源）”。问题是正文删除可以使资源引用集合变化，即使资源字段本身没有改。

最小反例以 `DOC_TEMPLATE` 为底，仅将正文设为：

```text
dataStream = "甲\r\n乙\r\n"
paragraphs.startIndex = [1, 4]
sectionBreaks.startIndex = [2, 5]
customRanges = [{ rangeId: "link1", rangeType: 0, startIndex: 2, endIndex: 2,
                  properties: { url: "https://example.com/" } }]
DOC_HYPER_LINK_PLUGIN.data = {"links":[{"id":"link1","payload":"https://example.com/"}]}
```

实际断言结果：

1. 原输入通过结构、链接和资源对应检查，内容规则只报 `doc-section-break`；原样交给真实 SDK 数据插件加载，打开自检通过。
2. `doc-normalize.ts:87–89` 经 SDK 删字函数移除位置 2 的 `\n`。结果为 `甲\r乙\r\n`，`customRanges=[]`，但原链接资源仍在。内容和链接规则通过，`snapshot-doc-rules.ts:233–237` 新增 `resource-mismatch` 失败。
3. 生产加载接线 `doc-editor.ts:279–285,222–231` 使用规范结果；真实 SDK 链接 hook 据正文重建并导出 `{"links":[]}`。`open-check.ts:70–74,79–83` 将“原非空、现为空”判为 `resource-emptied`。该数据层行为已由探针实际确认。
4. SDK 此时 `save()` 的结果已经通过内容、链接和资源检查。真正阻断是加载自检误判，**不是最终 SDK 保存请求被服务端拒收**。`edit-mode.ts:1826–1830` 不建立保存状态机，退回 damaged 阅读；普通阅读入口也因 damaged 拒绝进入编辑。页面部分由静态调用链确认。

影响只限于已存的不合规快照，正常 API 创建/保存不会放入额外分节符；原存储不被覆盖，因此定为一般。它属于 S6 明确要处理的额外分节符情形，不属于 §3.6 排除的原始非法链接/资源。初步调查过的“只有页眉带链接”反例原本就违反资源规则，已排除，不列为问题。

现有规范测试核对字符与下标移动，却没有覆盖“链接区间完全随本次字符删除而消失，并且它是最后一项链接资源”的组合。建议让被规范化删除的引用与资源比较保持一致；不能为解决此例全局关闭 `resource-emptied`，也不能容许无法解释的资源丢失。

## 5. 附录

- 工作目录：本仓库的 `.claude/worktrees/m6-p2-doc-editor`。
- 审查开始时 HEAD：`12f9840bd0b144d59765434fb49fb3a97ec5f2a8`；工作区无既有修改。
- 期间主会话推进到 `ed0b45a8cf563905a431c3e476befc05f4b48e8c`；与固定终点相比只改延期登记、P2 交接单、实施记录和既有审查报告四份文档。代码仍按指定范围审查。
- 本次只新建本报告，没有修改已跟踪文件或提交；处理与复验证据两列留给主会话。三个独立子任务覆盖编辑器、契约与装配、测试设施；主审复核问题调用链，并独占串行运行所有测试。
- 指定 worktree 没有 `refer/univer/`；SDK 核对使用本 worktree 已安装的 1.0.1 产物与 `patches/`，没有进入主目录取参考源码。
- 已实测：共用会话层 3 个测试文件、77 条通过（Vitest 2.31 秒，串行、不重试）。命令：

  ```sh
  PATH="$PWD/node_modules/.bin:$PATH" python3 -B tools/test-resources/run.py unit -- vitest run --project unit-web --no-file-parallelism apps/web/src/features/document-editor/edit-mode.test.ts apps/web/src/features/document-editor/editor-slot.test.ts apps/web/src/features/document-editor/self-takeover.test.ts
  ```

  运行回执：`.test-resources/runs/50077e1c-fc86-4a27-b99c-296ec5b7ca75/run.json`，`status=passed`、`cleanupStage=complete`、`exitCode=0`；本轮 scratch 和短根均已删除。没有运行浏览器、E2E、Docker、数据库或完整门禁。

- CX1 纯模型实测命令：`python3 -B tools/test-resources/run.py unit -- python3 -B /tmp/codex-m6-p2-review/ci_mac_fixture_probe.py`。输出：`identityResult=unreadable`、`stateCalls=1`、`signalCalls=0`、三个 `filesBefore=true`、三个 `filesAfter=false`、`observedBug=true`。回执 `f47dd7b2-5925-41a4-bfa4-0fb3c73e58c9` 为 passed/complete，scratch 与短根已删除。
- 临时规范探针第一次执行只到收集阶段，因 `/tmp` 与 macOS `/private/tmp` 路径解析不一致失败，0 条测试执行；这不是产品失败。回执 `1e329908-d0b1-4ca8-84d4-17469891b0c6` 为 failed/complete，scratch 与短根已删除。仅修正探针的真实路径，不改产品、既有测试或时限。

### CX3 探针及补充行距探针的实际结果

保留脚本：`/private/tmp/codex-m6-p2-review/doc-normalize-probe/probe.test.ts`；配置：同目录 `probe.config.mts`。使用真实 core/docs/drawing/docs-drawing/docs-hyper-link 插件、API 规则及生产打开自检，不启动浏览器、渲染器、网络或数据库。

实际执行命令：

```sh
PATH="$PWD/node_modules/.bin:$PATH" python3 -B tools/test-resources/run.py unit -- vitest run --config /private/tmp/codex-m6-p2-review/doc-normalize-probe/probe.config.mts
```

回执 `ce860671-b6a5-498c-8b3c-d2b065932582`：`probe.test.ts` 的正文链接保留对照、分节符链接反例 **2 条均通过**；同轮 `line-spacing.test.ts` 因绝对路径导入与 `vi.hoisted` 不兼容，在收集阶段失败，0 条执行。**整轮退出 1，不能写成整体通过。**

主会话若单独复验 CX3，可用相同命令末尾加 `probe.test.ts` 筛选文件；本次没有为取得全绿回执而重跑已通过的两个用例。

| 回执 | 命令/区别 | 实际结果 |
|---|---|---|
| `1e329908-d0b1-4ca8-84d4-17469891b0c6` | 上述配置命令，初版配置使用 `/tmp` 路径及 worktree root | 找不到测试模块；0 条执行，退出 1。仅修正临时配置路径。 |
| `ce860671-b6a5-498c-8b3c-d2b065932582` | 上述组合探针命令 | 规范探针 2 条通过；行距探针收集失败，整轮退出 1。 |
| `dae51fea-057a-4cfa-8214-ed045a9f4587` | 上述命令末尾加 `line-spacing.test.ts`；仅修正临时探针的 Vitest 导入 | 缺少项目构建注入常量 `__NERVE_CLIENT_BUILD__`，行距探针仍在收集阶段失败；0 条执行，退出 1。未继续尝试。 |

未成功执行的行距辅助脚本保留在 `/private/tmp/codex-m6-p2-review/doc-normalize-probe/line-spacing.test.ts`，供主会话参考，但当前临时配置不能完成它的收集；它不是 CX2 的实测依据。CX2 以实际 SDK 和生产会话调用链的静态证据成立。上述探针环境错误没有改动产品、既有测试、断言或时限。

### 清理结果

上述 5 个独立运行回执均为 `cleanupStage=complete`；77 条单测与 CX1 模型运行状态为 passed，其余三轮为 failed。已逐轮核对 scratch 与短根均不存在，没有未闭合的本轮浏览器、容器、数据库或后台采样器。临时目录只保留探针源码与配置；生成缓存位于运行器 scratch，随本轮清理。回执按项目报告策略保留。
