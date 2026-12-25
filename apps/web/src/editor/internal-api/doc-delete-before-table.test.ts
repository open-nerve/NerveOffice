// 实际 SDK 的向前删除（docs-ui 1.0.1 的 DeleteRightCommand；平台补丁 patches/@univerjs__docs-ui@1.0.1.patch，散列在
// patches/univer-native-focus.json；M6-P3 S4 spec §3.7，UR-051）：
// 光标在表格上面那一段的末尾按 Delete，SDK 原来走 MergeTwoParagraphCommand 删掉这一段的段落结尾。之后这一段的内容直接接在表格开始之前，
// engine-render 排版时丢掉它：画面上整段消失，数据里还在，保存照收（S4 的边界诊断）。补丁在“段落结尾之后是分节符”那一条之后加一条：
// 下一个字符是表格开始时同样交回 false，不执行任何命令。
// 选区服务、文档、排版与命令服务是替身：排版按 dataStream 逐字交回字形（表格的控制符也当字形交回；补丁按 dataStream 判断）
import type { IAccessor, IDocumentBody } from '@univerjs/core'
import { DOC_TABLE_TOKENS } from '@nerve-office/contracts'
import { DeleteDirection, ICommandService, IUniverInstanceService, UniverInstanceType } from '@univerjs/core'
import { DeleteTextCommand, DocSelectionManagerService, DocSkeletonManagerService } from '@univerjs/docs'
import { DeleteRightCommand, MergeTwoParagraphCommand } from '@univerjs/docs-ui'
import { IRenderManagerService } from '@univerjs/engine-render'
import { describe, expect, it, vi } from 'vitest'

const UNIT = 'doc-1'

const { tableStart, rowStart, cellStart, cellEnd, rowEnd, tableEnd } = DOC_TABLE_TOKENS

/** 1 行 1 列的空表格 */
const TABLE = `${tableStart}${rowStart}${cellStart}\r\n${cellEnd}${rowEnd}${tableEnd}`

/** dataStream 推出的正文：段落结尾与分节符的位置；表格按控制符找（doc@1 的写法，结束位置是表格结束标记之后） */
function bodyOf(dataStream: string): IDocumentBody {
  const at = (token: string) => [...dataStream].flatMap((char, index) => char === token ? [index] : [])
  const starts = at(tableStart)
  const ends = at(tableEnd)
  return {
    dataStream,
    paragraphs: at('\r').map((startIndex, index) => ({ startIndex, paragraphId: `p${index}` })),
    sectionBreaks: at('\n').map((startIndex, index) => ({ startIndex, sectionId: `s${index}` })),
    tables: starts.map((startIndex, index) => ({ startIndex, endIndex: (ends[index] ?? startIndex) + 1, tableId: `t${index}` })),
  }
}

/** 光标折叠在 at 处的现场；run 执行一次向前删除 */
function scene(dataStream: string, at: number) {
  const body = bodyOf(dataStream)
  const range = { startOffset: at, endOffset: at, collapsed: true, isActive: true, segmentId: '' }
  const selection = {
    getActiveTextRange: () => range,
    getRectRanges: () => [],
    getTextRanges: () => [range],
  }
  const doc = {
    getUnitId: () => UNIT,
    getSelfOrHeaderFooterModel: () => ({ getBody: () => body }),
    getSnapshot: () => ({ drawings: {} }),
  }
  const instances = { getCurrentUnitOfType: (type: UniverInstanceType) => type === UniverInstanceType.UNIVER_DOC ? doc : null }
  const skeleton = {
    findNodeByCharIndex: (index: number) => {
      const char = dataStream[index]
      return char === undefined ? null : { content: char, streamType: char, count: 1 }
    },
  }
  const renders = {
    getRenderUnitById: () => ({ with: (token: unknown) => token === DocSkeletonManagerService ? { getSkeleton: () => skeleton } : undefined }),
  }
  const commands = { executeCommand: vi.fn(async () => true) }
  const services = new Map<unknown, unknown>([
    [DocSelectionManagerService, selection],
    [IUniverInstanceService, instances],
    [IRenderManagerService, renders],
    [ICommandService, commands],
  ])
  const accessor = {
    get: (token: unknown) => {
      if (!services.has(token))
        throw new Error(`替身里没有 ${String(token)}`)
      return services.get(token)
    },
    has: (token: unknown) => services.has(token),
  } as unknown as IAccessor
  return {
    range,
    commands,
    run: async () => DeleteRightCommand.handler(accessor) as Promise<boolean>,
  }
}

describe('docs-ui 的 DeleteRightCommand：表格上面那一段的末尾按 Delete 什么也不做（补丁 UR-051，补丁之前失败）', () => {
  it('有字的一段（“abc”之后紧跟表格）：不执行任何命令，交回 false', async () => {
    const { run, commands } = scene(`abc\r${TABLE}\r\n`, 3)
    await expect(run()).resolves.toBe(false)
    expect(commands.executeCommand).not.toHaveBeenCalled()
  })

  it('空行（段落结尾之后紧跟表格）：同样不执行任何命令（空行用退格删）', async () => {
    const { run, commands } = scene(`abc\r\r${TABLE}\r\n`, 4)
    await expect(run()).resolves.toBe(false)
    expect(commands.executeCommand).not.toHaveBeenCalled()
  })

  it('正文开头的空行之后紧跟表格：同样不执行任何命令', async () => {
    const { run, commands } = scene(`\r${TABLE}\r\n`, 0)
    await expect(run()).resolves.toBe(false)
    expect(commands.executeCommand).not.toHaveBeenCalled()
  })
})

describe('docs-ui 的 DeleteRightCommand：别处照旧（回归）', () => {
  it('两段之间：照旧合并两段', async () => {
    const { run, commands, range } = scene(`abc\rdef\r${TABLE}\r\n`, 3)
    await expect(run()).resolves.toBe(true)
    expect(commands.executeCommand.mock.calls).toEqual([[MergeTwoParagraphCommand.id, { direction: DeleteDirection.RIGHT, range }]])
  })

  it('表格上面那一段的中间：照旧删一个字', async () => {
    const { run, commands, range } = scene(`abc\r${TABLE}\r\n`, 1)
    await expect(run()).resolves.toBe(true)
    expect(commands.executeCommand.mock.calls).toEqual([[DeleteTextCommand.id, { unitId: UNIT, range, segmentId: '', direction: DeleteDirection.RIGHT, len: 1 }]])
  })

  it('单元格的段尾（后面是分节符）：照旧交回 false，不执行命令', async () => {
    const stream = `abc\r${TABLE}\r\n`
    const { run, commands } = scene(stream, stream.indexOf(cellStart) + 1)
    await expect(run()).resolves.toBe(false)
    expect(commands.executeCommand).not.toHaveBeenCalled()
  })
})
