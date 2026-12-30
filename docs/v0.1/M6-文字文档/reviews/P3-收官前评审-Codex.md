审查者 Codex（GPT-6）｜2026-12-28｜M6-P3 `d78dd3bb..eab9060d`，按 `4842daaa` 复核｜修复后通过

## 结论摘要

**修复后通过。阻断 0 条，重要 5 条，一般 6 条。** 共 11 条，10 条静态确认，1 条推测（CX4）。

最先处理 **CX7**。查找框里显示的词已经变了，确认“替换全部”仍可能把上一次查找的六处样本文字全部换掉。其次核对 **CX5** 的空段落全选和 **CX4** 的组字失焦。CX4 需要真机事件顺序才能判断影响范围，合成回放只能验证收到这一顺序时的行为。另两条重要发现 **CX1、CX2** 涉及测试工具误判文件归属，修复前不宜据这些判定自动删除归属有歧义的目录。

本次只读本机提交差异、当前源码、已打补丁的 SDK 与项目记录。核对范围共 88 个提交、271 个文件（+34,195 / −1,282）。同一处在 P4 至 P6 继续演进的，以 HEAD 的调用链为准。已处置的 P3、P6 问题及已登记限制没有重复计数。未联网，未执行测试、构建、浏览器或容器。附录代码供维护者按项目测试资源规则验证，预期结果均来自源码分析。

> 主审的处理（2026-12-28）：11 条逐条核实。10 条属实，都已修复，其中 CX7 改 SDK 补丁，需求方 2026-12-29 决定；CX4 当时仍是推测，并入人工核对，2026-12-30 查出属实，次日已修（DEF-168）。每条先看到失败再改，见问题清单的最后两列与 [P6 实施记录](P6-实施记录.md)。

## 检查项

| 检查项 | 核对结果 |
|---|---|
| 正确性与边界条件 | CX3–CX7。重点对比键盘、单独 input、组字、全选和命令实际读取的状态。普通页面交互与直接传参的边界分别说明。 |
| 模块边界与依赖方向 | 会话层通过 settleInput 收尾，SDK 的输入框标记、选区与插入位置留在编辑器适配层。CX6 是守卫与执行方的参数语义分歧。 |
| 测试是否真的钉住行为 | CX6、CX8、CX9。DEF-096 有一次重试的明确条件和可见记录。UR-034 的丢库恢复仍有独立的前提、内容和写入顺序断言。 |
| 编辑权、只读与本机数据等业务规则 | 仅编辑模式安装输入策略。退出、空闲释放、接管与失权沿切换路径先收尾，普通失焦另见 CX4。测试资源保护见 CX1、CX2。 |
| 文档与代码是否一致 | 菜单继续打字、全选替换、命令守卫、首屏失败与丢库断言见 CX3、CX5、CX6、CX8、CX9。托管 Mac 的两个时间边界见 CX10、CX11。 |
| 资源与性能 | 输入策略销毁有取消定时器和移除监听的路径。关闭模块预加载的首屏代价已由 ADR-008 记录。路径缓存与克隆清理的正确性还需修复。 |

## 问题清单

路径以仓库根目录为起点。编辑器文件的简写相对于 `apps/web/src/editor/` 或同一行已给出的目录。SDK 包名相对于 `apps/web/node_modules/@univerjs/`，以本地安装的 1.0.1 的 `lib/es/index.js` 为准。行号均取 HEAD。证据等级限定于表中所述判定或行为，未据此推断现场已发生损失。

