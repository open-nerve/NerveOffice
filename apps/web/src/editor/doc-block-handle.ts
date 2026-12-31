// 段落、分割线与表格左侧的把手（M6-P6）：菜单里选的命令，落在把手对着的那一块上。SDK 1.0.1 有两处不是，在命令执行之前补上：
// - 剪切、复制、删除（UR-087）：菜单里别的几项先把光标挪到把手那一段再执行，这三条没有挪，动的是光标所在的那一段。光标在甲段、从乙段的把手里选
//   “删除”，删掉的是甲段；
// - 表格的“在下方插入”里的三种列表与分割线（UR-085）：只把光标放到表格后面就执行，插到了表格下面那一段的后面。先把位置定在表格紧下面。
// 把手菜单里的各项“搜索功能”也列得出，那时把手的菜单没有在用：
// - 上面几条照 SDK 的，落在光标那一段；
// - “在下方插入”的一到五级标题、缩进的“增加”“减少”（UR-089），SDK 只在把手的菜单组件里认得，没有登记成命令，从“搜索功能”里选就抛错、什么也不做。
//   补登记这三条，做法照把手，落在光标那一段。
// 只在编辑时装：阅读时没有把手，“搜索功能”也打不开
import type { IDocumentBody, Univer } from '@univerjs/core'
import type { FUniver } from '@univerjs/core/facade'
import { createCleanupStack } from './cleanup-stack.ts'
import { docHandleBlock, docMainSelection, moveDocCaret } from './internal-api/common-ui.ts'
import { addCommand, peekDocInsertPosition, setDocInsertPosition } from './internal-api/common.ts'

const COPY = 'doc.command.copy-current-paragraph'
/** 动光标所在那一段的三条（docs-ui 1.0.1 的 lib/es/index.js 里的 id，下同） */
const CARET_PARAGRAPH: readonly string[] = [COPY, 'doc.command.cut-current-paragraph', 'doc.command.delete-current-paragraph']
/** 插在一段后面的四条（id 照 SDK 的拼写）：有插入位置时用它，没有时用光标所在的那一段 */
const INSERT_BELOW: readonly string[] = ['doc.command.insert-order-list-bellow', 'doc.command.insert-bullet-list-bellow', 'doc.command.insert-check-list-bellow', 'doc.command.insert-horizontal-line-bellow']

/** “在下方插入”里的标题：参数里写着是哪一级（标题的命令） */
const HEADING_BELOW = 'doc.menu.paragraph-t.insert-below.command'
/** 缩进：首行缩进加减多少像素，与把手的一样 */
const INDENTS = [['doc.menu.paragraph-t.indent.increase', 20], ['doc.menu.paragraph-t.indent.decrease', -20]] as const
/** 段落设置（docs-ui） */
const SET_PARAGRAPH = 'doc-paragraph-setting.command'

export interface DocBlockHandleOptions {
  readonly unitId: string
  /** 现在的正文；编辑器正在销毁时为 undefined */
  readonly body: () => Pick<IDocumentBody, 'paragraphs'> | undefined
}

/** 装上：创建文档之后调用；交回的函数撤掉 */
export function installDocBlockHandle(univer: Univer, univerAPI: FUniver, { unitId, body }: DocBlockHandleOptions): () => void {
  /** 复制时把光标从哪里挪到了哪里 */
  let moved: { readonly from: number, readonly to: number } | undefined

  /** 剪切、复制、删除之前：光标不在把手那一段里，就挪到它的开头 */
  const enterParagraph = (id: string): void => {
    moved = undefined
    const block = docHandleBlock(univer, unitId)
    const caret = docMainSelection(univer, unitId)
    if (block?.kind !== 'paragraph' || (caret !== undefined && caret.start >= block.start && caret.end < block.end))
      return
    moveDocCaret(univer, unitId, block.start)
    if (id === COPY && caret !== undefined)
      moved = { from: caret.start, to: block.start }
  }

  /** 复制不改文档，完了把光标放回原处，接着粘贴、打字还在原来的地方。这中间光标又到了别处时不动它 */
  const leaveParagraph = (): void => {
    if (moved === undefined)
      return
    const { from, to } = moved
    moved = undefined
    const caret = docMainSelection(univer, unitId)
    if (caret?.start === to && caret.end === to)
      moveDocCaret(univer, unitId, from)
  }

  /** 表格的把手只把光标放到了表格后面：把插入位置定在那里。段落的把手自己定，不用补 */
  const insertBelowTable = (): void => {
    const block = docHandleBlock(univer, unitId)
    const caret = docMainSelection(univer, unitId)
    if (block?.kind === 'table' && caret?.start === block.end && caret.end === block.end && peekDocInsertPosition(univer, unitId) === undefined)
      setDocInsertPosition(univer, unitId, block.end)
  }

  /** 光标所在的那一段（选中了几段时是最后一段）下面另起一段标题 */
  const insertHeadingBelow = async (params: unknown): Promise<boolean> => {
    const { commandId } = (params ?? {}) as { readonly commandId?: string }
    const selection = docMainSelection(univer, unitId)
    const end = body()?.paragraphs?.find(({ startIndex }) => selection !== undefined && startIndex >= selection.end)?.startIndex
    if (commandId === undefined || end === undefined)
      return false
    setDocInsertPosition(univer, unitId, end + 1)
    return univerAPI.executeCommand(commandId)
  }

  /** 光标所在的那一段的首行缩进加减 delta，不小于 0；选中了几段时从第一段现在的算起，一起改 */
  const indent = async (delta: number): Promise<boolean> => {
    const selection = docMainSelection(univer, unitId)
    const paragraph = body()?.paragraphs?.find(({ startIndex }) => selection !== undefined && startIndex >= selection.start)
    if (paragraph === undefined)
      return false
    const now = paragraph.paragraphStyle?.indentFirstLine?.v ?? 0
    return univerAPI.executeCommand(SET_PARAGRAPH, { paragraph: { indentFirstLine: { v: Math.max(0, now + delta) } } })
  }

  const cleanup = createCleanupStack()
  for (const command of [
    { id: HEADING_BELOW, handler: insertHeadingBelow },
    ...INDENTS.map(([id, delta]) => ({ id, handler: async () => indent(delta) })),
  ]) {
    const added = addCommand(univer, { ...command, type: 'command' })
    cleanup.defer(() => added.dispose())
  }
  const before = univerAPI.addEvent(univerAPI.Event.BeforeCommandExecute, ({ id }) => {
    if (CARET_PARAGRAPH.includes(id))
      enterParagraph(id)
    else if (INSERT_BELOW.includes(id))
      insertBelowTable()
  })
  cleanup.defer(() => before.dispose())
  const after = univerAPI.addEvent(univerAPI.Event.CommandExecuted, ({ id }) => {
    if (id === COPY)
      leaveParagraph()
  })
  cleanup.defer(() => after.dispose())
  return cleanup.run
}
