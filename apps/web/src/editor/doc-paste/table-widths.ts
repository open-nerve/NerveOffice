// 粘贴的表格每一列多宽（M6-P4 S6 spec §5.3）：网页的表格（html-tables.ts）与片段里的（body-blocks.ts）都按它，算过的再算一次不变。
// 平台没有改列宽的入口：太窄的一个字一行，伸出正文的看不全，只能删掉重来，所以粘进来时就放宽、缩小

/** 单元格左右的内边距加起来（SDK 新建的表格，docs-ui 的 genTableSource）。写得比它还窄的当作没有写：网页常用 width:1px 让一列随内容收窄 */
const CELL_PADDING = 20
/** 一列至少这么宽：内边距加一两个字 */
const NARROWEST = 40
/** 四舍五入攒出来的零头，不算超过 */
const ROUNDING = 1

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0)
}

/** 总宽超过 most 的按比例缩小：缩到 least 的不再缩，由别的列分担 */
function shrink(widths: readonly number[], least: number, most: number): readonly number[] {
  const narrowed = new Set<number>()
  for (;;) {
    const scale = (most - least * narrowed.size) / sum(widths.filter((_, index) => !narrowed.has(index)))
    const found = widths.flatMap((width, index) => narrowed.has(index) || width * scale >= least ? [] : [index])
    if (found.length === 0)
      return widths.map((width, index) => narrowed.has(index) ? least : width * scale)
    for (const index of found)
      narrowed.add(index)
  }
}

/** written 是每一列写明的宽（像素），没有写的为 undefined；没写的平分剩下的地方 */
export function tableColumnWidths(written: readonly (number | undefined)[], contentWidth: number): number[] {
  /** 平均的一半：列很多时，每一列平均都不到 NARROWEST */
  const half = contentWidth / written.length / 2
  const least = Math.min(NARROWEST, half)
  // 比 least 小得多才算没有写：放宽到 least 的，再算一次不能又当作没有写
  const ignored = Math.min(CELL_PADDING, half / 2)
  const known = written.map(width => width === undefined || width < ignored ? undefined : width)
  const left = contentWidth - sum(known.map(width => width ?? 0))
  const share = Math.max(half, left / known.filter(width => width === undefined).length)
  const widths = known.map(width => Math.max(least, width ?? share))
  return (sum(widths) > contentWidth + ROUNDING ? shrink(widths, least, contentWidth) : widths).map(width => Math.round(width * 100) / 100)
}
