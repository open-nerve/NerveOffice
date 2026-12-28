// SDK 的命令：
// - 接管一条普通命令（M6-P4 S3 spec §2）：菜单、快捷键与弹窗都按命令的 id 执行，换掉这个实例里的处理函数，全部入口就都走平台的流程，
//   不必逐处改菜单。做法同表格接管插入图片的两条命令（image-input.ts 的 installCommands）：先撤掉 SDK 登记的，再用同一个 id 登记平台的。
//   处理函数里执行的 mutation 照常带上这条命令作 trigger（core 的 _attachMutationTrigger），进撤销栈、设选区都靠它；
// - 补登记一条命令（M6-P6）：SDK 的菜单里有、却没有登记，按 id 执行就抛错；
// - 命令执行之前先问，可以不让它执行（M6-P6）；
// - 命令执行之前、执行完之后通知（S10 spec §4.4）：先后要紧时用。Facade 的 CommandExecuted 在第一个订阅者出现时就登记（创建文档之前），排在 SDK 自己的
//   监听（例如变更之后重新排版）前面
import type { IDisposable, Univer } from '@univerjs/core'
import { CanceledError, CommandType, ICommandService } from '@univerjs/core'
import { injectorOf } from './injector.ts'

export interface PlatformCommand {
  /** SDK 的命令 id */
  readonly id: string
  /** 改文档的是 command，只动界面的是 operation（与 SDK 原来的一致：只读时 SDK 按它与 id 的前缀判权限） */
  readonly type: 'command' | 'operation'
  /** 交回做成了没有 */
  readonly handler: (params: unknown) => boolean | Promise<boolean>
}

/**
 * 换掉 SDK 登记的命令：插件启动之后才能调用（文字文档的插件在创建文档时启动）。SDK 里没有这条命令时抛错：多半是升级之后改了名，
 * 不能悄悄登记成一条没人执行的命令。交回的 dispose 撤掉平台的，不恢复 SDK 的（随编辑器一起销毁）
 */
export function replaceCommand(univer: Univer, { id, type, handler }: PlatformCommand): IDisposable {
  const commands = injectorOf(univer).get(ICommandService)
  if (!commands.hasCommand(id))
    throw new Error(`SDK 没有登记命令 ${id}，不能接管`)
  commands.unregisterCommand(id)
  return commands.registerCommand({
    id,
    type: type === 'command' ? CommandType.COMMAND : CommandType.OPERATION,
    handler: (_accessor, params): boolean | Promise<boolean> => handler(params),
  })
}

/**
 * 补登记一条 SDK 的菜单里有、却没有登记的命令。SDK 已经登记了时抛错（core 的 registerCommand 自己就这样），不顶替：多半是升级之后它补上了，
 * 平台的这一条就该去掉
 */
export function addCommand(univer: Univer, { id, type, handler }: PlatformCommand): IDisposable {
  return injectorOf(univer).get(ICommandService).registerCommand({
    id,
    type: type === 'command' ? CommandType.COMMAND : CommandType.OPERATION,
    handler: (_accessor, params): boolean | Promise<boolean> => handler(params),
  })
}

/**
 * ids 这几条命令执行之前先问，cancelled 交回 true 就不执行，调用方拿到 false，与 Facade 的 BeforeCommandExecute 取消一样。排在此前登记的监听后面；
 * cancelled 可以改参数，执行的就是改过的
 */
export function cancelCommands(univer: Univer, ids: readonly string[], cancelled: (params: unknown) => boolean): IDisposable {
  return injectorOf(univer).get(ICommandService).beforeCommandExecuted(({ id, params }) => {
    if (ids.includes(id) && cancelled(params))
      throw new CanceledError()
  })
}

/** id 这条命令执行之前通知，给出它的参数；排在此前登记的监听后面，它们取消了的不会通知到 */
export function beforeCommand(univer: Univer, id: string, listener: (params: unknown) => void): IDisposable {
  return injectorOf(univer).get(ICommandService).beforeCommandExecuted((command) => {
    if (command.id === id)
      listener(command.params)
  })
}

/** id 这条命令执行完之后通知，给出它的参数；排在此前登记的监听后面 */
export function afterCommand(univer: Univer, id: string, listener: (params: unknown) => void): IDisposable {
  return injectorOf(univer).get(ICommandService).onCommandExecuted((command) => {
    if (command.id === id)
      listener(command.params)
  })
}
