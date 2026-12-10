// 文字文档编辑器页的分块的根（M6-P2 S4 spec §5）：轻 kit 的 load 动态引入它；它把适配层真实的文字文档编辑器工厂交给页面的组装。
// 这里只核对接线（两头都换成假件，免得在 jsdom 里引入整个文字文档编辑器）；组装本身由 doc-editor-page.test.ts 核对
import { describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  createDocEditor: vi.fn(),
  assembled: vi.fn(),
  assembler: vi.fn(),
}))
vi.mock('../../editor/doc.ts', () => ({ createDocEditor: h.createDocEditor }))
vi.mock('./doc-editor-page.ts', () => ({ docPageAssembler: (createEditor: unknown) => {
  h.assembler(createEditor)
  return h.assembled
} }))

describe('文字文档编辑器页的分块的根（M6-P2 S4 spec §5）', () => {
  it('assembleDocPage 是用适配层的 createDocEditor 建出的组装', async () => {
    const { assembleDocPage } = await import('./assembly.ts')
    expect(h.assembler).toHaveBeenCalledExactlyOnceWith(h.createDocEditor)
    expect(assembleDocPage).toBe(h.assembled)
  })
})
