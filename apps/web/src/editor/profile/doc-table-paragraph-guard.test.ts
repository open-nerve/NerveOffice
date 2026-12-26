// 表格前后保证有段落的守卫（doc-table-paragraph-guard.ts，M6-P4 S2 spec §3）：正文的变更执行之前，把缺的段落结尾接进同一次变更。
// 变更用 core 真实的函数拼（删选区、TextX），执行也用真实的 JSONX；Facade 是替身（同 doc-table-guards.test.ts）。真实入口的核对在 E2E
// （table-edges.spec.ts）
import type { IDocumentBody, IDocumentData, IParagraph, JSONXActions } from '@univerjs/core'
import type { FUniver } from '@univerjs/core/facade'
import type { CommandEvent } from '../change-tracking/command-event.ts'
import { DOC_TABLE_TOKENS } from '@nerve-office/contracts'
import { BuildTextUtils, CommandType, JSONX, TextX, TextXActionType, validateDocBodyStructure } from '@univerjs/core'
import { describe, expect, it } from 'vitest'
import { missingTableParagraphs } from '../doc-table-paragraphs.ts'
import { installDocTableParagraphGuard } from './doc-table-paragraph-guard.ts'

const { tableStart, rowStart, cellStart, cellEnd, rowEnd, tableEnd } = DOC_TABLE_TOKENS
const TABLE = `${tableStart}${rowStart}${cellStart}\r\n${cellEnd}${rowEnd}${tableEnd}`
const UNIT = 'doc-1'
const MUTATION = 'doc.mutation.rich-text-editing'
const { RETAIN, INSERT, DELETE } = TextXActionType

/** dataStream 推出的正文；styles 按第几段（从 0 起，单元格里的也算）给出段落的样式、列表等 */
function bodyOf(dataStream: string, styles: Readonly<Record<number, Partial<IParagraph>>> = {}): IDocumentBody {
  const at = (token: string) => [...dataStream].flatMap((char, index) => char === token ? [index] : [])
  const ends = at(tableEnd)
  return {
    dataStream,
    paragraphs: at('\r').map((startIndex, index) => ({ startIndex, paragraphId: `p${index}`, ...styles[index] })),
    sectionBreaks: at('\n').map((startIndex, index) => ({ startIndex, sectionId: `s${index}` })),
    tables: at(tableStart).map((startIndex, index) => ({ startIndex, endIndex: (ends[index] ?? startIndex) + 1, tableId: `t${index}` })),
  }
}

interface EditParams {
  unitId: string
  segmentId?: string
  trigger?: string
  actions: JSONXActions
  textRanges: { startOffset: number, endOffset: number, collapsed: boolean }[] | null
}

/** 装上守卫的一份文档：run 照 SDK 的先后来——执行前的监听先看到参数，再按（可能改过的）参数执行 */
function guarded(body: IDocumentBody) {
  const data: IDocumentData = { id: UNIT, documentStyle: {}, body }
  const listeners: ((event: CommandEvent) => void)[] = []
  const univerAPI = {
    Event: { BeforeCommandExecute: 'BeforeCommandExecute' },
    addEvent: (_: string, listener: (event: CommandEvent) => void) => {
      listeners.push(listener)
      return { dispose: () => void listeners.splice(listeners.indexOf(listener), 1) }
    },
  } as unknown as FUniver
  const guard = installDocTableParagraphGuard(univerAPI, { unitId: UNIT, body: () => data.body })
  /** 执行前的事件；交回有没有被取消（取消的就不执行了） */
  const send = (id: string, params: unknown): boolean => {
    const event = { id, type: CommandType.MUTATION, params, cancel: false }
    for (const listener of listeners)
      listener(event)
    return event.cancel
  }
  return {
    guard,
    send,
    run: (params: EditParams): { readonly after: IDocumentBody, readonly undone: IDocumentBody } => {
      if (send(MUTATION, params))
        throw new Error('这次变更被取消了')
      const after = JSONX.apply(structuredClone(data), params.actions) as unknown as IDocumentData
      const undone = JSONX.apply(structuredClone(after), JSONX.invertWithDoc(params.actions, data)) as unknown as IDocumentData
      if (after.body === undefined || undone.body === undefined)
        throw new Error('没有正文')
      return { after: after.body, undone: undone.body }
    },
  }
}

