// 文字文档插入图片的流程（M6-P4 S4 spec §3）：选文件 → 一张一张上传 → 等组字结束 → 按那一刻的位置插入。任务的生命周期与提示和表格共用
// （images/image-input-runner.ts）；位置的规则与换算在 image-place.ts，写进文档由 insert 做（image-policy.ts）。
// 与表格不同：接着打字、移动光标、滚动都不取消，位置跟着正文的变更走。
// 一张失败就停下，已经插进去的保留；取消与失败分开说
import type { ImageInputOperation, ImageInputState } from '../images/image-input-state.ts'
import type { ImageInputTarget } from '../images/image-input-task.ts'
import type { PlatformImageIo } from '../images/platform-image-io.ts'
import type { DocImagePlace, DocImagePlaceProblem, DocImagePlaceTracking, DocImageSpot } from './image-place.ts'
import { classifyImageInput } from '../images/image-input-policy.ts'
import { createImageInputRunner } from '../images/image-input-runner.ts'
import { InputRejected } from '../images/image-input-state.ts'
import { docImagePlaceInTable, trackDocImagePlace } from './image-place.ts'

/** 上传好的一张：地址与原始尺寸 */
export interface UploadedDocImage {
  readonly source: string
  readonly width: number
  readonly height: number
}

export interface DocImageFlowOptions {
  readonly io: Pick<PlatformImageIo, 'upload'>
  /** 打开文件框，交回选中的文件；没选时以 AbortError 结束 */
  readonly pick: (signal: AbortSignal) => Promise<readonly File[]>
  /** 现在能不能插入：编辑许可还在时为 undefined */
  readonly unavailable: () => 'offline' | 'permission' | undefined
  /** 许可变了就通知（换人、撤权、会话暂停）；交回退订 */
  readonly onPermissionChange: (listener: () => void) => () => void
  readonly tracking: DocImagePlaceTracking
  /** 等组字结束：没有在组字时立即兑现；signal 取消时也兑现 */
  readonly idle: (signal: AbortSignal) => Promise<void>
  /** 写进文档；交回写成了没有 */
  readonly insert: (image: UploadedDocImage, spot: DocImageSpot) => boolean
  readonly changed: (state: ImageInputState) => void
  readonly failed: (error: unknown) => void
}

export interface DocImageFlow {
  /** 选文件并插入：不能插时说明、不开文件框。交回开始了没有；要在用户动作的同一次调用里执行 */
  readonly choose: (place: DocImagePlace | DocImagePlaceProblem) => boolean
  /** 插入已经拿到的文件（粘贴、拖放），规则与 choose 相同；离线、没有许可或上一次还没做完时不取位置 */
  readonly insertFiles: (operation: 'paste' | 'insert', files: readonly File[], place: () => DocImagePlace | DocImagePlaceProblem) => boolean
  /** 取消还没做完的；已经插进去的保留 */
  readonly cancel: () => void
  readonly dispose: () => void
}

export function createDocImageFlow(options: DocImageFlowOptions): DocImageFlow {
  const { io, pick, unavailable, onPermissionChange, tracking, idle, insert } = options
  const runner = createImageInputRunner({ changed: options.changed, failed: options.failed })
  // 断网不算许可没了：正在上传的由请求自己失败，说明是离线
  const target: ImageInputTarget = { isCurrent: () => unavailable() !== 'permission', subscribe: onPermissionChange }

  async function run(operation: ImageInputOperation, place: DocImagePlace, files: (signal: AbortSignal) => Promise<readonly File[]>): Promise<void> {
    const tracker = trackDocImagePlace(place, tracking)
    try {
      await runner.perform(operation, target, 0, async (task, progress) => {
        const decision = classifyImageInput({ files: await task.run(async () => files(task.signal)) })
        if (decision.kind !== 'images')
          throw new InputRejected(decision.kind === 'reject' ? decision.reason : 'empty')
        progress.total = decision.files.length
        for (const file of decision.files) {
          const uploaded = await task.run(async () => io.upload(file, task.signal)).catch((error: unknown) => {
            throw !task.signal.aborted && unavailable() === 'offline' ? new InputRejected('offline') : error
          })
          await task.run(async () => idle(task.signal))
          const spot = tracker.spot()
          // 上传期间正文可能变了（例如撤销了删表格）：这时位置落在表格里的不插
          if (docImagePlaceInTable(tracking.dataStream() ?? '', spot))
            throw new InputRejected('in-table')
          if (!insert({ source: uploaded.url, width: uploaded.width, height: uploaded.height }, spot))
            throw new InputRejected('permission')
          tracker.inserted(spot.at + 1, spot.follow)
          progress.completed += 1
        }
      })
    }
    finally {
      tracker.stop()
    }
  }

  /** 能插就开始，不能插时说明；交回开始了没有 */
  const begin = (operation: ImageInputOperation, placeOf: () => DocImagePlace | DocImagePlaceProblem, files: (signal: AbortSignal) => Promise<readonly File[]>): boolean => {
    const blocked = runner.busy() ? 'busy' : unavailable()
    const place = blocked ?? placeOf()
    if (typeof place === 'string') {
      runner.reject(operation, place)
      return false
    }
    void run(operation, place, files)
    return true
  }
  return {
    choose: place => begin('insert', () => place, pick),
    insertFiles: (operation, files, place) => begin(operation, place, async () => files),
    cancel: runner.cancel,
    dispose: runner.dispose,
  }
}
