// 选中的内容里有表格的格子时，打字、粘贴写在哪里（docs-ui 1.0.1 的 getDocRangeInsertOffset；平台补丁 patches/@univerjs__docs-ui@1.0.1.patch，
// 散列在 patches/univer-native-focus.json；M6-P4 S7 spec，UR-075）。SDK 取各个选区开头的最小值，格子的选区从第一格的内容算起：整张表格删掉时，
// 前面的三个标记也没有了；最后几行删掉时，那里没有格子了。两种都写到了后面的字里，后面的字不够多时写到正文末尾之外，这份文档从此存不上。
// 选区服务、命令、剪贴板、正文与排版都是真的 SDK（testing/ 的 doc-selection、doc-clipboard、doc-layout）；真实的拖动与键入在 E2E（table-edges.spec.ts）
import type { DrawnTable } from '../testing/doc-table.test-support.ts'
import { ICommandService } from '@univerjs/core'
import { DocSelectionManagerService } from '@univerjs/docs'
import { ReplaceSelectionCommand } from '@univerjs/docs-ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDocClipboard } from '../testing/doc-clipboard.test-support.ts'
import { canvasStandIn, openLaidOutDoc, UNIT } from '../testing/doc-layout.test-support.ts'
import { openDocSelecting } from '../testing/doc-selection.test-support.ts'
import { tableDoc } from '../testing/doc-table.test-support.ts'
import { injectorOf } from './injector.ts'

vi.hoisted(() => {
  // jsdom 没有 Path2D：界面包在模块求值时可能创建它。这里不渲染
  globalThis.Path2D ??= class {} as unknown as typeof Path2D
})

const GRID: DrawnTable = [['一', '二'], ['三', '四']]
/** 标题占满第一行 */
const TITLED: DrawnTable = [['标题', '←'], ['三', '四']]
/** 二占两行 */
const TALL: DrawnTable = [['一', '二'], ['三', '↑'], ['五', '六']]
/** 最后两行的第一格是一格 */
const TALL_LAST: DrawnTable = [['一', '二'], ['三', '四'], ['↑', '六']]

/** 正文该有的样子：上面、剩下的表格、下面 */
function text(before: string, table: DrawnTable | undefined, after: string): string {
  return table === undefined ? `${before}${after}` : tableDoc(table, before, after).body?.dataStream ?? ''
}

const cleanups: (() => void)[] = []
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => canvasStandIn())
})
afterEach(() => {
  for (const cleanup of cleanups.splice(0).toReversed())
    cleanup()
  vi.restoreAllMocks()
})

interface Sample {
  readonly table: DrawnTable
  readonly before?: string
  readonly after?: string
  /** 从这几个字的前面拖到那几个字的后面 */
  readonly from: string
  readonly to: string
}

/** 打开、拖着选中、写进去；交回写完之后的正文 */
async function write(how: '打字' | '粘贴', { table, before = '上面\r', after = '下面的字\r\n', from, to }: Sample): Promise<string | undefined> {
  const doc = openLaidOutDoc(tableDoc(table, before, after))
  const selecting = openDocSelecting(doc)
  cleanups.push(doc.dispose, selecting.dispose)
  const { paste } = openDocClipboard(doc.univer)
  injectorOf(doc.univer).get(ICommandService).registerCommand(ReplaceSelectionCommand)
  const stream = doc.snapshot().body?.dataStream ?? ''
  selecting.drag(stream.indexOf(from), stream.indexOf(to) + to.length)
  if (how === '粘贴') {
    await paste({ text: '新' })
  }
  else {
    // 键入时 SDK 用选中的那几个字当“现在的选区”，格子连同它们一起换掉
    const [selection] = injectorOf(doc.univer).get(DocSelectionManagerService).getTextRanges({ unitId: UNIT, subUnitId: UNIT }) ?? []
    expect(selection, '选中的里面有表格外面的字').toBeDefined()
    doc.run(ReplaceSelectionCommand.id, { unitId: UNIT, segmentId: '', body: { dataStream: '新' } })
  }
  return doc.snapshot().body?.dataStream
}

describe.each(['打字', '粘贴'] as const)('选中格子连同表格外面的字，%s：写在选中的地方（补丁 UR-075）', (how) => {
  it.each<[string, Sample, string]>([
    ['整张表格与下面的两个字', { table: GRID, from: '一', to: '下面' }, text('上面\r', undefined, '新的字\r\n')],
    ['整张表格与下面仅有的几个字', { table: GRID, after: '下面\r\n', from: '一', to: '下面' }, text('上面\r', undefined, '新\r\n')],
    ['最后一行与下面的两个字', { table: GRID, from: '三', to: '下面' }, text('上面\r', [['一', '二']], '新的字\r\n')],
    ['从上面的字到最后一行、下面的字（原来就对）', { table: GRID, from: '面', to: '下面' }, text('上新\r', undefined, '的字\r\n')],
    ['上面的字与第一行（原来就对）', { table: GRID, from: '面', to: '二' }, text('上新\r', [['三', '四']], '下面的字\r\n')],
    ['上面两行有合并的格子，选中的是最后一行与下面的两个字', { table: TALL, from: '五', to: '下面' }, text('上面\r', [['一', '二'], ['三', '↑']], '新的字\r\n')],
    ['从合并的格子的第二行拖起：上一行一起圈进来，正好是整张表格', { table: TALL, from: '三', to: '下面' }, text('上面\r', undefined, '新的字\r\n')],
    ['最后一行的第一格被上面盖住：两行一起', { table: TALL_LAST, from: '六', to: '下面' }, text('上面\r', [['一', '二']], '新的字\r\n')],
  ])('%s', async (_name, sample, expected) => {
    expect(await write(how, sample)).toBe(expected)
  })
})

describe('只选中格子，粘贴（SDK 给粘贴的内容补一个段落结尾；补丁 UR-075）', () => {
  it.each<[string, Sample, string]>([
    ['整张表格', { table: GRID, from: '一', to: '四' }, text('上面\r', undefined, '新\r下面的字\r\n')],
    ['整张表格，后面只有一个空段落：不写到正文末尾之外', { table: GRID, after: '\r\n', from: '一', to: '四' }, text('上面\r', undefined, '新\r\r\n')],
    ['文档开头的整张表格', { table: GRID, before: '', from: '一', to: '四' }, '新\r下面的字\r\n'],
    ['从标题的字中间拖到最后一格：整张表格', { table: TITLED, from: '题', to: '四' }, text('上面\r', undefined, '新\r下面的字\r\n')],
    ['最后一行', { table: GRID, from: '三', to: '四' }, text('上面\r', [['一', '二']], '新\r下面的字\r\n')],
    ['第一行：落在剩下的第一格里（原来就这样）', { table: GRID, from: '一', to: '二' }, text('上面\r', [['新\r三', '四']], '下面的字\r\n')],
    ['碰到合并的几格：清空它们，写进第一格', { table: [['一', '二', '三'], ['四', '五', '↑']], from: '二', to: '三' }, text('上面\r', [['一', '新\r', ''], ['四', '', '↑']], '下面的字\r\n')],
  ])('%s', async (_name, sample, expected) => {
    expect(await write('粘贴', sample)).toBe(expected)
  })
})
