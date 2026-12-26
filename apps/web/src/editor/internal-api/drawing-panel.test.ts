// 收起图片侧栏的“层级”与“位置”（drawing-panel.ts，M6-P4 S4 spec §2.2、S10 spec §4.6）：真实的组件登记，侧栏是照 SDK 写的替身。
// SDK 的侧栏现在是不是这几块，在 E2E 里核对（images.spec.ts“五种环绕”）
import type { FunctionComponent } from 'react'
import { render } from '@testing-library/react'
import { LogLevel, Univer } from '@univerjs/core'
import { ComponentManager } from '@univerjs/ui'
import { createElement, useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { hideDocDrawingPosition, hideDrawingArrange } from './drawing-panel.ts'
import { injectorOf } from './injector.ts'

vi.hoisted(() => {
  // jsdom 没有 Path2D：界面包在模块求值时可能创建它。这里不渲染
  globalThis.Path2D ??= class {} as unknown as typeof Path2D
})

const ARRANGE = 'drawing-ui.arrange'
const DOC_PANEL = 'COMPONENT_DOC_DRAWING_PANEL'
const univers: Univer[] = []

afterEach(() => {
  for (const univer of univers.splice(0))
    univer.dispose()
  vi.restoreAllMocks()
})

function setup() {
  const univer = new Univer({ logLevel: LogLevel.VERBOSE })
  univers.push(univer)
  const injector = injectorOf(univer)
  injector.add([ComponentManager])
  return { univer, components: injector.get(ComponentManager) }
}

describe('收起侧栏的“层级”', () => {
  it('换成什么也不画的，SDK 不提示重名；别的组件不动', () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { univer, components } = setup()
    const arrange = (): string => 'arrange'
    const align = (): string => 'align'
    components.register(ARRANGE, arrange)
    components.register('drawing-ui.align', align)
    hideDrawingArrange(univer)
    const replaced = components.get(ARRANGE) as unknown as (() => unknown) | undefined
    expect(replaced).toBeTypeOf('function')
    expect(replaced?.()).toBeNull()
    expect(components.get('drawing-ui.align')).toBe(align)
    expect(warned).not.toHaveBeenCalled()
  })

  it('SDK 里没有这个名字（升级之后改了名）：抛错', () => {
    expect(() => hideDrawingArrange(setup().univer)).toThrow(ARRANGE)
  })
})

describe('去掉侧栏的“位置”', () => {
  /** 照 SDK 的写：里面有自己的状态；没有选中图片时什么也不画 */
  const Panel: FunctionComponent<{ readonly selected?: boolean }> = ({ selected = true }) => {
    const [name] = useState('univer-text-sm')
    return selected && createElement('div', { className: name }, ...['裁剪', '文字环绕', '位置'].map(text => createElement('p', { key: text }, text)))
  }
  const panelOf = (components: ComponentManager): FunctionComponent<{ readonly selected?: boolean }> => components.get(DOC_PANEL) as never

  it('只留前两块，外层照旧；没有选中图片时照旧什么也不画；SDK 不提示重名', () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { univer, components } = setup()
    components.register(DOC_PANEL, Panel)
    hideDocDrawingPosition(univer)
    const { container, rerender } = render(createElement(panelOf(components)))
    expect(container.innerHTML).toBe('<div class="univer-text-sm"><p>裁剪</p><p>文字环绕</p></div>')
    rerender(createElement(panelOf(components), { selected: false }))
    expect(container.innerHTML).toBe('')
    expect(warned).not.toHaveBeenCalled()
  })

  it('SDK 里没有这个名字（升级之后改了名）：抛错', () => {
    expect(() => hideDocDrawingPosition(setup().univer)).toThrow(DOC_PANEL)
  })
})
