// US-M6-13 的页面部分（M6-P2 S6 spec §6）：不合规的文字文档存不进去。直接写库摆下不合规的文字文档（模拟缺陷或绕过客户端的请求）：
// - 打开即阅读：旧版式、页眉页脚、多余分节符三份，显示的是规范后的内容——与合规的样本逐键相同，没有保存请求；
// - 进入编辑：三样都有的那份规范了内容，页头说有未保存的修改；保存成功，服务器上的内容通过三条规则、与合规的样本相同；撤销撤不回规范；
//   没有条目的多余分节符（DEF-089 的③，S9）同样规范、保存成功；
// - 拒收：链接地址不被允许的一份（加载时的规范不管链接），进入编辑改一处、保存被服务端拒收，页面说出原因与段落。
// 用到探针（只在测试构建里）：标签 @test-build
import type { Page } from '@playwright/test'
import type { SnapshotFor, TestUser } from '../../support/database.ts'
import type { Watched } from '../../support/read-only.ts'
import { DOC_MODERN_FLAVOR, docSectionBreaksAllowed, isDeepEmpty } from '@nerve-office/contracts'
import { createDocDocument, createUser } from '../../support/database.ts'
import { docSnapshot, executeDocCommand, focusDoc } from '../../support/doc-probe.ts'
import { BAD_LINK_PARAGRAPH, docAllThreeFor, docBadLinkFor, docBareSectionBreakFor, docExtraSectionBreakFor, docHeaderFooterFor, docSampleFor, docTraditionalFor } from '../../support/doc-samples.ts'
import { expect, test } from '../../support/fixtures.ts'
import { watch } from '../../support/read-only.ts'
import { loginThroughApi } from '../../support/session.ts'
import { EDITOR_TEST_TIMEOUT, openAndEnterEditing, openReader, saveAndWait, saveButton, savedContent, saveStatus } from '../../support/sheet.ts'

test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

type Snapshot = Record<string, unknown>

/** 一份快照与合规的样本不同的顶层键（各个顶层键的 JSON 比较；样本的 id 是这份快照的 unitId） */
function keysDifferingFromSample(snapshot: Snapshot): string[] {
  const sample = JSON.parse(docSampleFor(String(snapshot.id))) as Snapshot
  return [...new Set([...Object.keys(snapshot), ...Object.keys(sample)])].sort().filter(key => JSON.stringify(snapshot[key]) !== JSON.stringify(sample[key]))
}

/** 服务端的三条规则各自放不放行（版式、页眉页脚、分节符；判定与服务端共用 contracts） */
function rulesOf(snapshot: Snapshot): { readonly flavor: boolean, readonly headerFooter: boolean, readonly sectionBreaks: boolean } {
  return {
    flavor: (snapshot.documentStyle as { documentFlavor?: number } | undefined)?.documentFlavor === DOC_MODERN_FLAVOR,
    headerFooter: isDeepEmpty(snapshot.headers) && isDeepEmpty(snapshot.footers),
    sectionBreaks: docSectionBreaksAllowed(snapshot.body),
  }
}

const ALL_PASS = { flavor: true, headerFooter: true, sectionBreaks: true }

/** 作者在个人空间里有一份文字文档，快照由 snapshotFor 给出 */
async function authorWith(prefix: string, snapshotFor: SnapshotFor): Promise<{ readonly author: TestUser, readonly documentId: string }> {
  const author = await createUser(`${prefix}-author`, '作者')
  const documentId = await createDocDocument(author, '不合规的文字文档', { snapshotFor })
  return { author, documentId }
}

/** 打开即阅读到 steady：交回显示的快照与这期间的保存请求、页面错误 */
async function openForReading(page: Page, prefix: string, snapshotFor: SnapshotFor): Promise<{ readonly shown: Snapshot, readonly watched: Watched }> {
  const { author, documentId } = await authorWith(prefix, snapshotFor)
  const watched = watch(page, documentId)
  await loginThroughApi(page, author)
  await openReader(page, documentId, 'steady')
  return { shown: JSON.parse(await docSnapshot(page)) as Snapshot, watched }
}

