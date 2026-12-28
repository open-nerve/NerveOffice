// 文字文档的表格守卫（doc-table-guards.ts，M6-P3 S4 spec §4.3）：判定是纯函数（按命令的参数、正文、选区与插入位置给出要说的话与收尾），
// 装上之后取消、说明、清插入位置、请 SDK 重画图片。假的 Facade 同入口守卫的单元测试；真实入口的核对在 E2E（tables.spec.ts）
import type { FUniver } from '@univerjs/core/facade'
import type { CommandEvent } from '../change-tracking/command-event.ts'
import type { DocTableGuardBody, DocTableGuardScene } from './doc-table-guards.ts'
import { DOC_TABLE_TOKENS } from '@nerve-office/contracts'
import { CommandType } from '@univerjs/core'
import { describe, expect, it, vi } from 'vitest'
import { DOC_IMAGE_IN_TABLE_MESSAGE, DOC_NESTED_TABLE_MESSAGE, DOC_TABLE_BESIDE_IMAGE_MESSAGE } from './doc-locale.ts'
import { DOC_TABLE_GUARDED_COMMANDS, docTableGuardVerdict, installDocTableGuards, keptImageAnchor } from './doc-table-guards.ts'

const { tableStart, rowStart, cellStart, cellEnd, rowEnd, tableEnd } = DOC_TABLE_TOKENS
const UNIT = 'doc-1'
const IMAGE = '\b'

/**
 * 一份正文（下标在右边）：
 * 0-2 “ab” 段落；3 空段落；4-16 一张一行两格的表格（7 是空单元格里的空段落，11-12 是“x”）；17 表格之后的空段落；
 * 18-20 “c”加内联图片（19，inline）；21-22 浮动图片的锚点（21，float）；23 空段落；24 文末的分节符
 */
const BODY: DocTableGuardBody = {
  dataStream: [
    'ab\r',
    '\r',
    `${tableStart}${rowStart}${cellStart}\r\n${cellEnd}${cellStart}x\r\n${cellEnd}${rowEnd}${tableEnd}`,
    '\r',
    `c${IMAGE}\r`,
    `${IMAGE}\r`,
    '\r\n',
  ].join(''),
  customBlocks: [{ startIndex: 19, blockId: 'inline' }, { startIndex: 21, blockId: 'float' }],
}

/** 锚点在单元格里的一张浮动图片（3，cell）：0-2 表格开始、行开始、单元格开始；3 图片；4-5 单元格的段落与分节符；6-8 结束；9-10 文末 */
const CELL_ANCHOR: DocTableGuardBody = {
  dataStream: `${tableStart}${rowStart}${cellStart}${IMAGE}\r\n${cellEnd}${rowEnd}${tableEnd}\r\n`,
  customBlocks: [{ startIndex: 3, blockId: 'cell' }],
}

function scene(options: { body?: DocTableGuardBody, selection?: number, insert?: { start: number, segmentId: string } } = {}): DocTableGuardScene {
  return {
    unitId: UNIT,
    body: () => options.body ?? BODY,
    selectionStart: () => options.selection,
    insertPosition: () => options.insert,
  }
}

const NESTED = { message: DOC_NESTED_TABLE_MESSAGE, clearInsertPosition: true, redrawDrawings: false }
const BESIDE_IMAGE = { message: DOC_TABLE_BESIDE_IMAGE_MESSAGE, clearInsertPosition: true, redrawDrawings: false }
const IMAGE_MOVED_IN = { message: DOC_IMAGE_IN_TABLE_MESSAGE, clearInsertPosition: false, redrawDrawings: true }
const IMAGE_IN_TABLE = { message: DOC_IMAGE_IN_TABLE_MESSAGE, clearInsertPosition: false, redrawDrawings: false }
const TABLE_MOVED_IN = { message: DOC_NESTED_TABLE_MESSAGE, clearInsertPosition: false, redrawDrawings: false }

