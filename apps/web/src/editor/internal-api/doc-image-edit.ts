// 图片插进文字文档正文的写法（M6-P4 S4 spec §5；doc-images/image-policy.ts 用）：拼出 doc.mutation.rich-text-editing 要的 actions，用 core 公开的
// TextX、JSONX。正文里一个 \b 加 customBlocks，图片数据进 drawings 与 drawingsOrder 的末尾，都在同一次变更里；SDK 按路径认出新加的图片、画出来
// （docs-drawing-ui 的 getAddOrRemoveDrawings）。
// 不用 core 的 BuildTextUtils.drawing.add：空白文档里它把位置 0 改成 1，图片落在第二段；它也不能单独成段。图片数据的字段照 SDK 插入时写的
// （docs-drawing-ui 的 _insertFloatImages）：嵌入型，位置写 0，改成浮动时 SDK 按画面上的位置重算
import type { IDocumentData, JSONXActions, TextXAction } from '@univerjs/core'
import { BooleanNumber, createParagraphId, DrawingTypeEnum, ImageSourceType, JSONX, PositionedObjectLayoutType, TextXActionType, WrapTextType } from '@univerjs/core'
import { buildDocTransform, docDrawingPositionToTransform } from '@univerjs/docs'

export interface DocImageData {
  readonly unitId: string
  readonly drawingId: string
  /** 平台的相对地址 */
  readonly source: string
  /** 画面上的尺寸（已经缩好的） */
  readonly width: number
  readonly height: number
}

/** 插在哪里 */
export interface DocImagePosition {
  /** 正文里的偏移 */
  readonly at: number
  /** 一起换掉的字数（从 at 往后） */
  readonly replaced: number
  /** 图片后面跟一个新的段落结尾，单独成段（at 是一段的开头） */
  readonly ownParagraph: boolean
}

/** 用到的快照 */
export type DocImageTarget = Pick<IDocumentData, 'body' | 'drawings' | 'drawingsOrder'>

/** SDK 的图片数据：嵌入型，不含图片的 id */
export function docImageDrawing({ unitId, source, width, height }: Omit<DocImageData, 'drawingId'>): object {
  const docTransform = buildDocTransform(width, height)
  return {
    unitId,
    subUnitId: unitId,
    drawingType: DrawingTypeEnum.DRAWING_IMAGE,
    imageSourceType: ImageSourceType.URL,
    source,
    transform: docDrawingPositionToTransform(docTransform),
    docTransform,
    behindDoc: BooleanNumber.FALSE,
    title: '',
    description: '',
    layoutType: PositionedObjectLayoutType.INLINE,
    wrapText: WrapTextType.BOTH_SIDES,
    distB: 0,
    distL: 0,
    distR: 0,
    distT: 0,
  }
}

export function insertDocImage(target: DocImageTarget, image: DocImageData, { at, replaced, ownParagraph }: DocImagePosition): JSONXActions {
  const jsonX = JSONX.getInstance()
  const { drawingId } = image
  const textX: TextXAction[] = []
  if (at > 0)
    textX.push({ t: TextXActionType.RETAIN, len: at })
  const ids = new Set((target.body?.paragraphs ?? []).map(paragraph => paragraph.paragraphId))
  textX.push({
    t: TextXActionType.INSERT,
    len: ownParagraph ? 2 : 1,
    body: {
      dataStream: ownParagraph ? '\b\r' : '\b',
      customBlocks: [{ startIndex: 0, blockId: drawingId }],
      ...(ownParagraph ? { paragraphs: [{ startIndex: 1, paragraphId: createParagraphId(ids) }] } : {}),
    },
  })
  if (replaced > 0)
    textX.push({ t: TextXActionType.DELETE, len: replaced })
  const operations = [
    // 文档加载之后这两项总在（docs-drawing 的资源 hook 会补上空的）；没有时先补，同 SDK
    ...(target.drawings === undefined ? [jsonX.insertOp(['drawings'], {})] : []),
    ...(target.drawingsOrder === undefined ? [jsonX.insertOp(['drawingsOrder'], [])] : []),
    jsonX.editOp(textX, ['body']),
    jsonX.insertOp(['drawings', drawingId], { ...docImageDrawing(image), drawingId }),
    jsonX.insertOp(['drawingsOrder', target.drawingsOrder?.length ?? 0], drawingId),
  ]
  return operations.reduce<JSONXActions>((all, operation) => JSONX.compose(all, operation), null)
}
