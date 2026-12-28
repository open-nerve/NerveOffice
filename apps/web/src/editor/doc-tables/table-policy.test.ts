// 表格的行列命令（M6-P4 S11 spec §3～§5）：真实的 docs 模型、历史与排版，命令按 SDK 的 id 执行。没有合并的格子时，正文、属性与插入之后的光标都与
// SDK 自己的命令相同（对照的一份跑的就是 SDK 的），只有删除之后的光标不同：SDK 总放回整张表格的第一格，平台放在顶上来的那一格；有合并的格子时，
// 合并的范围随着行列变大变小，剩下的格子里的字一个不丢
import type { IDocumentBody, IDocumentData } from '@univerjs/core'
import type { LaidOutDoc, SelectedCells } from '../testing/doc-layout.test-support.ts'
import type { DrawnTable } from '../testing/doc-table.test-support.ts'
import { CommandType, ICommandService } from '@univerjs/core'
import { FUniver } from '@univerjs/core/facade'
import { DocContentInsertService, DocSelectionManagerService } from '@univerjs/docs'
import { DocTableDeleteColumnsCommand, DocTableDeleteRowsCommand, DocTableDeleteTableCommand, DocTableInsertColumnCommand, DocTableInsertRowCommand, DocTableTabCommand } from '@univerjs/docs-ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { injectorOf, peekDocInsertPosition, setDocInsertPosition, validateDocBodyStructure } from '../internal-api/common.ts'
import { canvasStandIn, layOut, openLaidOutDoc, UNIT } from '../testing/doc-layout.test-support.ts'
import { caretCell, caretInto, comparable, drawTable, tableCells, tableDoc } from '../testing/doc-table.test-support.ts'
import { DOC_TABLE_COMMANDS, installDocTables } from './table-policy.ts'
import '@univerjs/docs/facade'

vi.hoisted(() => {
  // jsdom 没有 Path2D：界面包在模块求值时可能创建它
  globalThis.Path2D ??= class {} as unknown as typeof Path2D
})

const { insertRow, insertColumn, removeRows, removeColumns, tab } = DOC_TABLE_COMMANDS
/** SDK 的参数：上方、左方是 0，下方、右方是 1 */
const BEFORE = { position: 0 }
const AFTER = { position: 1 }

/** 标题占满一行，甲占两行，庚占两列 */
const MERGED: DrawnTable = [
  ['标题', '←', '←'],
  ['甲', '乙', '丙'],
  ['↑', '丁', '戊'],
  ['己', '庚', '←'],
]
const PLAIN: DrawnTable = [
  ['一', '二', '三'],
  ['四', '五', '六'],
  ['七', '八', '九'],
]

const opened: LaidOutDoc[] = []

/** 命令是 SDK 自己的 */
function openWithSdk(data: IDocumentData): LaidOutDoc {
  const doc = openLaidOutDoc(data)
  opened.push(doc)
  const commands = injectorOf(doc.univer).get(ICommandService)
  for (const command of [DocTableInsertRowCommand, DocTableInsertColumnCommand, DocTableDeleteRowsCommand, DocTableDeleteColumnsCommand, DocTableDeleteTableCommand, DocTableTabCommand])
    commands.registerCommand(command)
  return doc
}

/** 命令由平台接管 */
function open(data: IDocumentData): LaidOutDoc {
  const doc = openWithSdk(data)
  installDocTables(doc.univer, FUniver.newAPI(doc.univer), { unitId: UNIT, snapshot: doc.snapshot, select: doc.select })
  return doc
}

/** 界面上都是异步执行的：SDK 的这几条命令交回 Promise，同步执行会抛错 */
async function run(doc: LaidOutDoc, id: string, params?: object): Promise<boolean> {
  return injectorOf(doc.univer).get(ICommandService).executeCommand(id, params)
}

function bodyOf(doc: LaidOutDoc): IDocumentBody {
  const { body } = doc.snapshot()
  if (body === undefined)
    throw new Error('没有正文')
  return body
}

