// 得知这份文档读不到了（保存、续租、申请、检查、另存与重新加载得到 404）：这台设备上没同步的那一份随之清掉，并说明原因（M4 总设计 §6.6，A06；
// M6-P5 S9，DEF-108，需求方 2026-12-27 定）。之后又读得到了的同样重新检查，说明随之更新。都交给恢复流程（document-recovery.ts 的 discover）：
// 它再向服务端核实一次，真读不到了才删。这里只管什么时候交：
// - 会话没有确认、不是本人、连不上服务端、恢复流程正忙（例如正在另存副本，这时它不接新的）时先等着，好了再交；
// - 没有得出结论的（核实时断了网、服务端出错、本机存储读不出、途中确认会话、没删成）：连着的第一次当即再交，网络闪断多半这一次就成；
//   再往后隔 READING_CHECK_INTERVAL_MS 再交，间隔逐次加倍。歇着的时候不理会页面的信号：核实自己就会引出信号（会话类失败之后确认会话、
//   断网之后探测成功），信号来了就交的话，服务端一直拒绝时会按网络往返的速度连着发（与 autosave.ts 的 sessionFailures 同一个道理）。
// 页面关掉了就由启动维护处理
import type { DocumentRecovery } from '../../shared/local-drafts/document-recovery.ts'
import type { LeaseClock } from '../../shared/outbox/clock.ts'
import type { AutosavePage } from './autosave.ts'
import { recoveryConcluded } from '../../shared/local-drafts/document-recovery.ts'
import { READING_CHECK_INTERVAL_MS } from './reading-checks.ts'

/** 间隔至多加倍这么多次（30 秒到 8 分钟） */
const MAX_DOUBLINGS = 4

export interface LocalCheckOptions {
  readonly recovery: Pick<DocumentRecovery, 'view' | 'subscribe' | 'discover'>
  readonly clock: LeaseClock
  readonly page: Pick<AutosavePage, 'sessionWritable' | 'onChange'> & {
    /** 连得上服务端：浏览器联网，最近的请求也有回应（connection-state.ts 的 available） */
    readonly reachable: () => boolean
  }
  /** 页面还在、会话是本人 */
  readonly active: () => boolean
}

export interface LocalCheck {
  /** 读得到与否变了：重新检查本机的那一份 */
  readonly start: () => void
  /** 还没有结论的作废（开始换编辑器：进入编辑时由恢复流程自己重新判断） */
  readonly cancel: () => void
  readonly dispose: () => void
}

export function createLocalCheck({ recovery, clock, page, active }: LocalCheckOptions): LocalCheck {
  /** 该交了（等条件）、交了在等结果、没有结论先歇着；没有要检查的为 undefined */
  let phase: 'due' | 'asking' | 'resting' | undefined
  /** 连着几次没有得出结论 */
  let misses = 0
  /** 开始、作废都另起一轮：上一轮交的那一次回来时不算数 */
  let round = 0
  let cancelRest: (() => void) | undefined
  let disposed = false

  function start(): void {
    cancel()
    if (disposed)
      return
    phase = 'due'
    proceed()
  }

  function cancel(): void {
    round += 1
    misses = 0
    phase = undefined
    cancelRest?.()
    cancelRest = undefined
  }

  function proceed(): void {
    if (phase !== 'due' || !active() || !page.reachable() || !page.sessionWritable() || recovery.view().operation !== undefined)
      return
    phase = 'asking'
    const issued = round
    void recovery.discover().then(() => {
      if (issued === round)
        settle()
    })
  }

  /** 这一次有了结果 */
  function settle(): void {
    if (recoveryConcluded(recovery.view())) {
      phase = undefined
      return
    }
    misses += 1
    if (misses === 1) {
      phase = 'due'
      proceed()
      return
    }
    phase = 'resting'
    cancelRest = clock.schedule(() => {
      cancelRest = undefined
      // 歇着的时候使用者自己重新检查过、有了结论的不再交
      phase = recoveryConcluded(recovery.view()) ? undefined : 'due'
      proceed()
    }, READING_CHECK_INTERVAL_MS * 2 ** Math.min(misses - 2, MAX_DOUBLINGS))
  }

  const stopFollowing = [page.onChange(proceed), recovery.subscribe(proceed)]

  return {
    start,
    cancel,
    dispose() {
      disposed = true
      cancel()
      for (const stop of stopFollowing)
        stop()
    },
  }
}
