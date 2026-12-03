// 文字文档正文里删去一段（doc-body.ts，M6-P2 S6 spec §3）：core 的 updateAttributeByDelete，SDK 删字用的同一个函数。
// 这里钉住加载时规范依赖它的几件事：删去的字符随之去掉，落在删去范围里的条目一并去掉，之后的各类下标前移
import type { IDocumentBody } from '@univerjs/core'
import { describe, expect, it } from 'vitest'
import { deleteFromDocBody } from './doc-body.ts'

/** “甲\r\n乙\r\n”：第一段之后一个多余的分节符（下标 2），文末一个（下标 5）；乙带一段样式、一个装饰与一个区间 */
function body(): IDocumentBody {
  return {
    dataStream: '甲\r\n乙\r\n',
    textRuns: [{ st: 3, ed: 4, ts: { bl: 1 } }],
    paragraphs: [{ startIndex: 1, paragraphId: 'p1' }, { startIndex: 4, paragraphId: 'p2' }],
    sectionBreaks: [{ startIndex: 2, sectionId: 's1' }, { startIndex: 5, sectionId: 's2' }],
    customDecorations: [{ id: 'd1', startIndex: 3, endIndex: 3, type: 0 }],
    customRanges: [{ rangeId: 'r1', rangeType: 0, startIndex: 3, endIndex: 3 }],
  }
}

describe('文字文档正文里删去一段（SDK 的 updateAttributeByDelete）', () => {
  it('删去多余的分节符：字符与它的条目去掉，之后的段落、文字样式、装饰、区间与分节符前移一位，之前的不动', () => {
    const target = body()
    deleteFromDocBody(target, 2, 1)
    expect(target.dataStream).toBe('甲\r乙\r\n')
    expect(target.sectionBreaks).toEqual([{ startIndex: 4, sectionId: 's2' }])
    expect(target.paragraphs).toEqual([{ startIndex: 1, paragraphId: 'p1' }, { startIndex: 3, paragraphId: 'p2' }])
    expect(target.textRuns).toEqual([{ st: 2, ed: 3, ts: { bl: 1 } }])
    expect(target.customDecorations).toEqual([{ id: 'd1', startIndex: 2, endIndex: 2, type: 0 }])
    expect(target.customRanges).toEqual([{ rangeId: 'r1', rangeType: 0, startIndex: 2, endIndex: 2 }])
  })

  it('就地改写交进来的正文（调用方先拷贝）', () => {
    const target = body()
    const same = target
    deleteFromDocBody(target, 2, 1)
    expect(same.dataStream).toBe('甲\r乙\r\n')
  })
})
