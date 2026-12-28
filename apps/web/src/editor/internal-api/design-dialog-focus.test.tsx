// design 的对话框关上之后的焦点（@univerjs/design 1.0.1 的 Dialog；UR-048，平台补丁 patches/@univerjs__design@1.0.1.patch，散列在
// patches/univer-dialog-focus.json；M6-P3 S4 spec §3.5）：Dialog 经 Radix 的 Dialog 渲染，不带触发按钮（Trigger）。Radix 关上时把焦点
// 还给触发按钮、没有就什么也不做：打开之前焦点在文档或表格的隐藏输入框里，关上之后落在 body，接着键入的字丢了（S4 的诊断）。
// 补丁：打开时记下当时的焦点元素（body 不记），关上时它还在页面上、而焦点落空（body 或没有）就还给它；别的情形照旧交给 Radix。
// 真实的 Dialog 与 Confirm 渲染在 jsdom 里：Radix 的焦点范围在关上之后隔一个宏任务才处理焦点，用例等过它再看
import { act, cleanup, render, screen } from '@testing-library/react'
import { Confirm, Dialog } from '@univerjs/design'
import { afterEach, describe, expect, it } from 'vitest'

afterEach(() => {
  cleanup()
  document.body.replaceChildren()
})

/** 等 Radix 的焦点范围处理完（打开时同步移入；关上时隔一个宏任务） */
async function settle(): Promise<void> {
  await act(async () => new Promise(resolve => setTimeout(resolve, 0)))
}

/** 页面上的一个输入框（对话框之外），交回之前让它取得焦点 */
function focusedInput(name: string): HTMLInputElement {
  const input = document.createElement('input')
  input.setAttribute('aria-label', name)
  document.body.append(input)
  input.focus()
  expect(document.activeElement).toBe(input)
  return input
}

function DialogHost({ open, mask }: { readonly open: boolean, readonly mask?: boolean }) {
  return (
    <Dialog open={open} mask={mask} title="对话框">
      <button type="button">里面的按钮</button>
    </Dialog>
  )
}

/** 里面的输入框自己取走焦点（React 的 autoFocus）的对话框：两类编辑器的“搜索功能”就是这样 */
function SearchHost({ open, mask }: { readonly open: boolean, readonly mask?: boolean }) {
  return (
    <Dialog open={open} mask={mask} title="搜索">
      {/* eslint-disable-next-line jsx-a11y/no-autofocus -- 照 SDK 的“搜索功能”写：要核对的就是它自己取走焦点 */}
      <input aria-label="里面的输入框" autoFocus />
    </Dialog>
  )
}

function ConfirmHost({ visible }: { readonly visible: boolean }) {
  return (
    <Confirm visible={visible} title="确认框" cancelText="取消" confirmText="确定">
      <p>说明</p>
    </Confirm>
  )
}

/** 打开之后焦点已移进对话框（Radix 的默认处理） */
function expectFocusInsideDialog(): void {
  expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true)
}

describe('design 的对话框：关上之后焦点落空时还给打开之前的元素（UR-048）', () => {
  it('模态：打开之前焦点在输入框上，关上之后回到它', async () => {
    const input = focusedInput('之前')
    const view = render(<DialogHost open={false} />)
    view.rerender(<DialogHost open />)
    await settle()
    expectFocusInsideDialog()
    view.rerender(<DialogHost open={false} />)
    await settle()
    expect(document.activeElement).toBe(input)
  })

  it('非模态（mask 为 false）：同样回到打开之前的输入框', async () => {
    const input = focusedInput('之前')
    const view = render(<DialogHost open={false} mask={false} />)
    view.rerender(<DialogHost open mask={false} />)
    await settle()
    expectFocusInsideDialog()
    view.rerender(<DialogHost open={false} mask={false} />)
    await settle()
    expect(document.activeElement).toBe(input)
  })

  it('确认框（Confirm 经 Dialog）：关上之后回到打开之前的输入框', async () => {
    const input = focusedInput('之前')
    const view = render(<ConfirmHost visible={false} />)
    view.rerender(<ConfirmHost visible />)
    await settle()
    expectFocusInsideDialog()
    view.rerender(<ConfirmHost visible={false} />)
    await settle()
    expect(document.activeElement).toBe(input)
  })

  it('关上之后、Radix 处理焦点之前调用方已把焦点移到别处：不动（回归）', async () => {
    focusedInput('之前')
    const view = render(<DialogHost open={false} />)
    view.rerender(<DialogHost open />)
    await settle()
    view.rerender(<DialogHost open={false} />)
    const elsewhere = focusedInput('别处')
    await settle()
    expect(document.activeElement).toBe(elsewhere)
  })

  it('打开之前的元素已经不在页面上：不动、不抛出，焦点留在 body（回归）', async () => {
    const input = focusedInput('之前')
    const view = render(<DialogHost open={false} />)
    view.rerender(<DialogHost open />)
    await settle()
    input.remove()
    view.rerender(<DialogHost open={false} />)
    await settle()
    expect(document.activeElement).toBe(document.body)
  })

  it('打开之前焦点在 body：关上之后仍在 body（回归）', async () => {
    expect(document.activeElement).toBe(document.body)
    const view = render(<DialogHost open={false} />)
    view.rerender(<DialogHost open />)
    await settle()
    expectFocusInsideDialog()
    view.rerender(<DialogHost open={false} />)
    await settle()
    expect(document.activeElement).toBe(document.body)
  })

  it.each([
    ['模态', true],
    ['非模态', false],
  ] as const)('里面的输入框自己取走焦点（autoFocus，“搜索功能”就是这样），%s：关上之后回到打开之前的输入框（DEF-111）', async (_name, mask) => {
    const input = focusedInput('之前')
    const view = render(<SearchHost open={false} mask={mask} />)
    view.rerender(<SearchHost open mask={mask} />)
    await settle()
    expect(document.activeElement).toBe(screen.getByLabelText('里面的输入框'))
    view.rerender(<SearchHost open={false} mask={mask} />)
    await settle()
    expect(document.activeElement).toBe(input)
  })

  it('一放上来就是打开的（SDK 的对话框服务这样用），里面的输入框自己取走焦点：关上之后回到打开之前的输入框（DEF-111）', async () => {
    const input = focusedInput('之前')
    const view = render(<SearchHost open />)
    await settle()
    expect(document.activeElement).toBe(screen.getByLabelText('里面的输入框'))
    view.rerender(<SearchHost open={false} />)
    await settle()
    expect(document.activeElement).toBe(input)
  })

  it('关上再打开：第二次还给第二次打开之前的元素（DEF-111）', async () => {
    focusedInput('第一次')
    const view = render(<SearchHost open={false} />)
    view.rerender(<SearchHost open />)
    await settle()
    view.rerender(<SearchHost open={false} />)
    await settle()
    const second = focusedInput('第二次')
    view.rerender(<SearchHost open />)
    await settle()
    view.rerender(<SearchHost open={false} />)
    await settle()
    expect(document.activeElement).toBe(second)
  })
})
