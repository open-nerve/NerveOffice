// 一次正文变更之后的偏移与选区（M6-P4 S4 spec §4.2、§4.3；doc-images/ 用，选区现在的样子也给 doc-paste/ 用）：换算用 docs 公开导出的 transformDocumentTextRanges，与 SDK 自己处理
// 别处来的变更是同一套规则。它只认 doc.mutation.rich-text-editing 执行之后的 actions，别的内容原样交回偏移
import type { JSONXActions, Univer } from '@univerjs/core'
import { DocSelectionManagerService, DocStateChangeManagerService, DocStateEmitService, transformDocumentTextRanges } from '@univerjs/docs'
import { skip } from 'rxjs'
import { injectorOf } from './injector.ts'

/** 变更之后的偏移：正好在这里插入的内容排在它后面 */
export function docOffsetAfter(actions: unknown, offset: number): number {
  const [range] = transformDocumentTextRanges(actions as JSONXActions, [{ startOffset: offset, endOffset: offset, collapsed: true }], 'left')
  return range?.startOffset ?? offset
}

/**
 * 变更之后的选区：文字选区与选中的单元格都换算。正好在光标处插入的内容把光标推到它后面；选中了内容的，紧挨着它的前后插进来的都不圈进去。
 * 原样交给变更的 textRanges（SDK 撤销时交的也是这一种，getDocRanges）；没有选区或选区服务不在时是空的，变更就不动选区
 */
export function docRangesAfter(univer: Univer, unitId: string, actions: JSONXActions): readonly object[] {
  const injector = injectorOf(univer)
  if (!injector.has(DocSelectionManagerService))
    return []
  const ranges = injector.get(DocSelectionManagerService).getDocRanges({ unitId, subUnitId: unitId })
  // SDK 的换算两端同一个方向，选中的内容的末尾要另一个方向的
  const ends = transformDocumentTextRanges(actions, ranges, 'left')
  return transformDocumentTextRanges(actions, ranges).map((range, index) => {
    const end = ends[index]?.endOffset ?? range.endOffset
    return ranges[index]?.collapsed === true || end < range.startOffset ? range : { ...range, endOffset: end, collapsed: end === range.startOffset }
  })
}

/** 选中的是几个单元格（矩形选区） */
export function docCellsSelected(univer: Univer, unitId: string): boolean {
  const injector = injectorOf(univer)
  return injector.has(DocSelectionManagerService) && (injector.get(DocSelectionManagerService).getRectRanges({ unitId, subUnitId: unitId }) ?? []).length > 0
}

/** 选中了表格里的几个单元格，又不是整张表格（选中整张时，粘贴换掉的是这张表格） */
export function docPartialCellsSelected(univer: Univer, unitId: string): boolean {
  const injector = injectorOf(univer)
  return injector.has(DocSelectionManagerService) && (injector.get(DocSelectionManagerService).getRectRanges({ unitId, subUnitId: unitId }) ?? []).some(range => range.spanEntireTable !== true)
}

/** 选区现在的样子（文字选区与选中的单元格），只用来比较变了没有 */
export function docSelectionKey(univer: Univer, unitId: string): string {
  const injector = injectorOf(univer)
  return injector.has(DocSelectionManagerService)
    ? JSON.stringify(injector.get(DocSelectionManagerService).getDocRanges({ unitId, subUnitId: unitId }).map(({ startOffset, endOffset }) => [startOffset, endOffset]))
    : ''
}

/**
 * 正文每变一次就通知，带着那次变更的 actions；交回退订。变更执行之后的事件（onCommandExecuted）不能代替它：SDK 的排版也听那个事件、排在前面，
 * 排版抛错时后面的都收不到，却收得到接着退回的那一次，跟着换算的偏移就错开了。这里在正文刚改完、排版之前通知
 */
export function onDocBodyChange(univer: Univer, unitId: string, listener: (actions: unknown) => void): () => void {
  const injector = injectorOf(univer)
  if (!injector.has(DocStateEmitService))
    return () => {}
  // 订阅时先交回最近的那一次，跳过
  const subscription = injector.get(DocStateEmitService).docStateChangeParams$.pipe(skip(1)).subscribe((change) => {
    if (change?.unitId === unitId && (change.segmentId ?? '') === '')
      listener(change.redoState.actions)
  })
  return () => subscription.unsubscribe()
}

/** 正文的选区变了就通知；交回退订 */
export function onDocSelectionChange(univer: Univer, listener: () => void): () => void {
  const injector = injectorOf(univer)
  if (!injector.has(DocSelectionManagerService))
    return () => {}
  const subscription = injector.get(DocSelectionManagerService).textSelection$.subscribe(() => listener())
  return () => subscription.unsubscribe()
}

/**
 * 把还攒着的键入收进历史：SDK 键入的历史 300 毫秒一合并（docs 的 DocStateChangeManagerService），平台接着做的修改不先收一次，
 * 就会与刚打的字算成一步撤销
 */
export function flushDocHistory(univer: Univer, unitId: string): void {
  const injector = injectorOf(univer)
  if (injector.has(DocStateChangeManagerService))
    injector.get(DocStateChangeManagerService).flushPendingChanges(unitId)
}