/** 改过之后：结构对，排得出来，光标在看得见的一格里 */
function expectSound(doc: LaidOutDoc): void {
  const body = bodyOf(doc)
  expect(validateDocBodyStructure(body)).toEqual([])
  const { tableSource } = doc.snapshot()
  const content = { ...body, dataStream: body.dataStream.slice(0, -2), paragraphs: body.paragraphs?.slice(0, -1) ?? [], sectionBreaks: body.sectionBreaks?.slice(0, -1) ?? [] }
  expect(layOut(content, tableSource === undefined ? {} : { tableSource }).finite, '排得出来').toBe(true)
  const caret = caretCell(doc)
  expect(caret, '光标在一格里').toBeDefined()
  const [row, column] = caret ?? [0, 0]
  expect(drawTable(doc.snapshot())[row]?.[column], '光标所在的格子看得见').not.toMatch(/^[←↑？]/u)
}

/** 段落与分节符的 id 是随机的，比较时去掉 */
function withoutIds(data: IDocumentData): unknown {
  const { body, tableSource } = data
  return {
    tableSource,
    body: {
      ...body,
      paragraphs: body?.paragraphs?.map(({ paragraphId, ...paragraph }) => paragraph),
      sectionBreaks: body?.sectionBreaks?.map(({ sectionId, ...sectionBreak }) => sectionBreak),
    },
  }
}

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => canvasStandIn())
})
afterEach(() => {
  for (const doc of opened.splice(0))
    doc.dispose()
  vi.restoreAllMocks()
})

describe('没有合并的格子：正文、属性与插入之后的光标都与 SDK 自己的命令相同', () => {
  const COMMANDS = [
    ['上方插入行', insertRow, BEFORE],
    ['下方插入行', insertRow, AFTER],
    ['左方插入列', insertColumn, BEFORE],
    ['右方插入列', insertColumn, AFTER],
    ['删除行', removeRows, undefined],
    ['删除列', removeColumns, undefined],
  ] as const

  it.each(COMMANDS)('%s：光标在每一格里各做一次', async (_name, id, params) => {
    for (const text of PLAIN.flat()) {
      const [ours, sdk] = [open(tableDoc(PLAIN)), openWithSdk(tableDoc(PLAIN))]
      for (const doc of [ours, sdk]) {
        caretInto(doc, text)
        await run(doc, id, params)
      }
      expect(withoutIds(ours.snapshot()), text).toEqual(withoutIds(sdk.snapshot()))
      expect(bodyOf(ours).dataStream, '前提：SDK 的命令改了文档').not.toBe(tableDoc(PLAIN).body?.dataStream)
      if (id === insertRow || id === insertColumn)
        expect(ours.selections(), `${text}：光标`).toEqual(sdk.selections())
      expectSound(ours)
    }
  })

  it.each(COMMANDS)('%s：选中 2 行 2 列', async (_name, id, params) => {
    const [ours, sdk] = [open(tableDoc(PLAIN)), openWithSdk(tableDoc(PLAIN))]
    for (const doc of [ours, sdk]) {
      doc.selectCells('五', '九', { startRow: 1, endRow: 2, startColumn: 1, endColumn: 2 })
      await run(doc, id, params)
    }
    expect(withoutIds(ours.snapshot())).toEqual(withoutIds(sdk.snapshot()))
    expectSound(ours)
  })

  it('全部的行、全部的列：去掉整张表格', async () => {
    for (const id of [removeRows, removeColumns]) {
      const doc = open(tableDoc(PLAIN))
      doc.selectCells('一', '九', { startRow: 0, endRow: 2, startColumn: 0, endColumn: 2 })
      await run(doc, id)
      expect(bodyOf(doc).dataStream).toBe('上面\r下面\r\n')
      expect(doc.snapshot().tableSource).toEqual({})
      doc.undo()
      expect(drawTable(doc.snapshot())).toEqual(PLAIN)
    }
  })

  it('光标不在表格里：什么也不做', async () => {
    const doc = open(tableDoc(PLAIN))
    caretInto(doc, '上面')
    const before = structuredClone(doc.snapshot())
    for (const [, id, params] of COMMANDS)
      expect(await run(doc, id, params)).toBe(false)
    expect(doc.snapshot()).toEqual(before)
  })
})

