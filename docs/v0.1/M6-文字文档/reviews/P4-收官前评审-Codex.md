Codex（GPT-6）｜2026-12-28｜NerveOffice M6-P4 `eab9060d..bea53449`，按 `4842daaa` 复核｜不通过

## 结论摘要

**不通过。阻断 1 条，重要 3 条，一般 6 条。** 建议先修 CX3。用户在表格中拖选整行或整表后粘贴，如果片段在清洗阶段才变空（例如多段内容只含外站图片），SDK 仍会补上回车并替换选区。正文里的原数据随之消失，自动保存也会接收这个结果。现有用例验证了文字选区下的空粘贴和矩形选区下的有效粘贴，漏掉了两者交叉的情况。

另有三项应在收官前修复。CX1 会在粘贴失败时截断原先的多步重做。CX6 会把网页隐藏行组里的文字和图片带进文档。CX7 允许上传完成后覆盖用户刚改过格式的选区。

P4 合入区间共 39 个提交、333 个文件（+26,816 / −1,456），沿用户操作追查关键路径，按 HEAD 复核后续修改，并对照 P4、P6 既往评审与延期登记去重。10 条均为静态确认，包含按给定事件或报告输入可判定的分支。未运行附录用例、测试、构建、浏览器或容器，未联网。未将已有门禁的通过记录作为本文用例的复验证据。

> 主审的处理（2026-12-28）：10 条都属实，都已修复。每条先看到失败再改，见问题清单的最后两列与 [P6 实施记录](P6-实施记录.md)。编辑器与粘贴的单元测试合计改前 20 条失败，改后编辑器的 3,754 条全部通过。

## 检查项

下文 ED 指 `apps/web/src/editor`。SDK 的包名指 `apps/web/node_modules/@univerjs/<包名>/lib/es/index.js`。其余位置从仓库根目录起算，同一模块内省略重复目录。行号对应 `4842daaa`。

| 检查项 | 结论与依据 |
|---|---|
| 正确性与边界条件 | CX1、CX3–CX7、CX9。核对 HTML、平台片段、纯文本到 inner-paste 的路径，追到选区剪切、撤销和保存。另核对 ED/doc-tables/table-change.ts:76–169 的增删与合并范围、doc-images/image-float.ts:63–115 的段落落点和历史合并、image-policy.ts:214–220 的选图与按键接线。 |
| 模块边界与依赖方向 | ED/internal-api/doc-clipboard.ts:35–38、77–96 集中接入剪贴板私有接口。CX2 的捕获监听和服务包装器都在 SDK 解析粘贴方式之前分流。链接规范由 contracts 共享。SDK 补丁构建范围见下。 |
| 测试是否真的钉住行为 | CX3、CX5、CX7–CX10。tests/e2e/support/doc-paste.ts:13–16 读取共用样本，paste.spec.ts:82–106 经 support/doc-read-only.ts:153–165 向焦点元素派发 paste，能走产品代码。doc-paste.ts:33–69 替换系统剪贴板，不能证明系统会提供哪些格式。Linux 结果会拒绝非零退出、失败、重试通过和未执行的普通测试，见 tools/src/deploy/linux-browser.ts:108–158、linux-browser-cli.ts:427 和 tools/test-resources/linux_browser_evidence.py:289–319。分片核对见 CX10。 |
| 编辑权、只读与本机数据等业务规则 | ED/doc-editor.ts:318–326、508–512 安装只读守卫、在停止输入时收尾。ED/doc-content.ts:47–63、72 与 doc-paste/paste-policy.ts:48–53 区分阅读和编辑。ED/doc-images/image-policy.ts:224–241 取消在途任务。已上传且未引用的图片按计划书 §8.5 第 747 行走宽限期回收。CX3、CX7 的错误写入发生在有编辑权时。 |
| 文档与代码是否一致 | S4 §4.2 见 CX4，S5 §3 见 CX2，S6 §5 见 CX5–CX7、CX9。表格缺段由 ED/doc-table-paragraphs.ts:26–39、profile/doc-table-paragraph-guard.ts:61–99 与 doc-normalize.ts:140 起处理。S2 第 88 行明确允许服务端接收这类可修复内容。 |
| 资源与性能 | CX8 的张数限制晚于解码。CX2、CX6 另有不必要的上传。未实测峰值内存、排版耗时和浏览器交互延迟。 |

