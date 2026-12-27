// 图片输入操作的执行：同时只有一个，提示按先后更新（表格与文字文档共用，M6-P4 S4 从 system-image-input.ts 抽出）。
// - 忙的时候再来一个：拒绝，说明上一项还在进行；进行中的那一个照常报告自己的结果；
// - 已经取消的旧操作不能覆盖之后那一个的提示：每次开始是新的一代，只有最新的一代能报告；
// - 取消（目标失效、编辑器销毁、文件框里点了取消）与失败分开说；失败另交给 failed（页面据它认出会话过期）
import type { ImageInputOperation, ImageInputReason, ImageInputState } from './image-input-state.ts'
import type { ImageInputTarget, ImageInputTask } from './image-input-task.ts'
import { imageInputFailureReason } from './image-input-state.ts'
import { createImageInputTasks } from './image-input-task.ts'

/** 插进了几张、一共几张：操作边做边改，提示里用 */
export interface ImageInputProgress {
  completed: number
  total: number
}

export interface ImageInputRunnerOptions {
  readonly changed: (state: ImageInputState) => void
  readonly failed: (error: unknown) => void
}

export interface ImageInputRunner {
  /** 执行一个操作；target 为 undefined 时是没有许可。交回做成了没有，从不抛出 */
  readonly perform: (operation: ImageInputOperation, target: ImageInputTarget | undefined, total: number, action: (task: ImageInputTask, progress: ImageInputProgress) => Promise<void>) => Promise<boolean>
  /** 没开始就拒绝了：说明原因。进行中的操作之后照常报告自己的结果 */
  readonly reject: (operation: ImageInputOperation, reason: ImageInputReason) => void
  /** 开始新的一代（不经 perform 的操作用）：交回它还是不是最新的 */
  readonly begin: () => () => boolean
  readonly busy: () => boolean
  readonly cancel: () => void
  readonly dispose: () => void
}

export function createImageInputRunner(options: ImageInputRunnerOptions): ImageInputRunner {
  const tasks = createImageInputTasks(() => {})
  let disposed = false
  let generation = 0
  const changed = (state: ImageInputState): void => {
    if (!disposed)
      options.changed(state)
  }

  async function perform(operation: ImageInputOperation, target: ImageInputTarget | undefined, total: number, action: (task: ImageInputTask, progress: ImageInputProgress) => Promise<void>): Promise<boolean> {
    if (disposed)
      return false
    const progress = { completed: 0, total }
    const busy = tasks.busy()
    // 已取消的旧任务不能覆盖最新失败；忙碌重入仍允许当前任务报告最终结果。
    const id = busy ? generation : ++generation
    const task = target === undefined ? undefined : tasks.start(target)
    if (task === undefined) {
      changed({ kind: 'failed', operation, reason: busy ? 'busy' : 'permission', ...progress })
      return false
    }
    const report = (state: ImageInputState): void => {
      if (id === generation)
        changed(state)
    }
    report({ kind: 'busy', operation, ...progress })
    try {
      await action(task, progress)
      report({ kind: 'complete', operation, ...progress })
      return true
    }
    catch (error) {
      if (task.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
        report({ kind: 'cancelled', operation, ...progress })
      }
      else {
        report({ kind: 'failed', operation, reason: imageInputFailureReason(error), ...progress })
        if (!disposed && id === generation)
          options.failed(error)
      }
      return false
    }
    finally {
      task.finish()
    }
  }

  return {
    perform,
    reject(operation, reason) {
      if (!tasks.busy())
        generation += 1
      changed({ kind: 'failed', operation, reason, completed: 0, total: 0 })
    },
    begin() {
      const id = ++generation
      return () => !disposed && id === generation
    },
    busy: tasks.busy,
    cancel: tasks.cancel,
    dispose() {
      disposed = true
      tasks.dispose()
    },
  }
}
