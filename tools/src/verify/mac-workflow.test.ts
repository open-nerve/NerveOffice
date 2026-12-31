// 托管 Mac 的接线（M5-P8 S4/S5，DEF-074；P8 设计 §4 的“Mac 工作流结构”）：mac.yml 照开发机的方式在托管的 Apple 芯片 Mac 上跑本机完整门禁。
// 接受依据是“两片合起来恰好是本机完整门禁（数据库由工作流提供）、本机的三个浏览器都跑、数据库与开发库同版本同设置、资源工具是严格本机模式”。
// 只管 Apple 芯片，Intel 版不在范围内（需求方 2026-11-07 决定）。Apple 芯片版不能起 Docker（S3 探测），数据库改由 Homebrew 的 PostgreSQL 提供；
// 生产容器 E2E 不在 Mac 上跑（Linux CI 照旧覆盖，需求方 2026-11-10 裁决接受 Mac 上不跑这部分，DEF-074）。
// plan.test.ts 只在 plan 层证明两片等价；这里解析工作流本身，与 plan.ts、E2E 的浏览器表、开发库的编排核对，并拦下让检查悄悄少跑的写法
// （与 ci-workflow.test.ts 用同一套判断，S4 独立审查 I-1）。
// M6-P2 S10 起另有 safari job：先探测托管 Mac 能不能跑真实 Safari 的页面自检，能跑就跑文字文档的全部几步（S10 spec §6；M6-P4 S8 起六步）。门禁各 job 的断言
// 只作用于门禁的 job；safari job 的接线另核对（safariJobProblems），起数据库、换 python3、不起 Docker、本机模式、收尾的探测与上传与门禁同样要求。
// M6-P2 S11 起 WebKit 拆两片（需求方 2026-12-05：托管 Mac 上连续起约一千个 WebKit 浏览器之后各种操作一次停十几秒，#13～#15）：浏览器项目按
// Playwright 的分片各跑一半，崩溃项目排在两片都通过之后（e2eAssignmentProblems 核对每个浏览器的用例恰好跑一次）；跑 WebKit 的 job 另在后台
// 每 5 分钟按进程名记一次系统进程的个数与内存（processSamplingProblems）；记录器只作观测，它的两步出错不挡检查（continue-on-error，
// 除它们之外只有下面核对网络的一步可以带，独立审查 B 的 M-3）。用例、断言与时限不变。
// M6-P3 S9 起每个 job 开头把虚拟机的网络地址固定住、收尾核对没有断过（需求方 2026-12-25，networkProblems）：托管 Mac 的地址租约只有一小时，
// 到期时网络真的断开两三秒，正好在联网的用例就失败（M5-P8 第 5 轮、#11、#13、#22）。
// M6-P6 S7 起 safari job 在探测之前先把 Safari 启动一次（safariWarmProblems）：第一次启动时整台机器会停几秒，会话保护读进程表超过时限就停下探测（#29）。
import type { Job, Step, Workflow } from './workflow.test-support.ts'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { z } from 'zod'
import { readText } from '../shared/repo.ts'
import { parseArgs, planSteps } from './plan.ts'
import { parseWorkflow, PLAYWRIGHT_CONFIG, playwrightBrowsers, runsChecks, stepLabel, verifyArgs, workflowWith } from './workflow.test-support.ts'

const WORKFLOW = '.github/workflows/mac.yml'
const RUNNER = 'macos-26'
/** 推送触发的分支：当期 Phase 的唯一分支（ADR-026 的 M6 附录：M6 各 Phase 要跑托管 Mac 时改为当期分支） */
const PHASE_BRANCH = 'm6-p6-closeout'
/** 开发库的编排：开发机的 pnpm db:up 用它起数据库，托管 Mac 照它的版本与设置提供同一个库 */
const DEV_COMPOSE = 'deploy/dev/compose.yaml'
// eslint-disable-next-line no-template-curly-in-string -- GitHub Actions 的表达式原文，不是模板字符串
const MATRIX_BROWSER = '${{ matrix.browser }}'
// eslint-disable-next-line no-template-curly-in-string -- GitHub Actions 的表达式原文，不是模板字符串
const MATRIX_SHARD = '${{ matrix.shard }}'
// eslint-disable-next-line no-template-curly-in-string -- GitHub Actions 的表达式原文，与 ci.yml 的迁移门禁基准相同
const MIGRATIONS_BASE = '${{ github.event_name == \'push\' && github.event.before || \'\' }}'
/** e2e 的矩阵那一片、WebKit 的分片执行检查的那几行（各恰好一处，供在内存里改工作流的用例定位） */
const E2E_MATRIX_RUN = `          E2E_BROWSERS: ${MATRIX_BROWSER}\n        run: pnpm verify --keep-going --scope=e2e --external-db`
const WEBKIT_SHARD_RUN = `          E2E_PART: browsers:${MATRIX_SHARD}/2\n        run: pnpm verify --keep-going --scope=e2e --external-db`
/** 资源工具的托管策略开关：托管 Mac 用严格本机模式，工作流里任何一层都不能设（S4 计划 §2） */
const RESOURCE_POLICY_VARIABLES: readonly string[] = ['NERVE_TEST_RESOURCE_POLICY', 'NERVE_TEST_LSOF_MODE']
/** 起数据库那一步里必须有的写法：装与开发库同一大版本的公式、照开发库的初始化参数与认证方式、只监听本机、版本不同就失败 */
const DATABASE_SETUP_FRAGMENTS: readonly string[] = [
  // eslint-disable-next-line no-template-curly-in-string -- shell 的参数展开原文（取大版本号），不是模板字符串
  'brew install "postgresql@${POSTGRES_VERSION%%.*}"',
  ' $POSTGRES_INITDB_ARGS',
  '--auth-local=trust --auth-host=scram-sha-256',
  '-c listen_addresses=127.0.0.1',
  // Homebrew 的版本串带后缀（“18.6 (Homebrew)”，S3 探测），比较第一个空格之前的部分
  // eslint-disable-next-line no-template-curly-in-string -- shell 的参数展开原文，不是模板字符串
  'test "${version%% *}" = "$POSTGRES_VERSION"',
]

/**
 * 执行 E2E 的 job：e2e 是 Chromium、Chrome 各一片；WebKit 拆两片（需求方 2026-12-05）——e2e-webkit 是浏览器项目的两片，
 * e2e-webkit-crash 是崩溃项目（这片没有重启项目，它只在 Chromium 那片），排在两片都通过之后
 */
const E2E_JOBS: readonly string[] = ['e2e', 'e2e-webkit', 'e2e-webkit-crash']
/** 执行门禁的 job：各有一步 pnpm verify，verify 是 no-e2e 那片，其余是 e2e 分片；合起来是本机完整门禁 */
const GATE_JOBS: readonly string[] = ['verify', ...E2E_JOBS]
/** 各门禁 job 的分片（job:分片） */
const GATE_SCOPES: readonly string[] = GATE_JOBS.map(id => `${id}:${id === 'verify' ? 'no-e2e' : 'e2e'}`)
/** 只跑浏览器项目之后的一段：崩溃与重启项目（playwright.config.ts 的 E2E_PART） */
const AFTER_BROWSERS = 'after-browsers'
/** 系统进程的记录（ci_mac_processes.py，需求方 2026-12-05）：跑 WebKit 的 job 在检查之前开始、之后停止，记录随产物上传 */
const PROCESS_SAMPLES = 'tests/e2e/process-samples'
const PROCESS_SAMPLING_START = `python3 -B tools/test-resources/ci_mac_processes.py start ${PROCESS_SAMPLES}`
const PROCESS_SAMPLING_STOP = `python3 -B tools/test-resources/ci_mac_processes.py stop ${PROCESS_SAMPLES}`
/**
 * 固定网络地址（ci_mac_network.py，需求方 2026-12-25）：每个 job 在做事之前固定一次、之后核对一次，写法都相同。状态文件只留在这台机器上，
 * 里面有地址，不进产物
 */
const NETWORK_PIN = 'python3 -B tools/test-resources/ci_mac_network.py pin "$RUNNER_TEMP/mac-network.json"'
const NETWORK_CHECK = 'python3 -B tools/test-resources/ci_mac_network.py check "$RUNNER_TEMP/mac-network.json"'
/** 真实 Safari 的 job（M6-P2 S10 spec §6）：先探测，能跑就跑文字文档的全部几步（M6-P4 S8 起六步） */
const SAFARI_JOB = 'safari'
/** 探测之前先把 Safari 启动一次，等这台机器缓过来（ci_mac_safari.py，M6-P6 S7） */
const SAFARI_WARM = 'python3 -B tools/test-resources/ci_mac_safari.py warm'
/** E2E 的包：safari:probe、safari:selftest 两个脚本在它的 package.json 里 */
const E2E_PACKAGE = 'tests/e2e/package.json'
/** 自检的计划：文字文档的几步是它的 DOC_SELFTEST_STEPS（S10 spec §5） */
const SELFTEST_PLAN = 'tests/e2e/support/selftest-plan.ts'
/** 自检按探测的结论执行 */
const PROBE_USABLE = 'steps.probe.outputs.usable == \'true\''
// eslint-disable-next-line no-template-curly-in-string -- GitHub Actions 的表达式原文，不是模板字符串
const PROBE_USABLE_OUTPUT = '${{ steps.probe.outputs.usable }}'
/**
 * 探测之后、自检之前的一步：探测交回了结论（usable 是 true 或 false）才往下走，没有就失败——拿不到结论时自检的条件为假、悄悄跳过，job 却是绿的
 * （S10 第三批独立审查 M-2）。结论经 env 交给脚本，不直接写进脚本
 */