**补丁与跨模块核对**　按 ADR-010:668–694，docs-ui 的 UR-061、062、063、075、080 有 CJS 和 ES 两份对应修改，见 `patches/@univerjs__docs-ui@1.0.1.patch` 第 11/341、56/386、122/452、144/474、172/502、281/611、301/631 行。drawing-ui、ui 和 engine-render 的本批运行时代码按约定只改 ES。表格侧有 `tests/e2e/specs/editor/paste-images.spec.ts:111` 的单元格编辑器与编辑栏对照、`capabilities-formatting.spec.ts:153` 的长词回归。UR-065 共用浮层末次位置有 `ED/internal-api/ui-canvas-popup-last-position.test.tsx`，这项单测只证明共用机制。

**链接与资源核对**　ED/link-address.ts:6–25、`packages/contracts/src/documents/link-address.ts:180、326–338` 和 `apps/api/src/modules/documents/snapshot-doc-rules.ts:139–146、212–233` 复用地址判定，保存还核对资源。文字文档入口另拒绝文内锚点，新标签使用 noopener,noreferrer。ED/doc-links/link-model.ts:49–66 合并相邻同标识同地址的区间，link-policy.ts:113–134 按整条更新或移除，core:13943–13969 处理区间合并与拆分后的标识。未发现需单列的新问题。

## 问题清单

