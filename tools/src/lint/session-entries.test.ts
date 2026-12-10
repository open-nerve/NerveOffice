// 共用编辑会话层两个入口的引用方（M6-P1 交接单的建议，M6-P2 S11 落实）：公开入口 index.ts 转出什么，两类编辑器的生产代码就能直接用什么，
// 多转出的内部部件会让它们绕开编辑模式与页面的协调，lint 拦不住（M6-P1 S6 spec §2）。P1 收尾时用临时脚本核对过一次，这里按仓库里实际的引用方
// 一直核对下去：
// - 公开入口的每个名字都有生产代码（不是 *.test.ts(x)、*.test-support.ts(x) 的源文件）在用：只有测试用到的放测试入口，没有引用方的删去；
// - 测试入口 index.test-support.ts 的每个名字都有测试在用，生产代码不引用它；
// - 两个入口不重复转出同一个名字；引用方引用的名字都在入口里，不整个命名空间引入（逐个列出，核对才准）。
// 只看会话层之外的文件（会话层内部经各自的文件引用）。引用按 lint 的格式认：import、export 与花括号之间一个空格，单引号
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, posix, relative, sep } from 'node:path'
import { describe, expect, it } from 'vitest'
import { REPO_ROOT } from '../shared/repo.ts'

const SESSION_DIR = 'apps/web/src/features/document-editor'
const ENTRIES = { public: 'index.ts', test: 'index.test-support.ts' } as const
type EntryKind = keyof typeof ENTRIES

