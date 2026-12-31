# 架构总览

> **2026-12-27 M6-P5**：平台功能与可靠性。合并与遗留以 [P5 交接单](../v0.1/M6-文字文档/handoffs/P5-交接单.md) 为准。
> - 文字文档：列表、搜索、分享、回收站、复制与恢复、历史预览、本机草稿页、管理端转移都支持；断网、崩溃、交接、撤权与表格一样（US-M6-14、15）。
> - 两类共用：已打开的页面每 30 秒核对正在显示的图片还能不能读（DEF-088，[ADR-023](../adr/ADR-023-资源回收与备份水位.md)）；离开编辑时撤回还没选定的拼音（DEF-107），得知读不到了，本机没同步的那一份当场清掉（DEF-108，[ADR-027](../adr/ADR-027-共用编辑会话层与编辑器接口.md)）。
> - 没有新的 SDK 补丁，没有数据库迁移。见文末“M6-P5 平台功能与可靠性”一节。

> **2026-12-27 M6-P4**：图片、链接与粘贴。合并与遗留以 [P4 交接单](../v0.1/M6-文字文档/handoffs/P4-交接单.md) 为准；从 WPS 复制来源与真实输入法的核对放到 M6 收官前（DEF-006、DEF-103）。
> - 文字文档：超链接、图片（插入、粘贴、拖放、浮动的位置与绕排）、从网页、Word、WPS 与本平台粘贴、合并的格子（US-M6-04、05、06、11）；平台策略见 [ADR-028](../adr/ADR-028-文字文档档案与平台策略.md)。
> - 两类共用：没有谁接的文件与链接，松手在页面哪里都不让浏览器打开；输入法处理过的 Esc 不关对话框（[ADR-015](../adr/ADR-015-查看者的只读加固.md)）。
> - SDK 补丁新加 10 处（UR-061～UR-065、UR-067、UR-074～UR-076、UR-080，[ADR-010](../adr/ADR-010-编辑器适配层与内部API登记.md)），打补丁的包仍是 18 个。
> - 测试：一个浏览器的全套回归改在本机 Docker 的 Linux 里跑，不占桌面（[测试资源规范](../testing/test-resource-lifecycle.md)）。见文末“M6-P4 图片、链接与粘贴”一节。

> **2026-12-26 M6-P3**：中文输入与编辑体验。合并与遗留以 [P3 交接单](../v0.1/M6-文字文档/handoffs/P3-交接单.md) 为准；真实输入法的人工核对与 Codex 评审放到 M6 收官前补（DEF-103、DEF-104）。
> - 文字文档：输入法事件归一（撤销重做不多删、不插回拼音）、`/` 不吞字与平台的菜单、表格与守卫、查找替换（US-M6-07、09，US-M6-04 的表格部分）；平台策略见 [ADR-028](../adr/ADR-028-文字文档档案与平台策略.md)。
> - 两类共用：交互屏障在页面载入时注册一次、开始切换之前先收尾输入（[ADR-027](../adr/ADR-027-共用编辑会话层与编辑器接口.md)）；表格编辑器页的全部编辑框也装上归一；构建不再产生模块预加载（[ADR-008](../adr/ADR-008-平台前端的基础与界面组件库.md)）。
> - SDK 补丁新加 9 处（UR-045～UR-053，[ADR-010](../adr/ADR-010-编辑器适配层与内部API登记.md)）。
> - 测试与 CI：先本机、后远程，原六项与托管 Mac 到 M6 收官统一跑（[ADR-026](../adr/ADR-026-M5阶段接续与集中验收.md) 的 M6 附录）。见文末“M6-P3 中文输入与编辑体验”一节。

> **2026-12-10 M6-P2**：文字文档编辑器与只读。分支 CI、合并与 main 同 SHA CI 以 [P2 交接单](../v0.1/M6-文字文档/handoffs/P2-交接单.md) 为准。
> - 文字文档能新建、编辑、保存、重开与阅读（US-M6-01、02、03、08、12，US-M6-13 的页面部分）；doc@1 定稿（[ADR-028](../adr/ADR-028-文字文档档案与平台策略.md)），以后改插件清单或影响数据的配置发 doc@2。
> - 编辑器页按类型装配、按需引入两类编辑器，两种编辑器分设首屏预算；内部 API 加两个不连带表格的出口（ADR-010 的 M6-P2 补充）。
> - 加载时的规范与写回，与服务端同源；只读守卫、隐藏菜单与过渡期守卫，P3～P5 才开放的入口先隐藏并守卫。
> - 页面自检加文字文档的场景，托管 Mac 上跑真实 Safari；托管 Mac 的 WebKit 拆两片。见文末“M6-P2 文字文档编辑器与只读”一节。

> **2026-11-22 M6-P1**：文字文档底座。分支 CI、合并与 main 同 SHA CI 以 [P1 交接单](../v0.1/M6-文字文档/handoffs/P1-交接单.md) 为准。
> - 契约与数据加上 `doc` 类型与 doc@1 档案，响应里的类型字段对没见过的取值宽容。
> - 服务端按档案检查快照、按档案规范化，保存与另存为副本交叉核对上报的档案（DEF-055 关闭，[ADR-011](../adr/ADR-011-文档内容与保存协议.md) 的 M6-P1 补充）。
> - 编辑器页的编排抽成共用编辑会话层 `features/document-editor`，表格编辑器改为它的扩展，表格的行为不变（[ADR-027](../adr/ADR-027-共用编辑会话层与编辑器接口.md)）。
> - P1 的新建仍只收表格。见文末“M6-P1 文字文档底座”一节。

> **2026-11-18 M6**：M6 文字文档总设计审批通过（[总设计](../v0.1/M6-文字文档/00-M6-总设计.md)，00 号计划书 r31），从 M6-P1 开始实施。共用编辑会话层、按类型加载编辑器与 doc@1 档案，随各 Phase 写进本文与 ADR-027、ADR-028。

> **2026-11-16 M5-P9**：`v0.1-m5` 之后补做 P7、P8 的 Codex 合并后评审，确认的问题由唯一 M5-P9 分支修复（CX1、CX2、CX3、CX5、CX6、CX7）；CX4 登记为已知限制（DEF-088，M6 的共用编辑会话层补图片权限复核）。见文末“M5-P9 Codex 合并后评审修复”一节；分支 CI、合并与 main 同 SHA CI 以 [P9 交接单](../v0.1/M5-表格能力与资源/handoffs/P9-交接单.md)为准。M6 总设计审批前不实施 M6。

> **2026-11-15 M5-P8 收口**：托管 Mac 第 8 轮的原件经独立接受，DEF-074 关闭；需求方裁决打标签前的剩余范围，同意 main 同 SHA 原六项 CI 成功之后打 `v0.1-m5`。第 5 轮之后的修复见文末“M5-P8 完整收官”一节。不启动 M6。

> **2026-11-10 M5-P8**：M5 完整收官由唯一 M5-P8 分支补齐：Q-10 收紧、托管 Mac 门禁（DEF-074，`mac.yml`）、原生交互补验（DEF-004 的表格部分、Q-13、Q-14；Excel 及 Word、Pages 来源没有可用应用，记账到 M7 前裁决）以及补验查出的 DEF-081，见文末“M5-P8 完整收官”一节。分支 CI、合并、main 同 SHA CI 与 `v0.1-m5` 以 [P8 交接单](../v0.1/M5-表格能力与资源/handoffs/P8-交接单.md)为准。不启动 M6。

> **2026-11-05 M5-P7**：M5 工程交付（main `cd2d6403`）之后，整体独立审查确认的问题由唯一 M5-P7 分支修复，行为调整见文末“M5-P7 审查问题修复”一节；分支 CI、合并与 main 同 SHA CI 以 [P7 交接单](../v0.1/M5-表格能力与资源/handoffs/P7-交接单.md)为准。M5 完整验收（DEF-074）、标签与“不启动 M6”保持。

> **2026-11-04 当前批准**：M5-P6 按 ADR-026 工程收尾新附录接续正常合并、最终 main 同 SHA CI 和退役；Mac 原完整验收按 DEF-074 留待补验，实际工程关闭以 [P6 交接单](../v0.1/M5-表格能力与资源/handoffs/P6-交接单.md)的完成回执为准。**M5 工程收官后停止，不启动 M6 设计或实施。** 下方旧待决定状态仅为历史。

> **2026-11-04 P6 进展**：唯一 P6 分支已完成 selftest 准备期生命周期、外部请求观察与隔离验证/资源治理。固定 `82c3c266..ad6e9470` 的 93 件增量已通过[独立源码审查](../v0.1/M5-表格能力与资源/reviews/P6-S6-阶段源码审查.md)，C/I/M=0/0/0；Linux CI `41682412692` 原六项全绿，精确用例、资源及独立原件审查已接受，必要证据已实际 pin，见[实际结果](../v0.1/M5-表格能力与资源/reviews/P6-S5-Linux完整预验收结果.md)。P5 已本地工程合并，P6 未合并，Mac 长测继续暂停，M5 未完整验收；下方较早阶段记录保留其历史时点。

> **2026-11-02 工程接续**：CSV 产品实现保持，P5 依据需求方批准的 [ADR-026](../adr/ADR-026-M5阶段接续与集中验收.md)完成快速门禁、相关证据及独立工程审查后本地合并；全量 Gate、完整容器、最终 CI 与推送统一留给 P6/M5 收官。本地中间状态不作完整验收或发布声明，桌面故障的长测运行条件仍须处理，见[本地工程复核](../v0.1/M5-表格能力与资源/reviews/P5-S6-本地工程收尾复核.md)。

> **P5 接续（2026-11-01）**：客户端 CSV 的 S1–S5 已实现并验证，报告凭据 I-01 经用户批准完成局部修复及受限隔离。当前进入 S6 独立阶段审查和完整门禁，尚未合入 main；原生/M4 欠账保持。[ADR-025](../adr/ADR-025-客户端CSV与保存边界.md)说明格式、SDK 适配、宿主身份及同页新建与原保存管道的边界，[P5 交接单](../v0.1/M5-表格能力与资源/handoffs/P5-交接单.md)记录实际验证和待验条件。

> **2026-11-01 实际接续状态**：P4 已完成正常合并推送，最终 `main@884591c8` 同 SHA CI `41279765991` 六项通过，原件已冻结、必要忽略材料已保留，唯一 P4 worktree 与分支已正常清理。关闭回执 `.codex/handoffs/m5-p4-20261022/s6/p4-completion-r15.json` 四项均为 true（SHA-256 `d3e46fca5839910da4f8bcab2a84247659a69c65a89e97e42c61ab31d4355185`）。DEF-061 本项目实现关闭；没有可用历史时不能保证恢复。当前从该 main 建立唯一 `codex/m5-p5-csv` worktree，开始 P5 客户端 CSV。CI 原环境仍为 `host-disposal-pending`，未实测平台销毁；旧失败、共享 Docker 旧句柄、原生环境及 M4 验收/标签欠账保持，M5 整体尚未验收。

> **2026-11-01 合并前本地验收（历史记录）**：受测提交 `e1177abe` 的 full24/container09 已按原完整范围串行通过并获独立接受：720 文件/17,301 项单元与集成，2,424 项 E2E 首过及 16 个原平台跳过，容器 339 首过；4,648 项源码/形态与 16 SDK 同源。1,121 个 profile 及本轮 Docker 资源已实际清理，必要报告已 pin。旧 full23 保留中断，睡眠相关证据及 10 项清醒复验保存，11 个完整失败 profile 已安全退役。合并前 main 基线为 `3dc2cde0`；接续结果文档独审、正常中文提交、`--no-ff` 合并推送、同最终 SHA 六项 CI/十份报告、冻结与实际关闭。P4/DEF-061 未关闭，P5 未开始；旧 full21 SIGKILL 与 CI `41220859473` 的确切根因仍未知。见[最终验收记录](../v0.1/M5-表格能力与资源/reviews/P4-S6-最终CI与关闭复核.md)。

CI 的 E2E 分片由独占进程监督器直接运行原 Playwright CLI，按随机 UUID 与内核进程身份确认全部写入者退出后再归档；CI 专用 fork preload 仅传递非秘密归属标记。正常本机/容器入口、原用例范围、单例时限与覆盖率要求保持，详细预算和验证边界见 [P3-S6 局部修复与收尾复核](../v0.1/M5-表格能力与资源/reviews/P3-S6-链接修复与CI收尾复核.md)。

> 活文档：每个 Phase 结束时更新｜本次记录：v0.1（M4 工程交接及 M5 工程交付完成；M5-P7 审查问题修复；M5-P8 完整收官；M5-P9 Codex 合并后评审修复）｜更新：2026-11-16

**接续状态**：M4 工程交接已合入 `main@609574d3`；DEF-073/UR-035、完整验收和标签继续挂账。M5-P1/P2/P3 已完成工程交付，最终 P3 main 为 `3f498f7b`。Excel、Safari 和剩余 Finder 原生矩阵保持原环境欠账，不豁免产品缺陷或自动化失败。P4 当前输入、完整门禁和后续关闭条件统一见[P4 最终验收记录](../v0.1/M5-表格能力与资源/reviews/P4-S6-最终CI与关闭复核.md)；P4 已关闭，P5 已从最终 main 建立唯一工作区。

## 1. 目标形态与当前进度

M5-P3 已完成的实现保持既有边界：contracts 的 `canonicalLink` 统一表单、命令、粘贴和明确点击导航；documents 的快照检查沿原子进程/保存协议返回有界 `linkLocations`，页面用当前实例名称显示位置，不回显正文或地址。正式工具栏、右键和快捷键支持普通/富文本与内部目标，查看者防火墙独立执行。没有新增后端接口、数据库迁移、快照版本或第二条保存通道。

固定 Univer 1.0.1 的适配登记集中在 ADR-010：异步数据验证属于原 Workbook/Worksheet 与同格代次，退役不写新实例；规则面板按顺序保留字段增量和范围历史；条件格式使用当前输入验证；编辑栏、单元格与表名维护逻辑/原生选区及定时任务归属。补丁保持 ES/CJS 对称和可移除条件，当前累计 16 个固定包，未升级 SDK。S4 的逐项 UI、历史、保存重开/查看者和 S5 的六类公式、两次上传、恢复/Worker 退路已验证；详见 [P3 能力报告](../v0.1/M5-表格能力与资源/reviews/P3-能力验收报告.md)。P3 完整 Phase 审查、本机完整门禁、容器及最终同 SHA 六项 CI 均已通过，原件冻结和清理见 [P3 交接](../v0.1/M5-表格能力与资源/handoffs/P3-交接单.md)。

目标形态见 00 号计划书 §9.1：浏览器里的平台页面与编辑器页（Univer），同源访问 NestJS 模块化单体，数据在 PostgreSQL 与持久化资源目录里。

| 部分 | 当前状态 |
|---|---|
| 前端 `apps/web` | 平台页面：登录页、我的空间（个人空间的文档列表、新建表格）、404 与错误页（M1-P3、P4）；修改密码、接受邀请与重置密码的公开页面、管理界面（账户、邀请、审计，按需加载）（M2-P1）；左侧导航与空间页、成员页（按需加载）、管理界面的团队空间与停用者文档的转移（M2-P2）；空间页里的文件夹导航与行内操作（新建、改名、移动、复制、删除）、回收站页与顶栏搜索（各自按需加载）（M2-P4）；表格编辑器页（M1-P4：整页加载，显式保存；M2-P2 起返回文档所在的空间；M2-P3 起查看者的只读加固；M3-P1 起编辑租约，M3-P2 起阅读与编辑、另存为副本，M3-P4 起自动保存与打开自检，M3-P5 起交接规则）；管理界面账户页的吊销本机密钥与状态列的版本（M3-P6）；本机发件箱的底座（M4-P1，ADR-020：`shared/outbox/` 的 IndexedDB 存储与写入栅栏、加密、写入管道、OPFS 的冗余、本机密钥的客户端、本机存储的状态与合一的清理，`features/sheet-editor/outbox/` 的发件箱 Worker；P2 已接入编辑器页：唯一工作草稿来源、双层保存事实、重连编辑权许可、换钥与部署开关；P3 已接入判定表、原子接手/条件清理、冲突副本、明确恢复与固定时限接手；P4 已完成本机草稿页、三处列表标记、会话资格、启动维护与完整本机清理；P5 已接入公式 Worker 故障后的同会话主线程重建，该 Phase 的 S6 累计验收及 main 同 SHA 六项 CI 已通过）；M5-P2：正式 PNG/JPEG/WebP/GIF 浮图与单元格图片、受管复制/粘贴/拖放、图片失败反馈和每实例退役清理 |
| 后端 `apps/api` | 横切能力（M1-P2）；账户、个人空间、会话与登录、默认拒绝的认证与 CSRF 防护、文档元数据的列表与读取、命令行初始化管理员、托管前端产物（M1-P3）；新建文档、读取内容、按修订号保存（M1-P4）；修改密码、邀请注册与重置密码的一次性令牌、停用与启用、系统管理员的授予与取消、同事目录、系统管理的接口与审计查询、运维的重置链接命令（M2-P1）；团队空间与成员、有效权限与"可访问文档"、按空间列出与新建、收回写入权的入口、停用者文档的转移（M2-P2，ADR-014）；文件夹、改名移动复制、回收站与恢复、永久删除与 jobs 模块的 30 天自动清理、按标题搜索（M2-P4，ADR-016）；复核之后的加固（M2-P6：登录限流的三个维度与解除锁定、签发人离任作废链接、团队空间名称的判重键、复制在锁下重新判断、数据库繁忙的回答等，见各节）；编辑租约（M3-P1）、另存为副本与条件读取（M3-P2）、保存协议加固（M3-P3）、打开自检失败的上报（M3-P4）、交接规则（M3-P5）、本机密钥（M3-P6：取用、吊销与审计、心跳带版本、主密钥只给应用进程与启动自检）；本机草稿的批量文档事实、携带原会话失效原因的认证响应（M4-P4，无 PostgreSQL 迁移）；M5-P1：图片处理子进程与硬预算、私有对象/持久预留/配额、按文档权限读取，以及保存和副本中的完整资源引用关系 |
| 共享契约 `packages/contracts` | 错误响应（含可选的 `details`）与错误码、审计动作、健康检查、请求头；账户与空间的规则、登录与会话、文档的列表与元数据、新建与保存、快照的常量、收敛的模板快照、编辑器页的地址；文件夹、文档的整理、回收站与搜索（M2-P4）；名称的空白与判重规则（M2-P6）；编辑租约、编辑状态与交接（M3-P1、P2、P5）、保存协议的信封与链接判定（M3-P3）、本机密钥（M3-P6）；本机草稿的保留期（M4-P1）、批量文档事实与会话失效原因（M4-P4）；M5-P1/P2：图片格式/字节/像素边界、上传响应及固定错误、有界保存拒绝位置与规范资源 URL |
| 数据库 | PostgreSQL 18；`audit_events`、`users`、`spaces`、`auth_sessions`、`auth_login_throttles`、`auth_invitations`、`auth_password_resets`、`space_members`、`folders`、`trash_entries`、`documents`、`document_contents`、`document_revisions`、`document_grants`、`document_edit_leases`、`document_save_receipts`、`user_local_keys`、`assets`、`asset_objects`、`asset_object_claims`、`asset_quota`、`document_asset_links`、`document_checkpoints`、`document_history_buckets`、`document_checkpoint_assets`、`document_upgrade_batches`、`document_upgrade_sources`、`document_upgrade_barrier`、`asset_reference_activity`、`asset_object_deletions`（§7 的表清单；P4 尚未整阶段交付）；迁移由单独的命令执行 |
| 编辑器适配层 | `apps/web/src/editor/`（M1-P4，ADR-010）：插件档案 `sheet@1`、公式 Worker、身份替换（ADR-009）、变更检测、公式收齐、`IMAGE()` 的限制、按阶段开放的入口守卫（P2 开放表格图片，P3 开放正式链接，背景/文档图片仍关闭）、内部 API 的登记；销毁之后不抛错的语言服务、打开自检的资源守卫与判定、主线程公式模式的档案变体（M3-P4 起存在；M4-P5 起用于生产故障退路，`formula=main` 仍只属于测试构建）、组合输入与面板防抖的观察（`composition-watch`、`panel-debounce-watch`，M3-P4）、还没写进模型的输入合成一个状态（`uncommitted-input`：单元格编辑器与面板的防抖，保存的状态机据此算未保存与离开提示，M3 合并前评审 CX4）、主线程模式下销毁之前停下正在算的一轮（`formula-round-stop`，M3-P4）；能不能编辑在创建时决定，只读守卫与只读的界面（M2-P3，ADR-015）；SDK 偏好服务在 UniverUIPlugin 注入点替换为每编辑器实例的内存实现（M4-P4）；M5-P2：`images/` 统一实例资源、系统输入与 SDK IO，IMAGE 在名称展开前与运行期双重核对来源，九份固定 1.0.1 补丁覆盖实际 ES 入口（ADR-022） |
| 部署 | 生产镜像（多阶段构建、非 root、健康检查）；测试环境：应用 + PostgreSQL 18 + Caddy（HTTPS）；迁移是一次性任务；数据库两个角色；容器 E2E（M1-P5，ADR-012，§8）；共享依赖输入包含 `patches/`，完整安装与 API 生产依赖安装均按固定补丁执行 |

## 2. 仓库结构

| 目录 | 包 | 作用 |
|---|---|---|
| `apps/web` | `@nerve-office/web` | 前端（React 19 + Vite 8；ADR-008）：三个入口页 `index.html`（平台页面）、`editor.html`（编辑器页）与 `history-preview.html`（独立历史只读预览）；`build/` 是构建插件（第三方许可清单），`third-party-licenses/` 是发布包里缺许可文件的包的正文；`dist/` 是生产构建，`dist-e2e/` 是加上 CSP 探针与编辑器的 E2E 探针（M2-P3）的测试构建 |
| `apps/api` | `@nerve-office/api` | 后端（NestJS 12，纯 ESM，Nest CLI 构建；ADR-004） |
| `packages/contracts` | `@nerve-office/contracts` | 前后端共享的请求与响应结构（zod）、错误码、审计动作 |
| `tools` | `@nerve-office/tools` | 质量门禁、故事对照、提交钩子、`verify` |
| `tests/integration` | `@nerve-office/integration-tests` | 基于真实 PostgreSQL 的集成测试：进程内的真实应用、真实进程（构建产物）、每个测试文件独立的数据库 |
| `tests/e2e` | `@nerve-office/e2e` | Playwright：本机模式测真实后端 + 数据库 + 测试构建（本机 Chromium、Chrome、WebKit，CI 另加 Edge）；外部模式测部署好的环境（容器 E2E）；重启项目（US-M1-10） |
| `deploy` | — | `Dockerfile`（生产镜像）、`sql/bootstrap-roles.sql`（数据库两个角色）、`test/`（测试环境的编排与 Caddy）、`dev/`（开发用的 PostgreSQL）、`README.md`（部署说明） |

模块系统、contracts 的导出条件与边界的强制方式见 ADR-003；版本基线见 ADR-002。

## 3. 后端

```text
apps/api/src/
  app/            应用的组装：根模块（含全局守卫）、HTTP 管线、优雅退出、进程入口 main.ts；
                  index.ts 是命令行与集成测试共用的程序接口（含不带 HTTP 的 initializeAdmin）
  shared/         AppError、@Public()、@SystemAdminOnly()、按时间排序的游标、LIKE 的"包含关键词"等共用的内核；子进程池 process-pool（M3-P3）、按键限份数的 keyed-quota（M3-P3 审查之后）
  modules/
    config/       环境变量（NERVE_*，机密可以用 _FILE），启动时校验；只有这里读 process.env
    logging/      pino 根日志、请求日志与请求标识、脱敏、请求上下文（认证后带 userId）、注入的 AppLogger、Nest 日志适配
    security/     安全响应头（M0 定稿的 CSP 等）、JSON 请求体的上限与嵌套深度、元素数量、代理未被信任的告警
    database/     连接池与超时、Drizzle、TransactionRunner（写事务 run——可带限时 limit：第一条语句里按数据依赖先把 transaction_timeout 设成 0 再设成 timeoutMs、读 BEGIN 至今的时长，超过 startWithinMs 就 LateTransactionStartError，M3-P5——与读请求的只读快照 readSnapshot，ADR-017）、迁移执行、就绪检查；
                  请求级的提交记录 CommitLedger（M2-P6）
    audit/        审计事件（只追加）；启动时检查数据库角色能否关掉审计表的触发器
    health/       存活与就绪探针（公开）、应用的运行状态
    assets/       图片完整处理、进程准入与硬预算、私有文件、元数据/持久预留/组织配额；向上提供上传、已授权读取及引用事实，不反向依赖 documents（M5-P1，ADR-021）
    spaces/       空间与成员的数据与不变量：个人空间、团队空间（创建、改名、全员可见、归档与恢复）、成员与空间角色（至少保留一个空间管理员）、
                  权限用的空间事实（M2-P2）；没有控制器，不判断谁能做什么（users、auth、documents 都依赖它）
    users/        账户、Argon2id 的密码哈希（并发与排队都有上限）、验证凭据、初始化首个管理员；停用与启用、系统角色（至少保留一个有效的管理员）、
                  建账户与个人空间（初始化与接受邀请共用）、同事目录与账户列表（M2-P1）
    auth/         登录、退出、会话、登录限流；会话守卫（含系统管理员接口的检查；标了 @BackgroundRequest() 的接口不顺延登录，M3-P2）与 CSRF、Origin 守卫；@CurrentPrincipal()；
                  修改密码、按人撤销会话、邀请注册与重置密码的一次性令牌与尝试限流（M2-P1，ADR-013）
    admin/        系统管理的接口与跨模块的编排：账户、邀请、重置链接、审计查询（M2-P1）；团队空间的创建、全员可见、归档与恢复，
                  停用接上收回写入权，停用者文档的转移（M2-P2）；只给系统管理员
    workspace/    面向成员的空间接口与编排（M2-P2）：我能看到的空间、空间页头、成员的查看与管理、改名；
                  文件夹、文档的整理与复制、回收站、按标题搜索（M2-P4）；分享的写入编排与授权列表、"与我共享"、搜索结果与"与我共享"里个人空间的所有者人名（M2-P5）；授权经 documents 的访问策略；
                  编辑权的接口（申请、心跳、释放、编辑状态，补持有者的人名，M3-P1，ADR-018；编辑状态带 canEdit、编辑状态与心跳是后台请求，M3-P2）
    documents/    文档：按空间列出与读取、新建到指定空间（模板快照、requestId 幂等）、内容的读取与保存（ADR-011）；有效权限的唯一入口与
                  "可访问文档"的条件（范围与状态两维）、writeEpoch 与收回写入权的入口、转移（M2-P2，ADR-014）；
                  文件夹（层数存列、最多 10 层）、改名与移动与复制、回收站的删除单元与恢复、永久删除、按标题搜索（M2-P4，ADR-016）；
                  同一个空间里的结构性改动由空间树的 advisory lock 串行，保存内容不取这把锁；
                  单独授权（M2-P5：`document_grants` 与仓储、有效权限并上授权、分享在事务里的锁下复核与写入、收回写入权的 userDocuments）；
                  编辑租约（M3-P1，ADR-018：`document_edit_leases`、有效条件的纯函数、申请与心跳与释放与编辑状态、保存时核对租约、收回写入权接入租约；为判断别人的租约绑定的登录引入 auth）；
                  交接规则（M3-P5，ADR-018 的补充：迁移 0025 的请求、保留与接管标记；占用判断 `occupancyOf`、申请怎样对待占着的那一代 `claimOf`、请求与保留的规则 `edit-request-rules.ts`；请求编辑与交出 `EditRequestService`；两个服务共用的事实 `edit-lease-facts.ts`；强制接管的权限位 `canTakeOver` 与操作 `takeOver`、审计 `documents.edit_taken_over`；收回写入权只收回按时间还活着的租约，刚死不久的仍锁文档行等在途的保存——保存的事务从 BEGIN 到提交至多 70 秒——`SAVE_TRANSACTION_START_WITHIN_MS` 10 秒加 `SAVE_TRANSACTION_TIMEOUT_MS` 60 秒，这个前提因此成立）；
                  另存为副本与读取内容的条件请求（M3-P2，ADR-011、ADR-014 的补充：DocumentConflictCopyService、@IfNoneMatch()）；
                  保存协议加固（M3-P3，ADR-011 的修订）：重放预检与回执（save-outcomes、document-save-receipts）、拦截旧客户端（ClientFormatGate）、
                  快照的检查（SnapshotInspector：子进程池，每个账户至多 2 份；snapshot-checks、snapshot-inspection）、requestId 的锁与两张表的记录（RequestLedger）、不缩水（legacy-resources）、保留期清理的入口（RevisionPurgeService）；
                  打开自检失败的上报（M3-P4，ADR-011 的补充：OpenCheckReportsController、OpenCheckReportService，进程内去重与按账户限量的 OpenCheckReportGate）
    local-keys/   本机密钥（M3-P6，ADR-019）：表 `user_local_keys` 与仓储、主密钥环（HKDF 派生、AES-256-GCM 包装）、取用 `POST /api/local-key`、吊销的入口 `LocalKeyRevocation`（只给 admin）、
                  版本的读取 `LocalKeyVersions`（admin 的账户视图、workspace 的心跳）、启动自检 `MasterKeyCheck`；主密钥只经 `LOCAL_KEYS_CONFIG` 注入
    jobs/         应用内的定时任务（M2-P4，ADR-016）：回收站到期的自动清理、修订记录与回执的保留期清理（M3-P3，事务级 advisory lock）；共用的调度器 JobScheduler。
                  只做"按时触发 + 防重复执行"（回收站清理用会话级 advisory lock），
                  删除的语义在 documents；时钟可注入，测试不必等 30 天
    web-hosting/  托管前端产物；/api 以外的其他请求得到统一的 404
  db/
    schema/<模块>/  各模块的表定义；schema/common 是表定义共用的写法（枚举的 CHECK、bytea）
    migrations/   drizzle-kit 生成、人工审阅的迁移
  cli/            迁移命令 migrate.ts、初始化管理员 init-admin.ts、运维的重置链接 reset-link.ts（M2-P1）
```

**请求管线**（`app/configure-http.ts`，顺序一次写定）。管线之前的应用设置：信任代理的跳数取自配置；不发 `X-Powered-By`；不要 Express 按响应体自动算的 ETag（M3-P6 审查 A8：接口的响应都是 `no-store`，ETag 没有用处；响应体里有原始密钥、租约令牌、一次性链接时，它就是这些机密的稳定指纹）——读取内容的 ETag 是修订号，由那个接口自己写，静态文件的由 `express.static` 自己管，都不受影响：

