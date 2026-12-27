// 仓储里按一串 id 读写的每一条语句（M2-P6 复核 A 的 S-2、B 的 G1）：不论多少个 id，都作为一个数组参数交给数据库。
// PostgreSQL 一条语句最多 65535 个参数。逐个传参（IN ($1, $2, …)）的写法在子树里的文档、连带的删除单元超过这个数时，
// 删除、永久删除、跨空间移动每次都失败，定时清理也一直清不掉那一单。
// 这里不连数据库：假的连接记下每条语句与它的参数（事务由真实的 TransactionRunner 开，recorded-statements.test-support.ts），
// 用超过上限的 id 个数调用每个方法，核对每条语句的参数个数与 id 的个数无关、这串 id 作为一个数组参数出现。
// 这些语句在真实数据库上的行为由集成测试覆盖。
import type { Transaction } from '../database/index.ts'
import type { RecordedStatement as Statement } from './recorded-statements.test-support.ts'
import { describe, expect, it } from 'vitest'
import { DocumentsRepository } from './documents.repository.ts'
import { EditLeasesRepository } from './edit-leases.repository.ts'
import { FoldersRepository } from './folders.repository.ts'
import { recordStatements } from './recorded-statements.test-support.ts'
import { TrashEntriesRepository } from './trash-entries.repository.ts'

/** 比 PostgreSQL 一条语句的参数上限（65535）多 */
const COUNT = 70_000
const IDS = Array.from({ length: COUNT }, (_, index) => `0199a2c4-0000-7000-8000-${String(index).padStart(12, '0')}`)
const SPACE = '0199a2c4-0000-7000-8000-0000000000a1'
const USER = '0199a2c4-0000-7000-8000-00000000000a'
const ENTRY = '0199a2c4-0000-7000-8000-0000000000e1'

interface Repositories {
  readonly documents: DocumentsRepository
  readonly folders: FoldersRepository
  readonly entries: TrashEntriesRepository
  readonly leases: EditLeasesRepository
}

/** 在一个事务里调用仓储，返回它发出的语句（去掉事务自己的 begin、确认事务可用的 SELECT 1、commit） */
async function statementsOf(call: (repositories: Repositories, transaction: Transaction) => Promise<unknown>, respond?: (text: string) => unknown[]): Promise<Statement[]> {
  return recordStatements(async (executor, transaction) => {
    // 事务里的执行器本身就是一个 Drizzle 实例：不收事务的方法（列表、搜索、路径）也经它发语句
    const db = executor as ConstructorParameters<typeof DocumentsRepository>[0]
    await call({ documents: new DocumentsRepository(db), folders: new FoldersRepository(db), entries: new TrashEntriesRepository(db), leases: new EditLeasesRepository(db) }, transaction)
  }, respond)
}

