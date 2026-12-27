// 表格的历史预览：这个文件是分块的根，由 preview-editors.ts 在知道是表格之后动态引入
import type { SheetEditorFailure } from '../../editor/index.ts'
import type { PreviewEditor } from './preview-controller.ts'
import type { PreviewMountOptions } from './preview-editors.ts'
import { createSheetEditor, SheetEditorLoadError } from '../../editor/index.ts'

const DATA_FAILURES: ReadonlySet<SheetEditorFailure> = new Set<SheetEditorFailure>(['snapshot-invalid', 'create-failed', 'unit-mismatch'])

export async function mountPreview(options: PreviewMountOptions): Promise<PreviewEditor> {
  const editor = await createSheetEditor({ ...options, access: 'read' })
  return { usable: editor.openCheck.ok, dispose: editor.dispose }
}

export function isDataFailure(error: unknown): boolean {
  return error instanceof SheetEditorLoadError && DATA_FAILURES.has(error.reason)
}
