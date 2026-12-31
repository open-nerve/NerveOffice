// 崩溃工具的 IndexedDB 日志（M4-P1 设计 §3.8，S9 第 5 项要用；support/leveldb-log.ts）：每次结束之后记下日志结尾的状态；往结尾补一个只有头的
// 记录，核对 Chromium 之后怎样处理——S7 的调查查明的缺陷（UR-034，docs/upstream/UR-034-chromium-indexeddb-torn-log-wipe.md）：被结束在追加一条
// 记录的两次 write 之间时结尾只剩记录头，下一次打开时这半条被悄悄丢掉、数据都在，但新数据接在它后面写（reuse_logs）；再下一次打开时校验和
// 不符，Chromium 删掉这个来源的全部 IndexedDB。
// 上游从 159.0.8154.112 起关掉了日志复用（理由是“至少等 LevelDB 更新”，以后可能重新打开），新版本不再删库。CI 装的是当时最新的稳定版 Chrome 与
// Edge，Playwright 自带的 Chromium 要旧一些：两种都会遇到，用例按日志结尾的状态各核对各的（AFTER_TORN，需求方 2026-12-24 决定）。
// 用页面里裸的 IndexedDB（两个库：同一个来源的全部库都会被删），不经应用的代码；只给同源空白夹具页返回静态 HTML。登录页已有本机维护，
// 会提前建库或消耗损坏后的首次打开，不能再用作空白页。这里不拦截存储或改写任何浏览器 API。只看被测来源
// （baseURL）的那一条日志：浏览器可能给内建的来源另建 IndexedDB。
// 资料目录里没有这个来源的 LevelDB IndexedDB（浏览器换了后端，例如 Chromium 的 SQLite 后端）时，失败说明以"UR-034 的前提不在了"开头。到时先用
// S7 调查的自然出现的循环在新后端上重查崩溃之后会不会丢库、丢成什么样，再定这里怎样核对；UR-034 与设计 §3.8 一并订正。
import type { Page } from '@playwright/test'
import type { CrashReport, CrashTool, PersistentLaunch } from '../../support/browser-crash.ts'
import { expect, expectCrashed, indexedDbLogOf, test } from '../../support/browser-crash.ts'

/** 只隔离应用启动；来源、持久资料目录及 IndexedDB/LevelDB 仍完全由真实浏览器管理。 */
async function openStoragePage(page: Page): Promise<void> {
  await page.route('**/__crash-indexeddb-fixture__', async route => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><title>IndexedDB crash fixture</title>',
  }))
  await page.goto('/__crash-indexeddb-fixture__')
}

/** 往库里写几条（strict，等提交） */
async function put(page: Page, database: string, entries: Record<string, string>): Promise<void> {
  await page.evaluate(async ({ database, entries }) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const opening = indexedDB.open(database, 1)
      opening.onupgradeneeded = () => opening.result.createObjectStore('s')
      opening.onsuccess = () => resolve(opening.result)
      opening.onerror = () => reject(opening.error ?? new Error('打不开库'))
    })
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('s', 'readwrite', { durability: 'strict' })
      for (const [key, value] of Object.entries(entries))
        tx.objectStore('s').put(value, key)
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error ?? new Error('事务中止'))
    })
    db.close()
  }, { database, entries })
}

/** 库名 → 键 → 值 */
type Databases = Readonly<Record<string, Readonly<Record<string, unknown>>>>

interface Contents {
  /** 打不开、读不出时浏览器给的错误名（DOMException 的 name） */
  readonly errors: readonly string[]
  /** 与 errors 一一对应的说明，只写进失败时的报错 */
  readonly reasons: readonly string[]
  readonly databases: Databases
}

/** 读一遍这个来源现有的库，键与值在同一个事务里读；浏览器报的错连名字交回，别的异常照样抛出 */
async function readDatabases(page: Page): Promise<{ readonly databases: Databases } | { readonly error: string, readonly reason: string }> {
  return page.evaluate(async () => {
    async function entriesOf(name: string): Promise<Record<string, unknown>> {
      return new Promise((resolve, reject) => {
        const opening = indexedDB.open(name)
        opening.onerror = () => reject(opening.error ?? new Error('打不开库'))
        opening.onsuccess = () => {
          const db = opening.result
          try {
            const tx = db.transaction('s')
            const [keys, values] = [tx.objectStore('s').getAllKeys(), tx.objectStore('s').getAll()]
            tx.oncomplete = () => {
              db.close()
              resolve(Object.fromEntries(keys.result.map((key, index) => [String(key), values.result[index] as unknown])))
            }
            tx.onabort = () => {
              db.close()
              reject(tx.error ?? new Error('读不出'))
            }
          }
          catch (error) {
            db.close()
            reject(error)
          }
        }
      })
    }
    try {
      const databases: Record<string, Record<string, unknown>> = {}
      for (const { name } of await indexedDB.databases()) {
        if (name !== undefined)
          databases[name] = await entriesOf(name)
      }
      return { databases }
    }
    catch (error) {
      if (error instanceof DOMException)
        return { error: error.name, reason: error.message }
      throw error
    }
  })
}

/**
 * 这个来源现有的库与内容。Chromium 发现日志损坏的那一次打开报 UnknownError（随即删库重建），再问一次就是删过之后的样子：出错时记下、最多问三次
 */
async function contents(page: Page): Promise<Contents> {
  const [errors, reasons]: [string[], string[]] = [[], []]
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const read = await readDatabases(page)
    if ('databases' in read)
      return { errors, reasons, databases: read.databases }
    errors.push(read.error)
    reasons.push(read.reason)
  }
  throw new Error(`三次都读不出：${errors.map((name, index) => `${name}（${reasons[index]}）`).join('；')}`)
}