| 编号 | 严重度 | 类别 | 位置（文件:行） | 问题与影响 | 证据与等级 | 复现方法 | 建议 | 处理 | 复验证据 |
|---|---|---|---|---|---|---|---|---|---|
| CX1 | 重要 | 潜在缺陷 | ED/internal-api/doc-clipboard.ts:77–96 | 排版失败后原有重做只剩最近一项。用户为比较版本连续撤销几步，试贴失败后无法再把后面的修改恢复。 | 静态确认。core:25615–25616、25736–25742 将两次撤销逐项压入重做栈。包装器在 81–82 只记栈顶。失败前的写入经 core:25671–25676 清空整个重做栈，25752–25761 的 rollback 只撤回新项。包装器 92–95 再压回一项，余项已无来源。docs-ui:8627–8630 只在切换粘贴方式时需要重做一项，普通粘贴也走同一包装器。 | 附录 CX1 | 在适配层为写入建立完整的历史检查点，失败时连同两栈和状态计数一起恢复。覆盖历史容量刚满的情形，core:25696–25699 还会淘汰最早的一项。 | 已修复。写进去之前记下这份文档的两摞历史，退回时整个放回（`keepHistory`），历史满了被挤掉的最早一步也在。历史服务里没有这两摞时，打开编辑器就报错。 | 连撤几步之后试贴失败、历史刚满两种，改前失败，改后通过。 |
| CX2 | 一般 | 逻辑链断裂 | ED/doc-paste/paste-policy.ts:134–165 | “仅保留文本”快捷键遇到图片文件或含内嵌图的 HTML 时仍可能启动上传。只有图片文件和纯文本时还会用图片取代文本。 | 静态确认（事件载荷条件见附录）。docs-ui:25428–25431 在按键时记下 text，24809–24821 向 legacyPaste 传的事件没有 mode。ED/internal-api/doc-clipboard.ts:35–38 先交平台分流，此时 141 和 152 判断的 mode 都是 undefined。实际键盘的仅文件分支更早在 ED/doc-images/image-transfer.ts:31–39、49 和 ED/doc-content.ts:53–56 捕获并插图，连服务也不会到达。图文分支先上传，直到调用 next 才在 docs-ui:8597–8603 读取实际模式。违反 S5 §3。 | 附录 CX2 | 在同一处先解析并消费本次模式，把显式模式传给分流和后续 SDK 调用。覆盖按键产生的隐式模式及下一次普通粘贴。 | 已修复。分流之前先看服务上记着的“下一次只要文字”，定下这一次的方式，再明写着交给 SDK；图片文件的那个入口也看它。 | 单元测试改前失败，改后通过：带内嵌图的 HTML、只有图片文件的，都不上传；记着的只管一次，下一次普通粘贴照常。 |
| CX3 | 阻断 | 潜在缺陷 | ED/doc-paste/paste-policy.ts:94–103，ED/doc-paste/paste-clean.ts:46–71，docs-ui:8836–8857、9152–9161 | 选中整行或整张表再粘贴，清洗后什么也不剩仍可能删除原行或整表。操作被当成成功，后续自动保存会保留这次删除。 | 静态确认。平台已算出 empty，命令前却只检查补段后的字符串。纯矩形选区没有文字范围，SDK 在清洗之后补入一个回车，空检查失效。完整链见附录。 | 复制只有一张图的文档片段，选中另一张表第一整行再粘贴。整表示例见附录。 | 让每次写入把清洗结果传到对应命令，直接按语义为空取消。不要根据补段之后的字符数决定。校验正文、表格属性、撤销栈和重开结果。 | 已修复，这一条先修。按清洗的结果认“什么也不剩”：SDK 补段落结尾补的就是交给它的那一份正文，命令执行之前按这一份取消。 | 浏览器里属实：改前在 Chromium 上，选中整张表格再粘贴只有外站图片的内容，表格被删掉。改后 Chromium、Chrome 通过：选中整行、整张表格各一条（`table-merges.spec.ts`），内容不变，照常说明。 |
| CX4 | 一般 | 潜在缺陷 | ED/doc-images/image-place.ts:93–114，ED/internal-api/doc-offsets.ts:9–11、72–83 | 图片上传期间，选中跨过预定位置的文字做替换，失败回滚后正文复原，图片却落到替换区边界。普通删选区再撤销也会发生。 | 静态确认。ED/doc-images/image-flow.ts:63–82 在上传前登记位置，上传完取 spot。每次变更都把新偏移覆盖到旧值。docs:1267–1279、core:17087–17088、16848–16862 将删除区间内所有位置折到同一边界，逆操作无法恢复区间内的相对位置。ED/doc-images/image-policy.ts:125–138 据此插图。S4 §4.2 的“一去一回”仅对未覆盖锚点的编辑成立。 | 附录 CX4，现有 image-policy.test.ts:309–325 只在锚点之前插字。 | 粘贴写入前为在途任务保留位置、替换范围及跟随状态，回滚时恢复。对撤销删除也按对应历史项恢复锚点。 | 已修复。位置旁边的字被一起删掉时，记下删之前的正文与位置；正文又回到那个样子就放回原处，最多记 20 次。 | 退回粘贴、删掉再撤销两种，改前失败，改后通过。 |
| CX5 | 一般 | 潜在缺陷 | ED/doc-paste/html-tables.ts:65–67、80–103、145–163 | 分组表格的跨行单元格会侵入下一组，后续数据移到错误列，可能凭空多出一列。 | 静态确认。ED/doc-paste/html-blocks.ts:356–375 将整表交给 readHtmlTable。visibleRows 抹掉行组边界，placeCells 把 rowspan=0 延长到全表末尾，下一组首格在 89–90 跳过已占列，151–163 以此建网格。html-blocks.test.ts:279–290 甚至预期 thead 中的格子覆盖 tbody。 | 附录 CX5，两组各两列，改前得到三列。 | 以 thead、各 tbody、tfoot 为边界计算行跨度，先算原行覆盖，再投影到可见行。修正跨组样本，保留同组跨行用例。 | 已修复。跨行（含 `rowspan="0"`）只到所在行组的末尾。原来那份 `thead` 跨进 `tbody` 的样本与浏览器显示的不一样，改成同一组里跨行。 | 改前失败（多出一列），改后通过。 |
| CX6 | 重要 | 潜在缺陷 | ED/doc-paste/html-tables.ts:65–67、145–146，ED/doc-paste/html-blocks.ts:356–375 | 网页表格用 hidden 或 display:none 隐藏整个行组时，粘贴会带入看不见的文字。单格表拆开时，隐藏的内嵌图片也会送去上传。 | 静态确认。html-blocks.ts:276–308 遇到 table 就转入表格分支。table.rows 包含隐藏组的行，visibleRows 只对 tr 和单元格自身调用 html-style.ts:41–43 的判断。html-blocks.ts:390–401 只从祖先取样式，直接读格内子节点。单格时 362–366、416–425 把图列入正文图片，457–460 和 inline-images.ts:17–29 将它交给 paste-policy.ts:152–164，ED/doc-images/image-flow.ts:106–121 在可上传时调用 io.upload。R17 已覆盖行和格自身，遗漏行组。 | 附录 CX6 | 在 visibleRows 内一并过滤所属行组，让保留表格、拆成文字、上传前预读共用结果。 | 已修复。所在的行组隐藏时，整行不要，文字、图片、上传前的预读用同一份结果。 | `hidden` 与 `display:none` 各一条，改前失败，改后通过。 |
| CX7 | 重要 | 潜在缺陷 | ED/doc-paste/paste-policy.ts:131–132、155–165，ED/internal-api/doc-offsets.ts:64–68 | 选字后粘贴图文，等图片上传时给原选区加粗，等候结束后粘贴仍会覆盖刚改过的内容，且没有“请再粘贴一次”的提示。 | 静态确认。155–157 先返回，ED/doc-images/image-flow.ts:106–121 逐张传完才回调。期间 docs-ui:6502–6514、6639–6669、6688–6715、6750–6760 用 RETAIN 只改 textRuns，保留原选区。place 只比偏移对与 dataStream，158 放行。docs-ui:8597–8603、8657–8668 在此时才开始处理，8836–8860、5225–5233、5318–5334 替换当前选区。S6 §5.4 规定正文变化应取消。paste-policy.test.ts:251–262 仅测插字和移动光标。 | 附录 CX7 | 取上传开始时的正文版本和选区。任何正文改动包括格式变更都递增版本，提交前复核。可复用 doc-offsets.ts 的正文变更通知。 | 已修复。上传期间正文每变一次都算（只改样式的也算），或者选区变了，就不贴，说明原因、请再粘贴一次。 | 等上传时给选区加粗的一条，改前失败，改后通过。 |
| CX8 | 一般 | 设计不合理 | ED/doc-paste/inline-images.ts:17–29，ED/doc-paste/data-images.ts:16–38 | 只传前十张，主线程却先把所有内嵌图片解码并同时留在内存里。复制图多的长文时，处理量和峰值内存随全部图片数据增长。 | 静态确认。ED/doc-paste/paste-policy.ts:137、152 对图文调用 inlineImages。ED/images/image-input-policy.ts:77–81 对超长 HTML 直接视为有正文。flatMap 里逐张执行 atob 与 Uint8Array.from，全部完成才 slice。ED/images/platform-image-io.ts:86–94 与 image-input-policy.ts:27–29 到上传前才检查单文件大小。inline-images.test.ts:74–78 只计文件和丢图数。未测耗时或峰值。 | 附录 CX8 | 收满十张即停止提取文件。单张解码前先按规范化后的编码长度排除过大输入，保留后续转换对未带入图片的计数。 | 已修复。收满 10 张就不再解码后面的；按编码的长度算出解码之后会超过 5 MiB 的，不解码。 | 改前失败，改后通过。没有量内存：最多同时留 10 张、每张不超过 5 MiB。 |
| CX9 | 一般 | 潜在缺陷 | ED/doc-paste/html-lists.ts:34–41、60–62、74、94–104，ED/doc-paste/clean-styles.ts:104–108 | 网页编号在中途重置为 0 时，粘贴后仍接着先前的数编。例中的 7、0、1 变为 7、8、9。首项从零开始同样受影响。 | 静态确认。转换接受 0，写入 SDK 的起点偏移 −1，下一项按已接续省略起点。ED/doc-paste/doc-fragment.ts:47–58 保留该值。paste-policy.ts:88–95 再经 paste-clean.ts:52–55、body-blocks.ts:158–166 读回，cleanBullet 只收非负数，丢掉 −1。engine-render:16028–16049、15824–15835、15695–15697 沿用前一项的计数与偏移。html-blocks.test.ts:165–176 只核对清洗前的列表。此处无需按回车，与 S6 §5.2 登记的限制不同。 | 附录 CX9 | 让十进制起点的转换和清洗使用一致的取值范围。若不能保留 0，按不支持的编号转为可见文字，并处理后续续号。 | 已修复。清洗认得从 0 起的编号（SDK 记成 −1）。 | 7、0、1 的样本改前变成 7、8、9，改后照原来的编号。 |
| CX10 | 一般 | 逻辑链断裂 | tools/test-resources/linux_browser_evidence.py:57–68、104–109、289–319、506–523 | WebKit 第一片的成功报告放到第二片，结果校验仍算通过。能证明预定命令齐全，缺少对实际报告片号的核对。没有证据表明已有运行漏跑。 | 静态确认。391–420 核对命令，506–518 核对独立运行编号并逐份判定。三片的项目名都是 webkit，计数只和当份报告比较。tests/e2e/playwright.config.ts:52–65、138 设定实际分片，已装 playwright 1.64.1 的 lib/runner/index.js:4244–4250、4424–4426 会将 shard 写入 JSON，但 report_safety.py:49–68 与 validate_full 都不核对。test_linux_browser_evidence.py:18–28、392–409 甚至用三份无片号的同样样本验证成功。 | 附录 CX10 | 按组定义核对 config.shard 的 current 与 total，未分片组核对为空。保留现有退出码、回执、失败与跳过检查。 | 已修复。报告里的片号与该跑的那一段核对；没有分片的一段，报告里也不能有片号。 | 5 处改前失败，改后 28 条通过。 |