| 顺序 | 环节 |
|---|---|
| 1 | 在途请求计入（优雅退出时要等它们完成） |
| 2 | 请求日志与请求标识（一律生成 UUID；客户端带来的 `X-Request-Id` 合法时只作为 `clientRequestId` 记进日志，M2-P6） |
| 3 | 请求上下文：之后在这个请求里写的日志都带请求标识 |
| 3b | 提交记录（`CommitLedger`，M2-P6）：每个请求一份"有没有事务已经提交"，数据库繁忙时据此回 503 还是 500（ADR-006） |
| 3c | 请求的身份（`RequestIdentities`，auth 模块，M2 Codex 评审）：每个请求一份"会话守卫判断过的身份"，只读快照的开场核对据此在快照里再查一次会话、账户与系统角色（ADR-017） |
| 4 | 代理未被信任的告警：公开地址是 HTTPS、经代理转发来的请求（带转发头）却不是 HTTPS 时，每个进程记一条（DEF-014） |
| 5 | 安全响应头：对所有响应生效，包括错误、404、页面、脚本与 Worker 脚本 |
| 6 | 托管前端产物（配置了 `NERVE_WEB_ROOT` 才有）：只处理 `/api` 以外的 GET、HEAD；带哈希的资源长期缓存，其他不缓存；编辑器页的地址（`/documents/<UUID>`）给 `editor.html`，历史预览（`/documents/<UUID>/history/<UUID>/preview`）给 `history-preview.html`，其他没有扩展名的路径回退到平台页面 |
| 7 | `/api` 以外的其他请求：统一的 404 错误响应 |
| 8 | JSON 请求体：上限取自配置；解析后检查嵌套深度与元素数量。保存快照的正文（`application/gzip`）不经它，由那个路由的拦截器在守卫之后读取 |
| 9 | Nest 路由：前缀 `/api`；全局守卫（先认证，再 CSRF 与 Origin）；全局校验管道（`@Body({ schema })`，zod）；全局异常过滤器 |

**认证与会话**（ADR-007）：
- 服务端会话：令牌在 HttpOnly Cookie 里（HTTPS 时 `__Host-` 前缀与 `Secure`，`SameSite=Lax`），库里只存摘要；空闲过期（12 小时）随活动顺延，不超过绝对过期（7 天）。
- 默认拒绝：除 `@Public()`（登录、探针）外都要求有效的会话；没有会话为 `UNAUTHENTICATED`，会话失效为 `SESSION_EXPIRED`（并清除 Cookie；因换令牌而撤销的——同一个浏览器重新登录、在这个浏览器里修改密码，原因 `replaced`——不清除，免得晚到的响应删掉新的 Cookie，M2-P6 复验 N3）。
- 状态变更的请求：Origin 必须等于公开地址（`NERVE_PUBLIC_ORIGIN`）；需要登录的接口另要求 `X-CSRF-Token` 等于由会话令牌派生的令牌。
- 登录限流按三个维度计数，存在数据库里（M2-P6 复核 A1 起，ADR-007）："用户名 + 来源"（默认 5 次，只锁这个组合；来源的 IPv6 按 /48，M2-P6 复验 N4）、只按用户名（宽得多，默认 50 次，挡住从很多来源猜同一个账户）、只按客户端地址（IPv6 按 /64）：
  - 两个账户相关的维度的计数行记着所属账户：完成重置、接受邀请时清掉这个账户的全部计数；系统管理员可以在账户页解除锁定（记审计）；
  - 先占用名额、再验证，并发的请求也不能多验证；锁定期间不验证密码；
  - 过期的计数与会话在验证之后、事务之外顺带清理，跳过别人锁着的行；
  - 数据库繁忙时，还没得出对不对的结论或已经确认是对的尝试退回名额，猜错之后照样计数（M2-P6 第 3 片复验）；
  - 登录成功、失败与退出都写审计。
- 新建会话的写操作（登录、修改密码、接受邀请、完成重置）在业务事务里拼好响应（`SessionResponses`），全部成功之后才写 Cookie（M2-P6 第 3 片复验）。
- 修改密码（M2-P1）：要输入旧密码，经登录限流（与猜登录密码同一套计数），改完撤销本人的全部会话，为当前页面新建一个（换掉令牌，M2-P6 复核 B1）；停用账户、签发与完成重置时撤销这个人的全部会话。
- 验证在事务之外，事务里先锁账户行复核（M2-P1 审查，ADR-007 的补充）：登录用 `FOR SHARE` 复核账户有效、凭据的版本（`password_version`：换凭据时加一，按新参数重新哈希不变）还是验证时的那个；修改密码、签发与完成重置、停用、启用、系统角色用 `FOR NO KEY UPDATE`。锁的顺序统一为 system-admins 的 advisory lock（停用与系统角色排他，其他管理操作共享，都在锁里复核操作者）→ 按登录名的 advisory lock（邀请）→ 账户行 → 重置行或邀请行 → 限流计数 → 会话行 → 空间树的 advisory lock（按空间 id，M2-P4）→ 空间行 → 成员行 → 文件夹行、文档行、回收站行 → 租约行（申请、释放、交出与收回写入权先锁文档行、再锁租约行，心跳与请求编辑只锁租约行；明确结束在类型上凭先锁文档行、再锁住的租约行 `LockedEditLease`，M3-P1，M3 合并前评审 CX1，ADR-018）（M2-P2、P4，ADR-014；M2-P6 复核订正：树锁之下文件夹行、文档行、回收站行的先后因操作而异（删除文件夹、恢复、永久删除是"文档行 → 回收站行 → 文件夹行"），不成环靠的是"文件夹行与回收站行只被持有所在空间树锁的事务改动"；转移是唯一不取树锁的跨空间操作（只搬正常状态的文档到根目录）。见 ADR-014）。会话守卫发现账户不可用时撤销这条会话、不顺延。
- 系统管理员的接口（M2-P1）：`@SystemAdminOnly()`，会话守卫在认证之后检查系统角色（每个请求重新读取）；取消与停用系统管理员时至少保留一个有效的管理员（advisory lock 串行）。
- 一次性令牌（M2-P1，ADR-013）：邀请与重置的令牌只存摘要，链接的令牌在 `#` 之后；邀请的签发与接受按登录名取 advisory lock；签发重置时旧密码随即失效（换成不可用的哈希）；尝试限流按地址、与登录的计数分开，只有"没有这个令牌"计入失败；"找到了但不能用"另按链接的记录计数，到上限之后只记日志、不再写审计（M2-P6）；事务里复核不通过与查令牌时就不能用的一样处理、记审计。签发人被停用或取消系统管理员时，他签发的未用链接在同一事务里作废（M2-P6 复核 A2）。
- 密码用 Argon2id（@node-rs/argon2），参数可配置，有强度下限；同时进行的哈希有上限，免得占满 libuv 的线程池；排队的长度与等待时长也有上限，超出时这次不验证，返回 503 与 `Retry-After`，退回限流的名额（DEF-015）。首个管理员用命令行初始化（`init-admin`，密码从终端或标准输入读取）。
- 契约里的响应结构是宽松的（客户端丢弃不认识的字段，接口只做加法时旧页面照常工作），请求结构是严格的；服务端只发契约里的字段，集成测试按原文核对。请求里的 UUID 大小写都接受，契约统一转成小写（`uuidSchema`，M2-P2）：服务端按字符串比较 id 的地方只见到小写。

**接口**（M1-P3、P4）：

| 接口 | 说明 |
|---|---|
| `POST /api/auth/login`、`POST /api/auth/logout`、`GET /api/auth/session` | 登录、退出、当前会话（账户、个人空间、CSRF 令牌） |
| `GET /api/documents?spaceId=&limit=&cursor=` | 一个空间的文档（看不到与不存在的空间都是 404），按更新时间从新到旧，keyset 分页；没有 `spaceId` 时是个人空间（M2-P2） |
| `POST /api/documents` | 新建（`{ type, title?, requestId, spaceId? }`）：建在指定空间（要有新建权限；没有指定时是个人空间），内容是收敛的模板换上新的 `unitId`，修订号 1；同一个 `requestId` 的重放同样 201，返回同一份文档 |
| `GET /api/documents/{id}` | 文档元数据（含修订号、档案、格式版本、所在的空间）与调用者的权限；看不到的与不存在的文档都是 404 |
| `GET /api/documents/{id}/content` | 当前快照：gzip 字节原样下发（`Content-Encoding: gzip`），修订号作 ETag；带 `If-None-Match` 而修订号对得上时 304，只带 ETag（M3-P2，DEF-017） |
| `PUT /api/documents/{id}/content?baseRevision&requestId&clientInstanceId&localSeq&writeEpoch` | 保存（正文是 gzip 压缩的快照，请求头 `X-Edit-Lease` 带编辑租约的令牌）：压缩前后都限 5 MiB、基本校验、锁文档行、按 `requestId` 幂等、锁下核对登录、要求有效的编辑租约（M3-P1）、按基准修订号条件写入；冲突时 409，`details` 带当前修订号及其来源。M3-P3 起另带客户端的构建与数据格式（`clientBuild`、`univerVersion`、`profile`、`formatVersion`）与 `formulasPending`，内容与当前相同时不递增（`unchanged: true`，留回执），见 ADR-011 的修订 |
| `GET/POST/PUT/DELETE /api/documents/{id}/edit-lease` | 编辑租约（M3-P1，ADR-018）：编辑状态（能读就能看）、申请（要能编辑；别人持有时 409 `EDIT_LEASE_HELD`；成功时给令牌、代次、修订号与当前修订的来源）、心跳续租（失效时 409 `EDIT_LEASE_LOST`）、释放（持有者本人、令牌是当前这一行的才结束，一律 204；释放与交出先锁文档行、再锁租约行，与在途的保存互斥，释放不了的不取锁，M3 合并前评审 CX1）；M3-P2 起编辑状态带调用者能否编辑（`canEdit`），编辑状态与心跳不顺延登录（`@BackgroundRequest()`）；M3-P5 起申请带 `takeover`（`self` 本人接管、`force` 强制接管，记审计）与 `idleSeconds`，编辑状态与被占用的详情带 `sameSession`、`canTakeOver`、请求、保留与异常中断的提醒，心跳带待回应的请求，保留期内 409 `EDIT_LEASE_RESERVED`，被接管的旧令牌得到 `taken_over`；M3-P6 起心跳带调用者自己当前的本机密钥的版本（`localKeyVersion`，从没取过为 null；M3 的页面不消费，ADR-019） |
| `POST/PUT/DELETE /api/documents/{id}/edit-lease/request`、`POST …/edit-lease/request/decline`、`POST …/edit-lease/handover` | 请求编辑与交出（M3-P5，ADR-018 的补充）：发出（要能编辑，先拦旧页面）、续期（后台请求，等待中每 5 秒）、取消（能读就行，一律 204，清掉自己的请求与留给自己的保留）、谢绝（持有者，带令牌，对不上也 204）、交出（持有者，带令牌：结束租约、留给请求方 2 分钟；请求已不在时 409 `EDIT_REQUEST_GONE`、租约不动）；结果按 `kind` 区分（`pending`、`declined`、`reserved`、`free`、`self`、`occupied`、`reservedForOther`、`gone`） |
| `POST /api/documents/{id}/open-check-failures` | 打开自检失败的上报（M3-P4，ADR-011 的补充）：只带失败的种类、资源名、异常的构造器名、修订号、打开方式与版本四项，不带内容；能读就能报、看不到与不存在一致；后台请求；进程内去重与按账户限量，记 warn（`event: open-check-failed`），不记审计；204 |
| `POST /api/documents/{id}/conflict-copies?requestId&title` | 另存为副本（M3-P2，ADR-011、ADR-014 的补充）：正文是 gzip 压缩的快照（与保存同一个读取方式），`unitId` 要等于原文档的；只要求能读原文档；本人在原文档所在的空间能新建就放进原文档的文件夹，否则本人个人空间的根目录；不继承授权；`requestId` 幂等；响应同复制 |
| `POST /api/local-key` | 本机密钥（M3-P6，ADR-019）：调用者自己当前的那一把（`{ version, key }`，`no-store`）；第一次取时生成第 1 版；写事务里按主键再核对这次登录；不是后台请求 |
| `POST /api/admin/users/{id}/local-key/revoke` | 吊销某人的本机密钥（M3-P6，只给系统管理员）：擦掉当前那一版的材料、生成下一版、审计 `users.local_key_revoked`，返回这一次的结果（吊销了哪一版、换成了哪一版，没有可吊销的为 null）与账户的现状（带本机密钥的版本与生成时刻，不带密钥材料；M3 合并前评审 CX3） |
| `GET /api/health/live`、`GET /api/health/ready` | 存活与就绪探针（公开） |
| `PUT /api/auth/password` | 修改密码（M2-P1）：本人其他地方的登录全部退出；M2-P6 起连当前会话的令牌一起换掉，响应与登录相同（新的会话与 CSRF 令牌，写回 Cookie） |
| `POST /api/auth/invitations/inspect`、`…/accept`、`POST /api/auth/password-resets/inspect`、`…/complete` | 一次性链接（公开，M2-P1）：令牌在请求体里；接受或完成之后已登录，响应同登录；不能用时 410 `LINK_INVALID` 与原因 |
| `GET /api/users?query=` | 同事目录（M2-P1）：有效账户，显示名或登录名包含关键词，最多 20 条 |
| `/api/admin/users`、`/api/admin/invitations`、`/api/admin/audit-events` | 系统管理（M2-P1，只给系统管理员）：账户列表、停用与启用、系统角色、签发重置链接；邀请的列表、签发、作废、重发；审计查询。M2-P6 加 `POST /api/admin/users/{id}/unlock-login`（解除登录锁定），账户带着登录的锁定（`loginLock`） |
| `GET /api/spaces`、`GET /api/spaces/{id}`、`PUT /api/spaces/{id}/name` | 空间（M2-P2）：我能看到的空间（导航）、空间页头（有效角色与能做的操作）、改名（空间管理员、系统管理员） |
| `/api/spaces/{id}/members`（GET、POST）、`/api/spaces/{id}/members/{userId}`（PUT、DELETE） | 成员（M2-P2）：查看（有空间角色的人、系统管理员）、添加、调整角色、移出（空间管理员、系统管理员）；至少保留一个空间管理员 |
| `/api/admin/spaces`、`/api/admin/spaces/{id}/{visibility,archive,restore}` | 系统管理（M2-P2）：团队空间的列表、创建（连同首个空间管理员）、全员可见、归档与恢复 |
| `GET /api/admin/users/{id}`、`GET /api/admin/users/{id}/documents`、`POST …/documents/transfer` | 系统管理（M2-P2）：一个账户；停用者个人空间里的文档（只有标题）与整批转移 |
| `GET /api/folders?spaceId=&parentId=`、`POST /api/folders`、`PATCH /api/folders/{id}`、`POST /api/folders/{id}/move` | 文件夹（M2-P4）：列出一层（上限 500，超出给 `truncated`）、新建（`requestId` 幂等）、改名与同空间移动、跨空间移动（源空间的空间管理员 + 目标空间的新建权限）。最多 10 层，层数存在列里；同一个文件夹里允许同名 |
| `PATCH /api/documents/{id}`、`POST /api/documents/{id}/move`、`POST /api/documents/{id}/copy` | 文档的整理（M2-P4）：改名与同空间移动（不动写入代次与更新时间）、跨空间移动（代次加一、收回写入权）、复制（直接复制压缩字节，`unitId` 不变，副本是一份新文档） |
| `DELETE /api/documents/{id}`、`DELETE /api/folders/{id}` | 删除（M2-P4）：进所在空间的回收站，生成一个删除单元；编辑者只能删本人创建的文档，以及里面只有本人创建的文档的文件夹 |
| `GET /api/trash?spaceId=&cursor=`、`POST /api/trash/{id}/restore`、`DELETE /api/trash/{id}` | 回收站（M2-P4，ADR-016）：按空间列出删除单元、整单恢复（原位置不在时回到空间根目录并带标志）、永久删除（连带处理子树里别的单元） |
| `GET /api/search?query=&cursor=` | 按标题搜索我能访问的文档（M2-P4）：不区分大小写，通配符按字面量匹配；不含回收站里的；结果带所在空间与文件夹路径 |

**错误**（ADR-006）：
- 响应统一为 `{ "error": { "code", "message", "requestId", "details"? } }`；错误码登记在 contracts，每个错误码对应固定的 HTTP 状态；`details` 按错误码约定结构（例如修订号冲突）。
- 业务代码只抛 `AppError`；意外错误对外只回通用说明，异常与堆栈写进这个请求的日志。

**日志**：
- JSON，每行一条；请求结束时一条，含方法、路由模板、路径、状态码、耗时。
- 不记请求头、请求体与查询串；敏感的键名统一脱敏。
- 异常用自己的序列化：数据库错误只留类型、带占位符的 SQL、SQLSTATE 与约束、表、列名，不带绑定参数与行里的值；只传异常不给消息时的 `msg`、Nest 的内部日志同样处理。
- 应用代码经依赖注入使用 `AppLogger`，不用 Nest 的静态 `Logger`。

**数据库与迁移**（ADR-005）：
- 连接池的语句、等锁与事务中空闲的超时取自配置；TCP keepalive 与客户端侧的查询时限兜住静默断开的连接；连接断开只记日志，不让进程退出。
- 迁移由单独的命令执行，带 advisory lock；执行前比较已执行的迁移，库里不一致就拒绝。
- 应用启动时不迁移，只检查库结构版本，不一致时就绪探针失败。
- 表只由所属模块的仓储读写；服务用 `TransactionRunner` 开启事务，把不透明的 `Transaction` 显式传给仓储。`TransactionRunner` 自己借出、归还连接：除业务错误外，失败的事务丢弃它的连接；work 吞掉失败的语句时不报告成功；回滚也失败时，work 的错误是数据库繁忙就照样交出它（超过事务的时限时数据库结束了会话，M3-P5）。
- 登录之后的读请求（全部 GET 接口）在一个只读快照里判断权限、读数据（`TransactionRunner.readSnapshot`，REPEATABLE READ、READ ONLY，ADR-017）：快照在最外层的服务里开、不嵌套；开场核对由 auth 登记，在最前（会话仍然有效、账户仍然有效、守卫读到是系统管理员的仍是）；快照进行中连接池上的查询与借连接一律报错（共用的标记 `SnapshotScope`，`pool.ts`）。同一个事务或快照上的语句逐条执行（集成测试核对应用的连接上没有并发查询）。

**有效权限**（M2-P2，ADR-014）：服务只经 `DocumentAccessPolicy` 判断权限，目标是文档或空间（在事务里判断时，查询走事务的连接）。
- 空间的部分按 spaces 的空间事实（一条语句）与纯函数的规则计算：个人空间只看所有者；团队空间取成员的角色，全员可见至少是查看者，归档至多是查看者；系统角色只带来团队空间的管理面，不带来内容权限；P5 并上单独授权。
- 同一套操作规则既给界面（`SpaceView.permissions`），也给服务端的检查（`requireSpaceContent`、`requireSpaceManagement`）。
- 看不到与不存在都是 `NOT_FOUND`，执行同样的查询；看得到却不能做是 `PERMISSION_DENIED`。需要锁的操作先判断、再加锁、锁下再判断。
- "可访问文档"的条件只在 documents 的仓储里拼一处，范围（空间 id 的集合）由访问策略给出。
- 收回写入权的入口：停用、移出、调整角色、归档、转移（M2-P6 起）、删除与跨空间移动在同一个事务里调用；M3-P1 起接入编辑租约：失去编辑权的持有者的租约记 `revoked`、文档的代次加一（ADR-014 的补充、ADR-018）。转移与（P4 起的）删除、跨空间移动递增 `documents.write_epoch`。
- 数据库繁忙（等锁超时、语句超时、超过事务的时限或开始得太晚、取不到连接）在请求里还没有事务提交时回 503 带 `Retry-After`、记 warn，已经提交过时回 500（结果未知）（M2-P6，ADR-006）；写入代次只增不减由触发器兜底；集成测试核对迁移与表定义整体一致、有数据的库能迁到最新，删库之前扫一遍不变量；永久删除前核对要删的都在回收站里；定时清理暂缓一直失败的条目、按数据库时间判断到期（ADR-016）。
- 团队空间的名称按判重键唯一（数据库的生成列 `name_key`，M2-P6，ADR-014）；复制在锁下对源文档重新判断；搜索的范围检查是不变量；不判断权限的永久删除本体（`TrashEntryPurger`）只在 documents 内部。按名称搜索（同事目录、团队空间的列表）时空白的种类与个数不算区别：名称与关键词两边的每一段空白都合成一个普通空格再比较，算作空白的字符与判重键共用 contracts 的一份清单（M2-P6）。集成测试专用的出口（`DATABASE`、`DocumentsRepository`、`spaces` 的表定义，仓储级的范围核对与"迁移与表定义一致"的核对等用）在单独的入口 `@nerve-office/api/testing`（`app/integration.test-support.ts`）：只在源码条件下可解析、不进构建产物，lint 只许 `tests/integration` 引用；应用的公开入口不再转出它们（M2-P6 复验 R-S4）。

**文档的内容与保存**（ADR-011）：
- 快照用 `bytea` 存 gzip 压缩的原始 JSON 字节；修订号是整数，新建为 1，每次保存加一；`unitId` 由服务端生成，终身不变。
- 保存：与文档无关的基本校验在事务之前；事务里锁住文档行并判断权限 → 按 `requestId` 幂等（负载摘要按基准修订号与解压后的字节算；重放先于登录的再核对与租约）→ 锁下核对登录 → 要求有效的编辑租约（M3-P1）→ 核对快照的 `id` → 按基准修订号条件写入 → 写内容、修订记录与审计（`documents.content_saved`）。
- **编辑租约**（M3-P1，ADR-018）：每份文档至多一行；有效条件按顺序判断（有这一行、没有明确结束、代次是文档当前的、没有到期、没有空闲 12 分钟、绑定的登录有效、持有者仍能编辑），第一条不满足的就是失效的原因；有效期 90 秒、心跳 10 秒，时间取数据库的 `now()`；申请产生新的一代（代次加一，不动 `updated_at`）；令牌只存 SHA-256 摘要，经请求头传递。
- 读取内容支持 `If-None-Match`（M3-P2）：读快照里先判断权限，修订号对得上回 304、不读内容。
- **另存为副本**（M3-P2）：失去编辑权、还读得到原文档的人把本页的内容存成新文档（修订号 1、`unitId` 与原文档相同、不继承授权）；锁与复制同一套顺序（`requestId` 的 advisory lock → 原文档所在空间的树锁（只在放进那里时）→ 两个空间行 → 原文档行），锁下重新判断能读、重新决定位置。
- **保存协议加固**（M3-P3，ADR-011 的修订）：写入（保存与另存为副本）的顺序是重放预检（事务外、不提前回答）→ 客户端的数据格式（`CLIENT_OUTDATED`）→ 快照的检查（子进程池：解析之前先数嵌套与元素，规则见 contracts 的 `SNAPSHOT_RULES`，`SNAPSHOT_INVALID` 带规则）→ 事务（`requestId` 的锁、访问、锁文档行、再查重放（修订记录与回执）、登录、文档过新 `DOCUMENT_TOO_NEW`、能编辑、租约、基准修订号、`unitId`、不缩水、内容相同只写回执、"公式待更新"只清不设）；规范化的内容哈希（规格在 contracts 的 `content-canonical.ts`，空值等价只在资源 `data` 的第一层）；平台信封（内容哈希、客户端构建、SDK 版本取上报并核对过的）；"公式待更新"；申请编辑权与心跳同样拦截旧客户端；修订记录与回执保留 30 天。

**运行与退出**：
- 就绪探针检查接收请求、数据库可达与库结构版本，整体限时 2 秒。
- 监听成功后先注册退出信号，再输出“HTTP 服务已启动”；外部刚看到启动日志就发信号时也能优雅退出。
- 收到 SIGTERM 或 SIGINT 后：标记退出；在途与之后的响应带 `Connection: close`；停止接收新连接；等在途请求完成（超时就强制断开）；最后关闭应用与连接池。
- 退出码：正常 0，强制或失败 1；退出过程中再次收到信号就立即退出。

### 图片资源、当前引用与正式输入（M5-P1/P2）

- `workspace` 的图片控制器沿用身份、CSRF 与 Origin 管线；上传在读取正文之前取得准入资格。`assets` 使用独立子进程完整解码 PNG/JPEG/WebP/GIF、重新编码并移除原始元数据。Sharp 仅进入处理子进程；Linux 以 prlimit 限制地址空间，执行/排队/账户、字节/像素/帧/时间预算固定在 [ADR-021](../adr/ADR-021-图片处理与资源边界.md)。
- 存储目录与 Web 根互不包含。新对象键由服务端摘要和独立代次生成，存量固定 hash 路径保持可读；文件排他写入、同步、原子发布，数据库先持久预留字节再按原代次回执确认对象与独立 assetId。相同字节复用存活代次，每次上传仍有独立记录；文件或事务失败保留可解释的预留，不回滚成错误的空闲配额。P4-S5 的回收按 [ADR-023](../adr/ADR-023-资源回收与备份水位.md) 执行，S5 的 Step 验证已完成，整 Phase 结果见 P4 最终验收记录。
- 读取由 `workspace/AssetReadingService` 组合资源元数据与文档域的统一可读判断：同一只读一致性快照内决定当前引用/有资格读取的有效用户历史/上传者严格 24 小时资格，事务结束后才读文件。未登录维持认证错误；无权、未知或已不引用的地址统一为可解码占位，不泄露存在性。真实图片为 private/no-store，失败占位也不缓存，不提供 ETag/304/Range 绕过复核。已打开的页面每 30 秒经 `GET /api/assets/readable`（至多 100 个标识，后台请求）核对正在显示的图片还能不能读，判定与单张读取相同，不下载字节（M6-P5，DEF-088）。
- `documents/DocumentAssetReferences` 负责保存与副本的引用规则。快照检查子进程返回完整去重 assetId 集合，不截断；正文实写与当前引用替换处于同一事务。内容不变和幂等重放保留原 gzip 与原引用；未知地址可留在正文，但不自动取得关系或读取资格。
- 新增引用必须由已有目标关系、本人有效上传窗口或当前可读来源证明；M5-P7 起基准修订里存在却没有登记的标识不再按此升级（D-01，ADR-023 附录）。来源候选在加锁前固定，沿请求记录→需要的树锁→排序空间→排序文档→排序资源加锁并在锁下复核；保存一次取得文档写锁，不从共享锁升级，不在持锁后发现新来源。SQL 数组处理避免 65,535 绑定参数上限；已有 70,000 图片引用的数据库与完整 HTTP 保存回归。
- 普通复制保留原 gzip/unitId，只复制当前合法引用；本机副本从上传快照提取全量地址，原文档可作为明确来源。两个流程均不复制物理文件或继承原文档授权，正文/修订/引用/审计原子提交。
- M5-P2 S4 的图片输入沿实际书/表/选区、宿主焦点和实例许可固定目标；右键菜单须在同一运行 scope 内同步恢复编辑器焦点后再执行命令（固定 ui 1.0.1 的 pnpm 修复，ADR-022）。不能通过允许外部菜单或宿主输入框绕过焦点保护；异步结果仍核对原目标。
- M5-P2 S5 把已实现的图片输入从测试控件迁到每个就绪编辑器的实例生命周期；正式插图命令在内部桥接按原 ID 接入平台文件任务，复制/粘贴继续原受管路径。就绪前和退役时关闭受管命令，取消任务在公式停止等待之前完成；测试控件只附着既有实例。新浮图创建时写全旋转/翻转的五个 SDK 默认值，避免重开产生无意义修订。
- 普通表格剪贴板仅按原 SDK 权限捕获目标，识别为图片后才追加联网与图片身份限制；显式选图仍从严格目标开始。普通离线复制/剪切与带预览的表格粘贴不依赖资源服务，异步目标仍受选区、书/表、权限、身份及退役检查约束。
- 普通剪切先按复制目标分类，无图片时保留原 SDK 的只读拒绝；真实图片重新绑定严格剪切目标。已同步取得正文的表格事件去掉预览文件，当场固定范围并启动原粘贴命令，由 SDK 在首个 await 前检查权限；异步剪贴板目标检查保持，权限拒绝不再被图片提示覆盖。
- 图片上传失败在适配层按可信错误实例及有限的状态/code 分类：大小、类型、不可处理内容与配额分别给固定提示，网络和未知错误保留通用失败。SDK 大小/类型错误沿用原错误枚举，取消、身份失效与进度清理不变；页面不回显服务端原始 message/details。
- 图片上传 reader 对已拒绝正文停止缓存，在既有准入槽内按累计 6 MiB / 首次拒绝起十秒的边界丢弃，EOF 后返回原错误，避免提前关连接导致代理 502；清理超界销毁请求，取消与关闭及时释放。可接受图片仍最多 5 MiB，细节见 ADR-021。
- 协议层 no-store 不能撤回浏览器已经解码的图片。P2 已在三浏览器验证 SDK 在撤权、退出和重建时主动复核并清理旧图；Chrome 原生右键已补证，Excel、Safari 与剩余 Finder 矩阵按计划书 r28 记账后继续正常开发；完整兼容性验收仍待补证，不能用协议测试替代。

P4 的历史读取/预览/恢复副本、管理员清除、历史到期及升级前运维检查点已完成 S1–S4 验证。S5 引用活动使用按资源/事务追加的记录，GC 在 quota → 有序资产排他锁下查询 Documents 的全部保留关系并消费活动，当前与历史的权限判断不代替保留判定。对象/claim 退休与文件 IO 分事务，完成回执第一次确认才释放字节；缺备份声明时不删除资源或执行已有文件任务。细节和部署代价见 [ADR-023](../adr/ADR-023-资源回收与备份水位.md)。

P1 最终 main `1f7f7d61` 已通过同 SHA 六项 CI、原生 x64 及独立原件复核，并完成证据冻结与正常分支/worktree 清理。初次材料下载失败按固定原件分发修复，未改变版本、预算或门槛；见[最终复核](../v0.1/M5-表格能力与资源/reviews/P1-S6-最终CI与关闭复核.md)。P2 从该 main 继续图片入口与可靠渲染。

### 历史正文、只读预览与活动判定（M5-P4）

Documents 在正式写入的原事务内按 UTC 小时采样不可变 gzip、信封和合法图片关系；用户历史保留 7 天，删除前和升级前运维检查点保留 30 天。历史列表、详情、正文、恢复与清除由 Workspace 编排，当前资格在各接口重新检查。恢复仅创建独立新文档，不覆盖原正文、租约或本机草稿。详情和边界见 [ADR-011](../adr/ADR-011-文档内容与保存协议.md) 与 [P4 交接](../v0.1/M5-表格能力与资源/handoffs/P4-交接单.md)。

历史预览使用第三个独立入口和只读 SDK 实例，图片复用既有授权读取。后台会话检查使用 `GET /api/auth/session/check`；定时、可见性、上线和会话消息引起的复核，以及图片和正文自动重载不延长空闲登录。打开和主动重试仍先做一次主动会话确认。后台标记不豁免认证、当前权限或过期判断；失效、换人和撤权后销毁画布及旧图。合法大小写 UUID 只在页面边界规范化，响应仍要求精确相同的历史身份。

第三入口使公式 Worker 的创建代码可以位于共享模块，安全头测试根据实际同源 Worker 响应定位资源，不依赖入口文件的打包文本。CSP/HSTS 和安全头断言保持原样。原平台、编辑器、公式与发件箱体积上限保持，历史预览另有首屏及全部可达 JS 预算，见 P4-S3 规则 §8。

M6-P5 起历史预览按类型引入编辑器：取到这一版的信息之后才引入表格或文字文档的分块，与取正文并行；入口里没有 Univer。预算随之按“类型未知时”与两类分别计量，文字文档的预览不带表格与公式。分块没下载下来时说明原因，请人整页重新打开。

