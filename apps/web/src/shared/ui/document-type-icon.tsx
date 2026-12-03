// 文档类型的图标（M6-P2 S7）：空间的文档列表、"与我共享"（同一个列表行）与搜索结果按类型取表。
// 按路径引用，不经 shared/ui 的桶文件：桶文件也被编辑器页引用，经它转出会进到几个入口共用的块
import type { ResponseDocumentType } from '@nerve-office/contracts'
import type { LucideIcon } from 'lucide-react'
import { File as FileIcon, FileSpreadsheet, FileText } from 'lucide-react'

/** 响应里没见过的类型（unknown，以后的版本加的）用不带标记的文件图标 */
const ICONS: Readonly<Record<ResponseDocumentType, LucideIcon>> = {
  sheet: FileSpreadsheet,
  doc: FileText,
  unknown: FileIcon,
}

/** 装饰性的（aria-hidden，同原来的表格图标），读屏不念：空间的文档列表与搜索结果在标题下面一行另写类型 */
export function DocumentTypeIcon({ type }: { readonly type: ResponseDocumentType }) {
  const Icon = ICONS[type]
  return <Icon className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
}
