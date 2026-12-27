// 一次正文变更之后的偏移与选区（doc-offsets.ts，M6-P4 S4 spec §4.2、§4.3、§5）：jsdom 里真实的 Univer core 与 docs 插件，变更、选区与撤销
// 都是 SDK 自己的（没有界面，选区直接写进选区服务）
import type { JSONXActions } from '@univerjs/core'
import { CommandType, ICommandService, IUniverInstanceService, JSONX, TextXActionType, Univer } from '@univerjs/core'
import { FUniver } from '@univerjs/core/facade'
import { DocSelectionManagerService, UniverDocsPlugin } from '@univerjs/docs'
import { UniverRenderEnginePlugin } from '@univerjs/engine-render'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { injectorOf, IUndoRedoService } from './common.ts'
import { docCellsSelected, docOffsetAfter, docPartialCellsSelected, docRangesAfter, docSelectedCells, docSelectionKey, flushDocHistory, onDocBodyChange, onDocSelectionChange } from './doc-offsets.ts'
import '@univerjs/docs/facade'

vi.hoisted(() => {
  // jsdom 没有 Path2D：界面包在模块求值时可能创建它。这里不渲染
  globalThis.Path2D ??= class {} as unknown as typeof Path2D
})

const UNIT = 'doc-1'
const MUTATION = 'doc.mutation.rich-text-editing'
const TYPE = 'nerve.test.type'

const univers: Univer[] = []

afterEach(() => {
  for (const univer of univers.splice(0))
    univer.dispose()
})

function insertion(at: number, text: string): JSONXActions {
  return JSONX.getInstance().editOp([
    ...(at > 0 ? [{ t: TextXActionType.RETAIN, len: at } as const] : []),
    { t: TextXActionType.INSERT, len: text.length, body: { dataStream: text } } as const,
  ], ['body'])
}

function deletion(at: number, len: number): JSONXActions {
  return JSONX.getInstance().editOp([{ t: TextXActionType.RETAIN, len: at }, { t: TextXActionType.DELETE, len }], ['body'])
}

function open() {
  const univer = new Univer()
  univers.push(univer)
  univer.registerPlugin(UniverRenderEnginePlugin)
  univer.registerPlugin(UniverDocsPlugin)
  const univerAPI = FUniver.newAPI(univer)
  const document = univerAPI.createDocument({ id: UNIT, documentStyle: {}, body: { dataStream: '甲乙丙\r\n', paragraphs: [{ startIndex: 3, paragraphId: 'p1' }], sectionBreaks: [{ startIndex: 4, sectionId: 's1' }] } })
  const injector = injectorOf(univer)
  injector.get(IUniverInstanceService).focusUnit(UNIT)
  // 撤销、重做的命令随这个服务登记
  injector.get(IUndoRedoService)
  const commands = injector.get(ICommandService)
  // 键入：SDK 的键入同样在命令里执行变更、带 debounce，攒着合并进历史
  commands.registerCommand({
    id: TYPE,
    type: CommandType.COMMAND,
    handler: (_accessor, params) => {
      const { at, text } = params as { at: number, text: string }
      return Boolean(commands.syncExecuteCommand(MUTATION, { unitId: UNIT, segmentId: '', actions: insertion(at, text), textRanges: [], debounce: true }))
    },
  })
  const selections = injector.get(DocSelectionManagerService)
  return {
    univer,
    univerAPI,
    text: () => document.getBody().dataStream,
    type: (at: number, text: string) => commands.syncExecuteCommand(TYPE, { at, text }),
    select: (textRanges: object[], rectRanges: object[] = []) => selections.__replaceTextRangesWithNoRefresh({ textRanges, rectRanges, segmentId: '', segmentPage: -1, isEditing: false, style: undefined } as never, { unitId: UNIT, subUnitId: UNIT }),
  }
}

const range = (startOffset: number, endOffset = startOffset): object => ({ startOffset, endOffset, collapsed: startOffset === endOffset, segmentId: '', isActive: true })