const CONCLUSION_CHECK = [
  'case "$USABLE" in',
  '  true|false) echo "探测的结论：usable=$USABLE" ;;',
  '  *) echo "::error title=真实 Safari 探测::探测没有交回结论（usable=$USABLE），不知道该不该跑自检"; exit 1 ;;',
  'esac',
].join('\n')
/** 两个包脚本在工作流里认得的参数（safari/probe.ts、safari/selftest.ts 的子集）：每个最多一次，秒数是整数；别的词一律不认 */
const PROBE_VALUE_OPTIONS: readonly string[] = ['--idle', '--idle-wait', '--timeout']
const SELFTEST_FLAG_OPTIONS: readonly string[] = ['--front']
const SELFTEST_VALUE_OPTIONS: readonly string[] = ['--idle', '--idle-wait', '--timeout', '--steps']

/**
 * 自检计划里文字文档的几步（DOC_SELFTEST_STEPS 的 id，按顺序）：托管 Mac 跑的就是它们，P3、P4 往里加步骤时工作流要跟着改。
 * 块里每个非空行都得是一行一步（`  { id: '…', … },`，里面没有别的花括号）；拆成几行、一行写两步、展开别的数组都报错，
 * 不悄悄少几步（S11 审查 C M-2）
 */
function docSelftestStepIds(source: string): string[] {
  const block = /^export const DOC_SELFTEST_STEPS\b[^=]*= \[\n([\s\S]*?)^\]$/m.exec(source)?.[1]
  if (block === undefined)
    throw new Error(`${SELFTEST_PLAN} 里找不到 export const DOC_SELFTEST_STEPS = [ … ]：改了写法，同步这里的解析`)
  return block.split('\n').filter(line => line.trim() !== '').map((line) => {
    const id = /^ {2}\{ id: '([\w-]+)',[^{}]*\},$/.exec(line)?.[1]
    if (id === undefined)
      throw new Error(`${SELFTEST_PLAN} 的 DOC_SELFTEST_STEPS 里这一行不是一行一步的写法（${line.trim()}）：改了写法，同步这里的解析`)
    return id
  })
}

/** 自检跑的几步：自检计划里文字文档的全部几步 */
const DOC_STEPS = docSelftestStepIds(readText(SELFTEST_PLAN)).join(',')

const workflow = parseWorkflow(readText(WORKFLOW))

const composeSchema = z.object({
  services: z.object({
    postgres: z.object({
      image: z.string(),
      // 严格：开发库的编排多了别的设置（例如认证方式），托管 Mac 要跟着照做，这里先失败
      environment: z.strictObject({ POSTGRES_USER: z.string(), POSTGRES_PASSWORD: z.string(), POSTGRES_DB: z.string(), POSTGRES_INITDB_ARGS: z.string() }),
      ports: z.array(z.string()),
    }).loose(),
  }).loose(),
}).loose()

/** 开发库的版本、账号、库名、初始化参数与端口，写成托管 Mac 起数据库那一步的环境变量 */
function devDatabase(): Record<string, string> {
  const postgres = composeSchema.parse(parse(readText(DEV_COMPOSE))).services.postgres
  const version = /^postgres:(\d+\.\d+)-alpine@sha256:[0-9a-f]{64}$/.exec(postgres.image)?.[1]
  const port = postgres.ports.length === 1 ? /^127\.0\.0\.1:(\d+):5432$/.exec(postgres.ports[0] ?? '')?.[1] : undefined
  if (version === undefined || port === undefined)
    throw new Error(`${DEV_COMPOSE} 的镜像或端口改了写法，同步这里的解析`)
  return { POSTGRES_VERSION: version, ...postgres.environment, POSTGRES_PORT: port }
}

/** 托管 Mac 上本机模式的完整门禁：数据库由工作流提供（--external-db），其余与开发机的 pnpm verify 相同 */
function hostedLocalPlan(): string[] {
  const parsed = parseArgs(['--external-db'])
  if (!parsed.ok)
    throw new Error(`pnpm verify --external-db 解析失败：${parsed.error}`)
  return planSteps(parsed.options).map(step => step.id)
}

/**
 * 工作流的分片与托管 Mac 上本机完整的一套是否等价：每一处 pnpm verify 都用 parseArgs 解析，拿解析出的全部选项算出这个 job 真正执行的步骤，
 * 各个 job 合起来与 pnpm verify --external-db 比较。两片都清理与构建，重复的只有这两步（plan.test.ts）。
 * 返回不等价之处的说明，等价时为空
 */
function shardingProblems(text: string): string[] {
  const runs = Object.entries(parseWorkflow(text).jobs).flatMap(([id, job]) => verifyArgs(job).map(args => ({ id, parsed: parseArgs(args) })))
  const problems: string[] = []
  const shards: { readonly id: string, readonly scope: string, readonly steps: readonly string[] }[] = []
  for (const { id, parsed } of runs) {
    if (!parsed.ok) {
      problems.push(`${id}：pnpm verify 不认得这些参数（${parsed.error}）`)
      continue
    }
    if (parsed.options.ci) {
      problems.push(`${id}：托管 Mac 照本机模式运行，不带 --ci`)
      continue
    }
    if (parsed.options.externalDatabase !== true)
      problems.push(`${id}：托管 Mac 的数据库由工作流提供（Homebrew 的 PostgreSQL），要带 --external-db；不带就先执行 pnpm db:up，托管 Mac 上没有 Docker`)
    shards.push({ id, scope: parsed.options.scope ?? 'all', steps: planSteps(parsed.options).map(step => step.id) })
  }
  const scopes = shards.map(shard => `${shard.id}:${shard.scope}`)
  if (scopes.join(' ') !== GATE_SCOPES.join(' '))
    problems.push(`分片应为 ${GATE_SCOPES.join('、')}，实际是 ${scopes.join('、') || '（没有）'}`)
  const expected = new Set(hostedLocalPlan())
  const actual = new Set(shards.flatMap(shard => shard.steps))
  const missing = [...expected].filter(id => !actual.has(id))
  const extra = [...actual].filter(id => !expected.has(id))
  if (missing.length > 0 || extra.length > 0)
    problems.push(`各分片合起来与本机完整的一套不同：少了 ${missing.join('、') || '（无）'}，多了 ${extra.join('、') || '（无）'}`)
  return problems
}

/** playwright.config.ts 里不设 E2E_BROWSERS 时本机默认跑的浏览器（CI 另加的不算） */
function localDefaultBrowsers(source: string): string[] {
  const list = /^const browsers = process\.env\.E2E_BROWSERS\?\.split\(','\) \?\? \[((?:'\w+', )+)\.\.\.\(CI \? \['\w+'\] : \[\]\)\]$/m.exec(source)?.[1]
  if (list === undefined)
    throw new Error(`${PLAYWRIGHT_CONFIG} 里找不到默认浏览器的写法：改了写法，同步这里的解析`)
  return [...list.matchAll(/'(\w+)'/g)].map(match => match[1] ?? '')
}

/** 一个 E2E 的 job 在矩阵的一个组合里跑什么：浏览器（E2E_BROWSERS）、哪一段（E2E_PART，不设时为全部）、装了哪些浏览器、排在哪些 job 之后 */
interface E2EAssignment {
  readonly job: string
  /** job 与矩阵的组合（报错与布局用） */
  readonly label: string
  readonly browsers: readonly string[]
  readonly part: string | undefined
  readonly installed: readonly string[]
  readonly needs: readonly string[]
}

const matrixValuesSchema = z.record(z.string(), z.array(z.union([z.string(), z.number()])))

/** 一个 job 的矩阵展开成各个组合：只认每个键一个数组（不用 include、exclude，写了就报错）；没有矩阵时是一个空组合 */
function matrixCombinations(id: string, job: Job): Readonly<Record<string, string>>[] {
  const matrix = job.strategy?.matrix
  if (matrix === undefined)
    return [{}]
  const parsed = matrixValuesSchema.safeParse(matrix)
  if (!parsed.success || 'include' in matrix || 'exclude' in matrix)
    throw new Error(`${id} 的矩阵只认“每个键一个数组”的写法（不用 include、exclude）：改了写法，同步这里的展开`)
  return Object.entries(parsed.data).reduce<Readonly<Record<string, string>>[]>(
    (combinations, [key, values]) => combinations.flatMap(combination => values.map(value => ({ ...combination, [key]: String(value) }))),
    [{}],
  )
}

