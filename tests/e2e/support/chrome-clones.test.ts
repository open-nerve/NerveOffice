// 崩溃工具结束 Chrome 之后删掉这次启动留下的程序克隆（chrome-clones.ts）：哪些算这次的、认不准时留着、删的时候只动名字与内容都对的
import type { ProcessRow } from './browser-processes.ts'
import type { ChromeClones } from './chrome-clones.ts'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { chromeClones, clonesOfLaunch, removeClonesOf } from './chrome-clones.ts'

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const HELPER = '/Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Framework.framework/Versions/159.0.8154.113/Helpers/Google Chrome Helper.app/Contents/MacOS/Google Chrome Helper'
const LAUNCHED_AT = 1_798_000_000_000
const ROOT = 5000

function row(pid: number, command: string, startedAt: number): ProcessRow {
  return { pid, ppid: 1, pgid: pid, state: 'S', startedAt, command }
}

describe('哪些克隆是这次启动留下的（clonesOfLaunch）', () => {
  const before = new Set(['code_sign_clone.aaaaaa'])
  const launch = { before, launchedAt: LAUNCHED_AT, rootPid: ROOT }

  it('启动之后新出现的算这次的；启动之前就有的、名字不对的不算', () => {
    const after = ['code_sign_clone.aaaaaa', 'code_sign_clone.bbbbbb', '.DS_Store', 'code_sign_clone.toolong1', 'other']
    expect(clonesOfLaunch(launch, after, [])).toEqual({ remove: ['code_sign_clone.bbbbbb'] })
  })

  it('没有新出现的：什么也不删，也不记', () => {
    expect(clonesOfLaunch(launch, ['code_sign_clone.aaaaaa'], [row(1, CHROME, LAUNCHED_AT)])).toEqual({ remove: [] })
  })

  it('用户早就开着的 Chrome 不影响：它的那一份在启动之前就有', () => {
    expect(clonesOfLaunch(launch, ['code_sign_clone.aaaaaa', 'code_sign_clone.bbbbbb'], [row(1, CHROME, LAUNCHED_AT - 6 * 60_000)])).toEqual({ remove: ['code_sign_clone.bbbbbb'] })
  })

  it('这期间（往前放宽 5 分钟：克隆在启动之后才建，机器忙时更晚）有别的 Chrome 起来过，不论装在哪里：分不清是谁的，全部留着并说明', () => {
    const after = ['code_sign_clone.aaaaaa', 'code_sign_clone.bbbbbb', 'code_sign_clone.cccccc']
    for (const startedAt of [LAUNCHED_AT + 2_000, LAUNCHED_AT - 4 * 60_000]) {
      for (const command of [CHROME, `${CHROME} --no-startup-window`, `/Users/someone${CHROME}`]) {
        const decided = clonesOfLaunch(launch, after, [row(1, command, startedAt)])
        expect(decided.remove).toEqual([])
        expect(decided.note).toContain('2 份')
        expect(decided.note).toContain('进程 1')
      }
    }
  })

  it('新出现的不止一份：一次启动只做一份，另一次启动的也已经崩溃、进程表里看不到了，照样全部留着并说明', () => {
    const decided = clonesOfLaunch(launch, ['code_sign_clone.aaaaaa', 'code_sign_clone.bbbbbb', 'code_sign_clone.cccccc'], [])
    expect(decided.remove).toEqual([])
    expect(decided.note).toContain('2 份')
    expect(decided.note).toContain('分不清是谁的')
  })

  it('这次启动自己的根、辅助进程、已经退出的、别的程序都不算“别的 Chrome”', () => {
    const table = [
      row(ROOT, CHROME, LAUNCHED_AT + 500),
      row(5001, `${HELPER} --type=renderer`, LAUNCHED_AT + 900),
      { ...row(6000, CHROME, LAUNCHED_AT + 900), state: 'Z' },
      row(7000, '/bin/zsh', LAUNCHED_AT + 900),
    ]
    expect(clonesOfLaunch(launch, ['code_sign_clone.bbbbbb'], table)).toEqual({ remove: ['code_sign_clone.bbbbbb'] })
  })
})