function edit(actions: Parameters<TextX['push']>): JSONXActions {
  const textX = new TextX()
  textX.push(...actions)
  return JSONX.getInstance().editOp(textX.serialize(), ['body'])
}

/** 把 from 到 to 挪到 target（docs-ui 的 buildMoveBodyTextAction：拖动段落、表格的把手） */
function moving(body: IDocumentBody, from: number, to: number, target: number): EditParams {
  const moved = { t: INSERT, len: to - from, body: bodyOf(body.dataStream.slice(from, to)) } as const
  return {
    unitId: UNIT,
    actions: edit(target < from
      ? [{ t: RETAIN, len: target }, moved, { t: RETAIN, len: from - target }, { t: DELETE, len: to - from }]
      : [{ t: RETAIN, len: from }, { t: DELETE, len: to - from }, { t: RETAIN, len: target - to }, moved]),
    textRanges: null,
  }
}

/** SDK 删选区的变更（段落把手的“删除”与按删除键用的同一个函数），光标停在删去的地方 */
function deletion(body: IDocumentBody, from: number, to: number): EditParams {
  return {
    unitId: UNIT,
    actions: edit(BuildTextUtils.selection.delete([{ startOffset: from, endOffset: to, collapsed: false }], body, 0, null, true)),
    textRanges: [{ startOffset: from, endOffset: from, collapsed: true }],
  }
}

