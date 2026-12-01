# main 定时 CI #112：WebKit 崩溃用例重开浏览器之后，打开探针页的导航卡住（只读调查与方案）

> **需求方 2026-11-30 选方案 A（B 不做），实施记录见 [P2 实施记录](P2-实施记录.md)。**
>
> 日期：2026-11-30｜性质：只读调查与方案，写时未实施｜分析：主会话的分身（claude-opus-5-5），主会话核对｜登记：DEF-094（P2 设计 §3.1）
>
> 需求方 11-23 决定：照 M5-P9 对 #106 的先例处理——P1 照常收尾，合并之后的 main CI 再撞上就停、不重跑；只读分析 #112 的报告，是测试的问题就写出只改测试的方案，登记进 P2 第一步，等需求方审。

## 1. 事实

- **运行**：main 每周定时 CI #112（run `45171813657`，schedule，受测提交 `b3302447`，即 P1 合入之前的 main），WebKit 片。
  - Playwright 1.63.0，浏览器是 Linux WPE WebKit r2359（`ms-playwright/webkit-2359/minibrowser-wpe`），运行在 GitHub 托管的 Linux 机器上。
  - 产物 `e2e-reports-webkit-45171813657`：需求方 11-30 下载，11,118,966 字节，与 GitHub 公开接口报的大小一致。
- **汇总**：836 通过、9 跳过、1 flaky，按 `failOnFlakyTests` 判失败。整片从 12:21:05Z 开始，约 76 分钟。
- **用例**：`crash/write-atomicity.spec.ts:212`，crash-webkit 项目，“发件箱 Worker 里的写入管道（带镜像）”那一组。同一行在“进程内”那一组还有一条，这次一次通过（冻在提交之前 5/10）。
- **第一次（retry 0）**：13:32:04.572Z 开始，300,170 ms 后超时。
  - 报错两条：`Test timeout of 300000ms exceeded.`；`page.goto: Target page, context or browser has been closed`。
  - 调用链：`crash-probe.ts:149 openCrashProbe` ← `write-atomicity.spec.ts:169 relaunchAndRead` ← `:224`。
  - 附件：trace、失败截图、error-context、crash-tool.json；没有 stdout 与 stderr。
- **重试（retry 1）**：15.5 秒通过。提交用时 47 ms，偏移 0～71 ms，冻在提交之前 4/10，10 次都读回旧的或新的一份。
- **以往记录**：P1 分支的 #110、#111 都一次通过；P1 合入之后的 main CI #113 原六项成功；这条用例以前没有 flaky 的记录。
- **订正**：[P1 实施记录](P1-实施记录.md)写的“第一次重开浏览器之后”不准确，卡住的是第 6 次重开（§3、§7）。

## 2. 用例与卡住的那一步

- **用例的流程**：
  1. 启动持久上下文，经接口登录；
  2. 打开探针页 `/editor.html?crashProbe&outboxProbe`，写第 1 份，再量一次提交用时；
  3. 重复 10 次：准备结束 → 开始写，带“写入之前”的信号 → 信号到后按偏移冻住并结束整棵浏览器进程 → 以同一个目录重开、把 Cookie 加回去 → 再打开探针页，登记、读回、取走提示。
- **卡住的那一步**：重开之后 `openCrashProbe` 的 `page.goto`（`crash-probe.ts:149`）。`c3a050d8` 上这一行没有变，从 `b3302447` 以来这个文件只改过一行注释。
- **这一步没有自己的时限**：
  - 崩溃工具启动持久上下文时只传了 channel、baseURL、ignoreHTTPSErrors、locale、timezoneId（`browser-crash.ts:449`）；
  - 配置的 `use` 里没有 navigationTimeout；
  - 这次导航等了 291 秒都没有报超时，一直到用例的时限。
- **每次重开都是一次 COOP 导航**：服务端对所有响应下发 `Cross-Origin-Opener-Policy: same-origin`（`apps/api/src/modules/security/security-headers.ts:25`）。每次重开都是从 about:blank 打开带 COOP 的页面，WebKit 在这里会切换 WebContent 进程。

## 3. 时间线（UTC）

