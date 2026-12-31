// 把手菜单里的命令落在把手对着的那一块上（doc-block-handle.ts，M6-P6）：真实的 docs 模型、选区与历史，“删除”是 SDK 自己的命令；其余几条 SDK 没有导出，
// 用同一个 id 的替身，记下执行那一刻的光标与插入位置。把手对着哪一块来自渲染单元里的服务，这里没有渲染，用例直接给（internal-api/doc-handle.test.ts
// 核对怎么取）；真实的界面在 E2E（specs/doc-editor/extras.spec.ts 与 entries.spec.ts）
import type { IDocumentData } from '@univerjs/core'
import type { LaidOutDoc } from './testing/doc-layout.test-support.ts'
import { CommandType, ICommandService, NamedStyleType } from '@univerjs/core'
import { FUniver } from '@univerjs/core/facade'
import { DocContentInsertService } from '@univerjs/docs'
import { DeleteCurrentParagraphCommand, SetParagraphNamedStyleCommand } from '@univerjs/docs-ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installDocBlockHandle } from './doc-block-handle.ts'
import { docHandleBlock, moveDocCaret } from './internal-api/common-ui.ts'
import { injectorOf, peekDocInsertPosition, setDocInsertPosition } from './internal-api/common.ts'
import { canvasStandIn, docOf, openLaidOutDoc, UNIT } from './testing/doc-layout.test-support.ts'
import { tableDoc } from './testing/doc-table.test-support.ts'
import '@univerjs/docs/facade'

vi.hoisted(() => {
  // jsdom 没有 Path2D：界面包在模块求值时可能创建它
  globalThis.Path2D ??= class {} as unknown as typeof Path2D
})
vi.mock('./internal-api/common-ui.ts', async importOriginal => ({ ...await importOriginal<object>(), docHandleBlock: vi.fn(), moveDocCaret: vi.fn() }))

type DocHandleBlock = NonNullable<ReturnType<typeof docHandleBlock>>

const COPY = 'doc.command.copy-current-paragraph'
const CUT = 'doc.command.cut-current-paragraph'
const DELETE = 'doc.command.delete-current-paragraph'
const BELOW = ['doc.command.insert-order-list-bellow', 'doc.command.insert-bullet-list-bellow', 'doc.command.insert-check-list-bellow', 'doc.command.insert-horizontal-line-bellow'] as const

/** 三段，各三个字符（连同结尾） */
const TEXT = '甲段\r乙段\r丙段\r\n'
/** 中间那一段 */
const MIDDLE: DocHandleBlock = { kind: 'paragraph', start: 3, end: 6 }

interface Opened {
  readonly doc: LaidOutDoc
  readonly text: () => string | undefined
  readonly run: (id: string, params?: object) => Promise<boolean>
  /** 替身执行时的光标与插入位置 */
  readonly seen: { readonly caret: ReturnType<LaidOutDoc['selections']>, readonly position: unknown }[]
  readonly uninstall: () => void
}

const opened: LaidOutDoc[] = []

/** 把手的菜单正用在 block 上（undefined 是没有在用）；during 是替身执行到一半时另做的事 */
function open(block: DocHandleBlock | undefined, data: IDocumentData = docOf(TEXT), during: (doc: LaidOutDoc) => void = () => {}): Opened {
  const doc = openLaidOutDoc(data)
  opened.push(doc)
  const commands = injectorOf(doc.univer).get(ICommandService)
  commands.registerCommand(DeleteCurrentParagraphCommand)
  const seen: Opened['seen'] = []
  for (const id of [COPY, CUT, ...BELOW]) {
    commands.registerCommand({ id, type: CommandType.COMMAND, handler: () => {
      seen.push({ caret: doc.selections(), position: peekDocInsertPosition(doc.univer, UNIT) })
      during(doc)
      return true
    } })
  }
  vi.mocked(docHandleBlock).mockReturnValue(block)
  vi.mocked(moveDocCaret).mockImplementation((_univer, _unitId, offset) => doc.select(offset))
  const uninstall = installDocBlockHandle(doc.univer, FUniver.newAPI(doc.univer), { unitId: UNIT, body: () => doc.snapshot().body })
  return { doc, text: () => doc.snapshot().body?.dataStream, run: async (id, params) => commands.executeCommand(id, params), seen, uninstall }
}

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => canvasStandIn())
})
afterEach(() => {
  for (const doc of opened.splice(0))
    doc.dispose()
  vi.mocked(docHandleBlock).mockReset()
  vi.mocked(moveDocCaret).mockReset()
  vi.restoreAllMocks()
})

