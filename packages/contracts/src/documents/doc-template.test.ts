import { describe, expect, it } from 'vitest'
import { DOC_MODERN_FLAVOR, docSectionBreaksAllowed } from './doc-sections.ts'
import { DOC_TEMPLATE, DOC_TEMPLATE_UNIT_ID, docTemplateSnapshotFor } from './doc-template.ts'
import { isDeepEmpty } from './profile-resources.ts'

const TEMPLATE_JSON = JSON.stringify(DOC_TEMPLATE)

/** 按宽松的形状读模板：模板由更新脚本生成（as const），各次生成的键可能不同，这里只认下面用到的几项 */
interface LooseTemplate {
  readonly locale?: string
  readonly body: {
    readonly dataStream: string
    readonly paragraphs: readonly { readonly startIndex: number }[]
    readonly sectionBreaks?: readonly { readonly startIndex: number }[]
  }
  readonly documentStyle: { readonly documentFlavor?: number }
  readonly headers?: unknown
  readonly footers?: unknown
}

describe('文字文档的模板快照（M6-P2 设计 §3.5）', () => {
  it('JSON 往返逐字节不变：服务端解析、换 id、再序列化，不会改动别的字节', () => {
    expect(JSON.stringify(JSON.parse(TEMPLATE_JSON))).toBe(TEMPLATE_JSON)
  })

  it('实例化只换顶层的 id，键的顺序不变', () => {
    const unitId = '0199a2c4-1f2e-4a3b-8c4d-5e6f7a8b9c0d'
    const snapshot = docTemplateSnapshotFor(unitId)
    expect(snapshot).toBe(TEMPLATE_JSON.replace(`{"id":"${DOC_TEMPLATE_UNIT_ID}",`, `{"id":"${unitId}",`))
    expect(snapshot.startsWith(`{"id":"${unitId}",`)).toBe(true)
    expect(Object.keys(JSON.parse(snapshot) as object)).toEqual(Object.keys(DOC_TEMPLATE))
  })

  it('空白的文字文档：正文只有一个空段落、文末一个分节符；版式 MODERN、没有页眉页脚（服务端 doc@1 的版式、页眉页脚与分节规则都放行）；语言 zhCN（同表格的模板）', () => {
    const template = JSON.parse(TEMPLATE_JSON) as LooseTemplate
    expect(template.locale).toBe('zhCN')
    expect(template.body.dataStream).toBe('\r\n')
    expect(template.body.paragraphs.map(paragraph => paragraph.startIndex)).toEqual([0])
    expect((template.body.sectionBreaks ?? []).map(sectionBreak => sectionBreak.startIndex)).toEqual([1])
    expect(docSectionBreaksAllowed(template.body)).toBe(true)
    expect(template.documentStyle.documentFlavor).toBe(DOC_MODERN_FLAVOR)
    expect(isDeepEmpty(template.headers) && isDeepEmpty(template.footers)).toBe(true)
  })
})
