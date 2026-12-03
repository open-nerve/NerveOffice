// 新建文字文档用的模板快照（M6-P2 设计 §3.5）：新建时换上文档自己的 unitId。
// 这一份是手写的起点（M6-P2 S7 第 1 批）：一个空段落、文末一个分节符、MODERN 版式，页面与边距同 M0 的空白样本
// （spikes/m0/fixtures/doc/empty.json）。随后由更新脚本按生产档案"打开 → 保存"收敛、整份重写
// （pnpm --filter @nerve-office/e2e run update:doc-template），之后只经脚本更新。

/** 模板里的占位 unitId：实例化时换成文档自己的。 */
export const DOC_TEMPLATE_UNIT_ID = 'nerve-template-unit'

/** 空白的文字文档（Univer 的 IDocumentData）。 */
export const DOC_TEMPLATE = {
  id: DOC_TEMPLATE_UNIT_ID,
  body: {
    dataStream: '\r\n',
    textRuns: [],
    paragraphs: [
      {
        startIndex: 0,
      },
    ],
    sectionBreaks: [
      {
        startIndex: 1,
      },
    ],
  },
  documentStyle: {
    documentFlavor: 2,
    pageSize: {
      width: 793.7,
      height: 1122.5,
    },
    marginTop: 50,
    marginBottom: 50,
    marginLeft: 50,
    marginRight: 50,
  },
} as const

/** 一份新文字文档的快照 JSON：模板换上文档的 unitId。模板本身就是 JSON.stringify 的输出，只有 id 不同（单元测试核对）。 */
export function docTemplateSnapshotFor(unitId: string): string {
  return JSON.stringify({ ...DOC_TEMPLATE, id: unitId })
}