| 编号 | 严重度 | 类别 | 位置（文件:行） | 问题与影响 | 证据与等级 | 复现方法 | 建议 | 处理 | 复验证据 |
|---|---|---|---|---|---|---|---|---|---|
| CX1 | 重要 | 潜在缺陷 | `tools/test-resources/lifecycle.py:386-398,492-517,945-949` | 同一轮列举期间，外部目录别名改指受管目录后，第二个文件仍按旧目录判断。会漏报应当阻止清理的路径。 | 静态确认。见下文的缓存命中分支。 | 附录 A | 对别名和已缺失的父目录保守处理。至少在返回无引用前重验缓存的原路径解析结果与目录身份。发生变化时整轮保留并报告。 | 已修复。看完一遍再核对一遍记下的目录（`PathResolver.passes`）：这期间改指别处的，它下面的名字从头解析、再看一遍；通到受管目录的照样算打开着，解析不了的照样拒绝清理。没有照建议“有变化就整轮保留”：别的程序随时在建目录、删目录，那样会无故拒绝清理。 | 新增 4 条。别名改指、原目录已删、目录换成链接、原来没有的目录、变得解析不了，改前 5 处都失败；另一条核对无关的变化不影响。改后全部 10 条通过。本机真实列举 5.7 万个名字、8,040 个目录，多花 0.025 秒。 |
| CX2 | 重要 | 潜在缺陷 | `tests/e2e/support/chrome-clones.ts:37-49,65-73,90-97` | 两次 Chrome 启动各留下一个克隆，若另一进程在取进程表前也已退出，这次清理会递归删除两份。超出了只删本次一份的授权。 | 静态确认。即使两份目录都完全符合预期也会误认。 | 附录 B | 多于一份时全部保留并记原因。单份也应核对本次启动的归属证据，不能确定时保留。空目录同样不满足“只有这一项”。 | 已修复。新出现的不止一份就全部留着并写明；空目录算样子不符，也留着。只有一份时照旧删：它在启动之前没有、结束之后才有，又只有这一份，没有更强的证据可取。 | 改、加各 1 条，改前都失败，改后 11 条通过。真实 Chrome 的崩溃用例（`crash/indexeddb-log`）跑完，目录里没有多出克隆。 |
| CX3 | 一般 | 潜在缺陷 | `apps/web/src/editor/doc-input/input-policy.ts:58-75`、`slash-input.ts:77-84,177-191`、`slash-menu.ts:255-281` | 空段输入 `/` 后，下一字只有 input 时，字已进正文，菜单还在。接着按回车不会换段，方向键也会先被菜单吃掉。 | 静态确认。项目已把单独 input 列为支持的入口。 | 附录 C | 对正文后续的普通 input 先关闭旧菜单，再判断这一次是否接管。保留首个 `/` 由 input 开菜单的行为。 | 已修复。菜单开着时又来了 input，先关上菜单，再判这一次是不是 `/`；第一个 `/` 只有 input 时照旧开菜单。 | 单元测试改前失败。浏览器用例（`slash.spec.ts`“菜单开着时下一个字只有 input”）改前在 Chromium 上失败，改后 Chromium、Chrome 通过。 |
| CX4 | 重要 | 潜在缺陷 | `apps/web/src/editor/ime/ime-normalize.ts:176-211,214-227`、`composition-watch.ts:54-67`、`@univerjs/docs-ui/lib/es/index.js:4051-4098` | 组字失焦且未收到 end 后，捕获侧已经复位，SDK 仍拒收普通键入。若重新聚焦后直接打字，可能持续丢字，直至再次进行完整组字或切换编辑模式。 | 推测。状态分歧可从源码确认，缺支持环境实际发生该事件序列的记录。 | 附录 D | 先验证真实焦点序列，再让归一与组合观察共用中断语义。保留仍会收到原生 end 的提交，避免一律在 blur 同步补发而导致重复提交。 | 属实，已修复（DEF-168）。2026-12-28 只是推测，没有改，并入人工核对：切到别的应用再回来，真实的 Safari 里打不进字，Chrome 也一样；Safari 上点到别处也这样。原因是 SDK 在失焦时清空输入框，把浏览器的组字弄断。改法：组字途中先扣下窗口的失焦，浏览器自己的结束照常到，SDK 收完再补给它；键盘焦点真的移走时，先让浏览器当场了结组字，先后同 Chrome。 | 单元测试与两类编辑器的浏览器用例改前失败，改后三个浏览器通过；用 Safari 的引擎在真实的编辑器里核对过 21 种做法。 |
| CX5 | 重要 | 潜在缺陷 | `apps/web/src/editor/doc-input/slash-input.ts:66-68,95-104,159-164`、`doc-editor.ts:389-398`、`internal-api/doc-view.ts:55-63` | 全选多个空段落后输入 `/`，平台把整篇选区当成一个光标，只在最后一段插入并弹菜单。普通字会替换整篇。 | 静态确认。SDK 用多个零长度范围表示这种全选。 | 附录 E | 给输入策略提供整篇标记、文字范围数量、矩形范围存在性和活动范围。仅单一光标使用特殊字符命令。多个零长度范围仍须拦截 SDK 菜单，改走整段替换。 | 已修复。选区另带“选中的不止一处”（`SlashSelection` 的 `more`：另有文字范围，或者选中了几个单元格）。接管照旧，不当作光标：照键入换掉整个选区，不开菜单。 | 单元测试改前失败。浏览器用例（全选几个空段落再键入 `/`，与键入 a 对照）改前在 Chromium 上失败，改后 Chromium、Chrome 通过。CX3、CX5 两条的单元测试合计改前 7 条失败，改后 187 条通过。 |
| CX6 | 一般 | 设计不合理 | `apps/web/src/editor/profile/doc-table-guards.ts:130-143,176-195,206-211`、`doc-table-guards.test.ts:207-210,229-232` | 移动命令的放行条件与 SDK 不一致。空文档 ID 可跳过移块检查，浮动图片也错误享受了内联重画的豁免。 | 静态确认。命令参数边界，未发现正常拖动会传这两组参数。 | 附录 F | 按各命令实际取值处理当前文档和重画标志。补一个确实不带 unitId 的对照。 | 已修复。unitId 写成空串的照当前文档判；“只要重画”只对内联的那一条放行，浮动图片的带着它照样判。原来“没有 unitId”的用例传的是 undefined，落到默认参数上，没有测到，改成真的不带。 | 2 条改前失败，改后守卫的 41 条通过。 |
| CX7 | 重要 | 潜在缺陷 | `@univerjs/find-replace/lib/es/index.js:105-142,236-245,504-530,1650-1671`、`@univerjs/docs-find-replace/lib/es/index.js:82-119,301-310` | 替换面板已有匹配时，快速改动替换词、查找词、替换词，查找框已显示新词，点“替换全部”并确认却会批量改掉旧词。等节流结束仍会发生。 | 静态确认。200 ms 内的中间状态丢失，模型仍持有旧查询。 | 附录 G | 查找条件变化时同步使旧匹配失效。替换命令执行前再次核对查询与面板，确认框返回后也要核对。共用面板应同时回归表格。 | 属实，手快就能碰到：替换面板里按回车、改一个字、再按回车（每键 20～80 毫秒），框里是“cats”，显示 2/4，“替换全部”换掉的是“cat”。根因在 SDK 的共用面板，要改 `@univerjs/find-replace` 已有的补丁，两类编辑器都受影响，登记为 DEF-116。需求方 2026-12-29 决定现在修，已改。 | `find-replace-conditions.test.ts`：真实的查找服务加替身的提供者，13 条里 9 条改前失败；两类编辑器的浏览器用例各一条，改前失败，改后通过。 |
| CX8 | 一般 | 逻辑链断裂 | `tests/e2e/specs/foundation/first-load-blip.spec.ts:52,93-113`、`tests/e2e/support/blip-relay.ts:27-32` | 两条直接打开再刷新的用例只要求断过任一静态资源。入口脚本加载成功、仅样式失败时，前提仍可通过。 | 静态确认。刷新后的断言有效，首次脚本失败缺少独立证据。 | 附录 H | 按清单取入口路径，在恢复前同时断言中继与浏览器看到对应脚本失败。 | 已修复。按构建清单取入口脚本，中继掐断过它、浏览器也报了它失败，才算前提成立。 | 反证：只掐断样式时，两条都在这一步失败。正式用例三个浏览器 9 条通过。 |
| CX9 | 一般 | 逻辑链断裂 | `tests/e2e/specs/crash/indexeddb-log.spec.ts:49-86,96-106,154-171` | 半条记录用例锁定了两个分支，但 clean 分支只比键，corrupt 分支把消息中出现 UnknownError 的其他错误也当成预期错误。 | 静态确认。两组不同结果被映射成同一个断言输入。 | 附录 I | 同事务读键和值并逐项比对。在浏览器内取异常名称，未识别异常直接失败。 | 已修复。键与值在同一个事务里读，逐项比对；错误名在浏览器里取（DOMException 的 `name`），别的异常照样抛出。 | 反证：接着写的那一条换一个内容，用例失败在值上（只比键时看不出来）。正式用例三个浏览器 5 条通过、4 条按平台跳过。 |
| CX10 | 一般 | 潜在缺陷 | `tools/test-resources/ci_mac_network.py:60-63,101-116,139-149` | 固定网络地址时，最后一轮探测只要在 60 秒内开始，越过时限后才恢复也算成功，绕过失败回退。 | 静态确认。慢连接的成功分支没有再读单调钟。 | 附录 J | 探测返回之后再次检查期限，给命令和连接分配剩余时间，过期走原回退分支。 | 已修复。连上之后再看一次时限，过了就照没有恢复处理、改回 DHCP。命令与连接各自的时限不变：整步的时限本来就按“将到时又开始一轮”留了余量。 | 1 条改前失败，改后 19 条通过。 |
| CX11 | 一般 | 逻辑链断裂 | `tools/test-resources/ci_mac_network.py:154-166,195-204` | 开始固定地址前同一秒内的旧断开能冒充本次断开的日志对照，日志缺段时仍会输出无断网。只影响诊断可信度。 | 静态确认。查询起点舍去了小数秒，使用时缺下界。 | 附录 K | 按原始开始时间和结束时间双边过滤，考虑日志毫秒精度，缺失时继续按日志不全处理。 | 已修复。读回来的事件再按动手的时刻滤一次；日志的时刻舍到毫秒，按毫秒比。上界原来就有。 | 1 条改前失败；另加 1 条，核对自己的断开落在第一毫秒里时照样认得。改后 19 条通过。 |

