// pnpm verify 的步骤与编排（规范 §9）：本机合并前的门禁与 CI 执行同一套步骤。
// 编排是纯函数，执行命令的方式由调用方注入，便于测试。

export interface Step {
  id: string
  command: readonly string[]
}

/**
 * 分片：CI 上一个 job 跑完整套要三十多分钟，时限 45 分钟已经不宽裕（M2-P3 的实测 37 分钟），
 * 所以把 E2E 拆到按浏览器并行的 job 里。两个分片合起来与 `all` 完全相同，由 plan.test.ts 的用例守住。
 * - `no-e2e`：不构建、不跑 E2E 的部分；
 * - `e2e`：构建与 E2E（产物门禁、漏洞扫描留给 no-e2e，不重复执行）。
 *
 * 本机模式也能分片（M5-P8：GitHub 托管 Mac 照开发机的方式跑本机门禁，串行跑完接近托管 job 的时限）。
 * 本机的完整门禁要先启动开发数据库（DATABASE 一步），所以本机的两个分片都先执行它；原先只许与 `--ci` 一起给
 * （M2-P4 审查建议 7：分片不含 DATABASE，本机直接分片会连不上库）的理由因此不再成立。
 * 托管的 Apple 芯片 Mac 起不了 Docker，数据库由工作流按开发库的设置提供，带 `--external-db` 时本机模式不执行 DATABASE。
 */
export const PLAN_SCOPES = ['all', 'no-e2e', 'e2e'] as const

export type PlanScope = typeof PLAN_SCOPES[number]

/** 命令行给的字符串是不是分片的名字 */
export function isPlanScope(value: string): value is PlanScope {
  return (PLAN_SCOPES as readonly string[]).includes(value)
}

export interface PlanOptions {
  /** 只执行 lint、类型检查、单元测试与静态检查（供 pre-push 使用） */
  fast: boolean
  /** 在 CI 中执行：数据库由服务容器提供，另加漏洞扫描 */
  ci: boolean
  /** 本机也执行漏洞扫描（需要联网） */
  audit: boolean
  /** 分片（CI 与托管 Mac 的本机模式都可用）；省略为 `all` */
  scope?: PlanScope
  /**
   * 本机模式的数据库由外部提供，不执行 pnpm db:up（M5-P8：托管的 Apple 芯片 Mac 不能起 Docker，工作流用 Homebrew 的 PostgreSQL
   * 按开发库的版本、账号、库名、初始化参数与端口提供同一个库，mac-workflow.test.ts 核对）。省略为 false
   */
  externalDatabase?: boolean
}

export const VERIFY_USAGE = '用法：pnpm verify [--fast] [--audit] [--keep-going] [--scope=all|no-e2e|e2e] [--external-db]；CI：pnpm verify --ci [--scope=all|no-e2e|e2e]'

/** 命令行参数的解析结果：要么是一套可以执行的选项，要么是一句给用户的说明 */
export type ParsedArgs
  = { readonly ok: true, readonly options: PlanOptions, readonly keepGoing: boolean }
    | { readonly ok: false, readonly error: string }

const KNOWN_FLAGS: readonly string[] = ['--fast', '--ci', '--audit', '--keep-going', '--external-db']
const SCOPE_PREFIX = '--scope='

/** 解析 pnpm verify 的命令行参数（纯函数，由 cli.ts 调用；不认识的参数与用错的组合都在这里拦下）。 */
export function parseArgs(argv: readonly string[]): ParsedArgs {
  const args = new Set(argv)
  const unknown = [...args].filter(arg => !KNOWN_FLAGS.includes(arg) && !arg.startsWith(SCOPE_PREFIX))
  if (unknown.length > 0)
    return { ok: false, error: `未知的参数：${unknown.join(' ')}。${VERIFY_USAGE}` }

  const ci = args.has('--ci')
  const scopeArgs = [...args].filter(arg => arg.startsWith(SCOPE_PREFIX))
  const scope = scopeArgs.at(-1)?.slice(SCOPE_PREFIX.length) ?? 'all'
  if (!isPlanScope(scope))
    return { ok: false, error: `不认识的分片：${scope}（可选 ${PLAN_SCOPES.join('、')}）。${VERIFY_USAGE}` }
  // 快速门禁只有一套步骤（planSteps 先看 fast），与分片一起给时分片会被悄悄丢掉（M5-P8 S4 独立审查 M-1）
  if (args.has('--fast') && scope !== 'all')
    return { ok: false, error: `--fast 不分片：快速门禁只有一套步骤，不能与 --scope=${scope} 一起给。${VERIFY_USAGE}` }
  // CI 本来就不启动数据库，快速门禁不用数据库：这两种模式里给它会被悄悄忽略
  const externalDatabase = args.has('--external-db')
  if (externalDatabase && (ci || args.has('--fast')))
    return { ok: false, error: `--external-db 只用于本机模式的完整门禁与分片：CI 的数据库由服务容器提供，快速门禁不用数据库。${VERIFY_USAGE}` }
  return { ok: true, options: { fast: args.has('--fast'), ci, audit: args.has('--audit'), scope, externalDatabase }, keepGoing: args.has('--keep-going') }
}

export type StepStatus = 'passed' | 'failed' | 'skipped'

export interface StepResult {
  step: Step
  status: StepStatus
  durationMs: number
}

