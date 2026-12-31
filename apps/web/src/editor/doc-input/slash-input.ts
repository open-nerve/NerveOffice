// `/` 的接管（M6-P3 S3 spec §3、§4.6，P3 设计 §3.5，总设计 §2.2 第 11 条）：SDK 1.0.1 开段落菜单的三条触发（keydown 的 `/`、组字的 update、
// beforeinput/input 的 `/`，docs-ui :27647-27694）一条也不让它碰到，`/` 由平台插入、只进一次，空段落里另开平台的菜单（slash-menu.ts）。
// - 事件由输入策略在窗口的捕获阶段交来（input-policy.ts，监听挂在建 Univer 之前，早于 SDK 的快捷键服务），只管这份文档的隐藏输入框；
// - 组字里的 `/` 经归一的接管点（../ime/ime-normalize.ts 的 ImeTakeover）：扣下输入框里恰为 `/` 的 update，组字以 `/` 提交时由归一先让 SDK
//   撤回组字，再交到这里插入；
// - 插入用 SDK 的 insert-special-character（带上光标处的样式、链接与修饰，同键入），经文档接口按命令的 id 执行（入口守卫与只读防火墙照常看得到）；
//   先按插入之前的选区与正文判定开不开菜单（doc-structure.ts），记下 `/` 的位置；选了一项时核对 `/` 还在光标前面，删去它再执行这一项；
// - 选中了内容时交给文档接口照键入的做法换掉整个选区（replaceSelection，replace-selection.ts）——插入特殊字符的命令只换活动的那一段（S3 独立审查
//   M-1）；不开菜单。出在两处：组字那一路（SDK 撤回组字时连同多段、表格里的与整篇的选区一起恢复）；全选几个空段落时——每一段各是一个长度为零的选区，
//   当前的那一段折叠着，放给 SDK 的话它当成光标、开自己的菜单。当前的那一段不折叠时，按键与输入那几路不接管：SDK 不开菜单，照键入换掉；
// - 接上文档（connect）之前一律不接管。异常交给 report，只带异常本身，不带正文与输入的文字
import type { ImeTakeover } from '../ime/ime-normalize.ts'
import type { SlashItem } from './slash-items.ts'
import type { SlashMenu } from './slash-menu.ts'
import { imeHandledKey } from '../../shared/lib/ime-key.ts'
import { docPositionAt } from '../doc-structure.ts'
import { clearDocHiddenInput, docHiddenInputText } from '../internal-api/common-ui.ts'

const SLASH = '/'
/** 插入一个字（带上光标处的样式等，同键入；docs-ui :16312-16357） */
const INSERT_COMMAND = 'doc.command.insert-special-character'
/** 删去光标前一个字（同退格） */
const DELETE_LEFT_COMMAND = 'doc.command.delete-left'

/** 正文里的选区：当前的那一段开始与结束的偏移（按 UTF-16 计，光标时两端相同） */
export interface SlashSelection {
  readonly start: number
  readonly end: number
  /** 另外还选着别的：几段文字，或者几个单元格 */
  readonly more: boolean
}

/** 接管要用的文档接口：doc-editor.ts 在创建文档之后交给输入策略（S3 spec §2） */
export interface SlashDocument {
  /** 正文的 dataStream（每次现读）；取不到时为 undefined */
  readonly dataStream: () => string | undefined
  /** 正文里的选区（每次现读）；没有时为 undefined */
  readonly selection: () => SlashSelection | undefined
  /** 按命令的 id 执行：命令的 mutation 在这次调用里同步完成，交回是否执行了 */
  readonly execute: (id: string, params?: object) => Promise<boolean>
  /**
   * 选中了内容时把整个选区换成 text：照 SDK 键入的做法（多段、表格里的矩形选区与整篇一起换掉，一步撤销；样式、链接与修饰照键入的取法），
   * 同样经命令执行；mutation 在这次调用里同步完成，交回是否执行了
   */
  readonly replaceSelection: (text: string) => Promise<boolean>
}

export interface SlashInputOptions {
  /** target 是这份文档的隐藏输入框 */
  readonly isDocInput: (target: EventTarget | null) => boolean
  readonly menu: SlashMenu
  readonly report: (error: unknown) => void
}

export interface SlashInput {
  /** 接上文档：之后才接管；可以重复调用，以最后一次为准 */
  readonly connect: (document: SlashDocument) => void
  /** 给归一的接管点（S3 spec §3.4） */
  readonly takeover: ImeTakeover
  readonly keydown: (event: KeyboardEvent) => void
  readonly beforeinput: (event: InputEvent) => void
  readonly input: (event: Event) => void
  /** 记组字开始（这份文档的输入框上） */
  readonly compositionstart: (event: CompositionEvent) => void
  /** 记组字结束（这份文档的输入框上；归一拦下的原生 end 看不到，看到的是补发的那次，与 SDK 收到的一致） */
  readonly compositionend: (event: CompositionEvent) => void
}

