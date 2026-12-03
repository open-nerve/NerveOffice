// 文档类型的图标（M6-P2 S7）：列表行与搜索结果按类型取表；没见过的类型用不带标记的文件图标。装饰性的，读屏不念（类型另有文字）
import type { ResponseDocumentType } from '@nerve-office/contracts'
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { DocumentTypeIcon } from './document-type-icon.tsx'

describe('DocumentTypeIcon', () => {
  it.each([
    ['sheet', 'lucide-file-spreadsheet'],
    ['doc', 'lucide-file-text'],
    ['unknown', 'lucide-file'],
  ] as const)('%s：%s，装饰性（aria-hidden），尺寸与颜色同原来列表里的表格图标', (type: ResponseDocumentType, iconClass) => {
    const { container } = render(<DocumentTypeIcon type={type} />)
    const icons = container.querySelectorAll('svg')
    expect(icons).toHaveLength(1)
    expect(icons[0]).toHaveClass('lucide', iconClass, 'size-5', 'shrink-0', 'text-muted-foreground')
    expect(icons[0]).toHaveAttribute('aria-hidden', 'true')
  })
})