describe('列出与删除（chromeClones）', () => {
  let root: string
  let dir: string

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'nerve-clones-'))
    dir = join(root, 'clones')
  })

  afterEach(() => rmSync(root, { recursive: true, force: true }))

  function clone(name: string, bundle = 'Google Chrome.app.bundle'): string {
    const path = join(dir, name)
    mkdirSync(join(path, bundle, 'Contents/MacOS'), { recursive: true })
    writeFileSync(join(path, bundle, 'Contents/Info.plist'), '')
    return path
  }

  it('目录还没有时是空的；有时列出全部名字', () => {
    const clones = chromeClones(dir)
    expect(clones.list()).toEqual([])
    clone('code_sign_clone.aaaaaa')
    expect(clones.list()).toEqual(['code_sign_clone.aaaaaa'])
  })

  it('删掉点名的那几份；内容里有别的东西的、空的、是链接的、已经不在的不动，并说明', () => {
    const outside = join(root, 'outside')
    mkdirSync(outside)
    writeFileSync(join(outside, 'keep'), 'x')
    clone('code_sign_clone.aaaaaa')
    clone('code_sign_clone.bbbbbb')
    clone('code_sign_clone.cccccc', 'something-else')
    symlinkSync(outside, join(dir, 'code_sign_clone.dddddd'))
    mkdirSync(join(dir, 'code_sign_clone.ffffff'))
    const notes = chromeClones(dir).remove(['aaaaaa', 'cccccc', 'dddddd', 'eeeeee', 'ffffff'].map(suffix => `code_sign_clone.${suffix}`))
    expect(readdirSync(dir).sort()).toEqual(['bbbbbb', 'cccccc', 'dddddd', 'ffffff'].map(suffix => `code_sign_clone.${suffix}`))
    expect(existsSync(join(outside, 'keep'))).toBe(true)
    expect(notes.map(note => /code_sign_clone\.(\w+)/.exec(note)?.[1])).toEqual(['cccccc', 'dddddd', 'ffffff'])
  })
})

describe('清理一次启动留下的（removeClonesOf）', () => {
  const launch = { before: new Set<string>(), launchedAt: LAUNCHED_AT, rootPid: ROOT }

  function fake(remove: ChromeClones['remove'], list: ChromeClones['list'] = () => ['code_sign_clone.bbbbbb']): ChromeClones {
    return { list, remove }
  }

  it('不是 macOS 的 chrome 渠道（没有克隆）：什么也不做', () => {
    expect(removeClonesOf(undefined, launch, () => [])).toEqual([])
  })

  it('删掉这次启动留下的，交回没删成的说明；认不准时一份也不删，只交回说明', () => {
    const removed: string[] = []
    const clones = fake((names) => {
      removed.push(...names)
      return ['样子不符']
    })
    expect(removeClonesOf(clones, launch, () => [])).toEqual(['样子不符'])
    expect(removed).toEqual(['code_sign_clone.bbbbbb'])
    expect(removeClonesOf(clones, launch, () => [row(1, CHROME, LAUNCHED_AT)])).toEqual([expect.stringContaining('分不清是谁的')])
    expect(removed).toEqual(['code_sign_clone.bbbbbb'])
  })

  it('读不出、删不成（例如别的 Chrome 恰好退出，它自己的清理同时在删）：写进说明，不让用例失败', () => {
    const fail = (): never => {
      throw new Error('ENOENT: no such file or directory')
    }
    for (const notes of [removeClonesOf(fake(fail), launch, () => []), removeClonesOf(fake(() => [], fail), launch, () => []), removeClonesOf(fake(() => []), launch, fail)])
      expect(notes).toEqual([expect.stringContaining('ENOENT')])
  })
})