/** 当前的那一段折叠着：SDK 当成光标，见到 `/` 就开它的菜单 */
function collapsed(selection: SlashSelection | undefined): selection is SlashSelection {
  return selection !== undefined && selection.start === selection.end
}

/** 真的只是一个光标 */
function isCaret(selection: SlashSelection | undefined): selection is SlashSelection {
  return collapsed(selection) && !selection.more
}

export function createSlashInput({ isDocInput, menu, report }: SlashInputOptions): SlashInput {
  let connected: SlashDocument | undefined
  let composing = false
  /** 菜单打开的次数：插入的结果晚到时，只关自己打开的那一次 */
  let openings = 0

  /** 选了一项（S3 spec §4.6）：菜单已关上；核对 `/` 还在光标前面，删去它，再执行这一项。都不重试 */
  const pick = async (document: SlashDocument, item: SlashItem, at: number): Promise<void> => {
    try {
      const selection = document.selection()
      if (!isCaret(selection) || selection.start !== at + 1 || document.dataStream()?.charAt(at) !== SLASH)
        return
      if (!await document.execute(DELETE_LEFT_COMMAND))
        return
      await document.execute(item.command)
    }
    catch (error) {
      report(error)
    }
  }

  /**
   * 平台写进一个 `/`（S3 spec §3.5）：是光标时先按插入之前的选区与正文判定开不开菜单，再插入；不等插入交回就开菜单（mutation 已同步完成）。
   * 选中了内容时照键入换掉整个选区，不开菜单
   */
  const insert = (input: HTMLElement, document: SlashDocument, selection: SlashSelection | undefined): void => {
    const caret = isCaret(selection) ? selection : undefined
    const stream = caret === undefined ? undefined : document.dataStream()
    const position = caret !== undefined && stream !== undefined ? docPositionAt(stream, caret.start) : undefined
    const at = position?.emptyParagraph === true && !position.inTable ? caret?.start : undefined
    let result: Promise<boolean>
    try {
      result = selection === undefined || caret !== undefined ? document.execute(INSERT_COMMAND, { value: SLASH }) : document.replaceSelection(SLASH)
    }
    catch (error) {
      report(error)
      return
    }
    // 先挂上结果的处理、再开菜单：开菜单出错时（交给输入策略上报），插入的结果照样有人接
    let opening: number | undefined
    const closeMine = (): void => {
      if (opening !== undefined && opening === openings && menu.isOpen())
        menu.close()
    }
    result.then((done) => {
      if (!done)
        closeMine()
    }, (error: unknown) => {
      report(error)
      closeMine()
    })
    if (at === undefined)
      return
    menu.open(input, (item) => {
      void pick(document, item, at)
    })
    openings += 1
    opening = openings
  }

  return {
    connect(document) {
      connected = document
    },
    takeover: {
      withholdUpdate(event) {
        const document = connected
        return document !== undefined && event.target instanceof HTMLElement && docHiddenInputText(event.target) === SLASH && collapsed(document.selection())
      },
      claimEnd(data) {
        return data === SLASH && connected !== undefined && connected.selection() !== undefined
      },
      commit(_data, target) {
        const document = connected
        if (document !== undefined && target instanceof HTMLElement)
          insert(target, document, document.selection())
      },
    },
    keydown(event) {
      const document = connected
      if (document === undefined || event.key !== SLASH || !isDocInput(event.target) || !(event.target instanceof HTMLElement))
        return
      // 输入法已处理的 `/`（Safari 的中文标点）：这个字由 beforeinput 那一路处理，这里只不让 SDK 见到这个键
      if (imeHandledKey(event)) {
        event.stopImmediatePropagation()
        return
      }
      if (event.altKey || event.ctrlKey || event.metaKey)
        return
      const selection = document.selection()
      if (!collapsed(selection))
        return
      event.preventDefault()
      event.stopImmediatePropagation()
      insert(event.target, document, selection)
    },
    beforeinput(event) {
      const document = connected
      if (document === undefined || event.inputType !== 'insertText' || event.data !== SLASH || !event.cancelable || !isDocInput(event.target) || !(event.target instanceof HTMLElement))
        return
      const selection = document.selection()
      if (!collapsed(selection))
        return
      event.preventDefault()
      event.stopImmediatePropagation()
      insert(event.target, document, selection)
    },
    input(event) {
      const document = connected
      const target = event.target
      if (document === undefined || composing || !isDocInput(target) || !(target instanceof HTMLElement))
        return
      if (event instanceof InputEvent && (event.isComposing || event.inputType === 'historyUndo' || event.inputType === 'historyRedo'))
        return
      if (docHiddenInputText(target) !== SLASH)
        return
      const selection = document.selection()
      if (!collapsed(selection))
        return
      event.stopImmediatePropagation()
      clearDocHiddenInput(target)
      insert(target, document, selection)
    },
    compositionstart(event) {
      if (isDocInput(event.target))
        composing = true
    },
    compositionend(event) {
      if (isDocInput(event.target))
        composing = false
    },
  }
}
