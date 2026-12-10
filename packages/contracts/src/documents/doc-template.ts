// 新建文字文档用的模板快照（M6-P2 设计 §3.5）：按生产档案"打开 → 保存"收敛之后的空白文字文档，新建时换上文档自己的 unitId。
// 由更新脚本生成，不要手改：SDK 升级或插件档案变更时重新生成（pnpm --filter @nerve-office/e2e run update:doc-template）。
// 起点是手写的最小文字文档：一个空段落、文末一个分节符、MODERN，语言、页面与边距同 M0 的空白样本（spikes/m0/fixtures/doc/empty.json）。
// E2E 回归"新建的文档打开后立即保存，快照与模板逐字节相同（id 除外）"。

/** 模板里的占位 unitId：实例化时换成文档自己的。 */
export const DOC_TEMPLATE_UNIT_ID = 'nerve-template-unit'

/** 收敛的空白文字文档（Univer 的 IDocumentData）。键的顺序就是 SDK 保存时的顺序，序列化的结果与 SDK 保存的字节相同。 */
export const DOC_TEMPLATE = {
  id: DOC_TEMPLATE_UNIT_ID,
  locale: 'zhCN',
  title: '',
  tableSource: {},
  drawings: {},
  drawingsOrder: [],
  headers: {},
  footers: {},
  notes: {},
  noteSettings: {},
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
        sectionId: 'section_-e1NtdnuCAsB',
      },
    ],
  },
  documentStyle: {
    pageSize: {
      width: 793.7,
      height: 1122.5,
    },
    documentFlavor: 2,
    marginTop: 50,
    marginBottom: 50,
    marginRight: 50,
    marginLeft: 50,
    autoHyphenation: 1,
    doNotHyphenateCaps: 0,
    consecutiveHyphenLimit: 2,
    defaultHeaderId: '',
    defaultFooterId: '',
    evenPageHeaderId: '',
    evenPageFooterId: '',
    firstPageHeaderId: '',
    firstPageFooterId: '',
    evenAndOddHeaders: 0,
    useFirstPageHeaderFooter: 0,
    marginHeader: 30,
    marginFooter: 30,
    renderConfig: {
      zeroWidthParagraphBreak: 0,
      vertexAngle: 0,
      centerAngle: 0,
      background: {
        rgb: '#ccc',
      },
    },
  },
  settings: {},
  resources: [
    {
      name: 'DOC_OBJECT_PERMISSION_PLUGIN',
      data: '[]',
    },
    {
      name: 'DOC_WORD_STYLES_PLUGIN',
      data: '',
    },
    {
      name: 'DOC_NOTE_PLUGIN',
      data: '',
    },
    {
      name: 'DOC_DRAWING_PLUGIN',
      data: '{"data":{},"order":[]}',
    },
    {
      name: 'DOC_HYPER_LINK_PLUGIN',
      data: '{"links":[]}',
    },
  ],
} as const

/** 一份新文字文档的快照 JSON：模板换上文档的 unitId。模板本身就是 JSON.stringify 的输出，只有 id 不同（单元测试核对）。 */
export function docTemplateSnapshotFor(unitId: string): string {
  return JSON.stringify({ ...DOC_TEMPLATE, id: unitId })
}
