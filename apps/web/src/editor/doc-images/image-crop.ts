// 裁剪过的图片接着缩放、拖动（M6-P6，UR-083）。松开鼠标之后，SDK 1.0.1 有两处各写一次：
// - docs-drawing-ui 写尺寸与位置，平台已经在它执行之前改写位置（image-float.ts）。它不写裁剪范围，这里按同样的倍数接进同一次变更；
// - drawing-ui 另外写一次尺寸、位置与裁剪范围，都从画布上的图片读。文档打开时一张图片也没有，它就排在后面，读到的裁剪范围已经不对；打开时有图片，它排在
//   前面，又先改动了排版，平台量的就不是拖动之前的样子。没有裁剪过的图片它什么也不写，裁剪过的也不让它写，两种图片走的就是同一条路。
//   从裁剪框写进来的也是这一条命令，那时裁剪框还开着，照写。
// 画布上的裁剪范围在 doc-content.ts 里另外照数据放回去（keepDocImageCrops），阅读时也要
import type { IDocumentData, Univer } from '@univerjs/core'
import type { FUniver } from '@univerjs/core/facade'
import { docImageCropOpen, scaleDocImageCrops } from '../internal-api/common-ui.ts'

/** 改图片的尺寸、位置、角度与裁剪范围（docs-drawing 1.0.1） */
const TRANSFORM = 'doc.command.update-drawing-doc-transform'
const MUTATION = 'doc.mutation.rich-text-editing'

export interface ImageCropsOptions {
  readonly unitId: string
  /** 现在的快照；编辑器正在销毁时为 undefined */
  readonly snapshot: () => Pick<IDocumentData, 'drawings'> | undefined
}

interface ImageEdit {
  readonly unitId?: string
  /** 正文的变更：改哪里 */
  actions?: unknown
  /** 改图片的命令：哪一张的哪一项 */
  readonly drawings?: readonly { readonly drawingId: string, readonly key: string }[]
}

/** 装上：创建文档之后调用。交回撤掉 */
export function installImageCrops(univer: Univer, univerAPI: FUniver, { unitId, snapshot }: ImageCropsOptions): () => void {
  const before = univerAPI.addEvent(univerAPI.Event.BeforeCommandExecute, (event) => {
    const edit = (event.params ?? {}) as ImageEdit
    if (edit.unitId !== unitId)
      return
    if (event.id === MUTATION)
      edit.actions = scaleDocImageCrops(snapshot()?.drawings, edit.actions) ?? edit.actions
    else if (event.id === TRANSFORM && edit.drawings?.some(({ key }) => key === 'srcRect') === true && !docImageCropOpen(univer, unitId, edit.drawings.map(({ drawingId }) => drawingId)))
      event.cancel = true
  })
  return () => before.dispose()
}