describe('守卫的命令', () => {
  it('六条，每一项写明出处', () => {
    expect(DOC_TABLE_GUARDED_COMMANDS.map(guarded => guarded.id)).toEqual([
      'doc.operation.create-table',
      'doc.command.create-table',
      'doc.command.move-inline-drawing',
      'doc.command.transform-non-inline-drawing',
      'doc.command.update-doc-drawing-wrapping-style',
      'doc.command.move-block',
    ])
    expect(DOC_TABLE_GUARDED_COMMANDS.filter(guarded => guarded.source.trim() === '')).toEqual([])
  })

  it('别的命令放行', () => {
    expect(docTableGuardVerdict('doc.command.insert-text', { body: { dataStream: 'x' } }, scene({ selection: 7 }))).toBeUndefined()
  })
})

describe.each(['doc.operation.create-table', 'doc.command.create-table'])('建表格（%s）', (id) => {
  it('选区在单元格里：取消，说表格里不能再插入表格，清掉插入位置', () => {
    expect(docTableGuardVerdict(id, undefined, scene({ selection: 7 }))).toEqual(NESTED)
    expect(docTableGuardVerdict(id, undefined, scene({ selection: 11 }))).toEqual(NESTED)
  })

  it('插入位置优先于选区：插入位置在单元格里时取消，在正文里时放行（SDK 的命令先取插入位置）', () => {
    expect(docTableGuardVerdict(id, undefined, scene({ selection: 0, insert: { start: 7, segmentId: '' } }))).toEqual(NESTED)
    expect(docTableGuardVerdict(id, undefined, scene({ selection: 7, insert: { start: 3, segmentId: '' } }))).toBeUndefined()
  })

  it('正好在图片的起点（内联图片、浮动图片的锚点）：取消，说紧挨在图片前面的位置不能插入表格', () => {
    expect(docTableGuardVerdict(id, undefined, scene({ selection: 19 }))).toEqual(BESIDE_IMAGE)
    expect(docTableGuardVerdict(id, undefined, scene({ insert: { start: 21, segmentId: '' } }))).toEqual(BESIDE_IMAGE)
  })

  it('正文里别的位置放行：段落里、空段落、表格之后、图片之后', () => {
    for (const selection of [0, 2, 3, 4, 17, 20, 22, 23])
      expect(docTableGuardVerdict(id, undefined, scene({ selection })), `偏移 ${selection}`).toBeUndefined()
  })

  it('照 SDK 把开头的 0 规范为 1（文档以空段落开头时）', () => {
    const startsWithParagraph: DocTableGuardBody = { dataStream: `\r${IMAGE}\r\n`, customBlocks: [{ startIndex: 1, blockId: 'image' }] }
    expect(docTableGuardVerdict(id, undefined, scene({ body: startsWithParagraph, selection: 0 }))).toEqual(BESIDE_IMAGE)
    const startsWithText: DocTableGuardBody = { dataStream: `a${IMAGE}\r\n`, customBlocks: [{ startIndex: 1, blockId: 'image' }] }
    expect(docTableGuardVerdict(id, undefined, scene({ body: startsWithText, selection: 0 }))).toBeUndefined()
  })

  it('页眉页脚里的插入位置、没有位置、没有正文：放行，交给 SDK', () => {
    expect(docTableGuardVerdict(id, undefined, scene({ selection: 7, insert: { start: 7, segmentId: 'header-1' } }))).toBeUndefined()
    expect(docTableGuardVerdict(id, undefined, scene())).toBeUndefined()
    expect(docTableGuardVerdict(id, undefined, { ...scene({ selection: 7 }), body: () => undefined })).toBeUndefined()
  })
})