describe('正文的变更执行之前补上表格前后缺的段落', () => {
  it('两张表格之间唯一的一段连段落结尾删掉：补一个普通的空段落，光标在它里面；撤销一步还原', () => {
    const body = bodyOf(`甲\r${TABLE}乙丙\r${TABLE}\r\n`, { 2: { paragraphStyle: { namedStyleType: 5 } } })
    const at = 2 + TABLE.length
    const params = deletion(body, at, at + 3)
    const { after, undone } = guarded(body).run(params)
    expect(after.dataStream).toBe(`甲\r${TABLE}\r${TABLE}\r\n`)
    const added = after.paragraphs?.find(paragraph => paragraph.startIndex === at)
    expect(added).toEqual({ startIndex: at, paragraphId: added?.paragraphId })
    expect(params.textRanges).toEqual([{ startOffset: at, endOffset: at, collapsed: true }])
    expect(undone.dataStream).toBe(body.dataStream)
    expect(undone.paragraphs).toEqual(body.paragraphs)
  })

  it('从一段中间删到表格之前：留下的文字仍是单独的一段，沿用它原来的样式与列表，标题换一个新的 headingId', () => {
    const style = { paragraphStyle: { namedStyleType: 4, headingId: 'h-old' }, bullet: { listType: 'BULLET_LIST', listId: 'list-1', nestingLevel: 0 } }
    const body = bodyOf(`甲乙\r丙\r${TABLE}\r\n`, { 0: style })
    const { after, undone } = guarded(body).run(deletion(body, 1, 5))
    expect(after.dataStream).toBe(`甲\r${TABLE}\r\n`)
    const paragraph = after.paragraphs?.[0]
    expect(paragraph).toMatchObject({ startIndex: 1, paragraphStyle: { namedStyleType: 4 }, bullet: style.bullet })
    expect(paragraph?.paragraphStyle?.headingId).toMatch(/^[\w-]{6}$/)
    expect(paragraph?.paragraphStyle?.headingId).not.toBe('h-old')
    expect(undone.dataStream).toBe(body.dataStream)
    expect(undone.paragraphs).toEqual(body.paragraphs)
  })

  it('换成新键入的字（选区一直到表格之前）：新的字是单独的一段，光标仍在它后面', () => {
    const body = bodyOf(`甲\r乙丙\r${TABLE}\r\n`, { 1: { paragraphStyle: { horizontalAlign: 2 } } })
    const params: EditParams = {
      unitId: UNIT,
      actions: edit([{ t: RETAIN, len: 2 }, { t: DELETE, len: 3 }, { t: INSERT, len: 1, body: { dataStream: 'x' } }]),
      textRanges: [{ startOffset: 3, endOffset: 3, collapsed: true }],
    }
    const { after } = guarded(body).run(params)
    expect(after.dataStream).toBe(`甲\rx\r${TABLE}\r\n`)
    expect(after.paragraphs?.[1]).toMatchObject({ startIndex: 3, paragraphStyle: { horizontalAlign: 2 } })
    expect(params.textRanges).toEqual([{ startOffset: 3, endOffset: 3, collapsed: true }])
  })

  it('整张表格插进一段中间：前半段补上段落结尾，表格之后的光标随之后移一位', () => {
    const body = bodyOf('甲乙\r\n')
    const params: EditParams = {
      unitId: UNIT,
      actions: edit([{ t: RETAIN, len: 1 }, { t: INSERT, len: TABLE.length, body: bodyOf(TABLE) }]),
      textRanges: [{ startOffset: 1 + TABLE.length, endOffset: 1 + TABLE.length, collapsed: true }],
    }
    const { after } = guarded(body).run(params)
    expect(after.dataStream).toBe(`甲\r${TABLE}乙\r\n`)
    expect(params.textRanges).toEqual([{ startOffset: 2 + TABLE.length, endOffset: 2 + TABLE.length, collapsed: true }])
    expect(after.tables).toEqual([{ startIndex: 2, endIndex: 2 + TABLE.length, tableId: 't0' }])
  })

  it('没有光标要设的变更（textRanges 为 null）照样补', () => {
    const body = bodyOf(`甲\r${TABLE}\r\n`)
    const params: EditParams = { unitId: UNIT, actions: edit([{ t: RETAIN, len: 1 }, { t: DELETE, len: 1 }]), textRanges: null }
    expect(guarded(body).run(params).after.dataStream).toBe(`甲\r${TABLE}\r\n`)
    expect(params.textRanges).toBeNull()
  })

  it('把表格之外的每一种范围都删一次：表格前后都有段落，SDK 的结构检查没有问题，撤销还原', () => {
    const dataStream = `甲乙\r丙丁\r${TABLE}戊\r己\r${TABLE}\r庚\b辛\r${TABLE}壬癸\r\n`
    const body = bodyOf(dataStream)
    // 碰到表格的范围不在此列：SDK 删整张表格走另一条路（矩形选区），这个函数单独用时会留下单元格里的段落结尾与分节符
    const touches = (from: number, to: number): boolean => (body.tables ?? []).some(table => from < table.endIndex && table.startIndex < to)
    let checked = 0
    for (let from = 0; from < dataStream.length - 2; from += 1) {
      for (let to = from + 1; to <= dataStream.length - 2; to += 1) {
        if (touches(from, to))
          continue
        const { after, undone } = guarded(body).run(deletion(body, from, to))
        expect(missingTableParagraphs(after.dataStream), `删去 ${from}～${to}`).toEqual([])
        expect(validateDocBodyStructure({ ...after, customBlocks: [] }).filter(issue => !issue.code.includes('custom-block')), `删去 ${from}～${to}`).toEqual([])
        expect(undone.dataStream).toBe(dataStream)
        checked += 1
      }
    }
    // 四段空档里的字符数是 6、4、5、2：各自的范围数是 21、10、15、3
    expect(checked).toBe(49)
  })
})

