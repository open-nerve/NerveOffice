# UR-055 文字文档：给链接中间的字改过格式之后，“取消链接”只去掉第一截

状态：本项目的平台自己接管了取消链接的命令，按整条去掉（ADR-028 的 M6-P4 补充），没有打补丁；未发送上游。发现于 M6-P4 S3（2026-12-26，读 `@univerjs/core`、`@univerjs/docs-hyper-link-ui` 1.0.1 的代码，并用 core 的 `TextX` 在 Node 里核对）。

## 现象

1. 文字文档里有一条链接，例如“外部网页”四个字。
2. 选中中间的“部网”，设为粗体。画面上它仍是一条链接。
3. 悬停在链接上，在信息弹窗里点“取消链接”。

期望：“外部网页”不再是链接。实际：只有“外”不再是链接，“部网页”还是。再点几次才能全部去掉。

## 根因

- 设粗体执行的是带文字样式的保留动作。core 的 `updateCustomRanges` 先调用 `splitCustomRangesByIndex`，在这段文字的两端把链接的区间拆开；这次更新里没有区间，随后直接返回，拆开的几截没有合并。于是 `customRanges` 里有连着的三截，`rangeId` 与地址都相同。
- 之后任何一次插入、删除都会经 `mergeContinuousRanges` 合回一条，所以只在“改过格式、还没有再改文字”时碰得到。
- docs-hyper-link-ui 的 `DeleteDocHyperLinkCommand` 按 `rangeId` 找区间（`deleteCustomRangeFactory`），只取找到的第一截。

信息弹窗的“编辑”只改弹窗指着的那一截：打开表单时先把选区设成那一截（`showEditPopup`），`UpdateDocHyperLinkCommand` 换掉的是当前选区。例如“外｜部网｜页”三截，指着“部网”点“编辑”，只有“部网”的地址变了，一条链接断成三条。

## 建议

二选一：`updateCustomRanges` 在没有区间更新时，也把相邻、`rangeId` 与属性都相同的几截合并；或者取消与修改的命令把同一个 `rangeId` 的相邻几截当作一条处理。

## 本项目的处理与验证

平台接管链接的命令（`apps/web/src/editor/doc-links/link-policy.ts`），先把相邻、id 与地址都相同的几截合起来再改。

- 单元测试：`apps/web/src/editor/doc-links/link-model.test.ts`、`link-policy.test.ts`、`apps/web/src/editor/internal-api/doc-link-edit.test.ts`；
- 浏览器用例：`tests/e2e/specs/doc-editor/links.spec.ts` 的“信息弹窗的‘编辑’……‘取消链接’去掉整条（中间加粗过也一样）”。
