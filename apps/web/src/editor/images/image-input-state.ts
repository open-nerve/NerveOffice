// 图片输入操作的提示：状态、原因与失败的归类。表格（system-image-input.ts）与文字文档（doc-images/image-flow.ts）共用，M6-P4 S4 从前者抽出；
// 这里引用到的都不连带表格的包
import type { ImageUploadFailureReason } from './image-upload-error.ts'
import { ImageDecodeError } from './decode-image.ts'
import { ImageClipboardError } from './image-clipboard.ts'
import { classifyImageUploadFailure } from './image-upload-error.ts'

/** 'edit' 是图片写入策略拒绝的任意编辑命令（格式、撤销、粘贴、结构等），与图片显示失败分开反馈（M5R-M-10）。 */
export type ImageInputOperation = 'copy' | 'cut' | 'paste' | 'insert' | 'edit'
/** 写入策略拒绝的有界原因：来源不合规（含未确认清理的旧图）、单个片段过大或过深、结构不受支持、暂不支持的图片操作。 */
export type ImageWriteRejection = 'write-source' | 'write-limit' | 'write-structure' | 'write-unsupported'
/** 文字文档插不了的原因（M6-P4 S4）：离线、位置在表格里、没有光标 */
export type DocImagePlaceRejection = 'offline' | 'in-table' | 'no-place'
export type ImageInputReason = ImageUploadFailureReason | 'count' | 'image-without-file' | 'busy' | 'permission' | 'clipboard-permission' | 'selection' | 'unsupported' | 'empty' | 'timeout' | 'encoding' | 'request' | 'special-paste-image' | ImageWriteRejection | DocImagePlaceRejection
export type ImageInputState
  = | { readonly kind: 'busy' | 'complete' | 'cancelled', readonly operation: ImageInputOperation, readonly completed: number, readonly total: number }
    | { readonly kind: 'failed', readonly operation: ImageInputOperation, readonly reason: ImageInputReason, readonly completed: number, readonly total: number }

/** 流程自己判定的拒绝：原因直接给提示用 */
export class InputRejected extends Error {
  readonly reason: ImageInputReason
  constructor(reason: ImageInputReason) {
    super('图片操作未完成')
    this.reason = reason
  }
}

export function imageInputFailureReason(error: unknown): ImageInputReason {
  if (error instanceof InputRejected || error instanceof ImageClipboardError)
    return error.reason
  const upload = classifyImageUploadFailure(error)
  if (upload !== undefined)
    return upload
  if (error instanceof ImageDecodeError)
    return error.reason === 'timeout' ? 'timeout' : 'encoding'
  if (error instanceof DOMException && error.name === 'NotAllowedError')
    return 'clipboard-permission'
  return 'request'
}