describe('段落把手的剪切、复制、删除（UR-087）：动的是把手那一段', () => {
  it.each([
    ['在上面一段', 1],
    ['在下面一段', 7],
    ['在把手那一段后面一段的开头', 6],
    ['还没有放过', undefined],
  ])('删除（SDK 的命令），光标%s：把手那一段连同结尾拿掉，别的不动；一步撤销，重做回来', async (_name, caret) => {
    const { doc, text, run } = open(MIDDLE)
    if (caret !== undefined)
      doc.select(caret)
    expect(await run(DELETE)).toBeTruthy()
    expect(text()).toBe('甲段\r丙段\r\n')
    doc.undo()
    expect(text()).toBe(TEXT)
    doc.redo()
    expect(text()).toBe('甲段\r丙段\r\n')
  })

  it.each([3, 4, 5])('光标已经在把手那一段里（偏移 %d）：不挪，照样是这一段', async (caret) => {
    const { doc, text, run, seen } = open(MIDDLE)
    doc.select(caret)
    await run(COPY)
    expect(seen).toMatchObject([{ caret: [[caret, caret]] }])
    expect(doc.selections()).toEqual([[caret, caret]])
    await run(DELETE)
    expect(text()).toBe('甲段\r丙段\r\n')
    expect(moveDocCaret).not.toHaveBeenCalled()
  })

  it('剪切：执行时光标在把手那一段的开头，之后落在哪里由 SDK 定', async () => {
    const { doc, run, seen } = open(MIDDLE)
    doc.select(1)
    await run(CUT)
    expect(seen).toMatchObject([{ caret: [[3, 3]] }])
    expect(doc.selections()).toEqual([[3, 3]])
  })

  it('复制：执行时光标在把手那一段的开头，完了回到原处', async () => {
    const { doc, run, seen } = open(MIDDLE)
    doc.select(7)
    await run(COPY)
    expect(seen).toMatchObject([{ caret: [[3, 3]] }])
    expect(doc.selections()).toEqual([[7, 7]])
  })

  it('复制还没完，光标又到了别处：不动它；下一次复制照常', async () => {
    let click: number | undefined = 2
    const { doc, run } = open(MIDDLE, undefined, ({ select }) => {
      if (click !== undefined)
        select(click)
    })
    doc.select(7)
    await run(COPY)
    expect(doc.selections()).toEqual([[2, 2]])
    click = undefined
    await run(COPY)
    expect(doc.selections()).toEqual([[2, 2]])
  })

  it.each<readonly [string, DocHandleBlock | undefined]>([
    ['把手的菜单没有在用（从“搜索功能”选同一项）', undefined],
    ['把手对着表格', { kind: 'table', start: 3, end: 6 }],
  ])('%s：照 SDK 的，动光标所在的那一段', async (_name, block) => {
    const { doc, text, run } = open(block)
    doc.select(1)
    await run(DELETE)
    expect(text()).toBe('乙段\r丙段\r\n')
    expect(moveDocCaret).not.toHaveBeenCalled()
  })
})

describe('表格把手的“在下方插入”（UR-085）：三种列表与分割线插在表格紧下面', () => {
  /** 把手对着这张表格，SDK 已经把光标放到它后面 */
  function openOnTable(block?: Partial<DocHandleBlock>) {
    const data = tableDoc([['一', '二'], ['三', '四']])
    const { startIndex: start = 0, endIndex: end = 0 } = data.body?.tables?.[0] ?? {}
    const rest = open({ kind: 'table', start, end, ...block }, data)
    rest.doc.select(end)
    return { ...rest, end }
  }

  it.each(BELOW)('%s：没有插入位置，定在表格后面', async (id) => {
    const { run, seen, end } = openOnTable()
    await run(id)
    expect(seen).toMatchObject([{ position: { start: end, segmentId: '' } }])
  })

  it('已经有插入位置：照旧', async () => {
    const { doc, run, seen } = openOnTable()
    setDocInsertPosition(doc.univer, UNIT, 1)
    await run(BELOW[0])
    expect(seen).toMatchObject([{ position: { start: 1, segmentId: '' } }])
  })

  it('光标不在表格后面、选中了文字、把手对着段落、菜单没有在用、别的命令：都不设', async () => {
    const { doc, run, seen, end } = openOnTable()
    for (const [from, to] of [[end + 1, end + 1], [0, 0], [end, end + 1]] as const) {
      doc.select(from, to)
      await run(BELOW[0])
    }
    doc.select(end)
    vi.mocked(docHandleBlock).mockReturnValueOnce({ kind: 'paragraph', start: end, end: end + 3 }).mockReturnValueOnce(undefined)
    await run(BELOW[0])
    await run(BELOW[0])
    await run(CUT)
    expect(seen.map(({ position }) => position)).toEqual(Array.from({ length: 6 }))
    expect(injectorOf(doc.univer).get(DocContentInsertService).consumeInsertRange(UNIT)).toBeNull()
  })
})

