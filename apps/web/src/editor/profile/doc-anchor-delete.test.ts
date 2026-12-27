// 浮动图片旁边的删除键（doc-anchor-delete.ts，M6-P4 S2 spec §4）：执行之前把光标挪到紧挨着的零宽锚点的另一边。判定是纯函数；
// Facade 是替身（同 doc-table-guards.test.ts）。真实 SDK 的结果在 E2E 核对（table-edges.spec.ts）
import type { FUniver } from '@univerjs/core/facade'
import type { CommandEvent } from '../change-tracking/command-event.ts'
import type { DocAnchorScene } from './doc-anchor-delete.ts'
import { CommandType } from '@univerjs/core'
import { describe, expect, it, vi } from 'vitest'
import { caretPastAnchors, installDocAnchorDelete } from './doc-anchor-delete.ts'

/** 甲、内联图片 a、浮动图片 b 与 c、乙、浮动图片 d、段落结尾、文末；e 是没有数据的占位 */
const BODY = {
  dataStream: '甲\b\b\b乙\b\r\b\r\n',
  customBlocks: [
    { startIndex: 1, blockId: 'a' },
    { startIndex: 2, blockId: 'b' },
    { startIndex: 3, blockId: 'c' },
    { startIndex: 5, blockId: 'd' },
    { startIndex: 7, blockId: 'e' },
  ],
}
const DRAWINGS = { a: { layoutType: 0 }, b: { layoutType: 3 }, c: { layoutType: 1 }, d: { layoutType: 6 } }

function scene(selection: { start: number, end: number } | undefined, changes: Partial<DocAnchorScene> = {}): DocAnchorScene {
  return { body: () => BODY, drawings: () => DRAWINGS, selection: () => selection, ...changes }
}

describe('光标越过紧挨着的浮动图片锚点', () => {
  it.each([
    ['向后：两张浮动图片一起越过，停在“乙”之前', 'right', 2, 4],
    ['向后：从两张中间起', 'right', 3, 4],
    ['向后：段落结尾之前的浮动图片', 'right', 5, 6],
    ['向前：两张一起越过，停在内联图片之后', 'left', 4, 2],
    ['向前：从两张中间起', 'left', 3, 2],
    ['向前：段尾的浮动图片之后', 'left', 6, 5],
  ] as const)('%s', (_, direction, from, to) => {
    expect(caretPastAnchors(scene({ start: from, end: from }), direction)).toBe(to)
  })

  it.each([
    ['旁边是文字', 'left', 1],
    ['旁边是内联图片：SDK 自己删它', 'right', 1],
    ['旁边是内联图片（向前）', 'left', 2],
    ['旁边是段落结尾', 'right', 6],
    ['占位没有对应的图片数据', 'right', 7],
    ['正文开头', 'left', 0],
    ['正文末尾', 'right', 10],
  ] as const)('不动：%s', (_, direction, at) => {
    expect(caretPastAnchors(scene({ start: at, end: at }), direction)).toBeUndefined()
  })

  it('不动：选中了一段、没有选区、正文还没建好', () => {
    expect(caretPastAnchors(scene({ start: 2, end: 4 }), 'right')).toBeUndefined()
    expect(caretPastAnchors(scene(undefined), 'right')).toBeUndefined()
    expect(caretPastAnchors(scene({ start: 2, end: 2 }, { body: () => undefined }), 'right')).toBeUndefined()
  })

  it('不动：图表等自定义块（blockType 1）有大小，SDK 自己删它', () => {
    const body = { ...BODY, customBlocks: BODY.customBlocks.map(block => ({ ...block, blockType: 1 })) }
    expect(caretPastAnchors(scene({ start: 2, end: 2 }, { body: () => body }), 'right')).toBeUndefined()
  })
})

describe('装上之后', () => {
  function installed(selection: { start: number, end: number }) {
    const listeners: ((event: CommandEvent) => void)[] = []
    const univerAPI = {
      Event: { BeforeCommandExecute: 'BeforeCommandExecute' },
      addEvent: (_: string, listener: (event: CommandEvent) => void) => {
        listeners.push(listener)
        return { dispose: () => void listeners.splice(listeners.indexOf(listener), 1) }
      },
    } as unknown as FUniver
    const placeCaret = vi.fn<(offset: number) => void>()
    const policy = installDocAnchorDelete(univerAPI, { ...scene(selection), placeCaret })
    const send = (id: string, cancel = false): void => {
      for (const listener of listeners)
        listener({ id, type: CommandType.COMMAND, params: undefined, cancel })
    }
    return { policy, placeCaret, send }
  }

  it('两个删除命令执行之前各挪一次光标，不取消命令', () => {
    const { placeCaret, send } = installed({ start: 3, end: 3 })
    send('doc.command.delete-right')
    send('doc.command.delete-left')
    expect(placeCaret.mock.calls).toEqual([[4], [2]])
  })

  it('别的命令、已被取消的、旁边没有浮动图片的：不挪；撤掉之后也不挪', () => {
    const near = installed({ start: 3, end: 3 })
    near.send('doc.command.insert-text')
    near.send('doc.command.delete-right', true)
    near.policy.dispose()
    near.send('doc.command.delete-right')
    expect(near.placeCaret).not.toHaveBeenCalled()
    const away = installed({ start: 0, end: 0 })
    away.send('doc.command.delete-right')
    expect(away.placeCaret).not.toHaveBeenCalled()
  })
})