describe('有合并的格子：插入行列', () => {
  it.each<readonly [string, string, string, object, DrawnTable]>([
    ['乙的上方：在标题与它之间', '乙', insertRow, BEFORE, [['标题', '←', '←'], ['', '', ''], ['甲', '乙', '丙'], ['↑', '丁', '戊'], ['己', '庚', '←']]],
    ['乙的下方：在甲占的两行中间，甲跟着占三行', '乙', insertRow, AFTER, [['标题', '←', '←'], ['甲', '乙', '丙'], ['↑', '', ''], ['↑', '丁', '戊'], ['己', '庚', '←']]],
    ['丁的上方：同一个位置', '丁', insertRow, BEFORE, [['标题', '←', '←'], ['甲', '乙', '丙'], ['↑', '', ''], ['↑', '丁', '戊'], ['己', '庚', '←']]],
    ['甲的下方：在它占的两行下面', '甲', insertRow, AFTER, [['标题', '←', '←'], ['甲', '乙', '丙'], ['↑', '丁', '戊'], ['', '', ''], ['己', '庚', '←']]],
    ['甲的上方', '甲', insertRow, BEFORE, [['标题', '←', '←'], ['', '', ''], ['甲', '乙', '丙'], ['↑', '丁', '戊'], ['己', '庚', '←']]],
    ['标题的上方', '标题', insertRow, BEFORE, [['', '', ''], ...MERGED]],
    ['庚的下方：最后一行', '庚', insertRow, AFTER, [...MERGED, ['', '', '']]],
    ['乙的右方：标题、庚跨过新的一列', '乙', insertColumn, AFTER, [['标题', '←', '←', '←'], ['甲', '乙', '', '丙'], ['↑', '丁', '', '戊'], ['己', '庚', '←', '←']]],
    ['丙的左方：同一个位置', '丙', insertColumn, BEFORE, [['标题', '←', '←', '←'], ['甲', '乙', '', '丙'], ['↑', '丁', '', '戊'], ['己', '庚', '←', '←']]],
    ['甲的右方：标题跨过去，庚不', '甲', insertColumn, AFTER, [['标题', '←', '←', '←'], ['甲', '', '乙', '丙'], ['↑', '', '丁', '戊'], ['己', '', '庚', '←']]],
    ['标题的右方：在它占的三列右边', '标题', insertColumn, AFTER, [['标题', '←', '←', ''], ['甲', '乙', '丙', ''], ['↑', '丁', '戊', ''], ['己', '庚', '←', '']]],
    ['庚的右方：在它占的两列右边', '庚', insertColumn, AFTER, [['标题', '←', '←', ''], ['甲', '乙', '丙', ''], ['↑', '丁', '戊', ''], ['己', '庚', '←', '']]],
    ['标题的左方', '标题', insertColumn, BEFORE, [['', '标题', '←', '←'], ['', '甲', '乙', '丙'], ['', '↑', '丁', '戊'], ['', '己', '庚', '←']]],
  ])('%s；一步撤销，重做回来', async (_name, text, id, params, expected) => {
    const doc = open(tableDoc(MERGED))
    const before = structuredClone(comparable(doc.snapshot()))
    caretInto(doc, text)
    expect(await run(doc, id, params)).toBe(true)
    expect(drawTable(doc.snapshot())).toEqual(expected)
    expectSound(doc)
    const [row, column] = caretCell(doc) ?? [-1, -1]
    expect(expected[row]?.[column], '光标在新的一格里').toBe('')
    const after = structuredClone(comparable(doc.snapshot()))
    doc.undo()
    expect(comparable(doc.snapshot()), '一步撤销，与原来一样').toEqual(before)
    doc.redo()
    expect(comparable(doc.snapshot()), '重做回来').toEqual(after)
  })

  it('选中的几格碰到合并的：按画出来的范围算', async () => {
    // 从甲拖到丙，画出来是两整行
    const cells: SelectedCells = { startRow: 1, endRow: 2, startColumn: 0, endColumn: 2 }
    const below = open(tableDoc(MERGED))
    below.selectCells('甲', '丙', cells)
    await run(below, insertRow, AFTER)
    expect(drawTable(below.snapshot())).toEqual([['标题', '←', '←'], ['甲', '乙', '丙'], ['↑', '丁', '戊'], ['', '', ''], ['己', '庚', '←']])
    const right = open(tableDoc(MERGED))
    right.selectCells('甲', '丙', cells)
    await run(right, insertColumn, AFTER)
    expect(drawTable(right.snapshot())).toEqual([['标题', '←', '←', ''], ['甲', '乙', '丙', ''], ['↑', '丁', '戊', ''], ['己', '庚', '←', '']])
  })
})

