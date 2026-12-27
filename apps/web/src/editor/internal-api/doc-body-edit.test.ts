// 正文的一次变更：执行之前看出执行之后的 dataStream，再把段落结尾接进同一次变更（doc-body-edit.ts，M6-P4 S2 spec §3）。
// 变更用 core 真实的 TextX、JSONX 与删选区的函数拼，结果与真实的 JSONX.apply、invertWithDoc 逐项核对
import type { IDocumentBody, IDocumentData, JSONXActions } from '@univerjs/core'
import { BuildTextUtils, JSONX, TextX, TextXActionType } from '@univerjs/core'
import { describe, expect, it } from 'vitest'
import { previewDocBodyEdit, withDocParagraphs } from './doc-body-edit.ts'

const { RETAIN, INSERT, DELETE } = TextXActionType

/** “甲乙丙\r丁\r戊己\r\n”：三段，各有自己的样式 */
function snapshot(): IDocumentData {
  return {
    id: 'doc-1',
    documentStyle: {},
    drawings: {},
    drawingsOrder: [],
    body: {
      dataStream: '甲乙丙\r丁\r戊己\r\n',
      paragraphs: [
        { startIndex: 3, paragraphId: 'p1', paragraphStyle: { namedStyleType: 4 } },
        { startIndex: 5, paragraphId: 'p2' },
        { startIndex: 8, paragraphId: 'p3', paragraphStyle: { horizontalAlign: 2 } },
      ],
      sectionBreaks: [{ startIndex: 9, sectionId: 's1' }],
      textRuns: [{ st: 0, ed: 2, ts: { bl: 1 } }],
    },
  }
}

/** 一次只改正文的变更 */
function edit(actions: Parameters<TextX['push']>): JSONXActions {
  const textX = new TextX()
  textX.push(...actions)
  return JSONX.getInstance().editOp(textX.serialize(), ['body'])
}

function applied(data: IDocumentData, actions: JSONXActions): IDocumentData {
  return JSONX.apply(structuredClone(data), actions) as unknown as IDocumentData
}

function bodyAfter(actions: JSONXActions): IDocumentBody {
  const body = applied(snapshot(), actions).body
  if (body === undefined)
    throw new Error('没有正文')
  return body
}

const BEFORE = '甲乙丙\r丁\r戊己\r\n'

describe('执行之前看出执行之后的 dataStream', () => {
  it.each<readonly [string, JSONXActions]>([
    ['插入', edit([{ t: RETAIN, len: 1 }, { t: INSERT, len: 2, body: { dataStream: '新字' } }])],
    ['删除', edit([{ t: RETAIN, len: 2 }, { t: DELETE, len: 3 }])],
    ['换掉一段', edit([{ t: RETAIN, len: 1 }, { t: DELETE, len: 4 }, { t: INSERT, len: 1, body: { dataStream: 'x' } }])],
    ['只改样式', edit([{ t: RETAIN, len: 3, body: { dataStream: '', textRuns: [{ st: 0, ed: 3, ts: { it: 1 } }] } }])],
  ])('%s：与真正执行的结果相同', (_, actions) => {
    expect(previewDocBodyEdit(BEFORE, actions)?.dataStream).toBe(bodyAfter(actions).dataStream)
  })

  it('同一次变更里还改了别的（插入图片：正文与图片数据）', () => {
    const jsonX = JSONX.getInstance()
    const actions = JSONX.compose(
      JSONX.compose(edit([{ t: RETAIN, len: 1 }, { t: INSERT, len: 1, body: { dataStream: '\b', customBlocks: [{ startIndex: 0, blockId: 'img' }] } }]), jsonX.insertOp(['drawings', 'img'], { drawingId: 'img' })),
      jsonX.insertOp(['drawingsOrder', 0], 'img'),
    )
    expect(previewDocBodyEdit(BEFORE, actions)?.dataStream).toBe('甲\b乙丙\r丁\r戊己\r\n')
    expect(bodyAfter(actions).dataStream).toBe('甲\b乙丙\r丁\r戊己\r\n')
  })

  it.each<readonly [string, unknown]>([
    ['空的变更', []],
    ['null', null],
    ['不是数组', { actions: [] }],
    ['只改了文档样式', JSONX.getInstance().replaceOp(['documentStyle', 'marginTop'], 1, 2)],
    ['改的是页眉', JSONX.getInstance().editOp([{ t: RETAIN, len: 1 }], ['headers', 'h1', 'body'])],
  ])('没有动正文的文字：undefined（%s）', (_, actions) => {
    expect(previewDocBodyEdit(BEFORE, actions)).toBeUndefined()
  })

  it('随机的变更：预览都与真正执行的结果相同', () => {
    let seed = 7
    const random = (max: number): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed % max
    }
    for (let round = 0; round < 300; round += 1) {
      const actions: Parameters<TextX['push']> = []
      let left = BEFORE.length - 1
      while (left > 0 && actions.length < 6) {
        const len = 1 + random(left)
        const kind = random(3)
        if (kind === 0)
          actions.push({ t: INSERT, len: 2, body: { dataStream: `${round % 10}\r`, paragraphs: [{ startIndex: 1, paragraphId: `n${round}-${actions.length}` }] } })
        else
          actions.push(kind === 1 ? { t: RETAIN, len } : { t: DELETE, len })
        if (kind !== 0)
          left -= len
      }
      const op = edit(actions)
      const preview = previewDocBodyEdit(BEFORE, op)
      expect(preview?.dataStream ?? BEFORE, JSON.stringify(actions)).toBe(bodyAfter(op).dataStream)
    }
  })
})