/** 把 ${{ matrix.<键> }} 换成这个组合的值；组合里没有的键原样留下（随后的核对对不上） */
function withMatrix(text: string, combination: Readonly<Record<string, string>>): string {
  return text.replace(/\$\{\{ matrix\.(\w+) \}\}/g, (whole, key: string) => combination[key] ?? whole)
}

/** 执行 E2E 的 job（pnpm verify --scope=e2e）在矩阵的每个组合里跑什么 */
function e2eAssignments(parsed: Workflow): E2EAssignment[] {
  return Object.entries(parsed.jobs).flatMap(([id, job]) => {
    if (!verifyArgs(job).some(args => args.includes('--scope=e2e')))
      return []
    const checking = job.steps.filter(step => runsChecks(step))
    const env = checking.length === 1 ? checking[0]?.env ?? {} : {}
    const needs = job.needs === undefined ? [] : [job.needs].flat()
    return matrixCombinations(id, job).map((combination) => {
      const values = Object.values(combination)
      const browsers = withMatrix(String(env.E2E_BROWSERS ?? ''), combination)
      const installed = job.steps.flatMap(step => /^pnpm --filter @nerve-office\/e2e exec playwright install (.+)$/.exec(withMatrix((step.run ?? '').trim(), combination))?.[1]?.split(/\s+/) ?? [])
      return {
        job: id,
        label: values.length === 0 ? id : `${id}（${values.join('、')}）`,
        browsers: browsers === '' ? [] : browsers.split(','),
        part: env.E2E_PART === undefined ? undefined : withMatrix(String(env.E2E_PART), combination),
        installed,
        needs,
      }
    })
  })
}

/**
 * E2E 的几个 job 合起来是否恰好跑本机默认的全部浏览器、每条用例恰好跑一次（WebKit 拆片，需求方 2026-12-05）：每片只跑一个浏览器、装的就是它；
 * 每个浏览器要么一片跑全部（不设 E2E_PART），要么浏览器项目分成 n ≥ 2 片（browsers:1/n…n/n 各一次）、崩溃与重启项目一段（after-browsers），
 * 这一段的 job 只排在这些分片的 job 之后（needs：分片都通过才跑，同原来依赖浏览器项目）。Playwright 的各片合起来恰好是浏览器项目、
 * after-browsers 恰好是崩溃与重启项目，由 tests/e2e/support/playwright-projects.test.ts 按实际列举核对。交回不对之处的说明，对时为空
 */
function e2eAssignmentProblems(text: string): string[] {
  const assignments = e2eAssignments(parseWorkflow(text))
  const local = localDefaultBrowsers(readText(PLAYWRIGHT_CONFIG))
  const problems: string[] = []
  for (const assignment of assignments) {
    if (assignment.browsers.length !== 1)
      problems.push(`${assignment.label}：每片只跑一个浏览器（E2E_BROWSERS 是 ${assignment.browsers.join(',') || '空的'}）`)
    if (assignment.installed.join(' ') !== assignment.browsers.join(' '))
      problems.push(`${assignment.label}：装的浏览器（${assignment.installed.join(' ') || '没有'}）与跑的（${assignment.browsers.join(' ') || '没有'}）不同`)
    if (assignment.part !== undefined && assignment.part !== AFTER_BROWSERS && !/^browsers:[1-9]\d*\/[1-9]\d*$/.test(assignment.part))
      problems.push(`${assignment.label}：不认得的 E2E_PART=${assignment.part}`)
    for (const browser of assignment.browsers) {
      if (!local.includes(browser))
        problems.push(`${assignment.label}：${browser} 不是本机默认的浏览器`)
    }
  }
  for (const browser of local) {
    const mine = assignments.filter(assignment => assignment.browsers.includes(browser))
    const whole = mine.filter(assignment => assignment.part === undefined)
    const shards = mine.filter(assignment => assignment.part?.startsWith('browsers:') === true)
    const after = mine.filter(assignment => assignment.part === AFTER_BROWSERS)
    if (whole.length === 1 && shards.length === 0 && after.length === 0)
      continue
    const last = after[0]
    if (whole.length !== 0 || shards.length < 2 || after.length !== 1 || last === undefined) {
      problems.push(`${browser}：要么一片跑全部，要么浏览器项目分成至少两片、崩溃与重启项目一段（实际跑全部的 ${whole.length} 片、浏览器项目的 ${shards.length} 片、之后的一段 ${after.length} 片）`)
      continue
    }
    const expected = shards.map((_, index) => `browsers:${index + 1}/${shards.length}`)
    const actual = shards.map(assignment => assignment.part ?? '').sort()
    if (actual.join(' ') !== [...expected].sort().join(' '))
      problems.push(`${browser} 的浏览器项目要恰好分成 ${expected.join('、')}（实际是 ${actual.join('、')}）`)
    const shardJobs = [...new Set(shards.map(assignment => assignment.job))].sort()
    if ([...last.needs].sort().join(' ') !== shardJobs.join(' '))
      problems.push(`${browser} 的崩溃与重启项目只排在浏览器项目各片之后（${last.job} 的 needs 应是 ${shardJobs.join('、')}，实际是 ${last.needs.join('、') || '没有'}）`)
  }
  return problems
}

/**
 * 系统进程的记录（需求方 2026-12-05）：跑 WebKit 的每个 job 在检查之前恰好一步开始记录（不带 if）、检查之后恰好一步停止记录
 * （if: always()：检查失败时也核对记录完整、留下记录），之后上传的产物带上记录；别的 job 不记。记录器只作观测：这两步都带
 * continue-on-error: true，出错时检查照常执行、这一片的结论不变（问题由 stop 的 warning 注解报出，独立审查 B 的 M-3）。
 * 交回不对之处的说明，对时为空
 */
function processSamplingProblems(parsed: Workflow): string[] {
  const webkitJobs = new Set(e2eAssignments(parsed).filter(assignment => assignment.browsers.includes('webkit')).map(assignment => assignment.job))
  const problems: string[] = []
  for (const [id, job] of Object.entries(parsed.jobs)) {
    const runs = job.steps.map(step => (step.run ?? '').trim())
    const mentions = runs.filter(run => run.includes('ci_mac_processes.py')).length
    if (!webkitJobs.has(id)) {
      if (mentions > 0)
        problems.push(`${id}：只在跑 WebKit 的 job 里记录系统进程`)
      continue
    }
    const start = runs.indexOf(PROCESS_SAMPLING_START)
    const stop = runs.indexOf(PROCESS_SAMPLING_STOP)
    if (start < 0 || stop < 0 || mentions !== 2) {
      problems.push(`${id}：要恰好一步开始记录（${PROCESS_SAMPLING_START}）与一步停止记录（${PROCESS_SAMPLING_STOP}）`)
      continue
    }
    const checking = job.steps.findIndex(step => runsChecks(step))
    if (start > checking)
      problems.push(`${id}：开始记录要在检查之前`)
    if (job.steps[start]?.if !== undefined)
      problems.push(`${id}：开始记录不带 if`)
    if (stop < checking)
      problems.push(`${id}：停止记录要在检查之后`)
    if (job.steps[stop]?.if !== 'always()')
      problems.push(`${id}：停止记录要总是执行（if: always()），检查失败时也核对记录完整、留下记录`)
    for (const [index, what] of [[start, '开始记录'], [stop, '停止记录']] as const) {
      if (job.steps[index]?.['continue-on-error'] !== true)
        problems.push(`${id}：${what}出错不挡检查（continue-on-error: true）`)
    }
    const upload = job.steps.findIndex(step => step.uses?.startsWith('actions/upload-artifact@') === true)
    const paths = (z.object({ path: z.string() }).loose().safeParse(job.steps[upload]?.with).data?.path ?? '').trim().split('\n').map(line => line.trim())
    if (upload < 0 || !paths.includes(`${PROCESS_SAMPLES}/`))
      problems.push(`${id}：上传的产物要带上 ${PROCESS_SAMPLES}/`)
    else if (upload < stop)
      problems.push(`${id}：上传要在停止记录之后`)
  }
  return problems
}

/**
 * 固定网络地址（需求方 2026-12-25）：每个 job 恰好一步固定，排在换 python3 之后、做事的几步（检查，或探测与自检）与起数据库之前；不带 if、
 * 不带 continue-on-error——没固定成的机器一小时后照样断网，停在开头，不带着它跑完两个多小时。恰好一步核对，排在做事的几步之后，总是执行；
 * 它只作观测，出错不挡检查。交回不对之处的说明，对时为空
 */
