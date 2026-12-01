// 文字文档隐藏的菜单项（M6-P2 S5 spec §4；插件档案 v1 §5.1，00 号计划书 §4.3）。写法同表格的 menu-config.ts：
// 菜单配置是全局的，按菜单项工厂返回的 id 生效（不是 schema 里的键），所以段落菜单里"在下方插入"的那几项（id 带 .below，由模板拼出）单独列出。
// 两种打开方式隐藏的相同：只读时工具栏与右键菜单整体关掉（doc-profile.ts），"搜索功能"面板被只读守卫取消，不另外隐藏。
// 隐藏菜单不会停用命令与快捷键：本期不提供的与过渡期的命令另由入口守卫取消并说明（doc-entry-guards.ts）。
// UR-019 的规避：父菜单隐藏之后子项仍能被"搜索功能"找到，所以子项一并列出。菜单项在 1.0.1 里确有这些 id，由 E2E 经探针在运行时核对（spec §9）。
// 出处是 1.0.1 安装包里 lib/es/index.js 的行号
import type { MenuConfig } from '@univerjs/ui'
import type { HiddenMenuItem } from './menu-config.ts'

/**
 * 本期不提供（M0 的 30 项，spikes/m0/src/profiles/ui-config.ts 的 DOC_UNSUPPORTED_MENUS，原样）：
 * - 形状：写入 SVG 的 data URL，命令由入口守卫取消；
 * - 页面设置：MODERN 版式下是"内容宽度"，并且会改写 documentFlavor；
 * - 页眉页脚、分隔符（分栏符、各类分节符）、分节设置：MODERN 版式下 SDK 自己也隐藏，平台显式隐藏，不依赖 SDK 的判断；
 * - 浮动图片的组合、层级、多图对齐：00 号计划书 §4.3 之外，没有验证
 */
export const DOC_UNSUPPORTED_MENU_ITEMS: readonly HiddenMenuItem[] = [
  { id: 'doc.command.menu-insert-shape', source: 'docs-drawing-ui :1633（插入形状的父菜单）' },
  { id: 'doc.command.menu-insert-shape.below', source: 'docs-drawing-ui :1634（段落菜单"在下方插入"里的形状）' },
  { id: 'doc.command.insert-float-shape.rectangle', source: 'docs-drawing-ui :932（子项：矩形）' },
  { id: 'doc.command.insert-float-shape.ellipse', source: 'docs-drawing-ui :933（子项：椭圆）' },
  { id: 'doc.command.insert-float-shape.rectangle.below', source: 'docs-drawing-ui :1673（段落菜单的矩形，id 由模板拼出）' },
  { id: 'doc.command.insert-float-shape.ellipse.below', source: 'docs-drawing-ui :1683（段落菜单的椭圆，id 由模板拼出）' },
  { id: 'drawing.operation.set-drawing-group', source: 'drawing-ui :156（图片右键：组合）' },
  { id: 'drawing.operation.cancel-drawing-group', source: 'drawing-ui :205（图片右键：取消组合）' },
  { id: 'drawing.operation.set-drawing-arrange-front', source: 'drawing-ui :116（图片右键：置于顶层）' },
  { id: 'drawing.operation.set-drawing-arrange-back', source: 'drawing-ui :130（图片右键：置于底层）' },
  { id: 'drawing.operation.set-drawing-arrange-forward', source: 'drawing-ui :123（图片右键：上移一层）' },
  { id: 'drawing.operation.set-drawing-arrange-backward', source: 'drawing-ui :137（图片右键：下移一层）' },
  { id: 'sheet.operation.set-drawing-align-left', source: 'drawing-ui :36（图片右键：左对齐；表格与文字文档共用的操作，名字带 sheet）' },
  { id: 'sheet.operation.set-drawing-align-center', source: 'drawing-ui :43（图片右键：水平居中）' },
  { id: 'sheet.operation.set-drawing-align-right', source: 'drawing-ui :50（图片右键：右对齐）' },
  { id: 'sheet.operation.set-drawing-align-top', source: 'drawing-ui :57（图片右键：顶部对齐）' },
  { id: 'sheet.operation.set-drawing-align-middle', source: 'drawing-ui :64（图片右键：垂直居中）' },
  { id: 'sheet.operation.set-drawing-align-bottom', source: 'drawing-ui :71（图片右键：底部对齐）' },
  { id: 'sheet.operation.set-drawing-align-horizon', source: 'drawing-ui :78（图片右键：水平分布）' },
  { id: 'sheet.operation.set-drawing-align-vertical', source: 'drawing-ui :85（图片右键：垂直分布）' },
  { id: 'docs.operation.open-page-setting', source: 'docs-ui :16274（页面设置）' },
  { id: 'doc.command.open-header-footer-panel', source: 'docs-ui :14362（页眉页脚）' },
  { id: 'doc.menu.breaks', source: 'docs-ui :17213（分隔符的父菜单）' },
  { id: 'docs.operation.insert-column-break', source: 'docs-ui :15889（子项：分栏符）' },
  { id: 'doc.menu.section-break.next-page', source: 'docs-ui :17214（子项：分节符，下一页）' },
  { id: 'doc.menu.section-break.continuous', source: 'docs-ui :17215（子项：分节符，连续）' },
  { id: 'doc.menu.section-break.next-column', source: 'docs-ui :17216（子项：分节符，下一栏）' },
  { id: 'doc.menu.section-break.even-page', source: 'docs-ui :17217（子项：分节符，偶数页）' },
  { id: 'doc.menu.section-break.odd-page', source: 'docs-ui :17218（子项：分节符，奇数页）' },
  { id: 'sidebar.operation.doc-section-setting-panel', source: 'docs-ui :15873（分节设置的侧栏）' },
]