## 4. 前端

```text
apps/web/src/
  entries/platform/   平台页面的入口：只写副作用导入，按顺序关掉 zod 的 JIT（CSP）→ 样式 → 挂载（建运行时，从往返缓存恢复时重新加载）
  entries/editor/     编辑器页的入口：同样先关掉 zod 的 JIT → 样式（不含 Tailwind 的基础重置）→ 挂载；挂载处 `mount.tsx` 是组合处，M6-P2 S4 起
                      只静态引入会话层的启动与两类的轻 kit（`editor-kit.ts` 把两份合成一份），两类编辑器都在选中那一类时才引入
  entries/history-preview/ 独立历史预览入口：只读 SDK 与权限复核，不启动租约、发件箱或自动保存（M5-P4）；两类编辑器按类型引入（M6-P5）
  entries/csp-probe/  CSP 阳性对照（只在测试构建里）
  app/                运行时（路由、请求缓存、会话的全局处理：整页跳转、多标签页）、布局、404 与错误页
  features/auth/      登录页、会话、需要登录的外层路由
  features/document-history/ 用户历史列表、恢复副本与管理员清除；当前正文自检失败时提供真实历史入口（M5-P4）
  features/history-preview/ 独立预览控制器、身份与时效复核、只读画布和失效清理（M5-P4）；`preview-editors.ts` 是按类型的装配表，
                      `sheet-preview.ts`、`doc-preview.ts` 是两类分块的根（M6-P5）
  features/local-data/ 退出预览/确认与服务端、本机分别呈现的结果，启动维护的状态说明（M4-P4）
  features/local-drafts/ 本机草稿页，逐条恢复/副本/放弃与存储状态；按需加载，不引用编辑器功能层（M4-P4）
  features/account/   修改密码；接受邀请与重置密码的公开页面（令牌从 # 读出后从地址里去掉）（M2-P1）
  features/admin/     管理界面：账户、邀请、审计（M2-P1）；团队空间、停用者文档的转移（M2-P2）；账户页的吊销本机密钥、"状态"列里本机密钥的版本与页面顶部的状态区（M3-P6）；按需加载，只被 app/routes.ts 动态引用
  features/spaces/    左侧导航（窄屏时收起）、空间页（首页是个人空间，/spaces/{id} 是任意空间；按权限显示操作、行内改名）；空间与成员的接口函数，
                      空间看不到了（404）时刷新导航、去掉它的缓存（M2-P2）
  features/members/   成员页（M2-P2）：查看、添加、调整角色（每一行各自保存）、移出；按需加载，只被 app/routes.ts 动态引用
  features/colleagues/ 按关键词选一项（M2-P2）：按名字选同事、按名称选团队空间；只由管理界面与成员页引用
  features/confirmation/ 危险操作的确认弹窗（带 Radix Dialog，M2-P2 从管理界面挪出）：只由按需加载的功能引用；做完一件事的说明由确认的操作交回，
                      等弹窗关掉、焦点交还之后再写（`shared/ui/dialog.tsx` 的 `onClosed`，M2-P5）
  features/documents/ 一个空间的文档列表、新建表格（建在这个空间）；行操作里的分享入口（按需加载分享对话框，M2-P5）；
                      一行文档与它的行内操作（DocumentRow、useOrganizePanels、OrganizeNoticeBar）由空间列表与"与我共享"共用（Codex 评审 CX3）
  features/sharing/   分享对话框（M2-P5）：授权列表、同事选择加人、调整与取消；平台的入口按需加载、编辑器页静态引用（按需加载会让平台首屏多拆出一个文件）
  features/shared-with-me/ "与我共享"页（M2-P5）：路由级按需加载；个人空间按所有者的人名呈现，不显示所在位置
  features/document-editor/ 共用编辑会话层（M6-P1，ADR-027）：与文档类型无关的编辑器页编排——编辑权、交接与请求编辑，保存与自动保存，
                      本机发件箱、草稿与恢复，编辑模式的通用核心（`edit-mode.ts`），按类型装配的编辑器页（`editor-page.ts`），页头的通用骨架
                      （`editor-chrome.tsx`，一类文档专有的 7 处由插槽给出，M6-P2 S4 加上说法 `wording` 成为 8 处），启动（`start.tsx` 的
                      `startEditorPage(elements, kit)`，只由编辑器页的入口直接引用）；不引用两类编辑器与编辑器适配层，类型也不行。公开入口 `index.ts`
                      只放两类编辑器生产代码用到的名字，测试入口 `index.test-support.ts`。M6-P2 加上：两份 kit 的合成 `mergeEditorPageKits`
                      （`page-kits.ts`，经 `start.tsx` 转出）、一类的分块没引入成时的错误 `editor-assembly-error.ts`、从表格挪来的快照被拒说明
                      `snapshot-problem.ts`；当前编辑器的槽位 `editor-slot.ts` 在开始切换时留住视图状态（S5）；两类页面自检共用的部分
                      `testing/selftest-page.ts`（只在测试构建里，S10）。M6-P3 S10：交互屏障 `interaction-barrier.ts` 在页面载入时注册一次、
                      之后只切开关，总排在 SDK 的快捷键与编辑器的输入策略之前；编辑模式开始切换、挂屏障之前，先让编辑器收尾输入（编辑器接口的
                      `settleInput`：补发待发的组字结束、撤回还没选定的拼音、关上平台的 `/` 菜单，ADR-027 的 M6-P3 S10、M6-P5 补充）；得知
                      读不到了，本机没同步的那一份什么时候交给恢复流程清掉 `local-check.ts`（M6-P5 S9）
  features/sheet-editor/ 表格编辑器。M6-P1 起，下面写到的与类型无关的模块都搬进了 `features/document-editor/`；这里留表格的扩展：编辑模式的
                      门面 `sheet-edit-mode.ts`、编辑器页的装配 `sheet-editor-page.ts`、页头的插槽 `sheet-chrome.tsx`、启动的 kit `start.tsx`（M6-P2 S4
                      起是轻的：表格编辑器与表格的页面扩展在分块的根 `assembly.ts` 里，选中表格时才引入；新建表格页另有分块的根 `csv-create-start.tsx`），
                      以及 CSV、公式恢复、工作表名、页面自检的挂接。以下是 M1～M5 的记录——编辑器页：载入、保存的状态机、页头与提示、快捷键与离开提示、会话；页头的分享入口，只凭授权打开时返回链接回"与我共享"（M2-P5）；
                      编辑租约的管理（`edit-lease.ts`，M3-P1：申请、心跳、失效、续上与释放，不依赖 Univer 与界面）；
                      阅读与编辑的状态机（`edit-mode.ts`，M3-P2：持有租约与保存的状态机，模式切换一律重建，不依赖 Univer 与界面；当前的编辑器在
                      `editor-slot.ts`（单飞重建）、阅读时的检查在 `reading-checks.ts`、失去编辑权之后的那一份在 `lost-copy.ts`）；
                      交接规则（M3-P5）：同一个浏览器里的锁与交接频道 `same-browser.ts`（先服务端、后本机锁）、这一代的本机锁 `local-lock.ts`（锁的争用以服务端的事实裁决：被占着、被抢都先经租约的 `confirm` 核对，被抢之后核对不了时等心跳的结论，M3 合并前评审 CX2；服务端说被本人接管时"在哪"按本机的证据——锁被抢就是本浏览器，锁还拿着就留着等抢至多 5 秒，`takenHere`，M3 合并之后 main 的 CI）、空闲计时 `idle-watch.ts`、刷新时在途保存的记号 `pending-save-marker.ts`、本人接管的请求方一侧 `self-takeover.ts`、请求方的请求 `edit-request.ts`（P3 起只保留当前 Document 内存中的请求；旧 `issued-request` 与 reload 身份记号已退役，新 Document 必须明确操作）、持有者一侧的请求 `holder-requests.ts`、交接频道的回应与"在此编辑"的编排 `tab-handover.ts`（审查之后从 `edit-mode.ts` 拆出，状态机只留各条转移与作废）、交接的观察事件 `handover-trace.ts`（测试构建的记录器在 `editor/testing/handover-log.ts`）；`edit-mode.ts` 的离开编辑 `leaveEditing(cause)`（退出、空闲释放、交给请求方、交给本浏览器的另一个标签页）与持有者一侧请求的入口（提示的状态、2 分钟计时、交出与谢绝的结果在 `holder-requests.ts`）
                      自动保存（M3-P4，不依赖 Univer 与界面，时钟注入）：调度 `autosave.ts`（两级的节奏、立即上传、去重、退避、离线与会话、连按保存的合并）、捕获的规则 `capture-policy.ts`、捕获 `snapshot-capture.ts`（同步取快照；立即上传按下时提交单元格、轮到时等公式）、页头保存状态的全集 `save-indicator.ts`；保存的状态机 `save-coordinator.ts` 向来源取捕获（未保存只看修改序号与适配层的 `uncommittedInput`，CX4）；打开自检失败的上报 `open-check-report.ts`
                      发件箱 Worker（M4-P1，ADR-020）：`outbox/` 下的协议（手写守卫）、Worker 里的处理、薄入口 `outbox.worker.ts`（100 ms 空定时器）、主线程的客户端（实现 DraftWriter，看门狗）；`outbox/testing/` 是测试构建的探针（编辑器页的 e2e 分支按地址参数动态引入）
  features/doc-editor/ 文字文档编辑器页（M6-P2 S4）：轻的启动装配 `start.ts`（kit：档案取 `clientFormatOf('doc')`，选中文字文档时才动态引入
                      分块的根 `assembly.ts`；对适配层只值引用 `load-errors.ts`，`doc.ts` 只引类型）；分块里是文字文档编辑器（适配层的 `doc.ts`）、
                      页面装配 `doc-editor-page.ts` 与编辑模式 `doc-edit-mode.ts`（会话层的扩展点是给表格的公式与 CSV 用的，这里都是空的）、页头插槽
                      `doc-chrome.tsx`（模块级的一份，按文字文档说）；页面自检的挂接 `selftest-hook.ts` 只认领文字文档的六个场景（只在测试构建里，M6-P2 S10；M6-P3 S7、M6-P4 S8 各加一个）。
                      公开入口 `index.ts` 只转出 `docEditorPageKit`；与表格编辑器彼此不引用（§5）
  editor/             编辑器适配层（Univer 的一切，ADR-010）：档案、公式 Worker、身份、变更检测、公式收齐、IMAGE()、入口守卫、internal-api/；
                      只读守卫 read-only/（M2-P3，ADR-015）；视图状态 view-state.ts（M3-P2）；testing/ 是 E2E 的探针与真实 Safari 的页面自检（M3-P2；M3-P4 加自动保存的控制、捕获时机与自动保存的自检、主线程公式模式与档案故障的开关；M3-P5 加交接日志 `handover-log.ts`（含页面关闭时的处理 `page-hide`）与交接的自检 `selftest-handover.ts`——两个标签页的本人接管、收不到交接消息（挂接的 `deafenHandoverChannel`）、刷新时在途的保存，编排与判定在 `tests/e2e/support/selftest-handover.ts`；M3-P6 加请求编辑的自检 `selftest-request.ts`——请求方在后台停在"交给了我"、回到前台才进入，被盖住的持有者两条都认（被暂停走到到期、空闲满 2 分钟自动交出），交接与请求编辑共用的观察 `selftest-timeline.ts`、持有者的前半段 `selftest-holder.ts`，挂接的 `host.subscribe` 与请求方、持有者两侧的进展，编排与判定在 `tests/e2e/support/selftest-request.ts`（另一方经接口扮演），驱动脚本的空闲、锁屏与盖屏在 `tests/e2e/safari/desktop.ts`），只在测试构建里（只能动态引入，lint，M2-P6）
                      M6-P2 加文字文档的部分：按类型的公开入口 `doc.ts`（文字文档编辑器，只给文字文档的功能）与 `load-errors.ts`（只转出两类编辑器的
                      加载失败：编辑器页在知道类型之前就要认出它们），表格编辑器仍经 `index.ts`；文字文档编辑器 `doc-editor.ts`、快照的基本核对
                      `document-snapshot.ts`、加载时的规范 `doc-normalize.ts`（S6）、视图状态 `doc-view-state.ts`（S5），两类共用的实例部件
                      `editor-instance.ts` 与只计数的 `change-tracking/change-counter.ts`（S3）；档案 `profile/doc-profile.ts` 与它的隐藏菜单
                      `doc-ui-config.ts`、入口守卫 `doc-entry-guards.ts`、语言包 `doc-locale.ts`；只读守卫
                      `read-only/doc-read-only.ts`（ADR-015 的 M6-P2 补充）；internal-api 另有两个不连带表格的出口 `common.ts`、`common-ui.ts`（S3）；
                      testing/ 里文字文档的探针 `doc-probe.ts`（`window.__nerveDocProbe`）、只读入口清单 `doc-read-only-entries.ts` 与页面自检
                      `doc-selftest.ts`（S10）。文字文档编辑器与它静态引用到的都不连带表格与公式的包（`tools/src/lint/doc-editor-closure.test.ts` 核对，
                      门禁 `budgets` 再按构建产物核对文字文档编辑器页的首屏）。
                      M6-P3 加输入的部分（只在编辑时装，建 Univer 之前装上）：两类共用的输入法事件归一 `ime/ime-normalize.ts` 与按键判定
                      `shared/lib/ime-key.ts`；文字文档的输入策略 `doc-input/`（装配 `input-policy.ts`：窗口捕获阶段的一组监听，先归一、再判定、再接管；
                      `/` 的接管 `slash-input.ts`、平台的 `/` 菜单 `slash-menu.ts` 与菜单项 `slash-items.ts`、选区不折叠时以 `/` 提交组字的替换
                      `replace-selection.ts`）；表格编辑器页的输入策略 `sheet-input-policy.ts`（同一个归一，认页面上全部 docs-ui 编辑框的隐藏输入框，
                      DEF-097、DEF-098）；位置判定 `doc-structure.ts`（空段落、表格的内部，`/` 菜单与表格守卫共用）；表格守卫
                      `profile/doc-table-guards.ts`（嵌套表格、单元格里的图片、段落拖动）；internal-api 加隐藏输入框的认法与读、清，段落菜单插入位置的
                      只看与清掉，以及测试构建用的 SDK `/` 菜单请求的计数与图片画在页面上的位置（ADR-010 的 M6-P3 补充）；testing/ 加 DEF-013 记录的
                      副本与转换（`def013-records/`、`ime-records.ts`）、不装输入策略的开关 `input-policy-switch.ts`（地址带 `inputPolicy=off`，SDK 行为的
                      对照用例用），页面自检的 `doc-slash` 场景 `doc-selftest-slash.ts` 与几个场景共用的 `doc-selftest-common.ts`
                      M6-P4 加内容进到文字文档的几条路，接线在 `doc-content.ts`（装哪些、按什么先后；所属的插件没有注册时不接管）：超链接
                      `doc-links/`（平台自己的对话框与地址规则，按整条编辑、去掉）；图片 `doc-images/`（插入流程 `image-flow.ts`、位置
                      `image-place.ts`、接管 SDK 命令的 `image-policy.ts`、带着文件的粘贴与拖放 `image-transfer.ts`）；粘贴与复制 `doc-paste/`
                      （平台的块模型 `paste-blocks.ts`、网页的 HTML 变成块 `html-blocks.ts`、正文变成块 `body-blocks.ts`、清洗 `paste-clean.ts`、
                      拼回正文 `doc-fragment.ts`、复制时改对下标 `copied-cells.ts`、接线 `paste-policy.ts`）。正文的规则：表格前后保证有段落
                      `profile/doc-table-paragraph-guard.ts`（判定在 `doc-table-paragraphs.ts`）、浮动图片旁边的删除键 `profile/doc-anchor-delete.ts`。
                      两类共用的另有链接地址 `link-address.ts`，图片任务的执行、状态与选文件 `images/image-input-runner.ts`、
                      `image-input-state.ts`、`pick-files.ts`；页头那一行提示的句子在 `features/document-editor/image-input-notice.ts`
  shared/             请求层（api；M2-P6 加带 requestId 的新建共用的请求标识记账 request-ids）、界面组件（ui，改写后的 shadcn/ui：M2-P1 加弹窗、表格、标签、原生选择框；M2-P6 加人名 PersonName、句子里嵌元素的 Phrase、说明条 Notice、输入的文字说明 FieldProblem；M2-P5 加读屏的状态区 StatusRegion（M3-P6 加可选的 keepFocusInView：长列表上方的状态区变高之后把排在它后面、有焦点的元素滚回可视区域，用 lib 的 use-keep-focus-in-view；账户页、成员页、转移页接上）、空间的呈现 SpaceLabel、按需加载失败的说明 ChunkLoadNotice；Codex 评审之后加列表没能刷新的说明 RefreshProblem（M3-P2 加详情的变体 DetailRefreshProblem 与 fallbackFocus）、M3-P2 加第一次就没取到时的重试按钮 RetryButton、说明里"列表还在刷新"的 StillRefreshing）与主题变量、界面文字（i18n：M2-P6 起按范围分文件，只在按需加载的页面用到的不进首屏）、
                      小工具（lib：登录页与管理界面的地址、整页跳转、延时取值、会话复核、渲染之后移焦点等；M2-P6 加焦点兜底 useFocusRescue（M3-P2 加焦点交接 use-focus-hand-off、第一次就没取到时的重试 use-first-load-retry）、页面标题 useDocumentTitle、输入校验的说明 validation、先取消在路上的请求再刷新、可以要求刷新失败时抛出的 refresh-queries，时限之后后台刷新成功时改回说法的 use-outcome-refresh；Codex 评审之后加成功之后的刷新还在后台的 use-still-refreshing、按确定的写入结果改分页列表缓存的 paged-cache；写操作成功之后的有时限的刷新在 api 的 write-outcome（refreshAfterSuccess）；M3-P6 加有焦点的元素上方的内容变高之后把它滚回可视区域的 use-keep-focus-in-view（ResizeObserver 盯一直在的容器，只在变高时滚；状态区的 keepFocusInView 与转移页"有文档已经不在了"的说明用它））
  shared/local-drafts/ 共享恢复判定、只读目录/原件、逐条副本与清理、退出协调和启动维护；无 Univer/React，不反向引用 features（M4-P4）
  shared/outbox/      本机发件箱的底座（M4-P1，ADR-020；不建桶文件，按文件引用；Worker 一侧的文件只许引用 Worker 一侧的文件与不带 zod 的契约常量、不许引用只在主线程用的模块与页面里才有的全局，lint 的区域规则 `OUTBOX_WORKER_SIDE`、`OUTBOX_MAIN_THREAD_ONLY`）：记录与 AAD、编解码、写入者的判定（纯函数）、IndexedDB v2 的库与存储（草稿、写入者、恢复提示和持久会话代次）、列表的索引 draft-index.ts（平台页面只许按需引用它）、与放置无关的写入管道 draft-writer.ts（DraftWriter）、OPFS 的镜像（mirror-slot.ts 的槽位格式、mirror-directory.ts、draft-mirror.ts）与比对 draft-recovery.ts（谁胜出按库里写入者的高水位与代次，清理删不掉镜像目录时立墓碑）、恢复的提示、本机密钥的客户端 local-key.ts 与不带 zod 的导入 local-key-import.ts、本机存储的状态 storage-status.ts、库与镜像合一的清理 local-cleanup.ts
```

- React Router 8（数据路由的库模式）、TanStack Query 5、Tailwind CSS 4 与 shadcn/ui 的 Radix 版本（ADR-008）。
- 请求层：同源请求，状态变更的请求带 CSRF 令牌；错误分为 `ApiError`、`NetworkError`、`ResponseFormatError`；成功的响应按 contracts 校验。
- 普通认证失效：清掉 CSRF 令牌，整页回到登录页，登录后回到原来的地址；不在单页里清空缓存。M4-P4 的明确退出由专门页面记录服务器与本机两项结果，未清完可停留重试或明确前往登录。得到"登录已过期"时先向服务端确认会话：还是同一个人（请求带的是换令牌之前的旧 Cookie）就换上新的令牌、页面不动；本页的登录、修改密码进行中时先等它结束（上限 40 秒）；M4-P4 的明确退出固定确认时的用户、CSRF 来源与本机许可，同人重登或换人后旧操作失效，不再采纳新令牌代为退出（既有普通会话复核见 ADR-008；`shared/lib/renewed-session.ts`）。会话复核可以带原因（M2-P6 第 5 片）：给自己生成重置链接、修改密码、停用自己的结果未知时立即带原因复核，登录页按原因说明（密码可能已经失效、新密码可能已经生效、账户可能已经被停用）；没有结论时等下一个请求成功再确认。
- 多个标签页：登录与退出经 BroadcastChannel 通知；收到消息或得到 `CSRF_TOKEN_INVALID` 时重新确认会话，换了人整页重新加载。
- 查询与变更不按浏览器的在线状态挂起，断网时照常失败并提示。
- 平台页面与编辑器页之间整页跳转（两个入口）：列表的条目是普通链接，新建之后 `location.assign`，登录后要回到编辑器页时 `location.replace`。
- **编辑器页**（P4 设计 §3.7）：
  - 编辑器在 React 之外创建（一页一份文档）；容器是 `editor.html` 里静态的 `#document-editor`（M6-P2 S4 由 `#sheet-editor` 改名），页面的状态写在它的 `data-editor-state` 上（loading、ready、steady、failed），能不能编辑写在 `data-editor-access` 上（M3-P2）；页头挂在 `#editor-chrome`；
  - 载入：确认会话 → 并行读取元数据与内容 → 核对档案与格式版本 → 以只读创建编辑器，进入阅读（M3-P2 起打开即阅读；地址带 `?edit=new`、而且能编辑时直接申请编辑权、以可编辑创建）；别人的与不存在的显示相同；
  - 阅读与编辑（M3-P2，ADR-018 的补充）：`edit-mode.ts` 编排。点"编辑"申请编辑权，取得了就重建为可编辑（修订号等于本页的用本页载入的内容，否则按 `If-None-Match` 取）；"退出编辑"先保存、再释放、重建为只读；失去编辑权（续上没有成功）时捕获本页的内容、重建为只读，还读得到就给"另存为副本"与"放弃本页的修改"，读不到了只说明，本机没同步的那一份随之清掉（M6-P5 S9，DEF-108）。**模式切换一律重建**（ADR-015 的修订、计划书 r15）：取出视图状态 → 销毁编辑器（Univer 实例与公式 Worker）→ 以目标的 `access` 新建（交互屏障挡住期间的输入）→ 恢复视图状态。阅读时每 30 秒读一次编辑状态（页面隐藏、会话不是本人时暂停）：有新版本提示"有更新，点击刷新"，显示谁在编辑，"编辑"随能否编辑出现或消失；
  - 交接（M3-P5，ADR-018 的补充）：10 分钟没有操作先保存再释放编辑权；别人在编辑时"编辑"换成"请求编辑"，持有者空闲满 2 分钟自动交出，否则页头出现不打断输入的提示"交出 / 继续编辑"，交出之后编辑权留给请求方 2 分钟、请求方的页面看得见时自动进入；自己在别处编辑时是"在此编辑"——本浏览器的另一个标签页经交接频道先保存再交出（3 秒没有回应就接手并抢锁），别处与关掉的页面立即接手，刷新时在途或结果未知的保存最多等 30 秒；空间管理员与个人空间的所有者"强制接管"（确认、记审计）；异常中断的说明只在用户发起的申请里出现；
  - 只读（M2-P3，ADR-015）：查看者与归档空间里的文档一开始就以只读创建。授权服务只允许查看与复制；只读守卫分三步装上（创建工作簿之前：防火墙与撤销拦截；工作簿创建之后：工作表的权限点与图片；渲染完成时 `applyRenderedGuards`：冻结线与编辑栏，这两处的控制器那时才注册），取消本文档的修改（与变更检测同一个判定）、撤销与重做，关掉工作表的权限点，图片与冻结线拖不动，替换、"搜索功能"面板与快速求和不开放（后两个 M2-P6），批注浮层与编辑栏不能输入；全部已注册的快捷键有只读的回归用例（M2-P6）；界面没有工具栏、右键菜单、底栏菜单与新增工作表按钮，权限提示是只读的说法；页头显示"只能查看"，没有保存。写入的边界仍在服务端；
  - 保存：显式保存（按钮、Ctrl/Cmd+S），状态机见 ADR-011，只在编辑时有；有未保存的修改时离开由浏览器提示（失去编辑权、另存为副本之前同样提示）；M3-P4 起自动保存（P4 设计 §3.1–§3.10）：修改停 1 秒（持续编辑至多 3 秒）捕获进内存里的最近一次捕获，停 2 秒（至多 15 秒）上传，同时一个在途；保存按钮与快捷键是立即上传（不去重，按下的那一刻提交单元格），退出编辑、切到后台立即上传；公式没收齐的带"公式待更新"，收齐之后补存，下一个进入编辑的人强制重算；会话内去重、退避与 `Retry-After`、离线与会话暂停；页头的保存状态 11 种，读屏只播有意义的变化；页面关闭时有在途的保存不释放编辑权（ADR-018 的补充）；
  - 打开自检（M3-P4，计划书 §8.2，ADR-010）：创建时以资源守卫换掉资源管理服务，认出解析抛错、非空被吞成空值、加载抛错与序列化抛错，创建工作簿刚返回时比较资源、就绪之后复核 hook 集合；失败的文档只能阅读（说明"文档数据不完整"），以编辑方式打开时先取得编辑权、失败立即释放，失败的编辑器绝不保存；失败上报给服务端（只带种类与资源名）；
  - 本机发件箱（M4-P1/P2，ADR-020；已接入编辑器页）：IndexedDB 的库 `nerve-office-outbox`（P4 已升级 v2：草稿、写入者、恢复提示的键为 `[userId, documentId]`，另有 `sessions` 仓库的 `current` 会话行），写入栅栏按服务端的代次排先后（写入者存代次与每次登记的随机 `writerId`，不存租约令牌）、草稿序号与只删到已确认的序号、AES-GCM 加密与覆盖全部明文元数据的 AAD、存字节不存 Blob；写入管道 `DraftWriter` 一个接口两种宿主（进程内、发件箱 Worker）；Chromium 崩溃重开时可能删掉整个来源的 IndexedDB（UR-034；上游从 159.0.8154.112 起已避开，冗余保留），所以 Worker 里把同一份记录镜像进 OPFS（同步访问句柄改写两个槽位），读时取最新、删库之后写回并留下提示；14 天保留期按读得出的更新时间。`outbox-lock.ts` 的同源短期 Web Lock 串行化完整写入、恢复、登记与清理；锁不可用明确失败。主线程退路也先做只读镜像恢复。按用户清理先对三个仓库的文档并集立墓碑，再删镜像、最后清库。更新格式的镜像不覆盖、不截断、不误报 lost。
  - 会话：载入之后一律不整页跳转、不自动重新加载（本页可能有未保存的修改）。登录已过期或在别处退出：暂停保存，提示在新标签页中登录，本人登录回来之后恢复；别的标签页登录了另一个人：不能再保存，原来的人回来之后恢复。M3-P4：确认会话失败（网络等）时页面在恢复联网、回到前台时与定时再确认，暂停按原因说；保存与续租遇到连着的会话类失败（服务端一直拒绝而确认照常成功）只有第一次在确认之后立即重试，之后按退避或心跳（ADR-018 的补充）。
- 首屏 JS 预算（gzip，门禁 `budgets` 检查）：平台页面 182 KiB（M6-P2 为 react-router 的安全升级由 180 KiB 放宽，需求方 2026-12-03 决定，ADR-008）；编辑器页 M6-P2 S4 起按类型分开（S4 之前是编辑器页一项 2350 KiB）：`editor.html` 的入口是类型未知时的首屏（会话层与两类的轻 kit，没有 Univer 的包），300 KiB；取到文档信息之后才引入的那一类另列一项（`LAZY_PAGE_BUDGETS`，首屏是入口的静态闭包加上分块根的静态闭包），表格编辑器页与从 CSV 新建表格页各 2350 KiB（沿原来的编辑器页），文字文档编辑器页 1350 KiB、首屏里不许有表格与公式的插件；公式 Worker 800 KiB。管理界面与成员页是单独的动态分块，不计入平台页面的首屏；弹窗不经 shared/ui 的桶文件导出，确认弹窗与弹窗文件本身（`shared/ui/dialog.tsx`）只由按需加载的功能引用（M2-P1：首屏 156.4 KiB；M2-P2：161.6 KiB；M2-P4：168.3 KiB；M2-P6 第 5 片之后 170.6 KiB、2 个文件：只给按需加载页面用的文案按功能拆出首屏；门禁同时限定平台页面的首屏文件数不超过 2 个（M5-P4 的独立预览形成第三组共享，上限改为 3 个）；M2-P5 之后 172.0 KiB、2 个文件，编辑器页 2020.4 KiB；Codex 评审之后 173.0 KiB、2 个文件——首屏的列表接上刷新失败与还在刷新的共用做法，编辑器页 2021.0 KiB；M3-P2 之后 174.7 KiB、2 个文件，编辑器页 2032.3 KiB；M3-P4 之后 175.6 KiB、2 个文件，编辑器页 2045.6 KiB，公式 Worker 677.6 KiB；M3-P5 之后 175.8 KiB、2 个文件，编辑器页 2057.6 KiB，公式 Worker 677.6 KiB；M6-P2 S4 之后编辑器页类型未知时 248.0 KiB，表格编辑器页 2168.1 KiB（改前编辑器页 2161.9 KiB），文字文档编辑器页 1227.8 KiB；S7 之后平台页面 179.75 KiB、3 个文件，react-router 升到 8.5.3 之后 181.12 KiB）。

### M4-P2：编辑会话与本地优先保存

`EditingSession` 管租约、本机锁、保存调度与写入资格的生命周期；`WorkingDraft` 管当前正文与固定上传的所有权；`edit-mode` 编排阅读/编辑/失效副本，页头只消费事实。自动捕获、上传、副本共用一个来源，持久来源写成后可放掉页面中的正文。内存实现与持久实现保持同一接口，关闭本机草稿也不另建保存流程。

- 本机 `draftSeq` 从写入者的高水位继续，编辑器 `editorSeq` 用于覆盖范围；上传、确认取实际 `contentSeq`。unknown 固定原请求与 gzip，先核对旧请求再上传新内容；A 的确认不删除更新的 B。
- 来源区分 writing、persisted、memory、confirmed；正文已存但 mark/confirm 元数据失败另报 metadataIssue。页头分别说明本机、云端与当前未提交输入，不把较早的记录当作最新输入的保障；存储授权、OPFS 镜像、同步元数据的降级均可见。
- 真实请求的完整结果与浏览器信号维护连接状态；迟到结果有代次/顺序保护。连接恢复后，当前登录、租约、本机锁与会话代次复核通过，实际发送前再检查，才恢复上传。通用请求 30 秒、保存/副本 60 秒、租约/取钥 10 秒，覆盖成功和错误正文；离开等释放仍至多 5 秒。
- 部署能力经会话入口下发。进入编辑且启用时按需取钥、创建宿主；有效心跳换钥，退出或换人时先保留仍需使用的当前内容再关闭旧宿主，迟到准备不能复活。Worker 起不来可退主线程，但没有同步 OPFS 镜像，页面说明差别。
- 平台与编辑页的联网操作在入口和实际提交两处守卫，已打开表单保留输入、阻止离线提交。本机未同步草稿的恢复/接手已在 P3 接入，列表/全局清理已在 P4 S1–S5 接入，公式 Worker 的生产退路仍属于 P5；P2 保留旧 writer 的记录，不自动覆盖。

