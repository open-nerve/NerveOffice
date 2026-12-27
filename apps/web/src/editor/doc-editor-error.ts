// 文字文档编辑器没能进入编辑的原因（M6-P2 S3，写法照 sheet-editor-error.ts）：页面对所有原因都显示"编辑器加载失败"，不进入编辑；
// 原因用于日志与测试。与表格的分成两类，页面的装配（S4）据此认出是哪一类编辑器没能加载
export type DocEditorFailure
  /** 快照不是 JSON 对象，或者没有文字文档的基本结构（id、body.dataStream） */
  = | 'snapshot-invalid'
  /** SDK 用快照创建文档时出错 */
    | 'create-failed'
  /** 创建出的文档的 unitId 与快照的 id 不同 */
    | 'unit-mismatch'
  /** 以只读打开：整份文档没能设为只读（SDK 的权限命令执行之后仍可编辑，M6-P2 S5） */
    | 'read-only-failed'
  /** 到时限还没有渲染完成 */
    | 'ready-timeout'
  /** SDK 排不出这份文档（M6-P4 S6）：它不报失败，画面是一片空白，页头却照常 */
    | 'layout-failed'
  /** 测试构建的模块（探针）没能引入，多半是整页跳转取消了加载（只在测试构建里） */
    | 'testing-module-failed'

export class DocEditorLoadError extends Error {
  readonly reason: DocEditorFailure

  constructor(reason: DocEditorFailure, message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'DocEditorLoadError'
    this.reason = reason
  }
}
