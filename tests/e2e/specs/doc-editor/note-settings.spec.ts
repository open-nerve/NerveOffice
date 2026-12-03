// DEF-090 的核实（M6-P2 S9 spec §4）：doc@1 的 noteSettings 里，脚注与尾注各有分隔符、续接分隔符、续接说明三段正文（core 的
// IFootnoteSettings、IEndnoteSettings），能带链接区间；服务端的规则不看它们（doc-notes 只要求脚注尾注为空）。按源码，engine-render 只在
// 页面上有脚注尾注的引用时才排这几段，而引用要指向存在的脚注尾注。这里在浏览器里核实：带这几段（显眼的文字与一个链接区间）的文字文档，
// 阅读时画出来的与不带的逐像素相同；进入编辑、保存，服务端放行。
// 长期保留，锁定 SDK 的这一行为：升级 SDK 时随保存重开的回归一起跑（00 号计划书 §8.7）。不用探针
import type { Page } from '@playwright/test'
import type { Buffer } from 'node:buffer'
import { HYPERLINK_RANGE_TYPE } from '@nerve-office/contracts'
import { createDocDocument, createUser } from '../../support/database.ts'
import { docCanvas } from '../../support/doc-probe.ts'
import { docSampleFor } from '../../support/doc-samples.ts'
import { expect, test } from '../../support/fixtures.ts'
import { watch } from '../../support/read-only.ts'
import { loginThroughApi } from '../../support/session.ts'
import { EDITOR_TEST_TIMEOUT, openAndEnterEditing, openReader, saveAndCapture } from '../../support/sheet.ts'

test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

/** 一段正文：显眼的文字（整段带一个链接区间）、段落结尾与分节符 */
function decorationBody(text: string): Record<string, unknown> {
  return {
    dataStream: `${text}\r\n`,
    paragraphs: [{ startIndex: text.length }],
    sectionBreaks: [{ startIndex: text.length + 1 }],
    customRanges: [{ startIndex: 0, endIndex: text.length - 1, rangeId: `note-link-${text.length}`, rangeType: HYPERLINK_RANGE_TYPE, properties: { url: 'https://example.com/note-settings' } }],
  }
}

/** 脚注或尾注的三段 */
function decorations(kind: string): Record<string, unknown> {
  return {
    separator: decorationBody(`${kind}的分隔符：这段文字不应当出现在页面上`),
    continuationSeparator: decorationBody(`${kind}的续接分隔符：这段文字不应当出现在页面上`),
    continuationNotice: decorationBody(`${kind}的续接说明：这段文字不应当出现在页面上`),
  }
}

/** 合规的样本（support/doc-samples.ts）加上带正文的 noteSettings */
function noteSettingsSampleFor(unitId: string): string {
  return JSON.stringify({ ...JSON.parse(docSampleFor(unitId)) as Record<string, unknown>, noteSettings: { footnote: decorations('脚注'), endnote: decorations('尾注') } })
}

/** 以阅读打开到 steady，交回文字文档主画布的截图 */
async function canvasWhenReading(page: Page, documentId: string): Promise<Buffer> {
  await openReader(page, documentId, 'steady')
  return docCanvas(page).screenshot()
}

test.describe('DEF-090 noteSettings 里的几段正文：没有脚注尾注时不显示', () => {
  test('阅读：带分隔符、续接分隔符与续接说明（含链接区间）的文字文档，画出来的与不带的逐像素相同', async ({ page }) => {
    const author = await createUser('dns-read', '作者')
    const plain = await createDocDocument(author, '不带', { snapshotFor: docSampleFor })
    const decorated = await createDocDocument(author, '带', { snapshotFor: noteSettingsSampleFor })
    const watched = watch(page, decorated)
    await loginThroughApi(page, author)
    const expected = await canvasWhenReading(page, plain)
    const shown = await canvasWhenReading(page, decorated)
    expect(shown.equals(expected), '带 noteSettings 的画布与不带的逐像素相同').toBe(true)
    expect(watched.pageErrors).toEqual([])
  })

  test('编辑：进入编辑、显式保存，服务端放行；SDK 保存时原样带回这几段', async ({ page }) => {
    const author = await createUser('dns-save', '作者')
    const documentId = await createDocDocument(author, '带', { snapshotFor: noteSettingsSampleFor })
    await loginThroughApi(page, author)
    await openAndEnterEditing(page, documentId, 'steady')
    const { uploaded, answer } = await saveAndCapture(page)
    expect(answer).toMatchObject({ revision: 1, unchanged: true })
    const original = JSON.parse(noteSettingsSampleFor(documentId)) as { noteSettings: unknown }
    expect((JSON.parse(uploaded) as { noteSettings: unknown }).noteSettings).toEqual(original.noteSettings)
  })
})
