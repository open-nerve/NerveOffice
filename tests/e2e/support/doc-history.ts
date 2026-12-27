// 文字文档的历史（M6-P5 S3、S5）：存量文档的首次正式保存留下一条小时历史，与表格的做法相同（support/history.ts）；不改历史的记录。
import type { DocumentHistorySummary } from '@nerve-office/contracts'
import type { Page } from '@playwright/test'
import type { TestUser } from './database.ts'
import { documentHistoryListResponseSchema } from '@nerve-office/contracts'
import { saveAssetSnapshot } from './asset-protocol.ts'
import { CURRENT_DOC_CLIENT } from './client-format.ts'
import { createDocDocument, createUser } from './database.ts'
import { ROUNDTRIP_REVISION, uploadRoundtripImages } from './doc-roundtrip-documents.ts'
import { convergedTemplate, instantiate } from './doc-roundtrip.ts'
import { expect } from './fixtures.ts'
import { loginThroughApi } from './session.ts'
import { savedContent } from './sheet.ts'

export interface DocHistoryScene {
  readonly owner: TestUser
  readonly documentId: string
  readonly history: DocumentHistorySummary
  /** 这一版的正文（快照原文） */
  readonly text: string
}

/**
 * 一份存进了样本的文字文档与它的历史（修订 2）。文档直接写库：经接口新建的那一刻已经用掉当小时的一条（修订 1，空白），
 * 同一小时里再保存不另留
 */
export async function prepareDocHistory(page: Page, prefix: string, template = convergedTemplate('doc-all')): Promise<DocHistoryScene> {
  const owner = await createUser(prefix)
  await loginThroughApi(page, owner)
  const documentId = await createDocDocument(owner, '文字文档的历史')
  const unitId = (await savedContent(page, documentId)).snapshot.id
  await saveAssetSnapshot(page, documentId, instantiate(template, { unitId, images: await uploadRoundtripImages(page) }), CURRENT_DOC_CLIENT)
  const response = await page.request.get(`/api/documents/${documentId}/history`)
  expect(response.status(), await response.text()).toBe(200)
  const history = documentHistoryListResponseSchema.parse(await response.json()).items.find(item => item.revision === ROUNDTRIP_REVISION)
  if (history === undefined)
    throw new Error('正式保存没有留下修订 2 的小时历史')
  return { owner, documentId, history, text: (await savedContent(page, documentId)).text }
}