### CX1　同一次列举并非文件系统快照

1. 回收旧报告时，运行器在锁内检查组与打开的路径，返回空集合就可进入删除（`lifecycle.py:936-949`）。这些锁不约束外部目录别名。常规结束也使用这项检查（1293–1303）。
2. 例如 UNIX 套接字保留绑定时的路径，代码特意解析原始绝对路径以识别指向本轮的别名（497–516）。第一次解析把父目录的目标和是否存在缓存下来（388–390）。同一串父路径后来改指受管目录，旧目标目录仍在，旧目录也有一个同名的普通文件。
3. 第二次只对**旧目标**下的文件调用 `readlink`，得到 EINVAL 后直接返回旧路径（391–397）。逐条 `Path.resolve()` 此时会返回受管路径。即使旧目录和文件都已缺失，缓存的 `present=False` 配合 ENOENT 也有相同问题。两条候选都不命中时，`found` 中缺少这条证据。现有 `test_open_path_resolution.py` 覆盖固定目录树和两次列举之间改指，没有覆盖轮内变化。这与 R34 的特殊文件系统路径不同。

### CX2　结束时没有活进程，无法证明期间只有一次启动

`tests/e2e/support/browser-crash.ts:184-197` 仅在启动前记录已有目录名，强制结束后等本次进程退出，再由 272–287 或 425 行调用清理。若同时启动的另一实例也异常退出，正常清理来不及执行，之后的进程表里没有它或只有僵尸。此时 `clonesOfLaunch` 把**所有**新增目录交给 `remove`。目录形状检查只排除多余的内容，不验证归属。P3 审查报告第 154 行明确以“一次启动只留一份”为前提，出现两份恰好已经足以推翻唯一归属。这个反例与 R21 的安装位置和启动时间窗口无关，也不要求仍在运行的 Chrome 受到影响。

