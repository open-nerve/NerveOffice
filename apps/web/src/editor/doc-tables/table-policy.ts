// 文字文档表格的行列命令（M6-P4 S11 spec §2、§5）：接管 SDK 的五条（插入行、插入列、删除行、删除列、Tab），右键菜单与按键都按命令的 id 执行，
// 换掉处理函数就都走这里。SDK 1.0.1 的这几条不认合并的格子：从 WPS、网页粘来的表格加一行、删一列之后，合并的范围对不上，留下点不进去的空洞，
// 被删的一行里合并的格子连字一起没了；右方插入列时还把格子的底色、边框挪错一列，Tab 在合并的格子前面停住。
// 光标在合并的格子里时按它占的全部行、列算；选中了几格时按画出来的范围算。要改哪几处在 table-change.ts，一次变更、一步撤销。
// 只在编辑时装；阅读时这几条由 SDK 的文档权限与只读防火墙拦下。删除表格仍是 SDK 的。
// 另管表格把手的“在下方插入”（M6-P6）：三种列表与分割线，SDK 只把光标放到表格后面就执行，插到了表格下面那一段的后面；先把位置定在表格紧下面
import type { IDocumentData, Univer } from '@univerjs/core'
import type { FUniver } from '@univerjs/core/facade'
import type { DocTable, DocTableChange, InsertSide } from './table-change.ts'
import type { CellArea } from './table-grid.ts'
import { createCleanupStack } from '../cleanup-stack.ts'
import { docMainSelection } from '../internal-api/common-ui.ts'
import { docSelectedCells, editDocTable, flushDocHistory, peekDocInsertPosition, replaceCommand, setDocInsertPosition } from '../internal-api/common.ts'
import { insertDocTableColumn, insertDocTableRow, removeFromDocTable } from './table-change.ts'
import { areaAt, areaAtOffset, closedArea, readDocTable, visibleAreas } from './table-grid.ts'

/** SDK 的命令（docs-ui 1.0.1 的 lib/es/index.js 里的 id）；上方、下方、左方、右方四条各自执行插入行、插入列 */
export const DOC_TABLE_COMMANDS = {
  insertRow: 'doc.command.table-insert-row',
  insertColumn: 'doc.command.table-insert-column',
  removeRows: 'doc.table.delete-rows',
  removeColumns: 'doc.table.delete-columns',
  removeTable: 'doc.table.delete-table',
  tab: 'doc.table.tab-in-table',
} as const

/** 把手的“在下方插入”里插到一段后面的几条（docs-ui 1.0.1；id 照 SDK 的拼写）。只有把手用它们，段落的把手会先设下插入位置 */
const INSERT_BELOW: readonly string[] = ['doc.command.insert-order-list-bellow', 'doc.command.insert-bullet-list-bellow', 'doc.command.insert-check-list-bellow', 'doc.command.insert-horizontal-line-bellow']

const MUTATION = 'doc.mutation.rich-text-editing'

export interface DocTablesOptions {
  readonly unitId: string
  /** 现在的正文与表格；编辑器正在销毁时为 undefined */
  readonly snapshot: () => Pick<IDocumentData, 'body' | 'tableSource'> | undefined
  /** 选中正文里的一段，两头相同时是光标 */
  readonly select: (start: number, end: number) => void
}

/** 选中的几格，或者光标所在的一格，连同它们所在的表格 */
interface Target {
  readonly tableId: string
  /** 这张表格在正文里的 [start, end) */
  readonly start: number
  readonly end: number
  readonly table: DocTable
  readonly area: CellArea
}

function record(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null ? value as Readonly<Record<string, unknown>> : {}
}

