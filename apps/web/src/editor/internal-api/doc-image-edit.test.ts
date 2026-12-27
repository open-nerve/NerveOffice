// 图片插进正文、改图片的变更（doc-image-edit.ts，M6-P4 S4 spec §5、S10 spec §4）：用 core 真实的 JSONX 执行与撤销，并与 SDK 自己的写法对照
import type { IDocumentData, JSONXActions } from '@univerjs/core'
import { BuildTextUtils, DocumentDataModel, JSON1, JSONX, TextXActionType } from '@univerjs/core'
import { TextWrappingStyle, WRAPPING_STYLE_TO_LAYOUT_TYPE } from '@univerjs/docs-drawing'
import { describe, expect, it } from 'vitest'
import { changeDocImages, changesDocImages, DOC_IMAGE_WRAPS, insertDocImage, isDocImageWrapStyle, isPlacedFloating } from './doc-image-edit.ts'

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

describe('改图片的环绕方式、位置与占位', () => {
  /** 图片都带着环绕与位置 */
  function placedIn(dataStream: string): IDocumentData {
    const data = documentOf(dataStream)
    const drawings = Object.fromEntries((data.drawingsOrder ?? []).map(drawingId => [drawingId, {
      drawingId,
      layoutType: 0,
      behindDoc: 0,
      docTransform: { size: { width: 80, height: 40 }, angle: 5, positionH: { relativeFrom: 0, posOffset: 0 }, positionV: { relativeFrom: 1, posOffset: 0 } },
    }]))
    return { ...data, drawings: drawings as unknown as IDocumentData['drawings'] }
  }

  it('环绕的名字与取值同 SDK 的', () => {
    expect(Object.fromEntries(Object.entries(DOC_IMAGE_WRAPS).map(([name, { layoutType }]) => [name, layoutType]))).toEqual(WRAPPING_STYLE_TO_LAYOUT_TYPE)
    expect(Object.values(TextWrappingStyle).filter(name => !isDocImageWrapStyle(name))).toEqual([])
    expect(['toString', '', undefined, 3].filter(isDocImageWrapStyle)).toEqual([])
  })

  it('改成四周型、换位置、占位挪到段首：尺寸与旋转照旧，别的图片与段落不动', () => {
    const data = placedIn('甲乙\b丙\r丁\b\r\n')
    const { body, drawings } = apply(data, changeDocImages(data, [{ drawingId: 'old0', wrap: 'wrapSquare', place: { x: 12.5, y: -3 }, moveTo: 0 }]))
    expect(body?.dataStream).toBe('\b甲乙丙\r丁\b\r\n')
    expect(body?.customBlocks).toEqual([{ startIndex: 0, blockId: 'old0' }, { startIndex: 6, blockId: 'old1' }])
    expect(body?.paragraphs).toEqual(data.body?.paragraphs)
    expect(drawings?.old0).toEqual({ ...data.drawings?.old0, layoutType: 3, docTransform: { size: { width: 80, height: 40 }, angle: 5, positionH: { relativeFrom: 3, posOffset: 12.5 }, positionV: { relativeFrom: 1, posOffset: -3 } } })
    expect(drawings?.old1).toEqual(data.drawings?.old1)
  })

  it('只有衬于、浮于文字动 behindDoc（同 SDK）', () => {
    const data = placedIn('\b\r\n')
    const behind = apply(data, changeDocImages(data, [{ drawingId: 'old0', wrap: 'behindText' }]))
    expect(behind.drawings?.old0).toMatchObject({ layoutType: 1, behindDoc: 1 })
    expect(apply(behind, changeDocImages(behind, [{ drawingId: 'old0', wrap: 'wrapSquare' }])).drawings?.old0).toMatchObject({ layoutType: 3, behindDoc: 1 })
  })

  it('一次改几张、挪到两处：先后照旧，占位带着的别的字段也照旧', () => {
    const data = placedIn('甲\b乙\b丙\r丁\b戊\r\n')
    const blocks = data.body?.customBlocks ?? []
    Object.assign(blocks[1] ?? {}, { blockType: 7 })
    const { body, drawings } = apply(data, changeDocImages(data, [{ drawingId: 'old2', wrap: 'inFrontOfText', moveTo: 6 }, { drawingId: 'old1', moveTo: 0 }, { drawingId: 'old0', wrap: 'inFrontOfText', moveTo: 0 }]))
    expect(body?.dataStream).toBe('\b\b甲乙丙\r\b丁戊\r\n')
    expect(body?.customBlocks).toEqual([{ startIndex: 0, blockId: 'old0' }, { startIndex: 1, blockId: 'old1', blockType: 7 }, { startIndex: 6, blockId: 'old2' }])
    expect(['old0', 'old1', 'old2'].map(id => drawings?.[id]?.layoutType)).toEqual([1, 0, 1])
  })

  it('链接里的图片挪到段首：链接还在原来的字上，不带走图片', () => {
    const data = placedIn('甲乙\b丙丁\r\n')
    const link = { startIndex: 1, endIndex: 3, rangeId: 'link', rangeType: 0, properties: { url: 'https://a.example' } }
    Object.assign(data.body ?? {}, { customRanges: [link] })
    const { body } = apply(data, changeDocImages(data, [{ drawingId: 'old0', wrap: 'wrapSquare', moveTo: 0 }]))
    expect(body?.dataStream).toBe('\b甲乙丙丁\r\n')
    expect(body?.customRanges).toEqual([{ ...link, startIndex: 2, endIndex: 3 }])
  })

  it('竖直再往下多少：参照与水平不变；从数据里认得出动了图片没有', () => {
    const data = placedIn('甲\b乙\r\n')
    const down = changeDocImages(data, [{ drawingId: 'old0', down: -2.5 }])
    expect(apply(data, down).drawings?.old0?.docTransform).toEqual({ ...data.drawings?.old0?.docTransform, positionV: { relativeFrom: 1, posOffset: -2.5 } })
    expect(changesDocImages(down)).toBe(true)
    expect(changesDocImages(changeDocImages(data, [{ drawingId: 'old0', wrap: 'wrapSquare', moveTo: 0 }])), '连同正文一起改').toBe(true)
    expect(changesDocImages(JSONX.getInstance().editOp([{ t: TextXActionType.INSERT, len: 1, body: { dataStream: '字' } }], ['body']))).toBe(false)
    expect(changesDocImages(null)).toBe(false)
  })

  it('平台的写法：浮动着、水平以页边距为准、竖直以段落为准', () => {
    const drawing = (layoutType: number, h: number, v: number) => ({ layoutType, docTransform: { size: {}, angle: 0, positionH: { relativeFrom: h, posOffset: 0 }, positionV: { relativeFrom: v, posOffset: 0 } } }) as unknown as Parameters<typeof isPlacedFloating>[0]
    expect(isPlacedFloating(drawing(3, 3, 1))).toBe(true)
    expect([drawing(0, 3, 1), drawing(3, 0, 1), drawing(3, 3, 0)].filter(isPlacedFloating)).toEqual([])
  })

  it('没有可改的、没有这张图片：null', () => {
    const data = placedIn('\b\r\n')
    expect(changeDocImages(data, [{ drawingId: 'old0', wrap: 'inline' }, { drawingId: 'missing', wrap: 'wrapSquare', place: { x: 1, y: 1 }, moveTo: 0 }])).toBeNull()
    expect(changeDocImages(data, [])).toBeNull()
  })
})
