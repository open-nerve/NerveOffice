// 实际 SDK 的面板编辑框撤销、重做（docs-ui 1.0.1 公开导出的 executeEditorUndoRedoCommand；DEF-099、UR-045，平台补丁
// patches/@univerjs__docs-ui@1.0.1.patch，散列在 patches/univer-native-focus.json）。面板里的编辑框（范围选择框画的 RichTextEditor、
// 公式框 FormulaEditor）聚焦时，聚焦的单元仍是工作簿；撤销、重做先把聚焦的单元切到编辑框的文档、执行，完成之后再切回工作簿。
// 切回时 sheets-ui 把 DOM 焦点给了单元格编辑器的隐藏输入框（FOCUSING_SHEET 设回真时的 _focusCellEditorInput），接着键入的字写进单元格。
// 补丁在切回之后，把这一步挪走的焦点还给原来的元素（M6-P3 S13 spec §3、§4.1）。替身的实例服务照 sheets-ui 的做法，在切回工作簿时挪走焦点
import { DOCS_NORMAL_EDITOR_UNIT_ID_KEY, RedoCommand, UndoCommand } from '@univerjs/core'
import { executeEditorUndoRedoCommand } from '@univerjs/docs-ui'
import { afterEach, describe, expect, it, vi } from 'vitest'

type Options = Parameters<typeof executeEditorUndoRedoCommand>[0]

const WORKBOOK = 'workbook-1'
/** 范围选择框画的 RichTextEditor 的单元 id：内部编辑器的前缀加 RICH_TEXT_EDITOR- 与随机串（docs-ui 1.0.1 的 lib/es/index.js:30971） */
const BOX = '__INTERNAL_EDITOR__RICH_TEXT_EDITOR-8c1d'

/** 页面上可聚焦的元素：同 SDK 的隐藏输入框，是 contentEditable 的 div（jsdom 按 tabIndex 认可聚焦） */
function focusable(id: string): HTMLElement {
  const element = document.createElement('div')
  element.id = id
  element.contentEditable = 'true'
  element.tabIndex = -1
  document.body.append(element)
  return element
}

/**
 * 替身：编辑框与单元格编辑器的隐藏输入框，键盘焦点在编辑框；聚焦的单元是工作簿。实例服务切回工作簿时（movesFocus 为真）把 DOM 焦点给
 * 单元格编辑器的输入框；命令服务记下执行时聚焦的单元，交回的 Promise 由 finish 了结
 */
function scene(options: { readonly movesFocus?: boolean } = {}) {
  const box = focusable(`__editor_${BOX}`)
  const cellInput = focusable(`__editor_${DOCS_NORMAL_EDITOR_UNIT_ID_KEY}`)
  let focused: string | null = WORKBOOK
  const focusUnit = vi.fn((unitId: string) => {
    if (focused === unitId)
      return
    focused = unitId
    if (unitId === WORKBOOK && options.movesFocus !== false)
      cellInput.focus()
  })
  const univerInstanceService = {
    getFocusedUnit: () => (focused === null ? null : { getUnitId: () => focused }),
    getUnit: () => null,
    focusUnit,
  }
  const focusedWhenExecuted: (string | null)[] = []
  let finish: (result: boolean) => void = () => {}
  const executeCommand = vi.fn(async (_id: string) => {
    focusedWhenExecuted.push(focused)
    return new Promise<boolean>((resolve) => {
      finish = resolve
    })
  })
  box.focus()
  return {
    box,
    cellInput,
    focusUnit,
    executeCommand,
    focusedWhenExecuted,
    focusedUnit: () => focused,
    finish: async (result = true) => {
      finish(result)
      await new Promise(resolve => setTimeout(resolve, 0))
    },
    run: (commandId: string, editorUnitId = BOX) => executeEditorUndoRedoCommand({
      commandId,
      commandService: { executeCommand } as unknown as Options['commandService'],
      editorUnitId,
      univerInstanceService: univerInstanceService as unknown as Options['univerInstanceService'],
    }),
  }
}

afterEach(() => {
  document.body.replaceChildren()
})

describe('面板编辑框的撤销、重做之后键盘焦点留在框里（docs-ui 补丁，DEF-099、UR-045）', () => {
  it.each([
    ['撤销', UndoCommand.id],
    ['重做', RedoCommand.id],
  ])('%s：执行时聚焦的是编辑框的文档；完成之后聚焦的单元回到工作簿，切回时被挪走的键盘焦点还给编辑框', async (_name, commandId) => {
    const s = scene()
    s.run(commandId)
    expect(s.executeCommand).toHaveBeenCalledWith(commandId)
    expect(s.focusedWhenExecuted).toEqual([BOX])
    expect(document.activeElement).toBe(s.box)
    await s.finish()
    expect(s.focusUnit.mock.calls).toEqual([[BOX], [WORKBOOK]])
    expect(s.focusedUnit()).toBe(WORKBOOK)
    expect(document.activeElement).toBe(s.box)
  })

  it('切回没有挪动键盘焦点：不去碰编辑框的焦点', async () => {
    const s = scene({ movesFocus: false })
    const focus = vi.spyOn(s.box, 'focus')
    s.run(UndoCommand.id)
    await s.finish()
    expect(s.focusedUnit()).toBe(WORKBOOK)
    expect(document.activeElement).toBe(s.box)
    expect(focus).not.toHaveBeenCalled()
  })

  // 这一条在切回时读到的焦点已是 body（离开页面的元素交出焦点），走的是 body 那一道。补丁里 `!isConnected` 那一道（切回的过程中编辑框被同步拿掉）
  // 没有单独的用例：离开页面的元素调 focus() 本来取不到焦点，有没有这一道结果相同（S9 独立审查 A 观察 1）
  it('执行期间编辑框离开了页面（例如面板关了）：不还焦点，焦点照表格的做法留在单元格编辑器', async () => {
    const s = scene()
    s.run(UndoCommand.id)
    s.box.remove()
    await s.finish()
    expect(s.focusedUnit()).toBe(WORKBOOK)
    expect(document.activeElement).toBe(s.cellInput)
  })

  it('执行期间键盘焦点到了别的元素（例如用户点了别处的输入框）：切回挪走的焦点还给那个元素', async () => {
    const s = scene()
    const other = focusable('other-input')
    s.run(UndoCommand.id)
    other.focus()
    await s.finish()
    expect(s.focusedUnit()).toBe(WORKBOOK)
    expect(document.activeElement).toBe(other)
  })

  it('切回那一刻没有元素有键盘焦点（body）：不去聚焦 body，焦点照表格的做法留在单元格编辑器', async () => {
    const s = scene()
    s.run(UndoCommand.id)
    s.box.blur()
    const focus = vi.spyOn(document.body, 'focus')
    await s.finish()
    expect(s.focusedUnit()).toBe(WORKBOOK)
    expect(document.activeElement).toBe(s.cellInput)
    expect(focus).not.toHaveBeenCalled()
  })

  it('单元格编辑器（DOCS_NORMAL）的撤销：不切换聚焦的单元，键盘焦点不动（原有行为）', async () => {
    const s = scene()
    s.cellInput.focus()
    s.run(UndoCommand.id, DOCS_NORMAL_EDITOR_UNIT_ID_KEY)
    expect(s.focusedWhenExecuted).toEqual([WORKBOOK])
    await s.finish()
    expect(s.focusUnit).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(s.cellInput)
  })
})
