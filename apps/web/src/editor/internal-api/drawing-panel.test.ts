// 收起图片侧栏的“层级”（drawing-panel.ts，M6-P4 S4 spec §2.2）：真实的组件登记
import { LogLevel, Univer } from '@univerjs/core'
import { ComponentManager } from '@univerjs/ui'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { hideDrawingArrange } from './drawing-panel.ts'
import { injectorOf } from './injector.ts'

vi.hoisted(() => {
  // jsdom 没有 Path2D：界面包在模块求值时可能创建它。这里不渲染
  globalThis.Path2D ??= class {} as unknown as typeof Path2D
})

const ARRANGE = 'drawing-ui.arrange'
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