const LINT: Step = { id: 'lint', command: ['pnpm', 'lint'] }
const TYPECHECK: Step = { id: 'typecheck', command: ['pnpm', 'typecheck'] }
const UNIT: Step = { id: 'unit', command: ['pnpm', 'test'] }
// 门禁分三步执行（STATIC_GATES、ARTIFACT_GATES、AUDIT），合起来恰好是全部门禁（gates/run.ts 的 GATE_NAMES），各一次；
// 故事对照只在这里对仓库现状核对，必须留在静态门禁一步（--fast 也执行），由 plan.test.ts 核对（M2-P6 第 6 片复核第二批 M-1）
const STATIC_GATES: Step = { id: 'static-gates', command: ['node', 'tools/src/gates/cli.ts', 'pins', 'config', 'stories', 'migrations', 'schema'] }
const DATABASE: Step = { id: 'database', command: ['pnpm', 'db:up'] }
// 单元与集成测试合计的覆盖率（规范 §8.3），需要数据库；已经包含单元测试，完整模式不再单独执行单元测试。
// 本机的完整门禁在覆盖率的同一轮受管运行里接着跑测试资源工具的 Python 回归（M5R-M-21，D-10，coverage-resources.ts），不新增运行。
// CI 只跑覆盖率（2026-11-06 需求方决定）：GitHub 托管 VM 的全宿主 lsof 必有无法解释的记录，工具的严格校验在那里必然判不完整
// （ADR-024），这组用例也还没在 Linux 上兼容运行过；Linux 兼容运行与 CI 子集另行设计（DEF-080）。--fast（pre-push）都不含它
const LOCAL_TESTS: Step = { id: 'tests', command: ['pnpm', 'test:verify'] }
const CI_TESTS: Step = { id: 'tests', command: ['pnpm', 'test:coverage'] }
// 先删除旧产物，构建没有真正执行时，后面的产物检查会失败
const CLEAN: Step = { id: 'clean', command: ['pnpm', 'clean'] }
const BUILD: Step = { id: 'build', command: ['pnpm', 'build'] }
const ARTIFACT_GATES: Step = { id: 'artifact-gates', command: ['node', 'tools/src/gates/cli.ts', 'deps', 'licenses', 'artifacts', 'budgets'] }
const E2E: readonly Step[] = [
  // E2E 测的是测试构建：生产构建加上 CSP 探针（P3 设计 §3.9），输出到 dist-e2e，不影响产物门禁检查的生产构建
  { id: 'build-e2e', command: ['pnpm', '--filter', '@nerve-office/web', 'run', 'build:e2e'] },
  // 后端已经在 build 一步构建；E2E 的服务脚本自己建库、迁移、初始化管理员。
  // 经 e2e 包的 test 脚本运行：它按 @nerve-office/source 条件解析工作区的包（用例引用 contracts 的源码）；
  // 浏览器由 E2E_BROWSERS 决定（CI 的分片每个 job 一个浏览器）；托管 Mac 的 WebKit 另按 E2E_PART 拆段（playwright.config.ts）
  { id: 'e2e', command: ['pnpm', '--filter', '@nerve-office/e2e', 'run', 'test'] },
]
const AUDIT: Step = { id: 'audit', command: ['node', 'tools/src/gates/cli.ts', 'audit'] }

export function planSteps(options: PlanOptions): Step[] {
  const scope = options.scope ?? 'all'
  if (options.fast)
    return [LINT, TYPECHECK, UNIT, STATIC_GATES, ...(options.ci || options.audit ? [AUDIT] : [])]
  // 本机模式先启动开发数据库；CI 由服务容器提供，托管 Mac 由工作流提供（--external-db）
  const database = options.ci || options.externalDatabase === true ? [] : [DATABASE]
  // e2e 分片：只构建与跑 E2E。构建是 E2E 的前提，所以两个分片都构建（产物门禁只在 no-e2e 那片执行，不重复）；
  // 本机模式另先启动开发数据库（E2E 的服务脚本经它建库）
  if (scope === 'e2e')
    return [...database, CLEAN, BUILD, ...E2E]
  const steps = [LINT, TYPECHECK, STATIC_GATES, ...database, options.ci ? CI_TESTS : LOCAL_TESTS, CLEAN, BUILD, ARTIFACT_GATES]
  if (scope === 'all')
    steps.push(...E2E)
  if (options.ci || options.audit)
    steps.push(AUDIT)
  return steps
}

export function runSteps(steps: readonly Step[], execute: (step: Step) => number, options: { keepGoing: boolean, now: () => number }): StepResult[] {
  const results: StepResult[] = []
  let failed = false
  for (const step of steps) {
    if (failed && !options.keepGoing) {
      results.push({ step, status: 'skipped', durationMs: 0 })
      continue
    }
    const started = options.now()
    const exitCode = execute(step)
    const status: StepStatus = exitCode === 0 ? 'passed' : 'failed'
    failed ||= status === 'failed'
    results.push({ step, status, durationMs: options.now() - started })
  }
  return results
}

export function summarize(results: readonly StepResult[]): { ok: boolean, lines: string[] } {
  const lines = results.map(({ step, status, durationMs }) => {
    const label = `${step.id}（${step.command.join(' ')}）`
    if (status === 'skipped')
      return `- ${label}未执行`
    return `${status === 'passed' ? '✔' : '✖'} ${label}${(durationMs / 1000).toFixed(1)} 秒`
  })
  return { ok: results.every(r => r.status === 'passed'), lines }
}
