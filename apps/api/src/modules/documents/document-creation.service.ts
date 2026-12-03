import type { CreatableDocumentType, CreatedDocument } from '@nerve-office/contracts'
import type { AuditOrigin } from '../audit/index.ts'
import type { Transaction } from '../database/index.ts'
import type { Actor } from './document-access-policy.ts'
import type { RevisionRow } from './document-revisions.repository.ts'
import { Buffer } from 'node:buffer'
import { randomUUID } from 'node:crypto'
import zlib from 'node:zlib'
import { DEFAULT_DOCUMENT_TITLES, docTemplateSnapshotFor, DOCUMENT_PROFILE_OF, PLATFORM_FORMAT_VERSION, sheetSnapshotFor, UNIVER_SDK_VERSION } from '@nerve-office/contracts'
import { Injectable } from '@nestjs/common'
import { AppError } from '../../shared/errors/app-error.ts'
import { AuditService } from '../audit/index.ts'
import { TransactionRunner } from '../database/index.ts'
import { SpacesService } from '../spaces/index.ts'
import { documentAccessIn, DocumentAccessPolicy, requireSpaceContent } from './document-access-policy.ts'
import { DocumentCheckpointService } from './document-checkpoint.service.ts'
import { DocumentContentsRepository } from './document-contents.repository.ts'
import { DocumentRevisionsRepository } from './document-revisions.repository.ts'
import { toDetail } from './document-views.ts'
import { DocumentsRepository } from './documents.repository.ts'
import { folderIdIn } from './folder-location.ts'
import { FoldersRepository } from './folders.repository.ts'
import { createdPayloadDigest } from './payload-digest.ts'
import { RequestLedger } from './request-ledger.ts'
import { inspectSnapshot } from './snapshot-inspection.ts'
import { SpaceTreeRepository } from './space-tree.repository.ts'

/** 新建请求（已经过 contracts 的校验）。 */
export interface CreateDocumentCommand {
  readonly type: CreatableDocumentType
  readonly title?: string | undefined
  readonly requestId: string
  /** 建在哪个空间；没有时是本人的个人空间（M1 兼容） */
  readonly spaceId?: string | undefined
  /** 建在那个空间里的哪个文件夹；没有时建在空间的根目录（M2-P4） */
  readonly folderId?: string | undefined
}

/** 各可新建类型的模板快照：换上文档的 unitId 之后的 JSON 文本（P4 设计 §3.4；文字文档的模板 M6-P2 设计 §3.5） */
const TEMPLATES: Readonly<Record<CreatableDocumentType, (unitId: string) => string>> = { sheet: sheetSnapshotFor, doc: docTemplateSnapshotFor }

/** 新文档的内容：模板换上 unitId 之后 gzip 压缩的字节，连同它的规范化哈希与非空的资源名（M3-P3 设计 §3.1） */
interface TemplateContent {
  readonly content: {
    readonly snapshot: Buffer
    readonly rawBytes: number
    readonly contentHash: Buffer
    readonly resourceNames: readonly string[]
  }
  /** 模板正文提取到的图片标识（模板没有图片，为空）；新建不登记关系，它们都记为修订的未登记标识（D-01） */
  readonly assetIds: readonly string[]
}

/**
 * 一份新文档的模板内容（M3-P3 设计 §3.1：新建也写哈希与非空的资源名，下一次保存按它们判断"内容相同"与"不缩水"）。
 * 哈希按每份文档单独算：模板的顶层 id 换成了这份文档的 unitId，unitId 不同哈希就不同。在主线程里调快照的检查（不经子进程）：
 * 模板约 1 KiB，检查与规范化不到一毫秒；模板过不了检查是平台自己的数据错了（模板的更新工具与 E2E 会先发现），按意外错误处理
 */
function templateContent(type: CreatableDocumentType, unitId: string): TemplateContent {
  const raw = Buffer.from(TEMPLATES[type](unitId), 'utf8')
  const inspected = inspectSnapshot(raw, DOCUMENT_PROFILE_OF[type])
  if (!inspected.ok)
    throw new Error(`新建用的模板过不了快照的检查：${inspected.rule}`)
  return {
    content: { snapshot: zlib.gzipSync(raw), rawBytes: raw.length, contentHash: Buffer.from(inspected.contentHash), resourceNames: inspected.nonEmptyResources },
    assetIds: inspected.assetIds,
  }
}

/**
 * 新建文档（M1-P4 设计 §3.4，M2-P2 设计 §3.6，M2-P4 加上目标文件夹）：
 * 在指定的空间（没有指定时是个人空间）的指定文件夹（没有指定时是空间的根目录）里建文档，
 * 内容取收敛的模板快照，修订号 1。要有新建权限：空间角色是编辑者及以上，空间没有归档。
 * requestId 幂等：同一个请求重试只建一份，重放返回那份文档的当前元数据；同一个 requestId 用于不同的请求时拒绝。
 * 响应带 replayed（M2-P6 复核第二批 S-1）：重放为真，客户端据此说明"上一次其实已经完成"，不当成这一次新建的
 */
@Injectable()
export class DocumentCreationService {
  constructor(
    private readonly transactions: TransactionRunner,
    private readonly documents: DocumentsRepository,
    private readonly contents: DocumentContentsRepository,
    private readonly revisions: DocumentRevisionsRepository,
    private readonly ledger: RequestLedger,
    private readonly folders: FoldersRepository,
    private readonly tree: SpaceTreeRepository,
    private readonly spaces: SpacesService,
    private readonly policy: DocumentAccessPolicy,
    private readonly audit: AuditService,
    private readonly checkpoints: DocumentCheckpointService,
  ) {}