function networkProblems(parsed: Workflow): string[] {
  const problems: string[] = []
  for (const [id, job] of Object.entries(parsed.jobs)) {
    const runs = job.steps.map(step => (step.run ?? '').trim())
    const pin = runs.indexOf(NETWORK_PIN)
    const check = runs.indexOf(NETWORK_CHECK)
    if (pin < 0 || check < 0 || runs.filter(run => run.includes('ci_mac_network.py')).length !== 2) {
      problems.push(`${id}：要恰好一步固定网络地址（${NETWORK_PIN}）与一步核对（${NETWORK_CHECK}）`)
      continue
    }
    const working = job.steps.flatMap((step, index) => runsChecks(step) || e2eScriptOf(step) !== undefined ? [index] : [])
    const first = Math.min(...working, runs.findIndex(run => /\binitdb\b/.test(run)))
    if (pin < runs.findIndex(run => run.includes('/usr/bin/python3')) || pin > first)
      problems.push(`${id}：固定网络地址要在换 python3 之后、起数据库与做事之前`)
    if (check < Math.max(...working))
      problems.push(`${id}：核对网络要在做事之后`)
    if (job.steps[pin]?.if !== undefined || job.steps[pin]?.['continue-on-error'] !== undefined)
      problems.push(`${id}：固定网络地址总是执行、固定不成就停在这里（不带 if、不带 continue-on-error）`)
    if (job.steps[check]?.if !== 'always()' || job.steps[check]?.['continue-on-error'] !== true)
      problems.push(`${id}：核对网络总是执行、出错不挡检查（if: always()、continue-on-error: true）`)
  }
  return problems
}

function checkingStep(id: string): { index: number, step: Step } {
  const steps = workflow.jobs[id]?.steps ?? []
  const indexes = steps.flatMap((step, index) => runsChecks(step) ? [index] : [])
  expect(indexes, `${id} 恰好有一步执行检查`).toHaveLength(1)
  return { index: indexes[0]!, step: steps[indexes[0]!]! }
}

/** 一步执行的 E2E 包脚本：run 恰好一行 pnpm --filter @nerve-office/e2e run <脚本> <参数…>；不是时 undefined */
function e2eScriptOf(step: Step): { readonly script: string, readonly args: readonly string[] } | undefined {
  const lines = (step.run ?? '').split('\n').map(line => line.trim()).filter(line => line !== '')
  const words = lines.length === 1 ? (lines[0] ?? '').split(/\s+/) : []
  if (words.slice(0, 4).join(' ') !== 'pnpm --filter @nerve-office/e2e run')
    return undefined
  return { script: words[4] ?? '', args: words.slice(5) }
}

/** safari job 里探测与自检两步（各恰好一步） */
function safariSteps(): { readonly probe: { index: number, step: Step }, readonly selftest: { index: number, step: Step } } {
  const steps = workflow.jobs[SAFARI_JOB]?.steps ?? []
  const find = (script: string): { index: number, step: Step } => {
    const indexes = steps.flatMap((step, index) => e2eScriptOf(step)?.script === script ? [index] : [])
    expect(indexes, `${SAFARI_JOB} 恰好有一步 ${script}`).toHaveLength(1)
    return { index: indexes[0]!, step: steps[indexes[0]!]! }
  }
  return { probe: find('safari:probe'), selftest: find('safari:selftest') }
}

/**
 * 一个 job 里做事的几步：门禁的 job 是执行检查的那一步，safari job 是探测与自检（经 run.py 按 native 登记，照本机模式运行）。
 * 起数据库、记录开始时的环境在第一步之前，记录结束时的环境在最后一步之后
 */
function workSteps(id: string): readonly { index: number, step: Step }[] {
  if (id !== SAFARI_JOB)
    return [checkingStep(id)]
  const { probe, selftest } = safariSteps()
  return [probe, selftest]
}

function e2eScripts(): Readonly<Record<string, string>> {
  return z.object({ scripts: z.record(z.string(), z.string()) }).loose().parse(JSON.parse(readText(E2E_PACKAGE))).scripts
}

/** 包脚本最后一段经 run.py 按 native 登记运行 node safari/<文件>（前面可以先构建）；不是时交回说明 */
function nativeRunProblem(name: string, command: string | undefined, file: string): string | undefined {
  if (command === undefined)
    return `${E2E_PACKAGE} 里没有 ${name}`
  const last = command.split('&&').at(-1)?.trim() ?? ''
  return last.endsWith(`python3 ../../tools/test-resources/run.py native -- node safari/${file}`)
    ? undefined
    : `${name} 要经 run.py 按 native 登记运行 node safari/${file}（实际最后一段是 ${last}）`
}

/**
 * 一步包脚本在工作流里的参数：只认 flags（不带值）与 values（带一个值），每个最多出现一次（Node 的 parseArgs 取最后一次，写两次就悄悄改了），
 * 秒数的值是整数；别的词一律不认——`|| true`、`; exit 0` 这类让失败也算通过的写法就拦在这里（S10 第三批独立审查 M-1）。交回认得的参数或不对之处
 */
function scriptOptionsOf(args: readonly string[], flags: readonly string[], values: readonly string[]): { readonly options: ReadonlyMap<string, string | true> } | { readonly problem: string } {
  const options = new Map<string, string | true>()
  let index = 0
  while (index < args.length) {
    const word = args[index] ?? ''
    if (!flags.includes(word) && !values.includes(word))
      return { problem: `不认得 ${word}` }
    if (options.has(word))
      return { problem: `${word} 出现了不止一次` }
    if (flags.includes(word)) {
      options.set(word, true)
      index += 1
      continue
    }
    const value = args[index + 1]
    if (value === undefined)
      return { problem: `${word} 后面没有值` }
    if (word !== '--steps' && !/^\d+$/.test(value))
      return { problem: `${word} 的值要是秒数：${value}` }
    options.set(word, value)
    index += 2
  }
  return { options }
}

/**
 * safari job 的接线（M6-P2 S10 spec §6）：在托管的 Apple 芯片 Mac 上，先探测（id 为 probe，总是执行），核对探测交回了结论，能跑才跑自检
 * （if 按探测的输出）；自检带 --front、跑自检计划里文字文档的全部几步；两步的参数只有认得的几个。两个包脚本都经 run.py 按 native 登记
 * （会话保护守着桌面会话），别的步骤不绕过它们直接跑驱动。交回不对之处的说明，对时为空
 */
function safariJobProblems(text: string, scripts: Readonly<Record<string, string>> = e2eScripts()): string[] {
  const job = parseWorkflow(text).jobs[SAFARI_JOB]
  if (job === undefined)
    return [`没有 ${SAFARI_JOB} job`]
  const problems: string[] = []
  if (job['runs-on'] !== RUNNER)
    problems.push(`${SAFARI_JOB} 要在 ${RUNNER} 上运行`)
  const runs = job.steps.map((step, index) => ({ step, index, run: e2eScriptOf(step) }))
  const probes = runs.filter(item => item.run?.script === 'safari:probe')
  const selftests = runs.filter(item => item.run?.script === 'safari:selftest')
  const probe = probes[0]
  const selftest = selftests[0]
  if (probes.length !== 1 || selftests.length !== 1 || probe === undefined || selftest === undefined)
    return [...problems, `探测与自检要各恰好一步（实际 ${probes.length} 步、${selftests.length} 步）`]
  if (probe.step.id !== 'probe')
    problems.push('探测那一步的 id 要是 probe：自检按 steps.probe.outputs.usable 执行')
  if (probe.step.if !== undefined)
    problems.push('探测总是执行，不带 if')
  if (selftest.index < probe.index)
    problems.push('自检要在探测之后')
  if (selftest.step.if !== PROBE_USABLE)
    problems.push(`自检要按探测的结论执行（if: ${PROBE_USABLE}），实际是 ${String(selftest.step.if)}`)
  const probeOptions = scriptOptionsOf(probe.run?.args ?? [], [], PROBE_VALUE_OPTIONS)
  if ('problem' in probeOptions)
    problems.push(`探测的参数：${probeOptions.problem}`)
  const selftestOptions = scriptOptionsOf(selftest.run?.args ?? [], SELFTEST_FLAG_OPTIONS, SELFTEST_VALUE_OPTIONS)
  if ('problem' in selftestOptions) {
    problems.push(`自检的参数：${selftestOptions.problem}`)
  }
  else {
    if (selftestOptions.options.get('--front') !== true)
      problems.push('自检要带 --front：探测是在前台量的')
    if (selftestOptions.options.get('--steps') !== DOC_STEPS)
      problems.push(`自检跑自检计划里文字文档的全部几步：--steps ${DOC_STEPS}`)
  }
  const checks = job.steps.flatMap((step, index) => (step.run ?? '').trim() === CONCLUSION_CHECK ? [{ step, index }] : [])
  const check = checks[0]
  if (checks.length !== 1 || check === undefined || check.index < probe.index || check.index > selftest.index) {
    problems.push('探测之后、自检之前要恰好有一步核对探测交回了结论（usable 是 true 或 false），没有就失败')
  }
  else {
    if (check.step.if !== undefined)
      problems.push('核对结论那一步不带 if：探测出错时它随之跳过，job 照样失败')
    if (JSON.stringify(check.step.env) !== JSON.stringify({ USABLE: PROBE_USABLE_OUTPUT }))
      problems.push(`核对结论那一步经 env 读探测的输出（只有 USABLE: ${PROBE_USABLE_OUTPUT}）`)
  }
  for (const [name, file] of [['safari:probe', 'probe.ts'], ['safari:selftest', 'selftest.ts']] as const) {
    const problem = nativeRunProblem(name, scripts[name], file)
    if (problem !== undefined)
      problems.push(problem)
  }
  for (const { step, index } of runs) {
    if (index !== probe.index && index !== selftest.index && /safari[/:]|run\.py/.test(step.run ?? ''))
      problems.push(`${stepLabel(SAFARI_JOB, step)}：探测与自检只经 safari:probe、safari:selftest 两个包脚本`)
  }
  return problems
}

