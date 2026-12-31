// 把手的菜单正用在哪一块上、挪光标（doc-handle.ts，M6-P6）：渲染服务、选区服务与 docs-ui 的两个服务是替身，只看取的是哪一份文档、认的是哪几种
import type { Univer } from '@univerjs/core'
import { DocumentBlockType } from '@univerjs/core'
import { DocSelectionManagerService } from '@univerjs/docs'
import { DocLayoutInteractionService, DocParagraphMenuService } from '@univerjs/docs-ui'
import { IRenderManagerService } from '@univerjs/engine-render'
import { describe, expect, it, vi } from 'vitest'
import { docHandleBlock, moveDocCaret } from './doc-handle.ts'

const UNIT = 'doc-1'

function univerWith(services: ReadonlyMap<unknown, unknown>): Univer {
  const injector = { has: (token: unknown) => services.has(token), get: (token: unknown) => services.get(token) }
  return { __getInjector: () => injector } as unknown as Univer
}

/** 只有 UNIT 这份文档有渲染单元，它的把手对着 activeTarget */
function handleOn(activeTarget: unknown, isActive = true): Univer {
  const own = new Map<unknown, unknown>([[DocParagraphMenuService, { activeTarget }], [DocLayoutInteractionService, { isActive }]])
  const render = { with: (token: unknown) => own.get(token) }
  return univerWith(new Map([[IRenderManagerService, { getRenderUnitById: (unitId: string) => unitId === UNIT ? render : undefined }]]))
}

/** SDK 给段落的 menuRange 只有开头，moveRange 是整段；给表格的两个都是整张 */
const PARAGRAPH = { kind: DocumentBlockType.PARAGRAPH, menuRange: { startOffset: 12, endOffset: 12, collapsed: true }, moveRange: { startOffset: 12, endOffset: 18 } }
const TABLE = { kind: DocumentBlockType.TABLE, menuRange: { startOffset: 20, endOffset: 60, collapsed: false }, moveRange: { startOffset: 20, endOffset: 60 } }

describe('把手的菜单正用在哪一块上', () => {
  it.each([
    ['段落', PARAGRAPH, { kind: 'paragraph', start: 12, end: 18 }],
    ['表格', TABLE, { kind: 'table', start: 20, end: 60 }],
  ])('对着%s：它是哪一种、从哪里到哪里', (_name, target, expected) => {
    expect(docHandleBlock(handleOn(target), UNIT)).toEqual(expected)
  })

  it.each([
    ['把手没有出来', handleOn(null)],
    ['把手只是跟着鼠标出来，菜单没有在用', handleOn(PARAGRAPH, false)],
    ['对着引用等别的块', handleOn({ ...PARAGRAPH, kind: DocumentBlockType.BLOCK_RANGE })],
    ['没有渲染服务', univerWith(new Map())],
  ])('%s：没有', (_name, univer) => {
    expect(docHandleBlock(univer, UNIT)).toBeUndefined()
  })

  it('别的文档：没有，不抛错', () => {
    expect(docHandleBlock(handleOn(PARAGRAPH), 'doc-2')).toBeUndefined()
  })
})

describe('挪光标', () => {
  it('这份文档的选区换成那里的光标，不当作编辑（画面不跟着滚）', () => {
    const replaceDocRanges = vi.fn()
    moveDocCaret(univerWith(new Map([[DocSelectionManagerService, { replaceDocRanges }]])), UNIT, 7)
    expect(replaceDocRanges).toHaveBeenCalledExactlyOnceWith([{ startOffset: 7, endOffset: 7, collapsed: true, segmentId: '' }], { unitId: UNIT, subUnitId: UNIT }, false)
  })

  it('选区服务不在：什么也不做，不抛错', () => {
    expect(() => moveDocCaret(univerWith(new Map()), UNIT, 7)).not.toThrow()
  })
})
