import DesignZhCN from '@univerjs/design/locale/zh-CN'
import DocsDrawingUIZhCN from '@univerjs/docs-drawing-ui/locale/zh-CN'
import DocsHyperLinkUIZhCN from '@univerjs/docs-hyper-link-ui/locale/zh-CN'
import DocsUIZhCN from '@univerjs/docs-ui/locale/zh-CN'
import DrawingUIZhCN from '@univerjs/drawing-ui/locale/zh-CN'
import FindReplaceZhCN from '@univerjs/find-replace/locale/zh-CN'
import UIZhCN from '@univerjs/ui/locale/zh-CN'
import { describe, expect, it } from 'vitest'
import { DOC_ZH_CN } from './doc-locale.ts'

/** doc@1 里带语言包的包（1.0.1 里 docs、drawing、docs-drawing、docs-hyper-link、docs-find-replace、engine-render 没有语言包） */
const SOURCES = [DesignZhCN, UIZhCN, DocsUIZhCN, DrawingUIZhCN, DocsDrawingUIZhCN, DocsHyperLinkUIZhCN, FindReplaceZhCN]

describe('doc@1 的界面语言', () => {
  it('合并带界面的七个包的中文：SDK 只合并第一层，各包的第一层正好是自己的包名、互不重叠，合并之后一项不丢', () => {
    const keys = SOURCES.flatMap(source => Object.keys(source))
    expect(new Set(keys).size).toBe(keys.length)
    expect(Object.keys(DOC_ZH_CN).sort()).toEqual(['design', 'docs-drawing-ui', 'docs-hyper-link-ui', 'docs-ui', 'drawing-ui', 'find-replace', 'ui'])
    for (const source of SOURCES) {
      // ui 有一处改成只读的说法：见下一条
      for (const [key, value] of Object.entries(source).filter(([key]) => key !== 'ui'))
        expect(DOC_ZH_CN[key], key).toBe(value)
    }
  })

  it('SDK 拒绝操作时的提示（ui.objectPermission.operationDenied，1.0.1 的 ErrorController）改成只读的说法，与表格的只读提示一致；ui 的其他文字不动', () => {
    expect(DOC_ZH_CN.ui).toEqual({
      ...UIZhCN.ui,
      objectPermission: { ...UIZhCN.ui.objectPermission, operationDenied: '这份文档只能查看，不能修改。' },
    })
    expect(UIZhCN.ui.objectPermission.operationDenied).toBe('该内容已受保护，无法执行此操作。')
  })

  it('不带表格与公式的语言（文字文档的分块不带表格的包）', () => {
    expect(Object.keys(DOC_ZH_CN).filter(key => /^(?:sheets?|engine-formula|data-validation)/.test(key))).toEqual([])
  })
})
