// Playwright：本机跑 Chromium、Chrome、WebKit，CI（Linux）另加 Edge（规范 §8.2）。
// 不用设备预设：它会改写 UA，而 Univer 按 UA 判断快捷键（M0 交接单）。
// 两种运行方式（P5 设计 §3.6）：
// - 本机模式：服务脚本起真实后端 + 数据库，托管前端的测试构建（生产构建加上 CSP 探针，P3 设计 §3.9、§3.10）；
// - 外部模式（E2E_BASE_URL）：测已经部署好的环境（容器 E2E 用生产镜像），测试数据直接写被测环境的库（E2E_DATABASE_URL）。
//   只依赖测试构建的用例（标签 @test-build）按标签排除，生产镜像里没有探针页。
import type { PlaywrightTestProject } from '@playwright/test'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { defineConfig } from '@playwright/test'
import { databaseUrl, e2eDatabaseName, e2eOrigin, pickFreePort } from './support/environment.ts'
import { managedOutputPath } from './support/managed-output.ts'

const CI = process.env.CI === 'true'
const output = managedOutputPath()
const externalBaseUrl = process.env.E2E_BASE_URL

// 配置在主进程与每个工作进程里都会执行一遍：本次运行的端口与测试库只在主进程里定一次，工作进程与服务脚本从环境变量继承。
// 端口按次挑选（审查 B9）：多个 worktree 同时跑 E2E 时各用各的端口，不会测到别人的服务；库名带主机的标识与主进程的进程号
if (externalBaseUrl === undefined) {
  process.env.E2E_PORT ??= String(await pickFreePort())
  process.env.E2E_DATABASE_URL ??= databaseUrl(e2eDatabaseName(process.pid))
}
else if (process.env.E2E_DATABASE_URL === undefined) {
  throw new Error('外部模式（E2E_BASE_URL）必须同时给出 E2E_DATABASE_URL：测试数据直接写被测环境的库')
}
const baseURL = externalBaseUrl ?? e2eOrigin()

/** 浏览器项目；E2E_BROWSERS（逗号分隔）可以只选其中几个（CI 的容器 E2E 只跑 chromium） */
const BROWSERS: Readonly<Record<string, PlaywrightTestProject['use']>> = {
  chromium: { browserName: 'chromium' },
  chrome: { browserName: 'chromium', channel: 'chrome' },
  webkit: { browserName: 'webkit' },
  // Edge 与 Chrome 同一个内核，本机再跑一遍意义不大，安装还要管理员权限；CI 的 Linux 机器上由 Playwright 自动安装
  msedge: { browserName: 'chromium', channel: 'msedge' },
}
const browsers = process.env.E2E_BROWSERS?.split(',') ?? ['chromium', 'chrome', 'webkit', ...(CI ? ['msedge'] : [])]
for (const name of browsers) {
  if (!Object.hasOwn(BROWSERS, name))
    throw new Error(`E2E_BROWSERS 里有不认识的浏览器：${name}（可选 ${Object.keys(BROWSERS).join('、')}）`)
}

/**
 * 只跑其中一段（托管 Mac 的 WebKit 拆两片，需求方 2026-12-05）。一次运行里浏览器项目在前，崩溃与重启项目依赖它们、排在后面，拆开之后：
 * - E2E_PART=browsers:<k>/<n>：只有浏览器项目，取 Playwright 分片的第 k 片（共 n 片，n ≥ 2）。崩溃与重启项目不在这一段：被依赖的项目
 *   不参与分片（Playwright 1.63 的 loadUtils 先摘下依赖项目再分片、之后整个放回），留着它们，每片都会把浏览器项目整个跑一遍；
 * - E2E_PART=after-browsers：只有崩溃与重启项目，不再依赖浏览器项目（工作流把这一段排在各片都通过之后，mac.yml 的 needs）。
 * 不设时一次跑全部（开发机与 CI 的原六项）。别的写法一律报错，不悄悄跑全部或少跑。用例、断言与时限都不变
 */
type E2EPart = { readonly kind: 'browsers', readonly shard: { readonly current: number, readonly total: number } } | { readonly kind: 'after-browsers' }

function e2ePart(value: string | undefined): E2EPart | undefined {
  if (value === undefined)
    return undefined
  if (value === 'after-browsers')
    return { kind: 'after-browsers' }
  const match = /^browsers:([1-9]\d*)\/([1-9]\d*)$/.exec(value)
  const current = Number(match?.[1])
  const total = Number(match?.[2])
  if (match === null || total < 2 || current > total)
    throw new Error(`E2E_PART 不认得：${JSON.stringify(value)}（可选 browsers:<k>/<n>，1 ≤ k ≤ n、n ≥ 2；after-browsers；不设时跑全部）`)
  return { kind: 'browsers', shard: { current, total } }
}

const part = e2ePart(process.env.E2E_PART)
/** 崩溃与重启项目要等的浏览器项目：只跑排在浏览器项目之后的一段时不等（它们在别的 job 里、已经通过） */
const awaitedBrowsers = part?.kind === 'after-browsers' ? [] : browsers

/** 强制结束后端的用例（US-M1-10）：单独一个项目，等全部浏览器项目跑完再执行，不打断别的用例 */
const RESTART_SPECS = /[\\/]deploy[\\/](?:restart|image-deployment)\.spec\.ts$/

