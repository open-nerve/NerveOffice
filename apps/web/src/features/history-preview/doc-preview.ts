// 文字文档的历史预览：这个文件是分块的根，由 preview-editors.ts 在知道是文字文档之后动态引入；它静态引用到的都不连带表格与公式的包
import type { DocEditorFailure } from '../../editor/load-errors.ts'
import type { PreviewEditor } from './preview-controller.ts'
import type { PreviewMountOptions } from './preview-editors.ts'
import { createDocEditor } from '../../editor/doc.ts'
import { DocEditorLoadError } from '../../editor/load-errors.ts'

/** layout-failed：SDK 排不出这一版（M6-P4 S6），重试也是一片空白 */
const DATA_FAILURES: ReadonlySet<DocEditorFailure> = new Set<DocEditorFailure>(['snapshot-invalid', 'create-failed', 'unit-mismatch', 'layout-failed'])

export async function mountPreview(options: PreviewMountOptions): Promise<PreviewEditor> {
  const editor = await createDocEditor({ ...options, access: 'read' })
  return { usable: editor.openCheck.ok, dispose: editor.dispose }
}

export function isDataFailure(error: unknown): boolean {
  return error instanceof DocEditorLoadError && DATA_FAILURES.has(error.reason)
}
