// 文字文档的模板（M6-P2 设计 §3.5，US-M6-01 的一部分）：新建的文字文档打开后立即保存，上传的快照与模板逐字节相同（id 除外），
// 即模板仍然收敛（看本页上传的正文：内容相同的保存服务端不存这次的字节，M3-P3 设计 §3.11）。模板由 update:doc-template 生成。
// 不用探针：生产镜像的容器 E2E 照样跑
import { docTemplateSnapshotFor } from '@nerve-office/contracts'
import { createUser } from '../../support/database.ts'
import { expect, test } from '../../support/fixtures.ts'
import { loginThroughApi } from '../../support/session.ts'
import { createDocumentThroughApi, EDITOR_TEST_TIMEOUT, openAndEnterEditing, saveAndCapture, savedContent, saveStatus } from '../../support/sheet.ts'

// 打开编辑器的用例：整份 spec 放宽时限（support/sheet.ts 里有实测数字与理由）
test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

test.describe('US-M6-01 新建的文字文档用收敛的模板', () => {
  test('新建的文字文档打开后立即保存：上传的快照与模板逐字节相同（id 除外），打开不算修改；内容相同，修订号不增加', async ({ page }) => {
    await loginThroughApi(page, await createUser('doc-template-converges'))
    const documentId = await createDocumentThroughApi(page, 'doc')
    const created = await savedContent(page, documentId)
    await openAndEnterEditing(page, documentId, 'steady')
    await expect(saveStatus(page), '模板合规：加载时的规范不改动，打开不算修改').toHaveText('已保存到云端')
    const { uploaded, answer } = await saveAndCapture(page)
    expect(uploaded).toBe(docTemplateSnapshotFor(created.snapshot.id))
    expect(uploaded).toBe(created.text)
    expect(answer).toMatchObject({ revision: 1, unchanged: true })
    const saved = await savedContent(page, documentId)
    expect([saved.revision, saved.text]).toEqual([1, created.text])
  })
})