## 附录　复现用例

### CX1

加在 `ED/doc-paste/paste-policy.test.ts`，复用该文件 50–104 行的真实剪贴板、排版和一次性失败注入。从 `@univerjs/core` 增加导入 IUndoRedoService。改前预期失败后重做项数降到 1，第二次重做返回 false。此断言检查原历史，不要求重做失败的粘贴。

```ts
it('粘贴排版失败保留原有的两步重做', async () => {
  const { doc, paste, stream, breakLayout } = open()
  expect(await paste({ text: '一' })).toBe(true)
  const first = stream()
  expect(await paste({ text: '二' })).toBe(true)
  const second = stream()
  expect(doc.undo()).toBe(true)
  expect(doc.undo()).toBe(true)
  expect(stream()).toBe('甲乙\r\n')
  const history = injectorOf(doc.univer).get(IUndoRedoService)
  expect(history.getUndoRedoStatus(UNIT).redos).toBe(2)
  breakLayout()
  expect(await paste({ text: '试贴' })).toBe(false)
  expect(stream()).toBe('甲乙\r\n')
  expect.soft(history.getUndoRedoStatus(UNIT).redos).toBe(2)
  expect(doc.redo()).toBe(true)
  expect(stream()).toBe(first)
  expect(doc.redo()).toBe(true)
  expect(stream()).toBe(second)
  expect(doc.redo()).toBe(false)
})
```