/** 每条语句只有几个参数；这串 id 作为一个数组参数出现，语句里对应的是 `= ANY($n::uuid[])` */
function expectIdArrayParameters(statements: readonly Statement[]): void {
  expect(statements.length).toBeGreaterThan(0)
  for (const statement of statements) {
    expect(statement.values.length).toBeLessThanOrEqual(8)
    expect(statement.values).toContainEqual(IDS)
    expect(statement.text).toMatch(/= ANY\(\$\d+::uuid\[\]\)/)
    expect(statement.text).not.toMatch(/\bin \(\$\d+, \$\d+/i)
  }
}

type Call = (repositories: Repositories, transaction: Transaction) => Promise<unknown>

/** 文档表上一条查询的条件（外层的 where 到 order by 之间）：选出的列里也有子查询的 WHERE，只看外层的 */
function whereOf(text: string): string {
  const at = text.indexOf('from "documents" where ')
  const end = text.indexOf(' order by ', at)
  return at < 0 ? '' : text.slice(at + 'from "documents" where '.length, end < 0 ? undefined : end)
}

const DOCUMENTS: Readonly<Record<string, Call>> = {
  '列出可访问的文档（看得到的空间）': async ({ documents }) => documents.listAccessible({ spaceIds: IDS, grantsOf: undefined }, { limit: 10 }),
  '列出可访问的文档（看得到的空间，并上授权）': async ({ documents }) => documents.listAccessible({ spaceIds: IDS, grantsOf: USER }, { limit: 10 }),
  '按标题搜索（看得到的空间）': async ({ documents }) => documents.searchByTitle({ spaceIds: IDS, grantsOf: undefined }, { limit: 10, titlePattern: '%周报%' }),
  '按标题搜索（看得到的空间，并上授权）': async ({ documents }) => documents.searchByTitle({ spaceIds: IDS, grantsOf: USER }, { limit: 10, titlePattern: '%周报%' }),
  '停用者文档的转移：锁住要转的文档': async ({ documents }, transaction) => documents.lockForTransfer(IDS, SPACE, transaction),
  '锁住这些文件夹里的文档（删除、跨空间移动、永久删除）': async ({ documents }, transaction) => documents.lockInFolders(IDS, SPACE, transaction),
  '锁住属于这些删除单元的文档': async ({ documents }, transaction) => documents.lockInEntries(IDS, transaction),
  '编辑者删文件夹：数别人的文档': async ({ documents }, transaction) => documents.countCreatedByOthers(IDS, SPACE, USER, transaction),
  '永久删除之前：数这个空间里正常状态的文档': async ({ documents }, transaction) => documents.countActiveInFolders(IDS, SPACE, transaction),
  '放进回收站': async ({ documents }, transaction) => documents.trash(IDS, ENTRY, transaction),
  '每个删除单元里的份数': async ({ documents }, transaction) => documents.countByTrashEntries(IDS, transaction),
  '单独删除的文档是哪一类': async ({ documents }, transaction) => documents.typesInTrashEntries(IDS, transaction),
  '永久删除': async ({ documents }, transaction) => documents.deleteMany(IDS, transaction),
  '跨空间移动': async ({ documents }, transaction) => documents.moveToSpace(IDS, SPACE, undefined, transaction),
}

const FOLDERS: Readonly<Record<string, Call>> = {
  '搜索结果的路径（起点与看得到的空间）': async ({ folders }) => folders.ancestorsOf(IDS, IDS),
  '永久删除之前：数正常状态的文件夹': async ({ folders }, transaction) => folders.countActive(IDS, transaction),
  '这些文件夹分属的删除单元': async ({ folders }, transaction) => folders.trashEntryIdsIn(IDS, transaction),
  '每个删除单元里的文件夹数': async ({ folders }, transaction) => folders.countByTrashEntries(IDS, transaction),
  '回收站列表里原位置的名称': async ({ folders }) => folders.activeNamesOf(IDS, SPACE),
  '整棵子树放进回收站': async ({ folders }, transaction) => folders.trashMany(IDS, ENTRY, transaction),
}

const TRASH_ENTRIES: Readonly<Record<string, Call>> = {
  '到期的删除单元（让开暂缓重试的那些）': async ({ entries }) => entries.listExpired(new Date('2026-10-28T03:00:00.000Z'), 50, IDS),
  '跨空间移动时迁走删除单元': async ({ entries }, transaction) => entries.moveToSpace(IDS, SPACE, transaction),
  '删掉删除单元': async ({ entries }, transaction) => entries.deleteMany(IDS, transaction),
}

describe(`仓储按一串 id 读写：${COUNT} 个 id 也只有一个数组参数`, () => {
  for (const [name, call] of Object.entries({ ...DOCUMENTS, ...FOLDERS, ...TRASH_ENTRIES })) {
    it(name, async () => {
      expectIdArrayParameters(await statementsOf(call))
    })
  }

  it('永久删除文件夹：按层数从深到浅逐层删，取层数与每一层的删除都只有一个数组参数', async () => {
    // 取层数的语句返回两层（行按列的顺序给出）；每一层删一次
    const statements = await statementsOf(async ({ folders }, transaction) => folders.deleteMany(IDS, transaction), text => text.startsWith('select distinct') ? [[3], [2]] : [])
    expect(statements.map(statement => statement.text.split(' ')[0])).toEqual(['select', 'delete', 'delete'])
    expectIdArrayParameters(statements)
  })

  it('收回写入权按范围锁租约（M3-P1）：这些文档上的、某人在这些文档上的——先锁文档行、再锁租约行，两条语句都只有数组参数', async () => {
    // 第一条语句（锁文档行）锁住了全部的文档，第二条按它们锁租约行：两串 id（锁住的、范围里的）各是一个数组参数
    const lockedAll = (text: string): unknown[] => text.includes('for update of "documents"') ? IDS.map(id => [id]) : []
    for (const scope of [{ kind: 'documents', documentIds: IDS }, { kind: 'userDocuments', userId: USER, documentIds: IDS }] as const) {
      const statements = await statementsOf(async ({ leases }, transaction) => leases.lockInScope(scope, transaction), lockedAll)
      expect(statements, scope.kind).toHaveLength(2)
      expectIdArrayParameters(statements)
    }
  })

  it('永久删除之前数正常状态的文档：带着空间的条件，与锁住时同形，走 (space_id, folder_id) 的索引（M2-P6 第 3 片复验）', async () => {
    const [statement] = await statementsOf(DOCUMENTS['永久删除之前：数这个空间里正常状态的文档'] ?? (async () => undefined))
    expect(statement?.text).toMatch(/"documents"\."space_id" = \$\d+/)
    expect(statement?.values).toContain(SPACE)
  })

  it('可访问文档的两半（M2-P5 设计 §3.4(2)）：不要授权那一半时语句里没有授权表；要时是同一条语句里的 EXISTS，与空间那一半是"或"', async () => {
    const [spacesOnly] = await statementsOf(async ({ documents }) => documents.listAccessible({ spaceIds: [SPACE], grantsOf: undefined }, { limit: 10 }))
    expect(spacesOnly?.text).not.toMatch(/document_grants/)
    const [both] = await statementsOf(async ({ documents }) => documents.listAccessible({ spaceIds: [SPACE], grantsOf: USER }, { limit: 10 }))
    expect(both?.text).toMatch(/"documents"\."status" = \$\d+ and \("documents"\."space_id" = ANY\(\$\d+::uuid\[\]\) or EXISTS \(SELECT 1 FROM "document_grants" WHERE \("document_grants"\."document_id" = "documents"\."id" and "document_grants"\."user_id" = \$\d+\)\)\)/)
    expect(both?.values).toContain(USER)
    // 只要授权那一半（"与我共享"，M2-P5 S3）：不带恒假的空间条件——`space_id = ANY('{}') OR EXISTS …` 里的 OR 让规划器只能扫整张
    // 文档表；只剩 EXISTS 时从授权表的 (user_id) 索引出发（真实的计划由集成测试 documents/shared-plan.test.ts 用 EXPLAIN 核对）
    for (const grantsOnly of [
      ...await statementsOf(async ({ documents }) => documents.listAccessible({ spaceIds: [], grantsOf: USER }, { limit: 10 })),
      ...await statementsOf(async ({ documents }) => documents.listGranted(USER, { limit: 10 })),
    ]) {
      const where = whereOf(grantsOnly.text)
      expect(where).toMatch(/^\("documents"\."status" = \$\d+ and EXISTS \(SELECT 1 FROM "document_grants" WHERE \("document_grants"\."document_id" = "documents"\."id" and "document_grants"\."user_id" = \$\d+\)\)\)$/)
      expect(where).not.toMatch(/space_id/)
      expect(grantsOnly.values).not.toContainEqual([])
    }
    // 两半都不要：恒为假，什么也查不出（不能因为没有条件就成了全部正常状态的文档）
    const [neither] = await statementsOf(async ({ documents }) => documents.listAccessible({ spaceIds: [], grantsOf: undefined }, { limit: 10 }))
    expect(whereOf(neither?.text ?? '')).toMatch(/^\("documents"\."status" = \$\d+ and false\)$/)
  })

  it('到期的删除单元：让开的那些写成 NOT (id = ANY(…))；没有要让开的就不带这个条件', async () => {
    const [except] = await statementsOf(TRASH_ENTRIES['到期的删除单元（让开暂缓重试的那些）'] ?? (async () => undefined))
    expect(except?.text).toMatch(/not "trash_entries"\."id" = ANY\(\$2::uuid\[\]\)/)
    const [none] = await statementsOf(async ({ entries }) => entries.listExpired(new Date('2026-10-28T03:00:00.000Z'), 50))
    expect(none?.text).not.toMatch(/ANY/)
    expect(none?.values).toHaveLength(2)
  })
})