describe('变更之后的偏移', () => {
  it('前面增删的跟着挪，正好在这里插入的排在后面，删掉的落在删除的地方；不是正文的变更不动', () => {
    expect(docOffsetAfter(insertion(0, '开头'), 2)).toBe(4)
    expect(docOffsetAfter(insertion(2, '新'), 2)).toBe(2)
    expect(docOffsetAfter(insertion(3, '新'), 2)).toBe(2)
    expect(docOffsetAfter(deletion(1, 3), 2)).toBe(1)
    expect(docOffsetAfter(JSONX.getInstance().insertOp(['drawings', 'a'], {}), 2)).toBe(2)
    expect(docOffsetAfter(null, 2)).toBe(2)
    expect(docOffsetAfter(undefined, 2)).toBe(2)
  })
})

describe('正文每变一次就通知', () => {
  it('带着那次变更；订阅之前的不补发，退订之后不再通知，别的文档的不算', () => {
    const h = open()
    h.type(0, '前')
    const changed = vi.fn()
    const other = vi.fn()
    const stop = onDocBodyChange(h.univer, UNIT, changed)
    onDocBodyChange(h.univer, 'other', other)
    expect(changed).not.toHaveBeenCalled()
    h.type(1, '后')
    expect(changed.mock.calls.map(([actions]) => docOffsetAfter(actions, 2))).toEqual([3])
    stop()
    h.type(0, '又')
    expect(changed).toHaveBeenCalledOnce()
    expect(other).not.toHaveBeenCalled()
  })

  it('变更执行之后的监听抛错（SDK 排版出错）时，这一次照样通知', () => {
    const h = open()
    injectorOf(h.univer).get(ICommandService).onCommandExecuted(({ id }) => {
      if (id === MUTATION)
        throw new Error('排不出来')
    })
    const changed = vi.fn()
    onDocBodyChange(h.univer, UNIT, changed)
    expect(() => h.type(0, '前')).toThrow('排不出来')
    expect(h.text()).toBe('前甲乙丙\r\n')
    expect(changed).toHaveBeenCalledOnce()
  })
})

describe('变更之后的选区', () => {
  it('文字选区与选中的单元格都换算，正好在光标处插入的把光标推到后面；选区的其他字段照原样', () => {
    const h = open()
    h.select([range(1), range(2, 3)])
    expect(docRangesAfter(h.univer, UNIT, insertion(1, '\b'))).toEqual([range(2), range(3, 4)].map(item => expect.objectContaining(item) as object))
    h.select([], [{ ...range(1, 2), startRow: 0, startColumn: 1 }])
    expect(docRangesAfter(h.univer, UNIT, insertion(0, '\b'))).toEqual([expect.objectContaining({ startOffset: 2, endOffset: 3, startRow: 0, startColumn: 1 })])
  })

  it('紧挨着选中的内容插入：前面、后面插进来的都不圈进去；中间插进来的在里面', () => {
    const h = open()
    h.select([range(1, 2)])
    const after = (at: number): unknown => docRangesAfter(h.univer, UNIT, insertion(at, '\b')).map(item => (({ startOffset, endOffset, collapsed }: { startOffset: number, endOffset: number, collapsed: boolean }) => [startOffset, endOffset, collapsed])(item as never))
    expect(after(1), '前面').toEqual([[2, 3, false]])
    expect(after(2), '后面').toEqual([[1, 2, false]])
    h.select([range(0, 3)])
    expect(after(2), '中间').toEqual([[0, 4, false]])
  })

  it('选中的内容整个删掉：成了光标', () => {
    const h = open()
    h.select([range(1, 2)])
    expect(docRangesAfter(h.univer, UNIT, deletion(1, 1))).toEqual([expect.objectContaining({ startOffset: 1, endOffset: 1, collapsed: true })])
  })

  it('没有选区、别的文档：空的，变更就不动选区', () => {
    const h = open()
    expect(docRangesAfter(h.univer, UNIT, insertion(0, '\b'))).toEqual([])
    h.select([range(1)])
    expect(docRangesAfter(h.univer, 'other', insertion(0, '\b'))).toEqual([])
  })

  it('选中的是不是几个单元格；选区变了就通知，退订之后不再通知', () => {
    const h = open()
    const changed = vi.fn()
    const stop = onDocSelectionChange(h.univer, changed)
    h.select([range(1)])
    expect(docCellsSelected(h.univer, UNIT)).toBe(false)
    expect(changed).toHaveBeenCalledOnce()
    h.select([], [range(1, 2)])
    expect(docCellsSelected(h.univer, UNIT)).toBe(true)
    expect(docCellsSelected(h.univer, 'other')).toBe(false)
    expect(changed).toHaveBeenCalledTimes(2)
    stop()
    h.select([range(1)])
    expect(changed).toHaveBeenCalledTimes(2)
  })
})