### CX2

加在 `ED/doc-paste/paste-policy.test.ts`。用服务的按键状态与没有显式 mode 的事件还原键盘路径。改前两个分支分别调用 insertFiles 和 upload。浏览器是否会给快捷键事件附文件或 HTML 取决于来源和浏览器，本例只判断收到这些格式时的产品行为。

```ts
it.each([false, true])('快捷键指定纯文本时不上传，图文混排 %s', async mixed => {
  const { service, paste, insertFiles, upload, stream } = open()
  service.setNextPasteMode('text')
  await paste({
    text: '保留',
    html: mixed ? `<p>保留${DATA_IMAGE}</p>` : '',
    files: mixed ? [] : [new File(['x'], 'a.png', { type: 'image/png' })],
  })
  expect(insertFiles).not.toHaveBeenCalled()
  expect(upload).not.toHaveBeenCalled()
  expect(stream()).toBe('甲保留乙\r\n')
})
```

### CX3

加在 `ED/doc-paste/paste-policy.test.ts`。沿用 130–139 行的表格和矩形选区，换掉粘贴内容。第一例是本平台图片，第二例是已有 R16 测试里的多段外站图片。改前两例均预期能观察到 inner-paste 收到一个回车，原第一行或原表被删除。用例要求修复后整个文档和历史都不变。