  async create(actor: Actor, command: CreateDocumentCommand, origin: AuditOrigin): Promise<CreatedDocument> {
    const userId = actor.userId
    const title = command.title ?? DEFAULT_DOCUMENT_TITLES[command.type]
    const digest = createdPayloadDigest(command.type, title, command.spaceId, command.folderId)
    return this.transactions.run(async (transaction) => {
      // 同一个 requestId 的写入排队执行（事务的第一把锁，RequestLedger）：后到的一方在下面就能看到前一方的修订记录，按重放处理；
      // 它用在一次内容相同的保存上（回执）时 REQUEST_ID_CONFLICT
      const previous = await this.ledger.lockForCreated(command.requestId, transaction)
      if (previous !== undefined)
        return this.replay(userId, previous, digest, transaction)

      const spaceId = command.spaceId ?? await this.personalSpaceIdOf(userId, transaction)
      // 先判断（不加锁）：看不到与不能新建的请求不在空间行上取锁。再取共享锁、锁下再判断：
      // 与归档、移出成员（空间行的 FOR NO KEY UPDATE）互斥，它们提交之后的新建一定被拒绝
      await requireSpaceContent(this.policy, actor, spaceId, 'createDocuments', transaction)
      // 指定了文件夹才取空间树的锁（设计 §3.4 第 2 条）：这一份要落进目录树里，与删除、移动那个文件夹的操作串行，
      // 否则它可能落进一个正在进回收站的文件夹，成为"活文档挂在回收站的文件夹下"。
      // 建到空间根目录时不牵涉任何文件夹，不取这把锁：新建不因此与整理相互阻塞（保持 M2-P4 之前的开销）
      if (command.folderId !== undefined)
        await this.tree.lock([spaceId], transaction)
      await this.spaces.holdSpace(spaceId, transaction)
      const access = await requireSpaceContent(this.policy, actor, spaceId, 'createDocuments', transaction)
      // 锁下判断目标文件夹：不存在、已经在回收站里、在别的空间里都是同一个 NOT_FOUND（folder-location.ts）
      const folderId = await folderIdIn(this.folders, spaceId, command.folderId ?? null, transaction)

      const unitId = randomUUID()
      const document = await this.documents.insert({
        spaceId,
        folderId,
        type: command.type,
        title,
        createdBy: userId,
        unitId,
        profile: DOCUMENT_PROFILE_OF[command.type],
        formatVersion: PLATFORM_FORMAT_VERSION,
        sdkVersion: UNIVER_SDK_VERSION,
      }, transaction)
      const { content, assetIds } = templateContent(command.type, unitId)
      await this.contents.insert(document.id, content, transaction)
      const revision = await this.revisions.insert({
        documentId: document.id,
        revision: 1,
        kind: 'created',
        requestId: command.requestId,
        payloadDigest: digest,
        source: null,
        savedBy: userId,
        contentHash: content.contentHash,
        // 新建的内容是服务端写的模板，没有客户端构建
        clientBuild: null,
        // 新建不登记任何关系：模板里若有图片标识，都算存在但未登记（固定模板没有）
        unlinkedAssetIds: assetIds,
      }, transaction)
      // requestId 已经被用掉（在它的锁下查过两张表，走到这里不会撞上；留作兜底）
      if (revision === undefined)
        throw new AppError('REQUEST_ID_CONFLICT')
      await this.checkpoints.captureHourly(document.id, transaction)
      await this.audit.record({
        action: 'documents.created',
        actor: { type: 'user', id: userId },
        target: { type: 'document', id: document.id },
        origin,
        details: { revision: 1, folderId: document.folderId },
      }, { transaction })
      // 新文档没有任何授权：按调用者在这个空间的访问给出（服务不手工拼文档的访问，M2-P5 设计 §3.4(1)）
      return { ...toDetail(document, documentAccessIn(access), userId), replayed: false }
    })
  }

  /**
   * 同一个 requestId 已经有修订记录：是同一个人、同一个新建请求（摘要一致），而且这个人仍能访问那份文档，
   * 才返回那份文档的当前元数据（标为重放）；否则拒绝，不透露那份文档的任何信息。
   */
  private async replay(userId: string, previous: RevisionRow, digest: Buffer, transaction: Transaction): Promise<CreatedDocument> {
    const sameRequest = previous.kind === 'created' && previous.savedBy === userId && previous.payloadDigest.equals(digest)
    const document = sameRequest ? await this.documents.findById(previous.documentId, transaction) : undefined
    const access = document === undefined ? undefined : await this.policy.accessOf(userId, document, transaction)
    if (document === undefined || access === undefined)
      throw new AppError('REQUEST_ID_CONFLICT')
    return { ...toDetail(document, access, userId), replayed: true }
  }

  private async personalSpaceIdOf(userId: string, transaction: Transaction): Promise<string> {
    const space = await this.spaces.personalSpaceOf(userId, { transaction })
    // 个人空间随账户一起创建；没有说明数据不一致，按意外错误处理
    if (space === undefined)
      throw new Error(`账户没有个人空间：${userId}`)
    return space.id
  }
}
