// 粘贴的内容写进文档之后 SDK 排不排得出来（M6-P4 S6 spec §9）：jsdom 里跑 engine-render 真实的排版与绘制，只有画布是替身（每个字一样宽）。
// SDK 排版时取必需的字段不看在不在（图片的 docTransform.size、列宽、行高、边框的颜色等），缺了就抛错；那时正文已经改了，会照常自动保存，
// 之后这份文档阅读与编辑都打不开。所以只核对“过得了结构检查”不够，要真的排一遍、画一遍
import type { IDocumentBody, IDocumentData } from '@univerjs/core'
import { DOC_TEMPLATE } from '@nerve-office/contracts'
import { DocumentDataModel } from '@univerjs/core'
import { Documents, DocumentSkeleton, DocumentViewModel, UniverRenderingContext } from '@univerjs/engine-render'

const CHAR_WIDTH = 8

/** 画布的替身：量文字按字数算，画什么都不做 */
function drawing(): CanvasRenderingContext2D {
  const known: Record<string, unknown> = {
    canvas: { width: 1000, height: 1000 },
    measureText: (text: string) => ({
      width: text.length * CHAR_WIDTH,
      fontBoundingBoxAscent: 10,
      fontBoundingBoxDescent: 3,
      actualBoundingBoxAscent: 9,
      actualBoundingBoxDescent: 2,
      actualBoundingBoxLeft: 0,
      actualBoundingBoxRight: text.length * CHAR_WIDTH,
    }),
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    getLineDash: () => [],
    createLinearGradient: () => ({ addColorStop: () => {} }),
  }
  return new Proxy(known, {
    get: (target, key) => typeof key === 'string' && key in target ? target[key] : () => {},
    set: (target, key, value) => typeof key === 'string' && Reflect.set(target, key, value),
  }) as unknown as CanvasRenderingContext2D
}

/** 让 jsdom 的画布交回替身：用例开头调用一次，vi.restoreAllMocks 之后失效 */
export function canvasStandIn(): CanvasRenderingContext2D {
  return drawing()
}

export interface LaidOut {
  /** 每一行的高 */
  readonly lines: readonly number[]
  /** 画出来的宽：排版结果里没有算不出来的数 */
  readonly finite: boolean
}

/** 正文连同它的数据放进一份平台的空白文档：排版、绘制一遍，抛错就是打不开 */
export function layOut(body: IDocumentBody, data: Partial<IDocumentData>): LaidOut {
  const end = body.dataStream.length
  const snapshot = {
    ...structuredClone(DOC_TEMPLATE),
    ...structuredClone({ tableSource: data.tableSource ?? {}, drawings: data.drawings ?? {}, drawingsOrder: data.drawingsOrder ?? [] }),
    id: 'doc',
    body: structuredClone({
      ...body,
      dataStream: `${body.dataStream}\r\n`,
      paragraphs: [...(body.paragraphs ?? []), { startIndex: end, paragraphId: 'last' }],
      sectionBreaks: [...(body.sectionBreaks ?? []), { startIndex: end + 1, sectionId: 'last' }],
    }),
  } as unknown as IDocumentData
  // 文档的排版用不到语言服务
  const skeleton = DocumentSkeleton.create(new DocumentViewModel(new DocumentDataModel(snapshot)), {} as Parameters<typeof DocumentSkeleton.create>[1])
  skeleton.calculate()
  Documents.create('doc', skeleton).draw(new UniverRenderingContext(drawing()))
  const lines = (skeleton.getSkeletonData()?.pages ?? []).flatMap(page => page.sections.flatMap(section => section.columns.flatMap(column => column.lines)))
  const heights = lines.map(line => line.lineHeight)
  return { lines: heights, finite: lines.every(line => Number.isFinite(line.top) && Number.isFinite(line.lineHeight)) }
}