describe('有合并的格子：删除行列', () => {
  it.each<readonly [string, string, string, DrawnTable]>([
    ['乙那一行：甲挪到剩下的那一行', '乙', removeRows, [['标题', '←', '←'], ['甲', '丁', '戊'], ['己', '庚', '←']]],
    ['丁那一行：甲剩一行', '丁', removeRows, [['标题', '←', '←'], ['甲', '乙', '丙'], ['己', '庚', '←']]],
    ['甲那一行：它占的两行', '甲', removeRows, [['标题', '←', '←'], ['己', '庚', '←']]],
    ['标题那一行', '标题', removeRows, [['甲', '乙', '丙'], ['↑', '丁', '戊'], ['己', '庚', '←']]],
    ['己那一列：标题留在剩下的两列上', '己', removeColumns, [['标题', '←'], ['乙', '丙'], ['丁', '戊'], ['庚', '←']]],
    ['丙那一列：标题、庚各少一列', '丙', removeColumns, [['标题', '←'], ['甲', '乙'], ['↑', '丁'], ['己', '庚']]],
    ['乙那一列：庚挪到剩下的那一列', '乙', removeColumns, [['标题', '←'], ['甲', '丙'], ['↑', '戊'], ['己', '庚']]],
    ['庚那一列：它占的两列；甲的第二行没有别的格子了，一并收掉', '庚', removeColumns, [['标题'], ['甲'], ['己']]],
  ])('%s；一步撤销，重做回来', async (_name, text, id, expected) => {
    const doc = open(tableDoc(MERGED))
    const before = structuredClone(comparable(doc.snapshot()))
    caretInto(doc, text)
    expect(await run(doc, id)).toBe(true)
    expect(drawTable(doc.snapshot())).toEqual(expected)
    expectSound(doc)
    const after = structuredClone(comparable(doc.snapshot()))
    doc.undo()
    expect(comparable(doc.snapshot()), '一步撤销，与原来一样').toEqual(before)
    doc.redo()
    expect(comparable(doc.snapshot()), '重做回来').toEqual(after)
  })

  it('光标在占满一行的标题里删除列：整张表格', async () => {
    const doc = open(tableDoc(MERGED))
    caretInto(doc, '标题')
    await run(doc, removeColumns)
    expect(bodyOf(doc).dataStream).toBe('上面\r下面\r\n')
  })

  it('选中的几格碰到合并的：画出来的几行、几列都删', async () => {
    const rows = open(tableDoc(MERGED))
    rows.selectCells('甲', '丙', { startRow: 1, endRow: 2, startColumn: 0, endColumn: 2 })
    await run(rows, removeRows)
    expect(drawTable(rows.snapshot())).toEqual([['标题', '←', '←'], ['己', '庚', '←']])
    const columns = open(tableDoc(MERGED))
    columns.selectCells('甲', '丁', { startRow: 1, endRow: 2, startColumn: 0, endColumn: 1 })
    await run(columns, removeColumns)
    expect(drawTable(columns.snapshot())).toEqual([['标题'], ['丙'], ['戊'], ['庚']])
  })

  it('几行几列并成的一格：删掉它的第一行、第一列，字和底色跟着挪到剩下的左上角', async () => {
    const data = tableDoc([['大', '←', '一'], ['↑', '↑', '二'], ['三', '四', '五']])
    Object.assign(data.tableSource?.t0?.tableRows[0]?.tableCells[0] ?? {}, { backgroundColor: { rgb: '#ffeecc' } })
    const doc = open(data)
    caretInto(doc, '一')
    await run(doc, removeRows)
    expect(drawTable(doc.snapshot())).toEqual([['大', '←', '二'], ['三', '四', '五']])
    caretInto(doc, '三')
    await run(doc, removeColumns)
    expect(drawTable(doc.snapshot())).toEqual([['大', '二'], ['四', '五']])
    expect(doc.snapshot().tableSource?.t0?.tableRows[0]?.tableCells[0]).toMatchObject({ backgroundColor: { rgb: '#ffeecc' } })
    expectSound(doc)
  })

  it('挪走的内容带着它的段落、样式与链接', async () => {
    const data = tableDoc([['甲\r第二段', '乙'], ['↑', '丁']])
    const { body } = data
    if (body === undefined)
      throw new Error('没有正文')
    const at = body.dataStream.indexOf('第二段')
    body.textRuns = [{ st: at, ed: at + 1, ts: { bl: 1 } }]
    body.customRanges = [{ rangeId: 'link', rangeType: 0, startIndex: at, endIndex: at + 2, properties: { url: 'https://example.com/' } }]
    for (const paragraph of body.paragraphs ?? []) {
      if (paragraph.startIndex === at - 1)
        paragraph.paragraphStyle = { horizontalAlign: 2 }
    }
    const doc = open(data)
    const before = structuredClone(comparable(doc.snapshot()))
    caretInto(doc, '乙')
    await run(doc, removeRows)
    expect(drawTable(doc.snapshot())).toEqual([['甲\r第二段', '丁']])
    const moved = bodyOf(doc)
    const start = moved.dataStream.indexOf('第二段')
    expect(moved.textRuns).toEqual([{ st: start, ed: start + 1, ts: { bl: 1 } }])
    expect(moved.customRanges).toMatchObject([{ startIndex: start, endIndex: start + 2, properties: { url: 'https://example.com/' } }])
    expect(moved.paragraphs?.find(paragraph => paragraph.startIndex === start - 1)?.paragraphStyle).toEqual({ horizontalAlign: 2 })
    expect(new Set(moved.paragraphs?.map(({ paragraphId }) => paragraphId)).size, '段落的 id 没有重复').toBe(moved.paragraphs?.length)
    expectSound(doc)
    doc.undo()
    expect(comparable(doc.snapshot())).toEqual(before)
  })
})

