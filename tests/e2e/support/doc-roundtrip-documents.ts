// 保存重开的回归样本建成文档（M6-P2 S9 spec §5，更新脚本与 E2E 共用）：样本本身与占位见 doc-roundtrip.ts（纯函数，单元测试也引用它，
// 这里另放用到浏览器与接口的部分）。
// 文档经接口新建，再按真实的租约与保存协议存进样本（support/asset-protocol.ts 的 saveAssetSnapshot）：图片的引用由保存建立，不直接写库，
// 打开时图片读得出来；不带图片的几份也这样建，各份的修订号都是 2
import type { Page } from '@playwright/test'
import type { TestUser } from './database.ts'
import type { RoundtripValues } from './doc-roundtrip.ts'
import { saveAssetSnapshot, uploadAsset } from './asset-protocol.ts'
import { CURRENT_DOC_CLIENT } from './client-format.ts'
import { createDocDocument } from './database.ts'
import { convergedTemplate, instantiate, ROUNDTRIP_IMAGES } from './doc-roundtrip.ts'
import { createDocumentThroughApi, savedContent } from './sheet.ts'

/** 存进样本之后文档的修订号：新建是 1，存进样本是 2 */
export const ROUNDTRIP_REVISION = 2

/** 以当前登录的人上传样本的两张图片，交回它们的平台地址（与 ROUNDTRIP_IMAGES 一一对应） */
export async function uploadRoundtripImages(page: Page): Promise<string[]> {
  const urls: string[] = []
  for (const image of ROUNDTRIP_IMAGES)
    urls.push((await uploadAsset(page, ...image.upload)).url)
  return urls
}

/** 一份建好的样本文档：文档的 id 与换上的值（unitId 与图片地址） */
export interface RoundtripDocument {
  readonly documentId: string
  readonly values: RoundtripValues
}

/** 以当前登录的人经接口新建一份文字文档，存进带占位的快照 template（换上这份文档的 unitId 与本次的图片 images） */
export async function createRoundtripDocument(page: Page, template: string, images: readonly string[]): Promise<RoundtripDocument> {
  const documentId = await createDocumentThroughApi(page, 'doc')
  const values: RoundtripValues = { unitId: (await savedContent(page, documentId)).snapshot.id, images }
  await saveAssetSnapshot(page, documentId, instantiate(template, values), CURRENT_DOC_CLIENT)
  return { documentId, values }
}

/**
 * 同上，带标题 title（页面以作者 owner 登录着）。文档直接写库：经接口新建的那一刻已经用掉当小时的一条历史（修订 1，空白），这样建的，
 * 存进样本的那一次保存留下历史（修订 2）。交回文档 id
 */
export async function createTitledRoundtripDocument(page: Page, owner: TestUser, title: string, template = convergedTemplate('doc-all')): Promise<string> {
  const documentId = await createDocDocument(owner, title)
  const unitId = (await savedContent(page, documentId)).snapshot.id
  await saveAssetSnapshot(page, documentId, instantiate(template, { unitId, images: await uploadRoundtripImages(page) }), CURRENT_DOC_CLIENT)
  return documentId
}
