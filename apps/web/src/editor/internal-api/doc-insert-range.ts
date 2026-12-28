// 段落菜单设下的插入位置（M6-P3 S4 spec §4.2；ED/profile/doc-table-guards.ts 用）：段落把手的菜单在点项时把“悬停段落的末尾”存进 docs 的
// DocContentInsertService，之后的建表格、插入列表与分割线、段落样式、插入图片等命令不带位置参数时先取走它（取走即清）。表格守卫要按命令
// 真正会用的位置判定（单元格里段落把手的“插入表格”，选区并不在单元格里），取消时还要清掉它，否则留给下一条命令（S4 的诊断）。
// 表格的把手反过来：它只把光标放到表格后面、不设位置，插入列表与分割线的几条命令就插到了下面那一段的后面，由平台补上（doc-block-handle.ts，M6-P6）。
// 服务只有 setInsertRange、consumeInsertRange（取走）与 clearInsertRange，没有只看：只看 = 取走之后原样放回。只交出窄接口，不把服务交出去；
// 服务不在（没注册 docs 插件）时都不抛出
import type { Univer } from '@univerjs/core'
import { DocContentInsertService } from '@univerjs/docs'
import { injectorOf } from './injector.ts'

/** 插入位置：开始的偏移（按 UTF-16 计）与所在的部分（正文为空串，页眉页脚为它们的 id） */
export interface DocInsertPosition {
  readonly start: number
  readonly segmentId: string
}

/**
 * 这份文档的插入位置：没有、属于别的文档或服务不在时为 undefined。只看不取：交回之前原样放回。
 * segmentId 缺省按正文：SDK 在这里退回当前选区的 segmentId，页眉页脚没有开放（入口守卫取消），两者一样（M6-P3 S4 独立审查 O-1）
 */
export function peekDocInsertPosition(univer: Univer, unitId: string): DocInsertPosition | undefined {
  const injector = injectorOf(univer)
  if (!injector.has(DocContentInsertService))
    return undefined
  const service = injector.get(DocContentInsertService)
  const range = service.consumeInsertRange(unitId)
  if (range === null)
    return undefined
  service.setInsertRange(range)
  return { start: range.startOffset, segmentId: range.segmentId ?? '' }
}

/** 设下插入位置：正文里的偏移 start，下一条取它的命令插在这里；服务不在时什么也不做 */
export function setDocInsertPosition(univer: Univer, unitId: string, start: number): void {
  const injector = injectorOf(univer)
  if (injector.has(DocContentInsertService))
    injector.get(DocContentInsertService).setInsertRange({ unitId, startOffset: start, endOffset: start, segmentId: '' })
}

/**
 * 清掉插入位置（不论属于哪份文档：同一个 Univer 实例里只有这一个位置）；服务不在时什么也不做。
 * peek 只看本文档、这里不分文档：一个页面只有一份文字文档，两者一致（M6-P3 S4 独立审查 O-1）
 */
export function clearDocInsertPosition(univer: Univer): void {
  const injector = injectorOf(univer)
  if (injector.has(DocContentInsertService))
    injector.get(DocContentInsertService).clearInsertRange()
}
