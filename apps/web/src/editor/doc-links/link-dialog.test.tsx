// 插入与编辑链接的对话框（link-dialog.tsx，M6-P4 S3 spec §3.2）：真实的 SDK 输入框与按钮渲染在 jsdom 里
import type { DocLinkDialogProps } from './link-dialog.tsx'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DOC_LINK_TEXTS } from '../profile/doc-locale.ts'
import { DocLinkDialog } from './link-dialog.tsx'

vi.hoisted(() => {
  // jsdom 没有 Path2D：界面包在模块求值时可能创建它。这里不渲染画布
  globalThis.Path2D ??= class {} as unknown as typeof Path2D
})

afterEach(cleanup)

function open(overrides: Partial<DocLinkDialogProps> = {}) {
  const submit = vi.fn<DocLinkDialogProps['submit']>(() => undefined)
  const cancel = vi.fn()
  render(<DocLinkDialog initialText="文字" initialAddress="" submit={submit} cancel={cancel} remove={undefined} {...overrides} />)
  return { submit, cancel }
}

const textField = (): HTMLInputElement => screen.getByLabelText(DOC_LINK_TEXTS.text)
const addressField = (): HTMLInputElement => screen.getByLabelText(DOC_LINK_TEXTS.address)
function confirm(): void {
  fireEvent.click(screen.getByRole('button', { name: DOC_LINK_TEXTS.confirm }))
}

describe('链接的对话框', () => {
  it('两栏先填交来的内容；点“确定”交出填的文字与地址（原样，不在这里规范）', () => {
    const { submit } = open({ initialText: '原来的字', initialAddress: 'https://example.com/' })
    expect(textField().value).toBe('原来的字')
    expect(addressField().value).toBe('https://example.com/')
    fireEvent.change(textField(), { target: { value: ' 新字 ' } })
    fireEvent.change(addressField(), { target: { value: ' HTTPS://Example.com ' } })
    confirm()
    expect(submit.mock.calls).toEqual([[{ text: ' 新字 ', address: ' HTTPS://Example.com ' }]])
  })

  it('不给文字一栏时（选中了文字、或者链接里有图片）：只有地址，交出的文字为 undefined', () => {
    const { submit } = open({ initialText: undefined, initialAddress: '/documents/1' })
    expect(screen.queryByLabelText(DOC_LINK_TEXTS.text)).toBeNull()
    confirm()
    expect(submit.mock.calls).toEqual([[{ text: undefined, address: '/documents/1' }]])
  })

  it('不能用时：说明显示在地址栏下面并与它关联，焦点到地址栏，两栏的输入都留着；一改地址，说明就去掉', () => {
    const problem = '这个地址不能用'
    open({ initialText: '字', submit: () => problem })
    textField().focus()
    fireEvent.change(addressField(), { target: { value: 'example.com' } })
    confirm()
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toBe(problem)
    expect(addressField().getAttribute('aria-invalid')).toBe('true')
    expect(addressField().getAttribute('aria-describedby')).toBe(alert.id)
    expect(document.activeElement).toBe(addressField())
    expect([textField().value, addressField().value]).toEqual(['字', 'example.com'])
    fireEvent.change(addressField(), { target: { value: 'https://example.com' } })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(addressField().getAttribute('aria-invalid')).toBe('false')
  })

  it('“确定”是表单的提交按钮（在输入框里按回车就是它），“取消”“去掉链接”不是', () => {
    const remove = vi.fn()
    const { submit, cancel } = open({ remove })
    expect(screen.getByRole<HTMLButtonElement>('button', { name: DOC_LINK_TEXTS.confirm }).type).toBe('submit')
    fireEvent.click(screen.getByRole('button', { name: DOC_LINK_TEXTS.cancel }))
    fireEvent.click(screen.getByRole('button', { name: DOC_LINK_TEXTS.remove }))
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(remove).toHaveBeenCalledTimes(1)
    expect(submit).not.toHaveBeenCalled()
  })

  it('插入时没有“去掉链接”；打开时不自己抢焦点（对话框要先记下焦点原来在哪儿）', () => {
    const before = document.createElement('input')
    document.body.append(before)
    before.focus()
    open()
    expect(screen.queryByRole('button', { name: DOC_LINK_TEXTS.remove })).toBeNull()
    expect(document.activeElement).toBe(before)
    before.remove()
  })
})