### CX3　“只有 input”也可以是第二次输入

`tests/e2e/specs/doc-editor/slash.spec.ts:398-402,799-808` 明确覆盖单独派发 input 输入斜杠。912–935 行覆盖其后键入和组字时分别有 keydown 和 compositionstart，漏掉两者的组合。

1. 空段键入 `/`，`slash-input.ts:95-127` 插入并打开菜单。第二个字经同一套用例的 input 单事件路径进入，期间无滚动和焦点变化。装配层只把它交给 `slash.input`，普通字在 184–185 行直接返回。菜单本身监听的关闭条件（`slash-menu.ts:187-211`）也不包括 input。
2. 已安装的 docs-ui（下同，路径前缀为 `apps/web/node_modules/@univerjs/`）在 `lib/es/index.js:4059-4071,4134-4147,25173-25220` 读取该字并插入。菜单仍打开，回车在 `slash-menu.ts:265-278` 被取消且停止传播。光标已前移，`slash-input.ts:79-81` 的位置核对失败，既不执行菜单项也不换段。这违反计划书 §4.3 的“菜单随之关上”。

### CX4　失焦没有结束事件时，三处状态不同步

1. `doc-editor.ts:218-232,331-332` 同时装配输入策略和组合观察。正文开始组字，`ime-normalize.ts:185-200` 记住目标与文字，`doc-input/slash-input.ts:193-200` 记住组字中，docs-ui 第 4073–4083 行把 `_isIMEInputApply` 置真。
2. `composition-watch.ts:5,54-67` 明确防范失焦或隐藏没有 end 的情形。此时观察者复位，归一的 blur、focusout 和隐藏监听却仅调用 flush。若还没选词，根本没有 pending，121–127 行直接返回。SDK 第 4105–4112、4120–4133 行的 blur 和 focus 处理也没有清这个标志。
3. 回到原输入框，后面没有新组字的普通键入在 SDK 第 4053、4066 行提前返回，平台的 input 兜底也因 `composing` 为真跳过。此处没有退出编辑，P5 的 `withdraw`（归一第 234–242 行）没有执行机会。不同于 DEF-107、DEF-109。若支持的真机在每次失焦时都能可靠收到 end，实际风险相应降低。

### CX5　首尾相等只能说明一个范围折叠

1. 新建文字文档，按一次回车，此时正文是 `\r\r\n`。全选到整篇。docs-ui 的 `DocSelectAllCommand`（9604–9638、9674–9726、9730–9766）分段生成文字范围，并另传 `wholeDocument`。两个空段分别得到 [0,0]、[1,1]。
2. docs-ui 3390–3442、3858–3864、3878–3882 行依次激活文字范围。没有非空文字范围或矩形时最后一个保持活动。第 3087–3101、25646–25662 行把全部范围和选项交给选区服务。平台 `docMainSelection` 只取活动范围的两个端点，`doc-editor.ts:391` 传给斜杠策略的只剩 [1,1]。
3. 按 `/` 时策略据此阻止浏览器默认操作，`doc-structure.ts:29-42` 又认出空段落。docs-ui 第 16380–16422 行按活动范围执行特殊字符命令，docs 第 1474–1522 行对折叠范围只保留前缀、插入文字，得到 `\r/\r\n` 并开菜单。
4. 普通字走 docs-ui 第 25208–25220 行的多范围替换，再经 1112–1117、5622–5656、5471–5507 行按整篇清空后写入，只剩一个段落。原 S3 M-1 已修复活动范围本身展开时的替换。`slash.spec.ts:340-350,958-982` 的整篇样本有非空文字段，不能区分这两个条件。

另应覆盖仅有表格和首尾空段的整篇全选。存在矩形而没有展开文字时，docs-ui 3858–3864 行会取消所有活动文字范围。平台会取第一个后备范围，SDK 特殊字符命令却要求活动范围（docs 136–140、docs-ui 16391–16392）。修复时须明确这一路的选区参数与输入前提。

### CX6　移动命令要按执行方的语义判定

P3-S4 规格 118–132 行把约束放在命令边界，现有 `tests/e2e/specs/doc-editor/tables.spec.ts:386-428` 也从该边界验收。两处放行都发生在检查落点之前。

1. 从现有的“含图片的段落移进单元格”用例出发，只把 `unitId` 改为空串。守卫第 181 行认定是别的文档。docs-ui 第 9304–9308 行按真假选文档，空串用当前文档。9338–9361 行移动这一段，9313–9335 行构造并执行正文变更。docs 第 3342–3350 行的结果转换不调用拖动界面的 `canMoveBlock`。P4 的 `profile/doc-table-paragraph-guard.ts:60-77,89-99` 处理的是段落边界，不能代替这里的图片判定。另有一条声称“没有 unitId”的单测把 undefined 传给带默认值的工厂，得到的实际是 UNIT。
2. 对浮动图片平移传入表格内的落点，再多带一个 `needRefreshDrawings: true`，共享检查第 132 行也会放行。docs-drawing-ui 的内联命令在第 2402–2424 行识别该标志，浮动命令在 2453–2473、2513–2530 行仍按落点生成动作。该额外字段不在浮动命令的正常参数里（3612–3625 行）。这里确认的是取消判定缺失，最终锚点仍受 P4 的 `doc-images/image-float.ts:205-223` 重定位影响，未据此断言已经保存了违规文档。

