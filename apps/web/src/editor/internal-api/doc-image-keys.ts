// 选中图片之后的按键（M6-P4 S4 spec §6；doc-images/image-policy.ts 用）：
// - 删除：docs-drawing-ui 的删除在 macOS 上只绑 Backspace，在 Windows、Linux 上只绑 Delete（DeleteDrawingsShortcutItem 的 binding 与 mac），
//   这里补上另一个。命令与前提照它的（whenDocDrawingFocused），docs-ui 自己的两个删除键在选中图片时不生效；
// - Esc：SDK 没有给（裁剪时 drawing-ui 自己的 Esc 优先级 1000，先轮到它）。取消选中照 SDK 自己的写法（docs-drawing-ui 在图片被删时用的
//   画面 Transformer 的 clearSelectedObjects），浮动工具栏随之收起
import type { IContextService, IDisposable, Univer } from '@univerjs/core'
import { CommandType, FOCUSING_COMMON_DRAWINGS, FOCUSING_DOC, FOCUSING_UNIVER_EDITOR, ICommandService, toDisposable } from '@univerjs/core'
import { IRenderManagerService } from '@univerjs/engine-render'
import { IShortcutService, KeyCode } from '@univerjs/ui'
import { injectorOf } from './injector.ts'

const DELETE_DRAWING = 'doc.command.delete-drawing'
/** 平台自己的操作：离开图片 */
export const LEAVE_DOC_IMAGE = 'nerve.operation.leave-doc-image'

/** 选中了图片，而且焦点在文字文档的编辑器里 */
function imageFocused(context: IContextService): boolean {
  return [FOCUSING_DOC, FOCUSING_UNIVER_EDITOR, FOCUSING_COMMON_DRAWINGS].every(key => Boolean(context.getContextValue(key)))
}

/** 装上：leave 在取消选中之后调用，由它把光标放好。插件启动之后才能调用 */
export function installDocImageKeys(univer: Univer, unitId: string, leave: () => void): IDisposable {
  const injector = injectorOf(univer)
  const shortcuts = injector.get(IShortcutService)
  const registrations = [
    injector.get(ICommandService).registerCommand({
      id: LEAVE_DOC_IMAGE,
      type: CommandType.OPERATION,
      handler: () => {
        injector.get(IRenderManagerService).getRenderUnitById(unitId)?.scene.getTransformerByCreate().clearSelectedObjects()
        leave()
        return true
      },
    }),
    shortcuts.registerShortcut({ id: DELETE_DRAWING, binding: KeyCode.BACKSPACE, mac: KeyCode.DELETE, preconditions: imageFocused }),
    shortcuts.registerShortcut({ id: LEAVE_DOC_IMAGE, binding: KeyCode.ESC, preconditions: imageFocused }),
  ]
  return toDisposable(() => {
    for (const registration of registrations)
      registration.dispose()
  })
}
