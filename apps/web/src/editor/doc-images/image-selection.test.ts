// 选中的图片跟着文字选区走（image-selection.ts，M6-P4 S4 spec §6.5）：真实的 Univer core 与 docs 插件，选区直接写进选区服务；选中了哪几张、取消选中
// 用替身（internal-api/doc-image-selection.test.ts）。真实的操作在 E2E（images.spec.ts、image-transfer.spec.ts）
import { IUniverInstanceService, Univer } from '@univerjs/core'
import { FUniver } from '@univerjs/core/facade'
import { DocSelectionManagerService, UniverDocsPlugin } from '@univerjs/docs'
import { UniverRenderEnginePlugin } from '@univerjs/engine-render'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { deselectDocImages, selectedDocImages } from '../internal-api/common-ui.ts'
import { injectorOf } from '../internal-api/common.ts'
import { watchDocImageSelection } from './image-selection.ts'
import '@univerjs/docs/facade'

vi.hoisted(() => {
  // jsdom 没有 Path2D：界面包在模块求值时可能创建它。这里不渲染
  globalThis.Path2D ??= class {} as unknown as typeof Path2D
})

vi.mock('../internal-api/common-ui.ts', async importOriginal => ({ ...await importOriginal<Record<string, unknown>>(), deselectDocImages: vi.fn(), selectedDocImages: vi.fn(() => []) }))

const UNIT = 'doc-1'
const univers: Univer[] = []

afterEach(() => {
  for (const univer of univers.splice(0))
    univer.dispose()
  vi.mocked(deselectDocImages).mockClear()
  vi.mocked(selectedDocImages).mockReset().mockReturnValue([])
})

/** 正文“甲\b乙\b丙”：图片 a 在 1，b 在 3 */
function open() {
  const univer = new Univer()
  univers.push(univer)
  univer.registerPlugin(UniverRenderEnginePlugin)
  univer.registerPlugin(UniverDocsPlugin)
  FUniver.newAPI(univer).createDocument({ id: UNIT, documentStyle: {}, body: { dataStream: '甲\b乙\b丙\r\n', paragraphs: [{ startIndex: 5, paragraphId: 'p1' }], sectionBreaks: [{ startIndex: 6, sectionId: 's1' }] } })
  const injector = injectorOf(univer)
  injector.get(IUniverInstanceService).focusUnit(UNIT)
  const selections = injector.get(DocSelectionManagerService)
  const select = (...ranges: readonly (readonly [number, number])[]): void => selections.__replaceTextRangesWithNoRefresh({ textRanges: ranges.map(([startOffset, endOffset]) => ({ startOffset, endOffset, collapsed: startOffset === endOffset, segmentId: '', isActive: true })), rectRanges: [], segmentId: '', segmentPage: -1, isEditing: false, style: undefined } as never, { unitId: UNIT, subUnitId: UNIT })
  let blocks = [{ startIndex: 1, blockId: 'a' }, { startIndex: 3, blockId: 'b' }]
  const stop = watchDocImageSelection(univer, { unitId: UNIT, blocks: () => blocks })
  return {
    deselected: vi.mocked(deselectDocImages),
    stop,
    select,
    /** 点选图片：SDK 先记下选中的图片，再让文字选区盖住它们的占位 */
    pick: (...ids: readonly string[]): void => {
      vi.mocked(selectedDocImages).mockReturnValue(ids)
      select(...ids.map((id): [number, number] => {
        const at = blocks.find(block => block.blockId === id)?.startIndex ?? -1
        return [at, at + 1]
      }))
    },
    move: (next: typeof blocks): void => {
      blocks = next
    },
  }
}

describe('选中图片之后，文字选区去了别处', () => {
  it('不再盖着它（插入、粘贴、撤销、查找都把光标放到了别处）：取消选中', () => {
    const h = open()
    h.pick('a')
    expect(h.deselected, '刚选中').not.toHaveBeenCalled()
    h.select([2, 2])
    expect(h.deselected).toHaveBeenCalledOnce()
  })

  it('占位没有了（组字、粘贴换掉了它）：选区在原处也取消选中', () => {
    const h = open()
    h.pick('a')
    h.move([{ startIndex: 4, blockId: 'b' }])
    h.select([1, 3])
    expect(h.deselected).toHaveBeenCalledOnce()
  })

  it('仍盖着它（前面多了字，占位与选区一起后移；连着旁边的字一起选中）：照旧选中', () => {
    const h = open()
    h.pick('a')
    h.move([{ startIndex: 3, blockId: 'a' }, { startIndex: 5, blockId: 'b' }])
    h.select([3, 4])
    h.select([2, 5])
    expect(h.deselected).not.toHaveBeenCalled()
  })

  it('选区没有变、SDK 又通知一次（拖动浮动图片之后占位换了段落，照旧的选区刷新一遍）：照旧选中', () => {
    const h = open()
    h.pick('b')
    h.move([{ startIndex: 0, blockId: 'b' }, { startIndex: 2, blockId: 'a' }])
    h.select([3, 4])
    expect(h.deselected).not.toHaveBeenCalled()
  })

  it('选中了几张：都盖着才算', () => {
    const h = open()
    h.pick('a', 'b')
    expect(h.deselected).not.toHaveBeenCalled()
    h.select([1, 2])
    expect(h.deselected).toHaveBeenCalledOnce()
  })

  it('没有选中图片时选区怎么变都不管；停下之后不再管', () => {
    const h = open()
    h.select([0, 0])
    h.select([1, 2])
    expect(h.deselected).not.toHaveBeenCalled()
    h.pick('b')
    h.stop()
    h.select([0, 0])
    expect(h.deselected).not.toHaveBeenCalled()
  })
})
