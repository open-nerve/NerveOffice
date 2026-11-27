// Vitest：单元、普通集成、容量集成与计时集成分项目；容量项目等普通项目收尾后执行，计时项目再等容量项目收尾后单独执行（规范 §8）。
import process from 'node:process'
import { defaultClientConditions, defaultServerConditions } from 'vite'
import { configDefaults, defineConfig, defineProject } from 'vitest/config'

const SOURCE_CONDITION = '@nerve-office/source'
const CAPACITY_TEST = 'tests/integration/src/assets/asset-references-bulk.test.ts'
// 登录耗时测试（比较两条登录路径的耗时，规范 §8.4）：与其他测试文件并行时争 CPU，墙上耗时的比值会越界（DEF-091），排在容量组之后单独执行。
// 这一组只有它一个文件；组内没有设成串行，再放进别的文件会彼此并行。
const TIMING_TEST = 'tests/integration/src/auth/login-timing.test.ts'

// 三个集成项目共享解析、进程池、setup 和预算；只拆文件与调度组。
const integration = defineProject({
  // node 环境的解析条件要写在 ssr 下：Vite 8 里顶层的 resolve.conditions 只作用于浏览器环境
  ssr: { resolve: { conditions: [SOURCE_CONDITION, ...defaultServerConditions] } },
  test: {
    environment: 'node',
    // 每个测试文件一个进程（Vitest 默认）：login-timing.test.ts 按本进程 CPU 时间量哈希计算量，不能换线程池。
    pool: 'forks',
    // single-query：每条用例之后核对应用的一个连接上没有并发过查询。
    setupFiles: ['tests/integration/src/setup/database.ts', 'tests/integration/src/setup/single-query.ts'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
})

export default defineConfig({
  test: {
    projects: [
      {
        // node 环境的解析条件要写在 ssr 下：Vite 8 里顶层的 resolve.conditions 只作用于浏览器环境
        ssr: { resolve: { conditions: [SOURCE_CONDITION, ...defaultServerConditions] } },
        test: {
          name: 'unit',
          environment: 'node',
          // api 的装饰器元数据由 Oxc 按 apps/api/tsconfig.json 输出（ADR-004）
          // tests/e2e/support 里的纯函数（例如页面错误里哪些是浏览器的通知）与真实 Safari 自检的驱动脚本（tests/e2e/safari）里的纯函数
          // 也在这里测，不用起浏览器；E2E 与集成测试共用的测试辅助（tests/shared，例如测试库的命名）同样
          include: ['packages/*/src/**/*.test.ts', 'tools/src/**/*.test.ts', 'apps/*/build/**/*.test.ts', 'apps/api/src/**/*.test.ts', 'tests/e2e/support/**/*.test.ts', 'tests/e2e/safari/**/*.test.ts', 'tests/shared/**/*.test.ts'],
        },
      },
      {
        extends: './apps/web/vite.config.ts',
        resolve: { conditions: [SOURCE_CONDITION, ...defaultClientConditions] },
        test: {
          name: 'unit-web',
          root: './apps/web',
          environment: 'jsdom',
          include: ['src/**/*.test.{ts,tsx}'],
          setupFiles: ['./vitest.setup.ts'],
        },
      },
      {
        ...integration,
        test: {
          ...integration.test,
          name: 'integration',
          include: ['tests/integration/src/**/*.test.ts'],
          exclude: [...configDefaults.exclude, CAPACITY_TEST, TIMING_TEST],
        },
      },
      {
        ...integration,
        test: {
          ...integration.test,
          name: 'integration-capacity',
          include: [CAPACITY_TEST],
          sequence: { groupOrder: 1 },
        },
      },
      {
        ...integration,
        test: {
          ...integration.test,
          name: 'integration-timing',
          include: [TIMING_TEST],
          sequence: { groupOrder: 2 },
        },
      },
    ],
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**', 'apps/api/src/**', 'apps/web/src/**', 'apps/web/build/**', 'tools/src/**'],
      exclude: [
        '**/*.test.{ts,tsx}',
        // 测试辅助（*.test-support.ts、*.test-support.tsx）只被测试引用（lint 规则 nerve/test-code-only-in-tests 保证），不进构建产物
        '**/*.test-support.{ts,tsx}',
        // 入口文件只负责挂载，由 E2E 覆盖
        'apps/web/src/entries/**',
        // api 的进程入口与命令行入口只做组装，由进程测试覆盖（子进程不统计覆盖率）
        'apps/api/src/app/main.ts',
        'apps/api/src/cli/**',
        // 迁移是 SQL 与 JSON，不是代码
        'apps/api/src/db/migrations/**',
        // 编辑器适配层以 E2E 为主（规范 §8.3）
        'apps/web/src/editor/**',
        // 本机发件箱的 IndexedDB 接线（库的打开与升级、存储的事务、列表的索引）：jsdom 与 Node 都没有 IndexedDB，也不引入 fake-indexeddb
        // （它模拟不了配额与"事务里 await 别的异步就自动提交"），由三个浏览器的浏览器层用例覆盖（tests/e2e/specs/outbox，M4-P1 设计 §1 偏差 8）；
        // 判定都是纯函数，在单元测试里测：栅栏、恢复与保留期（writer-fence.ts），记录与提示的读法（draft-record.ts、recovery-notice.ts），
        // 能不能封草稿（draft-codec.ts 的 canSealDrafts）
        'apps/web/src/shared/outbox/database.ts',
        'apps/web/src/shared/outbox/draft-store.ts',
        'apps/web/src/shared/outbox/draft-index.ts',
        // 编辑器页测试构建里的探针：只在测试构建里，浏览器层用例经它调用生产代码
        'apps/web/src/features/document-editor/outbox/testing/**',
        // 命令行入口只做参数解析与输出，规则本身在各自的模块里测试
        'tools/src/**/cli.ts',
        'tools/src/**/*-cli.ts',
        'tools/src/git/commit-msg.ts',
        // 构建插件的测试样例工程
        'apps/web/build/fixtures/**',
      ],
      reporter: ['text-summary', 'html', 'json-summary'],
      reportsDirectory: process.env.NERVE_TEST_COVERAGE_DIR ?? 'coverage',
      thresholds: {
        'packages/contracts/src/**': { lines: 90 },
        'apps/api/src/**': { lines: 80 },
        'apps/web/src/**': { lines: 70 },
        'apps/web/build/**': { lines: 80 },
        'tools/src/**': { lines: 80 },
      },
    },
  },
})
