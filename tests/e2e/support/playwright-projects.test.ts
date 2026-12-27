// 实际导入配置，核对生产部署与默认门禁选到的文件及依赖；不复制项目生成逻辑。
import { execFileSync } from 'node:child_process'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'

interface Project {
  readonly name: string
  readonly dependencies: readonly string[]
  readonly workers?: number
  readonly timeout?: number
  readonly productionCrash: boolean
  readonly probeCrash: boolean
  readonly editor: boolean
  readonly restart: boolean
}

function projects(external: boolean, browsers: string, part?: string): Project[] {
  return configured(`
    const accepts = (project, file) => {
      const matches = rule => (Array.isArray(rule) ? rule : [rule]).some(pattern => pattern.test(file));
      return (project.testMatch === undefined || matches(project.testMatch)) &&
        (project.testIgnore === undefined || !matches(project.testIgnore));
    };
    process.stdout.write(JSON.stringify(config.projects.map(project => ({
      name: project.name,
      dependencies: project.dependencies ?? [],
      workers: project.workers,
      timeout: project.timeout,
      productionCrash: accepts(project, '/specs/crash/production-recovery.spec.ts'),
      probeCrash: accepts(project, '/specs/crash/editor-recovery.spec.ts'),
      editor: accepts(project, '/specs/editor/conflict.spec.ts'),
      restart: accepts(project, '/specs/deploy/restart.spec.ts'),
    }))));
  `, external, browsers, part) as Project[]
}

/** 读配置的子进程的环境：不借用外层的受管资源，端口与库是假的（只读，不连） */
function configEnv(external: boolean, browsers: string, part: string | undefined): NodeJS.ProcessEnv {
  return {
    ...process.env,
    NERVE_TEST_RUN_ID: undefined,
    NERVE_TEST_SCRATCH: undefined,
    NERVE_TEST_OUTPUT_DIR: undefined,
    CI: 'false',
    E2E_BROWSERS: browsers,
    E2E_PART: part,
    E2E_PORT: '48123',
    E2E_BASE_URL: external ? 'https://production.test' : undefined,
    E2E_DATABASE_URL: 'postgresql://test:test@127.0.0.1:1/config_only',
  }
}

/** 在子进程里导入配置（变量 config），执行 body，取它写到标准输出的 JSON；part 是 E2E_PART（不给时不设） */
function configured(body: string, external: boolean, browsers: string, part?: string): unknown {
  const source = `
    import config from ${JSON.stringify(new URL('../playwright.config.ts', import.meta.url).href)};
    ${body}
  `
  // 只读配置检查显式走列举路径，不借用外层 coverage 的受管资源。
  return JSON.parse(execFileSync(process.execPath, ['--conditions=@nerve-office/source', '--input-type=module', '-e', source, '--', '--list'], {
    env: configEnv(external, browsers, part),
    encoding: 'utf8',
    // 子进程的标准错误只进抛出的错误（配置报错时据此核对），不刷在测试输出里
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 10_000,
  })) as unknown
}

describe('Playwright 报告器的实际配置', () => {
  it('列表报告器在每次失败当时打印报错：运行中途被停下时日志里也有报错', () => {
    const reporters = configured('process.stdout.write(JSON.stringify(config.reporter));', false, 'chromium')
    expect(Array.isArray(reporters) ? reporters[0] : reporters).toEqual(['list', { printFailuresInline: true }])
  })
})