describe('结果里的一个字原来属于哪一段', () => {
  const styleAt = (actions: JSONXActions, index: number): string | undefined => {
    const offset = previewDocBodyEdit(BEFORE, actions)?.paragraphOffsetOf(index) ?? -1
    return snapshot().body?.paragraphs?.find(paragraph => paragraph.startIndex >= offset)?.paragraphId
  }

  it('留下来的字：原来所在的那一段', () => {
    // 甲乙｜己\r\n：删去“丙\r丁\r戊”
    const actions = edit([{ t: RETAIN, len: 2 }, { t: DELETE, len: 5 }])
    expect(styleAt(actions, 1)).toBe('p1')
    expect(styleAt(actions, 2)).toBe('p3')
  })

  it('插入的字：接在留下来的字后面，算那一段的', () => {
    // 甲x己\r\n：“乙”到“戊”换成 x；删在前、插在后，SDK 两种先后都有
    const deleteFirst = edit([{ t: RETAIN, len: 1 }, { t: DELETE, len: 6 }, { t: INSERT, len: 1, body: { dataStream: 'x' } }])
    const insertFirst = edit([{ t: RETAIN, len: 1 }, { t: INSERT, len: 1, body: { dataStream: 'x' } }, { t: DELETE, len: 6 }])
    expect(styleAt(deleteFirst, 1)).toBe('p1')
    expect(styleAt(insertFirst, 1)).toBe('p1')
  })

  it('整段换成新的字：算被换掉的那一段的，不算上一段的', () => {
    // 甲乙丙\rx戊己\r\n：第二段连段落结尾换成 x
    const actions = edit([{ t: RETAIN, len: 4 }, { t: DELETE, len: 2 }, { t: INSERT, len: 1, body: { dataStream: 'x' } }])
    expect(styleAt(actions, 4)).toBe('p2')
  })

  it('正文开头插入的字：第一段的', () => {
    const actions = edit([{ t: INSERT, len: 1, body: { dataStream: 'x' } }])
    expect(styleAt(actions, 0)).toBe('p1')
  })
})

describe('把段落结尾接进同一次变更', () => {
  it('在结果的位置上补段落，带上给的样式；偏移随之换算：补的位置上的光标留在新的段落结尾之前', () => {
    // 删去“\r丁\r”：甲乙丙戊己\r\n，在“丙”后面补一个段落结尾，“己”后面再补一个
    const actions = edit([{ t: RETAIN, len: 3 }, { t: DELETE, len: 3 }])
    const repaired = withDocParagraphs(actions, [{ at: 3, like: { paragraphStyle: { namedStyleType: 4 } } }, { at: 5 }], ['p1', 'p2', 'p3'])
    const body = bodyAfter(repaired.actions)
    expect(body.dataStream).toBe('甲乙丙\r戊己\r\r\n')
    const paragraphId: unknown = expect.stringMatching(/^para_[\w-]{12}$/)
    expect(body.paragraphs).toEqual([
      { startIndex: 3, paragraphId, paragraphStyle: { namedStyleType: 4 } },
      { startIndex: 6, paragraphId },
      { startIndex: 7, paragraphId: 'p3', paragraphStyle: { horizontalAlign: 2 } },
    ])
    expect(body.sectionBreaks).toEqual([{ startIndex: 8, sectionId: 's1' }])
    expect([0, 2, 3, 4, 5, 6].map(repaired.shift)).toEqual([0, 2, 3, 5, 6, 8])
  })

  it('沿用一段的样式与列表：拷贝一份，标题换一个新的 headingId，原来的对象不动', () => {
    const like = { paragraphStyle: { namedStyleType: 4, headingId: 'h-old' }, bullet: { listType: 'BULLET_LIST', listId: 'list-1', nestingLevel: 1 } }
    const repaired = withDocParagraphs(edit([{ t: DELETE, len: 1 }]), [{ at: 0, like }], [])
    const added = bodyAfter(repaired.actions).paragraphs?.[0]
    expect(added).toMatchObject({ startIndex: 0, paragraphStyle: { namedStyleType: 4 }, bullet: like.bullet })
    expect(added?.paragraphStyle?.headingId).toMatch(/^[\w-]{6}$/)
    expect(added?.paragraphStyle?.headingId).not.toBe('h-old')
    expect(like.paragraphStyle.headingId).toBe('h-old')
  })

  it('按真实的撤销还原：文字、段落、文字样式都回到原样', () => {
    const before = snapshot()
    const body = before.body
    if (body === undefined)
      throw new Error('没有正文')
    const textX = new TextX()
    textX.push(...BuildTextUtils.selection.delete([{ startOffset: 1, endOffset: 6, collapsed: false }], body, 0, null, true))
    const repaired = withDocParagraphs(JSONX.getInstance().editOp(textX.serialize(), ['body']), [{ at: 1 }], ['p1', 'p2', 'p3'])
    const after = applied(before, repaired.actions)
    expect(after.body?.dataStream).toBe('甲\r戊己\r\n')
    const restored = applied(after, JSONX.invertWithDoc(repaired.actions, before))
    expect(restored.body?.dataStream).toBe(body.dataStream)
    expect(restored.body?.paragraphs).toEqual(body.paragraphs)
    expect(restored.body?.sectionBreaks).toEqual(body.sectionBreaks)
    expect(restored.body?.textRuns).toEqual(body.textRuns)
  })
})
