// DEF-090 的核实（M6-P2 S9 spec §4）：doc@1 的 noteSettings 里，脚注与尾注各有分隔符、续接分隔符、续接说明三段正文（core 的
// IFootnoteSettings、IEndnoteSettings），能带链接区间；服务端的规则不看它们（doc-notes 只要求脚注尾注为空）。按源码，engine-render 只在
// 页面上有脚注尾注的引用时才排这几段，而引用要指向存在的脚注尾注。这里在浏览器里核实：带这几段（显眼的文字与一个链接区间）的文字文档，
// 阅读时画出来的与不带的逐像素相同（文首的光标亮灭，两份截到的亮、灭两种画面各自相同，M6-P2 S11）；进入编辑、保存，服务端放行。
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

/** docs-ui 1.0.1 的光标闪动（TextRange 的 _anchorBlink）：亮 500 ms、灭 500 ms，一个周期 1 秒 */
const CARET_BLINK_PERIOD_MS = 1000

/** 截图之间轮流等的几种间隔：错开，截图的时刻不与闪动同步 */
const FRAME_GAPS_MS = [130, 290, 210, 370]

async function pause(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/**
 * 以阅读打开到 steady，交回文字文档主画布截到的几种画面（PNG 逐字节去重）。
 * 阅读时 SDK 把光标放在文首（选区 0～0，焦点在它的隐藏输入框），光标一直亮灭，只截一次会赶上亮或灭：两份各截一次时，CI #117 的 msedge、
 * WebKit 与托管 Mac #14 的 Chrome 因此不等（S11 诊断：每份只有两种画面，只差光标那 3×40 像素）。所以截满两个半周期；还只有一种画面时
 * 接着截（以后的 SDK 阅读时不放光标，就一直只有一种），最多六个周期
 */
async function canvasFramesWhenReading(page: Page, documentId: string): Promise<Buffer[]> {
  await openReader(page, documentId, 'steady')
  const frames: Buffer[] = []
  const started = Date.now()
  const enough = (): boolean => {
    const elapsed = Date.now() - started
    return elapsed >= 6 * CARET_BLINK_PERIOD_MS || (elapsed >= 2.5 * CARET_BLINK_PERIOD_MS && frames.length > 1)
  }
  let shot = 0
  do {
    if (shot > 0)
      await pause(FRAME_GAPS_MS[shot % FRAME_GAPS_MS.length] ?? 0)
    const frame = await docCanvas(page).screenshot()
    if (!frames.some(known => known.equals(frame)))
      frames.push(frame)
    shot++
  } while (!enough())
  return frames
}

/** 两组画面逐一相同：每一种都能在另一组里找到逐像素相同的一张 */
function sameFrames(left: readonly Buffer[], right: readonly Buffer[]): boolean {
  return left.every(frame => right.some(other => other.equals(frame))) && right.every(frame => left.some(other => other.equals(frame)))
}

test.describe('DEF-090 noteSettings 里的几段正文：没有脚注尾注时不显示', () => {
  test('阅读：带分隔符、续接分隔符与续接说明（含链接区间）的文字文档，画出来的与不带的逐像素相同', async ({ page }) => {
    const author = await createUser('dns-read', '作者')
    const plain = await createDocDocument(author, '不带', { snapshotFor: docSampleFor })
    const decorated = await createDocDocument(author, '带', { snapshotFor: noteSettingsSampleFor })
    const watched = watch(page, decorated)
    await loginThroughApi(page, author)
    const expected = await canvasFramesWhenReading(page, plain)
    const shown = await canvasFramesWhenReading(page, decorated)
    expect(sameFrames(shown, expected), `带 noteSettings 的画布与不带的逐像素相同（光标亮、灭的画面各自相同；两份各截到 ${shown.length}、${expected.length} 种）`).toBe(true)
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
