// 探针的命令日志（只在测试构建里）：表格的探针（e2e-probe.ts）与文字文档的探针（doc-probe.ts）共用，M6-P2 S3 从 e2e-probe.ts 挪出来。
// 订阅 Facade 的执行前与执行后的事件，记下每条命令。探针在就绪之后才装上，排在入口守卫与只读守卫之后，读得到它们给出的 cancel
// （Facade 按订阅的顺序逐个调用，core 的 f-event-registry.ts 的 fireEvent）。前提与限制见 e2e-probe.ts 的文件头（P3 审查 B12）。
// 只引用 core 的 Facade 与变更检测的命令记录，不连带表格的包：文字文档的探针分块不带表格的包
import type { FUniver } from '@univerjs/core/facade'
import type { CommandEvent } from '../change-tracking/command-event.ts'
import type { CommandKind } from '../change-tracking/command-record.ts'
import { toCommandRecord } from '../change-tracking/command-event.ts'
import { stringParam } from '../change-tracking/command-record.ts'

/**
 * 命令日志里的一条：
 * - before：执行前（BeforeCommandExecute；撤销与重做是 BeforeUndo、BeforeRedo）。canceled 是排在探针之前的订阅者
 *   （入口守卫、只读守卫）给出的结果；SDK 自己的权限检查排在 Facade 的订阅之后，被它拦下的命令只有 before、没有 executed；
 * - executed：执行完（CommandExecuted；撤销与重做是 Undo、Redo）。命令返回 false 时同样送出
 */
export interface ProbeCommand {
  /** 从 1 开始的序号，按发生的顺序 */
  readonly seq: number
  /** 记下的时刻（performance.now()，页面的导航开始是 0）：Worker 同步回来的 mutation 是它在主线程上执行的时刻 */
  readonly at: number
  /**
   * 记下时编辑器的本地修改序号：变更检测在探针之前订阅（创建工作簿之前），所以执行完的那一条记下时，这条命令若被认作修改，序号已经加过了。
   * 前后两条的差就是这条命令算了几次修改——捕获的时机按它（编辑器自己的判定）算，不按命令日志另做的判定
   */
  readonly changeSeq: number
  readonly phase: 'before' | 'executed'
  readonly id: string
  readonly kind: CommandKind
  readonly canceled: boolean
  /** 参数里的 unitId；没有时为 undefined */
  readonly unitId: string | undefined
  /** 执行选项里为真的标记（onlyLocal、fromFormula 等） */
  readonly flags: readonly string[]
}

export interface CommandLog {
  /** 装上之后的命令日志：序号大于 after 的各条（默认全部），给出的是副本 */
  readonly commands: (after?: number) => readonly ProbeCommand[]
  /** 退订命令事件 */
  readonly dispose: () => void
}

type FacadeEvent = CommandEvent & { readonly cancel?: boolean }

/** 执行选项里为真的标记 */
function flagsOf(options: Readonly<Record<string, unknown>> | undefined): string[] {
  return Object.entries(options ?? {}).filter(([, value]) => Boolean(value)).map(([key]) => key)
}

/** 开始记命令日志；changeSeq 是编辑器的本地修改序号（每条记下时现读） */
export function startCommandLog(univerAPI: FUniver, changeSeq: () => number): CommandLog {
  const log: ProbeCommand[] = []
  const record = (phase: ProbeCommand['phase'], event: FacadeEvent): void => {
    const command = toCommandRecord(event)
    log.push({
      seq: log.length + 1,
      at: performance.now(),
      changeSeq: changeSeq(),
      phase,
      id: command.id,
      kind: command.kind,
      canceled: phase === 'before' && event.cancel === true,
      unitId: stringParam(command, 'unitId'),
      flags: flagsOf(command.options),
    })
  }
  const { Event } = univerAPI
  const subscriptions = [
    univerAPI.addEvent(Event.BeforeCommandExecute, event => record('before', event)),
    univerAPI.addEvent(Event.CommandExecuted, event => record('executed', event)),
    // Facade 的 BeforeCommandExecute 与 CommandExecuted 不送出撤销与重做（core 的 f-univer.ts:202-213、255-268），另有专门的事件
    univerAPI.addEvent(Event.BeforeUndo, event => record('before', event)),
    univerAPI.addEvent(Event.BeforeRedo, event => record('before', event)),
    univerAPI.addEvent(Event.Undo, event => record('executed', event)),
    univerAPI.addEvent(Event.Redo, event => record('executed', event)),
  ]
  return {
    commands: (after = 0) => log.filter(command => command.seq > after),
    dispose() {
      for (const subscription of subscriptions.splice(0))
        subscription.dispose()
    },
  }
}