/**
 * 先启动一次 Safari（M6-P6 S7）：恰好一步，排在固定网络地址之后、探测之前。不带 if、不带 continue-on-error——机器没有缓过来就停在这里，
 * 不带着它进受会话保护的探测。别的 job 不启动 Safari。交回不对之处的说明，对时为空
 */
function safariWarmProblems(parsed: Workflow): string[] {
  const problems: string[] = []
  for (const [id, job] of Object.entries(parsed.jobs)) {
    if (id !== SAFARI_JOB && job.steps.some(step => (step.run ?? '').includes('ci_mac_safari.py')))
      problems.push(`${id}：只在 ${SAFARI_JOB} 里启动 Safari`)
  }
  const steps = parsed.jobs[SAFARI_JOB]?.steps ?? []
  const warms = steps.flatMap((step, index) => step.run?.trim() === SAFARI_WARM ? [index] : [])
  const warm = warms[0]
  if (warms.length !== 1 || warm === undefined)
    return [...problems, `要恰好一步先启动一次 Safari（${SAFARI_WARM}），实际 ${warms.length} 步`]
  if (warm < steps.findIndex(step => step.run?.trim() === NETWORK_PIN) || warm > steps.findIndex(step => e2eScriptOf(step)?.script === 'safari:probe'))
    problems.push('先启动一次 Safari 要在固定网络地址之后、探测之前')
  if (steps[warm]?.if !== undefined || steps[warm]?.['continue-on-error'] !== undefined)
    problems.push('先启动一次 Safari 总是执行、机器没有缓过来就停在这里（不带 if、不带 continue-on-error）')
  return problems
}

