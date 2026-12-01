// 覆盖 SDK 界面文字的共用部分（M6-P2 S5 由 locale.ts 挪来）：表格（locale.ts）与文字文档（doc-locale.ts）都用。
// 只引用 core 的类型与工具：locale.ts 连带表格与公式的语言包，文字文档的分块不能引用它
import type { ILanguagePack, LanguageValue } from '@univerjs/core'

/** 只读时被拦下的操作的说法：两类文档的开头相同，后面按动作（表格见 locale.ts 的 READ_ONLY_PERMISSION_TEXTS） */
export const READ_ONLY_TEXT_PREFIX = '这份文档只能查看，'

function isPack(value: LanguageValue | undefined): value is ILanguagePack {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * 深合并语言包：overrides 里的每个叶子覆盖 base 的同一路径，别的不动；base 里没有的路径报错（写错了键名、或 SDK 升级后改了名）。
 * SDK 的 mergeLocales 只合并第一层（Object.assign），覆盖深层的键要自己合并
 */
export function overrideLanguagePack(base: ILanguagePack, overrides: ILanguagePack, path = ''): ILanguagePack {
  const merged: ILanguagePack = { ...base }
  for (const [key, value] of Object.entries(overrides)) {
    const at = path === '' ? key : `${path}.${key}`
    const original = base[key]
    if (original === undefined)
      throw new Error(`语言包里没有 ${at}：核对 SDK 的键名`)
    if (isPack(value)) {
      if (!isPack(original))
        throw new Error(`语言包里的 ${at} 不是一组文字：核对 SDK 的键名`)
      merged[key] = overrideLanguagePack(original, value, at)
    }
    else {
      merged[key] = value
    }
  }
  return merged
}
