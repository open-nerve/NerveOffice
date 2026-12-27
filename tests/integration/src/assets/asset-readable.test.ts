// DEF-088（M6-P5）：GET /api/assets/readable——已经打开的页面核对正在显示的图片还能不能读，不下载字节。
// 批量的判定与单张读取（GET /api/assets/:assetId）逐项对照：同一个人、同一批图片，列出来的正好是单张读得到的那些
import type { TestAccount } from '../support/accounts.ts'
import type { TestApp } from '../support/api-app.ts'
import type { TestDatabase } from '../support/database.ts'
import type { LoggedIn } from '../support/session-client.ts'
import { randomUUID } from 'node:crypto'
import { AssetReadService, DocumentCheckpointClock } from '@nerve-office/api/testing'
import { errorResponseSchema, READABLE_ASSETS_MAX_IDS, readableAssetsResponseSchema } from '@nerve-office/contracts'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAccount } from '../support/accounts.ts'
import { startTestApp } from '../support/api-app.ts'
import { uploadTestAsset } from '../support/assets.ts'
import { parseExact } from '../support/contracts.ts'
import { createTestDatabase } from '../support/database.ts'
import { captureHistory } from '../support/document-history.ts'
import { seedDocument } from '../support/documents.ts'
import { removeGrant, setGrant } from '../support/grants.ts'
import { whileHolding } from '../support/held-lock.ts'
import { asUser, login } from '../support/session-client.ts'
import { createTeamSpace, setSpaceState } from '../support/spaces.ts'
import { captureStatements } from '../support/statement-capture.ts'

interface Client { readonly account: TestAccount, readonly session: LoggedIn }
let database: TestDatabase
let app: TestApp
let owner: Client
let reader: Client
let member: Client
let outsider: Client
let administrator: Client
let at: Date

beforeAll(async () => {
  database = await createTestDatabase()
  app = await startTestApp({ databaseUrl: database.url, env: { NERVE_DATABASE_STATEMENT_TIMEOUT_MS: '500' } })
  const client = async (username: string, systemRole: 'member' | 'admin' = 'member'): Promise<Client> => {
    const account = await createAccount(database, { username, systemRole })
    return { account, session: await login(app.baseUrl, username, account.password) }
  }
  owner = await client('readable-owner')
  reader = await client('readable-reader')
  member = await client('readable-member')
  outsider = await client('readable-outsider')
  administrator = await client('readable-admin', 'admin')
})
beforeEach(() => {
  at = new Date('2026-12-27T08:00:00Z')
  vi.spyOn(app.runtime.get(DocumentCheckpointClock), 'now').mockImplementation(async () => at)
})
afterEach(() => vi.restoreAllMocks())
afterAll(async () => {
  await app?.close()
  await database?.drop()
})

/** owner 上传的一张；默认已经过了上传窗口 */
async function upload(withinWindow = false): Promise<string> {
  const { assetId } = await uploadTestAsset(app.baseUrl, owner.session)
  if (!withinWindow)
    await database.query(async client => client.query('UPDATE assets SET created_at = now() - interval \'25 hours\' WHERE id = $1', [assetId]))
  return assetId
}

/** owner 的一份文档，引用这些图片 */
async function documentWith(assets: readonly string[], spaceId = owner.account.personalSpaceId): Promise<string> {
  const { id } = await seedDocument(database, { spaceId, createdBy: owner.account.id, title: '引用图片' })
  for (const asset of assets)
    await database.query(async client => client.query('INSERT INTO document_asset_links (document_id, asset_id) VALUES ($1, $2)', [id, asset]))
  return id
}

/** 这份文档换成只引用这一张 */
async function relink(documentId: string, asset: string): Promise<void> {
  await database.query(async client => client.query('UPDATE document_asset_links SET asset_id = $2 WHERE document_id = $1', [documentId, asset]))
}

