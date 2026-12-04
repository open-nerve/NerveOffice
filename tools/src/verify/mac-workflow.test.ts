// 托管 Mac 的接线（M5-P8 S4/S5，DEF-074；P8 设计 §4 的“Mac 工作流结构”）：mac.yml 照开发机的方式在托管的 Apple 芯片 Mac 上跑本机完整门禁。
// 接受依据是“两片合起来恰好是本机完整门禁（数据库由工作流提供）、本机的三个浏览器都跑、数据库与开发库同版本同设置、资源工具是严格本机模式”。
// 只管 Apple 芯片，Intel 版不在范围内（需求方 2026-11-07 决定）。Apple 芯片版不能起 Docker（S3 探测），数据库改由 Homebrew 的 PostgreSQL 提供；
// 生产容器 E2E 不在 Mac 上跑（Linux CI 照旧覆盖，需求方 2026-11-10 裁决接受 Mac 上不跑这部分，DEF-074）。
// plan.test.ts 只在 plan 层证明两片等价；这里解析工作流本身，与 plan.ts、E2E 的浏览器表、开发库的编排核对，并拦下让检查悄悄少跑的写法
// （与 ci-workflow.test.ts 用同一套判断，S4 独立审查 I-1）。
// M6-P2 S10 起另有 safari job：先探测托管 Mac 能不能跑真实 Safari 的页面自检，能跑就跑文字文档的四步（S10 spec §6）。门禁两片的断言不变，
// 只作用于 verify 与 e2e；safari job 的接线另核对（safariJobProblems），起数据库、换 python3、不起 Docker、本机模式、收尾的探测与上传与门禁两片同样要求。
import type { Step } from './workflow.test-support.ts'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { z } from 'zod'
import { readText } from '../shared/repo.ts'
import { parseArgs, planSteps } from './plan.ts'
import { parseWorkflow, PLAYWRIGHT_CONFIG, playwrightBrowsers, runsChecks, stepLabel, verifyArgs, workflowWith } from './workflow.test-support.ts'

const WORKFLOW = '.github/workflows/mac.yml'
const RUNNER = 'macos-26'
/** 推送触发的分支：当期 Phase 的唯一分支（ADR-026 的 M6 附录：M6 各 Phase 要跑托管 Mac 时改为当期分支） */
const PHASE_BRANCH = 'm6-p2-doc-editor'
/** 开发库的编排：开发机的 pnpm db:up 用它起数据库，托管 Mac 照它的版本与设置提供同一个库 */
const DEV_COMPOSE = 'deploy/dev/compose.yaml'
// eslint-disable-next-line no-template-curly-in-string -- GitHub Actions 的表达式原文，不是模板字符串
const MATRIX_BROWSER = '${{ matrix.browser }}'
// eslint-disable-next-line no-template-curly-in-string -- GitHub Actions 的表达式原文，与 ci.yml 的迁移门禁基准相同
const MIGRATIONS_BASE = '${{ github.event_name == \'push\' && github.event.before || \'\' }}'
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

/** 执行门禁的两个 job：各有一步 pnpm verify，两片合起来是本机完整门禁 */
const GATE_JOBS: readonly string[] = ['verify', 'e2e']
/** 真实 Safari 的 job（M6-P2 S10 spec §6）：先探测，能跑就跑文字文档的四步 */
const SAFARI_JOB = 'safari'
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
  if (scopes.join(' ') !== 'verify:no-e2e e2e:e2e')
    problems.push(`分片应为 verify:no-e2e 与 e2e:e2e，实际是 ${scopes.join('、') || '（没有）'}`)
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