describe('M5-P8 托管 Mac 的接线：照开发机的方式跑本机完整门禁（DEF-074）', () => {
  it('只由推送本 Phase 的唯一分支与手动触发运行：不随 main 推送、不定时，不改 ci.yml 的原六项', () => {
    expect(workflow.on.push?.branches).toEqual([PHASE_BRANCH])
    expect(Object.keys(workflow.on).sort()).toEqual(['push', 'workflow_dispatch'])
  })

  it('门禁各 job 与 safari job 都在托管的 Apple 芯片 Mac 上运行：只管 Apple 芯片，Intel 版不在范围内（需求方 2026-11-07）', () => {
    expect(Object.keys(workflow.jobs)).toEqual([...GATE_JOBS, SAFARI_JOB])
    for (const [id, job] of Object.entries(workflow.jobs))
      expect(job['runs-on'], id).toBe(RUNNER)
  })

  it('托管 Mac 的完整门禁就是开发机的完整门禁去掉启动开发数据库一步（数据库由工作流提供）', () => {
    const local = parseArgs([])
    expect(local.ok).toBe(true)
    const steps = local.ok ? planSteps(local.options).map(step => step.id) : []
    expect(hostedLocalPlan()).toEqual(steps.filter(id => id !== 'database'))
  })

  it('门禁各 job 按工作流里真实的参数执行的步骤，合起来与本机完整的一套相同（verify 是 no-e2e，E2E 的几个 job 是 e2e）；都不带 --ci、都带 --external-db', () => {
    expect(shardingProblems(readText(WORKFLOW))).toEqual([])
  })

  it.each([
    ['no-e2e 那片改成 CI 模式（tests 只跑覆盖率）', 'run: pnpm verify --keep-going --scope=no-e2e --external-db', 'run: pnpm verify --ci --keep-going --scope=no-e2e', 'verify：托管 Mac 照本机模式运行，不带 --ci'],
    ['e2e 那片多了 --fast：只跑快速门禁', E2E_MATRIX_RUN, E2E_MATRIX_RUN.replace('pnpm verify ', 'pnpm verify --fast '), 'e2e：pnpm verify 不认得这些参数'],
    ['verify 那片改成跑完整的一套：E2E 跑两遍', 'run: pnpm verify --keep-going --scope=no-e2e --external-db', 'run: pnpm verify --keep-going --scope=all --external-db', '实际是 verify:all、e2e:e2e、e2e-webkit:e2e、e2e-webkit-crash:e2e'],
    ['e2e 那片去掉 --external-db：先执行 pnpm db:up', E2E_MATRIX_RUN, E2E_MATRIX_RUN.replace(' --external-db', ''), 'e2e：托管 Mac 的数据库由工作流提供'],
    ['WebKit 的分片改成跑 no-e2e：E2E 少跑、no-e2e 跑两遍', WEBKIT_SHARD_RUN, WEBKIT_SHARD_RUN.replace('--scope=e2e', '--scope=no-e2e'), '实际是 verify:no-e2e、e2e:e2e、e2e-webkit:no-e2e、e2e-webkit-crash:e2e'],
  ])('改变计划的参数（在内存里改工作流的文字）：%s，等价性核对失败', (_name, original, replacement, problem) => {
    expect(shardingProblems(workflowWith(WORKFLOW, original, replacement)).join('\n')).toContain(problem)
  })

  it('E2E 的几个 job 合起来恰好跑本机默认的全部浏览器：Chromium、Chrome 各一片跑全部；WebKit 的浏览器项目分两片、崩溃项目一段排在两片之后；每片只跑一个浏览器、装的也是它', () => {
    const config = readText(PLAYWRIGHT_CONFIG)
    const browsers = localDefaultBrowsers(config)
    expect(browsers).toEqual(['chromium', 'chrome', 'webkit'])
    expect(playwrightBrowsers(config)).toEqual(expect.arrayContaining(browsers))
    expect(e2eAssignmentProblems(readText(WORKFLOW))).toEqual([])
    expect(e2eAssignments(workflow).map(assignment => `${assignment.label} ${assignment.browsers.join(',')} ${assignment.part ?? '全部'} ← ${assignment.needs.join(',') || '-'}`)).toEqual([
      'e2e（chromium） chromium 全部 ← -',
      'e2e（chrome） chrome 全部 ← -',
      'e2e-webkit（1） webkit browsers:1/2 ← -',
      'e2e-webkit（2） webkit browsers:2/2 ← -',
      'e2e-webkit-crash webkit after-browsers ← e2e-webkit',
    ])
  })

  it('有矩阵的 job 一片失败不取消别的片；E2E 的 job 都在检查之前装好自己的浏览器', () => {
    for (const id of E2E_JOBS) {
      const job = workflow.jobs[id]
      if (job?.strategy?.matrix !== undefined)
        expect(job.strategy['fail-fast'], id).toBe(false)
      const { index } = checkingStep(id)
      const install = job!.steps.findIndex(step => (step.run ?? '').trim().startsWith('pnpm --filter @nerve-office/e2e exec playwright install '))
      expect(install, id).toBeGreaterThanOrEqual(0)
      expect(install, id).toBeLessThan(index)
    }
  })

  it.each([
    ['WebKit 只剩一片', `        shard: [1, 2]\n`, `        shard: [1]\n`, 'webkit：要么一片跑全部'],
    ['分片的总数写错', `E2E_PART: browsers:${MATRIX_SHARD}/2`, `E2E_PART: browsers:${MATRIX_SHARD}/3`, 'webkit 的浏览器项目要恰好分成 browsers:1/2、browsers:2/2（实际是 browsers:1/3、browsers:2/3）'],
    ['崩溃那一段不等两片（去掉 needs）', '    needs: e2e-webkit\n', '', 'webkit 的崩溃与重启项目只排在浏览器项目各片之后'],
    ['崩溃那一段又等别的片', '    needs: e2e-webkit\n', '    needs: [e2e-webkit, e2e]\n', 'webkit 的崩溃与重启项目只排在浏览器项目各片之后'],
    ['崩溃那一段不设 E2E_PART（又跑一遍全部）', `          E2E_PART: ${AFTER_BROWSERS}\n`, '', 'webkit：要么一片跑全部'],
    ['e2e 的矩阵又带上 WebKit', 'browser: [chromium, chrome]', 'browser: [chromium, chrome, webkit]', 'webkit：要么一片跑全部'],
    ['e2e 的矩阵少了 Chrome', 'browser: [chromium, chrome]', 'browser: [chromium]', 'chrome：要么一片跑全部'],
    ['E2E_PART 写错', `E2E_PART: ${AFTER_BROWSERS}`, 'E2E_PART: after-browser', '不认得的 E2E_PART=after-browser'],
    ['e2e 那片装错浏览器', `exec playwright install ${MATRIX_BROWSER}`, 'exec playwright install chromium', 'e2e（chrome）：装的浏览器（chromium）与跑的（chrome）不同'],
  ])('改变 E2E 的分配（在内存里改工作流的文字）：%s，用例分配的核对失败', (_name, original, replacement, problem) => {
    expect(e2eAssignmentProblems(workflowWith(WORKFLOW, original, replacement)).join('\n')).toContain(problem)
  })

  /**
   * 开发机经 pnpm db:up 用 deploy/dev/compose.yaml 起 PostgreSQL 的容器（版本见编排）。Apple 芯片的托管 Mac 不能起 Docker，改由工作流用 Homebrew 的
   * 同一版本、同样的账号、库名、初始化参数与端口提供（测试连库的地址与开发机相同，不另设连接串）。认证照开发库：本机套接字免密、TCP 要密码；
   * 装出来的版本与开发库不同时在这一步失败，不带着别的版本往下跑
   */
  it('每个 job 在检查（safari job 是探测与自检）之前起一次 PostgreSQL：版本、账号、库名、初始化参数与端口取自开发库的编排，各 job 的这一步完全相同', () => {
    const expected = devDatabase()
    expect(expected.POSTGRES_VERSION).toMatch(/^18\.\d+$/)
    const setups = Object.entries(workflow.jobs).map(([id, job]) => {
      const indexes = job.steps.flatMap((step, index) => /\binitdb\b/.test(step.run ?? '') ? [index] : [])
      expect(indexes, `${id} 恰好起一次 PostgreSQL`).toHaveLength(1)
      expect(indexes[0], id).toBeLessThan(workSteps(id)[0]!.index)
      return { id, step: job.steps[indexes[0]!]! }
    })
    for (const { id, step } of setups) {
      expect(step.env, id).toEqual(expected)
      for (const fragment of DATABASE_SETUP_FRAGMENTS)
        expect(step.run, `${id}：${fragment}`).toContain(fragment)
    }
    for (const { id, step } of setups.slice(1))
      expect(step, id).toEqual(setups[0]?.step)
  })

  /**
   * 开发机的 python3 是 macOS 自带的（/usr/bin/python3，3.9）；托管镜像默认的 python3 是 3.15，测试资源工具的回归在那里与开发机分叉
   * （第 3 轮 run 42407334017：深层嵌套的 JSON 在 3.14 起不再触发 RecursionError）。每个 job 在用到 python3 之前先把它换成 macOS 自带的，
   * 运行器、探测与回归都与开发机用同一个解释器
   */
  it('每个 job 在用到 python3 之前先换成 macOS 自带的 python3（同开发机），各 job 的这一步完全相同', () => {
    const setups = Object.entries(workflow.jobs).map(([id, job]) => {
      const indexes = job.steps.flatMap((step, index) => (step.run ?? '').includes('/usr/bin/python3') ? [index] : [])
      expect(indexes, `${id} 恰好换一次 python3`).toHaveLength(1)
      const first = job.steps.findIndex((step, index) => index !== indexes[0] && /\bpython3\b/.test(step.run ?? ''))
      expect(first, `${id} 用到 python3`).toBeGreaterThanOrEqual(0)
      expect(indexes[0], `${id}：换 python3 在第一次用到它之前`).toBeLessThan(first)
      const lines = (job.steps[indexes[0]!]!.run ?? '').split('\n').map(line => line.trim())
      expect(lines, id).toContain('ln -sfn /usr/bin/python3 "$RUNNER_TEMP/macos-python/python3"')
      expect(lines, id).toContain('echo "$RUNNER_TEMP/macos-python" >> "$GITHUB_PATH"')
      return job.steps[indexes[0]!]!
    })
    for (const setup of setups.slice(1))
      expect(setup).toEqual(setups[0])
  })

  it('不起 Docker，没有容器 E2E 的 job：Apple 芯片的托管 Mac 不支持嵌套虚拟化（S3 探测），生产容器 E2E 由 Linux CI 覆盖', () => {
    for (const [id, job] of Object.entries(workflow.jobs)) {
      for (const step of job.steps)
        expect(step.run ?? '', stepLabel(id, step)).not.toMatch(/\b(?:docker|colima)\b|test:e2e:container/)
    }
  })

  it('本机模式：执行检查的每一步（safari job 是探测与自检）把 CI 置空，资源工具不设托管策略，E2E_BROWSERS 与 E2E_PART 只在 E2E 的检查那一步', () => {
    for (const name of [...RESOURCE_POLICY_VARIABLES, 'CI', 'E2E_BROWSERS', 'E2E_PART'])
      expect(workflow.env?.[name], `工作流级 ${name}`).toBeUndefined()
    for (const [id, job] of Object.entries(workflow.jobs)) {
      for (const name of [...RESOURCE_POLICY_VARIABLES, 'CI', 'E2E_BROWSERS', 'E2E_PART'])
        expect(job.env?.[name], `${id} 的 job 级 ${name}`).toBeUndefined()
      const working = workSteps(id).map(item => item.step)
      for (const step of job.steps) {
        const label = stepLabel(id, step)
        for (const name of RESOURCE_POLICY_VARIABLES)
          expect(step.env?.[name], label).toBeUndefined()
        expect(step.env?.CI, label).toBe(working.includes(step) ? '' : undefined)
        if (!E2E_JOBS.includes(id) || !working.includes(step)) {
          expect(step.env?.E2E_BROWSERS, label).toBeUndefined()
          expect(step.env?.E2E_PART, label).toBeUndefined()
        }
      }
    }
  })

  it('检查不会被条件跳过，也没有失败了也算通过的 job 或步骤（只有记录系统进程的两步与核对网络的一步出错不挡检查）；收尾的探测与上传总是执行；safari job 只有自检按探测的结论执行', () => {
    const { probe, selftest } = safariSteps()
    for (const [id, job] of Object.entries(workflow.jobs)) {
      expect(job.if, `${id}：job 不带 if`).toBeUndefined()
      expect(job['continue-on-error'], id).toBeUndefined()
      for (const step of job.steps) {
        const label = stepLabel(id, step)
        const observing = [PROCESS_SAMPLING_START, PROCESS_SAMPLING_STOP, NETWORK_CHECK].includes((step.run ?? '').trim())
        expect(step['continue-on-error'], label).toBe(observing ? true : undefined)
        const allowed = step === selftest.step ? [PROBE_USABLE] : runsChecks(step) || step === probe.step ? [undefined] : [undefined, 'always()']
        expect(allowed, label).toContain(step.if)
      }
    }
  })

  it('verify 取完整历史，迁移门禁的基准与 ci.yml 相同（ADR-005）', () => {
    const steps = workflow.jobs.verify!.steps
    const checkout = z.object({ 'fetch-depth': z.number() }).loose().parse(steps.find(step => step.uses?.startsWith('actions/checkout@'))?.with)
    expect(checkout['fetch-depth']).toBe(0)
    expect(checkingStep('verify').step.env?.GATE_MIGRATIONS_BASE).toBe(MIGRATIONS_BASE)
  })

  it('每个 job 先后记录开始与结束时的环境事实，并总是上传本轮台账；E2E 的 job 不传持久资料目录；safari job 另上传探测与自检的结果', () => {
    for (const [id, job] of Object.entries(workflow.jobs)) {
      const runs = job.steps.map(step => (step.run ?? '').trim())
      const start = runs.indexOf('python3 -B tools/test-resources/ci_mac_probe.py system')
      const end = runs.indexOf('python3 -B tools/test-resources/ci_mac_probe.py final')
      const working = workSteps(id)
      expect(start, id).toBeGreaterThanOrEqual(0)
      expect(start, id).toBeLessThan(working[0]!.index)
      expect(end, id).toBeGreaterThan(working.at(-1)!.index)
      expect(job.steps[end]?.if, id).toBe('always()')
      const uploads = job.steps.filter(step => step.uses?.startsWith('actions/upload-artifact@'))
      expect(uploads, id).toHaveLength(1)
      expect(uploads[0]?.if, id).toBe('always()')
      const upload = z.object({ 'path': z.string(), 'include-hidden-files': z.boolean() }).loose().parse(uploads[0]?.with)
      expect(upload.path.trim().split('\n'), id).toContain('.test-resources/runs/*/run.json')
      expect(upload['include-hidden-files'], id).toBe(true)
      if (E2E_JOBS.includes(id))
        expect(upload.path.trim().split('\n'), id).toContain('!tests/e2e/test-results/persistent-profiles/**')
      // 最后一次运行的结果由运行器发布到 tests/e2e/safari-results/，之前那次挪回它自己的台账目录
      if (id === SAFARI_JOB)
        expect(upload.path.trim().split('\n'), id).toEqual(expect.arrayContaining(['tests/e2e/safari-results/', '.test-resources/runs/*/reports/']))
    }
  })
})

