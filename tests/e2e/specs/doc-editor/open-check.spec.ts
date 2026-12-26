// 文字文档的档案完整性（M6-P2 S9 spec §5.3，A17；总设计 §6“打开自检覆盖文字文档”）：测试构建的档案故障开关（testing/profile-fault.ts）
// 让 doc@1 的一组插件不注册，打开自检报这一组资源的 profile-missing-hook（样本里这一项非空，加载之后不在了：resource-missing）。
// 只能阅读——页头只能查看、没有“编辑”，说明编辑器没有完整载入、已阻止编辑、请重新加载页面；上报一次（只读、打开、修订号 2、失败清单，
// 没有内容），服务端收下；“重新加载”整页重新加载，同样只能阅读、再上报一次。带图片的样本跳过 drawing，带链接的样本跳过 hyperlink
// （保存重开的回归样本的收敛形态，support/doc-roundtrip.ts）。插件齐全时 hook 等于白名单，由保存重开的回归（roundtrip.spec.ts）每次进入编辑时覆盖。
// 用到故障开关，标 @test-build（生产镜像里没有它）。
// 另有一条不用开关的（M6-P4 S6 spec §4）：SDK 排不出来的文档（服务端只查结构，查不出来），打开时说加载失败、给出从历史恢复的入口。
// SDK 自己不报失败：画面是一片空白，页头照样写着已保存、还能进入编辑
import { CURRENT_DOC_CLIENT } from '../../support/client-format.ts'
import { createUser } from '../../support/database.ts'
import { createRoundtripDocument, ROUNDTRIP_REVISION, uploadRoundtripImages } from '../../support/doc-roundtrip-documents.ts'
import { convergedTemplate } from '../../support/doc-roundtrip.ts'
import { expect, test } from '../../support/fixtures.ts'
import { damagedNotice, expectedReport, recordReports, reportsOf } from '../../support/open-check-report.ts'
import { loginThroughApi } from '../../support/session.ts'
import { EDITOR_TEST_TIMEOUT, enterEditButton, saveStatus, waitForEditorAccess } from '../../support/sheet.ts'

test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

/** 跳过的插件组（doc@1 的组，profile/doc-profile.ts）、用哪份样本、这一组写进快照的资源 */
const CASES = [
  { group: 'drawing', sample: 'doc-drawing', resource: 'DOC_DRAWING_PLUGIN' },
  { group: 'hyperlink', sample: 'doc-hyperlink', resource: 'DOC_HYPER_LINK_PLUGIN' },
] as const

test.describe('A17 文字文档的插件没有完整载入时不能编辑', { tag: '@test-build' }, () => {
  for (const { group, sample, resource } of CASES) {
    test(`档案不全（故障开关：${group} 一组不注册，样本 ${sample}）：只能阅读——说明编辑器没有完整载入、已阻止编辑、请重新加载页面；上报缺了 ${resource} 的 hook 与这项资源；“重新加载”整页重新加载，同样只能阅读、再上报`, async ({ page }) => {
      await loginThroughApi(page, await createUser(`doc-oc-${group}`, '作者'))
      const { documentId } = await createRoundtripDocument(page, convergedTemplate(sample), await uploadRoundtripImages(page))
      const reports = recordReports(page)
      // 故障开关的参数名见 apps/web/src/editor/testing/profile-fault.ts 的 PROFILE_FAULT_PARAM（它在 web 里，这里不引用）
      await page.goto(`/documents/${documentId}?profileFault=${group}`)
      await waitForEditorAccess(page, 'read', 'steady')
      await expect(saveStatus(page)).toHaveText('只能查看')
      await expect(enterEditButton(page)).toHaveCount(0)
      const notice = damagedNotice(page)
      await expect(notice).toContainText('编辑器没有完整载入，已阻止编辑。请重新加载页面')
      await expect.poll(() => reports.length, { message: '打开时上报' }).toBe(1)
      const failures = [{ kind: 'profile-missing-hook', resource }, { kind: 'resource-missing', resource }]
      expect(await reportsOf(reports)).toEqual([{ status: 204, body: expectedReport('read', 'open', failures, ROUNDTRIP_REVISION, CURRENT_DOC_CLIENT) }])
      await Promise.all([page.waitForEvent('load'), notice.getByRole('button', { name: '重新加载', exact: true }).click()])
      await waitForEditorAccess(page, 'read')
      await expect(damagedNotice(page)).toContainText('编辑器没有完整载入')
      await expect(enterEditButton(page)).toHaveCount(0)
      await expect.poll(() => reports.length, { message: '重新加载的页面同样上报' }).toBe(2)
    })
  }
})

test('SDK 排不出来的文档：打开时说明编辑器加载失败，给出从历史恢复的入口，不是一片空白、也不能进入编辑', async ({ page, pageErrors }) => {
  // SDK 排版抛出来的错误，与平台上报的加载失败
  pageErrors.expectErrors()
  await loginThroughApi(page, await createUser('doc-oc-layout', '作者'))
  const template = JSON.parse(convergedTemplate('doc-all')) as { readonly tableSource: Record<string, { tableColumns: { size: object }[] }> }
  for (const table of Object.values(template.tableSource))
    table.tableColumns = table.tableColumns.map(() => ({ size: { type: 1 } }))
  const { documentId } = await createRoundtripDocument(page, JSON.stringify(template), await uploadRoundtripImages(page))
  await page.goto(`/documents/${documentId}`)
  await expect(page.getByText('编辑器加载失败，请刷新页面重试', { exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: '从历史恢复', exact: true })).toBeVisible()
  await expect(enterEditButton(page)).toHaveCount(0)
})
