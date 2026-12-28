// 文字文档插入图片（M6-P4 S4 spec §2～§6）：接管 SDK 的两条命令，功能区、段落把手与 `/` 菜单都按命令的 id 执行，换掉处理函数就都走这里：
// - 开始插入：取位置、清掉段落把手设下的插入位置，之后选文件、逐张上传、逐张插入（image-flow.ts、image-place.ts）。命令当即交回，不等上传：
//   SDK 的命令还没结束时，别的修改会被算到它名下；
// - 写进文档：只认这里自己的参数，变更由平台自己拼（internal-api/doc-image-edit.ts），一张一次变更、一步撤销。
// 另外装上：平台的按钮（在表格里、离线时灰着）、焦点不在正文时点图片也选得中（image-click-focus.ts）、选中图片之后的两个删除键与 Esc、
// 选中的图片与文字选区一起走（image-selection.ts）、浮动图片的位置与绕排（image-float.ts）、裁剪过的图片接着缩放（image-crop.ts）、收起侧栏里
// 不给的几块。离开编辑时还开着的裁剪框写进文档。
// 只在编辑时装；阅读时这两条命令由入口守卫取消并说明（profile/doc-entry-guards.ts）
import type { Univer } from '@univerjs/core'
import type { FUniver } from '@univerjs/core/facade'
import type { CompositionWatch } from '../composition-watch.ts'
import type { ImageInputState } from '../images/image-input-state.ts'
import type { EditorImageAccess, PlatformImageIo } from '../images/platform-image-io.ts'
import type { DocImageFlow, UploadedDocImage } from './image-flow.ts'
import type { DocImagePlace, DocImagePlaceProblem, DocImageSpot } from './image-place.ts'
import type { ClientPoint } from './image-transfer.ts'
import { createCleanupStack } from '../cleanup-stack.ts'
import { pickFiles } from '../images/pick-files.ts'
import { docCaretInView, docMainSelection, docTextSelections, focusDoc, hideDocDrawingPosition, hideDrawingArrange, installDocImageKeys, placeDocCaretAt, replaceDocMenuButton } from '../internal-api/common-ui.ts'
import { afterCommand, clearDocInsertPosition, docCellsSelected, docRangesAfter, fitImageSize, flushDocHistory, insertDocImage, onDocBodyChange, onDocSelectionChange, peekDocInsertPosition, platformImage, replaceCommand } from '../internal-api/common.ts'
import { focusDocBeforeClick } from './image-click-focus.ts'
import { installImageCrops } from './image-crop.ts'
import { installFloatingImages } from './image-float.ts'
import { createDocImageFlow } from './image-flow.ts'
import { docImagePlace, docImagePlaceInTable } from './image-place.ts'
import { watchDocImageSelection } from './image-selection.ts'

/** 接管的命令：开始插入（docs-drawing-ui 1.0.1）、写进文档（docs-drawing 1.0.1） */
export const DOC_IMAGE_COMMANDS = {
  start: 'doc.command.insert-float-image',
  insert: 'doc.command.insert-doc-image',
} as const

/** 三个菜单项的键（docs-drawing-ui 的 image.menu.ts）：功能区、段落把手、段落把手的“在下方插入” */
const RIBBON = 'doc.menu.image'
const HANDLE_BELOW = `${DOC_IMAGE_COMMANDS.start}.below`
/** 关上裁剪框、把裁剪写进文档，同按回车；没有开着时什么也不做（drawing-ui 1.0.1） */
const CLOSE_CROP = 'sheet.operation.close-image-crop'
/** 从把手来的（SDK 的“在下方插入”带的就是它） */
const FROM_HANDLE = { paragraphMenuPlacement: 'below' } as const
const ICON = 'AddImageIcon'
const MUTATION = 'doc.mutation.rich-text-editing'

/** 写进文档要看的快照：正文与图片数据 */
type DocImageTarget = Parameters<typeof insertDocImage>[0]

export interface DocImagesOptions {
  readonly unitId: string
  /** 编辑器的容器：临时的文件输入框放在里面 */
  readonly container: HTMLElement
  readonly origin: string
  /** 现在的快照；编辑器正在销毁时为 undefined */
  readonly snapshot: () => DocImageTarget | undefined
  /** 把光标放到正文的这个偏移 */
  readonly placeCaret: (offset: number) => void
  /** 请 SDK 把图片重画一遍 */
  readonly redraw: () => void
  readonly identity: EditorImageAccess
  readonly io: Pick<PlatformImageIo, 'upload'>
  readonly composition: Pick<CompositionWatch, 'composing' | 'onChange'>
  readonly changed: (state: ImageInputState) => void
  readonly failed: (error: unknown) => void
}

