// 块左侧把手的菜单正用在哪一块上，与挪光标（M6-P6，UR-085、UR-087；ED/doc-block-handle.ts 用）。docs-ui 在每份文档的渲染单元里有两个服务，看它们公开的
// 状态就够：
// - 段落菜单服务（DocParagraphMenuService）的 activeTarget：把手对着的段落、分割线或表格与它在正文里的位置；菜单里选的命令执行完，把手收起时才清掉；
// - 版面交互服务（DocLayoutInteractionService）的 isActive：鼠标进了把手或它的菜单时为真。把手只是跟着鼠标出来时为假，那时执行的命令是从别处来的
//   （例如“搜索功能”，它也列得出把手菜单里的各项）。正文上有别的浮层时也为真，这里不区分。
// 挪光标用的是 SDK 执行把手菜单里别的几项之前的同一个调用：当场生效，画面不跟着滚。渲染服务、选区服务或这份文档的渲染单元不在时，按菜单没有在用算
import type { Univer } from '@univerjs/core'
import { DocumentBlockType } from '@univerjs/core'
import { DocSelectionManagerService } from '@univerjs/docs'
import { DocLayoutInteractionService, DocParagraphMenuService } from '@univerjs/docs-ui'
import { IRenderManagerService } from '@univerjs/engine-render'
import { injectorOf } from './injector.ts'

/** 把手对着的一块：段落（分割线也是段落）或者表格，在正文里占 [start, end)，段落的连同它的结尾 */
export interface DocHandleBlock {
  readonly kind: 'paragraph' | 'table'
  readonly start: number
  readonly end: number
}

const KINDS: Readonly<Partial<Record<DocumentBlockType, DocHandleBlock['kind']>>> = {
  [DocumentBlockType.PARAGRAPH]: 'paragraph',
  [DocumentBlockType.TABLE]: 'table',
}

/** 把手的菜单正在用时，它对着的那一块；没有在用、对着的是别的时为 undefined */
export function docHandleBlock(univer: Univer, unitId: string): DocHandleBlock | undefined {
  const injector = injectorOf(univer)
  const render = injector.has(IRenderManagerService) ? injector.get(IRenderManagerService).getRenderUnitById(unitId) : undefined
  if (render?.with(DocLayoutInteractionService).isActive !== true)
    return undefined
  const target = render.with(DocParagraphMenuService).activeTarget
  const kind = target === null ? undefined : KINDS[target.kind]
  return target === null || kind === undefined ? undefined : { kind, start: target.menuRange.startOffset, end: target.moveRange.endOffset }
}

/** 光标挪到正文的这个偏移，画面不跟着滚；选区服务不在时什么也不做 */
export function moveDocCaret(univer: Univer, unitId: string, offset: number): void {
  const injector = injectorOf(univer)
  if (injector.has(DocSelectionManagerService))
    injector.get(DocSelectionManagerService).replaceDocRanges([{ startOffset: offset, endOffset: offset, collapsed: true, segmentId: '' }], { unitId, subUnitId: unitId }, false)
}