/** 在内存里改解析出来的工作流（不改文件）：几个 job 里开始、停止记录与固定、核对网络的那几步文字相同，按对象改才分得清是哪一个 job */
function changed(change: (parsed: Workflow) => void): Workflow {
  const copy = structuredClone(workflow)
  change(copy)
  return copy
}
const stepIndex = (parsed: Workflow, id: string, run: string): number => parsed.jobs[id]!.steps.findIndex(step => step.run?.trim() === run)

describe('M6-P3 S9 托管 Mac 的网络地址：每个 job 开头固定、收尾核对（需求方 2026-12-25）', () => {
  it('每个 job（safari job 也是）在起数据库与做事之前固定一次，固定不成就停；做事之后总是核对一次，只作观测；各 job 的这两步完全相同', () => {
    expect(networkProblems(workflow)).toEqual([])
    for (const run of [NETWORK_PIN, NETWORK_CHECK]) {
      const steps = Object.keys(workflow.jobs).map(id => workflow.jobs[id]!.steps[stepIndex(workflow, id, run)]!)
      expect(steps).toHaveLength(GATE_JOBS.length + 1)
      for (const step of steps)
        expect(step).toEqual(steps[0])
    }
  })

  it('状态文件里有地址：不在任何 job 上传的路径里', () => {
    for (const [id, job] of Object.entries(workflow.jobs)) {
      for (const step of job.steps.filter(item => item.uses?.startsWith('actions/upload-artifact@')))
        expect(JSON.stringify(step.with), id).not.toMatch(/mac-network|RUNNER_TEMP|runner\.temp/)
    }
  })

  it.each([
    ['有一个 job 没有固定', (parsed: Workflow) => {
      parsed.jobs.safari!.steps.splice(stepIndex(parsed, 'safari', NETWORK_PIN), 1)
    }, 'safari：要恰好一步固定网络地址'],
    ['有一个 job 没有核对', (parsed: Workflow) => {
      parsed.jobs['e2e-webkit']!.steps.splice(stepIndex(parsed, 'e2e-webkit', NETWORK_CHECK), 1)
    }, 'e2e-webkit：要恰好一步固定网络地址'],
    ['固定挪到检查之后', (parsed: Workflow) => {
      const steps = parsed.jobs.e2e!.steps
      const [pin] = steps.splice(stepIndex(parsed, 'e2e', NETWORK_PIN), 1)
      steps.splice(steps.findIndex(step => runsChecks(step)) + 1, 0, pin!)
    }, 'e2e：固定网络地址要在换 python3 之后、起数据库与做事之前'],
    ['固定挪到换 python3 之前', (parsed: Workflow) => {
      const steps = parsed.jobs.verify!.steps
      const [pin] = steps.splice(stepIndex(parsed, 'verify', NETWORK_PIN), 1)
      steps.unshift(pin!)
    }, 'verify：固定网络地址要在换 python3 之后、起数据库与做事之前'],
    ['固定不成也往下跑', (parsed: Workflow) => {
      parsed.jobs.e2e!.steps[stepIndex(parsed, 'e2e', NETWORK_PIN)]!['continue-on-error'] = true
    }, 'e2e：固定网络地址总是执行、固定不成就停在这里'],
    ['核对挪到检查之前', (parsed: Workflow) => {
      const steps = parsed.jobs['e2e-webkit-crash']!.steps
      const [check] = steps.splice(stepIndex(parsed, 'e2e-webkit-crash', NETWORK_CHECK), 1)
      steps.splice(steps.findIndex(step => runsChecks(step)), 0, check!)
    }, 'e2e-webkit-crash：核对网络要在做事之后'],
    ['检查失败时不核对', (parsed: Workflow) => {
      delete parsed.jobs.e2e!.steps[stepIndex(parsed, 'e2e', NETWORK_CHECK)]!.if
    }, 'e2e：核对网络总是执行、出错不挡检查'],
    ['核对出错会挡住这一片', (parsed: Workflow) => {
      delete parsed.jobs.verify!.steps[stepIndex(parsed, 'verify', NETWORK_CHECK)]!['continue-on-error']
    }, 'verify：核对网络总是执行、出错不挡检查'],
  ])('改变这两步的接线（在内存里改）：%s，核对失败', (_name, change, problem) => {
    expect(networkProblems(changed(change)).join('\n')).toContain(problem)
  })
})

describe('M6-P2 S11 托管 Mac 的 WebKit 拆片：跑 WebKit 的 job 记录系统进程（需求方 2026-12-05）', () => {
  it('跑 WebKit 的每个 job 在检查之前开始记录、之后总是停止（核对记录完整），之后上传的产物带上记录；别的 job 不记', () => {
    expect(processSamplingProblems(workflow)).toEqual([])
    expect(Object.keys(workflow.jobs).filter(id => workflow.jobs[id]!.steps.some(step => step.run?.trim() === PROCESS_SAMPLING_START))).toEqual(['e2e-webkit', 'e2e-webkit-crash'])
  })

  it.each([
    ['WebKit 一片的停止记录不总是执行', (parsed: Workflow) => {
      delete parsed.jobs['e2e-webkit']!.steps[stepIndex(parsed, 'e2e-webkit', PROCESS_SAMPLING_STOP)]!.if
    }, 'e2e-webkit：停止记录要总是执行'],
    ['崩溃那一段不开始记录', (parsed: Workflow) => {
      parsed.jobs['e2e-webkit-crash']!.steps.splice(stepIndex(parsed, 'e2e-webkit-crash', PROCESS_SAMPLING_START), 1)
    }, 'e2e-webkit-crash：要恰好一步开始记录'],
    ['开始记录挪到检查之后', (parsed: Workflow) => {
      const steps = parsed.jobs['e2e-webkit']!.steps
      const [start] = steps.splice(stepIndex(parsed, 'e2e-webkit', PROCESS_SAMPLING_START), 1)
      steps.splice(steps.findIndex(step => runsChecks(step)) + 1, 0, start!)
    }, 'e2e-webkit：开始记录要在检查之前'],
    ['开始记录带了条件', (parsed: Workflow) => {
      parsed.jobs['e2e-webkit']!.steps[stepIndex(parsed, 'e2e-webkit', PROCESS_SAMPLING_START)]!.if = 'github.event_name == \'push\''
    }, 'e2e-webkit：开始记录不带 if'],
    ['崩溃那一段的产物不带记录', (parsed: Workflow) => {
      const upload = parsed.jobs['e2e-webkit-crash']!.steps.find(step => step.uses?.startsWith('actions/upload-artifact@') === true)!
      const options = z.object({ path: z.string() }).loose().parse(upload.with)
      upload.with = { ...options, path: options.path.split('\n').filter(line => line.trim() !== `${PROCESS_SAMPLES}/`).join('\n') }
    }, 'e2e-webkit-crash：上传的产物要带上 tests/e2e/process-samples/'],
    ['WebKit 一片的停止记录出错会挡住这一片', (parsed: Workflow) => {
      delete parsed.jobs['e2e-webkit']!.steps[stepIndex(parsed, 'e2e-webkit', PROCESS_SAMPLING_STOP)]!['continue-on-error']
    }, 'e2e-webkit：停止记录出错不挡检查'],
    ['崩溃那一段的开始记录出错会挡住检查', (parsed: Workflow) => {
      parsed.jobs['e2e-webkit-crash']!.steps[stepIndex(parsed, 'e2e-webkit-crash', PROCESS_SAMPLING_START)]!['continue-on-error'] = false
    }, 'e2e-webkit-crash：开始记录出错不挡检查'],
    ['Chromium、Chrome 那片也记录', (parsed: Workflow) => {
      const steps = parsed.jobs.e2e!.steps
      steps.splice(steps.findIndex(step => runsChecks(step)), 0, { name: '开始记录系统进程', run: PROCESS_SAMPLING_START })
    }, 'e2e：只在跑 WebKit 的 job 里记录系统进程'],
  ])('改变记录的接线（在内存里改）：%s，核对失败', (_name, change, problem) => {
    expect(processSamplingProblems(changed(change)).join('\n')).toContain(problem)
  })
})