/**
 * 1.0.1 的 3 个右键子菜单父项（drawing-ui 的 menu/schema.ts，选中图片时的右键菜单）：子项都在上面的清单里，父项只剩空壳，一并隐藏。
 * M0 审计时没有选中图片，没看到它们
 */
export const DOC_DRAWING_SUBMENU_PARENTS: readonly HiddenMenuItem[] = [
  { id: 'contextMenu.drawing-group', source: 'drawing-ui :549（组合的父菜单）' },
  { id: 'contextMenu.drawing-arrange', source: 'drawing-ui :482（层级的父菜单）' },
  { id: 'contextMenu.drawing-align', source: 'drawing-ui :405（对齐与分布的父菜单）' },
]

/** 过渡期隐藏的菜单项：在写明的 Phase 由正式的入口代替，到时从这张表里去掉 */
export interface TransitionalMenuItem extends HiddenMenuItem {
  readonly opensIn: 'M6-P3' | 'M6-P4'
}

export const DOC_TRANSITIONAL_MENU_ITEMS: readonly TransitionalMenuItem[] = [
  { id: 'doc.menu.image', source: 'docs-drawing-ui :1568（插入图片的父菜单）', opensIn: 'M6-P4' },
  { id: 'doc.command.insert-float-image', source: 'docs-drawing-ui :879（子项：插入图片）', opensIn: 'M6-P4' },
  { id: 'doc.command.insert-float-image.below', source: 'docs-drawing-ui :1621（段落菜单的插入图片，id 由模板拼出）', opensIn: 'M6-P4' },
  { id: 'doc.operation.show-hyper-link-edit-popup', source: 'docs-hyper-link-ui :643（插入链接：功能区、浮动工具栏、右键与段落菜单都是这个 id；快捷键 Ctrl/Cmd+K）', opensIn: 'M6-P4' },
  { id: 'doc.menu.table', source: 'docs-ui :17263（插入表格的父菜单）', opensIn: 'M6-P3' },
  { id: 'doc.operation.create-table', source: 'docs-ui :11527（子项：插入表格；段落菜单与空段落菜单里的同 id）', opensIn: 'M6-P3' },
  { id: 'doc.operation.create-table.below', source: 'docs-ui :18482（段落菜单"在下方插入"的表格，id 由模板拼出）', opensIn: 'M6-P3' },
]

/** 两种打开方式都隐藏的全部菜单项 */
export const DOC_HIDDEN_MENU_ITEMS: readonly HiddenMenuItem[] = [...DOC_UNSUPPORTED_MENU_ITEMS, ...DOC_DRAWING_SUBMENU_PARENTS, ...DOC_TRANSITIONAL_MENU_ITEMS]

/** 交给 UniverUIPlugin 的 menu：隐藏清单里的每一项 */
export function docMenuConfig(): MenuConfig {
  return Object.fromEntries(DOC_HIDDEN_MENU_ITEMS.map(item => [item.id, { hidden: true }]))
}
