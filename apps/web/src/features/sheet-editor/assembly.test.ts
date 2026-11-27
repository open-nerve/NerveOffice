// 表格编辑器页的分块的根（M6-P2 S4 spec §4）：轻 kit 的 load 动态引入它；它把适配层真实的表格编辑器工厂交给页面的组装。
// 这里只核对接线（两头都换成假件，免得在 jsdom 里引入整个表格编辑器）；组装本身由 sheet-editor-page.test.ts 核对
import { describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  createSheetEditor: vi.fn(),
  assembled: vi.fn(),
  assembler: vi.fn(),
}))
vi.mock('../../editor/index.ts', () => ({ createSheetEditor: h.createSheetEditor }))
vi.mock('./sheet-editor-page.ts', () => ({ sheetPageAssembler: (createEditor: unknown) => {
  h.assembler(createEditor)
  return h.assembled
} }))

describe('表格编辑器页的分块的根（M6-P2 S4 spec §4）', () => {
  it('assembleSheetPage 是用适配层的 createSheetEditor 建出的组装', async () => {
    const { assembleSheetPage } = await import('./assembly.ts')
    expect(h.assembler).toHaveBeenCalledExactlyOnceWith(h.createSheetEditor)
    expect(assembleSheetPage).toBe(h.assembled)
  })
})