describe('新的格子照旁边那一格', () => {
  const BORDER = { color: { rgb: '#112233' }, width: { v: 2 }, dashStyle: 1 }

  /** 第一行有底色与粗边框、居中，是标题样式；第二行只有粗边框 */
  function formatted(): IDocumentData {
    const data = tableDoc([['甲', '乙'], ['丙', '丁']])
    for (const [row, line] of (data.tableSource?.t0?.tableRows ?? []).entries()) {
      for (const [column, cell] of line.tableCells.entries())
        Object.assign(cell, { borderTop: BORDER, borderBottom: BORDER, borderLeft: BORDER, borderRight: BORDER, vAlign: 3, ...(row === 0 ? { backgroundColor: { rgb: column === 0 ? '#aa0000' : '#00aa00' } } : {}) })
    }
    const first = tableCells(data)[0]?.[0]
    for (const paragraph of data.body?.paragraphs ?? []) {
      if (first !== undefined && paragraph.startIndex > first.start && paragraph.startIndex < first.end)
        Object.assign(paragraph, { paragraphStyle: { horizontalAlign: 2, spaceAbove: { v: 7 }, namedStyleType: 4, headingId: 'abc' }, bullet: { listId: 'x', listType: 'ORDER_LIST', nestingLevel: 0 } })
    }
    return data
  }

  it('边框、段落的对齐与间距照旧；底色、标题与编号不带过来', async () => {
    const doc = open(formatted())
    caretInto(doc, '甲')
    await run(doc, insertRow, AFTER)
    const cells = doc.snapshot().tableSource?.t0?.tableRows[1]?.tableCells
    expect(cells?.[0]).toMatchObject({ borderTop: BORDER, borderBottom: BORDER, borderLeft: BORDER, borderRight: BORDER })
    expect(cells?.[0]).not.toHaveProperty('backgroundColor')
    const inserted = tableCells(doc.snapshot())[1]?.[0]
    const paragraph = bodyOf(doc).paragraphs?.find(item => inserted !== undefined && item.startIndex > inserted.start && item.startIndex < inserted.end)
    expect(paragraph?.paragraphStyle).toEqual({ horizontalAlign: 2, spaceAbove: { v: 7 } })
    expect(paragraph).not.toHaveProperty('bullet')
  })

  it('右方插入列：底色留在原来的格子上（SDK 的命令会把它挪到新的一列）', async () => {
    const doc = open(formatted())
    caretInto(doc, '甲')
    await run(doc, insertColumn, AFTER)
    expect(drawTable(doc.snapshot())).toEqual([['甲', '', '乙'], ['丙', '', '丁']])
    expect(doc.snapshot().tableSource?.t0?.tableRows[0]?.tableCells.map(cell => cell.backgroundColor?.rgb)).toEqual(['#aa0000', undefined, '#00aa00'])
  })
})

