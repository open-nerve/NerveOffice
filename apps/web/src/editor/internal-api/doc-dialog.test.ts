// 平台自己的对话框与别的对话框共处（doc-dialog.ts，M6-P4 S3 spec §3，审查 A-1）：SDK 真实的对话框服务，界面用一个订阅者代替——与 SDK 画对话框
// 的组件（DialogPart）相同，交来的清单是同一个数组时不重画
import type { Univer } from '@univerjs/core'
import type { IDialogPartMethodOptions } from '@univerjs/ui'
import { DesktopDialogService, IDialogService } from '@univerjs/ui'
import { describe, expect, it } from 'vitest'
import { openDocDialog } from './doc-dialog.ts'

function dialogs() {
  const service = new DesktopDialogService(undefined as never, { registerComponent: () => ({ dispose: () => {} }) } as never)
  const univer = { __getInjector: () => ({ get: (token: unknown) => token === IDialogService ? service : undefined }) } as unknown as Univer
  let drawn: readonly IDialogPartMethodOptions[] = []
  let shown: string[] = []
  service.getDialogs$().subscribe((list) => {
    if (list === drawn)
      return
    drawn = list
    shown = list.filter(item => item.open).map(item => item.id)
  })
  return { service, univer, shown: () => shown, option: (id: string) => drawn.find(item => item.id === id) }
}
const FIND = { id: 'find', mask: false }
const LINK = { id: 'link', title: '插入链接', component: { name: 'form', props: { initialText: '字' } }, width: 400 }

describe('平台自己的对话框', () => {
  it('查找面板开着时，第一次就画得出来；关上它，查找面板还在', () => {
    const f = dialogs()
    f.service.open(FIND)
    const close = openDocDialog(f.univer, LINK)
    expect(f.shown()).toEqual(['find', 'link'])
    close()
    expect(f.shown()).toEqual(['find'])
  })

  it('按 Esc、点 × 由 SDK 的对话框叫 onClose：同样只关这一个', () => {
    const f = dialogs()
    f.service.open(FIND)
    openDocDialog(f.univer, LINK)
    f.option('link')?.onClose?.()
    expect(f.shown()).toEqual(['find'])
  })

  it('标题、宽度与组件照给的；点到外面不关；每次打开都是新的一份表单', () => {
    const f = dialogs()
    openDocDialog(f.univer, LINK)()
    const first = f.option('link')
    expect(first).toMatchObject({ title: { title: '插入链接' }, width: 400, maskClosable: false, children: { label: { name: 'form', props: { initialText: '字' } } } })
    openDocDialog(f.univer, LINK)
    expect(f.shown()).toEqual(['link'])
    const keys = [first, f.option('link')].map(option => (option?.children as { readonly key?: string } | undefined)?.key)
    expect(keys.every(key => typeof key === 'string')).toBe(true)
    expect(keys[0]).not.toBe(keys[1])
  })

  it('依赖的 SDK 行为：已经有别的对话框时，第一次 open 交出同一个数组；它交回的 dispose 清空全部。改了的话这一层可以撤掉', () => {
    const f = dialogs()
    f.service.open(FIND)
    const opened = f.service.open({ id: 'link' })
    expect(f.shown(), '没有重画').toEqual(['find'])
    opened.dispose()
    expect(f.shown(), '查找面板一起没了').toEqual([])
  })
})