1. 鼠标在同一张表内从一格拖到另一格时，docs-ui:2859–2881 只加入矩形范围。2661–2700、3114–3126 根据首末行列判定并传递 spanEntireRow、spanEntireTable。`ED/testing/doc-layout.test-support.ts:376–379` 不传额外文字时只有矩形选区。docs:119–131 分开返回两种范围。docs-ui:8666–8683 在清洗**之前**检查输入长度。图片占位或多个空段有长度，能够通过该检查。
2. 第一例由 `ED/internal-api/doc-offsets.ts:38–40`、`ED/doc-paste/paste-policy.ts:84–85` 判为粘入单元格。`ED/doc-paste/paste-blocks.ts:124–127` 去图。第二例在 `ED/doc-paste/html-blocks.ts:416–426` 计入丢失图片。`paste-clean.ts:60–71` 两种都置 empty，`doc-fragment.ts:107–121` 在没有块的情况下交回空字符串。
3. docs-ui:8818–8823 调完钩子，8836–8844 仍可从矩形选区取得落点。9148–9161 对空串判定未到段尾，对空文字选区数组执行 every 得到 true，追加回车。8856–8868 发命令，ED/doc-paste/paste-policy.ts:99–103 的空串判断放行。
4. docs-ui:5202–5228、5622–5633 生成剪切，5549–5593 删除整表或整行和对应属性，5346–5364 连回车一起写入。ED/profile/doc-table-paragraph-guard.ts:62–70 不拦结构合法的结果。成功返回时 ED/internal-api/doc-clipboard.ts:83–84 不会回滚。
5. ED/doc-editor.ts:318–326、493–495 连接文字文档的计数器。ED/profile/doc-profile.ts:109 只排除清除图片变换框，ED/change-tracking/change-classifier.ts:31–48、change-counter.ts:26–40 对这次正文变更递增序号并通知。`apps/web/src/features/document-editor/autosave.ts:815、727–733、707–717、482–490、536` 调度捕获与上传。后续保存成功就会保留误删结果。

```ts
it.each([false, true])('清洗为空不能删除矩形选区，整表 %s', async whole => {
  const dataStream = `${tableOf(['一', '二'], ['三', '四'])}后面的字\r\n`
  const h = open({ dataStream })
  h.selectCells('一', whole ? '四' : '二',
    whole ? { spanEntireTable: true } : { spanEntireRow: true })
  const before = structuredClone(h.doc.snapshot().tableSource)
  const ok = await h.paste(whole
    ? { html: `<p>${THIRD_IMAGE}</p><p><br></p><p>${THIRD_IMAGE}</p>` }
    : { internalJson: docFragment({
        body: { dataStream: '\b', customBlocks: [{ startIndex: 0, blockId: 'd' }] },
        drawings: { d: { drawingType: 0, source: ASSET,
          docTransform: { size: { width: 80, height: 60 } } } },
      }) })
  expect.soft(h.written).toEqual([])
  expect.soft(h.stream()).toBe(dataStream)
  expect.soft(h.doc.snapshot().tableSource).toEqual(before)
  expect.soft(ok).toBe(false)
  expect(h.doc.undo()).toBe(false)
})
```