### CX7　查找词变化的通知会被另一栏覆盖

这是 P3 §3.7 验收的 US-M6-07 路径，根因在已安装 SDK 的共用面板。UR-053 改了回车的焦点判断。这条路径使用按钮，P5 的 `internal-api/doc-find.ts:14-37` 只调整跳转时的选区。

1. 按 Control+H，查找样本里的“旧词”，等六处出现并静置。面板调用查找服务，模型记录这次查询（find-replace 第 155–181、621–627 行，docs-find-replace 第 247–250 行）。现在有可替换项。
2. 在一次 200 ms 窗口内依次改替换栏、将查找栏改成一个不存在的词、再改替换栏。比如用键盘切换两栏并粘贴。面板走 1540–1543、1653–1654、1706–1724 行，查找框本地值立即变了。服务第 592–600、441–443、459–463、504–530 行每次只向 `stateUpdates$` 发**当次变化的字段**。三次依次是 replaceString、inputtingFindString、replaceString。
3. 第 132–142 行先节流再判断是否重查。RxJS（`apps/web/node_modules/rxjs/src/internal/operators/throttle.ts:92-99,109-135`）立即发第一条，窗口内后值覆盖前值，到期只发最后一条。两条都不满足第 105–114 行的重查条件。中间那次本应触发的 `_stopSearching()`（194–209 行）被跳过，六个旧匹配没有清空。
4. 按钮仅看可替换项数，点击和确认都没有把当前查找框与模型核对（1650–1671、1781–1788、728–741 行）。服务第 641–644、236–245 行把最新替换词交给旧模型。docs-find-replace 第 301–310、82–119 行用**旧查询**重新扫描并写正文。用户可以撤销，但按面板显示本应零匹配。已有 `find-replace.spec.ts:332-363,375-391` 在搜到结果后只改替换词，覆盖不到这次交错。

### CX8　入口断线与刷新成功要分别取证

`P3-实施记录.md:1748-1759` 记载改动前确已重现。第一条用例按共享脚本集合等到浏览器 `requestfailed`（44–49、78–90 行），另两条只断言中继曾经断开一条 `/assets/` 下的请求。中继在销毁套接字**之前**就记录路径，无法据此区分资源类型或判断浏览器最后是否加载成功。两个入口还各自引入 CSS（`apps/web/src/entries/editor/main.tsx:5`、`entries/platform/main.tsx:6`）。如果以后脚本路径移出匹配范围，断一次样式也能满足前提，且刷新后照样可以进入页面。这里不否定现行 `modulePreload: false` 的效果。

### CX9　两个枚举值之外还要核对分支内的结果

1. 146–157 行向两个库写入固定值，经历两次结束。第 161、166–171 行对日志状态、是否沿用文件、校验和不符、错误序列和库键集都有比对。换了存储后端或出现第三种状态会失败。
2. 第 64–67 行的 `getAllKeys()` 完全没有读取值。同名键的值变短或回成其他内容，第 156 行和第 170 行均无从分辨。新增的 clean 基线所说的“数据一条不少，含刚写的”最多证明记录名齐全。
3. 第 86、104–105 行把跨进程错误的首行按子串归一。即便名字不同，只要说明提到了 UnknownError，且恰好下一次查询库已清空，也会被当成指定的删库路径。此处评的是浏览器现象用例，不能由此推断发件箱恢复也有错。

### CX10　恢复截止时刻只在发起检查时生效

`docs/testing/test-resource-lifecycle.md:263` 要求 60 秒里恢复不了就改回 DHCP。第 111–115 行在第 59.5 秒还可以开始检查。即使两条配置查询都立即返回，连接再用一秒才成功，第 114 行仍返回成功。第 143–149 行于是写入状态并继续作业，不再调用第 119–129 行的回退。现有 `test_ci_mac_network.py:209-219,323-337` 核对始终连不上和整个步骤的预算，未覆盖到期后才连上。

### CX11　日志查询的下界只精确到整秒

`docs/testing/test-resource-lifecycle.md:264` 要求用固定地址那次断开验证是否读到了这段日志。第 139、148 行存的是带小数的时间，第 156 行给系统的起点精度只有秒。比如在同一秒的 0.750 秒开始操作，查询也会带回 0.250 秒的旧断开。第 165 行恢复了事件的小数时间，第 199 行却只核对它不晚于恢复时刻。若本次事件缺失、之后没有可见的断开，第 169–179、199–211 行仍输出空数组并返回 0。R24、R30 覆盖空日志或只有后来的断开，此例是**只剩开始前的记录**。

## 其余重点路径的核对依据