describe('M5-P8 托管 Mac 的接线：照开发机的方式跑本机完整门禁（DEF-074）', () => {
  it('只由推送本 Phase 的唯一分支与手动触发运行：不随 main 推送、不定时，不改 ci.yml 的原六项', () => {
    expect(workflow.on.push?.branches).toEqual([PHASE_BRANCH])
    expect(Object.keys(workflow.on).sort()).toEqual(['push', 'workflow_dispatch'])
  })

  it('门禁两片与 safari job 都在托管的 Apple 芯片 Mac 上运行：只管 Apple 芯片，Intel 版不在范围内（需求方 2026-11-07）', () => {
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

  it('verify 与 e2e 按工作流里真实的参数执行的步骤，合起来与本机完整的一套相同，每个分片只跑一次；都不带 --ci、都带 --external-db', () => {
    expect(shardingProblems(readText(WORKFLOW))).toEqual([])
  })

  it.each([
    ['no-e2e 那片改成 CI 模式（tests 只跑覆盖率）', 'run: pnpm verify --keep-going --scope=no-e2e --external-db', 'run: pnpm verify --ci --keep-going --scope=no-e2e', 'verify：托管 Mac 照本机模式运行，不带 --ci'],
    ['e2e 那片多了 --fast：只跑快速门禁', 'run: pnpm verify --keep-going --scope=e2e --external-db', 'run: pnpm verify --fast --keep-going --scope=e2e --external-db', 'e2e：pnpm verify 不认得这些参数'],
    ['verify 那片改成跑完整的一套：E2E 跑两遍', 'run: pnpm verify --keep-going --scope=no-e2e --external-db', 'run: pnpm verify --keep-going --scope=all --external-db', '分片应为 verify:no-e2e 与 e2e:e2e，实际是 verify:all、e2e:e2e'],
    ['e2e 那片去掉 --external-db：先执行 pnpm db:up', 'run: pnpm verify --keep-going --scope=e2e --external-db', 'run: pnpm verify --keep-going --scope=e2e', 'e2e：托管 Mac 的数据库由工作流提供'],
  ])('改变计划的参数（在内存里改工作流的文字）：%s，等价性核对失败', (_name, original, replacement, problem) => {
    expect(shardingProblems(workflowWith(WORKFLOW, original, replacement)).join('\n')).toContain(problem)
  })

  it('E2E 的浏览器矩阵是本机默认的全部浏览器，每片只跑自己的浏览器，装的也是它；一片失败不取消别的片', () => {
    const e2e = workflow.jobs.e2e
    expect(Object.keys(e2e?.strategy?.matrix ?? {}), '矩阵只有 browser（不用 exclude、include）').toEqual(['browser'])
    const matrix = z.strictObject({ browser: z.array(z.string()) }).parse(e2e?.strategy?.matrix)
    const config = readText(PLAYWRIGHT_CONFIG)
    const browsers = localDefaultBrowsers(config)
    expect(browsers).toEqual(['chromium', 'chrome', 'webkit'])
    expect(playwrightBrowsers(config)).toEqual(expect.arrayContaining(browsers))
    expect([...matrix.browser].sort()).toEqual([...browsers].sort())
    expect(e2e?.strategy?.['fail-fast']).toBe(false)
    const { index, step } = checkingStep('e2e')
    expect(step.env?.E2E_BROWSERS).toBe(MATRIX_BROWSER)
    const install = e2e!.steps.findIndex(item => (item.run ?? '').trim() === `pnpm --filter @nerve-office/e2e exec playwright install ${MATRIX_BROWSER}`)
    expect(install).toBeGreaterThanOrEqual(0)
    expect(install).toBeLessThan(index)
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

  it('本机模式：执行检查的每一步（safari job 是探测与自检）把 CI 置空，资源工具不设托管策略，E2E_BROWSERS 只在 e2e 那一步', () => {
    for (const name of [...RESOURCE_POLICY_VARIABLES, 'CI', 'E2E_BROWSERS'])
      expect(workflow.env?.[name], `工作流级 ${name}`).toBeUndefined()
    for (const [id, job] of Object.entries(workflow.jobs)) {
      for (const name of [...RESOURCE_POLICY_VARIABLES, 'CI', 'E2E_BROWSERS'])
        expect(job.env?.[name], `${id} 的 job 级 ${name}`).toBeUndefined()
      const working = workSteps(id).map(item => item.step)
      for (const step of job.steps) {
        const label = stepLabel(id, step)
        for (const name of RESOURCE_POLICY_VARIABLES)
          expect(step.env?.[name], label).toBeUndefined()
        expect(step.env?.CI, label).toBe(working.includes(step) ? '' : undefined)
        if (id !== 'e2e' || !working.includes(step))
          expect(step.env?.E2E_BROWSERS, label).toBeUndefined()
      }
    }
  })

  it('检查不会被条件跳过，也没有失败了也算通过的 job 或步骤；收尾的探测与上传总是执行；safari job 只有自检按探测的结论执行', () => {
    const { probe, selftest } = safariSteps()
    for (const [id, job] of Object.entries(workflow.jobs)) {
      expect(job.if, `${id}：job 不带 if`).toBeUndefined()
      expect(job['continue-on-error'], id).toBeUndefined()
      for (const step of job.steps) {
        const label = stepLabel(id, step)
        expect(step['continue-on-error'], label).toBeUndefined()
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

  it('每个 job 先后记录开始与结束时的环境事实，并总是上传本轮台账；safari job 另上传探测与自检的结果', () => {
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
      if (id === 'e2e')
        expect(upload.path.trim().split('\n'), id).toContain('!tests/e2e/test-results/persistent-profiles/**')
      // 最后一次运行的结果由运行器发布到 tests/e2e/safari-results/，之前那次挪回它自己的台账目录
      if (id === SAFARI_JOB)
        expect(upload.path.trim().split('\n'), id).toEqual(expect.arrayContaining(['tests/e2e/safari-results/', '.test-resources/runs/*/reports/']))
    }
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
