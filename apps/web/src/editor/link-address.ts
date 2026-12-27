// 两类编辑器共用的链接地址：判定与打开（表格 M5-P3，文字文档 M6-P4 S3）。地址规则在 contracts 的 canonicalLink，与服务端的保存检查是
// 同一份。这个文件不引用 Univer，也不连带表格的语言包（tools/src/lint/doc-editor-closure.test.ts 核对文字文档的分块不带表格的包）
import { canonicalLink } from '@nerve-office/contracts'

/** 明确输入的地址：合法时交回规范写法，否则为 null。不猜协议（example.com 不收） */
export function normalizeLinkInput(value: unknown): string | null {
  if (typeof value !== 'string')
    return null
  const result = canonicalLink(value)
  return result.ok ? result.href : null
}

/** 在新标签页打开（只在明确点击时调用）：再判一次地址，不带 opener 与来路。不合法的与文内锚点（#…）不打开，交回打开了没有 */
export function openLinkAddress(value: unknown): boolean {
  const href = normalizeLinkInput(value)
  if (href === null || href.startsWith('#'))
    return false
  window.open(href, '_blank', 'noopener,noreferrer')
  return true
}

/** 文字文档收的地址：规范写法；不合法的与文内锚点（#…，点了无处可去）为 null */
export function docLinkAddress(value: unknown): string | null {
  const href = normalizeLinkInput(value)
  return href === null || href.startsWith('#') ? null : href
}
