// doc@1 的界面语言（M6-P2 S3）：只合并 zhCN，按档案里带界面的插件列出（1.0.1 里 docs、drawing、docs-drawing、docs-hyper-link、
// docs-find-replace、engine-render 没有语言包）。SDK 的 mergeLocales 只合并第一层，各包的第一层正好是自己的包名，互不重叠（单元测试核对）。
// 平台对 SDK 文字的覆盖照表格的写法（locale.ts 的 overrideLanguagePack）；文字文档目前没有要覆盖的，只读的说法随只读守卫（S5）再看。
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

export const DOC_ZH_CN: ILanguagePack = mergeLocales(
  DesignZhCN,
  UIZhCN,
  DocsUIZhCN,
  DrawingUIZhCN,
  DocsDrawingUIZhCN,
  DocsHyperLinkUIZhCN,
  FindReplaceZhCN,
)