export interface DocImages {
  /**
   * 插入已经拿到的图片文件：粘贴的插在光标处；拖进来的（point 是松手的地方）先把光标放到那里，不在正文的画布上时用现在的光标。
   * 不能插时说明原因
   */
  readonly insertFiles: (operation: 'paste' | 'insert', files: readonly File[], point?: ClientPoint) => void
  /** 先逐张上传，再由 commit 连同别的内容一起写进文档（image-flow.ts） */
  readonly uploadThen: DocImageFlow['uploadThen']
  /** 离开编辑之前收尾：还开着的裁剪框写进文档，还没做完的插入取消、已经插进去的保留 */
  readonly settle: () => void
  readonly dispose: () => void
}

type Values = Readonly<Record<string, unknown>>

function record(value: unknown): Values {
  return typeof value === 'object' && value !== null ? value as Values : {}
}

/** 等组字结束。结束的通知早于 SDK 写进最后的文字（composition-watch.ts 在捕获阶段听），所以再等一个宏任务；这期间又开始组字就接着等 */
async function compositionEnd({ composing, onChange }: DocImagesOptions['composition'], signal: AbortSignal): Promise<void> {
  while (composing() && !signal.aborted) {
    await new Promise<void>((resolve) => {
      let stop = (): void => {}
      const done = (): void => {
        stop()
        signal.removeEventListener('abort', done)
        setTimeout(resolve, 0)
      }
      stop = onChange(done)
      signal.addEventListener('abort', done, { once: true })
    })
  }
}

