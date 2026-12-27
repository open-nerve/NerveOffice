// 实际 SDK 的粘贴命令（docs-ui 1.0.1 的 InnerPasteCommand；平台补丁 patches/@univerjs__docs-ui@1.0.1.patch，散列在
// patches/univer-native-focus.json；M6-P4 S7 spec，UR-061）：选中文字再粘贴时，“删掉选中的文字”要按原文算，SDK 原来传的是粘贴进来的正文。
// 粘贴的内容里有表格时，表格每一格的段落结尾与分节符都受保护、不许删，SDK 就按这些下标留下了原文里同一位置的字；粘贴的内容里有编号时，
// 编号落到了原文的另一段上。两处都改成传原文，与同一个包里键入、回车、替换的写法一致。
// 选区、文档实例、命令与撤销服务是替身；命令算出来的变更用真实的文档模型执行
import type { IAccessor, IDocumentBody, IDocumentData, JSONX } from '@univerjs/core'
import { DOC_TABLE_TOKENS } from '@nerve-office/contracts'
import { DocumentDataModel, DocumentFlavor, ICommandService, IUndoRedoService, IUniverInstanceService, PresetListType } from '@univerjs/core'
import { DocSelectionManagerService } from '@univerjs/docs'
import { genTableSource, InnerPasteCommand } from '@univerjs/docs-ui'
import { describe, expect, it } from 'vitest'

const UNIT = 'doc-1'
const { tableStart, rowStart, cellStart, cellEnd, rowEnd, tableEnd } = DOC_TABLE_TOKENS

/** dataStream 推出的正文：段落结尾、分节符与表格的位置；bullets 是带编号的段落的序号 */
function bodyOf(dataStream: string, bullets: readonly number[] = []): IDocumentBody {
  const at = (token: string) => [...dataStream].flatMap((char, index) => char === token ? [index] : [])
  const ends = at(tableEnd)
  return {
    dataStream,
    paragraphs: at('\r').map((startIndex, index) => ({
      startIndex,
      paragraphId: `p${index}`,
      ...(bullets.includes(index) ? { bullet: { listId: 'list', listType: PresetListType.BULLET_LIST, nestingLevel: 0 } } : {}),
    })),
    sectionBreaks: at('\n').map((startIndex, index) => ({ startIndex, sectionId: `s${index}` })),
    tables: at(tableStart).map((startIndex, index) => ({ startIndex, endIndex: (ends[index] ?? startIndex) + 1, tableId: `t${index}` })),
    textRuns: [],
  }
}

const cell = (text: string): string => `${cellStart}${text}\r\n${cellEnd}`
const row = (...texts: readonly string[]): string => `${rowStart}${texts.map(cell).join('')}${rowEnd}`
const table = (...rows: readonly (readonly string[])[]): string => `${tableStart}${rows.map(texts => row(...texts)).join('')}${tableEnd}`

/** 选中 origin 的 [from, to)，执行一次粘贴；交回粘贴之后的正文 */
function pasteOver(origin: IDocumentBody, from: number, to: number, doc: Partial<IDocumentData>): IDocumentBody {
  const model = new DocumentDataModel({ id: UNIT, body: origin, documentStyle: { documentFlavor: DocumentFlavor.MODERN }, tableSource: {}, drawings: {}, drawingsOrder: [] })
  const selection = {
    __getCurrentSelection: () => ({ unitId: UNIT, subUnitId: UNIT }),
    getTextRanges: () => [{ startOffset: from, endOffset: to, collapsed: from === to, isActive: true, segmentId: '' }],
    getRectRanges: () => [],
    getSelectionInfo: () => null,
  }
  const services = new Map<unknown, unknown>([
    [DocSelectionManagerService, selection],
    [IUniverInstanceService, { getUnit: () => model, getCurrentUnitOfType: () => model }],
    [IUndoRedoService, {}],
    [ICommandService, { syncExecuteCommand: (_id: string, { actions }: { readonly actions: Parameters<typeof JSONX.apply>[1] }) => {
      model.apply(actions)
      return true
    } }],
  ])
  const accessor = {
    get: (token: unknown) => {
      if (!services.has(token))
        throw new Error(`替身里没有 ${String(token)}`)
      return services.get(token)
    },
  } as unknown as IAccessor
  expect(InnerPasteCommand.handler(accessor, { segmentId: '', textRanges: [], doc, unitId: UNIT }), '粘贴写进去了').toBe(true)
  const body = model.getBody()
  if (body === undefined)
    throw new Error('没有正文')
  return body
}

const TEXT = '甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳午未申酉'

describe('docs-ui 的 InnerPasteCommand：选中文字再粘贴，选中的都换掉（补丁 UR-061，补丁之前失败）', () => {
  it('选中 20 个字粘贴一张 2×2 的表格：一个字也不剩', () => {
    const grid = table(['一', '二'], ['三', '四'])
    const pasted = bodyOf(grid)
    const { dataStream } = pasteOver(bodyOf(`前${TEXT}后\r\n`), 1, 1 + TEXT.length, { body: pasted, tableSource: { t0: genTableSource(2, 2, 600) } })
    expect(dataStream).toBe(`前${grid}后\r\n`)
  })

  it('粘贴的几段里有编号：编号不落到原文的另一段上', () => {
    // 原文第一段的段落结尾在 12，粘贴的第三段的段落结尾也在 12
    const list = '项一\r项二二二\r项三三三\r'
    const origin = bodyOf('0123456789后面\r另一段\r\n')
    const after = pasteOver(origin, 0, 10, { body: bodyOf(list, [0, 1, 2]) })
    expect(after.dataStream).toBe(`${list}后面\r另一段\r\n`)
    expect(after.paragraphs?.map(({ startIndex, bullet }) => [startIndex, bullet !== undefined])).toEqual([[2, true], [7, true], [12, true], [15, false], [19, false]])
  })

  it('选中的跨过一段带编号的结尾：并成的一段仍带编号，与键入一致', () => {
    const after = pasteOver(bodyOf('一二三\r四五六\r\n', [0]), 1, 5, { body: bodyOf('新') })
    expect(after.dataStream).toBe('一新五六\r\n')
    expect(after.paragraphs?.map(({ startIndex, bullet }) => [startIndex, bullet !== undefined])).toEqual([[4, true]])
  })
})

describe('docs-ui 的 InnerPasteCommand：别的情形照旧（回归）', () => {
  it('选中几个字粘贴一段文字：换掉它们', () => {
    expect(pasteOver(bodyOf(`前${TEXT}后\r\n`), 1, 1 + TEXT.length, { body: bodyOf('新的') }).dataStream).toBe('前新的后\r\n')
  })

  it('没有选中：插在光标处', () => {
    expect(pasteOver(bodyOf('前后\r\n'), 1, 1, { body: bodyOf('新') }).dataStream).toBe('前新后\r\n')
  })
})
