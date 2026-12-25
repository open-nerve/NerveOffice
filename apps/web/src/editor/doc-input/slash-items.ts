// `/` 菜单的项（M6-P3 S3 spec §4.1，P3 设计 §3.5）：一张静态表，只列已启用的能力。名称照 SDK 的简体中文（工具栏与 SDK 的段落菜单用的
// 同一套说法）；执行经 Facade 按命令的 id（slash-input.ts），入口守卫与只读防火墙照常看得到。单元测试核对命令都不在档案的隐藏与守卫清单里，
// 命令在运行时存在由 E2E 逐项执行核对。水平分割线的存取由 S6 核对。
// 表格（M6-P3 S4 spec §4.4）：经对话框选行列，同功能区（SDK 的说法 docs-ui.toolbar.table.insert）；菜单只在表格之外的空段落里打开，不会碰到嵌套
// 图片（M6-P4 S4 spec §3）：选文件，插进这个空段落；离线时由平台的流程说明（表是静态的，不能灰掉）

/** 菜单里的一项 */
export interface SlashItem {
  /** 显示的名称 */
  readonly label: string
  /** 选中时执行的命令 */
  readonly command: string
}

export const SLASH_ITEMS: readonly SlashItem[] = [
  { label: '标题1', command: 'doc.command.h1-heading' },
  { label: '标题2', command: 'doc.command.h2-heading' },
  { label: '标题3', command: 'doc.command.h3-heading' },
  { label: '标题4', command: 'doc.command.h4-heading' },
  { label: '标题5', command: 'doc.command.h5-heading' },
  { label: '有序列表', command: 'doc.command.order-list' },
  { label: '无序列表', command: 'doc.command.bullet-list' },
  { label: '任务列表', command: 'doc.command.check-list' },
  { label: '水平分割线', command: 'doc.command.horizontal-line' },
  { label: '插入表格', command: 'doc.operation.create-table' },
  { label: '插入图片', command: 'doc.command.insert-float-image' },
]