/** 装上：插件启动之后（创建文档之后）调用 */
export function installDocImages(univer: Univer, univerAPI: FUniver, options: DocImagesOptions): DocImages {
  const { unitId, container, origin, snapshot, placeCaret, redraw, identity, io, composition, changed, failed } = options
  const cleanup = createCleanupStack()
  const owner = identity.owner ?? identity.current()?.user.id
  const offline = (): boolean => !navigator.onLine
  const dataStream = (): string | undefined => snapshot()?.body?.dataStream
  const selections = (): ReturnType<typeof docTextSelections> => docTextSelections(univer, unitId)
  /** 正文每变一次、排完版之后通知，给出变更的参数 */
  const onLaidOut = (listener: (params: Values) => void): (() => void) => {
    const subscription = afterCommand(univer, MUTATION, (params) => {
      const edit = record(params)
      if (edit.unitId === unitId && (edit.segmentId ?? '') === '')
        listener(edit)
    })
    return () => subscription.dispose()
  }
  const placeAt = (insertPosition: number | undefined): DocImagePlace | DocImagePlaceProblem => docImagePlace({
    dataStream: dataStream() ?? '',
    insertPosition,
    selections: selections(),
    cellsSelected: docCellsSelected(univer, unitId),
  })

  /** 写进文档的命令：参数是这里自己的（图片加位置），别的形状（例如外部地址、SDK 自己的参数）不收 */
  const insert = (params: unknown): boolean => {
    const { image, spot } = record(params) as { readonly image?: UploadedDocImage, readonly spot?: DocImageSpot }
    const target = snapshot()
    const checked = image === undefined ? undefined : platformImage(image, origin)
    if (checked === undefined || spot === undefined || target?.body === undefined || docImagePlaceInTable(target.body.dataStream, spot))
      return false
    flushDocHistory(univer, unitId)
    const actions = insertDocImage(target, { unitId, drawingId: crypto.randomUUID(), source: checked.source, ...fitImageSize(checked) }, spot)
    const caret = spot.at + 1
    return Boolean(univerAPI.syncExecuteCommand(MUTATION, {
      unitId,
      segmentId: '',
      actions,
      textRanges: spot.follow ? [{ startOffset: caret, endOffset: caret, collapsed: true }] : docRangesAfter(univer, unitId, actions),
      // 为真时 SDK 把光标滚进画面。上传期间滚到了别处（光标看不见了）就不拉回来（spec §4.4）
      isEditing: docCaretInView(univer, unitId),
    }))
  }

  const flow: DocImageFlow = createDocImageFlow({
    io,
    pick: async signal => pickFiles(container, true, signal),
    unavailable: () => {
      if (offline())
        return 'offline'
      return owner === undefined || identity.current()?.user.id !== owner ? 'permission' : undefined
    },
    onPermissionChange: identity.subscribe,
    tracking: {
      dataStream,
      selections,
      onEdit: listener => onDocBodyChange(univer, unitId, listener),
    },
    idle: async signal => compositionEnd(composition, signal),
    insert: (image, spot) => Boolean(univerAPI.syncExecuteCommand(DOC_IMAGE_COMMANDS.insert, { image, spot })),
    changed,
    failed,
  })
  cleanup.defer(flow.dispose)

  const start = (params: unknown): boolean => {
    // 段落把手设下的位置取出来就清掉：留着会被下一条不带位置的命令取走（同 UR-047）
    const position = peekDocInsertPosition(univer, unitId)
    clearDocInsertPosition(univer)
    // 表格的把手不设位置，只把光标放到表格后面
    const below = record(params).paragraphMenuPlacement === FROM_HANDLE.paragraphMenuPlacement ? docMainSelection(univer, unitId)?.start : undefined
    // 文件框关上之后接着打字：从功能区或段落把手点过来时焦点可能已经不在正文
    focusDoc(univer, unitId)
    return flow.choose(placeAt(position?.start ?? below))
  }
  for (const [id, handler] of [[DOC_IMAGE_COMMANDS.start, start], [DOC_IMAGE_COMMANDS.insert, insert]] as const) {
    const taken = replaceCommand(univer, { id, type: 'command', handler })
    cleanup.defer(() => taken.dispose())
  }

  const onConnection = (listener: () => void): (() => void) => {
    window.addEventListener('online', listener)
    window.addEventListener('offline', listener)
    return () => {
      window.removeEventListener('online', listener)
      window.removeEventListener('offline', listener)
    }
  }
  replaceDocMenuButton(univer, {
    id: RIBBON,
    command: DOC_IMAGE_COMMANDS.start,
    icon: ICON,
    tooltip: 'docs-drawing-ui.title',
    disabled: {
      current: () => offline() || typeof placeAt(undefined) === 'string',
      subscribe: (listener) => {
        const stopConnection = onConnection(listener)
        const stopSelection = onDocSelectionChange(univer, listener)
        return () => {
          stopConnection()
          stopSelection()
        }
      },
    },
  })
  // 段落把手指的不是光标所在的段落：在不在表格里点了才知道，由流程说明。两个都带上参数：表格把手的“在下方插入”里用的是前一个
  for (const id of [DOC_IMAGE_COMMANDS.start, HANDLE_BELOW])
    replaceDocMenuButton(univer, { id, command: DOC_IMAGE_COMMANDS.start, icon: ICON, title: 'docs-drawing-ui.upload.float', disabled: { current: offline, subscribe: onConnection }, params: FROM_HANDLE })

  cleanup.defer(focusDocBeforeClick({ unitId, container, focus: () => focusDoc(univer, unitId) }))
  // Esc：选区盖着图片的占位，取消选中之后把光标放到图片后面，下一个字才不会把它替换掉
  const keys = installDocImageKeys(univer, unitId, () => {
    const selection = docMainSelection(univer, unitId)
    if (selection !== undefined)
      placeCaret(selection.end)
  })
  cleanup.defer(() => keys.dispose())
  // 先重新排版，再把选区盖到搬走的占位上
  cleanup.defer(installFloatingImages(univer, univerAPI, { unitId, snapshot, redraw }))
  cleanup.defer(installImageCrops(univer, univerAPI, { unitId, snapshot }))
  cleanup.defer(watchDocImageSelection(univer, { unitId, blocks: () => snapshot()?.body?.customBlocks ?? [], onEdit: listener => onLaidOut(({ textRanges }) => listener(textRanges)) }))
  hideDrawingArrange(univer)
  hideDocDrawingPosition(univer)

  return {
    insertFiles(operation, files, point) {
      flow.insertFiles(operation, files, () => {
        // 松手的地方由画布换成光标；不在画布上时用现在的
        if (point !== undefined)
          placeDocCaretAt(univer, unitId, point)
        // 焦点另放一次：SDK 放光标时会避让正在用的输入框（例如查找面板），接着打的字就进了那里
        focusDoc(univer, unitId)
        return placeAt(undefined)
      })
    },
    uploadThen: flow.uploadThen,
    settle: () => {
      flow.cancel()
      // 不写进去的话，以只读重建时用户裁的就没了，没有任何提示
      univerAPI.syncExecuteCommand(CLOSE_CROP)
    },
    dispose: cleanup.run,
  }
}