describe('撤销', () => {
  it('刚键入的字与接着的插入行是两步', async () => {
    const doc = open(tableDoc(MERGED))
    const at = bodyOf(doc).dataStream.indexOf('乙') + 1
    doc.select(at)
    await run(doc, 'doc.command.insert-text', { unitId: UNIT, segmentId: '', body: { dataStream: 'x' }, range: { startOffset: at, endOffset: at, collapsed: true } })
    caretInto(doc, '乙x')
    await run(doc, insertRow, AFTER)
    expect(drawTable(doc.snapshot())).toHaveLength(5)
    doc.undo()
    expect(drawTable(doc.snapshot())).toHaveLength(4)
    expect(bodyOf(doc).dataStream).toContain('乙x')
    doc.undo()
    expect(bodyOf(doc).dataStream).not.toContain('乙x')
  })
})

describe('Tab 与 Shift+Tab', () => {
  /** 现在选中的字所在的格子 */
  function selectedText(doc: LaidOutDoc): string {
    const [[start, end] = [-1, -1]] = doc.selections()
    return bodyOf(doc).dataStream.slice(start, end)
  }

  it('依次走过看得见的格子，合并掉的跳过；最后一格再按就在下面插入一行', async () => {
    const doc = open(tableDoc(MERGED))
    caretInto(doc, '标题')
    const seen: string[] = []
    for (let index = 0; index < 7; index += 1) {
      expect(await run(doc, tab, { shift: false })).toBe(true)
      seen.push(selectedText(doc))
    }
    expect(seen).toEqual(['甲', '乙', '丙', '丁', '戊', '己', '庚'])
    await run(doc, tab, { shift: false })
    expect(drawTable(doc.snapshot())).toEqual([...MERGED, ['', '', '']])
    expect(caretCell(doc)).toEqual([4, 0])
  })

  it('往回走；第一格再按留在原地', async () => {
    const doc = open(tableDoc(MERGED))
    caretInto(doc, '庚')
    const seen: string[] = []
    for (let index = 0; index < 7; index += 1) {
      await run(doc, tab, { shift: true })
      seen.push(selectedText(doc))
    }
    expect(seen).toEqual(['己', '戊', '丁', '丙', '乙', '甲', '标题'])
    expect(await run(doc, tab, { shift: true })).toBe(true)
    expect(selectedText(doc)).toBe('标题')
    expect(drawTable(doc.snapshot())).toEqual(MERGED)
  })

  it('没有合并时与 SDK 自己的一样：走到同一格，选中同样的字', async () => {
    for (const shift of [false, true]) {
      for (const text of PLAIN.flat()) {
        const [ours, sdk] = [open(tableDoc(PLAIN)), openWithSdk(tableDoc(PLAIN))]
        for (const doc of [ours, sdk])
          caretInto(doc, text)
        // SDK 只是请界面把选区挪过去，这里没有界面：记下它要挪到哪里。没有请的，选区就是变更之后的那一处
        const asked: (readonly (number | undefined)[])[] = []
        const subscription = injectorOf(sdk.univer).get(DocSelectionManagerService).refreshSelection$.subscribe((request) => {
          for (const { startOffset, endOffset } of request?.docRanges ?? [])
            asked.push([startOffset, endOffset])
        })
        asked.length = 0
        for (const doc of [ours, sdk])
          await run(doc, tab, { shift })
        subscription.unsubscribe()
        const step = `${text}，${shift ? 'Shift+Tab' : 'Tab'}`
        expect(ours.selections(), step).toEqual(asked.length > 0 ? asked : sdk.selections())
        expect(withoutIds(ours.snapshot()), step).toEqual(withoutIds(sdk.snapshot()))
      }
    }
  })
})

