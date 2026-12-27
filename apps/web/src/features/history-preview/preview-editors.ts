// 历史预览按类型取编辑器（M6-P5 S3；写法同编辑器页的装配表，M6-P2 S4 spec §2）：知道这份历史是哪一类之后，才引入那一类的分块。
// 文字文档的预览不带表格与公式；入口的静态闭包里没有 Univer（tools/src/lint/doc-editor-closure.test.ts 核对），两类的首屏由门禁 budgets
// 按分块的根（sheet-preview.ts、doc-preview.ts）各自统计
import type { OpenableDocumentType } from '../../shared/api/client-format.ts'
import type { SessionImageAccessController } from '../../shared/lib/session-image-access.ts'
import type { PreviewEditor } from './preview-controller.ts'

export interface PreviewMountOptions {
  readonly container: HTMLElement
  readonly snapshot: string
  readonly imageAccess: SessionImageAccessController
  readonly onImageFailure: (error: unknown) => void
}

/** 一类文档的预览 */
export interface PreviewEditorModule {
  /** 以只读创建这一类的编辑器；usable 是打开自检的结果 */
  readonly mountPreview: (options: PreviewMountOptions) => Promise<PreviewEditor>
  /** 编辑器按数据拒绝的加载失败：同一份历史重试也是同样的结果（M5R-M-05）；Worker、只读设置与就绪超时属于环境，仍可重试 */
  readonly isDataFailure: (error: unknown) => boolean
}

export type PreviewEditors = Readonly<Record<OpenableDocumentType, () => Promise<PreviewEditorModule>>>

export const previewEditors: PreviewEditors = {
  sheet: async () => import('./sheet-preview.ts'),
  doc: async () => import('./doc-preview.ts'),
}

/**
 * 这一类的预览代码没下载下来：断网，或者部署之后旧的分块已经不在了。平台页的同类错误在 shared/lib/chunk-load.ts（另带部署检查），这里不引用它，
 * 编辑器页也是自己的（EditorAssemblyLoadError）：只由两个入口页共用的模块，在平台页的首屏里要单占一个文件
 */
export class PreviewCodeError extends Error {
  override readonly name = 'PreviewCodeError'
}

/** 引入这一类的预览；没下载下来时换成 PreviewCodeError，说明与重新打开的按钮据此认出它 */
export async function loadPreviewEditor(editors: PreviewEditors, type: OpenableDocumentType): Promise<PreviewEditorModule> {
  try {
    return await editors[type]()
  }
  catch (error) {
    throw new PreviewCodeError('历史预览的代码没能下载下来', { cause: error })
  }
}