describe.each(['doc.command.move-inline-drawing', 'doc.command.transform-non-inline-drawing'])('图片的锚点挪动（%s）', (id) => {
  const move = (offset: unknown, overrides: Record<string, unknown> = {}): Record<string, unknown> => ({ unitId: UNIT, subUnitId: UNIT, drawing: { drawingId: 'inline' }, offset, segmentId: '', segmentPage: 0, ...overrides })

  it('落进单元格：取消，说表格里不能放图片，请 SDK 重画图片', () => {
    expect(docTableGuardVerdict(id, move(7), scene())).toEqual(IMAGE_MOVED_IN)
    expect(docTableGuardVerdict(id, move(12, { drawing: { drawingId: 'float' } }), scene())).toEqual(IMAGE_MOVED_IN)
  })

  it('落在表格之外放行；照 SDK 把偏移夹到 dataStream.length - 2', () => {
    for (const offset of [0, 2, 3, 17, 23, 1000])
      expect(docTableGuardVerdict(id, move(offset), scene()), `偏移 ${offset}`).toBeUndefined()
  })

  it('锚点没有变（偏移等于原锚点或原锚点加 1）放行，即使原锚点已在单元格里；变到单元格里别处仍取消', () => {
    const cell = (offset: number): Record<string, unknown> => move(offset, { drawing: { drawingId: 'cell' } })
    expect(docTableGuardVerdict(id, cell(3), scene({ body: CELL_ANCHOR }))).toBeUndefined()
    expect(docTableGuardVerdict(id, cell(4), scene({ body: CELL_ANCHOR }))).toBeUndefined()
    expect(docTableGuardVerdict(id, cell(5), scene({ body: CELL_ANCHOR }))).toEqual(IMAGE_MOVED_IN)
    expect(docTableGuardVerdict(id, cell(9), scene({ body: CELL_ANCHOR }))).toBeUndefined()
  })

  it('别的文档、页眉页脚、找不到这张图片、偏移不是整数、只要重画（needRefreshDrawings）：放行', () => {
    expect(docTableGuardVerdict(id, move(7, { unitId: 'other' }), scene())).toBeUndefined()
    expect(docTableGuardVerdict(id, move(7, { segmentId: 'header-1' }), scene())).toBeUndefined()
    expect(docTableGuardVerdict(id, move(7, { drawing: { drawingId: 'missing' } }), scene())).toBeUndefined()
    expect(docTableGuardVerdict(id, move(7.5), scene())).toBeUndefined()
    expect(docTableGuardVerdict(id, move(undefined), scene())).toBeUndefined()
    expect(docTableGuardVerdict(id, { unitId: UNIT, needRefreshDrawings: true }, scene())).toBeUndefined()
    expect(docTableGuardVerdict(id, undefined, scene())).toBeUndefined()
  })

  it('没有 segmentId 的算正文', () => {
    const params = move(7)
    delete params.segmentId
    expect(docTableGuardVerdict(id, params, scene())).toEqual(IMAGE_MOVED_IN)
  })
})

