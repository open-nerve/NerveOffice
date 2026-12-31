// macOS 上 Google Chrome 每次启动给自己的程序包做一份克隆，放在用户的临时目录旁边（…/X/com.google.Chrome.code_sign_clone/code_sign_clone.XXXXXX），
// 程序在磁盘上更新之后仍能校验正在运行的签名；正常退出时自己删掉。崩溃工具（browser-crash.ts）以 SIGKILL 结束它，来不及删，就一直留着。
// 克隆与程序包共享数据块，Chrome 更新之后旧版本的那些就真占地方：2026-12-24 开发机上攒了 634 份、7 个版本，删掉之后多出约 14 GB。
// 所以每次结束之后删掉这一次启动留下的。只删认得准的：启动之前没有、启动之后新出现，只有一份，并且这期间没有别的 Chrome 起来过——用户自己恰好
// 这时打开 Chrome，它的那一份不能删：程序更新之后，正在运行的那个靠自己这一份通过签名校验。一次启动只做一份：多出来的是别的启动留下的，它也崩溃了、
// 进程表里已经看不到，分不清哪一份是这次的（M6-P6，Codex 评审）。认不准就留着，记进结束的报告。
// Playwright 自带的 Chromium 不做这份克隆；Edge 在 macOS 上没有跑。
import type { ProcessRow } from './browser-processes.ts'
import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, readdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { isExited } from './browser-processes.ts'

/** 主程序路径的末尾。不认装在哪里：放克隆的目录按应用标识命名，装在别处（例如 ~/Applications）的 Chrome，克隆也在同一个目录里 */
const CHROME_EXECUTABLE = '/Google Chrome.app/Contents/MacOS/Google Chrome'
const CLONE_NAME = /^code_sign_clone\.[A-Za-z0-9]{6}$/
/** 一份克隆里只有这一项 */
const CLONE_CONTENT = 'Google Chrome.app.bundle'
/** 克隆在启动之后才在后台建（本机约 4 秒，机器忙时更晚）：比这次启动早不到这么久的别的 Chrome，它的克隆也可能在这次启动之后才出现 */
const CLONE_DELAY_MS = 5 * 60_000

/** 要清理的那一次启动 */
export interface CloningLaunch {
  /** 启动之前已有的克隆 */
  readonly before: ReadonlySet<string>
  readonly launchedAt: number
  readonly rootPid: number
}

export interface ClonesOfLaunch {
  /** 这次启动留下的，可以删 */
  readonly remove: readonly string[]
  /** 认不准、留着时的说明 */
  readonly note?: string
}

/** 别的 Chrome 的主进程：命令行里有 Chrome 的主程序、不带 --type=（辅助进程带），不是这次启动的，也没有退出 */
function isOtherChrome(row: ProcessRow, rootPid: number): boolean {
  return row.pid !== rootPid && !isExited(row) && row.command.includes(CHROME_EXECUTABLE) && !row.command.includes(' --type=')
}

/** 这次启动结束之后，after 里哪些是它留下的；table 是结束之后的进程表 */
export function clonesOfLaunch(launch: CloningLaunch, after: readonly string[], table: readonly ProcessRow[]): ClonesOfLaunch {
  const created = after.filter(name => CLONE_NAME.test(name) && !launch.before.has(name))
  if (created.length === 0)
    return { remove: [] }
  const others = table.filter(row => isOtherChrome(row, launch.rootPid) && row.startedAt >= launch.launchedAt - CLONE_DELAY_MS)
  if (others.length > 0)
    return { remove: [], note: `Chrome 的程序克隆留下 ${created.length} 份没有删：这期间另有 Chrome 起来过（进程 ${others.map(row => row.pid).join('、')}），分不清是谁的` }
  if (created.length > 1)
    return { remove: [], note: `Chrome 的程序克隆留下 ${created.length} 份没有删：一次启动只做一份，这期间另有 Chrome 起来又退出了，分不清是谁的` }
  return { remove: created }
}

export interface ChromeClones {
  readonly list: () => string[]
  /** 删掉点名的几份，交回没删成的说明 */
  readonly remove: (names: readonly string[]) => string[]
}

/** dir 是放克隆的目录 */
export function chromeClones(dir: string): ChromeClones {
  return {
    list: () => existsSync(dir) ? readdirSync(dir) : [],
    remove: (names) => {
      const notes: string[] = []
      for (const name of names) {
        const path = join(dir, name)
        const stats = lstatSync(path, { throwIfNoEntry: false })
        if (stats === undefined)
          continue
        if (!stats.isDirectory() || readdirSync(path).join('/') !== CLONE_CONTENT) {
          notes.push(`Chrome 的程序克隆 ${name} 的样子与预期不符，没有删`)
          continue
        }
        rmSync(path, { recursive: true })
      }
      return notes
    },
  }
}

/** 本机放克隆的目录：系统按用户给的临时目录的旁边（不看 TMPDIR，测试的运行器会改它） */
export function installedChromeClones(): ChromeClones {
  const temporary = execFileSync('/usr/bin/getconf', ['DARWIN_USER_TEMP_DIR'], { encoding: 'utf8' }).trim()
  return chromeClones(join(dirname(temporary), 'X/com.google.Chrome.code_sign_clone'))
}

/**
 * 强制结束、全部退出之后，删掉这次启动留下的；交回没删的说明。clones 为空时（不是 macOS 的 chrome 渠道）什么也不做。
 * 读不出、删不成也只写进说明：清理不影响用例的结果，也不能丢掉这次结束的记录
 */
export function removeClonesOf(clones: ChromeClones | undefined, launch: CloningLaunch, readTable: () => readonly ProcessRow[]): string[] {
  if (clones === undefined)
    return []
  try {
    // 先列目录、后读进程表：这之间起来的 Chrome 一定看得到
    const names = clones.list()
    const { remove, note } = clonesOfLaunch(launch, names, readTable())
    return note === undefined ? clones.remove(remove) : [note]
  }
  catch (error) {
    return [`Chrome 的程序克隆没有清理成：${error instanceof Error ? error.message : String(error)}`]
  }
}