describe('SDK 只在把手的菜单里认得、没有登记成命令的几项（UR-089）：从“搜索功能”里选，落在光标所在的那一段', () => {
  const HEADING_BELOW = 'doc.menu.paragraph-t.insert-below.command'
  const INCREASE = 'doc.menu.paragraph-t.indent.increase'
  const DECREASE = 'doc.menu.paragraph-t.indent.decrease'
  const H2 = 'doc.command.h2-heading'
  const SETTING = 'doc-paragraph-setting.command'

  /** 标题的命令照 SDK 的写法转给它真实的“设样式”，段落设置的命令没有导出，用替身：记下参数，写进光标那一段 */
  function openWithMenu(data?: IDocumentData) {
    const rest = open(undefined, data)
    const { doc } = rest
    const commands = injectorOf(doc.univer).get(ICommandService)
    commands.registerCommand(SetParagraphNamedStyleCommand)
    commands.registerCommand({ id: H2, type: CommandType.COMMAND, handler: async () => commands.executeCommand(SetParagraphNamedStyleCommand.id, { value: NamedStyleType.HEADING_2 }) })
    const settings: unknown[] = []
    commands.registerCommand({ id: SETTING, type: CommandType.COMMAND, handler: (_accessor, params) => {
      settings.push(params)
      return true
    } })
    return { ...rest, settings }
  }
  const styles = (doc: LaidOutDoc) => doc.snapshot().body?.paragraphs?.map(({ paragraphStyle }) => paragraphStyle?.namedStyleType)

  it.each([
    ['光标在一段中间', TEXT, 4, 4, '甲段\r乙段\r\r丙段\r\n', 2],
    ['光标在一段开头', TEXT, 3, 3, '甲段\r乙段\r\r丙段\r\n', 2],
    ['光标在最后一段', TEXT, 8, 8, '甲段\r乙段\r丙段\r\r\n', 3],
    ['选中了几段：在最后一段下面', TEXT, 1, 5, '甲段\r乙段\r\r丙段\r\n', 2],
  ])('在下方插入标题，%s：在这一段下面另起一段，是标题；一步撤销，重做回来', async (_name, before, from, to, after, index) => {
    const { doc, text, run } = openWithMenu(docOf(before))
    doc.select(from, to)
    expect(await run(HEADING_BELOW, { commandId: H2 })).toBe(true)
    expect(text()).toBe(after)
    expect(styles(doc)).toEqual(Array.from({ length: after.split('\r').length - 1 }, (_, at) => at === index ? NamedStyleType.HEADING_2 : undefined))
    expect(peekDocInsertPosition(doc.univer, UNIT), '插入位置用掉了，不留给下一条命令').toBeUndefined()
    doc.undo()
    expect(text()).toBe(before)
    doc.redo()
    expect(text()).toBe(after)
  })

  it('在下方插入标题，光标在单元格里：插在这一格里', async () => {
    const data = tableDoc([['一', '二'], ['三', '四']])
    const { doc, text, run } = openWithMenu(data)
    const before = data.body?.dataStream ?? ''
    doc.select(before.indexOf('二'))
    expect(await run(HEADING_BELOW, { commandId: H2 })).toBe(true)
    expect(text()).toBe(before.replace('二\r', '二\r\r'))
  })

  it.each([
    ['增加，原来没有缩进', INCREASE, undefined, 20],
    ['增加，原来有', INCREASE, 30, 50],
    ['减少', DECREASE, 30, 10],
    ['减少，不到 20 的减到 0', DECREASE, 15, 0],
  ])('缩进：%s', async (_name, id, now, next) => {
    const data = docOf(TEXT, [], { 乙段: { paragraphStyle: { indentFirstLine: { v: now ?? 0 } } } })
    const { doc, run, settings } = openWithMenu(now === undefined ? docOf(TEXT) : data)
    doc.select(4)
    expect(await run(id)).toBe(true)
    expect(settings).toEqual([{ paragraph: { indentFirstLine: { v: next } } }])
  })

  it('缩进，选中了几段：从第一段现在的算起，一起改成一样的（与段落设置一致）', async () => {
    const { doc, run, settings } = openWithMenu(docOf(TEXT, [], { 甲段: { paragraphStyle: { indentFirstLine: { v: 10 } } } }))
    doc.select(1, 7)
    expect(await run(INCREASE)).toBe(true)
    expect(settings).toEqual([{ paragraph: { indentFirstLine: { v: 30 } } }])
  })

  it('没有光标、参数里没有说是哪一级标题：什么也不做，不留下插入位置', async () => {
    const { doc, text, run, settings } = openWithMenu()
    expect(await run(HEADING_BELOW, { commandId: H2 })).toBe(false)
    expect(await run(INCREASE)).toBe(false)
    doc.select(4)
    expect(await run(HEADING_BELOW)).toBe(false)
    expect(text()).toBe(TEXT)
    expect(settings).toEqual([])
    expect(peekDocInsertPosition(doc.univer, UNIT)).toBeUndefined()
  })

  it('撤掉之后不再有这几条', () => {
    const { doc, uninstall } = openWithMenu()
    const commands = injectorOf(doc.univer).get(ICommandService)
    const ids = [HEADING_BELOW, INCREASE, DECREASE]
    expect(ids.map(id => commands.hasCommand(id))).toEqual([true, true, true])
    uninstall()
    expect(ids.map(id => commands.hasCommand(id))).toEqual([false, false, false])
  })
})

it('撤掉之后不再补', async () => {
  const { doc, text, run, uninstall } = open(MIDDLE)
  doc.select(1)
  uninstall()
  await run(DELETE)
  expect(text()).toBe('乙段\r丙段\r\n')
})