/** 引用方所在的目录：web 的源码（两类编辑器、编辑器页的入口）与它们的测试，另加 E2E 与工具，免得漏掉 */
const SEARCH_DIRS = ['apps/web/src', 'tests', 'tools/src']
const SKIP_DIRS = new Set(['node_modules', 'dist', 'test-results'])
const TEST_FILE = /\.test(?:-support)?\.tsx?$/
/** 入口里逐个列出名字的转出：export { … } from '…'、export type { … } from '…' */
const EXPORT_LIST = /^export (?:type )?\{([^}]*)\} from '[^']+'/gm
/** 引用方逐个列出名字的引入与转出（可以跨行） */
const NAMED_REFERENCE = /^(?:import|export) (?:type )?\{([^}]*)\} from '([^']+)'/gm
/** 别的引入写法：默认引入、命名空间引入、整个转出（核对不了逐个名字） */
const OTHER_REFERENCE = /^(?:import (?!type \{|\{)[^'";]*?|export (?:type )?\*[^'";]*?) from '([^']+)'/gm

/** 花括号里的名字：去掉注释与行内的 type；`a as b` 在入口的转出里是 b（对外的名字），在引用方那里是 a（入口里的名字） */
function namesIn(list: string, side: 'exported' | 'referenced'): string[] {
  return list.replaceAll(/\/\/[^\n]*/g, '').split(',').map(item => item.trim().replace(/^type\s+/, '')).filter(item => item !== '').map((item) => {
    const [name = '', alias = name] = item.split(/\s+as\s+/)
    return side === 'exported' ? alias : name
  })
}

interface Entry {
  readonly names: readonly string[]
  /** 去掉逐个列出的转出之后还剩的 export：入口改了写法，这里就认不全名字 */
  readonly otherExports: readonly string[]
}

function readEntry(kind: EntryKind): Entry {
  const text = readFileSync(join(REPO_ROOT, SESSION_DIR, ENTRIES[kind]), 'utf8')
  const names = [...text.matchAll(EXPORT_LIST)].flatMap(([, list = '']) => namesIn(list, 'exported'))
  const otherExports = text.replaceAll(EXPORT_LIST, '').split('\n').filter(line => /^\s*export\b/.test(line))
  return { names, otherExports }
}

function* sourceFiles(dir: string): Generator<string> {
  for (const entry of readdirSync(join(REPO_ROOT, dir), { withFileTypes: true })) {
    const path = posix.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name) && path !== SESSION_DIR)
        yield* sourceFiles(path)
    }
    else if (/\.tsx?$/.test(entry.name)) {
      yield path
    }
  }
}

/** 相对引用指向哪个入口；不是入口就是 undefined */
function entryOf(file: string, specifier: string): EntryKind | undefined {
  if (!specifier.startsWith('.'))
    return undefined
  const target = relative(REPO_ROOT, join(REPO_ROOT, dirname(file), specifier)).split(sep).join('/')
  return (Object.keys(ENTRIES) as EntryKind[]).find(kind => target === `${SESSION_DIR}/${ENTRIES[kind]}`)
}

interface NameUses {
  readonly production: string[]
  readonly tests: string[]
}

interface Uses {
  /** 入口 → 名字 → 引用它的文件，按生产代码与测试分开 */
  readonly byEntry: Record<EntryKind, Map<string, NameUses>>
  /** 引用了入口的文件数（自检：不能一个都找不到） */
  readonly referrers: number
  readonly problems: readonly string[]
}

function collectUses(entries: Record<EntryKind, Entry>): Uses {
  const byEntry: Uses['byEntry'] = { public: new Map(), test: new Map() }
  const problems: string[] = []
  const files = new Set<string>()
  for (const dir of SEARCH_DIRS) {
    for (const file of sourceFiles(dir)) {
      const text = readFileSync(join(REPO_ROOT, file), 'utf8')
      const isTest = TEST_FILE.test(file)
      for (const [, list = '', specifier = ''] of text.matchAll(NAMED_REFERENCE)) {
        const kind = entryOf(file, specifier)
        if (kind === undefined)
          continue
        files.add(file)
        if (kind === 'test' && !isTest)
          problems.push(`生产代码引用测试入口：${file}`)
        for (const name of namesIn(list, 'referenced')) {
          if (!entries[kind].names.includes(name))
            problems.push(`${file} 引用的 ${name} 不在 ${ENTRIES[kind]} 里`)
          const uses = byEntry[kind].get(name) ?? { production: [], tests: [] }
          if (isTest)
            uses.tests.push(file)
          else
            uses.production.push(file)
          byEntry[kind].set(name, uses)
        }
      }
      for (const [statement, specifier = ''] of text.matchAll(OTHER_REFERENCE)) {
        if (entryOf(file, specifier) !== undefined)
          problems.push(`${file} 没有逐个列出名字（${statement.split('\n')[0] ?? ''}）`)
      }
    }
  }
  return { byEntry, referrers: files.size, problems }
}

describe('名字的解析', () => {
  it('去掉注释与行内的 type；a as b 在入口的转出里取 b，在引用方那里取 a', () => {
    const list = '\n  a,\n  type B, // 说明\n  c as d,\n  type e as f,\n'
    expect(namesIn(list, 'exported')).toEqual(['a', 'B', 'd', 'f'])
    expect(namesIn(list, 'referenced')).toEqual(['a', 'B', 'c', 'e'])
  })
})

describe('共用编辑会话层的两个入口按引用方核对（M6-P1 交接单的建议）', () => {
  const entries: Record<EntryKind, Entry> = { public: readEntry('public'), test: readEntry('test') }
  const uses = collectUses(entries)

  it('两个入口都只用逐个列出名字的转出，解析得出名字；找得到引用方', () => {
    expect(entries.public.otherExports).toEqual([])
    expect(entries.test.otherExports).toEqual([])
    expect(entries.public.names.length).toBeGreaterThan(10)
    expect(entries.test.names.length).toBeGreaterThan(10)
    expect(uses.referrers).toBeGreaterThan(10)
  })

  it('引用方引用的名字都在入口里，逐个列出；生产代码不引用测试入口', () => {
    expect(uses.problems).toEqual([])
  })

  it('两个入口不重复转出同一个名字', () => {
    expect(entries.public.names.filter(name => entries.test.names.includes(name))).toEqual([])
  })

  it('公开入口的每个名字都有生产代码在用：只有测试用到的放测试入口，没有引用方的删去', () => {
    const unused = entries.public.names.filter(name => (uses.byEntry.public.get(name)?.production.length ?? 0) === 0).map((name) => {
      const tests = uses.byEntry.public.get(name)?.tests ?? []
      return tests.length === 0 ? `${name}（没有引用方）` : `${name}（只有测试：${tests.join('、')}）`
    })
    expect(unused).toEqual([])
  })

  it('测试入口的每个名字都有测试在用', () => {
    expect(entries.test.names.filter(name => (uses.byEntry.test.get(name)?.tests.length ?? 0) === 0)).toEqual([])
  })
})