describe('Playwright 生产崩溃项目的实际配置', () => {
  it('生产 Chromium 收到生产恢复文件，排除探针；后端重启等真实崩溃完成', () => {
    const actual = projects(true, 'chromium')
    expect(actual.map(project => project.name)).toEqual(['chromium', 'crash-chromium', 'restart'])
    expect(actual[0]).toMatchObject({ productionCrash: false, probeCrash: false, editor: true, restart: false })
    expect(actual[1]).toMatchObject({ productionCrash: true, probeCrash: false, editor: false, restart: false, dependencies: ['chromium'], workers: 1, timeout: 300_000 })
    expect(actual[2]).toMatchObject({ productionCrash: false, probeCrash: false, editor: false, restart: true, dependencies: ['chromium', 'crash-chromium'] })
  })

  it('默认三浏览器继续收到全部崩溃文件，原顺序与预算保留', () => {
    const browsers = ['chromium', 'chrome', 'webkit']
    const actual = projects(false, browsers.join(','))
    expect(actual.map(project => project.name)).toEqual([...browsers, 'crash-chromium', 'crash-chrome', 'crash-webkit', 'restart'])
    for (const browser of browsers) {
      expect(actual.find(project => project.name === browser)).toMatchObject({ productionCrash: false, probeCrash: false, editor: true })
      expect(actual.find(project => project.name === `crash-${browser}`)).toMatchObject({ productionCrash: true, probeCrash: true, editor: false, restart: false, dependencies: browsers, workers: 1, timeout: 300_000 })
    }
    expect(actual.at(-1)?.dependencies).toEqual([...browsers, 'crash-chromium', 'crash-chrome', 'crash-webkit'])
  })

  it('外部非 Chromium 分片仍跑生产恢复，但不重复重启后端', () => {
    const actual = projects(true, 'chrome,webkit')
    expect(actual.map(project => project.name)).toEqual(['chrome', 'webkit', 'crash-chrome', 'crash-webkit'])
    for (const project of actual.filter(project => project.name.startsWith('crash-')))
      expect(project).toMatchObject({ productionCrash: true, probeCrash: false, dependencies: ['chrome', 'webkit'] })
  })
})

const E2E_DIRECTORY = fileURLToPath(new URL('..', import.meta.url))
const PLAYWRIGHT_CLI = fileURLToPath(new URL('../node_modules/@playwright/test/cli.js', import.meta.url))

const listedSuiteSchema: z.ZodType<ListedSuite> = z.lazy(() => z.object({
  title: z.string(),
  specs: z.array(z.object({ title: z.string(), file: z.string(), line: z.number(), column: z.number(), tests: z.array(z.object({ projectName: z.string() }).loose()) }).loose()).default([]),
  suites: z.array(listedSuiteSchema).default([]),
}).loose())
interface ListedSuite {
  readonly title: string
  readonly specs: readonly { readonly title: string, readonly file: string, readonly line: number, readonly column: number, readonly tests: readonly { readonly projectName: string }[] }[]
  readonly suites: readonly ListedSuite[]
}

