// 浮动图片旁边的删除键（M6-P4 S2 spec §4，P4 设计 §3.3）：只在编辑时装（doc-editor.ts）。
// 浮动图片（不是嵌入型的）在正文里占一个 \b，画面上宽度为 0。光标紧挨着它时，docs-ui 1.0.1 的 delete-left、delete-right 跳过它、直接去删它
// 另一边的那个字符，不看那是什么：可能是表格之前的段落结尾（这一段从画面上消失），也可能是旁边另一张浮动图片的占位（图片悄悄没了，数据还在）。
// 这里在命令执行之前先把光标挪到这些零宽锚点的另一边：画面上位置不变，之后走到的是 SDK 自己对那个字符的判断（合并段落、内联图片、表格之前
// 什么也不做的补丁 UR-051 等）。选中一段、选中图片之后的删除不受影响：前者选区不是一个点，后者走 doc.command.delete-drawing。
// 内联图片与图表等自定义块有大小，SDK 自己删它们，不越过；占位没有对应的图片数据时 SDK 什么也不做，也不越过
import type { IDisposable } from '@univerjs/core'
import type { FUniver } from '@univerjs/core/facade'

/** 按键删除的两条命令与删的方向 */
const DELETE_COMMANDS: ReadonlyMap<string, DocDeleteDirection> = new Map([['doc.command.delete-left', 'left'], ['doc.command.delete-right', 'right']])

/** core 的 PositionedObjectLayoutType.INLINE：嵌入型 */
const INLINE_LAYOUT = 0
/** core 的 BlockType.CUSTOM：图表等自定义块 */
const CUSTOM_BLOCK = 1

export type DocDeleteDirection = 'left' | 'right'

/** 判定时的现场：各项在要用时才读（文档还没建好时为 undefined） */
export interface DocAnchorScene {
  readonly body: () => {
    readonly dataStream: string
    readonly customBlocks?: readonly { readonly startIndex: number, readonly blockId: string, readonly blockType?: number | undefined }[] | undefined
  } | undefined
  /** 图片数据（快照的 drawings），按 id */
  readonly drawings: () => Readonly<Record<string, { readonly layoutType?: number | undefined } | undefined>> | undefined
  /** 正文里的主选区 */
  readonly selection: () => { readonly start: number, readonly end: number } | undefined
}

/** 光标要挪到的偏移：这个方向上紧挨着浮动图片的锚点时，越过它们全部；不用挪时为 undefined */
export function caretPastAnchors(scene: DocAnchorScene, direction: DocDeleteDirection): number | undefined {
  const selection = scene.selection()
  const body = scene.body()
  if (selection === undefined || selection.start !== selection.end || body === undefined)
    return undefined
  const drawings = scene.drawings() ?? {}
  const floatingAt = (index: number): boolean => {
    const block = body.dataStream.charAt(index) === '\b' ? body.customBlocks?.find(item => item.startIndex === index) : undefined
    const layoutType = block === undefined || block.blockType === CUSTOM_BLOCK ? undefined : drawings[block.blockId]?.layoutType
    return layoutType !== undefined && layoutType !== INLINE_LAYOUT
  }
  let offset = selection.start
  if (direction === 'left') {
    while (offset > 0 && floatingAt(offset - 1))
      offset -= 1
  }
  else {
    while (floatingAt(offset))
      offset += 1
  }
  return offset === selection.start ? undefined : offset
}

export interface DocAnchorDeleteOptions extends DocAnchorScene {
  /** 把光标放到正文的这个偏移（当即生效：命令接着执行，读的是挪过之后的位置） */
  readonly placeCaret: (offset: number) => void
}

/** 装上：交回的 dispose 退订，可以重复调用 */
export function installDocAnchorDelete(univerAPI: FUniver, options: DocAnchorDeleteOptions): IDisposable {
  return univerAPI.addEvent(univerAPI.Event.BeforeCommandExecute, (event) => {
    const direction = event.cancel === true ? undefined : DELETE_COMMANDS.get(event.id)
    const offset = direction === undefined ? undefined : caretPastAnchors(options, direction)
    if (offset !== undefined)
      options.placeCaret(offset)
  })
}
