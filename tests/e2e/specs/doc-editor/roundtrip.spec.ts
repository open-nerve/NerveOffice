// 文字文档保存重开的回归（M6-P2 S9 spec §5.2，A02；00 号计划书 §8.7：增删插件、改影响数据的配置、升级 SDK 都先跑它）：M0 v03 的 7 份
// 文字文档样本与 P3 加的 1 份（M6-P3 S4 spec §5.3：单元格里有文字与格式的表格），各以收敛的形态建成文档（support/doc-roundtrip.ts、doc-roundtrip-documents.ts：图片换成本次上传的平台地址，图片的引用由
// 真实的保存建立，修订号 2）。收敛的形态由 update:doc-samples 生成，与种子的差异在单元测试里逐项对照。
// - 能编辑的人打开、进入编辑：没有未保存的修改（加载时的规范不改动、打开不算修改）；能进入编辑说明打开自检通过（A17：运行时注册的资源 hook
//   等于档案的白名单）；
// - 显式保存：上传的与收敛的形态逐字节相同（unitId 与图片地址换回占位之后），也与服务器上存的相同；服务端答复内容相同、修订号不变；
// - 退出编辑、重新载入页面、再进入编辑、再保存：上传的与第一次相同（二次保存稳定）；
// - 查看者以阅读打开：没有保存请求，没有页面错误（夹具另在用例结束时断言整个用例都没有页面错误）。
// 不用探针：生产镜像的容器 E2E 照样跑
import { createUser, editLeaseEndReason, grantDocument } from '../../support/database.ts'
import { createRoundtripDocument, ROUNDTRIP_REVISION, uploadRoundtripImages } from '../../support/doc-roundtrip-documents.ts'
import { convergedTemplate, DOC_REGRESSION_SAMPLES, withPlaceholders } from '../../support/doc-roundtrip.ts'
import { expect, test } from '../../support/fixtures.ts'
import { openReadOnly, watch } from '../../support/read-only.ts'
import { loginThroughApi } from '../../support/session.ts'
import { EDITOR_TEST_TIMEOUT, exitEditing, openAndEnterEditing, reloadAndEnterEditing, saveAndCapture, savedContent, saveStatus } from '../../support/sheet.ts'

// 打开编辑器的用例：整份 spec 放宽时限（support/sheet.ts 里有实测数字与理由）
test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

test.describe('A02 文字文档保存重开的回归样本（M0 的 7 份与 P3 的 1 份）', () => {
  for (const name of DOC_REGRESSION_SAMPLES) {
    test(`${name}：打开不算修改；保存的与收敛的形态逐字节相同，内容相同、修订号不变；重新载入再保存相同；查看者阅读没有保存请求与页面错误`, async ({ page, anotherDevice }) => {
      const author = await createUser(`drt-${name}`, '作者')
      const viewer = await createUser(`drt-${name}-v`, '查看者')
      await loginThroughApi(page, author)
      const converged = convergedTemplate(name)
      const { documentId, values } = await createRoundtripDocument(page, converged, await uploadRoundtripImages(page))
      await grantDocument(documentId, viewer, 'viewer', author)
      const stored = await savedContent(page, documentId)
      expect(stored.revision).toBe(ROUNDTRIP_REVISION)

      await openAndEnterEditing(page, documentId, 'steady')
      await expect(saveStatus(page), '收敛的形态合规：加载时的规范不改动，打开不算修改').toHaveText('已保存到云端')
      const first = await saveAndCapture(page)
      expect(withPlaceholders(first.uploaded, values), '上传的与收敛的形态逐字节相同').toBe(converged)
      expect(first.uploaded).toBe(stored.text)
      expect(first.answer).toMatchObject({ revision: ROUNDTRIP_REVISION, unchanged: true })

      // 重新载入之前先经公开的“退出编辑”保存并释放编辑权，核对服务端已释放：macOS WebKit 的 OPFS 隔离装了路由，编辑时刷新，keepalive 的
      // 释放被取消，新页面看到编辑权还在自己手里、只有“在此编辑”，要等租约到期（90 秒）才有“编辑”（support/sheet.ts 的 leaveEditor）。
      // 刷新时尽力释放由 edit-mode/lease-acquire 的独立故事核对
      await exitEditing(page)
      await expect.poll(async () => editLeaseEndReason(documentId)).toBe('released')
      await reloadAndEnterEditing(page, 'steady')
      await expect(saveStatus(page)).toHaveText('已保存到云端')
      const second = await saveAndCapture(page)
      expect(second.uploaded, '二次保存稳定').toBe(first.uploaded)
      expect(second.answer).toMatchObject({ revision: ROUNDTRIP_REVISION, unchanged: true })
      expect(await savedContent(page, documentId)).toEqual(stored)

      const watched = watch(anotherDevice, documentId)
      await openReadOnly(anotherDevice, viewer, documentId)
      expect(watched.saves).toEqual([])
      expect(watched.pageErrors).toEqual([])
    })
  }
})
