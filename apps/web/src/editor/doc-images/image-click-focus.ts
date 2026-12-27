// 焦点不在正文时点图片（M6-P4 S4 spec §6.2，UR-056）：SDK 只在键盘焦点在正文里时才让图片响应点击——docs-drawing-ui 1.0.1 的
// DocDrawingUpdateRenderController 在隐藏输入框失去焦点时，把选中框从图片上摘下来（_updateDrawingsEditStatus），重新得到焦点时才挂回去。
// 焦点在功能区、页头或页面空白处时，第一次点图片只把焦点拿了回来，图片选不中，要点第二次（M6-P2 起就这样）。
// 这里在捕获阶段先把焦点放回正文，SDK 随后收到的就是平常的点击。焦点已经在正文时不动它：可能正在组字
import { isDocHiddenInput } from '../internal-api/common-ui.ts'

export interface ClickFocusOptions {
  readonly unitId: string
  /** 编辑器的容器：画布在它里面 */
  readonly container: HTMLElement
  /** 把键盘焦点放回这份文档 */
  readonly focus: () => void
}

/** 装上；交回的函数撤掉 */
export function focusDocBeforeClick({ unitId, container, focus }: ClickFocusOptions): () => void {
  const onPointerDown = ({ target }: PointerEvent): void => {
    if (target instanceof HTMLCanvasElement && !isDocHiddenInput(container.ownerDocument.activeElement, unitId))
      focus()
  }
  container.addEventListener('pointerdown', onPointerDown, true)
  return () => {
    container.removeEventListener('pointerdown', onPointerDown, true)
  }
}
