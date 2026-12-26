// 选中的图片跟着文字选区走（M6-P4 S4 spec §6.5，审查 B-1）。
// SDK 选中图片时让文字选区盖住它的占位，之后两边各管各的：插入、粘贴、撤销、查找把光标放到了别处，或者用输入法打字换掉了它，图片仍算选中。
// 两个删除键这时删的是图片（可能早就滚出了画面），回车、方向键与格式的快捷键在光标处也不起作用，直到点一下画布。
// 这里补上：选区变了、又不再盖着选中的图片，就取消选中。选区没变时不管：拖动浮动图片之后占位换了段落，SDK 照旧的选区再通知一次，图片应当仍选中
import type { Univer } from '@univerjs/core'
import { deselectDocImages, docTextSelections, selectedDocImages } from '../internal-api/common-ui.ts'
import { docSelectionKey, onDocSelectionChange } from '../internal-api/common.ts'

export interface DocImageSelectionOptions {
  readonly unitId: string
  /** 现在正文里的占位 */
  readonly blocks: () => readonly { readonly startIndex: number, readonly blockId: string }[]
}

/** 开始看着；交回停下 */
export function watchDocImageSelection(univer: Univer, { unitId, blocks }: DocImageSelectionOptions): () => void {
  let known = docSelectionKey(univer, unitId)
  return onDocSelectionChange(univer, () => {
    const current = docSelectionKey(univer, unitId)
    if (current === known)
      return
    known = current
    const selected = selectedDocImages(univer, unitId)
    if (selected.length === 0)
      return
    const selections = docTextSelections(univer, unitId)
    const covered = (id: string): boolean => {
      const at = blocks().find(block => block.blockId === id)?.startIndex
      return at !== undefined && selections.some(({ start, end }) => start <= at && at < end)
    }
    if (!selected.every(covered))
      deselectDocImages(univer, unitId)
  })
}