describe('正文末尾', () => {
  const insert = (at: number): JSONXActions => edit([{ t: RETAIN, len: at }, { t: INSERT, len: 1, body: { dataStream: 'x' } }])

  // SDK 选中整张表格再替换时算错过位置（UR-075）：写进去的话，打的字看不见，服务端也不收，这份文档就再也存不上
  it.each<[string, JSONXActions]>([
    ['内容落在分节符之后', insert(5)],
    ['位置超出正文', insert(9)],
    ['内容落在最后的段落结尾与分节符之间', insert(4)],
    ['整张表格落在分节符之后', edit([{ t: RETAIN, len: 5 }, { t: INSERT, len: TABLE.length, body: bodyOf(TABLE) }])],
    ['最后的段落结尾删掉了', edit([{ t: RETAIN, len: 3 }, { t: DELETE, len: 1 }])],
  ])('变更之后正文不以段落结尾加分节符结束（%s）：不执行', (_name, actions) => {
    const params: EditParams = { unitId: UNIT, actions, textRanges: null }
    expect(guarded(bodyOf('甲\r乙\r\n')).send(MUTATION, params)).toBe(true)
  })

  // 拖动、剪切连段落结尾一起拿走：文末只剩表格时，缺的那一段补上，照常执行
  const last = bodyOf(`甲\r${TABLE}乙\r\n`)
  const behind = 2 + TABLE.length
  it.each<[string, EditParams, string]>([
    ['把表格拖到最后一段下面', moving(last, 2, behind, behind + 2), `甲\r乙\r${TABLE}\r\n`],
    ['把表格后面仅有的一段拖到最上面', moving(last, behind, behind + 2, 0), `乙\r甲\r${TABLE}\r\n`],
    ['剪切表格后面仅有的一段', deletion(last, behind, behind + 2), `甲\r${TABLE}\r\n`],
  ])('文末只剩表格（%s）：补一个空段落，照常执行；撤销一步还原', (_name, params, expected) => {
    const { after, undone } = guarded(last).run(params)
    expect(after.dataStream).toBe(expected)
    expect(missingTableParagraphs(after.dataStream)).toEqual([])
    expect(undone.dataStream).toBe(last.dataStream)
    expect(undone.paragraphs).toEqual(last.paragraphs)
  })

  it('在最后一段里增删照常；正文本来就不是这样结束的不拦', () => {
    const { send } = guarded(bodyOf('甲\r乙\r\n'))
    expect(send(MUTATION, { unitId: UNIT, actions: insert(3), textRanges: null })).toBe(false)
    expect(send(MUTATION, { unitId: UNIT, actions: edit([{ t: RETAIN, len: 1 }, { t: DELETE, len: 2 }]), textRanges: null })).toBe(false)
    expect(guarded(bodyOf('甲\r乙')).send(MUTATION, { unitId: UNIT, actions: insert(3), textRanges: null })).toBe(false)
  })
})

describe('不动的变更', () => {
  const body = bodyOf(`甲\r${TABLE}乙\r${TABLE}\r\n`)
  const breaking = (): EditParams => deletion(body, 2 + TABLE.length, 4 + TABLE.length)

  it.each<readonly [string, Partial<EditParams>]>([
    ['撤销', { trigger: 'univer.command.undo' }],
    ['重做', { trigger: 'univer.command.redo' }],
    ['别的文档', { unitId: 'doc-2' }],
    ['页眉页脚', { segmentId: 'h1' }],
  ])('%s：原样放行', (_, change) => {
    const params = { ...breaking(), ...change }
    const { actions, textRanges } = params
    guarded(body).send(MUTATION, params)
    expect(params.actions).toBe(actions)
    expect(params.textRanges).toBe(textRanges)
  })

  it('不违反规则的变更：参数原样，不另建对象', () => {
    const params: EditParams = { unitId: UNIT, actions: edit([{ t: INSERT, len: 1, body: { dataStream: 'x' } }]), textRanges: [{ startOffset: 1, endOffset: 1, collapsed: true }] }
    const { actions, textRanges } = params
    guarded(body).send(MUTATION, params)
    expect(params.actions).toBe(actions)
    expect(params.textRanges).toBe(textRanges)
  })

  it('别的命令、已被取消的、参数不是对象的：不看', () => {
    const { send } = guarded(body)
    const params = breaking()
    const { actions } = params
    send('doc.command.delete-left', params)
    expect(params.actions).toBe(actions)
    expect(() => send(MUTATION, undefined)).not.toThrow()
  })

  it('文档还没建好（正文是 undefined）：放行', () => {
    const listeners: ((event: CommandEvent) => void)[] = []
    const univerAPI = { Event: { BeforeCommandExecute: 'x' }, addEvent: (_: string, listener: (event: CommandEvent) => void) => {
      listeners.push(listener)
      return { dispose: () => {} }
    } } as unknown as FUniver
    installDocTableParagraphGuard(univerAPI, { unitId: UNIT, body: () => undefined })
    const params = breaking()
    const { actions } = params
    listeners[0]?.({ id: MUTATION, type: CommandType.MUTATION, params, cancel: false })
    expect(params.actions).toBe(actions)
  })

  it('撤掉之后不再看', () => {
    const { guard, send } = guarded(body)
    guard.dispose()
    const params = breaking()
    const { actions } = params
    send(MUTATION, params)
    expect(params.actions).toBe(actions)
  })
})