- **输入与销毁**　`doc-editor.ts:205-232`、`sheet-editor.ts:355-367` 在建 SDK 前安装策略，初始化失败及正常销毁都有清理。表格页的 `internal-api/doc-input.ts:18-28` 要同时满足非空的 ID 后缀、固定前缀、SDK 的元素标记。现有单编辑器页面下，这涵盖随机 ID 的公式框和范围框，普通页头输入不匹配。`ime/ime-normalize.ts:121-148,176-211,224-250` 先取走待发事件、取消定时器，随后才补发。后续组字也先冲掉上一次待发事件，自己的补发由 WeakSet 区分。未发现正常销毁后又发第二次 end 的路径。不能从合成回放断定死键、语音、连续候选和脚本移焦时的原生事件顺序，尤其要区分 CX4 的无 end 和已经提交但还待补发的 end。
- **编辑权切换**　`apps/web/src/features/document-editor/editor-page.ts:688,726-731,1219-1222,1524-1525` 在加载时注册一次，`interaction-barrier.ts:75-103` 按开关拦截，保留页头和浏览器导航例外。`edit-mode.ts:1062-1081,1440-1493` 先停止输入、保留视图，然后通知加载状态。退出、空闲和交接会等面板、必要的保存和在途结果再捕获。失权走 2187–2214 行及 `lost-copy-flow.ts:14-32` 的副本捕获。P5 的 withdraw 已处理切换时未选定的拼音。只读装配见 `doc-editor.ts:317-321`。
- **表格和图片**　`doc-editor.ts:289-315` 先装入口检查，再装六条命令守卫。`internal-api/doc-insert-range.ts:21-31,44-48` 读取指定文档的插入位置后原样放回，取消时清除。对话框确定后仍经建表命令，docs-ui 11005–11022 行与守卫 109–126 行都是先看插入位置。UR-051 后，P4 又在 `profile/doc-table-paragraph-guard.ts:60-99` 检查变更后的段落。新图片另经 `doc-images/image-place.ts:46-54`、`image-flow.ts:78` 和 `image-policy.ts:129` 核对落点。CX6 对应移动已有内容的命令。
- **补丁与跨编辑器回归**　对照 P3 补丁增量与已安装实现。docs-ui 的 UR-045、046、047、049、051，design 的 UR-048 和 find-replace 的 UR-053 在 ES、CJS 有相应修改。drawing-ui 的 UR-050、ui 的 UR-052 按 ADR-022 仅改 ES。聚焦、撤销和回车的表格侧用例分别见 `tests/e2e/specs/editor/dialog-focus.spec.ts`、`panel-editor-undo.spec.ts`、`features.spec.ts:130` 起，组字另有 `ime.spec.ts`。这些覆盖不包含 CX7 两栏交错。
- **加载与断网**　`apps/web/vite.config.ts:65-77` 的两类构建都关闭模块预加载。ADR-008 第 74–76 行记录冷缓存、往返 50 毫秒时文档可读约晚 0.3 秒，平台页约晚 0.14 秒。本轮未复测。平台的后台维护失败由 `apps/web/src/shared/lib/draft-maintenance.ts:21` 捕获，等重新打开再试。首屏用例验证后续导航或刷新，不保证当前文档内任意失败的动态导入可原地重试。DEF-096 助手（`tests/e2e/support/connection-click.ts:26-46,121-166`）看到已开始或没有离线说明时不重试，认出被忽略才记注解、等恢复并再判一次。短暂误报离线确实可能掩盖第一次点击失效，P3 设计第 265–267 行已经明确，保留该限制，不重复列项。
- **崩溃恢复与打开文件**　`tests/e2e/support/crash-probe.ts:140-142,168-172` 在登记前要求删库成功。`tests/e2e/specs/crash/indexeddb-restore.spec.ts:45-90` 先有库，再验库不存在、恢复提示、内容完整性、拒绝旧序号和继续写入。旧镜像与真实正文另见 `indexeddb-restore-stale-mirror.spec.ts:55-75` 和 `editor-recovery.spec.ts:180` 起。这些验证了丢库后的恢复，浏览器是否自行删库由 CX9 所述独立用例观察。`tools/test-resources/lifecycle.py:213,287-347` 仅在 Darwin 加认星号加三位 ASCII 数字，仍校验文件记录并将名字交给路径检查。未发现接受这类描述符本身会忽略打开文件。

## 附录　待运行的回归用例

### A　放入 `tools/test-resources/test_open_path_resolution.py` 的 `OpenPathResolutionTests`

复用现有假 lsof 和临时目录。用钩子固定两条记录之间的改指时机。改前最后一个断言得到空列表，逐条解析会命中第二条。若采用变化时拒绝清理的做法，改为断言明确的检查失败。

```python
    def test_alias_retargeted_during_one_listing(self):
        old = self.outside / "old"
        old.mkdir()
        alias = self.outside / "alias"
        alias.symlink_to(old, target_is_directory=True)
        for path in (old / "first", old / "second", self.owned / "second"):
            path.write_bytes(b"")
        first, second = str(alias / "first"), str(alias / "second")
        factory = lifecycle.path_resolver

        def interleaved():
            resolve = factory()
            def one(name):
                result = resolve(name)
                if name == first:
                    replacement = self.outside / "new"
                    replacement.symlink_to(self.owned, target_is_directory=True)
                    replacement.replace(alias)
                    self.assertEqual(Path(second).resolve(), self.owned / "second")
                return result
            return one

        with patch.object(lifecycle, "path_resolver", interleaved):
            self.assertEqual(self.listed([first, second]), [second])
```

### B　放入 `tests/e2e/support/chrome-clones.test.ts` 第一个 describe

只核对纯函数，不碰真实 Chrome。改前两个名字都出现在 remove 中。