async function readable(ids: readonly string[], who: Client): Promise<readonly string[]> {
  const response = await asUser(app.baseUrl, who.session, `/api/assets/readable?ids=${ids.join(',')}`)
  expect(response.status).toBe(200)
  return parseExact(readableAssetsResponseSchema, await response.json()).readable
}

/** 逐张读取的结果：读得到的那些 */
async function readOneByOne(ids: readonly string[], who: Client): Promise<string[]> {
  const found: string[] = []
  for (const id of ids) {
    const response = await asUser(app.baseUrl, who.session, `/api/assets/${id}`)
    if (response.headers.get('X-Asset-Status') === '200')
      found.push(id)
    await response.arrayBuffer()
  }
  return found
}

describe('US-M6-14 核对正在显示的图片还能不能读（DEF-088）', () => {
  it('五个人、十三种来路：列出来的正好是逐张读得到的那些', async () => {
    const team = await createTeamSpace(database, { name: '核对图片的团队', createdBy: administrator.account.id, members: { [owner.account.id]: 'admin', [member.account.id]: 'viewer' } })
    const everyone = await createTeamSpace(database, { name: '全员可见、已归档', createdBy: administrator.account.id, members: { [owner.account.id]: 'admin' } })
    const assets = {
      justUploaded: await upload(true),
      orphan: await upload(),
      personal: await upload(),
      shared: await upload(),
      team: await upload(),
      archived: await upload(),
      trashed: await upload(),
      history: await upload(),
      expiredHistory: await upload(),
      // 同一份文档里各一张：现在用着的、只剩历史的、历史过了期的
      sameDocument: await upload(),
      sameDocumentHistory: await upload(),
      sameDocumentExpired: await upload(),
      missing: randomUUID(),
    }
    await documentWith([assets.personal])
    const shared = await documentWith([assets.shared])
    await setGrant(database, { documentId: shared, userId: reader.account.id, role: 'viewer', grantedBy: owner.account.id })
    await documentWith([assets.team], team)
    await documentWith([assets.archived], everyone)
    await setSpaceState(database, everyone, { visibleToAll: true, status: 'archived' })
    const trashed = await documentWith([assets.trashed], team)
    expect((await asUser(app.baseUrl, owner.session, `/api/documents/${trashed}`, { method: 'DELETE' })).status).toBe(204)
    // 只剩历史引用的：可编辑的人能看历史，只读的人不能；过了期的谁都不能。读得到这份文档现在用的图片，不等于读得到它历史里的
    at = new Date('2026-12-19T08:00:00Z')
    const expired = await documentWith([assets.expiredHistory])
    const mixed = await documentWith([assets.sameDocumentExpired])
    await captureHistory(app, expired)
    await captureHistory(app, mixed)
    at = new Date('2026-12-27T08:00:00Z')
    const kept = await documentWith([assets.history])
    await relink(mixed, assets.sameDocumentHistory)
    await captureHistory(app, kept)
    await captureHistory(app, mixed)
    await relink(mixed, assets.sameDocument)
    await database.query(async client => client.query('DELETE FROM document_asset_links WHERE document_id = ANY($1::uuid[])', [[expired, kept]]))
    await setGrant(database, { documentId: kept, userId: reader.account.id, role: 'editor', grantedBy: owner.account.id })
    await setGrant(database, { documentId: kept, userId: outsider.account.id, role: 'viewer', grantedBy: owner.account.id })
    await setGrant(database, { documentId: mixed, userId: reader.account.id, role: 'viewer', grantedBy: owner.account.id })
    await setGrant(database, { documentId: mixed, userId: member.account.id, role: 'editor', grantedBy: owner.account.id })

    const ids = Object.values(assets)
    const names = (found: readonly string[]): string[] => Object.entries(assets).flatMap(([name, id]) => found.includes(id) ? [name] : [])
    const batch: Record<string, string[]> = {}
    const single: Record<string, string[]> = {}
    for (const [name, who] of Object.entries({ owner, reader, member, outsider, administrator })) {
      batch[name] = names(await readable(ids, who))
      single[name] = names(await readOneByOne(ids, who))
    }
    expect(batch).toEqual(single)
    // 样本本身区分得开：不是谁都读得到，也不是谁都读不到
    expect(batch).toEqual({
      owner: ['justUploaded', 'personal', 'shared', 'team', 'archived', 'history', 'sameDocument', 'sameDocumentHistory'],
      reader: ['shared', 'archived', 'history', 'sameDocument'],
      member: ['team', 'archived', 'sameDocument', 'sameDocumentHistory'],
      outsider: ['archived'],
      administrator: ['archived'],
    })
  })

  it('撤掉单独的分享：下一次核对就不再列出；重复的标识只列一次', async () => {
    const asset = await upload()
    const documentId = await documentWith([asset])
    await setGrant(database, { documentId, userId: reader.account.id, role: 'viewer', grantedBy: owner.account.id })
    expect(await readable([asset, asset.toUpperCase()], reader)).toEqual([asset])
    await removeGrant(database, documentId, reader.account.id)
    expect(await readable([asset], reader)).toEqual([])
  })

  it('不读文件；语句的条数与图片张数、文档份数无关，看不到的与不存在的执行同样的语句', async () => {
    const files = vi.spyOn(app.runtime.get(AssetReadService), 'readAuthorized')
    const hidden = await upload()
    await documentWith([hidden])
    const more = [await upload(), await upload(), await upload()]
    for (const asset of more)
      await captureHistory(app, await documentWith([asset]))
    const many = [hidden, ...Array.from({ length: READABLE_ASSETS_MAX_IDS - 1 }, () => randomUUID())]
    const capture = captureStatements(database.name)
    try {
      const statements = async (ids: readonly string[], who: Client, found: readonly string[]): Promise<readonly string[]> => (await capture.during(async () => expect((await readable(ids, who)).toSorted()).toEqual(found.toSorted()))).statements
      const one = await statements([hidden], outsider, [])
      expect(await statements([randomUUID()], outsider, [])).toEqual(one)
      expect(await statements(many, outsider, [])).toEqual(one)
      // 都读得到，分属几份文档、各有历史：与只问一张相同
      expect(await statements(more, owner, more)).toEqual(await statements(more.slice(0, 1), owner, more.slice(0, 1)))
    }
    finally {
      capture.restore()
    }
    expect(files).not.toHaveBeenCalled()
  })

  it('没有登录照常 401；标识不合法、一个也没有、超过上限、重复的参数都是 400', async () => {
    const anonymous = await fetch(`${app.baseUrl}/api/assets/readable?ids=${randomUUID()}`)
    expect(anonymous.status).toBe(401)
    expect(errorResponseSchema.parse(await anonymous.json()).error.code).toBe('UNAUTHENTICATED')
    const tooMany = Array.from({ length: READABLE_ASSETS_MAX_IDS + 1 }, () => randomUUID()).join(',')
    for (const query of ['', '?ids=', '?ids=not-an-id', `?ids=${tooMany}`, `?ids=${randomUUID()}&ids=${randomUUID()}`])
      expect((await asUser(app.baseUrl, owner.session, `/api/assets/readable${query}`)).status, query.slice(0, 30)).toBe(400)
  })

  it('数据库忙到超时：回答 503、请过一会儿再来，不说成读不到；放开之后照常', async () => {
    const asset = await upload(true)
    const response = await whileHolding(database, async client => client.query('LOCK TABLE assets IN ACCESS EXCLUSIVE MODE'), async () => asUser(app.baseUrl, owner.session, `/api/assets/readable?ids=${asset}`))
    expect(response.status).toBe(503)
    expect(response.headers.get('retry-after')).toBe('5')
    expect(await readable([asset], owner)).toEqual([asset])
  })
})
