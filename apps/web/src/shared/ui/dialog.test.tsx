// 弹窗的 Esc（M6-P4 S3 spec §3.2，审查 A-2）：在弹窗的输入框里用拼音组字时按 Esc 是取消这一段拼音，不是关掉弹窗。Safari 先结束组字、再发这个 Esc，
// keyCode 是 229 而 isComposing 已经为假；macOS 的 Chrome 组字中的 Esc 两样都有。焦点交还等别的行为由用到弹窗的各功能的测试覆盖
import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './dialog.tsx'

function Rename({ onEscape }: { readonly onEscape?: (event: KeyboardEvent) => void }) {
  const [open, setOpen] = useState(true)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent onEscapeKeyDown={onEscape}>
        <DialogTitle>重命名</DialogTitle>
        <DialogDescription>改名字</DialogDescription>
        <input aria-label="名字" />
      </DialogContent>
    </Dialog>
  )
}
const pressEscape = (init: object = {}): boolean => fireEvent.keyDown(screen.getByRole('textbox', { name: '名字' }), { key: 'Escape', ...init })

describe('弹窗里按 Esc', () => {
  it.each([['Safari：先结束了组字', { keyCode: 229 }], ['Chrome：还在组字', { keyCode: 229, isComposing: true }]])('输入法用来取消组字的（%s）不关弹窗', (_name, init) => {
    render(<Rename />)
    pressEscape(init)
    expect(screen.getByRole('dialog', { name: '重命名' })).toBeInTheDocument()
  })

  it('普通的 Esc 关上；使用方自己的处理照旧收到', () => {
    const onEscape = vi.fn()
    render(<Rename onEscape={onEscape} />)
    pressEscape({ keyCode: 229 })
    expect(onEscape).not.toHaveBeenCalled()
    pressEscape({ keyCode: 27 })
    expect(onEscape).toHaveBeenCalledOnce()
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
