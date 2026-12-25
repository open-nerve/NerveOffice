// 正文只留文字与分段的一份（plain-text.ts）
import type { IDocumentBody } from '@univerjs/core'
import { describe, expect, it } from 'vitest'
import { plainTextBody } from './plain-text.ts'

describe('粘贴的正文换成纯文本（纯函数）', () => {
  it('留下文字与分段：段落只带原来的 id（SDK 粘贴时另行分配），不带样式与编号，文字不带格式', () => {
    const body: IDocumentBody = {
      dataStream: '标题\r正文加粗\r',
      paragraphs: [
        { startIndex: 2, paragraphId: 'para_a', paragraphStyle: { namedStyleType: 2, horizontalAlign: 2 } },
        { startIndex: 7, paragraphId: 'para_b', bullet: { listId: 'list-1', listType: 'BULLET_LIST', nestingLevel: 0 } },
      ],
      textRuns: [{ st: 3, ed: 7, ts: { bl: 1 } }],
    }
    expect(plainTextBody(body)).toStrictEqual({ dataStream: '标题\r正文加粗\r', paragraphs: [{ startIndex: 2, paragraphId: 'para_a' }, { startIndex: 7, paragraphId: 'para_b' }] })
  })

  it('去掉链接（文字留下）与图片（连同它占的字符）', () => {
    const body: IDocumentBody = {
      dataStream: '见\b这里\r',
      paragraphs: [{ startIndex: 4, paragraphId: 'para_a' }],
      customRanges: [{ rangeId: 'link-1', rangeType: 0, startIndex: 2, endIndex: 3, properties: { url: 'https://third.example/x' } }],
      customBlocks: [{ startIndex: 1, blockId: 'image-1' }],
    }
    expect(plainTextBody(body)).toStrictEqual({ dataStream: '见这里\r', paragraphs: [{ startIndex: 3, paragraphId: 'para_a' }] })
  })

  it('去掉表格的结构，单元格里的段落照样分段', () => {
    const body: IDocumentBody = {
      dataStream: '\x1A\x1B\x1C甲\r\x1D\x1C乙\r\x1D\x0E\x0F丙\r',
      paragraphs: [{ startIndex: 4, paragraphId: 'para_a' }, { startIndex: 8, paragraphId: 'para_b' }, { startIndex: 13, paragraphId: 'para_c' }],
      tables: [{ startIndex: 0, endIndex: 11, tableId: 'table-1' }],
    }
    expect(plainTextBody(body)).toStrictEqual({ dataStream: '甲\r乙\r丙\r', paragraphs: [{ startIndex: 1, paragraphId: 'para_a' }, { startIndex: 3, paragraphId: 'para_b' }, { startIndex: 5, paragraphId: 'para_c' }] })
  })

  it('去掉分节、分栏、分页、区间与块的标记以及别的控制字符；制表符留下', () => {
    const body: IDocumentBody = {
      dataStream: 'a\tb\x1Fc\x1E\x10d\x11\ve\ff\x12\x13g\x14\x15\x00\r\n',
      paragraphs: [{ startIndex: 19, paragraphId: 'para_a' }],
      sectionBreaks: [{ startIndex: 20, sectionId: 'section-1' }],
    }
    expect(plainTextBody(body)).toStrictEqual({ dataStream: 'a\tbcdefg\r', paragraphs: [{ startIndex: 8, paragraphId: 'para_a' }] })
  })

  it('位置按 UTF-16 计（与 SDK 相同）：四字节的字符算两个', () => {
    expect(plainTextBody({ dataStream: '中😀\r', paragraphs: [{ startIndex: 3, paragraphId: 'para_a' }] })).toStrictEqual({ dataStream: '中😀\r', paragraphs: [{ startIndex: 3, paragraphId: 'para_a' }] })
    // 原来的位置同样按 UTF-16 认：前面有四字节的字符时，段落项仍对得上
    expect(plainTextBody({ dataStream: '😀\b\r', paragraphs: [{ startIndex: 3, paragraphId: 'para_a' }] })).toStrictEqual({ dataStream: '😀\r', paragraphs: [{ startIndex: 2, paragraphId: 'para_a' }] })
  })

  it('不以段落结尾的片段照原样留下（插进光标所在的段落），没有段落', () => {
    expect(plainTextBody({ dataStream: '一句话', textRuns: [{ st: 0, ed: 3, ts: { it: 1 } }] })).toStrictEqual({ dataStream: '一句话', paragraphs: [] })
  })

  it('不改传入的正文', () => {
    const body: IDocumentBody = { dataStream: 'x\by\r', paragraphs: [{ startIndex: 3, paragraphId: 'para_a' }], customBlocks: [{ startIndex: 1, blockId: 'image-1' }] }
    const before = structuredClone(body)
    plainTextBody(body)
    expect(body).toStrictEqual(before)
  })
})