```ts
  it('两份新克隆，另一启动也已崩溃，无法判断归属', () => {
    const names = [...before, 'code_sign_clone.bbbbbb', 'code_sign_clone.cccccc']
    const decision = clonesOfLaunch(launch, names, [])
    expect(decision.remove).toEqual([])
    expect(decision.note).toBeTruthy()
  })
```

### C　放入 `tests/e2e/specs/doc-editor/slash.spec.ts` 第 651 行起的策略开启组

改前正文已有 `/a`，菜单仍在，回车后缺少新的段落标记。用例先验证第二字真的进了正文。

```ts
test('只有 input 的第二个字关掉斜杠菜单，回车换段', async ({ page }) => {
  await openDocAll(page, 'slash-input-only')
  const at = await emptyParagraphAfter(page, '正文段落')
  const base = await stream(page)
  await page.keyboard.type('/')
  await expect(slashMenu(page)).toBeVisible()
  await dispatchImeGroups(page, [[{ type: 'input', inputType: 'insertText', data: 'a', isComposing: false }]])
  await expect.poll(() => stream(page)).toBe(inserted(base, at, '/a'))
  expect.soft(await slashMenu(page).count()).toBe(0)
  await page.keyboard.press('Enter')
  await expect.poll(() => stream(page)).toBe(inserted(base, at, '/a\r'))
})
```

### D　同一文件同组，使用其已有的输入助手

先用合成事件隔离“没有 end”这个前提。改前预计标志仍在，后续 `x` 不进正文。另需在真实 Safari 与 Chrome 中按开始组字、移焦、回到原处、切英文键入的顺序核对，只记录事件类型、目标是否相同和 end 是否到达。若收到了 end，该轮不能作为无 end 的现场证据。

```ts
test('组字失焦而没有 end，重新聚焦后普通键入仍有效', async ({ page }) => {
  await openDocAll(page, 'ime-blur-no-end')
  const at = await emptyParagraphAfter(page, '正文段落')
  const base = await stream(page)
  await dispatchImeGroups(page, composingGroups(['n', 'ni']))
  await expect.poll(() => stream(page)).toBe(inserted(base, at, 'ni'))
  await page.evaluate(() => {
    const el = document.activeElement
    if (!(el instanceof HTMLElement) || !el.id.startsWith('__editor_'))
      throw new Error('焦点未在正文输入框')
    el.blur()
    el.focus()
  })
  await expect.poll(() => focusInInput(page)).toBe(true)
  const before = await stream(page)
  await page.keyboard.type('x')
  await expect.poll(async () => (await stream(page)).split('x').length)
    .toBe(before.split('x').length + 1)
})
```

### E　放入 `tests/e2e/specs/doc-editor/slash.spec.ts` 第 651 行起的组

在已有的 `../../support/sheet.ts` 导入中加 `createDocumentThroughApi`。固定调用 SDK 的整篇全选命令，避免把平台修饰键的差异混入断言。普通字是对照。改前斜杠一组会多一个空段并打开菜单。

```ts
for (const key of ['a', '/']) {
  test(`全选两个空段再键入 ${key} 应只剩一个段落`, async ({ page }) => {
    await loginThroughApi(page, await createUser('slash-empty-all', '作者'))
    const id = await createDocumentThroughApi(page, 'doc')
    await openAndEnterEditing(page, id, 'steady')
    await focusDoc(page)
    await page.keyboard.press('Enter')
    await expect.poll(() => stream(page)).toBe('\r\r\n')
    await wait(page, QUIET_MS)
    expect(await executeDocCommand(page, 'doc.command.select-all', { wholeDocument: true }))
      .toEqual({ result: true })
    await page.keyboard.type(key)
    expect.soft(await slashMenu(page).count()).toBe(0)
    await expect.poll(() => stream(page)).toBe(`${key}\r\n`)
    expect(await sdkMenu(page)).toEqual(NO_SDK_MENU)
    await wait(page, QUIET_MS)
    await undoByShortcut(page)
    await expect.poll(() => stream(page)).toBe('\r\r\n')
  })
}
```

### F　放入 `apps/web/src/editor/profile/doc-table-guards.test.ts` 已有的两个 describe

第一段放在第 207 行的段落拖动组。改前真正缺省的对照通过，空串得到 undefined。

```ts
it('省略与空串均指当前文档', () => {
  const omitted = block(18, 21, 7)
  delete omitted.unitId
  expect(docTableGuardVerdict(ID, omitted, scene())).toEqual(IMAGE_IN_TABLE)
  expect(docTableGuardVerdict(ID, block(18, 21, 7, ''), scene())).toEqual(IMAGE_IN_TABLE)
})
```

第二段放在第 146 行的浮动图片组。改前同样得到 undefined。

```ts
it('浮动图片平移没有只重画的分支', () => {
  const args = change(12, size(120, 80), { needRefreshDrawings: true })
  expect(docTableGuardVerdict(TRANSFORM, args, scene())).toEqual(IMAGE_MOVED_IN)
})
```

另在 `tests/e2e/specs/doc-editor/tables.spec.ts` 复制第 386–429 行整条并改名，仅替换第 415 行，保留取消记录和快照核对。改前预期缺少取消记录。

