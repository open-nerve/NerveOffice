// 图片插进正文的变更（doc-image-edit.ts，M6-P4 S4 spec §5）：用 core 真实的 JSONX 执行与撤销，并与 SDK 自己的写法对照
import type { IDocumentData, JSONXActions } from '@univerjs/core'
import { BuildTextUtils, DocumentDataModel, JSON1, JSONX } from '@univerjs/core'
import { describe, expect, it } from 'vitest'
import { insertDocImage } from './doc-image-edit.ts'

const IMAGE = { unitId: 'doc-1', drawingId: 'new', source: '/api/assets/11111111-1111-4111-8111-111111111111', width: 200, height: 100 }

/** 一份文档：正文，已有的图片按 \b 出现的先后叫 old0、old1；段落与分节符按正文推出 */
function documentOf(dataStream: string, drawings = true): IDocumentData {
  const at = (char: string): number[] => [...dataStream].flatMap((item, index) => item === char ? [index] : [])
  const ids = at('\b').map((_, index) => `old${index}`)
  return {
    id: 'doc-1',
    documentStyle: {},
    body: {
      dataStream,
      paragraphs: at('\r').map(startIndex => ({ startIndex, paragraphId: `p${startIndex}` })),
      customBlocks: at('\b').map((startIndex, index) => ({ startIndex, blockId: `old${index}` })),
      sectionBreaks: [{ startIndex: dataStream.length - 1, sectionId: 's' }],
    },
    ...(drawings ? { drawings: Object.fromEntries(ids.map(drawingId => [drawingId, { drawingId }])) as unknown as IDocumentData['drawings'], drawingsOrder: ids } : {}),
  }
}

/** 执行一次变更；同时核对撤销回到原样 */
function apply(data: IDocumentData, actions: JSONXActions): IDocumentData {
  const after = JSONX.apply(structuredClone(data), actions) as unknown as IDocumentData
  const undone = JSONX.apply(structuredClone(after), JSONX.invertWithDoc(actions, data)) as unknown as IDocumentData
  expect(undone.body?.dataStream, '撤销：文字').toBe(data.body?.dataStream)
  expect(undone.body?.customBlocks ?? [], '撤销：图片的占位').toEqual(data.body?.customBlocks ?? [])
  expect(undone.drawings, '撤销：图片数据').toEqual(data.drawings)
  expect(undone.drawingsOrder, '撤销：先后').toEqual(data.drawingsOrder)
  return after
}

describe('图片插进正文', () => {
  it('在文字中间：占位、图片数据与先后在同一次变更里，原有的图片不动', () => {
    const { body, drawings, drawingsOrder } = apply(documentOf('甲\b乙丙\r\n'), insertDocImage(documentOf('甲\b乙丙\r\n'), IMAGE, { at: 3, replaced: 0, ownParagraph: false }))
    expect(body?.dataStream).toBe('甲\b乙\b丙\r\n')
    expect(body?.customBlocks).toEqual([{ startIndex: 1, blockId: 'old0' }, { startIndex: 3, blockId: 'new' }])
    expect(drawingsOrder).toEqual(['old0', 'new'])
    expect(drawings?.new).toMatchObject({ unitId: 'doc-1', subUnitId: 'doc-1', drawingId: 'new', source: IMAGE.source, docTransform: { size: { width: 200, height: 100 } } })
  })

  it('空白文档：在第一段里，不留空段落（SDK 自己的写法放到第二段）', () => {
    const data = documentOf('\r\n')
    expect(apply(data, insertDocImage(data, IMAGE, { at: 0, replaced: 0, ownParagraph: false })).body?.dataStream).toBe('\b\r\n')
    const sdk = BuildTextUtils.drawing.add({ documentDataModel: new DocumentDataModel(structuredClone(data)), drawings: [{ drawingId: 'new' }] as never, selection: { startOffset: 0, endOffset: 0, collapsed: true } })
    expect((JSONX.apply(structuredClone(data), sdk as JSONXActions) as unknown as IDocumentData).body?.dataStream).toBe('\r\b\r\n')
  })

  it('单独成段：图片后面跟一个新的段落结尾，段落的 id 不与已有的重复', () => {
    const data = documentOf('标题\r正文\r\n')
    const { body } = apply(data, insertDocImage(data, IMAGE, { at: 3, replaced: 0, ownParagraph: true }))
    expect(body?.dataStream).toBe('标题\r\b\r正文\r\n')
    expect(body?.paragraphs?.map(paragraph => paragraph.startIndex)).toEqual([2, 4, 7])
    expect(new Set(body?.paragraphs?.map(paragraph => paragraph.paragraphId)).size).toBe(3)
    expect(body?.paragraphs?.[1]).not.toHaveProperty('paragraphStyle')
  })

  it('换掉选中的文字：段落留着', () => {
    const data = documentOf('一二三四\r\n')
    expect(apply(data, insertDocImage(data, IMAGE, { at: 1, replaced: 2, ownParagraph: false })).body?.dataStream).toBe('一\b四\r\n')
  })

  it('文档里还没有图片数据的两项时先补上；SDK 按路径认得出新加的图片', () => {
    const data = documentOf('一\r\n', false)
    const actions = insertDocImage(data, IMAGE, { at: 1, replaced: 0, ownParagraph: false })
    const after = JSONX.apply(structuredClone(data), actions) as unknown as IDocumentData
    expect(after.drawingsOrder).toEqual(['new'])
    expect(Object.keys(after.drawings ?? {})).toEqual(['new'])
    // docs-drawing-ui 的 getAddOrRemoveDrawings：路径是 drawings 加 id、带插入的内容，才把图片交给画面
    const added: unknown[] = []
    const cursor = JSON1.type.readCursor(actions)
    cursor.traverse(null, () => {
      const path = cursor.getPath()
      if (path.length === 2 && path[0] === 'drawings' && cursor.getComponent()?.i !== undefined)
        added.push(path[1])
    })
    expect(added).toEqual(['new'])
  })

  it('同一处的结果与 SDK 自己的写法相同', () => {
    const data = documentOf('一\b二三\r\n')
    const ours = JSONX.apply(structuredClone(data), insertDocImage(data, IMAGE, { at: 3, replaced: 0, ownParagraph: false })) as unknown as IDocumentData
    const drawing = ours.drawings?.new
    const actions = BuildTextUtils.drawing.add({ documentDataModel: new DocumentDataModel(structuredClone(data)), drawings: [drawing] as never, selection: { startOffset: 3, endOffset: 3, collapsed: true } })
    const theirs = JSONX.apply(structuredClone(data), actions as JSONXActions) as unknown as IDocumentData
    expect(ours).toEqual(theirs)
  })
})
