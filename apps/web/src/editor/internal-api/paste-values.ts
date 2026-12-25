// 粘贴清洗要用到的几项 SDK 取值（M6-P4 S6 spec §4、§5；doc-paste/ 用）：
// - 有名字的颜色（yellow 之类）换成 #rrggbb：core 的 ColorKit。它遇到新式的写法（rgb(1 2 3 / 50%)）会抛错，所以只交给它名字；
// - 编号的种类：core 预设的那几种。粘贴只带段落、不带文档自己定义的编号（docs-ui 的 inner-paste 不收 lists），别的种类画不出来。
//   PresetListType 里的 ORDER_LIST_QUICK_5 没有定义（PRESET_LIST_TYPE 里没有这一项），所以以后者为准
import type { IDocumentData } from '@univerjs/core'
import { ColorKit, ListGlyphType, PRESET_LIST_TYPE, PresetListType } from '@univerjs/core'

/** 有名字的颜色；不认识的（含 inherit、currentcolor 等）为 undefined */
export function namedColor(name: string): string | undefined {
  const color = new ColorKit(name)
  return color.isValid ? color.toHexString() : undefined
}

/** HTML 的列表用的几种；有序的按编号的写法另挑（orderedListType） */
export const PASTE_LIST_TYPES = {
  bullet: PresetListType.BULLET_LIST,
  unchecked: PresetListType.CHECK_LIST,
  checked: PresetListType.CHECK_LIST_CHECKED,
} as const

/** 片段里一段的编号种类：预设里有的照旧；没有的按原来文档里的定义归成有序或无序 */
export function pasteListType(listType: unknown, lists: IDocumentData['lists']): string {
  if (typeof listType !== 'string')
    return PresetListType.BULLET_LIST
  if (Object.hasOwn(PRESET_LIST_TYPE, listType))
    return listType
  const glyphType = lists?.[listType]?.nestingLevel[0]?.glyphType
  return listType.startsWith(PresetListType.ORDER_LIST) || (glyphType !== undefined && glyphType !== ListGlyphType.BULLET)
    ? PresetListType.ORDER_LIST
    : PresetListType.BULLET_LIST
}

/** 编号的写法 */
export interface Numbering {
  readonly glyph: 'decimal' | 'lower-alpha' | 'upper-alpha' | 'lower-roman' | 'upper-roman'
  readonly suffix: '.' | ')'
  /** 连着上几级的编号：1.1. */
  readonly outline: boolean
}

const GLYPHS: Readonly<Record<Numbering['glyph'], ListGlyphType>> = {
  'decimal': ListGlyphType.DECIMAL,
  'lower-alpha': ListGlyphType.LOWER_LETTER,
  'upper-alpha': ListGlyphType.UPPER_LETTER,
  'lower-roman': ListGlyphType.LOWER_ROMAN,
  'upper-roman': ListGlyphType.UPPER_ROMAN,
}

/** 预设里这一级的编号正好这样写的有序列表；没有时用默认的一种 */
export function orderedListType({ glyph, suffix, outline }: Numbering, level: number): string {
  const format = outline
    ? Array.from({ length: level + 1 }, (_, index) => `%${index + 1}.`).join('')
    : `%${level + 1}${suffix}`
  const found = Object.entries(PRESET_LIST_TYPE).find(([type, { nestingLevel }]) => {
    const style = nestingLevel[level]
    return type.startsWith(PresetListType.ORDER_LIST) && style?.glyphType === GLYPHS[glyph] && style.glyphFormat === format
  })
  return found?.[0] ?? PresetListType.ORDER_LIST
}