```ts
expect(await executeDocCommand(page, 'doc.command.move-block', {
  ...move(imageParagraph), unitId: '',
})).toEqual({ result: false })
```

### G　放入 `tests/e2e/specs/doc-editor/find-replace.spec.ts` 的 US-M6-07 组

用现有 Playwright 时钟把三次输入放在同一窗口，随后放开时间等到节流结束。改前预期旧的六处仍可替换，确认后正文中“旧词”被换掉。修复后应保持原文。若设计选择在点击时重查，允许按钮可点，但应避免执行旧查询。

```ts
test('快速轮换两栏，替换全部不能沿用旧查询', async ({ page }) => {
  await page.clock.install()
  await openSample(page, 'dfr-stale-query')
  const original = await stream(page)
  const mark = await docCommandMark(page)
  await page.keyboard.press('Control+H')
  await waitForDocCommand(page, mark, { phase: 'executed', id: 'ui.operation.open-replace-dialog' })
  await findInput(page).fill(TERM)
  await pressInFind(page, 'Enter', 'ui.operation.go-to-next-match')
  await currentIndex(page, 6)
  const all = findDialog(page).getByRole('button', { name: '替换全部', exact: true })
  await expect(all).toBeEnabled()
  const absent = '无此匹配XYZ'
  expect(original).not.toContain(absent)
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1500))
  try {
    await replaceInput(page).fill('新')
    await findInput(page).fill(absent)
    await replaceInput(page).fill(REPLACEMENT)
  } finally {
    await page.clock.resume()
  }
  await wait(page, 600)
  await expect(findInput(page)).toHaveValue(absent)
  if (await all.isEnabled())
    await replaceAll(page, 6) // 反证用，沿用助手核实确实替换了旧词的六处
  expect(await stream(page)).toBe(original)
})
```

上面条件分支用于定位当前实现。正式回归若按钮改为直接禁用，改用 `await expect(all).toBeDisabled()` 代替该分支。

### H　放入 `tests/e2e/specs/foundation/first-load-blip.spec.ts`

加入以下助手。第 97–99 行改为调用 `await failEntry(page, relay, 'editor.html', '/documents/' + documentId)`，107–109 行用 `await failEntry(page, relay, 'index.html', '/')`。后面的恢复与刷新保持原样。反证时仅让中继截断 CSS。只要样式来自 assets，旧的非空断言会通过，下面的入口断言会失败。

```ts
async function failEntry(page: Page, relay: BlipRelay, key: string, url: string) {
  const manifest = JSON.parse(await readFile(MANIFEST, 'utf8')) as Record<string, Chunk>
  const entry = manifest[key]
  if (!entry)
    throw new Error('入口不在清单内')
  const script = '/' + entry.file
  const failed: string[] = []
  page.on('requestfailed', req => {
    if (req.resourceType() === 'script')
      failed.push(new URL(req.url()).pathname)
  })
  relay.blip(isAsset) // 反证时换成 path => isAsset(path) && path.endsWith('.css')
  await page.goto(url)
  expect(relay.dropped()).toContain(script)
  await expect.poll(() => failed, { timeout: 30_000 }).toContain(script)
}
```

### I　放入 `tests/e2e/specs/crash/indexeddb-log.spec.ts`

在第 125 行起的组内添加。第一条沿用测试专用的空白页。改前两次结果完全相等，第二条也会把名称判错。

```ts
test('同名键内容不同应能分辨', async ({ crashTool }) => {
  const { page } = await crashTool.launch()
  await openStoragePage(page)
  await put(page, 'nerve-crash-log-a', { k3: 'x'.repeat(200) })
  const before = await contents(page)
  await put(page, 'nerve-crash-log-a', { k3: 'y'.repeat(200) })
  expect(await contents(page)).not.toEqual(before)
})

test('诊断文字提到另一个异常不改变实际错误名', () => {
  expect(errorName('AbortError: expected UnknownError')).not.toBe('UnknownError')
})
```

### J　放入 `tools/test-resources/test_ci_mac_network.py` 的 MacNetworkTests

以下两条仅使用该类的假时钟、假命令与假连接。第一条在第 59.5 秒开始最后一次尝试，到 60.5 秒才成功。改前返回 0 且写入状态。

```python
    def test_pin_rejects_a_success_after_deadline(self):
        start = self.mac.now
        def late_success():
            if self.mac.now - start < network.SETTLE_SECONDS - 0.5:
                return False
            self.mac.sleep(1)
            return True
        self.mac.reachable = late_success
        code, text = self.execute("pin")
        self.assertEqual(code, 1, text)
        self.assertIn("已改回 DHCP", text)
        self.assertFalse(self.state.exists())
```

### K　同一文件同一类

改前收尾返回 0，报告空的 drops。旧断开的时刻与开始时刻在同一个整秒内。

```python
    def test_previous_drop_in_same_second_is_not_our_control(self):
        self.mac.sleep(0.75)
        saved = self.pinned()
        self.mac.log_lines = LOG_HEADER + self.mac.drop(saved["beganAt"] - 0.5, 0.1)
        self.mac.sleep(7200)
        code, text = self.execute("check")
        self.assertEqual(code, 1, text)
        self.assertEqual(self.annotations(text, "warning"), [network.INCOMPLETE_LOG])
        self.assertNotIn("drops", json.loads(self.annotations(text, "notice")[0]))
```