| 时刻 | 来源 | 事件 |
|---|---|---|
| 13:32:04.572 | trace | 开始；启动 325 ms，登录，打开探针页 551 ms，写第 1、2 份 |
| 13:32:06.233～13.242 | crash-tool.json | 结束 6 次（gen 0～5）。每次 5 个进程：launcher、MiniBrowser、WPENetworkProcess、2 个 WPEWebProcess。problems、survivors、missingRoles 都为空 |
| 前 5 次重开 | trace | 启动 312～353 ms，打开探针页 516～584 ms，其余正常 |
| 13:32:13.306 | trace | 第 6 次重开（gen 6），启动 313 ms，挂绑定与初始化脚本，清掉 Cookie 再加回 |
| 13:32:13.649 | trace | `page.goto` 开始，日志只有 navigating … waiting until "load" |
| 13:32:13.668 | trace 的网络记录 | 浏览器报告了文档请求，但状态为 -1、各段时间为 -1，没有回应，也没有失败原因 |
| 13:32:13.669 | e2e-server.log | `GET /editor.html 200`，1 ms 完成 |
| 13:32:13.684 | trace | 唯一一帧画面，是空白的 |
| 13:32:13.669～13:37:05.759 | e2e-server.log | 服务端没有收到任何请求，下一条是重试时的登录 |
| 13:37:04.6 | trace | 用例到 300 秒，开始收尾：关闭上下文 27 ms；页面错误与 CSP 检查为空；失败截图空白；error-context 里没有页面快照 |

**对照**：前 5 次重开，服务端都在 `GET /editor.html` 之后约 0.5 秒收到页面发的 `GET /api/auth/session`；第 6 次没有收到。

## 4. 根因判断

**事实**

1. 卡在浏览器里，发生在页面提交之前：服务端已回 200，浏览器既没有报告回应，也没有报告失败。之后服务端一个请求也没收到，页面脚本没有运行过。应用没有 Service Worker，产品代码没有参与。
2. 浏览器没崩，也没有停住：截图能取到，关闭上下文 27 ms 完成。
3. 崩溃工具结束得干净：6 次都没有幸存者，没有认不准的进程。
4. 不是用例的断言或写入逻辑：失败发生在读回之前；重试的 10 次结局都对。

**推断**（缺协议日志与原生日志，不能唯一证明）

5. 与 DEF-073 / UR-035 的签名吻合。UR-035 在同一版本（Playwright 1.63.0 / WPE r2359）、没有产品代码的网页上复现过：COOP 导航交给新进程时，旧进程迟到的事件取消了同一次导航，页面停在 about:blank；服务器已完成 200，之后没有 response，页面也没有提交。#112 看得到的部分全部对得上。
6. DEF-093（托管 Mac，`/api/health/ready`，请求没有状态、截图空白）可能同因，那次的响应同样带 COOP。这次的服务端日志补上了“服务端已经回应”这一环。

**测试自身的问题**

7. 导航不限时、不留诊断：一卡住就耗光 300 秒，原件里判断不了原因。这与 DEF-093 是同一类缺口；DEF-093 只加固了 `openArchivePage`。

**结论**：不是产品缺陷；很可能是 DEF-073 在 CI 上又出现一次。只改测试只能让失败快、留证据，消除不了浏览器缺陷本身。

## 5. 方案（只改测试，待审）

**保持不变**：崩溃用例的全部断言；300 秒的用例时限与 `SIGNAL_TIMEOUT_MS`；CI 重试 1 次与 `failOnFlakyTests`；崩溃工具结束与重开的做法；产品代码与 COOP。不加任何重试；新增的上限比用例时限更紧，不放宽任何现有时限。

**A（推荐）**

1. 把 `webkit-storage.ts` 里 DEF-093 的通用部分（`probeStatus`、探测超时的错误类型、错误描述）挪到中性的模块，例如 `support/navigation-diagnostics.ts`。`openArchivePage` 改为引用它，行为与原有 7 条单元测试不变。
2. 新增“限时打开一页”：`page.goto(url, { timeout: 30_000 })`。失败时附上下面三项再抛出：
   - 测试进程以 5 秒的时限请求同一地址（用项目的 baseURL 拼出绝对地址）的结果：状态码，或几秒内无回应，或错误与错误码；
   - 文档请求在浏览器里的经过：有没有发出、回应的状态、失败原因。只用公开的 request、response、requestfailed 事件，不记请求头、Cookie 与正文；
   - 主框架地址（about:blank 还是目标页）与上下文里的页面数。
3. `openCrashProbe` 第 149 行改用它，限时 30 秒；平时这一步 0.5～0.6 秒。四个崩溃用例文件（write-atomicity、mirror-atomicity、indexeddb-restore、indexeddb-restore-stale-mirror）都经它打开探针页。