正式测量三浏览器、三样本、在线/离线 18 组 × 20 轮通过；各组完整样本本机保存 p95 1.04–1.16 秒，1 MiB 同步捕获 p95 最高 24 ms。背景负载、公式条件外样本与真实 Safari 的未覆盖部分见 `docs/v0.1/M4-本地优先与离线恢复/reviews/P2-S6-端到端测量.md`。首次合并 CI 发现重连先判定 replaced 时遗漏持有者说明；页面现以只读查询补当前持有者，不重新申请、不阻塞保留内容，迟到回包受本次失效与重载状态约束。修复后的第六轮完整本机门禁通过 12,672 项单元/集成、1,472 项 E2E（16 项既有平台限定跳过），生产容器 241/241 通过；新合并 SHA 的 CI 状态见同目录 `P2-审查报告.md`。

M4-P6 S4 已补真实 Safari 27 六组 × 20 轮：本机保存 p95 1044–1136 ms、1 MiB 捕获 p95 20 ms，公式均 ≤900 ms，逐轮核对真实 Worker、独立解密、应用 API 和数据库。正常窗口的 OPFS/IndexedDB 标记经同源关闭重开后仍在；私密窗口 OPFS 根目录返回 UnknownError，IndexedDB 在窗口关闭后消失，四轮持久授权均未授予。官方七个 Safari 使用日政策与固定上游实现另行核对，未做七日等待或永久保证。直接证据及失败原件见 `docs/v0.1/M4-本地优先与离线恢复/reviews/P6-S4-真实Safari保存与存储边界.md`；P6 整阶段审查和完整验收仍在 S6。


### M4-P3：本机恢复与标签页接手

P3 最初由 `features/sheet-editor/recovery` 拥有纯判定表、独立 Reader、恢复编排及提示；P4 已将 SDK 无关的判定、Reader、WorkingDraft 与副本能力提取到 `shared/local-drafts`，编辑器功能层保留编辑资格、重建与界面编排；`shared/outbox` 拥有认证读回、完整观察凭证与原子接手/条件清理。页面只传当前用户、权限、连接与修订事实，编辑会话继续统一租约、本机锁和 WorkingDraft。没有新增后端接口或数据库迁移。

- 阅读发现不取得编辑资格。原样旧保存明确不带租约；有回执才成功，未知结果保留原件。回执成功重读服务器当前内容，不能把旧快照覆盖后来修订；其他修订差异按真冲突提供副本。
- 每个新 Document 新身份，先阅读并提示，用户明确恢复后才申请编辑；退役 reload 会话身份与可复制的编辑请求意图，当前请求只存内存。`?edit=new` 是既有新建入口例外。真实 Safari 与副本实验的范围修订见计划书 r23，不宣称已可靠自动识别原页。
- 一次点击在异步等待前绑定认证原件来源及会话代次。取得服务端资格与本机锁后重新观察，只接续同来源；完整观察比较守住接手和删除竞争，不能只认相同 seq。持久原件变化、换人或暂停会阻止旧闭包继续。
- 待更新公式先强制重算、打开自检通过后才开放保存；恢复初值、保存和副本共用唯一来源。关闭新本机写入时仍可处理既有记录。恢复提示如实区分镜像找回、丢失、保留与待清理。
- 本人接管从首次请求起固定 20 秒，回应/busy 不续期；到期由服务端裁决后接续原页草稿，旧页上传受租约栅栏拒绝（DEF-064）。

本机草稿页、列表标记与全站清理由 P4 接入，现等待整阶段验收；公式 Worker 的生产退路和 DEF-072 属 P5；虚拟机断电、真实 Safari 暂停后的行为属 P6。S5 的真实 Safari 一次明确恢复已验证，整阶段默认门禁、生产容器与合并/CI 收据见 `docs/v0.1/M4-本地优先与离线恢复/reviews/P3-审查报告.md`。

### M4-P4：本机草稿目录、会话资格与完整清理

`shared/local-drafts` 提供无界面的目录和恢复判定，草稿页、列表标记、编辑器及启动维护共享这些规则。正文只在当前记录的检查/动作中借用，不留在 React 状态或查询缓存；标题只取有权限的服务器事实。`GET /api/documents/draft-facts` 每次最多 100 个原始 id，同一只读快照核对权限、修订来源及占用，不取正文、不申请租约。

- IDB v2 增加 `sessions/current`。真实会话请求在联网前取得票据，成功响应只绑定那次票据接受的许可；CSRF 只存用途隔离后的摘要，Cookie/CSRF 原值、密钥和正文不进入会话行。Worker 初始化固定许可，登记、读写、镜像恢复和条件清理均核对持久代次；广播只催促复核，不授予权限。
- 账户菜单提供本机草稿页，部署关闭新本机写入后仍能处理既有记录。预览、恢复、另存为副本和放弃绑定原许可与完整原件；只读者仅能按既定规则另存副本，无法确认权限时保留原件。空间列表、与我共享及搜索按需读取本人标记。
- 任意入口启动共享维护。公开页只处理无身份的保留期和已有清理许可；后台目录避开前台草稿页及正在打开的文档，不与前台争用接手/条件删除。14 天回收同时检查主库与独有镜像；较新格式、未来/未知时间及读取不确定均保留，当前用户的说明只在复核读取权限后显示标题。
- 明确退出先列未同步草稿；确认后撤销原写入资格、清理，再结束原服务器会话。确证停用绑定失败请求原来源后清理；普通过期、重置或未知失败保留草稿。退出服务器结果与本机结果分开，pending 可重试，来源变化立即作废旧操作。
- 完整清单包括主库/镜像、本人 pending-save、退役意图及旧 SDK 库/键。SDK 偏好经 UI 插件实际注入点改为每编辑器内存实例。SDK 模块仍可打开空的 `UniverLocalStorage`，该私有连接阻塞删库时如实 pending，关闭本站编辑器后可重试；删这个与用户无关的退役库时，等待在同源锁外进行，不拖住会话确认、退出与其他页的清理（M5-P8，ADR-020 补充）；不将空库描述为偏好仍持久化，也不承诺可读取别的标签页的私有 sessionStorage。

P4 已关闭：main `c6c0d5ac` 的 CI `38897083387` 六项和原件验收通过，唯一 P4 worktree/分支已清理。最终本机 14,025 单元/集成、2,042 浏览器通过及 16 个既有平台跳过，生产容器 268 通过。审查入口为 `docs/v0.1/M4-本地优先与离线恢复/reviews/P4-审查报告.md`，完整关闭回执在外部 `.codex/handoffs/m4-p4-20261014/p4-completion-receipt.json`；后文旧执行记录保留当时状态。

### M4-P5：公式 Worker 故障后的同会话重建

`editor/formula-worker-failure.ts` 与 Worker 生命周期监听报告有限事实，页面的 `formula-fallback.ts` / `formula-recovery.ts` 决定重建。创建或启动失败只重试同档案主线程变体一次；运行期先完成输入准备并固定完整快照，再替换整个实例，强制重算，既有打开自检通过后接纳。

- `saving-editor.ts` 维持原会话稳定的捕获/订阅入口和逻辑修改序号。`editing-session.ts` 的租约、锁、WorkingDraft、保存协调器和自动保存器不变；旧在途请求字节不改，旧 ACK 不确认新的恢复捕获，公式收齐后可无新用户修改而补存。
- 恢复流程先等待 IME；结束事件排入的任务每次开始前都复核当前组字状态，仍在组字就重新等待，结束后再挂输入屏障、等旧保存输入准备、提交单元格和面板防抖。每次异步续行核对页面代次、权限、原编辑器及保存来源；迟到实例回收，自检失败保留原稿供重试。阅读只重算，不申请编辑权或保存。
- 页头明确公式改在本页计算及大表可能卡顿；恢复、失败、暂停与重试各有状态和操作守卫。诊断复用 `open-check-failures`，与打开自检失败以严格判别结构区分，保留原权限、去重/限量，只带有限故障枚举和创建上下文，不带正文或任意错误字符串。
- 两种公式模式均保留 IMAGE 限制；主线程仍先停止正在计算的一轮再销毁（UR-032）。Worker `intervalCount: 20`；100 ms 空计时器随 Worker 终止而结束，用于已复现的 WebKit 空闲后首次增量停顿。完整性能取舍与 Safari 基线未复现的限制见 ADR-010 与 P5-S5 自审。

S1–S5 已验收；S6 独立审查的唯一 Important（连续两轮组字竞态）已通过反例修复，默认完整门禁、完整容器与合并后同 SHA 六项 CI 仍待验收。主目录 main 不切分支；P5 仅使用一个 worktree，本机和容器验收后 no-ff 合并，随后验收同 SHA CI 并清理。

## 5. 模块边界

- `@univerjs/*` 只能在 `apps/web/src/editor/` 下引用（静态导入、再导出、动态导入都算），任何位置都不能引用 `@univerjs-pro/*`。
- **web** 分层：
  - 入口（`src/entries/*`）→ 应用（`src/app`）→ 功能（`src/features/*`）→ 共享（`src/shared`）；
  - 编辑器适配层（`src/editor`）只依赖共享与 contracts；别处只经它的公开入口引用，M6-P2 S4 起按类型有三个：表格编辑器在 `index.ts`，只由编辑器页的入口、`features/sheet-editor` 与 `features/history-preview` 的 `sheet-preview.ts` 引用；文字文档编辑器在 `doc.ts`，只由 `features/doc-editor` 与 `features/history-preview` 的 `doc-preview.ts` 引用（值引用只在它分块的根，轻 kit `start.ts` 只引类型，S11 起 lint 直接拦值引用）；只转出两类加载失败的 `load-errors.ts` 只由两类的轻 kit 与 `doc-preview.ts` 引用（另有轻 kit、历史预览与组合处的测试）；
  - `features/sheet-editor` 与 `features/doc-editor`（M6-P2 S4）只由编辑器页的入口引用：平台的应用层、其他入口与其他功能都不引用它们（Univer 不进平台页面的包）；两类编辑器彼此也不引用，编辑器页的组合处把两份 kit 合成一份；
  - `features/document-editor`（M6-P1，ADR-027）只由编辑器页引用：编辑器页的入口与两类编辑器（`features/sheet-editor`，M6-P2 起另有 `features/doc-editor`）。依赖方向是两类编辑器 → document-editor；document-editor 不引用任何一类编辑器，也不引用编辑器适配层，类型也不行。两类编辑器的生产代码只经它的 `index.ts`，测试另经 `index.test-support.ts`；它的 `start.tsx` 只由编辑器页的入口直接引用（组合处专用的窄入口）。这几个功能里只属于测试构建的模块只能在 e2e 分支里动态引入；例外是两类页面自检的挂接静态引用会话层的 `testing/selftest-page.ts`（挂接本身只在测试构建里，由 kit 在 e2e 分支里动态引入，M6-P2 S10）；
  - `features/admin` 与 `features/members` 只由 `app/routes.ts` 动态引用它们的公开入口；在平台页面里，`features/confirmation`、`features/colleagues` 只由这两个功能引用，弹窗文件 `shared/ui/dialog.tsx` 只由这两个功能与 `features/confirmation` 引用（编辑器页是另一个包，不受这几条限制）；弹窗类的 Radix 原语只在 `shared/ui/dialog.tsx` 里引入，对 web 的全部文件生效（M2-P1、M2-P2）；
  - Univer 的内部符号与 `Univer.__getInjector()` 只能在 `src/editor/internal-api/` 引用，逐项登记（M2-P6 起：internal-api 之外只经它的两个出口引用，`@univerjs/*` 的值引用只许公开符号的白名单，登记表扫描 internal-api 的全部文件，清单与目录由 tools 的测试核对）；`@univerjs/*` 只引用包入口、`/facade`、`/locale/<语言>` 与样式（ADR-010）。internal-api 有两个出口：数据的包在 `index.ts`，界面的包（docs-ui、engine-render、sheets-ui 等）只在 `ui.ts`，只由主线程引用——公式 Worker 也引用 `index.ts`，界面的包从那里再导出会整包打进 Worker（门禁 `budgets` 兜底）。M6-P2 S3 另加两个不连带表格的出口：`common.ts`（数据的一侧）与 `common-ui.ts`（界面的一侧，只由主线程引用），文字文档编辑器与两类共用的适配件只经它们引用，它们走得到的文件只引用与表格、公式无关的包（登记表的测试核对）；每个符号只在一个出口导出，lint 规则 `nerve/editor-internal-api-exits` 认这四个出口。
- **api**：
  - 模块之间只经对方的 `index.ts`，模块不引用应用的组装；
  - admin 与 workspace 是最上层的编排，只由 app 层组装，别的模块都不引用它们；停用者文档的转移（`DocumentTransferService`，不经内容权限）只由 admin 模块引用（M2-P2）；
  - 契约的请求结构与路径里的 id 用 `uuidSchema`（统一成小写），不直接用 `z.uuid()`（M2-P2）；
  - 一个模块只能引用自己的表定义，表定义之间可以互相引用（外键）；
  - 只有仓储访问数据库：
    - `drizzle-orm`、`pg`（包本身、子路径与 `pg-*`）只在 database 模块、各模块的仓储与表定义里引用；
    - `DATABASE`、`executorOf` 与数据库类型只在仓储与 database 模块里引用（app 层的程序接口为集成测试转出）；
    - 表定义只在仓储里引用；
    - 服务开事务用 `TransactionRunner`，拿到不透明的 `Transaction`；控制器不引用仓储与 `TransactionRunner`；
  - 只有 config 模块读取环境变量（`process.env`、`import { env }`、解构、`globalThis.process.env`；引用 `process` 不改名）；
  - 输入必须带 schema（`@Body`、`@Query`、`@Param`，对所有后端文件）；不用 `@Req`、`@Res`、`@Headers`、`@UploadedFile` 等不经校验的装饰器（改名、命名空间引用、深层路径都拦得住）；`@Controller` 只写在 `*.controller.ts` 里；
  - SQL 只用参数：不用 `.raw`（表定义的 CHECK 常量除外），`query()`、`execute()` 的第一个参数（SQL 文本）不直接拼接；
  - 不用 Nest 的静态 `Logger`；
  - 引用的写法唯一：不用动态导入，相对引用写 `.ts`，Nest 只从包的入口引用，按路径与包名的限制才可靠。
  - 自动检查覆盖不到的写法由审查保证：先拼成变量再传入的 SQL、先赋给别的变量再读的环境变量、在仓储里转出数据库句柄、自己写的参数装饰器、路径里夹 `./` 等刻意绕过的引用。
- 跨元素时，contracts、功能模块、编辑器与后端模块只经公开入口（`index.ts`）引用；元素目录里没有"无主"文件。
- contracts 不依赖任何内部包；tools 不依赖业务包；集成测试只经 contracts 与 `@nerve-office/api` 的入口引用。
- 没有循环依赖。
- 测试代码只在测试里用：测试代码之外只引用本包 `dependencies` 里的包；测试与测试辅助（`*.test.*`、`*.test-support.*`）只被测试静态引用，任何地方都不动态导入它们。`import.meta.glob` 这类按模式成批引用的写法一律不用（lint 报错）。
- 包名一律小写：写成大写（`@UniverJS/…`）时按包名生效的限制都认不出，而不区分大小写的文件系统上类型检查与构建照常通过；静态导入、再导出、动态导入与类型里的 `import()` 都算。
- 前端应用的入口（`entries/*/main.{ts,tsx}`）只写副作用导入，第一个关掉 zod 的 JIT。

规则由 ESLint 执行，并有自测（`tools/src/lint/lint-rules-{common,web,api,editor-internal,editor-public}.test.ts`（M2-P6 按领域拆成五个文件并行跑，共用的准备在 `lint-harness.test-support.ts`））。

## 6. 质量门禁

| 门禁 | 时机 | 内容 |
|---|---|---|
| 提交钩子（lefthook） | 每次提交 | 暂存文件的 `eslint --fix`；去掉提交说明里的 AI 署名 |
| `pnpm verify --fast` | pre-push | lint、类型检查、单元测试、静态检查（精确版本、包管理配置、故事对照、迁移只向前、表定义与迁移同步） |
| `pnpm verify` | 合并到 main 之前 | lint、类型检查、静态检查；启动开发数据库；单元与集成测试合在一起跑并统计覆盖率；清理并构建；依赖图与许可、产物扫描与第三方许可清单、首屏体积预算；前端的测试构建；E2E（本机三个浏览器，真实后端与数据库） |
| CI（`.github/workflows/ci.yml`） | 推送 main；每周一次；手动 | 三类任务并行，M6-P6 起共 14 个。`verify`（`pnpm verify --ci --scope=no-e2e`：PostgreSQL 服务容器，E2E 之外的全部门禁，含依赖漏洞扫描）；`e2e`（`pnpm verify --ci --scope=e2e`，按浏览器分成 Chromium、Chrome、WebKit、Edge，每个再拆三段并行：浏览器项目两片、崩溃与重启一段，M6-P6 起）；`container`（`pnpm test:e2e:container`：构建生产镜像，起测试环境，跑 Chromium 的 E2E 与重启用例）。失败的步骤、汇总与失败的 E2E 用例写成 GitHub 注解，不登录也能读取 |
| 托管 Mac（`.github/workflows/mac.yml`，M5-P8） | 推送当期 Phase 的唯一分支；合并后手动触发；不随 main 推送、不定时 | M6-P6 共 7 个任务，含独立的真实 Safari 探测和文字文档六步自检。门禁的 job 都在 GitHub 托管的 Apple 芯片 Mac（`macos-26`）上：`verify`（`pnpm verify --keep-going --scope=no-e2e --external-db`）与 E2E 的几个 job（`--scope=e2e`）。E2E 原来按 Chromium、Chrome、WebKit 分三个 job；M6-P2 起 WebKit 的浏览器项目按 Playwright 的分片拆两个 job，崩溃项目一个 job 排在两片都通过之后，跑 WebKit 的 job 另记系统进程（需求方 2026-12-05 决定）。照开发机的方式运行：不设 `CI` 与托管资源策略，资源工具用严格本机模式；数据库由工作流用 Homebrew 的同版本 PostgreSQL 按开发库的设置提供；没有 Docker，生产容器 E2E 由上一行的 Linux CI 覆盖。每个 job 开头把虚拟机的网络地址固定住、收尾核对没有断过（M6-P3，需求方 2026-12-25 决定），开始与结束时记环境事实（notice 注解） |

A01 等检查（`pnpm gate <名称>`）：

| 检查 | 内容 |
|---|---|
| `pins` | 外部依赖都经 pnpm 目录引用，目录里是精确版本；内部包 `workspace:*`；`packageManager` 精确；Dockerfile、编排文件与 CI 引用的容器镜像按摘要锁定、各处写法一致，Node 镜像与 `.node-version`、镜像里全局安装的 pnpm 写明版本并与 `packageManager` 一致。引用的来源：Dockerfile 的 `FROM`（按第一个 `FROM` 之前的 `ARG` 展开）、`COPY`/`ADD` 的 `--from` 与 `RUN --mount` 的 `from`（前面定义的阶段除外），YAML 的 `image:`、工作流的 `container:` 简写与 `uses: docker://`；带着展不开的变量的引用算违规，compose 里整个是变量、没有默认值的（本仓库构建、运行时指定的镜像）除外，带默认值的检查默认值 |
| `config` | 只有评审过的顶层设置，没有 pnpmfile；发布冷却期不少于 3 天、`trustPolicy`、`engineStrict`；安装脚本、冷却期豁免（只能写"包名@精确版本"）、`overrides`、peer 规则、补丁逐项写明原因 |
| `stories` | 当前 M 的故事登记表与总设计一致；active 的故事有会执行的测试（取自 Vitest 全部项目与 Playwright 的列举） |
| `migrations` | journal 与迁移文件一一对应、时间戳递增、迁移名的写法、快照的 prevId 链；与基准版本（本机：与 main 的分叉点；CI：推送之前的提交）相比，已合并的迁移没有变化，新迁移只追加在末尾 |
| `schema` | 表定义与迁移同步：对迁移目录的副本执行一次 drizzle-kit generate，不应生成新文件，并且要给出"没有变化"的结论（改列名等要交互确认的变更同样失败） |
| `deps` | 生产依赖图（含可选依赖，按真实包名）没有 Pro，Univer 版本一致（pnpm 目录与安装的实例都等于版本基线；文档记录的 SDK 版本由后端的单元测试与目录核对），应为单例的包只有一份（React、rxjs、NestJS、reflect-metadata、drizzle-orm、React Router、TanStack Query、Radix 等；清单支持 `@作用域/*`，含 `@univerjs/*`、`@radix-ui/*`），依赖树完整 |
| `licenses` | 生产依赖的每个安装实例的许可在白名单内（本机没装的平台专属包以 CI 为准）；开发依赖没有 GPL、AGPL、SSPL 与未声明许可；服务端的生产依赖图完整、每个包都有许可正文（镜像里的服务端许可清单要用，缺的由 `apps/api/third-party-licenses/` 补齐） |
| `artifacts` | 构建产物只有登记过的文件类型（`.json` 也扫描，只放行三个清单文件）；JS 按语法树找出 `eval` 与 `Function` 的每一处引用（任何对象上的同名属性、恰好是这两个名字的字符串也算；对象字面量的键、类成员名、`case` 的值与私有字段只是名字，不算），除已登记的动态代码（zod 的 JIT 探测与编译器，jitless 下执行不到）与全局对象探测（lodash，上限 2 处）外都违规，其他文本文件按写法匹配；JS 的地址按语法树取出的字符串值、模板字符串、正则与注释识别（转义、拼接、插值给出的协议、协议相对的本机与 IP 地址都认得），模板插值前的固定主机照样检查；字符串与模板字符串、HTML 的属性值与样式（parse5 按规范解析；树构建丢掉的开始标签也算，丢掉的是原始文本一类的元素或 svg、math 时直接报违规）、SVG 文件（按 XML 解析；带 DTD、处理指令、格式错误或编码不是 UTF-8 时直接报违规）、样式的字符串与 url（按 CSS 的分词规则）、JSON 的字符串再按浏览器的解析规则解析（反斜杠、前导空白、夹在中间的制表符、用户信息、编码过的主机、不带斜杠的 `wss:`、协议或端口是插值、单标签的主机、IPv6），比较、去重与核对允许清单都用解析出的规范写法（点段化简，同一处里规范写法不同的地址逐个核对），整个文件另按写法匹配兜底（JS 字符串里嵌的样式与 HTML、`data:` 地址里的文档不解开，由 CSP 拦下，DEF-022），自测含一条经 Vite 真实构建、压缩之后再扫描的用例；地址按具体地址登记放行，只有编辑器页的产物（编辑器入口能到达的块与它们引用的 Worker）另可按前缀登记（公式说明的文档链接），其余产物默认只按具体地址；没有禁用的关键字（含编辑器 E2E 探针的名字，M2-P3）；没有只属于测试构建的文件（CSP 探针、编辑器的 E2E 探针、真实 Safari 的页面自检；M3-P2 起按构建插件写出的 `.vite/module-sources.json` 认每个脚本的来源模块，来源在测试专用的位置即违规，产物里有清单没记下的脚本也违规，分块名与关键字兜底）；第三方许可清单（含 Worker 的产物）完整，发布包里缺许可文件的包由仓库补齐正文 |
| `budgets` | 各入口首屏 JS 的体积（入口块加上静态引用的块，gzip）不超过预算；入口创建的 Worker 另列一项（按构建清单里块的 `assets` 找到 Worker 的产物，连同它静态引用的块）；入口能加载到的块创建了没有预算的 Worker（含 `?worker` 的写法与动态加载的块）、一个预算匹配到多个同名的 Worker、构建清单里有没有预算的入口、产物里有没有归属的脚本（例如 Worker 里再创建的 Worker）、构建清单里的块引用了清单里没有的块时报违规；平台页面的首屏文件数超过上限时报 `budgets/too-many-files`（M2-P6 定为 2 个；M5-P4 新增独立预览之后改为 3 个） |
| `audit` | 生产依赖没有高危及以上的漏洞；例外有原因与到期日；没有被配置藏起来的漏洞 |

覆盖率下限（单元与集成测试合计）：contracts 90%，api 80%，web（编辑器适配层以外）70%，tools 80%。本机发件箱里只能在真实浏览器里测的 IndexedDB 接线与测试构建的探针不计入单元覆盖率（理由同编辑器适配层），由三个浏览器的浏览器层用例覆盖（M4-P1）；Worker 的薄入口计入单元覆盖率，同时保留真实 Worker 的浏览器层验证。

崩溃项目（M4-P1）：持久化的浏览器目录、按角色认出并结束这次启动的整棵浏览器进程（Linux 读 /proc；macOS 上 WebKit 的 XPC 服务另认，要求机器上只有这一个 Playwright WebKit）、以同一个目录重开（`tests/e2e/support/browser-crash.ts`）；每个浏览器一个项目、`workers: 1`，重启后端的项目依赖它；另能读、补 Chromium 的 IndexedDB 日志结尾（`leveldb-log.ts`；补半条记录在旧版上确定地造出删库，159.0.8154.112 起不再删，要“库没了”的用例改经删库的接口，UR-034）。E2E 与集成测试的测试库按主机标识命名、只清理本主机建的（`tests/shared/test-databases.ts`），集成测试建模板时只删没人在用的旧模板。

## 7. 数据库

- PostgreSQL 18.7（2026-11-22 由 18.6 升级，ADR-002 的附录），镜像按摘要锁定；新库使用内置的 `C.UTF-8` 排序规则，开启数据页校验和；主键用 `uuidv7()`。
- 开发：`pnpm db:up`（只监听 `127.0.0.1:54318`），`pnpm db:migrate` 执行迁移，`pnpm db:generate --name <名称>` 按表定义生成迁移。CI 使用同一个镜像的服务容器。
- 集成测试：每个测试文件从模板库复制一份独立的数据库；模板按迁移的名称、哈希与时间戳命名，迁移不变时复用。
- E2E 的本机模式：每次运行建一个专用的库（名称带 Playwright 主进程的进程号），由服务脚本迁移、初始化管理员，结束时删除；遗留的库下次清理。端口每次由操作系统分配；后端单独一个进程组，只由服务脚本发一次 SIGTERM，服务脚本被强制结束时后端自行退出；收到 SIGUSR2 时强制结束后端并按原来的参数重启（重启用例）；后端日志写进 `tests/e2e/test-results/e2e-server.log`。
- E2E 的外部模式（容器 E2E）：测试数据用管理员连接写进被测环境的库（`E2E_DATABASE_URL`）；E2E 的管理员由全局准备经编排的初始化命令创建。
- 生产与测试环境用两个角色（ADR-012）：所有者执行迁移、拥有全部表；应用只能增删改查业务表、读取迁移记录，关不掉审计表的触发器。本机开发、集成测试与本机 E2E 用超级用户，启动自检照常告警。

| 表 | 模块 | 说明 |
|---|---|---|
| `audit_events` | audit | 审计事件：动作、操作者、对象、来源（请求标识、客户端地址）、补充信息；CHECK 约束兜底；触发器拒绝更新、删除与清空（前提：应用的数据库角色不是表的所有者或超级用户，P5 用两个角色落实，应用启动时自检） |
| `users` | users | 账户：用户名（小写的规范写法，唯一）、显示名、Argon2id 哈希（CHECK 只接受 `$argon2id$`）、凭据的版本（M2-P1）、系统角色、状态（有效、停用，M2-P1） |
| `spaces` | spaces | 空间：个人空间（每人一个，部分唯一索引；有所有者，不能全员可见、不能归档）与团队空间（M2-P2：有创建人、没有所有者，名称按判重键唯一（生成列 `name_key`，M2-P6，ADR-014），可以全员可见、归档） |
| `space_members` | spaces | 团队空间的成员（M2-P2）：空间、账户、空间角色（管理员、编辑者、查看者）；主键（空间，账户）；按账户的索引 |
| `auth_sessions` | auth | 登录会话：令牌摘要（唯一）、空闲与绝对过期、撤销的时间与原因 |
| `auth_login_throttles` | auth | 限流的计数（登录，M2-P1 起另有一次性链接的键，M2-P6 起另有按链接记录的键）：键的摘要、窗口内失败与正在验证的尝试次数（成功时退回，可以是 0）、锁定到期、所属账户的摘要（登录的两个账户相关的维度才有，M2-P6） |
| `auth_invitations` | auth | 邀请（M2-P1）：登录名、显示名、令牌摘要（唯一）、签发人、到期时间、接受或作废；同一个登录名最多一条未接受、未作废的（部分唯一索引） |
| `auth_password_resets` | auth | 重置密码（M2-P1）：账户、令牌摘要（唯一）、签发人（运维命令签发的为空）、到期时间、使用或作废；同一个账户最多一条未使用、未作废的 |
| `folders` | documents | 文件夹（M2-P4，迁移 0010）：空间、父文件夹（可空即根目录，RESTRICT）、名称、创建人、状态（正常、在回收站）、删除单元、层数（存列，CHECK 1–10、根目录即第 1 层）、新建的 `requestId`；CHECK "在回收站 ⇔ 有删除单元"；"与父文件夹同一空间""层数 = 父 + 1""回收站的文件夹下没有正常的东西"由服务在空间树锁下保证，集成测试删库之前扫一遍 |
| `trash_entries` | documents | 回收站的删除单元（M2-P4，迁移 0010）：空间、种类（文档、文件夹）、删除人、删除与到期时间（CHECK 到期晚于删除）、原来的父文件夹（不做外键）、删除时的标题；按空间与删除时间、按到期时间的索引。原来另有 `origin_space_id`，总是等于 `space_id`，M2-P6 删掉（迁移 0018） |
| `documents` | documents | 文档的元数据：所属空间、所在文件夹（M2-P4，可空即根目录）、类型、标题、创建者、状态（正常、在回收站，M2-P4 起有删除单元，CHECK 两者一致）、当前修订号、`unit_id`（不唯一：复制文档时不改写 unitId，迁移 0007）、插件档案、平台格式版本、写入时的 SDK 版本、写入代次 `write_epoch`（M2-P2；只增不减由触发器兜底，M2-P6 迁移 0019）；按空间与更新时间、按空间与文件夹的索引 |
| `document_contents` | documents | 每份文档一份当前快照：gzip 的 `bytea`、解压前后的字节数（CHECK 核对压缩后的字节数与上限）；规范化的内容哈希（32 字节）与非空资源的名称（M3-P3，迁移 0024，同空同有；存量为空） |
| `document_revisions` | documents | 每次新建或保存一行：修订号（与文档联合唯一）、种类（新建即修订号 1）、`request_id`（唯一，幂等的依据）、负载摘要、保存的来源（`clientInstanceId`、`localSeq`）、保存人；不存正文。M3-P3 加内容哈希、客户端构建与 `created_at` 的索引；保留 30 天（当前修订那一行一直保留） |
| `document_save_receipts` | documents | 内容相同、修订号没变的保存的回执（M3-P3，迁移 0024）：`request_id`（主键）、文档、修订号、负载摘要、保存人、保存的时间、写下的时间；重放时与修订记录一起查；保留 30 天 |
| `document_edit_leases` | documents | 编辑租约（M3-P1，迁移 0022，ADR-018）：每份文档一行（主键，外键级联删除）、持有者（按它的索引）、绑定的登录与标签页、令牌摘要（CHECK 32 字节）、这一代的代次（CHECK 至少 1）、申请/续租/到期/最后活动的时间（CHECK 到期晚于续租、最后活动不晚于续租）、明确结束的时间与原因（`released`、`revoked`，M3-P5 加 `handed_over`；CHECK 同空同有）；M3-P5 加请求（标识、请求方、绑定的登录、发出与到期、谢绝）、保留（留给谁、到何时）与接管标记（被接管那一代的令牌摘要与方式）三组列，各自同空同有，有保留时结束原因是交出（迁移 0025） |
| `document_grants` | documents | 单独授权（M2-P5，迁移 0020）：文档（外键级联删除）、被授权人、角色（查看者、编辑者）、最后设置它的人（CHECK 不是被授权人）、建立与最后设置的时间；主键（文档，被授权人），按被授权人的索引（"与我共享"与"可访问文档"的授权那一半） |
| `user_local_keys` | local-keys | 本机密钥（M3-P6，迁移 0026，ADR-019）：主键（账户，版本）；当前的那一把带主密钥标识（16 字节）与包装结果（60 字节），吊销的那一版两列擦成空（CHECK"当前 ⇔ 有材料"）；每人至多一把当前的（部分唯一索引）；外键账户 RESTRICT；吊销的时刻取执行时的 `clock_timestamp()`，下一版生成于这一刻（审查 A1）；不变量 I19、I20、I21 |