describe('缩放、旋转左上角压在表格上的浮动图片', () => {
  const TRANSFORM = 'doc.command.transform-non-inline-drawing'
  const size = (width: number, height: number, angle = 0): object => ({ size: { width, height }, angle })
  const change = (offset: number, to: object, overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
    unitId: UNIT,
    subUnitId: UNIT,
    drawing: { drawingId: 'float', docTransform: size(120, 80) },
    offset,
    docTransform: to,
    segmentId: '',
    segmentPage: 0,
    ...overrides,
  })

  it('SDK 按左上角重新认锚点，认进了单元格：交回原来的锚点', () => {
    expect(keptImageAnchor(TRANSFORM, change(12, size(60, 80)), scene()), '改宽').toBe(21)
    expect(keptImageAnchor(TRANSFORM, change(12, size(120, 60)), scene()), '改高').toBe(21)
    expect(keptImageAnchor(TRANSFORM, change(12, size(120, 80, 30)), scene()), '旋转').toBe(21)
    expect(keptImageAnchor(TRANSFORM, change(5, size(60, 40), { drawing: { drawingId: 'cell', docTransform: size(120, 80) } }), scene({ body: CELL_ANCHOR })), '锚点本来就在单元格里').toBe(3)
  })

  it('拖动时尺寸与角度都没有变：不管，照样取消', () => {
    for (const to of [size(120, 80), size(120.01, 79.99, 0.01), { size: { width: 120, height: 80 } }]) {
      expect(keptImageAnchor(TRANSFORM, change(12, to), scene())).toBeUndefined()
      expect(docTableGuardVerdict(TRANSFORM, change(12, to), scene())).toEqual(IMAGE_MOVED_IN)
    }
  })

  it('只有内联的那一条认得“只要重画”：浮动图片的带着它也照样移动，照样取消', () => {
    const params = change(12, size(120, 80), { needRefreshDrawings: true })
    expect(docTableGuardVerdict(TRANSFORM, params, scene())).toEqual(IMAGE_MOVED_IN)
    expect(docTableGuardVerdict('doc.command.move-inline-drawing', params, scene())).toBeUndefined()
  })

  it('没有认进单元格的照 SDK 的来；别的命令、别的文档、找不到这张图片、参数不全也不管', () => {
    expect(keptImageAnchor(TRANSFORM, change(0, size(60, 40)), scene())).toBeUndefined()
    expect(keptImageAnchor(TRANSFORM, change(21, size(60, 40)), scene())).toBeUndefined()
    expect(keptImageAnchor('doc.command.move-inline-drawing', change(12, size(60, 40)), scene())).toBeUndefined()
    expect(keptImageAnchor(TRANSFORM, change(12, size(60, 40), { unitId: 'other' }), scene())).toBeUndefined()
    expect(keptImageAnchor(TRANSFORM, change(12, size(60, 40), { drawing: { drawingId: 'missing', docTransform: size(120, 80) } }), scene())).toBeUndefined()
    expect(keptImageAnchor(TRANSFORM, change(12, size(60, 40), { drawing: { drawingId: 'float' } }), scene())).toBeUndefined()
    expect(keptImageAnchor(TRANSFORM, change(12, {}), scene())).toBeUndefined()
    expect(keptImageAnchor(TRANSFORM, undefined, scene())).toBeUndefined()
  })
})

describe('改环绕方式（doc.command.update-doc-drawing-wrapping-style）', () => {
  const ID = 'doc.command.update-doc-drawing-wrapping-style'
  const wrap = (wrappingStyle: string, drawingIds: readonly string[], unitId = UNIT): Record<string, unknown> => ({ unitId, subUnitId: unitId, drawings: drawingIds.map(drawingId => ({ unitId, subUnitId: unitId, drawingId })), wrappingStyle })

  it('改为内联，有一张的锚点在单元格里：取消，说表格里不能放图片（不用重画）', () => {
    expect(docTableGuardVerdict(ID, wrap('inline', ['cell']), scene({ body: CELL_ANCHOR }))).toEqual(IMAGE_IN_TABLE)
    expect(docTableGuardVerdict(ID, wrap('inline', ['missing', 'cell']), scene({ body: CELL_ANCHOR }))).toEqual(IMAGE_IN_TABLE)
  })

  it('改为内联、锚点都在表格之外，或改为别的环绕方式：放行', () => {
    expect(docTableGuardVerdict(ID, wrap('inline', ['float', 'inline']), scene())).toBeUndefined()
    for (const style of ['wrapSquare', 'wrapTopAndBottom', 'behindText', 'inFrontOfText'])
      expect(docTableGuardVerdict(ID, wrap(style, ['cell']), scene({ body: CELL_ANCHOR })), style).toBeUndefined()
  })

  it('别的文档、没有图片的列表：放行', () => {
    expect(docTableGuardVerdict(ID, wrap('inline', ['cell'], 'other'), scene({ body: CELL_ANCHOR }))).toBeUndefined()
    expect(docTableGuardVerdict(ID, { unitId: UNIT, wrappingStyle: 'inline' }, scene({ body: CELL_ANCHOR }))).toBeUndefined()
  })
})