**效果**：约 30 秒失败，报错能直接与 UR-035 的签名对照。用例仍然失败，main CI 再撞上照旧停下、不重跑。

**B（可选，另批）**：按 `context-close-protocol.ts` 的接法，在 crash-webkit 项目里记录导航相关的协议方法名、编号、时刻与目标类型，失败原因按白名单保留，只在超时时写附件。这样能唯一判定是不是 UR-035。代价是依赖 playwright-core 1.63.0 的内部日志对象，升级之后要重新核对。

**不建议**：

- 卡住就重开或再导航：会把 DEF-073 藏起来，违背“保留失败，不靠重跑凑绿”；
- 测试构建去掉 COOP：改变了产品行为；
- 全局设 navigationTimeout：影响面大，可以另议；
- 升级 Playwright：1.64.1 的相关逻辑没有变，而且不属于只改测试。

## 6. 验证计划（每一步需需求方同意）

1. **单元测试**（经 `run.py` 按 unit 登记，先写失败的测试）：服务端探测的三种结果；文档请求的经过；主框架地址与页面数；本机 HTTP 服务上的真实探测；`openArchivePage` 原有 7 条照样通过。
2. **变异核对**：分别去掉限时、服务端探测、请求经过的记录，每一处都要被单元测试报出来。
3. **本机浏览器**（需批准，经 `run.py` 按 e2e 登记，串行）：
   - 用不提交的临时脚手架（`context.route` 永不放行）造出确定的卡住：改前等满时限，改后约 30 秒失败并带诊断。Chromium 与 WebKit 各一次。
   - crash-chromium、crash-chrome、crash-webkit 各跑一次 `specs/crash/` 下的四个文件，要求全部首过、耗时同一量级。macOS 上跑 crash-webkit 时，机器上不能有别的 Playwright WebKit。
4. **分支 CI**：随 P2 分支的原六项 CI 一起跑（S6）。验收只看没有回归、确定的卡住能被快速判失败并带上诊断；CI 通过不说明缺陷已消失。

## 7. 登记

- DEF-073：补记 #112 这次签名吻合、但不能唯一归因的现象。
- DEF-094（新）：导航不限时、不带诊断，排进 P2 第一步（P2 设计 §3.1），按 A 实施；B 由需求方定。关闭条件：A 实施，单元测试与本机确定卡住的验证通过，独立审查通过，分支 CI 通过。
- P1 实施记录把“第一次重开”订正为“第 6 次”。

## 8. 仍未知

- 这次是不是 UR-035：缺协议日志与原生日志。
- 为什么是第 6 次：同样的流程前 5 次都正常。进程交接本来就是偶发的竞态（UR-035 的对照里 218 轮出现 1 次，不能据此估算比例）；看不出与“写入中途被结束”有关。
- CI 上的发生率：全片只有这一次。
- DEF-093 是否同因：要等它加上的诊断下次出现时才能回答。
- 上游修复（WebKit 325840 / PR 75569）是否已进 Playwright 的发行版：没有联网查。

## 附：取证方法、安全处理与主会话的核对

- **解压**：先核对条目，没有绝对路径、`..` 与符号链接，再解压到会话临时目录里新建的空目录（58 个文件，跳过 0 个）；trace 另解压一份。
- **脚本**：放在数据目录之外，用 `python3 -I` 运行。只输出选定的字段，不输出请求头、Cookie、调用参数与正文；含敏感键名的行一律略去；`failure-diagnostics/…/cookies.txt` 没有打开。
- **仓库只读**：源码经 `git show b3302447:…` 与 `git show c3a050d8:…` 读取；分析期间没有改文件、构建、跑测试或启动浏览器。
- **主会话的核对**：
  - 用另写的脚本读失败那次的 `test.trace`：浏览器一共启动 7 次（第一次加 6 次重开），前 6 次之后的打开各 516～584 ms；第 7 次启动（第 6 次重开）之后的打开挂了 291,070 ms，以报错结束。与 §3 一致。
  - 经 `git show b3302447` 核对：`crash-probe.ts` 的 `page.goto` 没有时限；`browser-crash.ts` 启动选项里没有导航时限；`security-headers.ts:25` 是 COOP same-origin。
  - DEF-073 的登记写的正是“WebKit COOP 导航在进程交接时被旧进程迟到事件取消，纯 loopback 已复现”。
