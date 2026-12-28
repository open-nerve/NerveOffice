// 带着文件的粘贴与拖放（M6-P4 S5 spec §3）：在页面的捕获阶段监听，排在 SDK 挂在输入框与画布上的之前；认出来之后交给 paste、drop 去插入与说明。
// - 粘贴：只认这份文档的隐藏输入框收到的，能当正文的放过、由 SDK 处理。SDK 从事件里只挑四种图片（没有 GIF），别的文件不声不响地丢掉，
//   所以不等到剪贴板服务再分流（右键等别的入口在那里分流：doc-paste/）；
// - 拖放：在编辑器的容器里、带着文件的一律取消浏览器的默认动作（打开这个文件，离开当前页面），插不插得进去都一样
import { carriesFiles } from '../../shared/lib/dragged-files.ts'
import { pastesOnlyFiles } from '../doc-paste/paste-route.ts'
import { DOC_FRAGMENT_TYPE, isDocHiddenInput } from '../internal-api/common-ui.ts'

/** 页面上的一点 */
export interface ClientPoint {
  readonly clientX: number
  readonly clientY: number
}

export interface DocImageTransferOptions {
  readonly unitId: string
  readonly container: HTMLElement
  /** 粘贴进来的只有文件；不给时（阅读）不管粘贴，由 SDK 按权限拒绝 */
  readonly paste?: ((files: readonly File[]) => void) | undefined
  /** 这一次粘贴只收文字（按的是“仅保留文本”）：不当图片收，由剪贴板服务的入口说明 */
  readonly plainText?: (() => boolean) | undefined
  /** 拖进来了文件，point 是松手的地方 */
  readonly drop: (files: readonly File[], point: ClientPoint) => void
}

/** 开始监听；交回停下 */
export function watchDocImageTransfer({ unitId, container, paste, plainText, drop }: DocImageTransferOptions): () => void {
  const page = container.ownerDocument
  const take = (event: Event): void => {
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  const onPaste = (event: ClipboardEvent): void => {
    const data = event.clipboardData
    if (paste === undefined || event.defaultPrevented || data === null || !isDocHiddenInput(event.target, unitId) || plainText?.() === true)
      return
    const files = Array.from(data.files)
    if (!pastesOnlyFiles({ html: data.getData('text/html'), internalJson: data.getData(DOC_FRAGMENT_TYPE), files }))
      return
    take(event)
    paste(files)
  }
  const onFileDrag = (event: DragEvent): void => {
    const data = event.dataTransfer
    if (event.defaultPrevented || data === null || !carriesFiles(data) || !event.composedPath().includes(container))
      return
    take(event)
    if (event.type === 'drop')
      drop(Array.from(data.files), { clientX: event.clientX, clientY: event.clientY })
  }
  page.addEventListener('paste', onPaste, true)
  page.addEventListener('dragover', onFileDrag, true)
  page.addEventListener('drop', onFileDrag, true)
  return () => {
    page.removeEventListener('paste', onPaste, true)
    page.removeEventListener('dragover', onFileDrag, true)
    page.removeEventListener('drop', onFileDrag, true)
  }
}
