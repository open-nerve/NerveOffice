import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { parseContainerJson } from './container-e2e-json.ts'

/** calibration、selftest 是固定的小清单（M5-P6）；chromium、webkit 是这个浏览器的全套，跑哪些项目由 Playwright 配置定（M6-P4） */
export type LinuxSuite = 'calibration' | 'selftest' | 'chromium' | 'webkit'
const group = z.object({ name: z.enum(['calibration', 'stories', 'selftest']), count: z.number().int().positive().max(29), args: z.array(z.string().min(1)).min(1).max(16) }).strict()
const full = z.object({ browser: z.enum(['chromium', 'webkit']), workers: z.number().int().min(1).max(6) }).strict()
/** 一段跑完，或者 playwright.config.ts 的 E2E_PART 里的一段 */
const part = <Name extends string, Part extends string>(name: Name, value: Part) => full.extend({ browser: z.literal('webkit'), name: z.literal(name), part: z.literal(value) })
const profiles = z.object({
  version: z.literal(1),
  calibration: z.tuple([group.extend({ name: z.literal('calibration') }), group.extend({ name: z.literal('stories') })]),
  selftest: z.tuple([group.extend({ name: z.literal('selftest') })]),
  chromium: z.tuple([full.extend({ browser: z.literal('chromium'), name: z.literal('chromium') })]),
  webkit: z.tuple([part('webkit-1', 'browsers:1/3'), part('webkit-2', 'browsers:2/3'), part('webkit-3', 'browsers:3/3'), part('webkit-after', 'after-browsers')]),
}).strict().parse(parseContainerJson(readFileSync(new URL('../../test-resources/linux-browser-profiles.json', import.meta.url), 'utf8')))

export function linuxSuite(args: readonly string[]): LinuxSuite {
  if (args.length === 0)
    return 'calibration'
  const [suite] = args
  if (args.length === 1 && (suite === 'selftest' || suite === 'chromium' || suite === 'webkit'))
    return suite
  throw new Error('linux-browser-fixed-suite-only')
}

export const GIB = 1024 ** 3
const MINUTE = 60_000

/** 一轮的资源上限、对 Docker 内存的要求、采样的间隔、整轮的时限（runMs，null 为不另设）与多久记一次工作卷里的大目录（directoriesMs，null 为不记） */
const SMALL = { cpus: '3', memory: '4g', shm: '1g', databaseCpus: '1', databaseMemory: '512m', meterCpus: '0.1', limits: { daemonMemory: 6 * GIB, samplingMs: 2000, runMs: null, directoriesMs: null } }
// 全套：每个工作进程两个 CPU，同线上的一片（4 核两个工作进程）。时限比照线上整批的 90、120 分钟
const FULL = { cpus: '6', memory: '12g', shm: '2g', databaseCpus: '2', databaseMemory: '1g', meterCpus: '0.5' }
const RESOURCES = {
  calibration: SMALL,
  selftest: SMALL,
  chromium: { ...FULL, limits: { daemonMemory: 16 * GIB, samplingMs: 15_000, runMs: 90 * MINUTE, directoriesMs: MINUTE } },
  webkit: { ...FULL, limits: { daemonMemory: 16 * GIB, samplingMs: 15_000, runMs: 120 * MINUTE, directoriesMs: MINUTE } },
} satisfies Record<LinuxSuite, typeof SMALL | (typeof FULL & { limits: { daemonMemory: number, samplingMs: number, runMs: number, directoriesMs: number } })>

/**
 * 收到停止信号之后等容器里的入口自己退出多久：它把信号转给内层的 run.py，等它关掉浏览器、发布报告、登记清理，最多 90 秒
 * （linux_browser_guest.py 的 run_step）。外层 run.py 的 --stop-grace（package.json）再留出停其余容器、导出证据与删除环境的时间
 */
export const GUEST_EXIT_MS = 100_000

/** Docker 的内存够不够，不够时说清要调到多少。docker info 报的是虚拟机里的总量，比设置里给的少一点：给 8 GiB 时是 7.75 GiB */
export function memoryProblem(memory: number, required: number): string | undefined {
  const gib = (bytes: number): string => String(Math.round(bytes / GIB * 100) / 100)
  return memory >= required ? undefined : `Docker 的内存不够：现在 ${gib(memory)} GiB，这一项要 ${gib(required)} GiB。在 Docker Desktop 的设置里调到 ${gib(required + GIB)} GiB 以上再跑`
}

/** 跑过了整轮的时限；没开始跑或不设时限时都不算 */
export function overTime(startedAt: number | undefined, now: number, runMs: number | null): boolean {
  return startedAt !== undefined && runMs !== null && now - startedAt > runMs
}

/** v1.64.1-noble 的 linux/arm64 一份。与工作区目录里的 @playwright/test 一起升级：版本不同时，里面的浏览器它找不到（ADR-002） */
export const PLAYWRIGHT_IMAGE = 'mcr.microsoft.com/playwright@sha256:f609973e8fd93f38a5ddfd706a65805294247dae8d81b2541c0afe2787746197'
export const NODE_IMAGE = 'node:24.21.0-bookworm-slim@sha256:0e0ff40c39bc087845bfb27465a0df4ea419520094bc35842ff83dd8cbe6f9b6'
export const DATABASE_IMAGE = 'postgres:18.7-alpine@sha256:0115267ab5a509022df9319c77be365cef335adb71556c75f60f5360ee247e71'

export const linuxEnvironmentFile = (scratch: string) => `${scratch}/tmp/linux-browser/runtime.env`

