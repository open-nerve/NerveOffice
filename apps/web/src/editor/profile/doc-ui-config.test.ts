// 文字文档隐藏的菜单项（M6-P2 S5 spec §4）：清单原样、写明出处、不重复，菜单配置正好隐藏这些。
// 菜单项在 1.0.1 里是否真有这个 id，由 E2E 经探针在运行时核对（spec §9；jsdom 里起不来界面插件）
import { describe, expect, it } from 'vitest'
import { DOC_DRAWING_SUBMENU_PARENTS, DOC_HIDDEN_MENU_ITEMS, DOC_TRANSITIONAL_MENU_ITEMS, DOC_UNSUPPORTED_MENU_ITEMS, docMenuConfig } from './doc-ui-config.ts'

const ids = (items: readonly { id: string }[]): string[] => items.map(item => item.id)

describe('文字文档两种打开方式都隐藏的菜单项', () => {
  it('M0 的 30 项（spikes/m0/src/profiles/ui-config.ts 的 DOC_UNSUPPORTED_MENUS），原样、同样的顺序', () => {
    expect(ids(DOC_UNSUPPORTED_MENU_ITEMS)).toEqual([
      'doc.command.menu-insert-shape',
      'doc.command.menu-insert-shape.below',
      'doc.command.insert-float-shape.rectangle',
      'doc.command.insert-float-shape.ellipse',
      'doc.command.insert-float-shape.rectangle.below',
      'doc.command.insert-float-shape.ellipse.below',
      'drawing.operation.set-drawing-group',
      'drawing.operation.cancel-drawing-group',
      'drawing.operation.set-drawing-arrange-front',
      'drawing.operation.set-drawing-arrange-back',
      'drawing.operation.set-drawing-arrange-forward',
      'drawing.operation.set-drawing-arrange-backward',
      'sheet.operation.set-drawing-align-left',
      'sheet.operation.set-drawing-align-center',
      'sheet.operation.set-drawing-align-right',
      'sheet.operation.set-drawing-align-top',
      'sheet.operation.set-drawing-align-middle',
      'sheet.operation.set-drawing-align-bottom',
      'sheet.operation.set-drawing-align-horizon',
      'sheet.operation.set-drawing-align-vertical',
      'docs.operation.open-page-setting',
      'doc.command.open-header-footer-panel',
      'doc.menu.breaks',
      'docs.operation.insert-column-break',
      'doc.menu.section-break.next-page',
      'doc.menu.section-break.continuous',
      'doc.menu.section-break.next-column',
      'doc.menu.section-break.even-page',
      'doc.menu.section-break.odd-page',
      'sidebar.operation.doc-section-setting-panel',
    ])
  })

  it('1.0.1 的 3 个右键子菜单父项（drawing-ui）：子项都藏起来之后只剩空壳，一并隐藏', () => {
    expect(ids(DOC_DRAWING_SUBMENU_PARENTS)).toEqual(['contextMenu.drawing-group', 'contextMenu.drawing-arrange', 'contextMenu.drawing-align'])
  })
})

describe('文字文档过渡期隐藏的菜单项（每项写明开放的 Phase）', () => {
  it('图片与链接到 M6-P4、表格到 M6-P3；父菜单与它的子项、段落菜单里"在下方插入"的那一项都列出（UR-019：父菜单隐藏之后子项仍搜得到）', () => {
    expect(DOC_TRANSITIONAL_MENU_ITEMS.map(item => [item.id, item.opensIn])).toEqual([
      ['doc.menu.image', 'M6-P4'],
      ['doc.command.insert-float-image', 'M6-P4'],
      ['doc.command.insert-float-image.below', 'M6-P4'],
      ['doc.operation.show-hyper-link-edit-popup', 'M6-P4'],
      ['doc.menu.table', 'M6-P3'],
      ['doc.operation.create-table', 'M6-P3'],
      ['doc.operation.create-table.below', 'M6-P3'],
    ])
  })
})

describe('文字文档的菜单配置', () => {
  it('合起来的清单：每一项写明出处，没有重复', () => {
    expect(ids(DOC_HIDDEN_MENU_ITEMS)).toEqual([...ids(DOC_UNSUPPORTED_MENU_ITEMS), ...ids(DOC_DRAWING_SUBMENU_PARENTS), ...ids(DOC_TRANSITIONAL_MENU_ITEMS)])
    expect(DOC_HIDDEN_MENU_ITEMS.filter(item => item.source.trim() === '')).toEqual([])
    expect(new Set(ids(DOC_HIDDEN_MENU_ITEMS)).size).toBe(DOC_HIDDEN_MENU_ITEMS.length)
  })

  it('正好隐藏清单里的每一项（按菜单项的 id 生效），别的不动', () => {
    expect(docMenuConfig()).toStrictEqual(Object.fromEntries(ids(DOC_HIDDEN_MENU_ITEMS).map(id => [id, { hidden: true }])))
  })
})