describe('段落拖动（doc.command.move-block）', () => {
  const ID = 'doc.command.move-block'
  const block = (startOffset: number, endOffset: number, targetOffset: number, unitId = UNIT): Record<string, unknown> => ({ unitId, sourceRange: { startOffset, endOffset }, targetOffset })

  it('把表格移进单元格：取消，说表格里不能再插入表格（不碰插入位置）', () => {
    const twoTables: DocTableGuardBody = { dataStream: `${BODY.dataStream.slice(0, 17)}${BODY.dataStream.slice(4, 17)}\r\n` }
    // 4-16 第一张表格，17-29 第二张表格：把第二张移进第一张的第一格
    expect(docTableGuardVerdict(ID, block(17, 30, 7), scene({ body: twoTables }))).toEqual(TABLE_MOVED_IN)
  })

  it('把含图片的段落移进单元格：取消，说表格里不能放图片（不用重画）', () => {
    expect(docTableGuardVerdict(ID, block(18, 21, 7), scene())).toEqual(IMAGE_IN_TABLE)
    expect(docTableGuardVerdict(ID, block(21, 23, 11), scene())).toEqual(IMAGE_IN_TABLE)
  })

  it('只有文字的段落移进单元格、移到表格之外、目标落在移动的范围之内（SDK 什么也不做）：放行', () => {
    expect(docTableGuardVerdict(ID, block(0, 3, 7), scene())).toBeUndefined()
    expect(docTableGuardVerdict(ID, block(18, 21, 0), scene())).toBeUndefined()
    expect(docTableGuardVerdict(ID, block(4, 17, 7), scene())).toBeUndefined()
    expect(docTableGuardVerdict(ID, block(5, 5, 7), scene())).toBeUndefined()
  })

  it('没有 unitId、写成空串的都按当前文档判定（SDK 也这样取文档）；别的文档放行；参数不全放行', () => {
    const { unitId: _omitted, ...omitted } = block(18, 21, 7)
    expect(docTableGuardVerdict(ID, omitted, scene())).toEqual(IMAGE_IN_TABLE)
    expect(docTableGuardVerdict(ID, block(18, 21, 7, ''), scene())).toEqual(IMAGE_IN_TABLE)
    expect(docTableGuardVerdict(ID, block(18, 21, 7, 'other'), scene())).toBeUndefined()
    expect(docTableGuardVerdict(ID, { unitId: UNIT, targetOffset: 7 }, scene())).toBeUndefined()
  })
})

function fakeFacade() {
  const listeners: ((event: CommandEvent) => void)[] = []
  const api = {
    Event: { BeforeCommandExecute: 'BeforeCommandExecute' },
    addEvent: vi.fn((name: string, listener: (event: CommandEvent) => void) => {
      if (name !== 'BeforeCommandExecute')
        throw new Error(`表格守卫只订阅 BeforeCommandExecute，不订阅 ${name}`)
      listeners.push(listener)
      return { dispose: () => listeners.splice(listeners.indexOf(listener), 1) }
    }),
  }
  const fire = (event: CommandEvent): CommandEvent => {
    for (const listener of [...listeners])
      listener(event)
    return event
  }
  return { api: api as unknown as FUniver, fire, listenerCount: () => listeners.length }
}

const command = (id: string, params?: object): CommandEvent => ({ id, type: CommandType.COMMAND, params })

function install(options: { selection?: number, insert?: { start: number, segmentId: string }, cropping?: string } = {}) {
  const facade = fakeFacade()
  const notify = vi.fn<(message: string) => void>()
  const clear = vi.fn<() => void>()
  const redrawDrawings = vi.fn<() => void>()
  const body = vi.fn(() => BODY)
  const selectionStart = vi.fn(() => options.selection)
  const peek = vi.fn(() => options.insert)
  const guard = installDocTableGuards(facade.api, { unitId: UNIT, body, selectionStart, insertPosition: { peek, clear }, cropping: drawingId => drawingId === options.cropping, notify, redrawDrawings })
  return { facade, guard, notify, clear, redrawDrawings, body, selectionStart, peek }
}