/** Playwright 实际会跑的用例（只读列举 --list，不起浏览器与服务）：每条写成“项目 文件:行:列 标题路径” */
function listed(browsers: string, part?: string): string[] {
  const output = execFileSync(process.execPath, [PLAYWRIGHT_CLI, 'test', '--list', '--reporter=json'], {
    cwd: E2E_DIRECTORY,
    env: { ...configEnv(false, browsers, part), NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --conditions=@nerve-office/source` },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 64 * 1024 * 1024,
    timeout: 120_000,
  })
  const tests: string[] = []
  const walk = (suite: ListedSuite, path: readonly string[]): void => {
    for (const spec of suite.specs) {
      for (const test of spec.tests)
        tests.push(`${test.projectName} ${spec.file}:${spec.line}:${spec.column} ${[...path, spec.title].join(' › ')}`)
    }
    for (const child of suite.suites)
      walk(child, [...path, child.title])
  }
  for (const suite of z.object({ suites: z.array(listedSuiteSchema) }).loose().parse(JSON.parse(output)).suites)
    walk(suite, [])
  return tests
}

/** 配置的 shard（不分片时为 null） */
function shardOf(browsers: string, part?: string): unknown {
  return configured('process.stdout.write(JSON.stringify(config.shard ?? null));', false, browsers, part)
}

describe('只跑其中一段（E2E_PART：托管 Mac 的 WebKit 拆片，需求方 2026-12-05；M6-P6 起线上每个浏览器都拆）', () => {
  it('不设时一次跑全部、不分片（本机与容器 E2E 照旧）', () => {
    expect(shardOf('webkit')).toBeNull()
    expect(projects(false, 'webkit').map(project => project.name)).toEqual(['webkit', 'crash-webkit'])
  })

  it.each([[1, 2], [2, 2], [3, 3]])('browsers:%i/%i 只有浏览器项目、没有依赖，取 Playwright 分片的这一片（被依赖的项目不参与分片，所以崩溃项目不在这一段）', (current, total) => {
    const part = `browsers:${current}/${total}`
    const actual = projects(false, 'webkit', part)
    expect(actual.map(project => project.name)).toEqual(['webkit'])
    expect(actual[0]).toMatchObject({ dependencies: [], editor: true, productionCrash: false, probeCrash: false, restart: false })
    expect(shardOf('webkit', part)).toEqual({ current, total })
    expect(projects(false, 'chromium,chrome', part).map(project => project.name)).toEqual(['chromium', 'chrome'])
  })

  it('after-browsers 只有崩溃与重启项目，不再依赖浏览器项目（工作流排在各片都通过之后），不分片；工作进程与时限照旧', () => {
    const webkit = projects(false, 'webkit', 'after-browsers')
    expect(webkit.map(project => project.name)).toEqual(['crash-webkit'])
    expect(webkit[0]).toMatchObject({ dependencies: [], productionCrash: true, probeCrash: true, editor: false, restart: false, workers: 1, timeout: 300_000 })
    expect(shardOf('webkit', 'after-browsers')).toBeNull()
    const chromium = projects(false, 'chromium', 'after-browsers')
    expect(chromium.map(project => project.name)).toEqual(['crash-chromium', 'restart'])
    expect(chromium[0]).toMatchObject({ dependencies: [], workers: 1, timeout: 300_000 })
    expect(chromium[1]).toMatchObject({ restart: true, dependencies: ['crash-chromium'], workers: 1, timeout: 120_000 })
  })

  it.each(['', 'browsers', 'browsers:0/2', 'browsers:3/2', 'browsers:1/1', 'browsers:1/2x', 'browsers:01/2', 'crash', 'after-browsers ', 'browsers:1/2,after-browsers'])('不认得的写法（%j）让配置报错，不悄悄跑全部或少跑', (part) => {
    expect(() => projects(false, 'webkit', part)).toThrow(/E2E_PART/)
  })
})

describe('拆开的几段按 Playwright 实际列举：合起来恰好是原来那一片（用例不变）', () => {
  // 线上的四片都照两片加一段拆（ci.yml）。Chrome、Edge 与 Chromium 收到同样的文件，重启项目只随 Chromium：核对它与 WebKit 就够
  it('Chromium：两片与 after-browsers 互不重叠，合起来恰好是原来的一片，重启与崩溃项目都在 after-browsers', () => {
    const whole = listed('chromium')
    const parts = ['browsers:1/2', 'browsers:2/2', 'after-browsers'].map(part => listed('chromium', part))
    expect(parts.map(part => part.length > 0), '每段都有').toEqual([true, true, true])
    expect(parts.flat().sort()).toEqual([...whole].sort())
    expect(new Set(parts.flat()).size, '互不重叠').toBe(whole.length)
    expect([...new Set(parts[2]?.map(test => test.split(' ')[0]))].sort()).toEqual(['crash-chromium', 'restart'])
  }, 300_000)

  // 两片是托管 Mac 与线上的拆法，三片是本机 Docker 的 Linux 全套的（tools/test-resources/linux-browser-profiles.json）
  it('WebKit：两片、三片都互不重叠、合起来恰好是原来的浏览器项目，after-browsers 恰好是原来的崩溃项目', () => {
    const whole = listed('webkit')
    const browserTests = whole.filter(test => test.startsWith('webkit '))
    const crashTests = whole.filter(test => test.startsWith('crash-webkit '))
    expect(browserTests.length + crashTests.length).toBe(whole.length)
    expect(browserTests.length).toBeGreaterThan(0)
    expect(crashTests.length).toBeGreaterThan(0)
    for (const total of [2, 3]) {
      const shards = Array.from({ length: total }, (_, index) => listed('webkit', `browsers:${index + 1}/${total}`))
      expect(shards.map(shard => shard.length > 0), `分 ${total} 片，每片都有`).toEqual(shards.map(() => true))
      const together = shards.flat()
      expect(new Set(together).size, `分 ${total} 片，互不重叠`).toBe(together.length)
      expect(together.sort(), `分 ${total} 片，合起来恰好是全部`).toEqual([...browserTests].sort())
    }
    expect(listed('webkit', 'after-browsers').sort()).toEqual([...crashTests].sort())
  }, 300_000)
})
