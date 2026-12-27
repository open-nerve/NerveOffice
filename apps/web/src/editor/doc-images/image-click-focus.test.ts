// 焦点不在正文时点图片（image-click-focus.ts，M6-P4 S4 spec §6.2）：按下画布的那一刻、SDK 收到之前，先把键盘焦点放回正文。
// 真实的 SDK 与图片在 E2E（images.spec.ts 的“第一次点图片就选中它”）
import { afterEach, describe, expect, it, vi } from 'vitest'
import { focusDocBeforeClick } from './image-click-focus.ts'

const UNIT = 'doc-1'
const cleanups: (() => void)[] = []

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse())
    cleanup()
})

/** 编辑器的容器：画布、功能区的按钮与这份文档的隐藏输入框；steps 记下先后 */
function setUp() {
  const container = document.createElement('div')
  const canvas = document.createElement('canvas')
  const button = document.createElement('button')
  const input = document.createElement('div')
  input.id = `__editor_${UNIT}`
  input.dataset.uComp = 'editor'
  input.tabIndex = -1
  container.append(canvas, button, input)
  document.body.append(container)
  const steps: string[] = []
  canvas.addEventListener('pointerdown', () => steps.push('SDK 收到'))
  const focus = vi.fn(() => {
    steps.push('放回焦点')
    input.focus()
  })
  const stop = focusDocBeforeClick({ unitId: UNIT, container, focus })
  cleanups.push(() => container.remove(), stop)
  const press = (target: HTMLElement): void => {
    target.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
  }
  return { canvas, button, input, steps, focus, stop, press }
}

describe('焦点不在正文时按下画布', () => {
  it('焦点在功能区或页面空白处：先放回焦点，SDK 才收到按下', () => {
    const { canvas, button, steps, press } = setUp()
    button.focus()
    press(canvas)
    expect(steps).toEqual(['放回焦点', 'SDK 收到'])
  })

  it('焦点已经在这份文档的隐藏输入框里（可能正在组字）：不动它', () => {
    const { canvas, input, focus, press } = setUp()
    input.focus()
    press(canvas)
    expect(focus).not.toHaveBeenCalled()
  })

  it('按下的不是画布（功能区、菜单、对话框）：不动焦点；撤掉之后也不动', () => {
    const { canvas, button, focus, stop, press } = setUp()
    press(button)
    expect(focus).not.toHaveBeenCalled()
    stop()
    press(canvas)
    expect(focus).not.toHaveBeenCalled()
  })
})
