// 文字文档正文里删去一段（M6-P2 S6 spec §3：加载时的规范删去多余的分节符，ED/doc-normalize.ts 用）。Facade 没有对快照的正文做这件事的工具；
// core 公开导出的 updateAttributeByDelete 是 SDK 删字用的同一个函数（TextX.apply 的删除一步）：dataStream 与全部带下标的列表（文字样式、段落、
// 分节符、自定义块、表格、列组、块区间、自定义区间、装饰、渲染分页记录与 docx 的几类原始块）一并改写，落在删去范围里的条目一并去掉。
// 下标的语义与编辑器里删字时一致，不自己逐项改写。纯函数式地用：就地改写交进来的正文，调用方先拷贝；不经命令、不进撤销栈
import type { IDocumentBody } from '@univerjs/core'
import { updateAttributeByDelete } from '@univerjs/core'

/** 从正文的 start 起删去 length 个字符（就地改写交进来的正文） */
export function deleteFromDocBody(body: IDocumentBody, start: number, length: number): void {
  updateAttributeByDelete(body, length, start)
}
