// 崩溃工具结束 Chrome 之后删掉这次启动留下的程序克隆（chrome-clones.ts）：哪些算这次的、认不准时留着、删的时候只动名字与内容都对的
import type { ProcessRow } from './browser-processes.ts'
import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { chromeClones, clonesOfLaunch } from './chrome-clones.ts'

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
    expect(clonesOfLaunch(launch, ['code_sign_clone.aaaaaa', 'code_sign_clone.bbbbbb'], [row(1, CHROME, LAUNCHED_AT - 60_000)])).toEqual({ remove: ['code_sign_clone.bbbbbb'] })
  })

  it('这期间（往前放宽 30 秒：克隆在启动几秒之后才建）有别的 Chrome 起来过：分不清是谁的，全部留着并说明', () => {
    const after = ['code_sign_clone.aaaaaa', 'code_sign_clone.bbbbbb', 'code_sign_clone.cccccc']
    for (const startedAt of [LAUNCHED_AT + 2_000, LAUNCHED_AT - 29_000]) {
      const decided = clonesOfLaunch(launch, after, [row(1, `${CHROME} --no-startup-window`, startedAt)])
      expect(decided.remove).toEqual([])
      expect(decided.note).toContain('2 份')
      expect(decided.note).toContain('进程 1')
    }
  })

  it('这次启动自己的根、辅助进程、已经退出的、别的程序都不算“别的 Chrome”', () => {
    const table = [
      row(ROOT, CHROME, LAUNCHED_AT + 500),
      row(5001, `${HELPER} --type=renderer`, LAUNCHED_AT + 900),
      { ...row(6000, CHROME, LAUNCHED_AT + 900), state: 'Z' },
      row(7000, '/bin/zsh', LAUNCHED_AT + 900),
      row(7001, `/usr/bin/open ${CHROME}`, LAUNCHED_AT + 900),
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
    const clones = chromeClones(dir, join(root, 'chrome'))
    expect(clones.list()).toEqual([])
    clone('code_sign_clone.aaaaaa')
    expect(clones.list()).toEqual(['code_sign_clone.aaaaaa'])
  })

  it('删掉点名的那几份；内容里有别的东西的、是链接的、已经不在的不动，并说明', () => {
    const outside = join(root, 'outside')
    mkdirSync(outside)
    writeFileSync(join(outside, 'keep'), 'x')
    clone('code_sign_clone.aaaaaa')
    clone('code_sign_clone.bbbbbb')
    clone('code_sign_clone.cccccc', 'something-else')
    symlinkSync(outside, join(dir, 'code_sign_clone.dddddd'))
    const notes = chromeClones(dir, join(root, 'chrome')).remove(['code_sign_clone.aaaaaa', 'code_sign_clone.cccccc', 'code_sign_clone.dddddd', 'code_sign_clone.eeeeee'])
    expect(readdirSync(dir).sort()).toEqual(['code_sign_clone.bbbbbb', 'code_sign_clone.cccccc', 'code_sign_clone.dddddd'])
    expect(existsSync(join(outside, 'keep'))).toBe(true)
    expect(notes).toHaveLength(2)
    expect(notes.join('\n')).toMatch(/cccccc[\s\S]*dddddd/)
  })

  it('删掉之后经安装路径读一次主程序：克隆里的主程序是它的硬链接，系统记着的路径指回安装的那一个', () => {
    const chrome = join(root, 'chrome')
    writeFileSync(chrome, 'program')
    const path = clone('code_sign_clone.aaaaaa')
    linkSync(chrome, join(path, 'Google Chrome.app.bundle/Contents/MacOS/Google Chrome'))
    expect(chromeClones(dir, chrome).remove(['code_sign_clone.aaaaaa'])).toEqual([])
    expect(readdirSync(dir)).toEqual([])
    expect(existsSync(chrome)).toBe(true)
  })
})
