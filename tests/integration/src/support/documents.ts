// 测试数据：直接写库建文档，与经接口新建的一致（元数据、模板快照的内容、修订号 1 的修订记录）。
// 需要控制更新时间的用例（列表的排序与分页）用它；其余的用例经接口新建。
import type { DocumentType } from '@nerve-office/contracts'
import type { TestDatabase } from './database.ts'
import { Buffer } from 'node:buffer'
import { createHash, randomUUID } from 'node:crypto'
import zlib from 'node:zlib'
import { DOCUMENT_PROFILE_OF, PLATFORM_FORMAT_VERSION, sheetSnapshotFor, UNIVER_SDK_VERSION } from '@nerve-office/contracts'

export interface DocumentOptions {
  readonly spaceId: string
  readonly createdBy: string
  readonly title: string
  /** SQL 表达式，例如 now() - interval '1 hour'；默认 now() */
  readonly updatedAt?: string
  /** 快照的 unitId：默认新生成；复制文档时与原件相同（00 号计划书 §8.3） */
  readonly unitId?: string
  /** 放在哪个文件夹里（M2-P4）；默认空间的根目录 */
  readonly folderId?: string
  /** 文档的类型：默认表格；文字文档（M6-P1 起有类型，M6-P2 S7 起也能经接口新建）的快照是 docSnapshotFor 的最小文档 */
  readonly type?: DocumentType
  /** 文字文档的快照（M6-P2 S6）：默认 docSnapshotFor 的最小文档；摆一份不合规的（直接写库，模拟缺陷或绕过客户端的请求）时给出 */
  readonly docSnapshot?: Record<string, unknown>
}

/**
 * 一份 SDK 保存形状的文字文档（M0 样本的 14 个顶层键，M6-P1 S4）：两段正文，dataStream 是“第一段\r第二段\r\n”
 * （段落的 startIndex 是 3 与 7，文末的 \n 在 8）。overrides 改顶层，body 改正文
 */
export function docSnapshotFor(unitId: string, overrides: Record<string, unknown> = {}, body: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: unitId,
    body: { dataStream: '第一段\r第二段\r\n', paragraphs: [{ startIndex: 3 }, { startIndex: 7 }], sectionBreaks: [], tables: [], customRanges: [], customBlocks: [], textRuns: [], ...body },
    documentStyle: { documentFlavor: 2, defaultHeaderId: '', defaultFooterId: '' },
    drawings: {},
    drawingsOrder: [],
    headers: {},
    footers: {},
    notes: {},
    noteSettings: {},
    settings: {},
    tableSource: {},
    locale: 'zhCN',
    title: '',
    resources: [
      { name: 'DOC_OBJECT_PERMISSION_PLUGIN', data: '[]' },
      { name: 'DOC_WORD_STYLES_PLUGIN', data: '' },
      { name: 'DOC_NOTE_PLUGIN', data: '' },
      { name: 'DOC_DRAWING_PLUGIN', data: '{"data":{},"order":[]}' },
      { name: 'DOC_HYPER_LINK_PLUGIN', data: '{"links":[]}' },
    ],
    ...overrides,
  }
}

export interface SeededDocument {
  readonly id: string
  readonly unitId: string
}

export async function createDocument(database: TestDatabase, options: DocumentOptions): Promise<string> {
  return (await seedDocument(database, options)).id
}

/** 建一份文档并返回它的 unitId：保存的用例要用 unitId 构造快照。 */
export async function seedDocument(database: TestDatabase, options: DocumentOptions): Promise<SeededDocument> {
  const unitId = options.unitId ?? randomUUID()
  const type = options.type ?? 'sheet'
  const raw = Buffer.from(type === 'doc' ? JSON.stringify(options.docSnapshot ?? docSnapshotFor(unitId)) : sheetSnapshotFor(unitId), 'utf8')
  const snapshot = zlib.gzipSync(raw)
  const digest = createHash('sha256').update(`created\n${type}\n${options.title}`, 'utf8').digest()
  return database.query(async (client) => {
    const result = await client.query<{ id: string }>(
      `WITH document AS (
         INSERT INTO documents (space_id, type, title, created_by, updated_at, unit_id, profile, format_version, sdk_version, folder_id)
         VALUES ($1, $14, $2, $3, ${options.updatedAt ?? 'now()'}, $4, $5, $6, $7, $13) RETURNING id
       ), content AS (
         INSERT INTO document_contents (document_id, snapshot, raw_bytes, stored_bytes) SELECT id, $8, $9, $10 FROM document
       ), revision AS (
         INSERT INTO document_revisions (document_id, revision, kind, request_id, payload_digest, saved_by) SELECT id, 1, 'created', $11, $12, $3 FROM document
       )
       SELECT id FROM document`,
      [options.spaceId, options.title, options.createdBy, unitId, DOCUMENT_PROFILE_OF[type], PLATFORM_FORMAT_VERSION, UNIVER_SDK_VERSION, snapshot, raw.length, snapshot.length, randomUUID(), digest, options.folderId ?? null, type],
    )
    const id = result.rows[0]?.id
    if (id === undefined)
      throw new Error('建文档没有返回 id')
    return { id, unitId }
  })
}