浏览器复核加在 `tests/e2e/specs/doc-editor/table-merges.spec.ts` 的 224 行附近，放在 UR-080 的 @test-build 组内。从 `../../support/doc-messages.ts` 导入 docMessages 和 recordDocMessages。先用复制结果证明选中整表，再等到处理粘贴的消息，避免在命令执行前就核对正文。改前预期选中的四格消失，消息只说明少了图片。改后要求原表保留，保存重开也一样。

```ts
test('US-M6-11 跨格拖选整张表后粘贴空结果不删表', async ({ page }) => {
  const html = '<table><tr><td>甲</td><td>乙</td></tr><tr><td>丙</td><td>庚</td></tr></table>'
  const id = await openWithTable(page, 'paste-empty-rect', html)
  await recordClipboard(page)
  const before = await stream(page)
  const grid = [['甲', '乙'], ['丙', '庚']]
  expect(await drawn(page)).toEqual(grid)
  await dragAcrossCells(page, await after(page, '甲'), await after(page, '庚'))
  await wait(page, QUIET_MS)
  const copy = await copySelected(page)
  expect(copy.text.replaceAll(/\P{Script=Han}/gu, '')).toBe('甲乙丙庚')
  await recordDocMessages(page)
  const picture = '<p><img src="https://third.example/a.png" width="90" height="90"></p>'
  expect(await pasteIntoDoc(page, { html: picture + '<p><br></p>' + picture, text: '' })).toBe(true)
  await expect.poll(async () => (await docMessages(page)).length).toBeGreaterThan(0)
  expect(await stream(page)).toBe(before)
  expect(await drawn(page)).toEqual(grid)
  expect((await docMessages(page))[0]).toContain('没有可以粘贴的内容')
  await expectSavedAndReopened(page, id)
  expect(await drawn(page)).toEqual(grid)
})
```

### CX4

加在 `ED/doc-images/image-place.test.ts`。用这个文件现成的 documentOf 和 CARET，把替换与逆替换发给真实的偏移换算。原偏移为 2，第一次换算把它折到新字末端 1，逆替换先插三字再删一字，结果为 3。改前正文一致，图片在“丙”之后。

```ts
it('撤回覆盖上传位置的替换后，图片仍在乙和丙之间', () => {
  const doc = documentOf('甲乙丙丁\r\n', [{ start: 2, end: 2 }])
  const tracker = trackDocImagePlace(CARET, doc.tracking)
  doc.select(0, 3)
  doc.edit(0, 3, '换')
  doc.edit(0, 1, '甲乙丙')
  expect(doc.tracking.dataStream()).toBe('甲乙丙丁\r\n')
  expect(tracker.spot().at).toBe(2)
  tracker.stop()
})
```

### CX5

加在 `ED/doc-paste/html-blocks.test.ts`。rowspan 为 0 时占到所在行组末尾。改前第二组的“乙”与“丙”落到第二、三列。

```ts
it('跨到组末尾的格子不挤走下一组的首列', () => {
  const html = '<table><tbody><tr><td rowspan="0">甲</td><td>1</td></tr>'
    + '<tr><td>2</td></tr></tbody><tbody><tr><td>乙</td><td>丙</td></tr></tbody></table>'
  const [block] = read(html).content.blocks
  expect(block?.kind === 'table' && block.rows.map(row => row.length)).toEqual([2, 2, 2])
  expect(lines(html).at(-1)).toBe('乙 | 丙')
})
```

### CX6

加在 `ED/doc-paste/paste-policy.test.ts`。改前预期调用一次上传，正文还出现“隐藏”。此处的 DATA_IMAGE 和上传替身只用来核对文件是否交给上传接口。实际存成附件还要通过服务端的图片校验。

```ts
it.each(['hidden', 'style="display:none"'])('跳过整个隐藏行组 %s', async attr => {
  const h = open()
  const html = `<p>可见</p><table><tbody ${attr}><tr><td>隐藏${DATA_IMAGE}</td></tr></tbody></table>`
  await h.paste({ html })
  await vi.waitFor(() => expect(h.written).toHaveLength(1))
  expect.soft(h.upload).not.toHaveBeenCalled()
  expect(h.stream()).toBe('甲可见乙\r\n')
})
```

