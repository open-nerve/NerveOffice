// macOS 上 Google Chrome 每次启动给自己的程序包做一份克隆，放在用户的临时目录旁边（…/X/com.google.Chrome.code_sign_clone/code_sign_clone.XXXXXX），
// 程序在磁盘上更新之后仍能校验正在运行的签名；正常退出时自己删掉。崩溃工具（browser-crash.ts）以 SIGKILL 结束它，来不及删，就一直留着。
// 克隆与程序包共享数据块，Chrome 更新之后旧版本的那些就真占地方：2026-12-24 开发机上攒了 634 份、7 个版本，删掉之后多出约 14 GB。
// 所以每次结束之后删掉这一次启动留下的。只删认得准的：启动之前没有、启动之后新出现，并且这期间没有别的 Chrome 起来过——用户自己恰好这时打开
// Chrome，它的那一份不能删。认不准就留着，记进结束的报告。
// Playwright 自带的 Chromium 不做这份克隆；Edge 在 macOS 上没有跑。
import type { ProcessRow } from './browser-processes.ts'
import { execFileSync } from 'node:child_process'
import { closeSync, existsSync, lstatSync, openSync, readdirSync, readSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { isExited } from './browser-processes.ts'

const CHROME_EXECUTABLE = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const CLONE_NAME = /^code_sign_clone\.[A-Za-z0-9]{6}$/
/** 一份克隆里只有这一项 */
const CLONE_CONTENT = 'Google Chrome.app.bundle'
/** 克隆在启动几秒之后才建：比这次启动早不到这么久的别的 Chrome，它的克隆也可能在这次启动之后才出现 */
const CLONE_DELAY_MS = 30_000

export interface ClonesOfLaunch {
  /** 这次启动留下的，可以删 */
  readonly remove: readonly string[]
  /** 认不准、留着时的说明 */
  readonly note?: string
}

/** 别的 Chrome 的主进程：命令行就是安装的主程序、不带 --type=（辅助进程带），不是这次启动的，也没有退出 */
function isOtherChrome(row: ProcessRow, rootPid: number): boolean {
  return row.pid !== rootPid && !isExited(row) && (row.command === CHROME_EXECUTABLE || row.command.startsWith(`${CHROME_EXECUTABLE} `)) && !row.command.includes(' --type=')
}

/** 这次启动（before 是启动之前已有的）结束之后，after 里哪些是它留下的；table 是结束之后的进程表 */
export function clonesOfLaunch(launch: { readonly before: ReadonlySet<string>, readonly launchedAt: number, readonly rootPid: number }, after: readonly string[], table: readonly ProcessRow[]): ClonesOfLaunch {
  const created = after.filter(name => CLONE_NAME.test(name) && !launch.before.has(name))
  if (created.length === 0)
    return { remove: [] }
  const others = table.filter(row => isOtherChrome(row, launch.rootPid) && row.startedAt >= launch.launchedAt - CLONE_DELAY_MS)
  if (others.length > 0)
    return { remove: [], note: `Chrome 的程序克隆留下 ${created.length} 份没有删：这期间另有 Chrome 起来过（进程 ${others.map(row => row.pid).join('、')}），分不清是谁的` }
  return { remove: created }
}

export interface ChromeClones {
  readonly list: () => string[]
  /** 删掉点名的几份，交回没删成的说明 */
  readonly remove: (names: readonly string[]) => string[]
}

/** dir 是放克隆的目录，executable 是安装的主程序 */
export function chromeClones(dir: string, executable: string): ChromeClones {
  return {
    list: () => existsSync(dir) ? readdirSync(dir) : [],
    remove: (names) => {
      const notes: string[] = []
      for (const name of names) {
        const path = join(dir, name)
        const stats = lstatSync(path, { throwIfNoEntry: false })
        if (stats === undefined)
          continue
        if (!stats.isDirectory() || readdirSync(path).some(item => item !== CLONE_CONTENT)) {
          notes.push(`Chrome 的程序克隆 ${name} 的样子与预期不符，没有删`)
          continue
        }
        rmSync(path, { recursive: true })
      }
      // 克隆里的主程序是安装的那一个的硬链接。系统记着的是最近一次访问的路径：删掉克隆之后，用户正开着的 Chrome 的路径会指着已经不在的地方，
      // 直到再经安装的路径访问一次（2026-12-24 用自己的小程序实测）。所以这里读一次
      if (existsSync(executable)) {
        const file = openSync(executable, 'r')
        readSync(file, new Uint8Array(1), 0, 1, 0)
        closeSync(file)
      }
      return notes
    },
  }
}

/** 本机放克隆的目录：系统按用户给的临时目录的旁边（不看 TMPDIR，测试的运行器会改它） */
export function installedChromeClones(): ChromeClones {
  const temporary = execFileSync('/usr/bin/getconf', ['DARWIN_USER_TEMP_DIR'], { encoding: 'utf8' }).trim()
  return chromeClones(join(dirname(temporary), 'X/com.google.Chrome.code_sign_clone'), CHROME_EXECUTABLE)
}
