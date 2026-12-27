// 选中的图片与文字选区一起走（M6-P4 S4 spec §6.5，审查 B-1；S10 spec §4.5）。SDK 选中图片时让文字选区盖住它的占位，之后两边各管各的：
// - 选区去了别处：插入、粘贴、撤销、查找把光标放到了别处，或者用输入法打字换掉了图片，图片仍算选中。两个删除键这时删的是图片（可能早就滚出了
//   画面），回车、方向键与格式的快捷键在光标处也不起作用，直到点一下画布。所以选区变了、又不再盖着选中的图片，就取消选中；
// - 占位搬走了：拖动图片、改环绕方式之后，选区还在原来的偏移上，盖着的是别的字，接着打字会把它换掉（可能正是段落的结尾，两段并成一段）。
//   所以变更没有另带选区时，把选区重新盖到占位上，图片照旧选中。原来的偏移落在表格的标记上时，SDK 重排之后选区先空了（那里没有字可以盖），
//   这不算去了别处：等这一轮执行完、选区该盖的都盖上了再看
import type { Univer } from '@univerjs/core'
import { coverDocImages, deselectDocImages, docTextSelections, selectedDocImages } from '../internal-api/common-ui.ts'
import { docCellsSelected, docSelectionKey, onDocSelectionChange } from '../internal-api/common.ts'

export interface DocImageSelectionOptions {
  readonly unitId: string
  /** 现在正文里的占位 */
  readonly blocks: () => readonly { readonly startIndex: number, readonly blockId: string }[]
  /** 正文每变一次（执行完之后）通知，给出变更带的选区；交回退订 */
  readonly onEdit: (listener: (textRanges: unknown) => void) => () => void
}

/** 开始看着；交回停下 */
export function watchDocImageSelection(univer: Univer, { unitId, blocks, onEdit }: DocImageSelectionOptions): () => void {
  const placeOf = (id: string): number | undefined => blocks().find(block => block.blockId === id)?.startIndex
  const covered = (at: number): boolean => docTextSelections(univer, unitId).some(({ start, end }) => start <= at && at < end)
  let known = docSelectionKey(univer, unitId)
  let stopped = false
  const release = (): void => {
    const places = selectedDocImages(univer, unitId).map(placeOf)
    if (!stopped && places.some(at => at === undefined || !covered(at)))
      deselectDocImages(univer, unitId)
  }
  const stopSelection = onDocSelectionChange(univer, () => {
    const current = docSelectionKey(univer, unitId)
    if (current === known)
      return
    known = current
    if (docTextSelections(univer, unitId).length > 0 || docCellsSelected(univer, unitId))
      release()
    else
      queueMicrotask(release)
  })
  const stopEdits = onEdit((textRanges) => {
    // 变更自己带了选区的，由 SDK 放
    if (Array.isArray(textRanges) && textRanges.length > 0)
      return
    const places = selectedDocImages(univer, unitId).map(placeOf).filter(at => at !== undefined)
    if (places.some(at => !covered(at)))
      coverDocImages(univer, unitId, places)
  })
  return () => {
    stopped = true
    stopSelection()
    stopEdits()
  }
}
