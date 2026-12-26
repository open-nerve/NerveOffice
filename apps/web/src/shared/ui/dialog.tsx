// 取自 shadcn/ui 4.21.0 的 radix-nova 风格，按项目规范改写（ADR-008）。M2-P1 加入：危险操作的确认、一次性链接的显示。
// 焦点困在弹窗里、Esc 关闭由 Radix 处理，取消组字的 Esc 除外；关闭按钮的读屏文字取自界面文字。
// 不经 shared/ui 的桶文件导出：Radix Dialog 约 12 KiB（gzip），只有按需加载的管理界面用它，用到的地方直接引用这个文件（M2-P1 审查 B2）。
import type { ComponentProps } from 'react'
import { XIcon } from 'lucide-react'
import { Dialog as DialogPrimitive } from 'radix-ui'
import { useRef } from 'react'
import { messages } from '../i18n/index.ts'
import { cn } from '../lib/cn.ts'
import { imeHandledKey } from '../lib/ime-key.ts'

export const Dialog = DialogPrimitive.Root
export const DialogTrigger = DialogPrimitive.Trigger
export const DialogClose = DialogPrimitive.Close

type DialogContentProps = ComponentProps<typeof DialogPrimitive.Content> & {
  /** 需要属于宿主页头交互/输入范围时指定容器；默认仍挂到 body。 */
  readonly portalContainer?: HTMLElement | null
  /** 关闭之后，打开之前有焦点的元素已经不在了（例如随操作消失的按钮）或者不能聚焦时，焦点去哪里 */
  readonly fallbackFocus?: () => void
  /**
   * 关掉之后（M2-P5 复验 S1）：弹窗的内容已经卸下，Radix 已经解除弹窗之外的 aria-hidden（卸下时撤销），焦点已经交还——
   * 交还给打开之前有焦点的元素（打开者），打开者不在了或者不能聚焦时交给 fallbackFocus；两者都没有时焦点落在 body（M2-P5 复验第二轮 G6）。
   * 确认的弹窗据此在关掉之后才把成功的说明写进页面的状态区：弹窗开着时写进去的，那一刻在 aria-hidden 之下，读屏多半不播报
   */
  readonly onClosed?: () => void
}

/**
 * 弹窗的内容。关闭之后焦点回到打开之前有焦点的元素：Radix 的模态弹窗只把焦点还给 DialogTrigger，
 * 由程序打开的弹窗（确认、签发的链接）没有它，焦点就落到 body（M2-P1 审查 B9）。使用方的 onCloseAutoFocus 先执行，阻止默认时不再处理。
 * 交还焦点是在 Radix 的 onCloseAutoFocus 里：内容卸下之后（FocusScope 卸下时延后一个任务派发），这时弹窗之外的 aria-hidden
 * 已经撤销（DialogContent 卸下时 hideOthers 的撤销）。交还之后再告诉使用方弹窗关掉了（onClosed）
 */
export function DialogContent({ className, children, onOpenAutoFocus, onCloseAutoFocus, onEscapeKeyDown, fallbackFocus, onClosed, portalContainer, ...props }: DialogContentProps) {
  const openerRef = useRef<HTMLElement | null>(null)

  /** Radix 只看按的是不是 Esc：在输入框里用它取消组字时不关（M6-P4 审查 A-2） */
  function keepOnImeEscape(event: KeyboardEvent): void {
    if (imeHandledKey(event))
      event.preventDefault()
    else
      onEscapeKeyDown?.(event)
  }

  function rememberOpener(event: Event): void {
    const active = document.activeElement
    openerRef.current = active instanceof HTMLElement && active !== document.body ? active : null
    onOpenAutoFocus?.(event)
  }

  function restoreFocus(event: Event): void {
    onCloseAutoFocus?.(event)
    if (!event.defaultPrevented) {
      const opener = openerRef.current
      if (opener !== null && opener.isConnected && !opener.matches(':disabled')) {
        event.preventDefault()
        opener.focus()
      }
      else if (fallbackFocus !== undefined) {
        event.preventDefault()
        fallbackFocus()
      }
    }
    onClosed?.()
  }

  return (
    <DialogPrimitive.Portal container={portalContainer}>
      <DialogPrimitive.Overlay data-slot="dialog-overlay" className="fixed inset-0 z-50 bg-black/40" />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        className={cn('fixed top-1/2 left-1/2 z-50 grid w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-4 rounded-xl border bg-background p-6 shadow-lg outline-none sm:max-w-lg', className)}
        onOpenAutoFocus={rememberOpener}
        onCloseAutoFocus={restoreFocus}
        onEscapeKeyDown={keepOnImeEscape}
        {...props}
      >
        {children}
        <DialogPrimitive.Close className="absolute top-4 right-4 rounded-sm opacity-70 transition-opacity outline-none hover:opacity-100 focus-visible:ring-3 focus-visible:ring-ring/50 [&_svg]:size-4">
          <XIcon aria-hidden />
          <span className="sr-only">{messages.common.close}</span>
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  )
}

export function DialogHeader({ className, ...props }: ComponentProps<'div'>) {
  return <div data-slot="dialog-header" className={cn('flex flex-col gap-2 text-left', className)} {...props} />
}

export function DialogFooter({ className, ...props }: ComponentProps<'div'>) {
  return <div data-slot="dialog-footer" className={cn('flex flex-col-reverse gap-2 sm:flex-row sm:justify-end', className)} {...props} />
}

export function DialogTitle({ className, ...props }: ComponentProps<typeof DialogPrimitive.Title>) {
  return <DialogPrimitive.Title data-slot="dialog-title" className={cn('text-base leading-none font-medium', className)} {...props} />
}

export function DialogDescription({ className, ...props }: ComponentProps<typeof DialogPrimitive.Description>) {
  return <DialogPrimitive.Description data-slot="dialog-description" className={cn('text-sm text-muted-foreground', className)} {...props} />
}