M5-P1 新增迁移 `0027_m5_asset_quota` 与 `0028_m5_document_asset_links`，完整迁移数为 29；只新增迁移，不修改已合并版本。

M5-P7 新增迁移 `0039_m5_revision_asset_ids`：`document_revisions.unlinked_asset_ids`（可空 `uuid[]`，带 CHECK）记下每版正文里存在、却没有登记关系的图片标识，通常为空数组；存量为空表示未知、不回填（D-01，ADR-023 附录）。完整迁移数为 40。

| 表 | 模块 | 说明 |
|---|---|---|
| `assets` | assets | 每次上传的独立 UUID、上传人、数据库时间与不可变对象摘要 |
| `asset_objects` | assets | 已完整发布对象的摘要/键/类型/大小/尺寸/帧数；同字节去重 |
| `asset_object_claims` | assets | 文件发布之前的持久字节预留；失败不静默释放配额 |
| `asset_quota` | assets | 组织唯一配额统计行，事务串行核对；默认 10 GiB/100,000 记录 |
| `document_asset_links` | documents | 当前文档与资源的复合主键；文档物理删除级联移除关系，资源外键 RESTRICT；不等同于未来历史/备份保留引用 |

## 8. 部署

```text
浏览器 ──HTTPS──▶ Caddy（TLS 与转发）──HTTP──▶ app（前端页面与 /api，同源）──▶ PostgreSQL 18
                                        migrate（一次性任务，所有者角色）──────▶
```

- **镜像**（`deploy/Dockerfile`）：`node:24.21.0-bookworm-slim`（按摘要）；共享 manifests 层包含锁文件、包清单与固定补丁目录；构建阶段按锁文件安装、构建全部包，单独一次只装 api 的生产依赖；运行镜像包含 Node、生产依赖、构建产物及非 Web 的原生组件对应源码/许可材料，不带 pnpm/npm。非 root，健康检查请求就绪探针；完整材料在构建和部署时逐文件离线核对，实际加载版本与分发版本必须一致。
- **应用**：同源托管前端页面与 `/api`，安全头、Cookie 与缓存策略都由应用下发。`NERVE_TRUST_PROXY` 按代理的跳数配置（测试环境是 1），应用的端口只对代理可达。
- **私有图片卷**：仅应用挂载 `/var/lib/nerve-office/assets`，目录 0700/文件 0600，与 `/app/web` 分离；迁移、数据库与 Caddy 无此卷。应用容器默认 4 GiB，覆盖快照池与图片预算，增加并发须重新测量。数据库与图片卷必须配套备份/恢复。
- **迁移**：同一个镜像的一次性任务（`node dist/cli/migrate.js`），用所有者角色，成功结束之后才启动应用；应用启动时只检查库结构版本。
- **数据库角色**：`deploy/sql/bootstrap-roles.sql` 建所有者与应用两个角色与数据库，默认权限让所有者以后建的对象自动授权给应用；应用启动时自检。
- **反向代理**：只做 TLS 与转发：不压缩、请求体上限 6 MB、就绪探针对外 404、到应用的空闲连接早于应用的 5 秒回收、去掉 `Server` 与 `Via`；不采信客户端带来的转发头。换用别的代理时满足同样的要求（`deploy/README.md`）。
- **测试环境**（`deploy/test/`）：compose 的 `db`、`migrate`、`app`、`caddy`；应用容器只读根文件系统、去掉全部 capabilities、`no-new-privileges`、不发布端口；Caddy 以 nobody 运行、只保留 `NET_BIND_SERVICE`；数据库与 HTTPS 只发布到本机回环。
- **容器 E2E**（`pnpm test:e2e:container`，CI 的 `container` job）：构建镜像（标签带进程号）、随机密码与端口起一套测试环境 → 核对部署配置（经代理的探针、两个客户端地址与伪造的转发头、应用的端口不发布，DEF-014；随镜像分发的许可文件；M3-P6 起：本机密钥的主密钥每次随机生成，缺失与写法不对时应用拒绝启动且输出里没有取值，收完日志之后扫一遍主密钥）→ 以外部模式跑 E2E（只依赖测试构建的 `@test-build` 用例按标签排除；M3-P4 起生产镜像里没有自动保存的控制，会跑的用例要在自动保存照常运行时成立，P4 设计 §3.14）与重启用例 → 打印镜像体积与应用容器的内存（空闲取部署核对之后等 10 秒、5 次取样的中位数，峰值取 E2E 期间每 2 秒取样的最大值，ADR-001）→ 收集日志、清理（每一步都执行，有一步失败就以非零退出）。长命令异步执行，收到信号时转给正在运行的那一个，之后不再开始新的步骤（Codex 评审 CX12、CX13）。
- **没有做的**（M7）：部署包与运维手册、备份与恢复、升级与回滚演练、滚动发布与多实例（DEF-024）、代理上按地址限速（DEF-023）、镜像的发布与签名。

## 9. 变更记录

