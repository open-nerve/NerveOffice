// 编辑器就绪之前的交互屏障（Codex 评审 CX1，独立复验 N1）：表格已经画出来、保存与离开提示还没接上时，
// 页头之外的用户输入（点击、悬停、键入、输入法、粘贴与拖放）一律拦下。这时的输入既存不了，加载超时销毁编辑器时还会随之丢失。
// - 按"只放行页头"判断，不按"只拦编辑器的容器"：Univer 的浮层（批注、链接、菜单等）挂在 document.body 下新建的容器里，
//   不在编辑器的容器里（ui 的 Workbench.tsx），悬停就会弹出、在浮层里就能改内容；
// - 悬停也拦：浮层不弹出来，用户不会以为已经可以编辑；
// - 不能靠 SDK 的"不可编辑"兜底：SDK 在 Ready 时、用户变化时按授权服务初始化权限点，编辑器身份的授权服务一律允许
//   （ADR-009），更早设的不可编辑会被改回来（sheets 的 sheet-permission-init.controller.ts）；
// - 不用 inert：它让 Univer 初始化时把焦点放进输入框失败，就绪之后点当前的单元格也不会再放（选区没变，
//   editor-bridge.render-controller.ts 的 isSameEditCell），键入就进不去了。这里只拦事件，焦点事件不拦；
// - 浏览器的刷新（F5、Ctrl+F5、Ctrl/Cmd+R）与 Tab 由浏览器照常处理（不取消默认行为），但同样不传给 SDK：加载卡住时要能刷新，
//   键盘用户要能离开表格；SDK 的快捷键也挂在窗口上，Ctrl/Cmd+R 在它那里是"向右填充"、Tab 是"选区右移"，
//   收到了就会改内容，还会取消浏览器的刷新（第二轮复验）。
// 在窗口的捕获阶段监听，页面载入时装上一次（editor-page.ts 的 load，创建任何编辑器之前），之后只切开关（setSurface）：总是排在 SDK 自己
// 挂在窗口上的监听（快捷键）与编辑器的输入策略之前，挂着时拦下的事件它们都收不到。退出编辑、失去编辑权时编辑器早已建好，同样如此
// （M6-P3 S10，S3 独立审查 I-1，需求方 2026-12-12 定：之前挂上时才注册，这两种时候排在它们之后，SDK 的快捷键与平台接管的 `/` 照样改正文）。
// 挂着时输入策略补发的事件同样被拦下：编辑模式开始切换时先让编辑器收尾输入（补发待发的组字结束、关上平台的菜单），再通知页面挂上
// （edit-mode.ts 的 setMode）。没挂上时监听立即返回。

/** 用户的输入：指针与鼠标（含悬停）、触摸、键盘、文本输入与输入法、剪贴板、拖放（滚轮与焦点不拦） */
const USER_INPUT_EVENTS = [
  'pointerdown',
  'pointerup',
  'pointermove',
  'pointerover',
  'mousedown',
  'mouseup',
  'mousemove',
  'mouseover',
  'click',
  'dblclick',
  'auxclick',
  'contextmenu',
  'touchstart',
  'touchmove',
  'touchend',
  'keydown',
  'keypress',
  'keyup',
  'beforeinput',
  'input',
  'compositionstart',
  'compositionupdate',
  'compositionend',
  'paste',
  'cut',
  'dragstart',
  'dragenter',
  'dragover',
  'drop',
] as const

/** 由浏览器照常处理的按键：刷新（F5，可以带 Ctrl 或 Shift；Ctrl/Cmd+R，可以带 Shift）与 Tab（可以带 Shift） */
function isBrowserNavigationKey(event: Event): boolean {
  if (!(event instanceof KeyboardEvent) || event.altKey)
    return false
  if (event.key === 'F5')
    return !event.metaKey
  if (event.key === 'Tab')
    return !event.ctrlKey && !event.metaKey
  return event.key.toLowerCase() === 'r' && (event.ctrlKey || event.metaKey)
}

/** 装上的屏障：之后只切开关 */
export interface InteractionBarrier {
  /** 挂上（true）或撤掉（false）：只切开关，监听不动，先后不变 */
  readonly setBlocking: (blocking: boolean) => void
  /** 撤掉监听（卸载时）；可以重复调用，之后再挂上也不拦 */
  readonly dispose: () => void
}

/**
 * 装上屏障（没挂上）：在 target（编辑器所在的窗口）的捕获阶段注册，排在之后注册的监听之前。挂上时，目标不在 interactive（页头）里的
 * 用户输入一律取消、不再传递；刷新与 Tab 只是不再传递（浏览器照常处理）
 */
export function installInteractionBarrier(interactive: HTMLElement, target: Pick<Window, 'addEventListener' | 'removeEventListener'> = interactive.ownerDocument.defaultView ?? window): InteractionBarrier {
  let blocking = false
  const block = (event: Event): void => {
    if (!blocking)
      return
    if (event.target instanceof Node && interactive.contains(event.target))
      return
    if (!isBrowserNavigationKey(event))
      event.preventDefault()
    event.stopImmediatePropagation()
  }
  // passive 显式为 false：挂在窗口上的触摸监听，浏览器默认按 passive 处理，取消不了默认行为。装上之后一直在（没挂上时立即返回），
  // 触屏上的滚动因此要等主线程处理完这个监听；首发终端是桌面（计划书），编辑器的画布自己处理指针（M6-P3 S10 spec）
  for (const type of USER_INPUT_EVENTS)
    target.addEventListener(type, block, { capture: true, passive: false })
  let disposed = false
  return {
    setBlocking(next) {
      blocking = next
    },
    dispose() {
      if (disposed)
        return
      disposed = true
      blocking = false
      for (const type of USER_INPUT_EVENTS)
        target.removeEventListener(type, block, { capture: true })
    },
  }
}
