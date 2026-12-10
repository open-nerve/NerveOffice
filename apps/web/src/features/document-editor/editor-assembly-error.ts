// 这一类文档的装配没能引入（M6-P2 S4 spec §2.3）：装配按需引入这一类的分块，分块没下载下来（多半是整页跳转取消了加载）时，页面包成它，
// 交给 reportError，页面进入“编辑器加载失败”。启动处（start.tsx）把它当作加载失败：页面开始离开之后的不报
import type { DocumentType } from '@nerve-office/contracts'

export class EditorAssemblyLoadError extends Error {
  /** 没能引入的是哪一类文档的装配 */
  readonly documentType: DocumentType

  constructor(documentType: DocumentType, cause: unknown) {
    super(`${documentType} 的编辑器没能加载`, { cause })
    this.name = 'EditorAssemblyLoadError'
    this.documentType = documentType
  }
}
