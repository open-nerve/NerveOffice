// 文字文档的历史（M6-P5 S3、S5）：存量文档的首次正式保存留下一条小时历史，与表格的做法相同（support/history.ts）；不改历史的记录。
import type { DocumentHistorySummary } from '@nerve-office/contracts'
import type { Page } from '@playwright/test'
import type { TestUser } from './database.ts'
import { documentHistoryListResponseSchema } from '@nerve-office/contracts'
import { createUser } from './database.ts'
import { createTitledRoundtripDocument, ROUNDTRIP_REVISION } from './doc-roundtrip-documents.ts'
import { expect } from './fixtures.ts'
import { loginThroughApi } from './session.ts'
import { savedContent } from './sheet.ts'

/** 这份文档的标题：里面没有“文字文档”，核对类型时不会认错 */
export const DOC_HISTORY_TITLE = '季度计划'

export interface DocHistoryScene {
  readonly owner: TestUser
  readonly documentId: string
  readonly history: DocumentHistorySummary
  /** 这一版的正文（快照原文） */
  readonly text: string
}

/** 一份存进了样本（模板默认 doc-all 的收敛形态）的文字文档与它的历史（修订 2） */
export async function prepareDocHistory(page: Page, prefix: string, template?: string): Promise<DocHistoryScene> {
  const owner = await createUser(prefix)
  await loginThroughApi(page, owner)
  const documentId = await createTitledRoundtripDocument(page, owner, DOC_HISTORY_TITLE, template)
  const response = await page.request.get(`/api/documents/${documentId}/history`)
  expect(response.status(), await response.text()).toBe(200)
  const history = documentHistoryListResponseSchema.parse(await response.json()).items.find(item => item.revision === ROUNDTRIP_REVISION)
  if (history === undefined)
    throw new Error('正式保存没有留下修订 2 的小时历史')
  return { owner, documentId, history, text: (await savedContent(page, documentId)).text }
}