/**
 * 结束整棵浏览器进程的崩溃用例（M4-P1 设计 §3.7，support/browser-crash.ts）：每个浏览器一个项目，一个工作进程，等全部浏览器项目跑完再执行——
 * macOS 上认 WebKit 的 WebContent 与 GPU 要求机器上只有这一个 Playwright WebKit 实例。外部模式（容器 E2E）只选通过公开产品流程
 * 写入与恢复的 production-recovery，不包含测试构建的底层探针。只跑崩溃用例：--project=crash-chromium --project=crash-chrome --project=crash-webkit --no-deps
 */
const CRASH_SPECS = /[\\/]crash[\\/][^\\/]+\.spec\.ts$/
const PRODUCTION_CRASH_SPECS = /[\\/]crash[\\/]production-recovery\.spec\.ts$/
const crashProjects = browsers.map(name => ({ name: `crash-${name}`, use: BROWSERS[name], testMatch: externalBaseUrl === undefined ? CRASH_SPECS : PRODUCTION_CRASH_SPECS, dependencies: awaitedBrowsers, workers: 1, timeout: 300_000 }))

// 重启用例本身用 chromium，与浏览器无关：CI 按浏览器分片之后，只在带 chromium 的那一片里跑一次，不必每片重来。
// 它强制结束后端，崩溃用例要用后端：等崩溃项目也跑完再执行，两者不同时跑
const restartProjects = browsers.includes('chromium')
  ? [{ name: 'restart', use: { browserName: 'chromium' as const }, testMatch: RESTART_SPECS, dependencies: [...awaitedBrowsers, ...crashProjects.map(project => project.name)], workers: 1, timeout: 120_000 }]
  : []

const browserProjects = browsers.map(name => ({
  name,
  use: BROWSERS[name],
  testIgnore: [RESTART_SPECS, CRASH_SPECS],
  // macOS 的独立持久资料目录仍共享原生 OPFS 根。跨进程删目录与 IDB 配额遍历相撞会让 NetworkProcess
  // 原生崩溃；命名空间只隔离数据，不能隔离遍历。独立用例排队，用例内的多页/多设备并发仍照常执行。
  ...(process.platform === 'darwin' && name === 'webkit' ? { workers: 1 } : {}),
}))

export default defineConfig({
  testDir: './specs',
  outputDir: output,
  forbidOnly: true,
  // 出现重试就记为不稳定，在当前 Phase 内修掉根因（规范 §8.4）。CI 上重试一次之后通过的用例（flaky）也让这次运行失败：
  // 原来只写进报告与注解、job 照样成功，M2-P6 第 2 片合并时 chrome 那一片的 admin/audit.spec.ts 就是这样，跨了三片没人发现
  // （第 6 片复核 M4）。重试仍然保留：它让失败的那一次留下 trace，便于查根因
  retries: CI ? 1 : 0,
  failOnFlakyTests: CI,
  reporter: [
    // 每次失败（含之后重试的那一次）当时就打印报错，收尾的汇总不再重复列出（Playwright 列表报告器的公开选项）：托管 Mac 第 5 轮的
    // WebKit 片在中途被受管运行器停下，没有走到汇总，日志里只有失败的标记、没有报错（需求方 2026-11-11 决定）
    ['list', { printFailuresInline: true }],
    ['html', { open: 'never', outputFolder: join(dirname(output), 'playwright-report') }],
    ['json', { outputFile: join(output, 'results.json') }],
    // CI 上把失败与不稳定的用例写成 GitHub 注解，不登录也能从运行结果里看到
    ...(CI ? [['github'] as const] : []),
  ],
  // 外部模式：按标签排除只依赖测试构建的用例（不是跳过：本机模式里照常执行）；被测环境里还没有 E2E 的管理员时先初始化
  ...(externalBaseUrl === undefined ? {} : { grepInvert: /@test-build/, globalSetup: './support/external-setup.ts' }),
  use: {
    baseURL,
    // 测试环境的 HTTPS 用 Caddy 自带的 CA，浏览器不信任
    ignoreHTTPSErrors: baseURL.startsWith('https:'),
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    ...(part?.kind === 'after-browsers' ? [] : browserProjects),
    ...(part?.kind === 'browsers'
      ? []
      : [
          ...crashProjects,
          // 只跑重启用例：--project restart --no-deps。命令行的 --grep 不作用于依赖的浏览器项目：它们照样全部执行。
          // 此项目固定一个工作进程：重复运行或多个部署文件也不互相打断后端；图片配额锁的压力检查同样独占实例。
          // 用例的时限放宽到 2 分钟：强制结束后等后端重新可用最多 1 分钟（support/api-process.ts），慢的机器上还要重新打开编辑器
          ...restartProjects,
        ]),
  ],
  // 只跑浏览器项目的一片时按 Playwright 的分片取（见上方 E2E_PART）
  ...(part?.kind === 'browsers' ? { shard: part.shard } : {}),
  // 服务脚本：建测试库、迁移、初始化管理员、启动后端托管测试构建；退出时删库（先执行 pnpm build 与 web 的 build:e2e）。
  // 后端的日志写进 test-results/e2e-server.log，不刷在测试输出里（support/serve.ts）
  webServer: externalBaseUrl === undefined
    ? {
        command: 'node support/serve.ts',
        url: `${baseURL}/api/health/ready`,
        // Playwright 启动服务时自动继承 process.env；显式展开会把凭据序列化进测试报告。
        // 不复用已经在运行的服务：可能是别的 worktree 的构建。启动前 Playwright 先确认这个端口上没有服务，有就直接失败
        reuseExistingServer: false,
        gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
        stdout: 'pipe',
        stderr: 'pipe',
        timeout: 120_000,
      }
    : undefined,
})