### CX7

加在 `ED/doc-paste/paste-policy.test.ts`。沿用 251–262 行推迟上传的办法。以加粗命令同形的变更复现，先确认格式确实改了、选区没动。改前预期 committed 收到 true，原来的“甲”被替换。

```ts
it('上传期间只改了所选文字格式也应取消粘贴', async () => {
  const h = open()
  h.select(0, 1)
  const uploading = deferred<readonly UploadedDocImage[]>()
  h.upload.mockReturnValueOnce(uploading.promise)
  await h.paste({ html: `<p>新${DATA_IMAGE}</p>` })
  expect(h.upload).toHaveBeenCalledOnce()
  h.doc.mutate(JSONX.getInstance().editOp([{
    t: TextXActionType.RETAIN, len: 1,
    body: { dataStream: '', textRuns: [{ st: 0, ed: 1, ts: { bl: 1 } }] },
  }], ['body']), null)
  expect(h.doc.snapshot().body?.textRuns?.some(run => run.st === 0 && run.ts?.bl === 1)).toBe(true)
  expect(h.doc.selections()).toEqual([[0, 1]])
  expect(h.stream()).toBe('甲乙\r\n')
  uploading.resolve([{ source: ASSET, width: 30, height: 20 }])
  await vi.waitFor(() => expect(h.committed).toHaveBeenCalled())
  expect.soft(h.committed).toHaveBeenCalledWith(false)
  expect.soft(h.notify).toHaveBeenCalledWith(DOC_PASTE_TEXTS.moved)
  expect(h.stream()).toBe('甲乙\r\n')
})
```

### CX8

加在 `ED/doc-paste/inline-images.test.ts`，从 vitest 增加导入 vi。用超过占位图判断长度的样本，避开小图的额外解码。改前是 10 个文件、12 次完整解码。

```ts
it('收满十个文件后不再解码其余大图', () => {
  const data = encoded(1200)
  const html = image('png', data).repeat(12)
  const decode = vi.spyOn(globalThis, 'atob')
  try {
    expect(inlineImages(html)?.files).toHaveLength(10)
    expect(decode.mock.calls.filter(([arg]) => arg === data)).toHaveLength(10)
  }
  finally {
    decode.mockRestore()
  }
})
```

### CX9

加在 `ED/doc-paste/paste-policy.test.ts`，检查实际交到 inner-paste 的三个段落。改前第二项起点是 undefined。此例采用保留十进制零起点的修法。

```ts
it('HTML 列表中途从零重编，清洗后保留新起点', async () => {
  const h = open()
  h.select(0)
  const html = '<ol start="7"><li>甲</li><li value="0">乙</li><li>丙</li></ol>'
  expect(await h.paste({ html })).toBe(true)
  const items = h.written[0]?.body?.paragraphs?.filter(p => p.bullet !== undefined)
  expect(items).toHaveLength(3)
  expect(new Set(items?.map(p => p.bullet?.listId)).size).toBe(1)
  expect(items?.map(p => p.bullet?.startNumber)).toEqual([6, -1, undefined])
})
```

### CX10

加在 `tools/test-resources/test_linux_browser_evidence.py` 的 `test_full_result_lists_platform_skips_and_requires_every_project_of_that_part` 同一测试类。保留第一片正例。改前第二次调用也返回通过数，未抛出 ValueError。该例只检查验收函数对错误报告的识别能力。

```python
    def test_full_result_must_match_actual_browser_shard(self):
        first, second, *_ = subject.linux_profile('webkit')
        report = full_report('webkit', projects=['webkit'])
        report['config']['shard'] = {'current': 1, 'total': 3}
        self.assertEqual(subject.validate_group(report, first)['projects']['webkit']['passed'], 2)
        with self.assertRaises(ValueError):
            subject.validate_group(report, second)
```