describe('表格把手的“在下方插入”（M6-P6）：三种列表与分割线插在表格紧下面', () => {
  const IDS = ['doc.command.insert-order-list-bellow', 'doc.command.insert-bullet-list-bellow', 'doc.command.insert-check-list-bellow', 'doc.command.insert-horizontal-line-bellow'] as const

  /** SDK 的命令没有导出：用同一个 id 的替身，记下执行时取得到的插入位置 */
  function openWithInserts() {
    const doc = open(tableDoc(PLAIN))
    const seen: unknown[] = []
    for (const id of IDS)
      injectorOf(doc.univer).get(ICommandService).registerCommand({ id, type: CommandType.COMMAND, handler: () => seen.push(peekDocInsertPosition(doc.univer, UNIT)) > 0 })
    const { endIndex = 0 } = bodyOf(doc).tables?.[0] ?? {}
    return { doc, seen, endIndex }
  }

  it.each(IDS)('%s：光标在表格后面、没有插入位置（SDK 点把手的菜单时只放了光标），位置定在表格后面', async (id) => {
    const { doc, seen, endIndex } = openWithInserts()
    doc.select(endIndex)
    await run(doc, id)
    expect(seen).toEqual([{ start: endIndex, segmentId: '' }])
  })

  it('段落的把手设下的位置照旧；光标不在表格后面、选中了文字、别的命令都不设', async () => {
    const { doc, seen, endIndex } = openWithInserts()
    doc.select(endIndex)
    setDocInsertPosition(doc.univer, UNIT, 1)
    await run(doc, IDS[0])
    expect(seen.splice(0)).toEqual([{ start: 1, segmentId: '' }])
    injectorOf(doc.univer).get(DocContentInsertService).clearInsertRange()
    for (const [start, end] of [[endIndex + 1, endIndex + 1], [0, 0], [endIndex, endIndex + 1]] as const) {
      doc.select(start, end)
      await run(doc, IDS[0])
      expect(seen.splice(0), `${start}–${end}`).toEqual([undefined])
    }
    doc.select(endIndex)
    await run(doc, insertRow, AFTER)
    expect(peekDocInsertPosition(doc.univer, UNIT)).toBeUndefined()
  })
})
