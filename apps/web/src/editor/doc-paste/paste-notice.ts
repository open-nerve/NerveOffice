// 粘贴之后的一句说明（M6-P4 S6 spec §7）：没能照原样带进来的一次说清；都带进来了就不说
import type { PasteReport } from './paste-clean.ts'
import { DOC_PASTE_TEXTS } from '../profile/doc-locale.ts'

/** done 是 SDK 写进文档了没有 */
export function pasteNotice(report: PasteReport, done: boolean): string | undefined {
  if (report.undone)
    return DOC_PASTE_TEXTS.undone
  const lost = [
    ...(report.plain ? [DOC_PASTE_TEXTS.plain] : []),
    ...(report.cellTables ? [DOC_PASTE_TEXTS.cellTables] : []),
    ...(report.cellImages > 0 ? [DOC_PASTE_TEXTS.cellImages] : []),
    ...(report.images > 0 ? [DOC_PASTE_TEXTS.images(report.images)] : []),
  ]
  if (done)
    return lost.length === 0 ? undefined : lost.join('')
  return [report.empty || lost.length > 0 ? DOC_PASTE_TEXTS.nothing : DOC_PASTE_TEXTS.failed, ...lost].join('')
}
