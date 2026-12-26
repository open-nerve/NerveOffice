// 选中的图片（doc-image-selection.ts，M6-P4 S4 spec §6.5、S10 spec §4.5）：真实的图片服务与选区服务；渲染单元是替身，取消选中由 SDK 的
// Transformer 做、选区由 docs-ui 画，在浏览器里核对（E2E images.spec.ts、image-transfer.spec.ts、image-float.spec.ts）
import { Univer, UniverInstanceType } from '@univerjs/core'
import { DocSelectionManagerService } from '@univerjs/docs'
import { IDrawingManagerService, UniverDrawingPlugin } from '@univerjs/drawing'
import { IRenderManagerService } from '@univerjs/engine-render'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { coverDocImages, deselectDocImages, selectedDocImages } from './doc-image-selection.ts'
import { injectorOf } from './injector.ts'

vi.hoisted(() => {
  // jsdom 没有 Path2D：界面包在模块求值时可能创建它。这里不渲染
  globalThis.Path2D ??= class {} as unknown as typeof Path2D
})

const UNIT = 'doc-1'
const univers: Univer[] = []

afterEach(() => {
  for (const univer of univers.splice(0))
    univer.dispose()
})

function open(transformer: object | null = { clearSelectedObjects: vi.fn() }) {
  const univer = new Univer()
  univers.push(univer)
  univer.registerPlugin(UniverDrawingPlugin)
  univer.createUnit(UniverInstanceType.UNIVER_DOC, { id: UNIT })
  const injector = injectorOf(univer)
  injector.add([IRenderManagerService, { useValue: { getRenderUnitById: (unitId: string) => unitId === UNIT ? { scene: { getTransformer: () => transformer } } : null } as never }])
  return { univer, drawings: injector.get(IDrawingManagerService) }
}

const image = (unitId: string, drawingId: string) => ({ unitId, subUnitId: unitId, drawingId })

describe('选中的图片', () => {
  it('这份文档里选中的几张的 id；别的文档的不算，没有选中时是空的', () => {
    const { univer, drawings } = open()
    for (const [unitId, ids] of [[UNIT, ['a', 'c']], ['other', ['b']]] as const)
      drawings.registerDrawingData(unitId, { [unitId]: { data: Object.fromEntries(ids.map(id => [id, image(unitId, id)])), order: [...ids] } } as never)
    expect(selectedDocImages(univer, UNIT)).toEqual([])
    drawings.focusDrawing([image(UNIT, 'a'), image('other', 'b'), image(UNIT, 'c')])
    expect(selectedDocImages(univer, UNIT)).toEqual(['a', 'c'])
    drawings.focusDrawing(null)
    expect(selectedDocImages(univer, UNIT)).toEqual([])
  })

  it('取消选中：经这份文档画面上的 Transformer（浮动工具栏随之收起）；还没有选过图片、没有渲染单元时什么也不做', () => {
    const clearSelectedObjects = vi.fn()
    const { univer } = open({ clearSelectedObjects })
    deselectDocImages(univer, 'other')
    expect(clearSelectedObjects).not.toHaveBeenCalled()
    deselectDocImages(univer, UNIT)
    expect(clearSelectedObjects).toHaveBeenCalledOnce()
    expect(() => deselectDocImages(open(null).univer, UNIT)).not.toThrow()
  })

  it('把文字选区盖到这几个占位上：同 SDK 选中图片时的写法，画面不跟着滚；选区服务不在时什么也不做', () => {
    const { univer } = open()
    expect(() => coverDocImages(univer, UNIT, [4])).not.toThrow()
    const injector = injectorOf(univer)
    injector.add([DocSelectionManagerService])
    const asked: unknown[] = []
    injector.get(DocSelectionManagerService).refreshSelection$.subscribe(refresh => refresh !== null && asked.push(refresh))
    coverDocImages(univer, UNIT, [4, 9])
    expect(asked).toEqual([expect.objectContaining({ unitId: UNIT, subUnitId: UNIT, isEditing: false, docRanges: [{ startOffset: 4, endOffset: 5, segmentId: '' }, { startOffset: 9, endOffset: 10, segmentId: '' }] })])
  })

  it('图片与渲染的服务不在：没有选中的，取消选中不抛错', () => {
    const univer = new Univer()
    univers.push(univer)
    expect(selectedDocImages(univer, UNIT)).toEqual([])
    expect(() => deselectDocImages(univer, UNIT)).not.toThrow()
  })
})