/** 装上：创建文档之后调用（要接管的命令由 SDK 的插件在那时登记）；交回的函数撤掉 */
export function installDocTables(univer: Univer, univerAPI: FUniver, { unitId, snapshot, select }: DocTablesOptions): () => void {
  const target = (): Target | undefined => {
    const { body, tableSource } = snapshot() ?? {}
    const cells = docSelectedCells(univer, unitId)
    const caret = docMainSelection(univer, unitId)
    const [first] = cells
    const place = body?.tables?.find(({ tableId, startIndex, endIndex }) => first === undefined
      ? caret !== undefined && startIndex < caret.start && caret.end < endIndex
      : tableId === first.tableId)
    const source = place === undefined ? undefined : tableSource?.[place.tableId]
    // 选中的跨着两张表格时什么也不做，同 SDK
    if (body === undefined || place === undefined || source === undefined || cells.some(({ tableId }) => tableId !== place.tableId))
      return undefined
    const grid = readDocTable(body.dataStream, place.startIndex, source)
    if (grid === undefined)
      return undefined
    const area = first === undefined
      ? areaAtOffset(grid, caret?.start ?? 0)
      : closedArea(grid, { top: Math.min(...cells.map(({ top }) => top)), left: Math.min(...cells.map(({ left }) => left)), bottom: Math.max(...cells.map(({ bottom }) => bottom)), right: Math.max(...cells.map(({ right }) => right)) })
    return area === undefined ? undefined : { tableId: place.tableId, start: place.startIndex, end: place.endIndex, table: { grid, source, body }, area }
  }
  const write = (tableId: string, { body, source, caret }: DocTableChange): boolean => {
    // 刚打的字先收进历史，不与这一步合在一起撤销
    flushDocHistory(univer, unitId)
    return Boolean(univerAPI.syncExecuteCommand(MUTATION, {
      unitId,
      segmentId: '',
      actions: editDocTable(tableId, body, source),
      textRanges: [{ startOffset: caret, endOffset: caret, collapsed: true }],
    }))
  }

  const insert = (into: typeof insertDocTableRow) => (params: unknown): boolean => {
    const found = target()
    const side: InsertSide = record(params).position === 0 ? 'before' : 'after'
    return found !== undefined && write(found.tableId, into(found.table, found.area, side))
  }
  const remove = (what: 'rows' | 'columns') => (): boolean | Promise<boolean> => {
    const found = target()
    if (found === undefined)
      return false
    const change = removeFromDocTable(found.table, found.area, what)
    return change === undefined
      ? univerAPI.executeCommand(DOC_TABLE_COMMANDS.removeTable, { unitId, targetRange: { startOffset: found.start, endOffset: found.end, segmentId: '' } })
      : write(found.tableId, change)
  }
  /** 到下一格（按着 Shift 时上一格），选中里面的字；最后一格再往后就在下面插入一行，第一格再往前留在原地。都同 SDK */
  const moveToCell = (params: unknown): boolean => {
    const found = target()
    if (found === undefined)
      return false
    const { table, table: { grid }, area } = found
    const back = record(params).shift === true
    const cells = visibleAreas(grid)
    const current = areaAt(grid, area.top, area.left)
    const next = cells[cells.findIndex(({ top, left }) => top === current.top && left === current.left) + (back ? -1 : 1)]
    const cell = next === undefined ? undefined : grid.rows[next.top]?.cells[next.left]
    if (cell === undefined)
      return back || write(found.tableId, insertDocTableRow(table, current, 'after'))
    select(cell.start + 1, cell.end - 2)
    return true
  }

  const cleanup = createCleanupStack()
  for (const [id, handler] of [
    [DOC_TABLE_COMMANDS.insertRow, insert(insertDocTableRow)],
    [DOC_TABLE_COMMANDS.insertColumn, insert(insertDocTableColumn)],
    [DOC_TABLE_COMMANDS.removeRows, remove('rows')],
    [DOC_TABLE_COMMANDS.removeColumns, remove('columns')],
    [DOC_TABLE_COMMANDS.tab, moveToCell],
  ] as const) {
    const taken = replaceCommand(univer, { id, type: 'command', handler })
    cleanup.defer(() => taken.dispose())
  }
  const below = univerAPI.addEvent(univerAPI.Event.BeforeCommandExecute, ({ id }) => {
    if (!INSERT_BELOW.includes(id) || peekDocInsertPosition(univer, unitId) !== undefined)
      return
    const caret = docMainSelection(univer, unitId)
    if (caret !== undefined && caret.start === caret.end && snapshot()?.body?.tables?.some(({ endIndex }) => endIndex === caret.start) === true)
      setDocInsertPosition(univer, unitId, caret.start)
  })
  cleanup.defer(() => below.dispose())
  return cleanup.run
}