export function browserPlan(project: string, scratch: string, labels: readonly string[], suite: LinuxSuite = 'calibration') {
  const common = ['create', '--pull=never', '--platform=linux/arm64', ...labels.flatMap(label => ['--label', label])]
  const { cpus, memory, shm, databaseCpus, databaseMemory, meterCpus, limits } = RESOURCES[suite]
  return {
    limits,
    groups: profiles[suite],
    runner: [...common, '--name', `${project}-runner`, '--network', `${project}_default`, `--cpus=${cpus}`, `--memory=${memory}`, `--memory-swap=${memory}`, `--shm-size=${shm}`, '--volume', `${project}_assets:/owned`, '--mount', `type=volume,source=${project}_assets,target=/opt/node,volume-subpath=node,readonly`, '--workdir=/owned/source', '--env-file', linuxEnvironmentFile(scratch), '--env=PATH=/owned/pnpm/bin:/opt/node/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin', '--env=PLAYWRIGHT_BROWSERS_PATH=/ms-playwright', '--env=PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1', '--env=TMPDIR=/owned/tmp', '--env=TMP=/owned/tmp', '--env=TEMP=/owned/tmp', '--env=npm_config_cache=/owned/npm-cache', '--env=XDG_CACHE_HOME=/owned/cache', PLAYWRIGHT_IMAGE, '/bin/sh', '/owned/source/tools/test-resources/linux-browser-bootstrap.sh', suite],
    preparation: [...common, '--name', `${project}-node`, '--network=none', '--cpus=1', '--memory=512m', '--memory-swap=512m', '--volume', `${project}_assets:/owned`, NODE_IMAGE, '/bin/sh', '-eu', '-c', 'mkdir -p /owned/node /owned/source /owned/evidence /owned/tmp; cp -a /usr/local/. /owned/node/'],
    meter: [...common, '--name', `${project}-meter`, '--network=none', '--read-only', `--cpus=${meterCpus}`, '--memory=64m', '--memory-swap=64m', '--volume', `${project}_assets:/owned:ro`, '--volume', `${project}_pgdata:/database:ro`, NODE_IMAGE, 'sleep', 'infinity'],
    database: [...common, '--name', `${project}-db`, '--network', `${project}_default`, '--network-alias=db', `--cpus=${databaseCpus}`, `--memory=${databaseMemory}`, `--memory-swap=${databaseMemory}`, '--env-file', linuxEnvironmentFile(scratch), '--volume', `${project}_pgdata:/var/lib/postgresql`, '--health-cmd=pg_isready -U postgres -d postgres', '--health-interval=2s', '--health-timeout=2s', '--health-retries=30', DATABASE_IMAGE],
  }
}

export interface BudgetSample {
  scratch: number
  workspace: number
  writable: number
  database: number
  image: number
  available: number
}
export function budgetProblem(sample: BudgetSample): string | undefined {
  if ([sample.scratch, sample.workspace, sample.writable, sample.database, sample.image, sample.available].some(value => !Number.isSafeInteger(value) || value < 0))
    return 'measurement-invalid'
  if (sample.available < 12 * GIB)
    return 'disk-reserve'
  if (sample.scratch + sample.workspace + sample.writable + sample.database + sample.image >= 16 * GIB)
    return 'environment-budget'
  return undefined
}

export interface LinuxSteps {
  body: () => Promise<number>
  quiesce: () => Promise<boolean>
  close: () => Promise<boolean>
  collect: () => Promise<{ safeToRelease: boolean, passed: boolean }>
  release: (closed: boolean) => Promise<boolean>
}
export function guestExitStatus(client: number, guest: { running: boolean, exit: number, oom: boolean }): number {
  return client !== 0 ? client : guest.running || guest.exit !== 0 || guest.oom ? 1 : 0
}
export async function withLinuxCleanup(steps: LinuxSteps) {
  let status = 1
  let closed = false
  let cacheHandled = false
  const errors: string[] = []
  try {
    status = await steps.body()
  }
  catch {
    errors.push('execution-failed')
  }
  let quiescent = false
  try {
    quiescent = await steps.quiesce()
  }
  catch {
    errors.push('container-quiesce-error')
  }
  if (!quiescent) {
    errors.push('container-not-quiescent')
  }
  else {
    let safe = false
    try {
      const evidence = await steps.collect()
      safe = evidence.safeToRelease
      if (!evidence.passed)
        errors.push('evidence-not-passed')
    }
    catch {
      errors.push('evidence-rejected')
    }
    if (safe) {
      try {
        closed = await steps.close()
      }
      catch {
        errors.push('container-close-error')
      }
    }
  }
  if (!closed)
    errors.push('container-not-closed')
  try {
    cacheHandled = await steps.release(closed)
  }
  catch {
    errors.push('image-release-error')
  }
  if (!cacheHandled)
    errors.push('image-not-handled')
  return { status: status === 0 && errors.length > 0 ? 1 : status, errors, closed, cacheHandled }
}

/** A failed sample must not leave the read-only meter alive. */
export async function stopWithMeter(steps: { writers: readonly (() => void)[], measure: () => Promise<void>, meter: () => void }): Promise<void> {
  try {
    let failed = false
    for (const stop of steps.writers) {
      try {
        stop()
      }
      catch {
        failed = true
      }
    }
    if (failed)
      throw new Error('linux-writers-not-stopped')
    await steps.measure()
  }
  finally {
    steps.meter()
  }
}
