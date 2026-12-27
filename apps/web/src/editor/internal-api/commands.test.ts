// 接管 SDK 的一条命令、命令执行完之后通知（commands.ts，M6-P4 S3 spec §2、S10 spec §4.4）：真实的命令服务
import { CommandType, ICommandService, Univer } from '@univerjs/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { afterCommand, replaceCommand } from './commands.ts'
import { injectorOf } from './injector.ts'

const univers: Univer[] = []

afterEach(() => {
  for (const univer of univers.splice(0))
    univer.dispose()
})

/** 登记了一条“SDK 的命令”的真实 Univer */
function sdk(id: string) {
  const univer = new Univer()
  univers.push(univer)
  const commands = injectorOf(univer).get(ICommandService)
  const original = vi.fn(() => true)
  commands.registerCommand({ id, type: CommandType.COMMAND, handler: original })
  return { univer, commands, original }
}

describe('接管 SDK 的命令', () => {
  it('同一个 id 之后执行平台的处理函数，SDK 的不再执行；交回处理函数的结果', async () => {
    const { univer, commands, original } = sdk('sdk.command.link')
    const handler = vi.fn((params: unknown) => (params as { ok: boolean }).ok)
    replaceCommand(univer, { id: 'sdk.command.link', type: 'command', handler })
    expect(commands.syncExecuteCommand('sdk.command.link', { ok: true })).toBe(true)
    await expect(commands.executeCommand('sdk.command.link', { ok: false })).resolves.toBe(false)
    expect(handler.mock.calls).toEqual([[{ ok: true }], [{ ok: false }]])
    expect(original).not.toHaveBeenCalled()
  })

  it('按给的类型登记：里面执行的 mutation 带上这条命令作 trigger（进撤销栈、设选区都靠它）', () => {
    const { univer, commands } = sdk('sdk.command.link')
    const triggers: unknown[] = []
    commands.registerCommand({
      id: 'sdk.mutation.edit',
      type: CommandType.MUTATION,
      handler: (_accessor, params) => {
        triggers.push((params as { trigger?: unknown } | undefined)?.trigger)
        return true
      },
    })
    replaceCommand(univer, { id: 'sdk.command.link', type: 'command', handler: () => Boolean(commands.syncExecuteCommand('sdk.mutation.edit', {})) })
    commands.syncExecuteCommand('sdk.command.link')
    expect(triggers).toEqual(['sdk.command.link'])
  })

  it('SDK 里没有这条命令：抛错，不登记（升级之后改了名时，当场就知道）', () => {
    const { univer, commands } = sdk('sdk.command.link')
    expect(() => replaceCommand(univer, { id: 'sdk.command.renamed', type: 'command', handler: () => true })).toThrow('sdk.command.renamed')
    expect(commands.hasCommand('sdk.command.renamed')).toBe(false)
  })

  it('撤掉之后这个 id 不再有命令', () => {
    const { univer, commands } = sdk('sdk.command.link')
    replaceCommand(univer, { id: 'sdk.command.link', type: 'operation', handler: () => true }).dispose()
    expect(commands.hasCommand('sdk.command.link')).toBe(false)
  })
})

describe('命令执行完之后通知', () => {
  it('只认这条命令，给出它的参数；排在先登记的（SDK 自己的）后面；撤掉之后不再通知', () => {
    const { univer, commands } = sdk('sdk.command.link')
    commands.registerCommand({ id: 'sdk.command.other', type: CommandType.COMMAND, handler: () => true })
    const seen: unknown[] = []
    commands.onCommandExecuted(({ id }) => seen.push(`SDK ${id}`))
    const watched = afterCommand(univer, 'sdk.command.link', params => seen.push(params))
    commands.syncExecuteCommand('sdk.command.link', { at: 3 })
    commands.syncExecuteCommand('sdk.command.other')
    commands.syncExecuteCommand('sdk.command.link')
    watched.dispose()
    commands.syncExecuteCommand('sdk.command.link', { at: 4 })
    expect(seen).toEqual(['SDK sdk.command.link', { at: 3 }, 'SDK sdk.command.other', 'SDK sdk.command.link', undefined, 'SDK sdk.command.link'])
  })
})