describe('装上的表格守卫', () => {
  it('取消建表格：说明一次、清掉插入位置，不重画', () => {
    const { facade, notify, clear, redrawDrawings } = install({ selection: 7 })
    expect(facade.fire(command('doc.operation.create-table')).cancel).toBe(true)
    expect(notify.mock.calls).toEqual([[DOC_NESTED_TABLE_MESSAGE]])
    expect(clear).toHaveBeenCalledTimes(1)
    expect(redrawDrawings).not.toHaveBeenCalled()
  })

  it('取消图片的挪动：说明一次，事件处理完之后（微任务里）请 SDK 重画图片，不清插入位置', async () => {
    const { facade, notify, clear, redrawDrawings } = install()
    expect(facade.fire(command('doc.command.move-inline-drawing', { unitId: UNIT, drawing: { drawingId: 'inline' }, offset: 7, segmentId: '' })).cancel).toBe(true)
    expect(notify.mock.calls).toEqual([[DOC_IMAGE_IN_TABLE_MESSAGE]])
    expect(redrawDrawings).not.toHaveBeenCalled()
    await Promise.resolve()
    expect(redrawDrawings).toHaveBeenCalledTimes(1)
    expect(clear).not.toHaveBeenCalled()
  })

  it.each(['doc.command.move-inline-drawing', 'doc.command.transform-non-inline-drawing'])('正在裁剪的图片（%s）：拖它是换框里露出哪一块，不是往表格里放，不取消、不改、不说、不重画；别的图片照旧', async (id) => {
    const { facade, notify, redrawDrawings } = install({ cropping: 'float' })
    const move = (drawingId: string): object => ({ unitId: UNIT, drawing: { drawingId }, offset: 7, segmentId: '' })
    const event = facade.fire(command(id, move('float')))
    await Promise.resolve()
    expect([event.cancel, event.params, notify.mock.calls.length, redrawDrawings.mock.calls.length]).toEqual([undefined, move('float'), 0, 0])
    expect(facade.fire(command(id, move('inline'))).cancel).toBe(true)
    expect(notify.mock.calls).toEqual([[DOC_IMAGE_IN_TABLE_MESSAGE]])
  })

  it('缩放左上角压在表格上的浮动图片：带的位置改回原来的锚点，照常执行，不说、不重画', async () => {
    const { facade, notify, redrawDrawings } = install()
    const size = (width: number, height: number): object => ({ size: { width, height } })
    const event = facade.fire(command('doc.command.transform-non-inline-drawing', { unitId: UNIT, drawing: { drawingId: 'float', docTransform: size(120, 80) }, offset: 12, docTransform: size(60, 40), segmentId: '' }))
    expect(event.cancel).toBeUndefined()
    expect(event.params).toMatchObject({ offset: 21, docTransform: size(60, 40) })
    await Promise.resolve()
    expect([notify, redrawDrawings].map(spy => spy.mock.calls.length)).toEqual([0, 0])
  })

  it('放行的不取消、不说；只在守卫的命令上读正文、选区与插入位置', () => {
    const { facade, notify, body, selectionStart, peek } = install({ selection: 3 })
    expect(facade.fire(command('doc.command.insert-text', { body: { dataStream: 'x' } })).cancel).toBeUndefined()
    expect([body, selectionStart, peek].map(read => read.mock.calls.length)).toEqual([0, 0, 0])
    expect(facade.fire(command('doc.command.create-table', { rowCount: 2, colCount: 2 })).cancel).toBeUndefined()
    expect(notify).not.toHaveBeenCalled()
  })

  it('已被前面的守卫取消的事件不再判：不说、不清、不重画', async () => {
    const { facade, notify, clear, redrawDrawings, peek } = install({ selection: 7 })
    const event = { ...command('doc.operation.create-table'), cancel: true }
    facade.fire(event)
    await Promise.resolve()
    expect([notify, clear, redrawDrawings, peek].map(spy => spy.mock.calls.length)).toEqual([0, 0, 0, 0])
  })

  it('销毁之后退订；可以重复销毁', () => {
    const { facade, guard, notify } = install({ selection: 7 })
    expect(facade.listenerCount()).toBe(1)
    guard.dispose()
    guard.dispose()
    expect(facade.listenerCount()).toBe(0)
    expect(facade.fire(command('doc.operation.create-table')).cancel).toBeUndefined()
    expect(notify).not.toHaveBeenCalled()
  })
})