| 日期 | Phase | 变更 |
|---|---|---|
| 2026-09-26 | M1-P1 | 初版：仓库结构、工具链、模块边界、质量门禁、开发数据库 |
| 2026-09-26 | M1-P2 | 后端骨架与横切能力；后端的模块边界；错误码；数据库与迁移、`migrations` 与 `schema` 检查；审计；覆盖率改为单元与集成测试合计 |
| 2026-09-26 | M1-P3 | 账户、个人空间、会话与登录、默认拒绝的认证与 CSRF、文档元数据；前端骨架；托管前端产物；E2E 改测真实后端；`budgets` 检查 |
| 2026-09-27 | M1-P4 | 文档内容与保存协议（ADR-011）、错误响应的 `details`；编辑器适配层与内部 API 登记（ADR-010）、编辑器身份（ADR-009）；编辑器页与新建表格；托管映射编辑器页；门禁：Worker 预算、地址的前缀登记与按语法树识别（DEF-016）、缺失的许可正文补齐 |
| 2026-09-28 | M1 对抗评审（Codex）与独立复验 | 编辑器就绪之前页头之外的输入一律拦下（交互屏障，含 body 下的浮层）；单元格里还没提交的输入算有未保存的修改；保存重试原样再发；命令行按 UTF-8 流式读密码；调整 Argon2 参数期间失败的验证按实测的耗时补到最慢的一组；`unit_id` 不唯一（迁移 0007）；新建的锁键按规范化的 UUID；门禁：YAML 按语法解析、exec 形式的 RUN、分发的许可正文、服务端依赖图展开工作区包、字符串定时器按语法树认、构建清单的一致性；容器 E2E 的取消、清理与镜像里的许可文件 |
| 2026-09-28 | M1-P5 | v1：部署形态（ADR-012，§8）：生产镜像、测试环境（应用 + PostgreSQL 18 + Caddy）、迁移是一次性任务、数据库两个角色与启动自检、代理未被信任的告警、哈希排队的上限；E2E 的外部模式与重启项目、容器 E2E 与 CI 的 `container` job；门禁：镜像按摘要锁定、服务端的许可正文 |
| 2026-09-28 | M2-P1 | 账户与系统管理：admin 模块与 `@SystemAdminOnly()`；修改密码、按人撤销会话；邀请注册与重置密码的一次性令牌（ADR-013，迁移 0008）；停用与启用、系统管理员的授予与取消；同事目录；审计查询；运维的重置链接命令；前端的公开页面与管理界面（按需加载）；`stories` 门禁累计各 M 的故事 |
| 2026-09-29 | M2-P2 | 团队空间与有效权限（ADR-014，迁移 0009）：spaces 只管数据与不变量，新增 workspace 模块（空间的接口与成员），有效权限的唯一入口与"可访问文档"的条件在 documents，writeEpoch 与收回写入权的入口，停用者文档的转移；锁的顺序延伸到空间、成员与文档；前端的左侧导航、空间页、成员页与管理界面的团队空间、转移页 |
| 2026-09-29 | M2-P3 | 查看者的只读加固（ADR-015；ADR-009、ADR-010 的补充）：编辑器能不能编辑在创建时决定，授权服务按它回答，只读守卫（防火墙与变更检测同一个判定、撤销与重做、工作表权限点），只读的界面；内部 API 加 17 项（含 SDK 的 2 个 DOM 标记），界面的包拆到第二个出口 `internal-api/ui.ts`（经 `index.ts` 再导出会整包打进公式 Worker）；E2E 与审查发现的体验问题一并处理（编辑栏点不进去、冻结线与图片拖不动、替换不开放、批注浮层只读、权限提示改成只读的说法）；测试构建的 E2E 探针，门禁核对生产产物里没有它 |
| 2026-09-30 | M2-P4（M2-P6 复核时补记） | 文件夹、文档管理与搜索（ADR-016，迁移 0010–0013）：documents 的文件夹（层数存列、最多 10 层）、改名移动复制、删除单元与回收站、恢复与永久删除、按标题搜索；空间树的 advisory lock 串行化结构性改动；jobs 模块与回收站 30 天的自动清理（会话级 advisory lock 防重复执行）；前端的文件夹导航与行内操作、回收站页、顶栏搜索；CI 的门禁分片。P4 收尾时这一行与表清单漏记，M2-P6 第 3 片补上 |
| 2026-10-02 | M2-P6（M2 复核） | 六片复核之后的改动（`reviews/P6-总结.md`）：登录限流的三个维度与解除锁定、签发人离任作废链接、修改密码换令牌（ADR-007、ADR-013）；团队空间名称的判重键（迁移 0016、0017）、复制在锁下重新判断、看不到与不存在的语句序列核对（ADR-014）；空间树锁下 8 处核对的确定交错用例、永久删除前的核对、数据库繁忙回 503 与请求级的提交记录、迁移与表定义的整体核对、写入代次的触发器（迁移 0018、0019）、定时清理按数据库时间（ADR-005、ADR-006、ADR-016）；编辑器只读的全部快捷键回归、SDK 值引用的白名单与 internal-api 的出口（ADR-010、ADR-015）；前端的请求标识记账、人名组件、写操作结果未知的共用做法、焦点与读屏、按需加载失败的边界、文案按范围拆出首屏（ADR-008）；门禁限定平台页面首屏的文件数、CI 上 E2E 出现重试即失败、门禁各步与 `ci.yml` 接线的核对、全部路由的未登录与"看不到/不存在"核对（01 号规范）；容器 E2E 的空闲内存取中位数（ADR-001）；第 6 片合并之后的 CI 修复：失败登录的哈希计算两条路径相同，取代按耗时补齐（ADR-007） |
| 2026-10-02 | M2-P5 | 分享（US-M2-10）与越权访问的全面验证（US-M2-14）：`document_grants`（迁移 0020）；有效权限分开带空间角色、内容权限与访问途径，结构性的操作只看空间角色；"可访问文档"的两半；分享的写入由 workspace 编排（账户行 → 空间行 → 文档行，锁下核对仍在持住的空间）、"与我共享"、搜索并上授权；个人空间存的名称不对别人给出（`spaceIdentitySchema`）；前端的分享对话框、"与我共享"页；权限矩阵 8 个角色、看不到与不存在 108 个探测（ADR-014、ADR-016） |
| 2026-10-03 | M2 收尾（Codex 评审） | 合并之前 Codex 的 M 级对抗评审的修复：登录之后的读请求在一个只读快照里判断权限与读数据（`TransactionRunner.readSnapshot`，开场核对由 auth 登记，请求级的身份记录 `RequestIdentities`，ADR-017），按路由表核对；同一个连接上不并发查询（集成测试核对）；现存哈希的参数没读全之前不进入验证（ADR-007）；新建文件夹存下请求摘要（迁移 0021）；"与我共享"的复制与改名（一行文档与行内操作两处共用）；写操作成功之后的刷新有时限、列表刷新失败看得见 |
| 2026-10-04 | M3-P1 | 编辑租约（ADR-018，迁移 0022）：documents 的租约表、有效条件、申请/心跳/释放/编辑状态（接口在 workspace）、保存要求租约（重放先于租约）、收回写入权接入租约（ADR-014 的补充：锁的顺序加租约行，M2-P2 审查 A3 的窗口收口）、持有者的请求在锁下另核对登录（ADR-017 的补充）；编辑器页的租约管理（申请、心跳、续上、失效、释放）；新错误码 `EDIT_LEASE_HELD`、`EDIT_LEASE_LOST` |
| 2026-10-04 | M3-P2 | 阅读模式与编辑权的界面：打开即阅读、进入与退出编辑一律重建编辑器（需求方决定；ADR-015 修订、计划书 r15）、视图状态；编辑器页的阅读与编辑的状态机 `edit-mode.ts`；阅读时 30 秒的编辑状态检查与"有更新"；失去编辑权时另存为副本（新接口，ADR-011、ADR-014 的补充，迁移 0023 重列审计动作）或放弃，结果未知的保存先重发；读取内容的条件请求（304，DEF-017）；编辑状态带 `canEdit`；后台请求不顺延登录（`@BackgroundRequest()`，ADR-007 的补充，DEF-043）；只读的行列分隔线（DEF-027）、"高级查找"（DEF-028）、带图片的粘贴（DEF-035 的旁支）；真实 Safari 的页面自检（测试构建）；ADR-010、017、018 的补充 |
| 2026-10-05 | M3-P3 | 保存协议加固（ADR-011 修订，迁移 0024）：重放预检先于一切检查、拦截旧客户端（保存、副本、申请、心跳；`CLIENT_OUTDATED`、`DOCUMENT_TOO_NEW`）、完整的快照检查放进子进程池（需求方决定；ADR-001 的内存上界，DEF-018 关闭）、规范化的内容哈希与"内容相同不递增"（回执表）、平台信封、"公式待更新"、修订记录与回执保留 30 天（ADR-016：第二个定时任务与共用的调度器）；contracts 的资源规则、链接判定、平台图片地址与规范化；页面在写入之前改写链接（ADR-010，DEF-021）、上报构建与数据格式、"需要刷新"与"文档太新"、80% 提示；DEF-046、DEF-047 |
| 2026-10-06 | M3-P4 | 自动保存与打开自检（ADR-010 修订，ADR-011、ADR-018 的补充，计划书 r17）：两级的自动保存（捕获与上传的节奏、立即上传、会话内去重、退避与 `Retry-After`、离线、会话暂停、"公式待更新"的补存与进入编辑时的强制重算、阅读页的说明）、页头保存状态的全集与读屏（DEF-045 关闭）；组合输入与面板防抖的观察；打开自检（资源守卫、四类失败、资源比较、hook 集合的复核）、只能阅读的失败页面与"先取后放"、上报接口；主线程公式模式的档案变体与计算中销毁的规避；`pagehide` 有在途的保存不释放；测试构建的自动保存控制，真实 Safari 的页面自检改为观察真实的自动保存（DEF-003 关闭）；DEF-020 不影响；审查之后：立即上传在按下的那一刻提交单元格、连按保存只记一次账、会话类失败的退避、确认会话失败之后再确认 |
| 2026-10-07 | M3-P5 | 交接规则（ADR-018、ADR-014、ADR-017、ADR-007 的补充，计划书 r18，迁移 0025）：请求编辑与交出（单槽、请求方停止续期 10 分钟后失效、交出之后保留 2 分钟）、本人接管（先服务端后本机锁、同一浏览器的交接频道、刷新时在途保存的记号）、强制接管（`canTakeOver`、审计）、空闲释放、异常中断按事实判断与收回写入权只收回按时间还活着的租约（DEF-044；刚死不久的仍锁文档行，等在途的保存）、跨空间移动之后只让持有者本人续上；审查之后：同一浏览器交给另一个标签页时不释放、由新标签页本人接管换代，请求只在发出过的标签页恢复等待，请求方续期的会话类失败有界，`edit-mode.ts` 拆出持有者一侧的请求与交接频道的编排，刷新之后的说法；真实 Safari 的两个标签页复核；DEF-042、DEF-044 关闭，登记 DEF-062–064 |
| 2026-10-08 | M3-P6 | 本机密钥（ADR-019；ADR-007、012、014、017、018 的补充，计划书 r19，迁移 0026）：local-keys 模块——主密钥环（HKDF 派生、AES-256-GCM 包装、KAT）、取用 `POST /api/local-key`（第一次取用时生成）、吊销（擦掉被吊销那一版的材料、同一个事务里生成下一版，吊销的时刻取执行时）与审计、心跳带版本、启动自检；主密钥只给应用进程（`ConfigModule.forServer`、`LOCAL_KEYS_CONFIG` 与 lint，严格格式、HTTPS 时拒绝可读的主密钥）；应用全局关掉 Express 自动算的 ETag；账户页的吊销（自己、别人、停用的三版确认框）与状态列的版本；容器 E2E 的拒绝启动核对与日志扫描；登录页的说明与错误分开（DEF-048）、选目标位置之后的焦点（DEF-049）、编辑器页阅读时的说明（A14）；真实 Safari 的请求编辑两条路（DEF-062 关闭，DEF-069）；登记 DEF-065–070 |
| 2026-10-09 | M3 合并前评审（Codex） | 释放与交出先锁文档行、明确结束在类型上凭锁下的租约行（CX1）；本机锁的争用以服务端的事实裁决（`local-lock.ts`、租约的 `confirm`，CX2）；吊销的响应分成结果与现状（CX3）；还没写进模型的输入合成一个状态（`uncommitted-input`，CX4）；页头与 CI 一节订正 |
| 2026-10-09 | M3 合并之后 main 的 CI | 被本人接管"在哪"按本机的证据定，与服务端的回答、本机锁被抢谁先到无关（`local-lock.ts` 的 `takenHere`、`edit-mode.ts` 的 `locateTakeover`；ADR-018 的补充） |
| 2026-10-10 | M4-P1 | 本机发件箱的底座（ADR-020）：`shared/outbox/`（存储与写入栅栏、加密、写入管道、OPFS 的冗余与恢复的提示、本机密钥的客户端、本机存储的状态、合一的清理）与发件箱 Worker；lint 的区域规则；崩溃项目与工具；测试库按主机标识命名；Chromium 的 IndexedDB 删库（UR-034） |
| 2026-10-10 | M4-P1 接续收尾 | D1–D3 恢复/清理并发修复、关页等待、探针校准和启动信号顺序经本机门禁及独立审查；最终 main `a8d2e0d6` 的六项 [CI](https://github.com/open-nerve/NerveOffice/actions/runs/38026702701) 全绿，P1 关闭。P2 仍在实施 |
| 2026-10-11 | M4-P2 | 本地优先唯一 WorkingDraft、编辑会话/副本拆分、完整请求时限、重连后的上传许可、本机保护范围与同步元数据限制、换钥/部署开关、真实端到端测量；Phase 验收记录见 P2 审查报告 |
| 2026-10-14 | M4-P3 关闭 | 明确恢复、完整原件条件接手/删除与固定时限接管；自动身份范围已按用户选择修订。main `d9fa57f1` 同 SHA 六项 CI 及原件通过，见 P3 审查报告与交接单 |
| 2026-10-14 | M4-P4 S1–S5 / S6 验收中 | 批量文档事实、失效原因、共享目录与 IDB v2 会话栅栏、本机草稿页/标记、启动维护与完整退出/停用清理、SDK 内存偏好；累计验收未完成，见 P4 审查报告 |
| 2026-10-20 | M5-P2 S6 | 同步正式图片实例/输入、九份 SDK 固定修复和部署补丁目录；本机 full03 与 container02 完整验证按精确输入范围复用，full04 系统启动失败保留，最终发布/CI/清理以操作后回执为准 |
| 2026-11-05 | M5-P7 | M5 整体独立审查问题修复：引用只为新出现的图片标识授权（D-01，迁移 0039）、地址提取线性化、上传与回收观测；写入预算按片段计、IMAGE 本站绝对地址规范化、数组锚点缓存值、暂停占位与刷新范围、sheets-ui 两处补丁；CSV 导出与新建终态、历史预览只核验不打断与创建失败页入口；请求观察器与测试资源工具加固、Python 回归纳入本机完整 verify（CI 不跑，DEF-080）。见文末一节 |
| 2026-11-16 | M5-P9 | Codex 合并后评审修复：IMAGE 首参两侧的空白与 SDK 的 trim 一致、SDK 缓存命中时补读（core 补丁 `revisitImageSource`）、测试资源工具的缺目录待清理运行收尾与台账时间校验、关闭诊断以回复头的错误为准、交接用例取消守卫覆盖整段扣住期；CX4 登记 DEF-088。见文末一节 |
| 2026-11-22 | M6-P1 | 文字文档底座：`doc` 类型与 doc@1 档案（迁移 0040）、响应宽容；资源规则的判别联合与 doc@1 的快照规则、按档案的规范化；DEF-055 上报的档案与文档的档案交叉核对；共用编辑会话层 `features/document-editor`（编辑模式的核心与扩展、按类型装配的编辑器页与页档案注入、页头骨架与插槽、启动与 kit），表格行为不变；#106 自检前提（方案 A）。见文末一节 |
| 2026-12-10 | M6-P2 | 文字文档编辑器与只读：补装四个包、文字文档编辑器与 doc@1 定稿（ADR-028；DEF-089、DEF-090 完成，DEF-007 用主线程排版）；按类型装配与懒加载、两种编辑器的首屏预算；隐藏菜单、只读与过渡期守卫；加载时的规范与写回；新建文字文档与列表的类型显示；页面自检的文字文档场景与真实 Safari 首跑；docs-ui 补丁 UR-044；托管 Mac 的 WebKit 拆两片；合并前评审：侧栏里攒着的改动先等（CX2）。见文末一节 |
| 2026-12-26 | M6-P3 | 中文输入与编辑体验：输入法事件归一与按键判定（两类编辑器，DEF-097、DEF-098）；`/` 不吞字与平台的菜单；交互屏障载入时注册一次、切换之前收尾输入；开放表格与守卫；面板编辑框撤销之后的焦点（DEF-099）；查找替换与附加能力；页面自检 `doc-slash`；补丁 UR-045～UR-053；构建不再产生模块预加载（UR-054）；托管 Mac 固定网络地址；12-25 起先本机、后远程。真实输入法的人工核对与 Codex 评审放到 M6 收官前补（DEF-103、DEF-104）。见文末一节 |
| 2026-12-27 | M6-P4 | 图片、链接与粘贴：超链接的平台对话框与地址规则；图片的插入、粘贴、拖放、浮动的位置与绕排；粘贴由平台转换与清洗、复制出去的 HTML；表格前后的段落；合并的格子与行列命令；页面自检 `doc-paste`；补丁 UR-061～UR-065、UR-067、UR-074～UR-076、UR-080；一个浏览器的全套回归在本机 Docker 的 Linux 里跑。从 WPS 复制来源与真实输入法的核对放到 M6 收官前补（DEF-006、DEF-103）。见文末一节 |
| 2026-12-27 | M6-P5 | 平台功能与可靠性：回收站、与我共享、版本历史、本机草稿页写明类型，没见过的类型请人刷新；历史预览按类型引入编辑器，渲染文字文档；图片权限复核 `GET /api/assets/readable`（DEF-088，表格页、文字文档、历史预览）；查找的结果回来得晚也不带走光标（DEF-106）；离开编辑时撤回还没选定的拼音（两类，DEF-107）；读不到了，本机的那一份当场清掉（DEF-108）；文字文档的平台功能与可靠性用例。见文末一节 |

P4 S6 修复补充（2026-10-14，整阶段验收中）：成功会话响应的取消覆盖到最终采纳；普通失效暂停记录仅供同一原代次确证停用使用的 suspendedFrom，重登/成功复核切断关系；同一清理被后台完成后前台仍退出原服务端会话；OPFS 根读取失败保留原件与墓碑，不当作 unsupported 或已清空。同 Document 会话通知共享原生端点，避免本页广播回声触发额外网络复核；新增草稿入口后页头在 md 以下为账户保留独立行。首轮完整门禁失败已保存，修复后默认定向 179 通过/1 既有跳过、running 84 通过，完整验收仍待重跑。详见 ADR-007/020 与 P4 审查报告。

P4 S6 重启续验（2026-10-15）：第二轮完整门禁在 13,971 项单元/集成通过后因重启中断。独立探针与纯 IndexedDB 日志测试已纠正启动前提，三浏览器取钥 6 项及原生崩溃 47 项通过（13 个既有跳过、156 轮崩溃归属核对）。纯存储夹具仅返回同源空白 HTML，真实存储及进程未替换；应用启动维护保持原行为。完整门禁准备第三轮，容器和 CI 尚待完成，详见 P4 审查报告。

P4 S6 第三轮收尾（2026-10-15）：第三轮完整门禁的五项 WebKit 失败已归因并修正测试前提；同源 Blob 取消通知的分类保持严格边界，原生 keepalive 故事完全绕开功能路由，清理交错在真实事务提交点取证。默认21/running18/重复10项及原件核对通过；应用清理、恢复和存储语义未因这些测试调整改变，第四轮完整门禁及容器/CI 仍待验收。

- 2026-10-15 S6 第四轮收尾：完整 verify 13,974 单元/集成通过，浏览器 1,983 通过/3 失败/3 既有跳过，另63 crash/restart未运行，74,141份原件冻结。R7 保存/阅读原停用原因遗漏已由3个确定反例修复，真实新登录/换人清掉旧原因；导航响应取证与接管前真实落盘前提一并修正。4,964 前端单元、类型/lint/构建/原预算和默认27/running27/重复27均通过及核对，准备第五轮完整 verify，再同源码容器与同SHA CI；P4未关闭。

| 2026-10-15 | M4-P4 S6 | 第五轮完整 verify 13,981 单元/集成通过，浏览器1,984通过/2失败/3既有跳过，另63 crash/restart未运行，原件已冻结。结果页导航竞态经3 RED→4 GREEN修复；纯原生对照复现macOS WebKit共享OPFS根的跨进程删除/配额遍历SIGABRT，WebKit独立用例改按共享资源排队，用例内多设备竞争及全局默认6 workers保持。默认6/running6/重复18及全局6 workers的87项回归均通过并核对原件；准备第六轮完整verify，再同源码容器及同SHA六项CI，P4未关闭。 |

- 2026-10-15 S6 生产取证修正：第六轮默认完整 verify 通过：556文件/13,985单元集成，2,036浏览器PASS/16与P3身份及理由一致的平台跳过，零失败/重试/未运行；77,273原件和3,858份未变源码已冻结并审计。随后同源码首轮生产容器为262PASS/1FAIL、3restart未运行，原件4,319份已冻结。唯一失败是开放离线编辑页误用仅测试构建提供的shownCell探针；改为既有公开查找观察本页内容，仍核对停用提示、真实落盘清除和云端revision不变，不加@test-build、不改产品代码。默认21/running21三浏览器均通过并核对原件，准备第七轮完整verify与同源码完整容器；P4尚未提交/合并/关闭。

- 2026-10-16 S6 R8清理结果生命周期：第七轮完整verify通过13,985项单元/集成，浏览器1,985 PASS/1 FAIL/3既有跳过，63 crash/restart因依赖失败未运行；70,870原件和3,858份未变源码已冻结。WebKit平台启动损坏清理实际已删除原件，但后续空扫描会丢失原因，列表也未订阅维护完成。R8已用确定性反例修复：完成原因以当前原许可下的有限枚举保存，当前目录仍反映真实内容；身份失效/新代次/存储未知清空结果，列表在维护结束后重读本人轻量索引。退回旧实现8 RED/10 PASS，恢复后18直接回归、232文件/4,976前端单元通过，精确lint、全项目类型、生产/测试构建与原预算通过；默认57/running57/重点WebKit重复10均通过并核对原件。准备第八轮默认完整verify及同源码完整生产容器，随后才合并和同SHA六项CI；P4未关闭。

S6 最终本机验收（2026-10-16）：默认完整 `pnpm verify --ci` 已通过：557 文件/13,997 项单元与集成；全部 lint、类型、静态、覆盖率、构建、依赖/产物/原预算及漏洞扫描通过。浏览器共 2,052 项，2,036 PASS、16 个与 P3 基线身份和理由一致的平台跳过，零失败/重试/未运行；含 47 份崩溃附件、156 轮崩溃和 827 个被终止进程的归属核对，无遗留、迟到、角色缺失或工具错误，三浏览器 ACK 的 2 秒/20 秒边界均核对通过。同一份源码的默认生产容器为 266 PASS、零跳过/重试，含 3 项后端重启，缺主密钥/格式错误的实际拒绝启动、四份容器日志扫描与正常清理均通过。 本机原件分别为 `s6-gates/s6-verify-8-20261015T165743219704Z`、`s6-gates/s6-container-2-20261015T184001893282Z`；回执为 `s6-verify-8-audit.json`、`s6-container-2-audit.json`。两轮 3,859 份源码摘要完全相同，每轮前后未变；JSON/HTML 案例、原件摘要与 OPFS 归档/清理均已核对。先前失败和重启中断原件独立保留，不参与本轮通过计数。 尚未合并/推送，待六项同 SHA CI 及最终证据核对；P4 未关闭。

- 2026-10-16 S6首次CI与R9：P4 初版 42b9406c 已正常 no-ff 合入并推送 main 21d7ab6e；首次 CI 38789124988 五项成功、WebKit 失败，六份原件全部收集。WebKit 为658 PASS/1 flaky/1 FAIL/3基线跳过，另20个崩溃用例因依赖失败未运行。三份失败 trace 一致显示后台取钥先收到 account_disabled 并清 Cookie，指定入口随后收到 UNAUTHENTICATED；平台未消费本页已确证的停用事件，登录说明因此丢失。R9 通过现有按需维护入口将匹配当前原响应 userId/generation 的停用事实交给平台既有复核；新代次、换人、无关联来源、普通停止和已释放页面均不借用原因。旧订阅遗漏反例3 RED、去掉代次守卫1 RED，恢复后58直接回归与4985前端单元通过；lint、全类型、生产/测试构建与原预算通过。默认27/running27/重点WebKit重复25全部通过，JSON/HTML、源码及OPFS原件核对完成。R9 的新完整 verify 及同源码生产容器已通过，结果见本文件最新验收记录；随后 R9 已正常提交并合并、推送为 main d81e70bb；第二轮 CI 与 R10 的当前状态另列，P4 未关闭。

S6 首次 CI 修复本机验收（2026-10-16）：默认完整 `pnpm verify --ci` 已通过：557 文件/14,006 项单元与集成；全部 lint、类型、静态、覆盖率、构建、依赖/产物/原预算及漏洞扫描通过。浏览器共 2,058 项，2,042 PASS、16 个与 P3 基线身份和理由一致的平台跳过，零失败/重试/未运行；含 47 份崩溃附件、156 轮崩溃和 827 个被终止进程的归属核对，无遗留、迟到、角色缺失或工具错误，三浏览器 ACK 的 2 秒/20 秒边界均核对通过。同一份源码的默认生产容器为 268 PASS、零跳过/重试，含 3 项后端重启，缺主密钥/格式错误的实际拒绝启动、四份容器日志扫描与正常清理均通过。 本机原件分别为 `s6-gates/s6-verify-9-20261015T201625869563Z`、`s6-gates/s6-container-3-20261015T215611681895Z`；回执为 `s6-verify-9-audit.json`、`s6-container-3-audit.json`。两轮 3,859 份源码摘要完全相同，每轮前后未变；JSON/HTML 案例、原件摘要与 OPFS 归档/清理均已核对。先前失败和重启中断原件独立保留，不参与本轮通过计数。 R9 已合并、推送为 main d81e70bb；第二轮 CI 未接受，R10 当前状态另列，P4 未关闭。

- 2026-10-16 第二轮 CI 与导航取证修正：R9 已以 34e8a50f 正常提交并 no-ff 合入、推送 main d81e70bb；第二轮 CI 38814948919 五项通过，WebKit 有两条 flaky，六份报告完整归档，不能接受该轮 CI。R9 的九条账号清理故事均首次通过。R10 仅修正两条测试的导航取证方式，产品代码未变；默认三浏览器 6 PASS、自动保存 running 6 PASS、WebKit 连续 10 轮共 20 PASS，零跳过/重试。Linux 四个独立容器各限 0.5 CPU 的离页对照 40/40 通过。随后第十轮完整 verify 因 R11 自检时序失败终止；新的验收与 CI 状态见 R11 记录，P4 未关闭。 根因与证据见 P4 审查报告 R10。

- 2026-10-16 第十轮完整验证与自检时序修正：第十轮完整 verify 的 14,006 项单元/集成通过，浏览器 1,991 PASS、1 FAIL、3 个既有平台跳过；63 项依赖 crash/restart 未运行，audit 未执行，因此本轮不接受。唯一失败是 WebKit paused-holder 自检把首笔数据库提交误当作浏览器已处理确认：驱动先隐藏页面，第二笔保存已开始，自检仍要求 dirty。R11 只修测试构建的阶段判定与校准，生产逻辑未变。两个受控反例先失败后通过；19 个新增边界及相关既有单元共 56 项、三浏览器默认 15 项、running 15 项、WebKit 三轮 6 项均通过，零重试/跳过。R10/R11 定向校准及新的默认完整 verify、同源码生产容器已通过，详见最新本机验收记录；该轮合并 SHA e21554bd 的第三轮 CI 未被接受，R12/R13 的后续状态见本文件开头。 证据和边界见 P4 审查报告 R11。

S6 第二轮 CI 修复本机验收（2026-10-16）：默认完整 `pnpm verify --ci` 已通过：558 文件/14,025 项单元与集成；全部 lint、类型、静态、覆盖率、构建、依赖/产物/原预算及漏洞扫描通过。浏览器共 2,058 项，2,042 PASS、16 个与 P3 基线身份和理由一致的平台跳过，零失败/重试/未运行；含 47 份崩溃附件、156 轮崩溃和 828 个被终止进程的归属核对，无遗留、角色缺失或工具错误；准备之后出现的 1 个进程均在冻结时补识别并结束，身份与归属逐条匹配 killed 记录。三浏览器 ACK 的 2 秒/20 秒边界均核对通过。同一份源码的默认生产容器为 268 PASS、零跳过/重试，含 3 项后端重启，缺主密钥/格式错误的实际拒绝启动、四份容器日志扫描与正常清理均通过。 本机原件分别为 `s6-gates/s6-verify-11-20261016T020619994830Z`、`s6-gates/s6-container-4-20261016T035204231010Z`；回执为 `s6-verify-11-audit.json`、`s6-container-4-audit.json`。两轮 3,860 份源码摘要完全相同，每轮前后未变；JSON/HTML 案例、原件摘要与 OPFS 归档/清理均已核对。先前失败和重启中断原件独立保留，不参与本轮通过计数。外部核对脚本曾误把 late 诊断当作幸存者；按原崩溃工具契约修正，以真实记录先复现误报，再通过 14 项正反例及全部冻结原件复核。项目源码与门禁配置未因此变更，原始失败日志和修正证据见 late-process-audit-correction-20261016/。 该记录保存当时本机验收；之后已合并并推送 e21554bd，第三轮 CI 和 R12 状态见最新记录。

- 2026-10-16 第三轮 CI 与完整清单认证前提修正：R10/R11 已正常提交为 9d0422ac，no-ff 合入并推送 main e21554bd。第三轮 CI 38848546622 四项通过，WebKit 测试通过但报告上传期间超出 job 时限被取消，生产容器为 267 PASS、1 flaky；六份日志和完整报告已收齐并核对，容器 flaky 与 WebKit job 超时均保留，不能接受该轮 CI。R12 修正完整旧数据清单故事的认证前提，仅涉及三个 E2E 文件，生产代码未变。受控反例确认旧页先清 Cookie、响应正文未交回时，新页只能得到未登录事实。修正后的三浏览器默认 30 项、自动保存运行模式 30 项及 Chromium 连续 10 次全部通过，零重试/跳过。R13 已完成无损资料归档的全量内容对照、Linux 实际命令正反例与现有 CI 接线检查。R12/R13 新一轮默认完整 verify 与同源码生产容器已通过，详见最新本机验收记录；待新合并 SHA 六项 CI，P4 未关闭。 证据与边界见 P4 审查报告 R12。

S6 第三轮 CI 修复本机验收（2026-10-16）：默认完整 pnpm verify --ci 已通过：558 文件、14,025 项单元与集成，全部 lint、类型、静态、覆盖率、构建、依赖、产物、原预算与漏洞扫描通过。2,042 项浏览器通过、16 个与既有基线身份和理由一致的平台跳过，零失败、重试或未运行；47 份崩溃附件、156 轮及 827 个进程的归属已核对，准备后新出现的 0 个进程均包含在实际终止记录中，无幸存者、缺失角色或工具错误。三浏览器 ACK 的 2 秒/20 秒边界通过。同源码完整生产容器 268 项通过，含 3 项后端重启；配置负例、四份日志扫描和正常清理通过。 原件为 s6-gates/s6-verify-12-20261016T053645093794Z、s6-gates/s6-container-5-20261016T071632581418Z；回执 s6-verify-12-audit.json 与 s6-container-5-audit.json。两轮 3,861 份源码摘要相同且每轮前后未变；JSON/HTML 精确案例、原件摘要与 OPFS 归档/清理均已核对。此前失败原件独立保留，不参与本轮通过计数。 R12/R13 已提交并合入、推送 main faf942dd；第四轮 CI 未接受，当前 R14 状态见最新记录。

第四轮 CI 与请求拦截生命周期（R14，2026-10-16）：R12/R13 已正常提交 4c7e8685，no-ff 合入并推送 main faf942dd。第四轮 CI 38875448736 五项通过，Chromium 为 683 PASS、1 flaky、4 个既有跳过；六份报告和日志已收齐并核对，该轮 CI 不接受。R14 修正单条页面错误测试的请求拦截生命周期：真实项目 Linux 受限 CPU 对照原写法 44 PASS/4 FAIL，修正后 80 PASS；正式三浏览器默认 30、自动保存运行模式 30 项通过，零重试或跳过。R14 新完整门禁已通过，新合并 SHA 六项 CI 仍待完成；P4 未关闭。

S6 第四轮 CI 修复本机验收（2026-10-16）：默认完整 pnpm verify --ci 已通过：558 文件、14,025 项单元与集成，全部 lint、类型、静态、覆盖率、构建、依赖、产物、原预算与漏洞扫描通过。2,042 项浏览器通过、16 个与既有基线身份和理由一致的平台跳过，零失败、重试或未运行；47 份崩溃附件、156 轮及 827 个进程的归属已核对，准备后新出现的 0 个进程均包含在实际终止记录中，无幸存者、缺失角色或工具错误。三浏览器 ACK 的 2 秒/20 秒边界通过。同源码完整生产容器 268 项通过，含 3 项后端重启；配置负例、四份日志扫描和正常清理通过。 原件为 s6-gates/s6-verify-13-20261016T100159011000Z、s6-gates/s6-container-6-20261016T114443493828Z；回执 s6-verify-13-audit.json 与 s6-container-6-audit.json。两轮 3,861 份源码摘要相同且每轮前后未变；JSON/HTML 精确案例、原件摘要与 OPFS 归档/清理均已核对。此前失败原件独立保留，不参与本轮通过计数。 R14 正常提交、no-ff 合并、推送和新 SHA 六项 CI 尚待完成；P4 未关闭。

- 2026-10-17 M4-P5：补齐公式 Worker 生命周期、稳定保存入口、同会话受控重建、页头与有限诊断；真实故障/生产验证及间隔/计时器实测见 P5 文档，整 Phase 验收仍待 S6 完成。同步 P4 已关闭事实，旧执行记录不作为当前状态。

## M4-P5 验收闭合与 P6 起点（2026-10-17）

P5 已合并为 main `aad47e8d`，本机完整门禁、生产容器及六项 CI 原件审计通过，分支/worktree 已清理。状态依据见 [P5 交接单](../v0.1/M4-本地优先与离线恢复/handoffs/P5-交接单.md)。P6 补齐真实 Safari、虚拟机断电和生产 HTTPS 崩溃的组合证据；M4 仍未完成。

## M4-P6 交付与实测边界（2026-10-17）

产品维持 strict 加密发件箱、OPFS 冗余、写入者栅栏、新 Document 明确恢复和条件删除；P6 修正失权后另存副本遗漏清理，仍逐项验证原件与后来 writer。生产 HTTPS 默认加入公开恢复的四项真实进程树中断故事，restart 在其后；不将测试探针编入生产。

客体 OS 突停 strict30轮和产品9轮、真实 Safari 受控暂停及请求方变体、120轮保存与四存储窗口均有直接原件。strict 结果不覆盖物理宿主掉电；自然持有者自主挂起未复现；实际十分钟取消发生在回前台之后；隐私 OPFS 不可建立，临时 IDB 关窗后消失；七使用日、persist 和永久保存不作强保证。版本计划书 r25 与 ADR-020 记载边界，旧实现历史段不代表当前发布状态。

独立审查的唯一 Important 为 VM 启动资格失败丢失句柄，已用启动者所持有的本次子进程正常清理并有界等待，保留失败/资源身份；实验 SIGKILL 和成功时序不变。最终完整验收、合并、同 SHA 六项 CI、tag与清理统一见 [P6 交接单](../v0.1/M4-本地优先与离线恢复/handoffs/P6-交接单.md)；发布事实在操作后写完成回执，不由静态设计段推定。


2026-10-22 M5-P3 实际工程关闭：最终 main `3f498f7b`、六项同 SHA CI 和独立复核通过，17:58 关闭回执的验收、冻结、清理及关闭四项均成立，唯一 P3 分支/worktree 正常移除。链接旧菜单覆盖正文的生命周期修复保持原门禁，SDK 仍为 1.0.1；开始唯一 P4 分支的历史与资源回收设计。历史/GC 尚未实现，原生环境与 M4 挂账保持。详见 [P3 最终复核](../v0.1/M5-表格能力与资源/reviews/P3-S6-最终CI与关闭复核.md)。

2026-10-22 M5-P4-S1：Documents 新增不可变 gzip 检查点、独立 UTC 小时占位和检查点图片关系；原事务内复制正文/信封/合法引用，数据库触发器禁止覆盖，7/30 天分别保留。检查点源身份不跟随文档级联删除。只注册内部采样服务，尚未接入保存和删除、历史 API/预览/恢复/过期/GC；对应 S2–S5 完成前不宣称这些流程可用。详见 [P4 设计](../v0.1/M5-表格能力与资源/04-P4-历史与资源回收.md)。

2026-10-22 M5-P4-S2：四个正式正文写入入口已在原事务内接入小时历史，unchanged/重放不采样；删除文档和文件夹在既有锁下先建 30 天检查点，失败整单回滚。批量捕获共用一次数据库时刻，永久删除保留运维正文及图片关系。相关 4,553 项集成和 11,101 项单元通过；用户历史入口及 GC 仍待 S3–S5。

2026-10-22 M5-P4-S3：已接入受当前编辑资格约束的小时历史列表/详情/原 gzip 正文、历史图片授权和恢复新副本。恢复在有限准入内验证原材料，锁下重查资格/身份/过期，原子创建独立文档；结果未知可沿原 requestId 重放。独立 history-preview.html 只创建 read SDK 实例，无租约/发件箱/自动保存，身份变化和撤权后清屏；当前自检失败也可从有效历史恢复（DEF-061）。全仓 11,170 项单元、5,402 项集成及三浏览器默认/running 共 30 项通过。独立入口使平台首屏文件上限从 2 调整为 3，原体积上限保持，预览新增完整闭包预算；详见 [S3 复核](../v0.1/M5-表格能力与资源/reviews/P4-S3-历史读取预览与恢复复核.md)。S4 清除/过期/升级前检查点和 S5 物理 GC 尚未开放，P4 尚未整阶段交付。

2026-10-23 M5-P4-S4：管理员清除仅删除 hourly，保留原件/租约/桶/回执/ops，未知结果须核对后新确认；history-purge 按数据库时钟分批释放到期历史及保留关系。独立运维 CLI 以数据库语句屏障冻结完整源清单，短批复制原 gzip/信封/图片，进程中断可接续，ready 保持冻结，release/abort 明确控制解除；过期、原子回滚、旧 RR 和 CP→回执锁序均有真实库/进程验证。全仓 11,210 项单元、5,530 项集成及三浏览器默认/running 42 项通过，原预算保持。当前尚未开放图片物理 GC；详见 [S4 复核](../v0.1/M5-表格能力与资源/reviews/P4-S4-清除过期与升级检查点复核.md)，继续 S5，整阶段门禁与独立审查仍在 S6。

2026-10-23 M5-P4-S5：Assets 以存储代次、永久退休标记和持久回执隔离旧上传/新文件；引用事务活动与双层宽限保护当前、全部历史及备份。文件 IO 事务外完成，首次确认后释放配额；缺有效备份声明时全部删除暂停。全仓 11,278 单元、5,602 集成、三浏览器默认/running 102 项及生产私有卷/4 条图片部署故事通过，真实 SIGKILL/SIGTERM 与重复接续已验证。详见 [S5 复核](../v0.1/M5-表格能力与资源/reviews/P4-S5-资源回收与备份水位复核.md) 和 [ADR-023](../adr/ADR-023-资源回收与备份水位.md)。下一步 S6 容量与完整阶段验收，原保留期、预算与环境挂账保持。

2026-10-28 M5-P4-S6（历史快照）：用户批准测试资源方案 B，本机继续严格回收，固定托管 VM 以创建前身份、生产者退出、稳定报告及容量证明记录等待宿主销毁。测试结果与资源处置独立，不能把平台承诺写成实测删除。职责及取舍见 [ADR-024](../adr/ADR-024-测试资源与托管回收责任.md)。实现、小型回归和代码独审已完成；新full13/container03同源通过并实际清理，旧完整门禁仅覆盖原输入。受测提交至最终合并的精确文档等价、正常合并/推送、同 SHA 六项托管 CI、最终证据冻结及唯一 P4 worktree/分支清理仍待完成；P4 尚未关闭，P5 尚未开始。

2026-10-29 M5-P4-S6 接续：完整门禁受测提交 `000022ae` 的 full16 经 r07 补充审计、container05 及两轮同源均已独立接受；capture 保持 r06，最终绑定/CI/关闭走 r07。实际结果、旧审计失败与后续记录入口见[P4 最终验收记录](../v0.1/M5-表格能力与资源/reviews/P4-S6-最终CI与关闭复核.md)。本次只同步结果，[ADR-023](../adr/ADR-023-资源回收与备份水位.md) 与[ADR-024](../adr/ADR-024-测试资源与托管回收责任.md)决策不变，不预签最终 CI 或实际关闭。

## M5-P7 审查问题修复（2026-11-05）

M5 整体独立审查（[报告](../v0.1/M5-表格能力与资源/reviews/P6-M5整体独立审查-20261105.md)，C/I/M=0/7/22，另 14 项疑点）经需求方逐项决定 D-01～D-11 后，由唯一 M5-P7 分支按 [P7 设计](../v0.1/M5-表格能力与资源/07-P7-审查问题修复.md)逐项修复；逐步的失败用例、有效变异与验证见[修复记录](../v0.1/M5-表格能力与资源/reviews/P7-修复记录.md)。模块边界、正文格式、档案版本 `sheet@1` 与 SDK 1.0.1 不变，行为调整如下。

**后端**

- **引用只为新出现的图片标识授权**（D-01，迁移 `0039_m5_revision_asset_ids`）：每版修订记下正文里存在、却没有登记关系的标识（`unlinked_asset_ids`，通常为空）；以这一版为基准的写入不升级它们，其余照原规则授权。另存为副本以草稿所基于的修订为基准（契约可选 `baseRevision`，S14 停点经需求方追认）。跨文档重新引入地址按已知限制接受。规则、代价与限制见 [ADR-023](../adr/ADR-023-资源回收与备份水位.md) 附录。
- **地址提取线性化**（M5R-I-04）：contracts 的地址提取改为下标线性剥离包裹符，并先按 `/api/assets/` 预筛；长串结尾包裹符不再占住快照检查子进程直至超时。
- **上传与回收的观测**：上传失败按阶段与有界原因记录（[ADR-021](../adr/ADR-021-图片处理与资源边界.md)）；GC 的单个文件任务存储失败只跳过该任务、本轮记为 `partial`；被恢复水位挡住的资源、对象与任务分别计数并告警，暂停原因 `recovery-blocked`（D-05，ADR-023、`deploy/README.md`）。大文件夹删除的锁等待按测量外推登记为 DEF-079。

**编辑器适配层**（[ADR-010](../adr/ADR-010-编辑器适配层与内部API登记.md)、[ADR-022](../adr/ADR-022-图片实例与SDK修复.md)）

- 图片写入策略的预算按片段计，大范围清除后的撤销、加粗、边框、富文本与链接写入不再被误判超限；写入拒绝经操作状态通道提示原因，不再显示为图片读取失败（M5R-I-01、M-10）。
- `IMAGE()` 首参的本站绝对地址写入时规范为相对地址（D-02）。
- 捕获正文时去掉多格数组锚点的缓存值，重开时只重算这些锚点（D-04）。
- 暂停期间显示路径给本地占位；刷新只重读仍被引用的来源，暂停清掉了像素的已删来源在恢复时静默补回一次（M5R-M-09、M-11）。
- sheets-ui 新增两处补丁：选择性粘贴遇到纯图片不执行、经钩子提示（D-08a）；粘贴样式接入页面之前只留普通样式规则、去掉外部资源（D-08i）。数据验证面板补丁补上被拒待办与拒绝输入的取消（M5R-I-05、M-08）。补丁 ES/CJS 对称，摘要登记在原清单。

**前端功能**

- CSV 导出只带文字、段落统一为 LF，导出方向的提示独立；导入拒绝会被 SDK 当成文档结构的控制字符；新建流程的作废与结果未知有明确终态（D-03，[ADR-025](../adr/ADR-025-客户端CSV与保存边界.md) 附录）。
- 历史预览的后台复核只核验、不打断显示，约 10 秒仍无结论才隐藏；无法预览与非临时失败不再自动重试，正文解不开归入无法预览；公式待更新时提示（D-06）。编辑器创建失败页给出“从历史恢复”入口（D-07）。

**测试与门禁**

- 外部请求观察器覆盖第二设备上下文与 WebSocket 并写明能力限制，关键样本改为本地目标服务零命中（M5R-M-15、Q-09）。
- 测试资源工具：非 ASCII 管理根失败关闭、scratch 缺失按中断收尾、收尾 GC 隔离（M5R-M-17、M-19、M-20）；Python 回归经 `pnpm test:verify` 纳入本机完整 verify，不新增受管运行（D-10；托管 VM 的全宿主 lsof 必然不完整，CI 不跑，DEF-080）；三步磁盘诊断 `continue-on-error`（D-09）；托管策略的精确分支例外改为本 Phase 分支（[ADR-026](../adr/ADR-026-M5阶段接续与集中验收.md) 附录）。

完整门禁与四浏览器矩阵由本分支的原六项 CI 执行；阶段审查见 [P7 审查报告](../v0.1/M5-表格能力与资源/reviews/P7-审查报告.md)，CI、合并与剩余事项以 [P7 交接单](../v0.1/M5-表格能力与资源/handoffs/P7-交接单.md)为准。Mac 完整验收（DEF-074）、M5 标签与“不启动 M6”保持。

## M5-P8 完整收官（2026-11-06～11-15）

按 [P8 设计](../v0.1/M5-表格能力与资源/08-P8-M5完整收官.md)补齐 M5 总设计 §8 的退出条件。模块边界、正文格式、档案版本 `sheet@1` 与 SDK 1.0.1 不变；逐步的实施、验证与需求方的决定见 [P8 实施记录](../v0.1/M5-表格能力与资源/reviews/P8-实施记录.md)。

**产品**

- **浮图锚点按工作表绝对坐标换算**（DEF-081，S6 原生补验查出）：core 补丁让 `getCellIndexAndOffsetByPosition` 以缩放 1、滚动 0 找格，与它计算格内偏移的坐标一致。表格滚动或缩放之后插入、移动、拖拽缩放、翻转与复制粘贴浮图，存下的锚点都与不滚动时相同（[ADR-022](../adr/ADR-022-图片实例与SDK修复.md) 附录；上游草稿 UR-042，未发送）。修复之前存下的偏移锚点不做迁移。
- **CSV 解析按计算时长让出**（`parse-csv.ts`）：仍每 16K 字符看一次时钟，连续算满 8 毫秒才让出一轮事件循环，不再每段都让出；拒绝条件、提示与取消语义不变。托管 Mac 上 CSV 新建在 5 秒内读不完，根因是 3.2 MB 的文件让出 199 次，浏览器对嵌套计时器每次至少等 4 毫秒。

**测试与门禁**

- **Q-10**：lsof 全量列举只接受退出码 0 且 stderr 为空，退出码 1 一律判不完整、保留资源。
- **托管 Mac 门禁**（DEF-074，`.github/workflows/mac.yml`）：在 GitHub 托管的 Apple 芯片 Mac 上照开发机的方式跑本机完整门禁。本机模式可以分片，`--external-db` 表示数据库由外部提供；工作流把 `python3` 换成 macOS 自带的，与开发机相同；没有 Docker，生产容器 E2E 由 Linux CI 覆盖（需求方 2026-11-10 裁决）。细节见[测试资源生命周期](../testing/test-resource-lifecycle.md)的“GitHub 托管 Mac”一节。
- **测试资源工具**：会话保护读进程表的时限由 2 秒放宽到 10 秒，超时仍失败关闭，两次读取的间隔从上一次读完算起（需求方 2026-11-10 追认），判定同一进程只看进程号、启动时间与可执行文件，有效用户号不参与比较（托管 Mac 第 5 轮的误判之后，需求方 2026-11-11 决定）；台账读取按与解释器无关的嵌套层数上限（64 层）判 `invalid-json`；托管 Mac 的环境探测只在 GitHub 托管的 Mac 上执行。托管例外的精确分支改为 `refs/heads/m5-p8-final-closeout`（[ADR-026](../adr/ADR-026-M5阶段接续与集中验收.md) 的 P8 附录）。
- **E2E**：favicon 对照改用不挂路由的上下文，另加只在 macOS WebKit 上运行的能力限制对照；链接编辑等单元格编辑器打开再悬停，切后台上传等公式算完再切换，断言与时限不变；新增 DEF-081 的正式入口故事，生产容器也跑。
- **E2E（托管 Mac 第 5 轮之后，需求方 2026-11-11 决定）**：
  - 只读界面的右键菜单对照不再“等两帧只看一次”：只读时以 SDK 没有挂上右键菜单为准（测试构建的探针经登记的 `contextMenuHosts` 读右键菜单的登记，[ADR-010](../adr/ADR-010-编辑器适配层与内部API登记.md) 的 M5-P8 补充），能编辑时等菜单真的弹出。“搜索功能”面板与快速求和的对照同样改为等到确定的信号，页面自检同步（[ADR-015](../adr/ADR-015-查看者的只读加固.md) 的 M5-P8 补充）。
  - 图片读取失败的用例按 P2-S2 规格判定：浏览器每回到在线一次，最多多读一次；从没回到在线就一次也不许多读。另加断网再恢复的确定用例（`support/browser-online.ts` 记录回到在线的次数）。
  - 列表报告器在用例失败当时就打印报错（`printFailuresInline`），整轮中途被停也留得下报错。
- **第 6 轮之后**（需求方 2026-11-12、11-13、11-14 的决定）：
  - `handover-same-browser.spec.ts:69`（原 :48）只改测试：B 的页面提前开好，B 的输入挪到 A 核对之后，扣住的申请被页面取消即失败并写明原因，记下扣住时长。
  - 原六项 CI 的 Chrome、Edge 两片，在 `catalog-boundaries.spec.ts:231` 关闭时记录与关闭有关的浏览器协议消息：进程内接 Playwright 的协议日志，只留方法名、编号、时刻与目标类型，见《测试资源生命周期》。
  - `conflict.spec.ts` 的 `awaitLostLeaseHeartbeat` 改为每次拨 0.5 秒，续租请求已发出就不再拨；只改测试。
  - 产品：本机清理删退役 SDK 库的等待移到同源锁之外，登录页不再排在它后面（[ADR-020](../adr/ADR-020-本机发件箱.md) 的 M5-P8 补充）。
  - 测试资源工具：向本轮子进程组发信号改为共用的 `child_group.signal_child_group`。macOS 对只剩已退出、尚未回收进程的组报 EPERM，这时最多等 1 秒确认子进程已退出，仍在运行照旧失败关闭。
  - `image-runner.test.ts` 的测试子进程先写临时名、写完再改名，读的一方不会读到空文件；只改测试辅助文件。

**原生交互补验**：需求方在 Mac 前操作真实 Safari 与 Chrome 的剪贴板、一次性粘贴、Finder 拖放与 CSV 下载，结果见 [P2 原生待验登记](../v0.1/M5-表格能力与资源/handoffs/P2-原生环境待验登记.md)与 [P6 Mac 平台待验交接](../v0.1/M5-表格能力与资源/handoffs/P6-Mac平台待验交接.md)的 P8 一节。查出的一般来源分段合并（DEF-082）与图文混排里的图片（DEF-083），按需求方裁决作为已知限制登记。DEF-004 的表格部分还剩 Excel 及 Word、Pages 来源（没有可用应用），需求方 2026-11-10 决定记账到 M7 前裁决，DEF-004 不关闭；文字文档部分交 M6。

托管 Mac 第 8 轮（`e709c688`）的原件经独立接受，DEF-074 关闭（2026-11-15）；需求方同日裁决打标签前的剩余范围（DEF-057 改到 M7，新登记 DEF-085、DEF-086）。分支 CI、托管 Mac 门禁、合并、main 同 SHA CI 与标签以 [P8 交接单](../v0.1/M5-表格能力与资源/handoffs/P8-交接单.md)为准。不启动 M6。

## M5-P9 Codex 合并后评审修复（2026-11-16）

`v0.1-m5`（main `8cbe1ab5`）之后，需求方同意补做 P7、P8 的跨模型合并后评审。[Codex 的评审](../v0.1/M5-表格能力与资源/reviews/M5-P7P8-合并后评审-Codex.md)经[逐条核实](../v0.1/M5-表格能力与资源/reviews/P9-Codex评审核实.md)，确认的问题按 [P9 设计](../v0.1/M5-表格能力与资源/09-P9-Codex合并后评审修复.md)由唯一 M5-P9 分支修复；逐步的失败用例与验证见 [P9 实施记录](../v0.1/M5-表格能力与资源/reviews/P9-实施记录.md)。模块边界、正文格式、档案版本 `sheet@1` 与 SDK 1.0.1 不变。

**编辑器适配层**（[ADR-022](../adr/ADR-022-图片实例与SDK修复.md) 的 M5-P9 补充）

- **IMAGE 首参两侧的空白**（CX2）：写入规范 `normalizeImageFormula` 跳过首参两侧、透明括号内外的空白时，改用与固定 SDK 的 `trim` 相同的集合（`/^\s$/u`），不再只认 4 个 ASCII 空白。U+00A0、全角空格 U+3000、U+FEFF 等夹在这些位置时，本站绝对地址照样改写为相对地址，服务端照常登记引用。回归用真实解释器逐个码位核对两边一致。
- **SDK 缓存命中时补读**（CX3）：core 的 `ImageCacheMap` 命中时直接返回旧元素，只有未命中才读取。既有 core 补丁在命中时先调用实例 `IImageIoService` 的 `revisitImageSource`（每个缓存对象只取一次服务）；平台记下刷新时跳过的、SDK 仍持有却没有像素的来源，以及静默补读失败的来源，命中这些来源时补一次正常读取，失败照常报告、页头出现重试入口。其余命中只做一次集合判断；暂停、刷新与结束时清空记录。静默补读进行中被再次显示时，那一次读取转为在用：失败照常报告，不另读。补丁只改 ES 入口，摘要登记在 `patches/univer-images.json`。

**测试与门禁**

- **测试资源工具**（CX1、CX6，[测试资源生命周期](../testing/test-resource-lifecycle.md)）：已启动运行的 scratch 被外部删除、第一次收尾核验没通过而停在 cleanup-pending 的，之后的清扫在组与句柄核验通过后按中断收尾、退役短根，`requestedStatus` 保留第一次请求的结论；回收候选先校验删除前要用到的台账字段（`lifecycle.retirement_time`：时刻是有限数字、`version` 存在、进程组是空或正整数、回收记录是列表；发布列表另由 `published_names` 校验），不合格的这一条记 `collection-failed` 原样保留，其余候选照常回收；服务 scope 证明不是对象时，句柄核对按证明不符记不完整；台账与归档记录的顶层须是 JSON 对象，否则与读不出的同样处理（`archive.py` 同改）。
- **托管例外**：workflow_dispatch 的精确分支改为 `refs/heads/m5-p9-codex-fixes`（[ADR-026](../adr/ADR-026-M5阶段接续与集中验收.md) 的 P9 附录）；托管 Mac 本 Phase 不跑。
- **E2E 支撑与用例**：关闭阶段的协议过滤器以回复头的错误为准，错误回复的正文截断或缺 `message` 时记 `error-without-text`、诊断判为不完整（CX7）；`handover-same-browser.spec.ts` 的“回包乱序”用例从点击“编辑”起每一步都与“被扣住的申请被放弃”竞速，转发失败即写明原因失败（CX5）；`images.spec.ts` 新增单元格图片首读失败、清空、联网刷新之后撤销重新显示的故事（CX3）。原断言与时限不变。

**已知限制**（CX4，DEF-088）：读取授权按文档求并集。一张只经其他文档授权的图片，在那份文档撤权、而本文档权限不变时，服务端拒绝新的读取，已解码的像素在已打开的表格页与历史预览里保留到下一次重读图片或重新打开，与计划书 §6.4 一致。P2-S2 §5、P4-S3 的 P7 修订与 [ADR-023](../adr/ADR-023-资源回收与备份水位.md) 已对齐口径；M6 的共用编辑会话层加不下载图片字节的权限复核，三处一并覆盖。`conflict.spec.ts:49` 隐含的 5 秒上限补记到 DEF-086。（2026-12-27：这条限制已由 M6-P5 解除，见 ADR-023 的 M6-P5 补充。）

分支 CI、合并、main 同 SHA CI 与清理以 [P9 交接单](../v0.1/M5-表格能力与资源/handoffs/P9-交接单.md)为准。

## M6-P1 文字文档底座（2026-11-18～22）

依据 [P1 设计](../v0.1/M6-文字文档/01-P1-文字文档底座.md)；逐步的失败用例、变异核对与验证见 [P1 实施记录](../v0.1/M6-文字文档/reviews/P1-实施记录.md)。正文格式、`sheet@1` 与 SDK 1.0.1 不变；P1 的新建接口仍只收表格，文字文档的编辑器在 P2。

**契约与数据**
- `DOCUMENT_TYPES` 加 `doc`，`DOCUMENT_PROFILES` 加 `doc@1`，默认标题“未命名文字文档”。`CREATABLE_DOCUMENT_TYPES` 是可新建的类型，P1 只有表格。
- 响应里的类型字段对没见过的非空字符串宽容，解析为 `unknown`，不让整个响应作废；缺少、空串与非字符串仍是格式错误。服务端只产出严格的类型。
- 迁移 0040 按常量重建 `documents.type`、`documents.profile` 与 `document_checkpoints.document_type` 三条 CHECK，只做加法。

**服务端**（[ADR-011](../adr/ADR-011-文档内容与保存协议.md) 的 M6-P1 补充）
- 资源规则改为按资源声明的判别联合（`entries`、`empty`、`shaped`），sheet@1 的语义不变。
- doc@1 的快照规则：
  - 版式；
  - 页眉页脚与脚注尾注为空；
  - 表格之外的分节符至多一个、在末尾，表格以正文里的表格控制符为准；
  - 没有目录；
  - 链接资源、图片资源与正文交叉核对（`resource-mismatch`）。
- 图片地址与链接的规则作用于文字文档的正文；新的位置形状是段落与图片。
- 规范化与内容哈希按档案。表格的规范文字逐字节不变；doc@1 去掉 `settings.zoomRatio`。
- DEF-055 关闭：
  - 上传检查按上报的档案；
  - 保存在事务里核对上报的档案等于文档的档案，否则回 `CLIENT_OUTDATED`；
  - 另存为副本对照服务端的档案。

**前端：共用编辑会话层**（[ADR-027](../adr/ADR-027-共用编辑会话层与编辑器接口.md)）
- `features/document-editor` 是与类型无关的编辑器页编排，由表格编辑器原样搬来（`git mv`）。协议、日志、存储的字符串与 `#sheet-editor`、`data-editor-*` 选择器都不变。依赖方向见 §5。
- 按类型装配有四个层次：
  - 编辑模式：通用核心加一类文档的扩展对象；
  - 编辑器页：装配表，载入详情之后按类型、档案与格式版本选装配，选中时建页面扩展；
  - 页头：通用骨架加 7 个插槽，插槽由装配为每页建一次、在用到的那一刻读成员对象；
  - 启动：`startEditorPage(elements, kit)`。

  表格的实现在 `features/sheet-editor`。两类文档的成员放进同一张装配表、同一个页面不用 `as`，有类型回归用例核对；图片操作的状态是例外，P4 定。
- 页面上报的档案按类型注入（`clientFormatOf`）：申请编辑权、续租、请求编辑、草稿、打开自检与公式 Worker 的上报都用选中装配的档案。本机恢复的可读判定按档案的集合。
- 会话层的公开入口只放表格编辑器生产代码用到的名字，只有测试用到的在测试入口。
- 编辑器接口沿用表格原来的方法名（`settleFormulas` 等），改不改在 P2 有了两个实现之后定（ADR-027）。

**测试与门禁**
- #106 的 WebKit 自检前提按方案 A 只改测试：自检里“超过上限”一项不受间隔推迟影响，原断言与时限不变（[P9 调查](../v0.1/M5-表格能力与资源/reviews/P9-定时CI自检时序调查.md) §6）。
- 依赖漏洞例外：11-18 为 picomatch 的 GHSA-fc5q-39xc-vjpf 登记过一条。通告当天就撤回了，原六项 CI #110 的 audit 报例外用不上，S10 删除，现在没有漏洞例外。
- 托管例外与托管 Mac 改指本 Phase 的分支（[ADR-026](../adr/ADR-026-M5阶段接续与集中验收.md) 的 M6 附录）。

**审查**：两份同模型独立审查共 1 项重要、5 项一般，修复与处置见 [P1 审查报告](../v0.1/M6-文字文档/reviews/P1-审查报告.md)。分支 CI、合并与 main 同 SHA CI 以 [P1 交接单](../v0.1/M6-文字文档/handoffs/P1-交接单.md) 为准。

## M6-P2 文字文档编辑器与只读（2026-11-24～12-10）

依据 [P2 设计](../v0.1/M6-文字文档/02-P2-文字文档编辑器与只读.md)；逐步的失败用例、变异核对与验证见 [P2 实施记录](../v0.1/M6-文字文档/reviews/P2-实施记录.md)。P2 让文字文档能新建、编辑、保存、重开与阅读，对应 US-M6-01、02、03、08、12，以及 US-M6-13 的页面部分（服务端部分 P1 已完成）；doc@1 在本 Phase 定稿。SDK 仍是 1.0.1，docs-ui 的补丁另加一处（UR-044）。表格的行为与既有用例照旧，表格编辑器页的首屏多约 6.2 KiB，按需求方的决定接受。中文输入、查找替换与表格的验收（P3），图片、链接与粘贴清洗（P4），其他页面的类型显示与历史预览（P5），2 万字样本的性能与能力验收（P6）不在本 Phase；用得到的入口先隐藏并守卫。

**编辑器与档案（S2、S3，[S3 spec](../v0.1/M6-文字文档/specs/P2-S3-文字文档编辑器.md)）**
- 补装四个包：`@univerjs/docs-drawing-ui`、`docs-find-replace`、`docs-hyper-link`、`docs-hyper-link-ui`，与其余 `@univerjs/*` 同为 1.0.1。`@univerjs/protocol` 改为 web 的直接依赖（编辑器身份用它的 `UnitAction`）。
- 文字文档编辑器 `editor/doc-editor.ts` 照表格编辑器的写法：一页一份文档，能不能编辑在创建时决定，阅读与编辑之间一律重建。
  - 创建的顺序：解析快照（`document-snapshot.ts`）→ 加载时的规范（S6）→ 资源守卫与 Univer → 本实例的图片服务与插件 → 创建文档之前装上守卫与各个监听 → `createDocument` → 打开自检，等渲染完成（至多 20 秒）。
  - 任何一步失败都按相反的顺序销毁，报 `DocEditorLoadError`，页面显示“编辑器加载失败”。
- 接口对齐会话层：方法名照旧（ADR-027 §4），表格专属的成员（单元格编辑、公式收齐）按固定值回答。面板的防抖与表格共用：SDK 右侧侧栏展开时的输入算作还没写进文档，退出编辑、失去编辑权与按保存之前等它写进去。文字文档里攒着再写的是段落设置的行距（16 毫秒），侧栏按其中最长的 300 毫秒等，那是表格图片侧栏的变换面板（合并前评审 CX2，ADR-010、ADR-027 的 2026-12-10 补充）。捕获是 `document.save()` 的 JSON；只计数的变更计数在 `change-tracking/change-counter.ts`。
- 两类共用的部件按单元类型拆开：
  - 资源守卫按 hook 所属的单元类型筛选；
  - 编辑器身份改取 `@univerjs/protocol` 的 `UnitAction`，不经表格的权限点。授权服务照样替换：SDK 本地的授权服务注册的资源 `SHEET_AuthzIoMockService_PLUGIN` 也作用于文字文档，不替换就多出一项不在 doc@1 白名单里的资源；
  - 创建 Univer、容器上的打开方式与就绪时限挪到 `editor-instance.ts`。
- 内部 API 加两个不连带表格的出口 `common.ts`、`common-ui.ts`（[ADR-010](../adr/ADR-010-编辑器适配层与内部API登记.md) 的 M6-P2 补充）。`tools/src/lint/doc-editor-closure.test.ts` 核对文字文档编辑器静态引用到的模块里没有表格、公式与 rpc 的包。
- 图片只经平台的图片服务读取，用页面交来的读取许可；插入在 P4。
- 测试构建的探针挂在 `window.__nerveDocProbe`，与表格的探针分开（同名而类型不同时两份 tsconfig 都报错）；命令日志两个探针共用。

**按类型装配与懒加载（S4，[S4 spec](../v0.1/M6-文字文档/specs/P2-S4-按类型装配与懒加载.md)，ADR-027 的 S4 补充）**
- 装配表的一项是档案加 `load()`。详情一到，就按类型、档案与格式版本选装配，开始引入那一类的分块，与读内容并行；内容请求先失败时不再引入（S11 审查 B M-2）。分块没引入成时，页面显示“编辑器加载失败，请刷新页面重试”并上报；页面开始离开之后的不报。
- 编辑器页的组合处 `entries/editor/editor-kit.ts` 用会话层的 `mergeEditorPageKits` 把两类的 kit 合成一份：装配表取并集，同一类型出现两次就抛错；加载失败的判别取或。`OPENABLE_DOCUMENT_TYPES` 加上 `doc`。新建表格页只带表格的 kit。
- 编辑器适配层按类型有三个公开入口：表格的 `index.ts`、文字文档的 `doc.ts`、只转出两类加载失败的 `load-errors.ts`。两类的轻 kit 对适配层只值引用 `load-errors.ts`，编辑器页入口的静态闭包里没有任何 `@univerjs/` 的包（静态走法的测试核对）。
- 新增功能目录 `features/doc-editor/`；快照被拒的说明 `snapshot-problem.ts` 从表格挪进会话层，两类共用。
- 说法按类型：页头插槽加第 8 处 `wording`，表格的说法与 M6 之前逐字相同；知道类型之前就出现的三条改为中性的“文档”（正在打开文档…、这份文档的格式比当前页面新…、文档加载失败：…）。
- 编辑器的容器由 `#sheet-editor` 改名为 `#document-editor`，`data-editor-*` 不变。
- 预算见 §4。表格编辑器页的首屏由 2161.9 KiB 增至 2168.1 KiB，多出的约 6.2 KiB 是两类共用的 Univer 块与表格块之间的引用列表，超过设计写的 1 KiB。需求方 11-28 决定接受，以打开耗时为准；实测不慢，冷、热的首屏到渲染完成分别 −2.0%、−5.7%。

**守卫、只读与阅读模式（S5，[S5 spec](../v0.1/M6-文字文档/specs/P2-S5-守卫只读与阅读模式.md)）**
- 隐藏菜单（`profile/doc-ui-config.ts`），编辑与阅读都隐藏：
  - M0 的 30 项，以及 1.0.1 的 3 个右键子菜单父项；
  - 后面 Phase 才开放的 7 项另列一张表，写明开放的 Phase：图片、链接在 P4，表格在 P3；
  - 父菜单隐藏之后子项仍搜得到（UR-019），所以子项一并列进清单，再加命令守卫。
- 入口守卫（`profile/doc-entry-guards.ts`）是第一个执行前订阅者，与表格档案的守卫分开：
  - M0 的 15 个命令取消，说“文字文档暂不支持这项功能。”；
  - 过渡期的 7 个命令取消，说“这项功能将在后续版本开放。”；
  - 阅读时两张表一律说只读的说法。
- 富文本粘贴在 P2 只收纯文本（docs-ui 的剪贴板钩子，经 `common-ui.ts` 登记）：去掉样式、链接、图片、表格与分节，保留分段；图片文件不收；粘贴选项保留，切换方式时照样经过钩子。已知限制：只粘贴图片文件时 SDK 仍插入一个空段落。P4 换成粘贴清洗。
- 只读：整份文档设为只读、mutation 防火墙、撤销重做的拦截，提示是只读的说法、不说“保护”。做法、与表格的异同和测试覆盖见 [ADR-015](../adr/ADR-015-查看者的只读加固.md) 的 M6-P2 补充。
- 视图状态（`editor/doc-view-state.ts`，选区与视口经 `internal-api/doc-view.ts`）：正文里的主选区与主视口的滚动位置。
  - 重建之后等主视口排好再恢复（至多 300 帧）；还没到目标时逐帧跟上，到了、用户接手或等满 180 帧时停。
  - 选区不在现在的正文里就停在文首，滚动照样恢复；不让重建失败。
  - 约三十页的长文档同样恢复（S11 补的回归：doc@1 不注册排版 Worker，SDK 建好文档就同步排完全文）。
- 取出视图状态的时机（需求方 12-02 选方案 A）：共用会话层在开始切换的那一刻（挂交互屏障、改页头之前），由当前编辑器的槽位留住，重建时用这一份，没走到重建就作废。
  - 原来在重建时才取：WebKit 上页头先变，旧画布变高把滚动夹小，少恢复 24 像素。
  - 表格随之一样。例外（S11 审查 B M-1，需求方 12-04 定）：留住时表格的单元格还开着、取下之前已经提交的，取提交之后的视图，表格回到 M6 之前的结果。
- E2E：`read-only.spec.ts`（US-M6-12）与 `guards.spec.ts`（US-M6-13 的页面部分）。测试数据直接写库（`support/database.ts` 按类型参数化），样本是 M0 经 SDK 保存的原件。

**加载时的规范与写回（S6，[S6 spec](../v0.1/M6-文字文档/specs/P2-S6-加载时规范与写回.md)）**
- `editor/doc-normalize.ts` 在建文档之前用纯函数把快照规范成 doc@1 收的样子：
  - 版式改为 MODERN；
  - 页眉页脚清空；
  - 多余的分节符经 SDK 删字的同一个函数（`updateAttributeByDelete`，经 internal-api 的窄封装）删去，各类下标随之改写。
  - 随页眉页脚、多余的分节符一起删掉的链接区间，从链接资源里删去对应的条目（合并前评审 CX3：否则打开自检把预期的删除当成资源被清空或对不上）；别的链接与资源照旧不动。
- 规范不经命令、不进撤销栈，阅读与编辑显示的都是规范后的内容。这偏离了总设计“以命令执行”的写法，理由见 S6 spec §2：与服务端规则同源、能逐条单元测试，阅读时也显示规范后的内容。
- 分节符的归类与服务端共用 contracts 的 `doc-sections.ts`；S9 收紧判定时两边一起变（DEF-089）。
- 写回：编辑时规范改动了内容，变更计数从 1 起，随第一次捕获保存；阅读时只显示、不保存。
- 脚注尾注、目录块，以及规范没有删到的链接与资源，不在这里规范：保存时服务端拒收，页面说出违反的规则与段落。快照的基本核对另要求正文里的几个列表在时都是数组（S11 审查 A M-3）。
- E2E `normalize.spec.ts`，US-M6-13 改为 active。

**新建与列表（S7）**
- 契约的 `CREATABLE_DOCUMENT_TYPES` 加上 `doc`。新建用的模板 `packages/contracts/src/documents/doc-template.ts`，是按生产档案“打开 → 保存”收敛的空白文字文档，由 `update:doc-template` 生成。幂等摘要带类型：同一个 requestId 换了类型就是 `REQUEST_ID_CONFLICT`。
- 平台上是两个并列的按钮（`features/documents/new-document-buttons.tsx`），共用一次新建：进行中与建好离开之前整组不可用；requestId 的账本按类型分开。没有做“新建”菜单：共用界面没有菜单组件，弹出层放不进平台首屏。
- 列表与搜索结果的图标按类型（`shared/ui/document-type-icon.tsx`），搜索结果另写类型名称；“与我共享”的类型文字在 P5。
- 平台首屏 179.75 KiB、3 个文件。E2E `create.spec.ts` 与模板回归 `template.spec.ts`（US-M6-01），容器 E2E 也跑。

**能力用例（S8）**
- `format.spec.ts`（US-M6-02）：段落样式、文字格式、对齐、段落设置、格式刷与清除格式，都从界面入口做，每一步核对写进文档的值与撤销重做，保存之后重新打开一致。
- `lists.spec.ts`（US-M6-03）：有序、无序与任务列表，Tab 与 Shift+Tab 改级别。
- `outline.spec.ts`（US-M6-08）：大纲列出标题与一到五级标题，副标题不列（设计原写法已订正）；阅读与只读时也能用，全程不改文档。
  - 大纲按 SDK 设标题时写下的 6 位随机 headingId 跳转。
  - SDK 的粘贴选项会去掉 headingId，P4 的粘贴清洗要保证标题都带它。
- SDK 的行为：段落设置侧栏在撤销、重做之后约 0.3 秒整个重建，之前点开的下拉随之关掉，再点一次即可。用例以重做之后的那次重建为界再点（S11 审查 D M-1）。

**doc@1 定稿（S9，[ADR-028](../adr/ADR-028-文字文档档案与平台策略.md)）**
- 插件按组注册：core、drawing、hyperlink、find-replace（`editor/profile/doc-profile.ts`）。影响数据的配置只有默认配置，`toc: true` 只开大纲；版式 MODERN 由加载时的规范保证。从此增删插件、改影响数据的配置、升级 SDK 都按数据格式变更处理：先跑回归，再发 `doc@2`。
- 排版在主线程，不注册排版 Worker（DEF-007 关闭）：1.0.1 上 Worker 模式的表格 Tab 错格在三个浏览器都复现，插桩证实了根因；平台侧扣住 Tab 的排队在大文档上不可靠。
- 分节符按控制符的完整结构判定（DEF-089 关闭）：contracts 的 `doc-sections.ts`，服务端的快照规则与加载时的规范共用。M6-P1 一节的判定只核对表格区间的两端，由它取代；M0 的 30 份样本照旧不误拒。
- `noteSettings` 的几段正文不显示，规则不变（DEF-090 关闭），由 `note-settings.spec.ts` 长期锁定。
- 回归（A02）：M0 v03 的 7 份文字文档样本，以收敛的形态（`tests/e2e/support/doc-roundtrip/`，`update:doc-samples` 生成）保存重开，逐字节相同。三个浏览器的 E2E 与生产镜像的容器 E2E 都跑。
- 档案完整性（A17）：测试构建的档案故障开关改为按交来的档案取插件组，文字文档编辑器也用；插件不全时只能阅读并上报。

**页面自检与真实 Safari（S10，[S10 spec](../v0.1/M6-文字文档/specs/P2-S10-文字文档页面自检与真实Safari首跑.md)）**
- 测试构建的页面自检按地址里的场景认领：表格的 kit 认领原来的全部场景，文字文档的 kit 认领自己的四个；两份都认领同一个场景时抛错，都不认领时照常载入并上报。挂接里与类型无关的部分在会话层的 `testing/selftest-page.ts`。
- 四个场景在 `editor/testing/doc-selftest.ts`：
  - `doc-read-only`：查看者打开即阅读，8 个入口与撤销重做都改不了，服务器上没有保存；
  - `doc-format`：各入口设五项格式、逐项撤销重做、保存；
  - `doc-enter-exit`：进入编辑打字、退出时保存，回到阅读之后改不了；
  - `doc-composition`：组字进行中不捕获，选定之后过了静默才捕获、上传。
- Playwright 里的校准是 `specs/doc-editor/selftest.spec.ts`，钉住每个场景通过时的检查项名单（19、10、21、3 项，S11 审查 C M-3）；自动保存暂停与照常两种打开状态都通过。
- `safari:selftest --steps` 可选这四步。新增 `safari:probe`：探测一台 Mac 能不能跑真实 Safari 的页面自检，不能跑是事实、不算失败。托管 Mac 的 safari job 先探测、能跑才跑，首跑结果见交接单（DEF-008）。

**测试与门禁**
- 第一步的测试加固（只改测试或测试的调度，断言、阈值与时限不变，[ADR-026](../adr/ADR-026-M5阶段接续与集中验收.md) 的 M6 附录）：
  - DEF-091：登录耗时的集成测试单独成组（Vitest 项目 `integration-timing`，排在容量组之后，[ADR-007](../adr/ADR-007-会话CSRF与登录限流.md) 的 M6-P2 补充），已按分支 CI 的证据关闭；
  - DEF-092：图片读取失败的用例先等“重新加载图片”可用再撤故障，经得起浏览器真实断网又恢复，已关闭；
  - DEF-093：macOS WebKit 归档 OPFS 时打开页面限时 30 秒，超时照样失败，报错写明服务端是否回应，已关闭；
  - DEF-094（main 定时 CI #112）：崩溃用例打开探针页的导航限时 30 秒，超时照样失败、不重试，报错写明服务端是否回应、浏览器里文档请求的经过、主框架地址与页面数；等下一轮分支 CI 全部通过再关。
- 分支 CI 查出的几处，只改测试（断言不变）：
  - `cleanup-late.spec.ts`：按需引入编辑器之后探针页不再求值 SDK，改为照 SDK 的写法打开并占住 `UniverLocalStorage`；
  - 文字文档只读用例的重做改按跨平台的 Ctrl/Cmd+Y；
  - `catalog-mirror.spec.ts` 收尾时等在途的路由处理函数结束；
  - `team-spaces.spec.ts` 点“新建表格”之后先等进入编辑，再核对地址。
- 依赖：
  - react-router 由 8.4.0 升到 8.5.3（两条高危通告），平台首屏 179.75 → 181.12 KiB，预算放到 182 KiB（需求方 12-03 决定，[ADR-008](../adr/ADR-008-平台前端的基础与界面组件库.md)）；
  - libimagequant 的上游改指了标签，生产镜像改用仓库里已审的原件：清单只加 `vendoredPath`，原 URL、字节数与摘要不变（[ADR-021](../adr/ADR-021-图片处理与资源边界.md) 的 M6-P2 补充）。
- SDK 补丁：docs-ui 加 UR-044（需求方 12-02 决定）。Chromium 上进入、退出编辑之后正文空白约 1 秒：重算正文位置的控制器在渲染完成时才登记，错过了挂画布那次尺寸通知。补丁让它开始订阅时补算一次，按补丁流程登记（ADR-010）。
- 门禁：
  - `budgets` 加入口之后按需引入的页面（§4）；
  - `artifacts` 的测试专用来源加上文字文档的自检挂接与会话层的 `testing/`，按分块名兜底加上 `doc-probe`、`command-log`、`doc-selftest`、`doc-read-only-entries`，禁用关键字加 `__nerveDocProbe`。
- 测试资源工具（`run.py`，[测试资源规范](../testing/test-resource-lifecycle.md)）：
  - 只在 macOS 上把 lsof 里的 fileport（`fp.`）认作合法描述符，类型与文件名照常核对（需求方 12-04 决定，当时是 M5-P6 S5 规则的唯一例外；M6-P3 S9 又加了编号 10000 以上的写法，见“M6-P3 中文输入与编辑体验”一节）；
  - FD 为 `err` 的记录一律判为核对不完整（S11）。
- 托管例外与托管 Mac 改指本 Phase 的分支（ADR-026 的 M6 附录）。
- 托管 Mac 的 WebKit 拆两片（S11，需求方 12-05 决定）。托管 Mac 上连续起约一千个 WebKit 浏览器之后，各种操作一次停十几秒，一片跑不完。拆法：
  - 浏览器项目按 Playwright 的分片各跑一半（`E2E_PART=browsers:<片>/2`）；
  - 崩溃项目排在两片都通过之后（`E2E_PART=after-browsers`，工作流的 `needs`）；
  - 跑 WebKit 的 job 另每 5 分钟按进程名记一次系统进程的个数与内存（`ci_mac_processes.py`，只记内核记的进程名；只作观测，出错不挡检查）。
  - 几片合起来恰好是原来的一片，由 Playwright 的实际列举核对。用例、断言与时限不变（[测试资源规范](../testing/test-resource-lifecycle.md)的“GitHub 托管 Mac”）。

**审查**：四位同模型独立审查（分片 A～D）没有 Critical、Important；Minor 12 条（其中 1 条为推测），另有不计数的推测 1 条。修复与处置见 [P2 审查报告](../v0.1/M6-文字文档/reviews/P2-审查报告.md)。合并之前的 Codex 评审（GPT-6）阻断 0、重要 2、一般 1，三条都已修复并经同模型独立复验，见 [Codex 评审](../v0.1/M6-文字文档/reviews/P2-合并前评审-Codex.md)。分支 CI、合并与 main 同 SHA CI 以 [P2 交接单](../v0.1/M6-文字文档/handoffs/P2-交接单.md) 为准。

## M6-P3 中文输入与编辑体验（2026-12-11～26）

依据 [P3 设计](../v0.1/M6-文字文档/03-P3-中文输入与编辑体验.md)；逐步的失败用例、变异核对与验证见 [P3 实施记录](../v0.1/M6-文字文档/reviews/P3-实施记录.md)。P3 让文字文档里的中文输入与 `/` 可靠，开放表格，并验收查找替换与附加能力，对应 US-M6-09、US-M6-10、US-M6-07 与 US-M6-04 的表格部分。SDK 仍是 1.0.1：补丁新加 9 处（UR-045～UR-053），design 与 find-replace 两个包第一次打补丁。表格编辑器页装上同一个输入法归一（DEF-097、DEF-098）；面板编辑框撤销之后的焦点（DEF-099）由补丁修正。图片、链接与粘贴（P4）不在本 Phase。

**输入策略的位置（[P3 设计](../v0.1/M6-文字文档/03-P3-中文输入与编辑体验.md) §3.2）**
- 都在编辑器适配层，只在编辑时装，随编辑器销毁；不引用 React，页面不知道它们。
- 窗口捕获阶段的一组监听，必须在建 Univer 之前装上：SDK 的快捷键服务一构造就在同一阶段挂 keydown，同一阶段按注册的先后执行（S3 可行性核对查清）。菜单的按键与归一的补发都要排在它前面。
- 每个监听接住异常并上报，原事件照常放行；归一出错时把拦下的组字结束原样补发，退回 SDK 的默认行为。日志与上报都不带输入的内容。
- 执行命令一律经 Facade 的 `executeCommand` 按 id，入口守卫与只读防火墙照常看得到。

**输入法事件归一（S2，[S2 spec](../v0.1/M6-文字文档/specs/P3-S2-输入法事件归一与按键判定.md)，US-M6-10）**
- SDK 1.0.1 的缺陷（UR-012）：组字按 WebKit 的顺序提交（真实 Safari，DEF-013 已证实）时，撤销按拼音的长度多删、重做插回拼音。
- 归一（`ime/ime-normalize.ts`）：这份文档的隐藏输入框上，文字与最后一次 update 不同的 compositionend 拦下；当即补发携带最终文字的 compositionupdate，一个宏任务之后补发文字相同的 compositionend。待发期间来了按键、输入、指针、失焦、粘贴、隐藏页面等事件，先同步补发再放行。前提是 SDK 记下组字的文字只经过微任务，按 1.0.1 的代码核对成立。
- 没选词就走开（DEF-168，M6-P6）。窗口失焦时，归一先扣下 `blur`，等 SDK 收完组字结束再补。结束前就回来的，`blur` 与 `focus` 都不告诉 SDK。若键盘焦点真的移走，归一先撤掉选区，必要时补发组字结束。点页面别处后丢字只在没有真实输入法的系统 WebKit 小程序里看到，用户在 Safari 点正文别处后输入正常。带背景色的组字可能在恢复光标时才结束。撤回期间一直拦下浏览器给出的结束，防止 SDK 重复撤回。焦点移走时，趁新输入框还没接手就结束原有组字（DEF-170）。
- “退出编辑”“交出”带标记（`shared/lib/leave-editing.ts`）。仅当网页收到按下事件时仍在组字，才阻止焦点移走。浏览器或输入法已提交的字母照常保存。空闲释放、交接、被接管时只撤回仍在组的字（DEF-107）。
- 按键判定（`shared/lib/ime-key.ts`，平台的弹窗也用）：keyCode 229 或 `isComposing` 的按键已由输入法处理，不当普通按键。Safari 中文标点状态下先给 beforeinput、再补发 keyCode 229 的 keydown，`/` 只插一次。
- DEF-013 的五份真实记录（Safari 27.0.1、Chrome 156）复制进 `testing/def013-records/`，由 `ime-records.ts` 转换并按两种节奏回放；单元测试与三个浏览器的 E2E（`specs/doc-editor/ime.spec.ts`）核对。组字进行中照旧不捕获（M3-P4 的组合观察只看到补发的结束）。
- 表格编辑器页（DEF-097，需求方 12-11 定；S12 扩到全部编辑框，DEF-098）：`sheet-input-policy.ts` 用同一个归一，认页面上全部 docs-ui 编辑框的隐藏输入框（单元格编辑器、编辑栏、面板里的公式框与范围选择框等），别的元素原样放行。E2E `specs/editor/ime.spec.ts`。
- 对照用例：测试构建里地址带 `inputPolicy=off` 时不装策略，E2E 据此锁定 SDK 1.0.1 的缺陷仍在，上游修好时报出。

**`/` 不吞字与平台菜单（S3，[S3 spec](../v0.1/M6-文字文档/specs/P3-S3-斜杠不吞字与平台菜单.md)，US-M6-09）**
- SDK 1.0.1 的 `/` 菜单在任何位置拦下 `/` 并抢走焦点（UR-011）。平台接管各条路径的 `/`：keydown、可以取消的 beforeinput、没有可以取消的 beforeinput 时的 input（拦下并清空隐藏输入框）、组字里的 `/`（输入框里恰为 `/` 的 update 不交给 SDK；提交的恰为 `/` 时让 SDK 撤回组字，由平台插入）。
- 插入经公开命令 `doc.command.insert-special-character`，样式与所在链接同键入；选区不折叠时以 `/` 提交组字，照键入换掉整个选区（`replace-selection.ts`，S3 审查 M-1）。
- 只在表格之外的空段落里打开平台的菜单（`slash-menu.ts`）：十项（标题 1～5、三种列表、分割线、插入表格），锚在光标旁边，放不下时上移；焦点留在隐藏输入框，读屏属性挂在输入框上。↑↓、回车、Esc 由菜单处理，别的键关上菜单后照常输入；鼠标移入换当前项、点击执行，点菜单之外关上。
- 选一项：核对 `/` 还在光标前，先经 `doc.command.delete-left` 删去，再执行这一项的命令。删去与这一项总在同一步撤销；键入之后不到 300 毫秒就选的，连 `/` 也在这一步（SDK 的防抖合成）。
- 两类编辑器的输入策略都提前到建 Univer 之前（S3 第 3 批）。

**交互屏障的先后与收尾输入（S10，[S10 spec](../v0.1/M6-文字文档/specs/P3-S10-交互屏障的先后与收尾输入.md)，需求方 12-12 定）**
- 屏障在页面载入时注册一次、之后只切开关，总排在 SDK 的快捷键与输入策略之前：退出编辑、失去编辑权期间，平台接管的 `/`、菜单的按键与 SDK 的快捷键都改不了正文（S3 审查 I-1）。
- 编辑模式开始切换、挂屏障之前，先经编辑器接口的 `settleInput` 让编辑器收尾输入：补发待发的组字结束、关上 `/` 菜单（[ADR-027](../adr/ADR-027-共用编辑会话层与编辑器接口.md) 的 M6-P3 S10 补充）。剩下的两条边界都是既有行为，见 S10 spec §2.4；M6-P5 S6、S8 起，两类编辑器都在这时撤回还没选定的组字，两条边界都没有了（DEF-107）。
- SDK 的 `/` 菜单开没开，E2E 按 SDK 发出的请求数判定（`slashMenuRequest$`），不看几帧之后菜单在不在。

**表格（S4，[S4 spec](../v0.1/M6-文字文档/specs/P3-S4-表格的位置判定与守卫.md)，US-M6-04 的表格部分）**
- 位置判定（`doc-structure.ts`，纯函数）：是否空段落、是否在表格的内部（表格开始多于表格结束），读正文经 Facade 的 `getBody()`。
- 表格守卫（`profile/doc-table-guards.ts`，只在编辑时装，紧接着入口守卫）：执行前取消并说明。
  - 嵌套表格：说明“表格里不能再插入表格。”。
  - 单元格里的图片：移动内联图片进单元格、拖动浮动图片使锚点落进单元格、锚点在单元格里时改为内联；段落拖动（`doc.command.move-block`）把表格或图片移进单元格同样取消。
  - 插入位置（段落菜单设下的，没有时取光标）紧挨在图片前面时 SDK 静默不建表格，同样取消并说明。
  - 判定是纯函数，只判主正文。建表格看段落菜单设下的插入位置，没有时看选区；图片与段落拖动看命令参数里的位置。插入位置经新的内部 API `peekDocInsertPosition`（取走之后原样放回）读，守卫取消建表格时用 `clearDocInsertPosition` 清掉（[ADR-010](../adr/ADR-010-编辑器适配层与内部API登记.md) 的 M6-P3 S4 补充）。
  - 取消图片的移动之后，请 SDK 只重画图片（不改文档、不进撤销栈）。
- 补丁（需求方 12-14、12-17、12-18 定）：
  - docs-ui：“表格”按钮订阅时先按当前选区算一次禁用（UR-046）；插入表格的对话框打开时取走插入位置、确定时交还、取消时丢掉（UR-047）；对话框打开之前把焦点放回文档（UR-049）；表格上面那一段的末尾按 Delete 什么也不做（UR-051）；
  - design：对话框关上、焦点落空时还给打开之前的元素（UR-048）。这是 SDK 共用的组件，表格编辑器的对话框与确认框随之改变，加跑了表格那边用到对话框的 E2E；
  - drawing-ui：浮动工具栏的环绕方式等命令执行成功才按文档更新显示（UR-050，[ADR-022](../adr/ADR-022-图片实例与SDK修复.md) 的 M6-P3 S4 补充）。
- 开放表格：删去过渡期的 3 项隐藏与 2 个守卫，只读入口清单、守卫与只读的 E2E、自检随之同步（[ADR-015](../adr/ADR-015-查看者的只读加固.md)、[ADR-028](../adr/ADR-028-文字文档档案与平台策略.md) 的 M6-P3 S4 补充）。只改界面的配置与守卫，不是档案变更；服务端不拒嵌套表格与单元格里的图片。
- 往返回归加一份单元格里有文字与格式的样本 `doc-table-text`（只加测试数据，M0 的 7 份不变）。UR-018 在单元格里事先没有图片的样本上（一张内联、一张浮动）在 1.0.1 上重跑，结论成立。
- 浮动工具栏的提示框盖住下拉第一项、下拉关上之后焦点落在 body 等 SDK 行为登记为 DEF-100，P4 S7 已由补丁改对（UR-064）。

**面板编辑框撤销之后的焦点（S11～S13，DEF-098、DEF-099）**
- S11 核对：表格面板里的公式框按 WebKit 的顺序组字之后撤销同样多删（DEF-098），需求方 12-12 定在 P3 修，由 S12 让表格编辑器页的归一认全部编辑框。
- S12 的诊断查出 DEF-099：范围选择框里撤销之后，键盘焦点回到表格，接着键入的字写进选中的单元格，重做也没有效果；SDK 1.0.1 的行为，与输入法无关。需求方 12-13 定给 docs-ui 打补丁：面板编辑框撤销、重做之后焦点留在框里（UR-045，[S13 spec](../v0.1/M6-文字文档/specs/P3-S13-面板编辑框撤销之后的焦点.md)，ADR-010 的 M6-P3 S13 补充）。E2E `specs/editor/panel-editor-undo.spec.ts`。

**查找替换与附加能力（S5、S6）**
- 查找替换（US-M6-07）：`specs/doc-editor/find-replace.spec.ts` 4 条。补丁两处（需求方 12-18、12-19 定，ADR-010 的 M6-P3 S5 补充）：
  - ui：功能区按项本身判断隐藏（UR-052）。原来按键拿掉隐藏的项，表格专用的“查找替换”隐藏时连带拿掉文字文档“开始”里同键的一项；
  - find-replace：展开“替换”或“高级查找”之后，按焦点所在的元素本身判断查找框有没有焦点（UR-053）。原来回车一直不跳到下一处，表格同样。
- 附加能力（设计 §3.8）：分割线、符号与表情、段落把手，`specs/doc-editor/extras.spec.ts` 3 条在三个浏览器都通过，不需要隐藏。

**页面自检（S7）**
- 文字文档的场景加 `doc-slash`，9 项：
  - 进入编辑；
  - 空段落里 `/` 的键入与 beforeinput 两条路、Esc 关菜单、选“标题1”、选“插入表格”并确定；
  - 表格的第一格里与非空段落里（Safari 中文标点的序列）键入 `/` 只进一次、两种菜单都不开；
  - 按保存，核对服务器上存下的内容。
- `doc-composition` 加组字之后的撤销重做。
- 校准在三个浏览器、两种自动保存状态下通过；托管 Mac 的 safari job 跑文字文档的全部五步。

**测试与依赖**
- 第一步（S1）：DEF-096 只改测试，断言与时限不变。点需要联网的控件经共用助手 `support/connection-click.ts`：点下去之后立即看一眼，没开始、页面上又有连接不可用的说明，才认作离线时被忽略，等恢复在线、控件可用之后再点。托管例外与托管 Mac 改指本 Phase 的分支（[ADR-026](../adr/ADR-026-M5阶段接续与集中验收.md) 的 M6 附录）。
- vite 由 8.3.3 升到 8.3.8（rolldown 随之 1.2.14 → 1.2.19）：分支 CI #125 的依赖审计拦下 GHSA-p4f5-76q4-ffq7，需求方 12-19 决定；首屏体积相差不到 0.2 KiB。
- pnpm 由 12.6.0 升到 12.10.1，parse5 由 8.0.1 升到 8.1.1：依赖审计的两条新通告（12-24，[ADR-002](../adr/ADR-002-工具链与依赖的版本基线.md)）。parse5 只有门禁工具与测试用，不进产品。
- 测试资源工具（[测试资源规范](../testing/test-resource-lifecycle.md)）：只在 macOS 上把 lsof 对编号 10000 以上描述符的写法（`*` 加末三位）认作合法描述符，规则同 `fp.`（需求方 12-24 决定）。Docker Desktop 的虚拟机挂着别的项目的目录、开着两万多个文件时，全机核对会遇到。核对时同一个目录只解析一次（`PathResolver`，12-25），判断不变：别的项目常年开着几万个文件，逐个从头解析会超过工具自己的时限；看完再核对一遍这些目录，这期间改指别处的重新解析（M6-P6）。
- **构建不再产生模块预加载**（需求方 12-24 决定，所有页面都受影响；[ADR-008](../adr/ADR-008-平台前端的基础与界面组件库.md) 的“构建”）：WebKit 的缺陷（UR-054，正式版 Safari 还没有修复），预加载失败的模块之后在同一个标签页里一直加载不出来，首次打开时网络闪断一下就整页空白。代价只在浏览器缓存为空时：打开文档在局域网上慢 0.01～0.03 秒，往返 50 毫秒的网络上慢约 0.3 秒。回归 `specs/foundation/first-load-blip.spec.ts` 经中继（`support/blip-relay.ts`）真的掐断连接；恢复的条件见 DEF-101。
- **托管 Mac 固定网络地址**（需求方 12-25 决定；`tools/test-resources/ci_mac_network.py`，[测试资源规范](../testing/test-resource-lifecycle.md)）：虚拟机的地址租约只有一小时，到期时网络真的断开两三秒，正好在做联网操作的用例就失败，四轮各撞上一条。每个 job 开头把地址原样固定住，收尾从系统日志核对没有断过。
- 崩溃用例随上游订正（UR-034）：Chromium 从 159.0.8154.112 起关掉 LevelDB 的日志复用，崩溃之后删库的缺陷不再出现，OPFS 的冗余保留。核对恢复的 3 条改用删库的接口造出“库没了”；`crash/indexeddb-log.spec.ts` 按日志结尾的状态，新旧两种内核各核对各的。
- 崩溃工具以 SIGKILL 结束 Chrome 之后，删掉它启动时给程序包做的克隆（`support/chrome-clones.ts`，macOS）；认不准是自己的就留着。

**审查（S9，[审查报告](../v0.1/M6-文字文档/reviews/P3-审查报告.md)）**
- 四位同模型只读审查员分四片（输入法归一与表格编辑器页；`/` 与交互屏障；表格、守卫与全部补丁；查找替换、附加能力、页面自检与测试设施），另一位复验者复查修复：没有 Critical、Important，计数的一般 18 条，17 条已修。R8（drawing-ui 补丁首行注释没跟上 UR-050）留到下次改这个补丁时（多半在 P4）。
- 改了产品代码的两处：表格守卫请 SDK 重画图片失败时交给 `reportError`，不再吞掉（R5）；紧挨图片时取消插入表格的说明改为“紧挨在图片前面的位置不能插入表格。”，判定不变（R7）。其余是测试的加强（两处断言不再恒真、自检打完第一个字就核对菜单关上、表格一侧补 UR-053 的正向用例）与文字订正。
- 第二轮分支 CI 失败的处置，在推送第三轮之前另经一位同模型审查员复核：阻断 0、重要 1（推测）、一般 3，都已处理。
- 第三轮分支 CI（#128，`24e98d95`）的原六项全部通过。之后只改了页面自检（点页头的按钮之前等它能按）与测试工具，都另经同模型只读审查或三个浏览器的校准；需求方 12-25 定先本机、后远程，不再跑最终一轮。S8 的人工核对与 Codex 评审放到 M6 收官前补（需求方 12-26，DEF-103、DEF-104）。

## M6-P4 图片、链接与粘贴（2026-12-26～12-27）

依据 [P4 设计](../v0.1/M6-文字文档/04-P4-图片链接与粘贴.md)；逐步的失败用例、诊断与验证见 [P4 实施记录](../v0.1/M6-文字文档/reviews/P4-实施记录.md)。P4 开放文字文档的图片、超链接与粘贴，对应 US-M6-05、06、11，US-M6-04 补齐粘贴与插入图片。P2 起的过渡期隐藏与守卫全部去掉。SDK 仍是 1.0.1，docs-ui、drawing-ui、engine-render、ui 的补丁新加十处。

**做法的共同点**
- SDK 自己的流程能用就用，不对的地方在编辑器适配层接管命令或改写参数；适配层没有合适地方处理的十处才打补丁（需求方 2026-12-27 决定，[S7 spec](../v0.1/M6-文字文档/specs/P4-S7-SDK补丁与真实样本.md)）。登记见 [ADR-010](../adr/ADR-010-编辑器适配层与内部API登记.md) 的 M6-P4 各节，平台策略见 [ADR-028](../adr/ADR-028-文字文档档案与平台策略.md)。
- 写正文的变更由平台自己拼（core 公开的 `TextX`、`JSONX`），一次变更、一步撤销。
- 所属的插件没有注册时不接管，由打开自检报出，页面以只读打开（A17）。

**表格前后的段落（S2，[S2 spec](../v0.1/M6-文字文档/specs/P4-S2-表格前后的段落与图片旁的删除.md)）**
- 排版时，表格开始之前没有段落结尾的文字会从画面上消失，两张表格紧挨着时先后颠倒。平台在变更执行之前看执行之后的样子，缺的段落结尾接进同一次变更，所有的路都盖住；加载时再规范一次。服务端不加检查。
- 光标紧挨着浮动图片时，删除键先把光标挪到图片的占位另一边，不越过图片删别的东西。

**合并的格子（S11，[S11 spec](../v0.1/M6-文字文档/specs/P4-S11-合并的格子与行列命令.md)，US-M6-04）**
- 文字文档没有“合并单元格”的入口，合并的格子随粘贴进来。SDK 的行列命令与 Tab 不认得它们，增删一行就对不上，还会丢字；平台接管这五条（`doc-tables/`），合并的范围跟着变大变小，看得见的字只随整个删掉的格子去掉，一次变更、一步撤销。
- 选中的几格碰到合并的格子时，退格、剪切、复制、改格式、粘贴按画出来的范围；最后一格被合并掉的表格，从外面拖过它、全选都选得中（补丁 UR-080）。方向键照旧跳过被合并掉的格子。

**超链接（S3，[S3 spec](../v0.1/M6-文字文档/specs/P4-S3-超链接.md)，US-M6-06）**
- 接管 SDK 的五条链接命令，用平台自己的对话框。地址与服务端同一份规则，写进文档的一律是规范写法；打开时再判一次，新标签页，不带 opener 与来路。
- 对话框直接用 SDK 的对话框服务、按自己的 id 开关：经 Facade 的写法会与开着的查找面板互相弄坏（UR-066）。

**图片（S4、S5、S10，US-M6-05）**
- 功能区、段落把手、`/` 菜单、粘贴、拖放都走同一个流程（`doc-images/image-flow.ts`，[S4 spec](../v0.1/M6-文字文档/specs/P4-S4-图片.md)）：逐张上传、逐张插入，位置跟着正文的变更换算，不抢光标；一张失败就停下，前面的留着；组字期间等组字结束再插。
- 粘贴与拖放的分流见 [S5 spec](../v0.1/M6-文字文档/specs/P4-S5-图片的粘贴与拖放.md)：只有图片文件时插入图片，有能当正文的内容时按正文粘贴。
- 选中的图片与文字选区一起走：选区去了别处就取消选中，占位搬走时选区跟着走，两个删除键与 Esc 都能用。
- 浮动图片的位置与绕排在适配层改对（`doc-images/image-float.ts`，[S10 spec](../v0.1/M6-文字文档/specs/P4-S10-浮动图片的位置与绕排.md)）：写进文档的位置只有一种写法；改环绕方式、拖动、缩放之后量一遍、补上差的；变更之后画面当即跟上。SDK 升级时先核对 DEF-105。
- 表格里不放图片：插入、粘贴、拖放、拖动都拦，粘贴来的表格里的图片也去掉，都说明。

**粘贴与复制（S6，[S6 spec](../v0.1/M6-文字文档/specs/P4-S6-粘贴与复制.md)，US-M6-11）**
- `doc-paste/`：剪贴板服务的入口、HTML 转换器与写进文档之前的钩子由平台接上。所有来源（网页、Word、WPS、内部片段、纯文本、“粘贴选项”切换之后）先读成平台自己的块，只留认识的内容，再重新拼成 SDK 的正文。
- HTML 由平台用 `DOMParser` 转换：不执行脚本、不加载图片；Word、WPS 的编号按 `mso-list` 认；夹带的 `data:` 图片先上传；外站的图片去掉并说明，不发请求（A19）。
- 两道兜底：SDK 排到一半出错，粘贴退回之前并说明；已经存下的、排不出来的文档，打开时按加载失败处理，给出从历史恢复的入口。
- 复制成 HTML 之前，字体、颜色与地址换成规范的写法（UR-014 的 M6 部分），复制几格时改对下标（UR-059）。

**两类编辑器共用的变化**
- 页面守卫（`features/document-editor/page-guards.ts`）：没有谁接的文件与链接，松手在页面哪里都不让浏览器打开。
- 普通输入框里，输入法处理过的 Esc 不关对话框（Safari 先结束组字、再发这个 Esc）；平台自己的弹窗同样。
- 画布上的弹出层（悬停的链接、批注、“粘贴选项”）跟着滚动时，位置更新到最后一次（补丁 UR-065）；单元格里很长、没有空格的字排得出来，不再整张表格一片空白（补丁 UR-074）。

**测试与工具**
- 一个浏览器的全套回归在本机 Docker 的 Linux 里跑（S1，`pnpm test:e2e:linux:chromium`、`:webkit`，[测试资源规范](../testing/test-resource-lifecycle.md)），不占桌面。
- 粘贴的样本真的用 SDK 排一遍、画一遍，画布是替身（`apps/web/src/editor/testing/doc-layout.test-support.ts`）；随机拼的 HTML 与片段各 300 份。
- 页面自检加 `doc-paste`，文字文档共六步（S8）。

**审查（S9，[审查报告](../v0.1/M6-文字文档/reviews/P4-审查报告.md)）**
- 十二位同模型只读审查员分片看（A～L），55 条：阻断 2、重要 11、一般 42。一条是 P3 就有的（查找还没搜完就点进正文，DEF-106），在 P5 处理，其余都已处理。阻断的两条都在粘贴：网页能往剪贴板里放一份缺了必需数据的内部片段，贴进来之后整份文档打不开（R10、R11）。
- 主审核实审查意见时自己另查出的，从 P3 开放表格起就有的两处最要紧：从格子里选到外面再打字，内容放错地方、这份文档可能从此存不上（UR-075）；紧挨在表格下面那一段的画面与内容不一致（UR-076）。都随 S7 的补丁改对。

## M6-P5 平台功能与可靠性（2026-12-27）

依据 [P5 设计](../v0.1/M6-文字文档/05-P5-平台功能与可靠性.md)；逐步的失败用例与验证见 [P5 实施记录](../v0.1/M6-文字文档/reviews/P5-实施记录.md)。编辑会话层、复制与恢复、回收站、分享、管理端本来就与类型无关，P5 补上页面上的几处显示、历史预览与图片权限复核，再用用例证明其余的在文字文档上同样成立。对应 US-M6-14、15。没有新的 SDK 补丁，没有数据库迁移。

**平台功能（US-M6-14）**
- 类型显示：回收站条目加 `documentType`（一条语句补上这一页的，文件夹为 `null`）；回收站、与我共享、版本历史、本机草稿页写明“表格”“文字文档”。没见过的类型在各处写“未知类型（请刷新页面）”，编辑器页说文档的格式比页面新。
- 历史预览按类型引入编辑器（`features/history-preview/preview-editors.ts`），文字文档的预览就是同一个编辑器以只读打开；SDK 排不出来的一版说明“无法预览”，不是一片空白。
- 图片权限复核（DEF-088）：两类编辑器共用的图片服务每 30 秒、回到前台、恢复联网时问一次 `GET /api/assets/readable`，读不到了的当即清掉像素、换成占位，不下载图片字节。判定与读一张图片相同，在一个只读快照里；读不到与不存在同样不列出（[ADR-023](../adr/ADR-023-资源回收与备份水位.md) 的 M6-P5 补充）。

**可靠性（US-M6-15）**
- 会话层是共用的，文字文档每样走一条完整链路：断网接着写、断着网刷新之后恢复、浏览器进程被结束之后恢复、同一浏览器与另一台设备上接手、别人请求编辑、空闲释放、冲突另存、撤权与退出登录的清理、本机草稿页。
- 离开编辑时撤回还没选定的拼音（文字文档 S6，表格 S8，DEF-107）：组字中 SDK 已经把拼音写进文档，离开编辑的捕获不等组字结束，原来会存下来。改在编辑器适配层的输入策略里；表格里整次编辑只打过拼音的（选中单元格、直接打），放弃这次编辑，原有的内容不动。正在离开时才开始的组字，留在编辑之后照常上屏。
- 读不到了，本机没同步的那一份当场清掉（S9，DEF-108）：会话层得知 404 之后交给恢复流程，它看清楚本机是哪一份、再向服务端核实一次，真读不到了才删那一份，说明原因；核实没有得出结论的原件不动，能连上之后自动再查（`features/document-editor/local-check.ts`；两条都见 [ADR-027](../adr/ADR-027-共用编辑会话层与编辑器接口.md) 的 M6-P5 补充）。

**查找（S1、S7，DEF-106，UR-082）**
- 查找停下输入半秒才搜，搜完就把光标带到找到的词那里。现在键盘焦点已经在正文里时，SDK 自己挪的都只更新个数与高亮，用户按“下一处”“上一处”照旧跳过去（`internal-api/doc-find.ts`，[ADR-010](../adr/ADR-010-编辑器适配层与内部API登记.md)）。

**测试**
- CSP 的测试夹具认出 WebKit 离开页面时对 blob 图片的误报：它报给下一份文档，早于那里的任何脚本，另记、不算违规；页面自己去取 blob 地址照样算（main 的 CI #130 查出）。

**审查（S7，[审查报告](../v0.1/M6-文字文档/reviews/P5-审查报告.md)）**
- 三位同模型只读审查员分三片看 S1～S6，24 条：阻断 1、重要 1、一般 22，都已处理。阻断的一条是测试里漏登记新接口；重要的一条是查找只修了一半。DEF-107、DEF-108 是核对时查出、早就有的问题，需求方 2026-12-27 决定当时就修（S8、S9）；改好之后两位审查员各看一处并复验，18 条：重要 3、一般 15，都已处理。

## M6-P6 M6 收尾（2026-12-28 起）

依据 [P6 设计](../v0.1/M6-文字文档/06-P6-M6收尾.md)；经过见 [P6 实施记录](../v0.1/M6-文字文档/reviews/P6-实施记录.md)，逐项的验收见 [能力验收报告](../v0.1/M6-文字文档/reviews/P6-能力验收报告.md)。不加功能，没有数据库迁移。

**验收的缺口**
- 正文里已经有外站图片地址的文字文档（写库造出来，保存接口拒收）：打开、编辑、换环绕方式、重新加载、看历史都不向第三方发请求，画的是占位，删掉之后才存得上（A19，`doc-editor/foreign-image.spec.ts`）。
- 共用编辑会话层的 A04～A08、A15、A16 在文字文档上各有用例；哪些仍由表格的用例代表，写在能力验收报告 §4。
- 性能实测 `measure:doc`：2 万字与 1 MiB 两份样本由纯函数生成（`support/doc-perf-sample.ts`），计划书 §12.2 的四个目标都达到，数字与前提见能力验收报告 §7。

**逐个核对入口时查出的产品缺陷**（都只改文字文档编辑器的适配层，没有动 SDK 补丁与会话层；经过见实施记录 S3）
- 裁剪过的图片接着缩放、换环绕方式、撤销，存下的与画出来的都是留下的那一块（`doc-images/image-crop.ts`、`internal-api/doc-image-crop.ts`，[UR-083](../upstream/UR-083-crop-range-not-scaled-with-size.md)）：裁剪范围按同样的倍数接进改尺寸的同一次变更，SDK 每次摆好图片之后照数据放回画布。裁剪框开着时页面重新居中、撤销图片的缩放，框还框着图片上的同一块（[UR-088](../upstream/UR-088-crop-frame-stays-when-page-recenters.md)）。
- 离开编辑之前先关上还开着的裁剪框、写进文档。`DocContent` 的收尾由 `cancel` 改名 `settle`；另加 `rendered`，SDK 的界面渲染完成才登记菜单、订阅图片的通知，要排在它后面的留到这一步装。
- 把手菜单里的命令落在把手对着的那一块上（`doc-block-handle.ts`）：剪切、复制、删除之前先把光标挪过去（[UR-087](../upstream/UR-087-handle-cut-copy-delete-act-on-caret-paragraph.md)），表格的“在下方插入”紧接在表格下面（[UR-085](../upstream/UR-085-table-handle-insert-below-lands-after-next-paragraph.md)）。“搜索功能”列得出、却没有登记成命令的三条在这里补上（[UR-089](../upstream/UR-089-feature-search-lists-unregistered-commands.md)）。
- 点了没有反应的两处藏掉（`internal-api/doc-menu.ts`）：右键菜单里的“粘贴选项”（[UR-084](../upstream/UR-084-paste-options-in-context-menu-does-nothing.md)）、分割线把手里的“颜色”（[UR-086](../upstream/UR-086-divider-handle-colors-do-nothing.md)）。
- 左上角压在表格上的浮动图片照样能缩放、旋转：锚点留在原处（`profile/doc-table-guards.ts`）。单独占一段的浮动图片横着拖、缩放之后不再往下跳（`doc-images/image-float.ts`，[UR-090](../upstream/UR-090-lone-floating-image-jumps-down.md)）。

**需求方 12-28 定下的几处**
- 表格里图片的裁剪框：开着就退出编辑，先写进去（DEF-113）；撤销图片的缩放、挪动时跟着图片走（DEF-115）。跟着走的一段两类编辑器共用（`internal-api/image-crop-frame.ts` 的 `keepCropFrame`）；裁剪框开着时拖图片自己，换的是框里露出哪一块，松手时不写，回车时一次写进去。
- “搜索功能”：关上之后键盘焦点回到原来的地方（DEF-111，design 的补丁，两类编辑器都有）；文字文档里点一下正文再打开也列得全（DEF-114，docs-ui 的补丁）。
- 替换面板里改了要找的词，旧词的匹配当即作废（DEF-116，find-replace 的补丁，两类编辑器都有）。
- 剪切：浏览器没有让写剪贴板、或者等写的时候正文变了，就不删（DEF-117，docs-ui 与 ui 的补丁；表格的单元格编辑器同样）。
- 表格里翻转过的图片，框着哪一块就留下哪一块（DEF-118，drawing-ui 与 engine-render 的补丁）。打补丁的包仍是 18 个。
- 表格里裁剪过的图片，在右侧面板里填宽高、或者随单元格改大小，裁掉的不再露出来；横跨的行列隐藏过再显示，裁剪范围还在（DEF-119，`internal-api/sheet-image-crop.ts`）。文字文档里图片的把手拖过页面边线，图片停在边线上；整张已经挪到页面外面的，照拖到的地方（DEF-120，engine-render 的补丁）。
- 查找面板里换了词一处也找不到，按回车不再卡死整页（DEF-123，find-replace 的补丁，两类编辑器都有）。
- 表格里筛选着删除一段连着的行，由下往上逐段删，留下来的行上的批注、数据验证、条件格式、合并与图片都在（DEF-124，`internal-api/filtered-row-removal.ts`）；撤销删行、删列，行高、列宽与隐藏回到原来的行列（DEF-125，core 的补丁）。
- 表格的浮动图片锚在哪一格，只认存下的格子，不再照画面位置倒推：筛选着拖列宽、自动行高，隐藏行列再显示，图片都不丢、不挪位、不变形；转过、翻转过的删掉上面一行也不转回来（DEF-121、DEF-122，sheets-drawing 与 sheets-drawing-ui 的补丁）。

**Codex 评审之后修的**（逐条见 [P3](../v0.1/M6-文字文档/reviews/P3-收官前评审-Codex.md)、[P4](../v0.1/M6-文字文档/reviews/P4-收官前评审-Codex.md)、[P5 与 P6](../v0.1/M6-文字文档/reviews/P5P6-收官前评审-Codex.md) 三份报告）
- 得知读不到了、清掉本机那一份之前，先看清楚是哪一份，再向服务端核实；一百张以上的图片逐批核对读权，有一批没问成不耽误别的批。
- 粘贴：清洗之后什么也不剩的，不再删掉选中的整行、整张表格；“仅保留文本”的快捷键也不上传图片；排不出来退回时，重做一步不少；网页表格里隐藏的行组不带进来，跨行只到本组；等图片上传时给选中的字改了样式，不再盖掉。
- `/`：全选几个空段落时照键入换掉整个选区；菜单开着时，只有 input 的字也先关上菜单。
- 图片插入的位置：盖住它的一截删掉又撤销，放回原处。

**测试与工具**
- Playwright 升到 1.64.1（Chromium 156、WebKit 27.2）：1.63.0 的 Linux WebKit 带着 libsoup 3.6.5，连接读出错之后网络进程会崩溃，表现为打不开页面（[ADR-002](../adr/ADR-002-工具链与依赖的版本基线.md)）。隔离运行器的镜像、取证与协议记录的版本随之更新。
- 页面自检判定组字中的捕获，照自动保存自己的规则核对（`editor/testing/selftest-autosave.ts` 的 `compositionCaptures`）：组字中只许满 3 秒上限的那一次，其余按上一次捕获之后的第一处修改、最后一处修改或组字结束推算。真实 Safari 在托管虚拟机上整页停十几秒时，原来会误判。
- CSP 的测试夹具认 WebKit 离开页面时对 blob 图片的误报，改按浏览器自己的请求记录抵消：一条取消的 `ping` 图片请求抵同一个页面的一条，抵不掉的照样算违规（`support/csp-violations.ts`）。原来按“早于任何脚本”认，网络进程回得晚时认不出。
- Linux 的 WebKit 上，夹具让每个新页面先打开一个小页面，卡住时再打开一次（DEF-073，`tests/e2e/support/first-navigation.ts`）；产品的页面一次也不重试。
- 测试资源工具按 Codex 评审收紧：核对打开的文件时，中途改指别处的目录重新解析；Chrome 的程序克隆多于一份时都留着；托管 Mac 固定地址超过 60 秒才恢复算失败，同一秒里更早的断网不当对照；全套 Linux 的报告核对片号。
- 线上 E2E 每个浏览器拆三段并行：浏览器项目两片、崩溃与重启一段（`E2E_PART`，[ADR-026](../adr/ADR-026-M5阶段接续与集中验收.md) 的 M6 附录）。原来一片跑完要 90 分钟上下，碰到了整批的时限。

**整轮检查后修正的表格行为**

- 公式补全只接收当前输入、选区和候选相符的操作。过期列表不能接走回车或 Tab，也不能再通过点击改写输入。见 [UR-136](../upstream/UR-136-stale-function-suggestion-rewrites-formula.md)。
- 条件格式和数据验证侧栏的公式框保留工作簿焦点单元，同时登记公式框的键盘操作并保留已有光标和拖选。按键来自别的输入框时不接手撤销和重做。见 [UR-137](../upstream/UR-137-rule-formula-editor-focus.md)。
- 数据验证详情只为本工作簿的历史清待办并刷新。按命令开始时的历史归属配对结束通知，保留编辑栏或单元格撤销时尚未写入的条件。见 [UR-138](../upstream/UR-138-validation-panel-history-owner.md) 和 [ADR-010](../adr/ADR-010-编辑器适配层与内部API登记.md)。
