// doc@1 的界面语言（M6-P2 S3）：只合并 zhCN，按档案里带界面的插件列出（1.0.1 里 docs、drawing、docs-drawing、docs-hyper-link、
// docs-find-replace、engine-render 没有语言包）。SDK 的 mergeLocales 只合并第一层，各包的第一层正好是自己的包名，互不重叠（单元测试核对）。
// 平台对 SDK 文字的覆盖照表格的写法（locale-override.ts 的 overrideLanguagePack，M6-P2 S5 由 locale.ts 挪去共用）。
// 不引用 locale.ts：它连带表格与公式的语言包
import type { ILanguagePack } from '@univerjs/core'
import { mergeLocales } from '@univerjs/core'
import DesignZhCN from '@univerjs/design/locale/zh-CN'
import DocsDrawingUIZhCN from '@univerjs/docs-drawing-ui/locale/zh-CN'
import DocsHyperLinkUIZhCN from '@univerjs/docs-hyper-link-ui/locale/zh-CN'
import DocsUIZhCN from '@univerjs/docs-ui/locale/zh-CN'
import DrawingUIZhCN from '@univerjs/drawing-ui/locale/zh-CN'
import FindReplaceZhCN from '@univerjs/find-replace/locale/zh-CN'
import UIZhCN from '@univerjs/ui/locale/zh-CN'
import { overrideLanguagePack, READ_ONLY_TEXT_PREFIX } from './locale-override.ts'

/** 只读时被拦下的操作的说法（与表格的只读提示一致）：SDK 拒绝时的提示与只读时入口守卫的说明都用它 */
export const DOC_READ_ONLY_MESSAGE = `${READ_ONLY_TEXT_PREFIX}不能修改。`
/** 入口守卫取消本期不提供的功能时的说明（S5 spec §5；doc-entry-guards.ts） */
export const DOC_UNSUPPORTED_MESSAGE = '文字文档暂不支持这项功能。'
/** 表格守卫（doc-table-guards.ts，M6-P3 S4 spec §4.3）取消时的说明：光标或插入位置在表格里时建表格 */
export const DOC_NESTED_TABLE_MESSAGE = '表格里不能再插入表格。'
/** 同上：插入位置（段落菜单设下的，没有时取光标）正好在图片之前（SDK 同样不建，原本什么也不说）。不提光标：段落把手那条路判的是插入位置，光标可以在别处（S9 审查 C Minor-3） */
export const DOC_TABLE_BESIDE_IMAGE_MESSAGE = '紧挨在图片前面的位置不能插入表格。'
/** 同上：图片的锚点挪进表格、单元格里的图片改为内联、把含图片的段落移进单元格 */
export const DOC_IMAGE_IN_TABLE_MESSAGE = '表格里不能放图片。'

/** 插入与编辑链接的对话框与说明（doc-links/，M6-P4 S3 spec §3） */
export const DOC_LINK_TEXTS = {
  insertTitle: '插入链接',
  editTitle: '编辑链接',
  text: '文字',
  textPlaceholder: '不填时显示链接地址',
  address: '链接地址',
  addressPlaceholder: 'https://',
  remove: '去掉链接',
  cancel: '取消',
  confirm: '确定',
  addressMissing: '请输入链接地址。',
  /** 不猜协议（与表格一致）：example.com 不收 */
  addressInvalid: '这个地址不能使用。请写完整的地址，例如 https://example.com 或 mailto:name@example.com。',
  /** 选中的是几个单元格、图片或空段落 */
  nothingSelected: '请先选中文字，或者把光标放到要插入链接的地方。',
  /** 命令没有执行成功：对话框留着，输入不丢 */
  failed: '链接没有写进文档，请关上后重试。',
} as const

/** 粘贴之后的说明（doc-paste/paste-notice.ts，M6-P4 S6 spec §7）：没能照原样带进来的，几句接在一起说 */
export const DOC_PASTE_TEXTS = {
  plain: '内容的结构读不出来，只粘贴了文字。',
  cellTables: '表格里不能再放表格，已换成文字。',
  cellImages: '表格里不能放图片，已去掉图片。',
  images: (count: number): string => `有 ${count} 张图片没有带进来，请在原处复制图片再粘贴，或者用“插入图片”。`,
  nothing: '没有可以粘贴的内容。',
  failed: '没有粘贴进来，请再试一次。',
  /** SDK 排不出来，已经退回去了：再试也一样 */
  undone: '这段内容排不出来，没有粘贴，正文没有变。',
  moved: '上传图片期间正文或光标变了，没有粘贴，请再粘贴一次。',
} as const

/**
 * SDK 拒绝操作时的提示改成只读的说法（M6-P2 S5 spec §3 第 7 条）。1.0.1 起，整份文档设为只读之后（read-only/doc-read-only.ts），
 * docs 的 DocPermissionController 在执行前拒绝编辑类命令，经 ErrorService 报出；ui 的 ErrorController 弹出这条提示，同一目标
 * 3 秒内只弹一次。原文"该内容已受保护，无法执行此操作。"是给保护写的；平台不配置 objectPermissionTypes、不用 SDK 的保护，
 * 能编辑时权限点都允许，所以它只在只读时出现。说法与表格的只读提示一致（locale.ts 的 READ_ONLY_PERMISSION_TEXTS）
 */
export const DOC_READ_ONLY_TEXTS: ILanguagePack = {
  ui: { objectPermission: { operationDenied: DOC_READ_ONLY_MESSAGE } },
}

export const DOC_ZH_CN: ILanguagePack = overrideLanguagePack(mergeLocales(
  DesignZhCN,
  UIZhCN,
  DocsUIZhCN,
  DrawingUIZhCN,
  DocsDrawingUIZhCN,
  DocsHyperLinkUIZhCN,
  FindReplaceZhCN,
), DOC_READ_ONLY_TEXTS)
