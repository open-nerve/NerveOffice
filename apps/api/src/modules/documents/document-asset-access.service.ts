import type { Transaction } from '../database/index.ts'
import type { Actor } from './document-access-policy.ts'
import { Injectable } from '@nestjs/common'
import { documentPermissionsOf } from './access-rules.ts'
import { DocumentAccessPolicy, MISSING_DOCUMENT } from './document-access-policy.ts'
import { DocumentAssetsRepository } from './document-assets.repository.ts'
import { DocumentCheckpointClock } from './document-checkpoint-clock.ts'
import { DocumentHistoryRepository } from './document-history.repository.ts'
import { DocumentsRepository } from './documents.repository.ts'

/** 图片的当前引用授权：复用文档的可见范围与权限策略，所有查询属于调用方的同一个只读快照。 */
@Injectable()
export class DocumentAssetAccessService {
  constructor(
    private readonly policy: DocumentAccessPolicy,
    private readonly documents: DocumentsRepository,
    private readonly clock: DocumentCheckpointClock,
    private readonly links: DocumentAssetsRepository,
    private readonly history: DocumentHistoryRepository,
  ) {}

  async canRead(actor: Actor, assetId: string, transaction: Transaction): Promise<boolean> {
    const spaces = await this.policy.visibleSpaces(actor, transaction)
    const document = await this.documents.firstAccessibleAssetSource({ spaceIds: spaces.map(({ space }) => space.id), grantsOf: actor.userId }, assetId, transaction)
    // 无可见来源也执行完整权限查询；不按图片存在与否或隐藏引用数量提前返回。
    const access = await this.policy.accessOf(actor.userId, document ?? MISSING_DOCUMENT, transaction)
    const scope = await this.policy.historyScope(actor, transaction)
    const [historical] = await this.documents.historyAssetSources(scope, [assetId], await this.clock.now(transaction), transaction)
    const historyAccess = await this.policy.accessOf(actor.userId, historical ?? MISSING_DOCUMENT, transaction)
    const historyAllowed = historical !== undefined && historyAccess !== undefined && documentPermissionsOf(historyAccess, historical, actor.userId).canViewHistory
    return (document !== undefined && access !== undefined) || historyAllowed
  }

  /**
   * 这些图片里哪些能经文档读到（M6-P5，DEF-088）：规则与上面单张的相同（两者逐项对照的用例见 tests/integration 的 asset-readable.test.ts），
   * 查询的条数与图片张数无关，单张的读取因此照旧，不为批量多查。看不到与不存在的走同样的语句：候选只按能访问的范围取。
   */
  async readableOf(actor: Actor, assetIds: readonly string[], transaction: Transaction): Promise<ReadonlySet<string>> {
    const spaces = await this.policy.visibleSpaces(actor, transaction)
    const current = await this.documents.assetSources({ spaceIds: spaces.map(({ space }) => space.id), grantsOf: actor.userId }, assetIds, transaction)
    const now = await this.clock.now(transaction)
    const historical = await this.documents.historyAssetSources(await this.policy.historyScope(actor, transaction), assetIds, now, transaction)
    const sources = await this.documents.findManyWithGrants(actor.userId, [...new Set([...current, ...historical].map(row => row.id))], transaction)
    const access = await this.policy.accessOfMany(actor.userId, sources.map(row => ({ document: row, grant: row.grantRole ?? undefined })), transaction)
    const readable = sources.filter(row => access.has(row.id))
    const withHistory = readable.filter((row) => {
      const located = access.get(row.id)
      return located !== undefined && documentPermissionsOf(located.access, row, actor.userId).canViewHistory
    })
    const linked = await this.links.referencedIds(readable.map(row => row.id), assetIds, transaction)
    const kept = await this.history.referencedIds(withHistory.map(row => row.id), assetIds, now, transaction)
    return new Set([...linked, ...kept])
  }
}
