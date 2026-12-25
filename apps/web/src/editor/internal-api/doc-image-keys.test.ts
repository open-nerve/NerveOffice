// 选中图片之后的按键（doc-image-keys.ts，M6-P4 S4 spec §6）：真实的命令服务与上下文服务，快捷键服务记下登记，渲染单元是替身。
// 键怎样派发由 SDK 的快捷键服务做，在浏览器里核对（E2E images.spec.ts）
import type { IShortcutItem } from '@univerjs/ui'
import { FOCUSING_COMMON_DRAWINGS, FOCUSING_DOC, FOCUSING_UNIVER_EDITOR, ICommandService, IContextService, Univer } from '@univerjs/core'
import { IRenderManagerService } from '@univerjs/engine-render'
import { IShortcutService, KeyCode } from '@univerjs/ui'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { installDocImageKeys, LEAVE_DOC_IMAGE } from './doc-image-keys.ts'
import { injectorOf } from './injector.ts'

vi.hoisted(() => {
  // jsdom 没有 Path2D：界面包在模块求值时可能创建它。这里不渲染
  globalThis.Path2D ??= class {} as unknown as typeof Path2D
})

const UNIT = 'doc-1'
const univers: Univer[] = []

afterEach(() => {
  for (const univer of univers.splice(0))
    univer.dispose()
})

function setup(rendered = true) {
  const univer = new Univer()
  univers.push(univer)
  const injector = injectorOf(univer)
  const shortcuts = new Set<IShortcutItem>()
  injector.add([IShortcutService, { useValue: { registerShortcut: (item: IShortcutItem) => {
    shortcuts.add(item)
    return { dispose: () => shortcuts.delete(item) }
  } } as never }])
  const steps: string[] = []
  const clearSelectedObjects = vi.fn(() => {
    steps.push('取消选中')
  })
  const unit = { scene: { getTransformerByCreate: () => ({ clearSelectedObjects }) } }
  injector.add([IRenderManagerService, { useValue: { getRenderUnitById: (unitId: string) => rendered && unitId === UNIT ? unit : null } as never }])
  const installed = installDocImageKeys(univer, UNIT, () => steps.push('放光标'))
  return { installed, shortcuts, steps, clearSelectedObjects, commands: injector.get(ICommandService), context: injector.get(IContextService) }
}

describe('选中图片之后的按键', () => {
  it('删除补上另一个键：SDK 在 macOS 上只认 Backspace、别处只认 Delete，这里反过来；命令是 SDK 自己的', () => {
    const remove = [...setup().shortcuts].find(item => item.id === 'doc.command.delete-drawing')
    expect(remove).toMatchObject({ binding: KeyCode.BACKSPACE, mac: KeyCode.DELETE })
  })

  it('只在选中了图片、焦点在文字文档的编辑器里时生效', () => {
    const { shortcuts, context } = setup()
    expect(shortcuts.size).toBe(2)
    const active = (): boolean[] => [...shortcuts].map(item => item.preconditions?.(context) ?? true)
    expect(active()).toEqual([false, false])
    for (const key of [FOCUSING_DOC, FOCUSING_UNIVER_EDITOR, FOCUSING_COMMON_DRAWINGS])
      context.setContextValue(key, true)
    expect(active()).toEqual([true, true])
    for (const key of [FOCUSING_DOC, FOCUSING_UNIVER_EDITOR, FOCUSING_COMMON_DRAWINGS]) {
      context.setContextValue(key, false)
      expect(active(), key).toEqual([false, false])
      context.setContextValue(key, true)
    }
  })

  it('Esc：先取消选中，再由调用方放光标；渲染单元不在时也不抛错', () => {
    const { shortcuts, commands, steps } = setup()
    expect([...shortcuts].find(item => item.id === LEAVE_DOC_IMAGE)).toMatchObject({ binding: KeyCode.ESC })
    expect(commands.syncExecuteCommand(LEAVE_DOC_IMAGE)).toBe(true)
    expect(steps).toEqual(['取消选中', '放光标'])
    const bare = setup(false)
    expect(bare.commands.syncExecuteCommand(LEAVE_DOC_IMAGE)).toBe(true)
    expect(bare.steps).toEqual(['放光标'])
  })

  it('撤掉之后：快捷键与命令都没有了', () => {
    const { installed, shortcuts, commands } = setup()
    installed.dispose()
    expect(shortcuts.size).toBe(0)
    expect(commands.hasCommand(LEAVE_DOC_IMAGE)).toBe(false)
  })
})
