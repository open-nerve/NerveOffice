// 编辑器页的快捷键与离开提示（P4 设计 §3.7.3）。
import { carriesFiles } from '../../shared/lib/dragged-files.ts'
import { imeHandledKey } from '../../shared/lib/ime-key.ts'

/** 苹果的平台用 Cmd，其他平台用 Ctrl（按真实平台判断，不看浏览器） */
export function isApplePlatform(platform: string): boolean {
  return /Mac|iPhone|iPad|iPod/i.test(platform)
}

/** Ctrl+S（苹果的平台是 Cmd+S）：不带别的修饰键，输入法组字时不算。 */
export function isSaveShortcut(event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'isComposing'>, apple: boolean): boolean {
  const [modifier, other] = apple ? [event.metaKey, event.ctrlKey] : [event.ctrlKey, event.metaKey]
  return modifier && !other && !event.altKey && !event.shiftKey && !event.isComposing && event.key.toLowerCase() === 's'
}

export interface GuardedPage {
  readonly save: () => Promise<void>
  readonly hasUnsavedWork: () => boolean
}

/**
 * 在普通的输入框里取消组字的 Esc（总设计 §2.2 第 11 条：输入法已经处理的键不当普通按键）。Safari 先结束组字、再发这个 Esc，keyCode 是 229
 * 而 isComposing 已经为假；SDK 的对话框与查找面板只认 isComposing，会整个关上，填了一半的内容跟着丢（M6-P4 审查 A-2）。
 * 正文与单元格的隐藏输入框是 contenteditable，由各自的输入处理判断，不在这里
 */
function cancelsComposition(event: KeyboardEvent): boolean {
  return event.key === 'Escape' && imeHandledKey(event) && (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement)
}

/**
 * 拖进来的东西由浏览器打开的话，会离开这一页或者另开一个标签页：文件，以及不在输入框上的链接。编辑器自己在它的容器里接图片文件；页头、对话框的遮罩、
 * 查找面板、图片的工具栏与各种菜单都不在容器里，没有谁接（M6-P4 审查 B-6）。链接拖进输入框是把地址填进去，照旧
 */
function opensInBrowser({ dataTransfer, target }: DragEvent): boolean {
  if (dataTransfer === null)
    return false
  const editable = target instanceof Element && target.closest('input, textarea, [contenteditable="true"]') !== null
  return carriesFiles(dataTransfer) || (dataTransfer.types.includes('text/uri-list') && !editable)
}

/**
 * 在捕获阶段监听保存的快捷键（Univer 没有绑定它；焦点在单元格编辑器里也收得到），阻止浏览器的"另存网页"；取消组字的 Esc 不往下传。
 * 有未保存的修改时，关闭或离开页面由浏览器弹出提示。不把关页时的异步请求当作保存（计划书 §7.8）。
 * 拖进来的文件与链接在冒泡的最后看一眼：没有谁接的，不让浏览器打开，拖动途中光标就标成放不下。
 * 返回撤销监听的函数。
 */
export function installPageGuards(target: Pick<Window, 'addEventListener' | 'removeEventListener'>, page: GuardedPage, apple: boolean): () => void {
  const onKeyDown = (event: KeyboardEvent): void => {
    if (cancelsComposition(event))
      event.stopPropagation()
    if (!isSaveShortcut(event, apple))
      return
    event.preventDefault()
    void page.save()
  }
  const onBeforeUnload = (event: BeforeUnloadEvent): void => {
    if (page.hasUnsavedWork())
      event.preventDefault()
  }
  const onDrag = (event: DragEvent): void => {
    if (event.defaultPrevented || !opensInBrowser(event))
      return
    event.preventDefault()
    if (event.dataTransfer !== null)
      event.dataTransfer.dropEffect = 'none'
  }
  target.addEventListener('keydown', onKeyDown, { capture: true })
  target.addEventListener('dragover', onDrag)
  target.addEventListener('drop', onDrag)
  target.addEventListener('beforeunload', onBeforeUnload)
  return () => {
    target.removeEventListener('dragover', onDrag)
    target.removeEventListener('drop', onDrag)
    target.removeEventListener('keydown', onKeyDown, { capture: true })
    target.removeEventListener('beforeunload', onBeforeUnload)
  }
}