describe('M6-P6 S7 托管 Mac 的真实 Safari：探测之前先启动一次', () => {
  it('safari job 在固定网络地址之后、探测之前先启动一次 Safari；机器没有缓过来就停在这里，别的 job 不启动', () => {
    expect(safariWarmProblems(workflow)).toEqual([])
  })

  it.each([
    ['没有这一步', (parsed: Workflow) => {
      parsed.jobs.safari!.steps.splice(stepIndex(parsed, 'safari', SAFARI_WARM), 1)
    }, '要恰好一步先启动一次 Safari'],
    ['挪到探测之后', (parsed: Workflow) => {
      const steps = parsed.jobs.safari!.steps
      const [warm] = steps.splice(stepIndex(parsed, 'safari', SAFARI_WARM), 1)
      steps.splice(steps.findIndex(step => step.id === 'probe') + 1, 0, warm!)
    }, '先启动一次 Safari 要在固定网络地址之后、探测之前'],
    ['挪到最前面，还没有换 python3', (parsed: Workflow) => {
      const steps = parsed.jobs.safari!.steps
      const [warm] = steps.splice(stepIndex(parsed, 'safari', SAFARI_WARM), 1)
      steps.unshift(warm!)
    }, '先启动一次 Safari 要在固定网络地址之后、探测之前'],
    ['机器没有缓过来也往下跑', (parsed: Workflow) => {
      parsed.jobs.safari!.steps[stepIndex(parsed, 'safari', SAFARI_WARM)]!['continue-on-error'] = true
    }, '先启动一次 Safari 总是执行、机器没有缓过来就停在这里'],
    ['按条件跳过', (parsed: Workflow) => {
      parsed.jobs.safari!.steps[stepIndex(parsed, 'safari', SAFARI_WARM)]!.if = 'github.event_name == \'push\''
    }, '先启动一次 Safari 总是执行、机器没有缓过来就停在这里'],
    ['别的 job 也启动', (parsed: Workflow) => {
      parsed.jobs.verify!.steps.push({ name: '先启动一次 Safari', run: SAFARI_WARM })
    }, 'verify：只在 safari 里启动 Safari'],
  ])('改变这一步的接线（在内存里改）：%s，核对失败', (_name, change, problem) => {
    expect(safariWarmProblems(changed(change)).join('\n')).toContain(problem)
  })
})

describe('M6-P2 S10 托管 Mac 的真实 Safari：先探测，能跑就跑文字文档的几步（S10 spec §6）', () => {
  it('自检跑的几步取自自检计划的 DOC_SELFTEST_STEPS（按顺序，都是文字文档的）；计划改了写法时解析报错，不悄悄变空', () => {
    const ids = docSelftestStepIds(readText(SELFTEST_PLAN))
    expect(ids.length).toBeGreaterThan(0)
    for (const id of ids)
      expect(id).toMatch(/^doc-/)
    expect(DOC_STEPS).toBe(ids.join(','))
    expect(() => docSelftestStepIds('export const DOC_SELFTEST_STEPS = DOC_STEPS_FROM_ELSEWHERE\n')).toThrow(/改了写法/)
  })

  it('DOC_SELFTEST_STEPS 里每一行都得是一行一步的写法：拆成几行、一行写两步、展开别的数组时解析报错，不悄悄少跑几步（S11 审查 C M-2）', () => {
    const first = '  { id: \'doc-read-only\', scenario: \'doc-read-only\', role: \'viewer\', sample: \'doc\' },'
    const planWith = (lines: string): string => `export const DOC_SELFTEST_STEPS: readonly SelftestStepDefinition[] = [\n${first}\n${lines}\n]\n`
    expect(docSelftestStepIds(planWith('  { id: \'doc-format\', scenario: \'doc-format\', role: \'author\', sample: \'doc\' },'))).toEqual(['doc-read-only', 'doc-format'])
    for (const changed of [
      '  {\n    id: \'doc-format\',\n    scenario: \'doc-format\',\n    role: \'author\',\n    sample: \'doc\',\n  },',
      '  { id: \'doc-format\', scenario: \'doc-format\', role: \'author\', sample: \'doc\' }, { id: \'doc-extra\', scenario: \'doc-format\', role: \'author\', sample: \'doc\' },',
      '  ...DOC_EXTRA_STEPS,',
    ])
      expect(() => docSelftestStepIds(planWith(changed)), changed).toThrow(/改了写法/)
  })

  it('safari job 的接线：先探测、核对交回了结论、能跑才跑自检（带 --front、跑文字文档的全部几步），参数只有认得的几个，两个包脚本都经 run.py 按 native 登记', () => {
    expect(safariJobProblems(readText(WORKFLOW))).toEqual([])
  })

  it.each([
    ['自检不按探测的结论执行（去掉 if）', '        if: steps.probe.outputs.usable == \'true\'\n', '', '自检要按探测的结论执行'],
    ['探测那一步的 id 改了：自检的条件取不到输出', '        id: probe\n', '        id: safari-probe\n', '探测那一步的 id 要是 probe'],
    ['探测按条件跳过', '        id: probe\n', '        id: probe\n        if: github.event_name == \'push\'\n', '探测总是执行，不带 if'],
    ['自检少跑一步', `--steps ${DOC_STEPS}`, '--steps doc-read-only,doc-format,doc-enter-exit', '自检跑自检计划里文字文档的全部几步'],
    ['自检不带 --front', 'run safari:selftest --front ', 'run safari:selftest ', '自检要带 --front'],
    ['自检绕过包脚本直接跑驱动（不经 run.py）', 'run: pnpm --filter @nerve-office/e2e run safari:selftest --front', 'run: node tests/e2e/safari/selftest.ts --front', '探测与自检要各恰好一步'],
    ['safari job 改在别的运行器上', 'name: Mac 真实 Safari（探测与文字文档自检）\n    runs-on: macos-26', 'name: Mac 真实 Safari（探测与文字文档自检）\n    runs-on: macos-15', `${SAFARI_JOB} 要在 ${RUNNER} 上运行`],
    // S10 第三批独立审查 M-1：失败也算通过、参数写两次、另一步绕过包脚本
    ['探测失败了也算通过（; exit 0）', '--idle-wait 120 --timeout 120\n', '--idle-wait 120 --timeout 120 ; exit 0\n', '探测的参数：不认得 ;'],
    ['自检失败了也算通过（|| true）', `--steps ${DOC_STEPS}\n`, `--steps ${DOC_STEPS} || true\n`, '自检的参数：不认得 ||'],
    ['自检的 --steps 写了两次（Node 取最后一次，只跑一步）', `--steps ${DOC_STEPS}\n`, `--steps ${DOC_STEPS} --steps doc-read-only\n`, '自检的参数：--steps 出现了不止一次'],
    ['自检的秒数后面接了别的命令', '--front --idle 10 ', '--front --idle 10;true ', '自检的参数：--idle 的值要是秒数：10;true'],
    ['两步包脚本照旧，另加一步直接经 run.py 跑驱动', `--steps ${DOC_STEPS}\n`, `--steps ${DOC_STEPS}\n\n      - name: 另外直接跑驱动\n        run: python3 -B tools/test-resources/run.py native -- node tests/e2e/safari/selftest.ts --front\n`, '另外直接跑驱动：探测与自检只经 safari:probe、safari:selftest 两个包脚本'],
    // S10 第三批独立审查 M-2：探测交回的结论
    ['核对结论那一步不管结论都往下走', 'exit 1 ;;\n', 'exit 0 ;;\n', '探测之后、自检之前要恰好有一步核对探测交回了结论'],
    ['核对结论那一步不读探测的输出', `          USABLE: ${PROBE_USABLE_OUTPUT}\n`, '          USABLE: \'true\'\n', '核对结论那一步经 env 读探测的输出'],
    ['核对结论那一步总是执行', '      - name: 核对探测交回了结论\n', '      - name: 核对探测交回了结论\n        if: always()\n', '核对结论那一步不带 if'],
  ])('改变接线（在内存里改工作流的文字）：%s，safari job 的核对失败', (_name, original, replacement, problem) => {
    expect(safariJobProblems(workflowWith(WORKFLOW, original, replacement)).join('\n')).toContain(problem)
  })

  it.each([
    ['safari:probe 改按 unit 登记：会话保护不守桌面会话', 'safari:probe', 'python3 ../../tools/test-resources/run.py unit -- node safari/probe.ts', 'safari:probe 要经 run.py 按 native 登记运行 node safari/probe.ts'],
    ['safari:selftest 构建之后直接跑驱动、不经 run.py', 'safari:selftest', 'pnpm --filter "@nerve-office/api..." run build && node safari/selftest.ts', 'safari:selftest 要经 run.py 按 native 登记运行 node safari/selftest.ts'],
    ['没有 safari:probe 这个脚本', 'safari:probe', undefined, `${E2E_PACKAGE} 里没有 safari:probe`],
  ])('改变包脚本（在内存里改）：%s，safari job 的核对失败', (_name, script, command, problem) => {
    const scripts = Object.fromEntries(Object.entries(e2eScripts()).filter(([name]) => name !== script))
    expect(safariJobProblems(readText(WORKFLOW), command === undefined ? scripts : { ...scripts, [script]: command }).join('\n')).toContain(problem)
  })
})
