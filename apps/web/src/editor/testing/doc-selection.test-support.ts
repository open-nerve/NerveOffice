// 文字文档真实的选区服务（M6-P4 S7 spec §2、S11 spec §6）：docs-ui 的 DocSelectionRenderService 按排版的结果把拖过的地方分成文字与格子、画高亮，
// 选区与它之间照 SDK 的控制器那样接（docs-ui 1.0.1 的 DocSelectionRenderController）。只有画布的场景与界面的布局是替身
import type { LaidOutDoc } from './doc-layout.test-support.ts'
import { DOC_TABLE_TOKENS } from '@nerve-office/contracts'
import { IUniverInstanceService } from '@univerjs/core'
import { DocSelectionManagerService, DocSkeletonManagerService } from '@univerjs/docs'
import { DocSelectionRenderService } from '@univerjs/docs-ui'
import { ILayoutService } from '@univerjs/ui'
import { injectorOf } from '../internal-api/common.ts'
import { IRenderManagerService } from '../internal-api/ui.ts'
import { UNIT } from './doc-layout.test-support.ts'

const { cellStart, cellEnd, rowStart, rowEnd } = DOC_TABLE_TOKENS
/** SDK 给选中格子的高亮起的名字 */
const CELLS_HIGHLIGHT = '__DocTableRectRange__'

export interface DocSelecting {
  /** 从一个偏移拖到另一个偏移，松手 */
  readonly drag: (from: number, to: number) => void
  /** SDK 改过、重排过之后照记着的选区再摆一遍 */
  readonly refresh: () => void
  /** 选中的格子，SDK 交出去几段就是几段：同一行的格子之间写 |，换行写 / */
  readonly cells: () => string[]
  /** 选中的文字 */
  readonly texts: () => string[]
  /** 画着几块格子的高亮；叠在一起的颜色会变深 */
  readonly highlights: () => number
  readonly dispose: () => void
}

interface Drawn { readonly oKey: string, dispose: () => void }

export function openDocSelecting(doc: LaidOutDoc): DocSelecting {
  const injector = injectorOf(doc.univer)
  const render = injector.get(IRenderManagerService).getRenderUnitById(UNIT)
  const selections = injector.get(DocSelectionManagerService)
  if (render === null || render === undefined)
    throw new Error('没有渲染单元')
  const drawn = new Set<Drawn>()
  const scene = {
    addObject: (object: Drawn) => {
      const dispose = object.dispose.bind(object)
      object.dispose = () => {
        drawn.delete(object)
        dispose()
      }
      drawn.add(object)
    },
    getViewports: () => [],
    getEngine: () => null,
  }
  const context = { unit: injector.get(IUniverInstanceService).getUnit(UNIT), unitId: UNIT, scene, mainComponent: render.mainComponent, engine: null }
  // 渲染单元里的服务由 SDK 按它声明的依赖建，这里也一样；这两样不在文档的注入器里
  const service = injector.createChild([
    [ILayoutService, { useValue: { rootContainerElement: null, registerContainerElement: () => ({ dispose: () => {} }), isFocused: false } as never }],
    [DocSkeletonManagerService, { useValue: render.with(DocSkeletonManagerService) }],
  ]).createInstance(DocSelectionRenderService, context as never)
  const target = { unitId: UNIT, subUnitId: UNIT }
  // 没有输入框可以挪，不要焦点
  const quiet = { shouldFocus: false }
  const subscriptions = [
    service.textSelectionInner$.subscribe((params) => {
      if (params !== null && params !== undefined)
        selections.__replaceTextRangesWithNoRefresh(params, target)
    }),
    selections.refreshSelection$.subscribe((params) => {
      if (params !== null && params !== undefined)
        service.replaceDocRanges(params.docRanges, params.isEditing, { ...params.options, ...quiet })
    }),
  ]
  const textOf = ({ startOffset, endOffset }: { readonly startOffset?: number | null, readonly endOffset?: number | null }): string =>
    (doc.snapshot().body?.dataStream ?? '').slice(startOffset ?? 0, endOffset ?? 0).replaceAll('\r\n', '').replaceAll(`${cellEnd}${cellStart}`, '|').replaceAll(`${cellEnd}${rowEnd}${rowStart}${cellStart}`, '/')
  return {
    drag: (from, to) => {
      service.addDocRanges([{ startOffset: from, endOffset: to }], false, quiet, true)
    },
    refresh: () => selections.refreshSelection(target),
    cells: () => (selections.getRectRanges(target) ?? []).map(textOf),
    texts: () => (selections.getTextRanges(target) ?? []).filter(({ collapsed }) => !collapsed).map(textOf),
    highlights: () => [...drawn].filter(({ oKey }) => oKey.startsWith(CELLS_HIGHLIGHT)).length,
    dispose: () => {
      for (const subscription of subscriptions)
        subscription.unsubscribe()
      service.dispose()
    },
  }
}