describe('把攒着的键入收进历史', () => {
  it('前提：连着的两次键入合成一步撤销；中间收一次就是两步', async () => {
    const merged = open()
    merged.type(0, '一')
    merged.type(1, '二')
    await merged.univerAPI.undo()
    expect(merged.text()).toBe('甲乙丙\r\n')

    const separate = open()
    separate.type(0, '一')
    flushDocHistory(separate.univer, UNIT)
    separate.type(1, '二')
    await separate.univerAPI.undo()
    expect(separate.text()).toBe('一甲乙丙\r\n')
    await separate.univerAPI.undo()
    expect(separate.text()).toBe('甲乙丙\r\n')
  })
})

describe('没有 docs 插件（服务不在）', () => {
  it('都不抛错：选区是空的，没有选中单元格，订阅与收历史什么也不做', () => {
    const univer = new Univer()
    univers.push(univer)
    expect(docRangesAfter(univer, UNIT, insertion(0, '\b'))).toEqual([])
    expect(docCellsSelected(univer, UNIT)).toBe(false)
    expect(docSelectedCells(univer, UNIT)).toEqual([])
    expect(() => onDocSelectionChange(univer, () => {})()).not.toThrow()
    expect(() => onDocBodyChange(univer, UNIT, () => {})()).not.toThrow()
    expect(() => flushDocHistory(univer, UNIT)).not.toThrow()
  })
})

describe('选区现在的样子（粘贴用，M6-P4 S6）', () => {
  it('选中一张表格里的几个单元格，不是整张', () => {
    const h = open()
    expect(docPartialCellsSelected(h.univer, UNIT)).toBe(false)
    h.select([range(1)])
    expect(docPartialCellsSelected(h.univer, UNIT)).toBe(false)
    h.select([], [{ ...range(1, 2), spanEntireTable: true }])
    expect(docPartialCellsSelected(h.univer, UNIT)).toBe(false)
    h.select([], [{ ...range(1, 2), spanEntireTable: false }])
    expect(docPartialCellsSelected(h.univer, UNIT)).toBe(true)
  })

  it('选中的是哪几行哪几列：按 SDK 画出来的范围，不看偏移；分页时表格的 id 后面接的第几截去掉（表格的行列命令，S11）', () => {
    const h = open()
    expect(docSelectedCells(h.univer, UNIT)).toEqual([])
    h.select([range(1)])
    expect(docSelectedCells(h.univer, UNIT)).toEqual([])
    h.select([], [
      { ...range(1, 2), tableId: 't', startRow: 0, startColumn: 1, endRow: 0, endColumn: 2 },
      { ...range(2, 3), tableId: 't#-#1', startRow: 1, startColumn: 1, endRow: 1, endColumn: 2 },
    ])
    expect(docSelectedCells(h.univer, UNIT)).toEqual([{ tableId: 't', top: 0, left: 1, bottom: 0, right: 2 }, { tableId: 't', top: 1, left: 1, bottom: 1, right: 2 }])
    expect(docSelectedCells(h.univer, 'other')).toEqual([])
  })

  it('比较用的串：文字选区与选中的单元格变了就不同，没变就相同', () => {
    const h = open()
    const none = docSelectionKey(h.univer, UNIT)
    h.select([range(1)])
    const caret = docSelectionKey(h.univer, UNIT)
    h.select([range(1)])
    expect(docSelectionKey(h.univer, UNIT)).toBe(caret)
    h.select([range(1, 2)])
    const text = docSelectionKey(h.univer, UNIT)
    h.select([], [range(2, 3)])
    expect(new Set([none, caret, text, docSelectionKey(h.univer, UNIT)]).size).toBe(4)
  })
})