/** 补半条记录之前写下的两个库，与之后接着写的一条 */
const BEFORE_TORN = { 'nerve-crash-log-a': { k1: 'one', k2: 'two' }, 'nerve-crash-log-b': { other: 'kept?' } } as const
const WRITTEN_AFTER = { k3: 'x'.repeat(200) } as const

/**
 * 补过半条记录、之后写过一次并结束，再打开时应当看到的：只有这两种，按那次结束之后日志结尾的状态定，别的都算失败。
 * reused 是日志还是补过半条的那一个；errors 是浏览器给的错误名
 */
const AFTER_TORN = {
  /** 接着用旧日志：新写的接在那半条后面，校验和不符。第一次问报错，之后这个来源一个库都没有（两个库都被删） */
  corrupt: { reused: true, mismatch: true, errors: ['UnknownError'], databases: {} },
  /** 不再接着用旧日志：那半条随旧日志一起没了，日志是新起的。数据一条不少、内容不变，含刚写的 */
  clean: { reused: false, mismatch: false, errors: [], databases: { ...BEFORE_TORN, 'nerve-crash-log-a': { ...BEFORE_TORN['nerve-crash-log-a'], ...WRITTEN_AFTER } } },
} as const

/** 以同一个目录重开、打开同源空白夹具页 */
async function relaunched(crashTool: CrashTool, launch: PersistentLaunch, report: CrashReport): Promise<PersistentLaunch> {
  const next = await crashTool.relaunch(launch, report, { cookies: 'restore' })
  await openStoragePage(next.page)
  return next
}

/** 起一次、写一条、空闲时结束 */
async function crashAfterWrite(crashTool: CrashTool): Promise<{ readonly launch: PersistentLaunch, readonly report: CrashReport }> {
  const launch = await crashTool.launch()
  await openStoragePage(launch.page)
  await put(launch.page, 'nerve-crash-log-a', { k1: 'one' })
  const report = await crashTool.crash(launch)
  expectCrashed(report)
  return { launch, report }
}

test.describe('崩溃工具：IndexedDB 的日志', () => {
  test('Chromium 系：每次结束之后记下被测来源的日志结尾的状态，空闲时结束是完整的', async ({ crashTool, browserName, baseURL }) => {
    // eslint-disable-next-line playwright/no-skipped-test -- WebKit 的 IndexedDB 是 SQLite，没有 LevelDB 的日志（下一条用例核对它为空）
    test.skip(browserName === 'webkit', 'WebKit 的 IndexedDB 是 SQLite')
    const { report } = await crashAfterWrite(crashTool)
    expect(indexedDbLogOf(report, baseURL).tail.status).toBe('clean')
  })

  test('WebKit：IndexedDB 是 SQLite，结束之后没有日志可记，也不能补', async ({ crashTool, browserName }) => {
    // eslint-disable-next-line playwright/no-skipped-test -- 只核对 WebKit：Chromium 系由上一条用例核对
    test.skip(browserName !== 'webkit', '只核对 WebKit')
    const { launch, report } = await crashAfterWrite(crashTool)
    expect(report.indexedDbLogs).toEqual([])
    expect(() => crashTool.tearIndexedDbLog(launch, report)).toThrow(/Chromium/)
  })

  test('补一个只有头的记录：下一次打开数据都在、照常写；再下一次打开，接着用旧日志的内核删掉这个来源的全部 IndexedDB，不再接着用的数据一条不少（Chromium 系）', async ({ crashTool, browserName, baseURL }) => {
    // eslint-disable-next-line playwright/no-skipped-test -- WebKit 的 IndexedDB 是 SQLite，没有这个缺陷（S7 的调查：290 次强制结束没有丢失）
    test.skip(browserName === 'webkit', 'WebKit 的 IndexedDB 是 SQLite，没有这个缺陷')
    let launch = await crashTool.launch()
    await openStoragePage(launch.page)
    for (const [database, entries] of Object.entries(BEFORE_TORN))
      await put(launch.page, database, entries)
    let report = await crashTool.crash(launch)
    expectCrashed(report)
    const torn = crashTool.tearIndexedDbLog(launch, report)
    expect(torn.tail.status).toBe('torn-payload')
    expect(torn.record.declaredLength).toBe(64)

    // 下一次打开：那半条被悄悄丢掉，数据都在；接着写一条（提交了）
    launch = await relaunched(crashTool, launch, report)
    expect(await contents(launch.page)).toEqual({ errors: [], reasons: [], databases: BEFORE_TORN })
    await put(launch.page, 'nerve-crash-log-a', WRITTEN_AFTER)
    report = await crashTool.crash(launch)
    expectCrashed(report)
    const log = indexedDbLogOf(report, baseURL)
    expect(Object.keys(AFTER_TORN), `日志结尾既不是坏的也不是完整的：${JSON.stringify(log)}`).toContain(log.tail.status)

    // 再下一次打开：看到的与日志结尾的状态对得上
    launch = await relaunched(crashTool, launch, report)
    const after = await contents(launch.page)
    expect({
      reused: log.log === torn.log,
      mismatch: log.tail.detail.includes('checksum mismatch'),
      errors: after.errors,
      databases: after.databases,
    }, `日志 ${torn.log} → ${log.log}，结尾 ${JSON.stringify(log.tail)}，报的错 ${JSON.stringify(after.reasons)}`).toEqual(AFTER_TORN[log.tail.status as keyof typeof AFTER_TORN])
  })
})
