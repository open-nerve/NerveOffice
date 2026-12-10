// 文字文档的变更计数（M6-P2 S3）：监听 Facade 的 CommandExecuted（公开 API），检测到本文档的修改时本地修改序号加一并通知。
// 判定与命令记录和表格共用（change-classifier.ts、command-event.ts）；表格的 change-tracker.ts 在同一个订阅里同时推进公式收齐，
// 拆开会改变两种通知的先后，所以表格照旧用它，这里只计数。也不引用它：它经公式收齐引用连带表格与公式的内部 API 出口。
// 必须在创建文档之前挂上，才能看到加载过程中执行的命令。回调在 SDK 的命令执行过程中同步调用，抛出的异常会打断命令，所以一律接住、
// 交给浏览器的错误报告
import type { FUniver } from '@univerjs/core/facade'
import type { ChangeClassifierConfig } from './change-classifier.ts'
import { isDocumentChange } from './change-classifier.ts'
import { toCommandRecord } from './command-event.ts'

export interface ChangeCounter {
  /** 本地修改序号：检测到本文档的修改时加一，单调递增 */
  readonly changeSeq: () => number
  readonly onChange: (listener: () => void) => () => void
  readonly dispose: () => void
}

export interface ChangeCounterOptions {
  /** 起始的序号，默认 0：加载时的规范改动了内容（M6-P2 S6）时从 1 起计，打开就算有修改 */
  readonly initialSeq?: number
}

export function createChangeCounter(univerAPI: FUniver, config: ChangeClassifierConfig, options: ChangeCounterOptions = {}): ChangeCounter {
  const listeners = new Set<() => void>()
  let seq = options.initialSeq ?? 0

  const subscription = univerAPI.addEvent(univerAPI.Event.CommandExecuted, (event) => {
    try {
      if (!isDocumentChange(toCommandRecord(event), config))
        return
    }
    catch (error) {
      reportError(error)
      return
    }
    seq += 1
    for (const listener of [...listeners]) {
      try {
        listener()
      }
      catch (error) {
        reportError(error)
      }
    }
  })

  return {
    changeSeq: () => seq,
    onChange(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    dispose() {
      listeners.clear()
      subscription.dispose()
    },
  }
}