test.describe('US-M6-13 不合规的文字文档：打开时规范，规范之后能保存；服务端拒收不合规的快照并指出原因', { tag: '@test-build' }, () => {
  test('打开即阅读：旧的分页版式的文字文档显示规范后的内容（版式改为 MODERN），没有保存请求', async ({ page }) => {
    const { shown, watched } = await openForReading(page, 'dnz-flavor', docTraditionalFor)
    expect(keysDifferingFromSample(shown), '阅读时显示的与合规的样本不同的键').toEqual([])
    expect(rulesOf(shown)).toEqual(ALL_PASS)
    expect(watched.saves, '阅读只显示、不保存').toEqual([])
    expect(watched.pageErrors).toEqual([])
  })

  test('打开即阅读：带页眉页脚的文字文档显示规范后的内容（页眉页脚清空），没有保存请求', async ({ page }) => {
    const { shown, watched } = await openForReading(page, 'dnz-header', docHeaderFooterFor)
    expect(keysDifferingFromSample(shown), '阅读时显示的与合规的样本不同的键').toEqual([])
    expect(rulesOf(shown)).toEqual(ALL_PASS)
    expect(watched.saves, '阅读只显示、不保存').toEqual([])
    expect(watched.pageErrors).toEqual([])
  })

  test('打开即阅读：标题之后多一个分节符的文字文档显示规范后的内容（逐字节回到合规的样本），没有保存请求', async ({ page }) => {
    const { shown, watched } = await openForReading(page, 'dnz-break', docExtraSectionBreakFor)
    expect(keysDifferingFromSample(shown), '阅读时显示的与合规的样本不同的键').toEqual([])
    expect(rulesOf(shown)).toEqual(ALL_PASS)
    expect(watched.saves, '阅读只显示、不保存').toEqual([])
    expect(watched.pageErrors).toEqual([])
  })

  test('进入编辑：三样都有的文字文档规范之后有未保存的修改；保存成功，服务器上的内容通过三条规则、与合规的样本相同；撤销撤不回规范', async ({ page }) => {
    const { author, documentId } = await authorWith('dnz-save', docAllThreeFor)
    await loginThroughApi(page, author)
    await openAndEnterEditing(page, documentId, 'steady')
    await expect(saveStatus(page), '规范改动了内容：打开就算有修改').toHaveText('有未保存的修改')
    await saveAndWait(page)
    const saved = (await savedContent(page, documentId)).snapshot as unknown as Snapshot
    expect(rulesOf(saved), '服务器上的内容通过三条规则').toEqual(ALL_PASS)
    expect(keysDifferingFromSample(saved), '服务器上的与合规的样本不同的键').toEqual([])
    // 规范不经命令、不进撤销栈：撤销什么也不改
    await executeDocCommand(page, 'univer.command.undo')
    expect(keysDifferingFromSample(JSON.parse(await docSnapshot(page)) as Snapshot), '撤销之后与合规的样本不同的键').toEqual([])
    await expect(saveStatus(page)).toHaveText('已保存到云端')
  })

  test('进入编辑：标题之后多一个没有条目的分节符（DEF-089 的③）规范之后有未保存的修改；保存成功，服务器上的内容通过三条规则、与合规的样本相同', async ({ page }) => {
    const { author, documentId } = await authorWith('dnz-bare', docBareSectionBreakFor)
    await loginThroughApi(page, author)
    await openAndEnterEditing(page, documentId, 'steady')
    expect(keysDifferingFromSample(JSON.parse(await docSnapshot(page)) as Snapshot), '编辑时显示的与合规的样本不同的键').toEqual([])
    await expect(saveStatus(page), '规范删去了那个字符：打开就算有修改').toHaveText('有未保存的修改')
    await saveAndWait(page)
    const saved = (await savedContent(page, documentId)).snapshot as unknown as Snapshot
    expect(rulesOf(saved), '服务器上的内容通过三条规则').toEqual(ALL_PASS)
    expect(keysDifferingFromSample(saved), '服务器上的与合规的样本不同的键').toEqual([])
  })

  test('拒收：链接地址不被允许的文字文档（加载时的规范不管链接），进入编辑改一处、保存被服务端拒收，页面说出原因与段落', async ({ page }) => {
    const { author, documentId } = await authorWith('dnz-link', docBadLinkFor)
    await loginThroughApi(page, author)
    await openAndEnterEditing(page, documentId, 'steady')
    await expect(saveStatus(page), '链接不在规范之内：打开不算有修改').toHaveText('已保存到云端')
    const before = await savedContent(page, documentId)
    await focusDoc(page)
    await page.keyboard.type('改')
    await expect(saveStatus(page)).toHaveText('有未保存的修改')
    await saveButton(page).click()
    await expect(page.getByText(`保存失败：文字文档里有不能保存的链接。请检查：第 ${BAD_LINK_PARAGRAPH + 1} 段`, { exact: true })).toBeVisible()
    expect((await savedContent(page, documentId)).text, '服务器上的内容没变').toBe(before.text)
  })
})
