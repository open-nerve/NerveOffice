// `/` 菜单的项（slash-items.ts，M6-P3 S3 spec §4.1）：静态表的约束。命令在运行时存在由 E2E 逐项执行核对（jsdom 里没有 docs-ui 的界面插件）
import { describe, expect, it } from 'vitest'
import { DOC_TRANSITIONAL_COMMANDS, DOC_UNSUPPORTED_COMMANDS } from '../profile/doc-entry-guards.ts'
import { DOC_HIDDEN_MENU_ITEMS } from '../profile/doc-ui-config.ts'
import { SLASH_ITEMS } from './slash-items.ts'

describe('`/` 菜单的项（S3 spec §4.1）', () => {
  it('同 spec 的表：名称照 SDK 的简体中文，按这个先后', () => {
    expect(SLASH_ITEMS.map(item => [item.label, item.command])).toEqual([
      ['标题1', 'doc.command.h1-heading'],
      ['标题2', 'doc.command.h2-heading'],
      ['标题3', 'doc.command.h3-heading'],
      ['标题4', 'doc.command.h4-heading'],
      ['标题5', 'doc.command.h5-heading'],
      ['有序列表', 'doc.command.order-list'],
      ['无序列表', 'doc.command.bullet-list'],
      ['任务列表', 'doc.command.check-list'],
      ['水平分割线', 'doc.command.horizontal-line'],
      ['插入表格', 'doc.operation.create-table'],
    ])
  })

  it('只列已启用的能力：命令都不在档案的隐藏清单与守卫清单里', () => {
    const disabled = new Set([...DOC_HIDDEN_MENU_ITEMS, ...DOC_UNSUPPORTED_COMMANDS, ...DOC_TRANSITIONAL_COMMANDS].map(item => item.id))
    expect(SLASH_ITEMS.filter(item => disabled.has(item.command))).toEqual([])
  })

  it('名称与命令都不重复', () => {
    expect(new Set(SLASH_ITEMS.map(item => item.label)).size).toBe(SLASH_ITEMS.length)
    expect(new Set(SLASH_ITEMS.map(item => item.command)).size).toBe(SLASH_ITEMS.length)
  })
})
