// 点需要联网的按钮时浏览器短暂离线（DEF-096，M6-P3 设计 §3.1）：页面在离线时按设计不开始、也不排队，这一下被忽略。共用的助手
// （support/sheet.ts 的 enterEditing、exitEditing、saveAndWait、saveByShortcutAndWait，support/csv.ts 的 openCsvImport，
// 经 support/connection-click.ts）认出这种情形，等联网恢复之后再点一次。
// 确定地造出托管机上的那一刻（support/offline-click.ts）：浏览器离线、按钮带上 aria-disabled（"导入 CSV"是原生的 disabled）之后，用例撤掉这个属性
// （页面的连接状态仍是离线），Playwright 认为可用、页面却忽略点击；保存的快捷键不看按钮，离线时直接按。助手认出之后再隔 1 秒恢复联网。
// 助手认出之后在用例报告里记一笔（注解 DEF-096），这里核对恰好一笔
import type { Page } from '@playwright/test'
import { CONNECTION_REQUIRED } from '../../support/connection-click.ts'
import { openCsvImport } from '../../support/csv.ts'
import { createUser } from '../../support/database.ts'
import { expect, test } from '../../support/fixtures.ts'
import { def096Notes, offlineButLooksEnabled, restoreAfterRecognition } from '../../support/offline-click.ts'
import { loginThroughApi } from '../../support/session.ts'
import { cellOf, createSheetThroughApi, EDITOR_TEST_TIMEOUT, enterEditButton, enterEditing, exitEditButton, exitEditing, openAndEnterEditing, openReader, saveAndWait, saveButton, saveByShortcutAndWait, savedContent, saveStatus, typeInCell } from '../../support/sheet.ts'

// 打开编辑器的用例：整份 spec 放宽时限（support/sheet.ts 里有实测数字与理由）
test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

async function openNewSheet(page: Page, prefix: string): Promise<string> {
  await loginThroughApi(page, await createUser(prefix))
  return createSheetThroughApi(page)
}

test.describe('US-M3-01 阅读与编辑的切换：点"编辑""退出编辑"时浏览器短暂离线（DEF-096）', () => {
  test('点"编辑"时离线、这一下被忽略：联网恢复之后再点一次，进入编辑', async ({ page, context }) => {
    await openReader(page, await openNewSheet(page, 'def096-enter'))
    await offlineButLooksEnabled(context, page, enterEditButton(page))
    await restoreAfterRecognition(context, enterEditing(page))
    expect(def096Notes()).toHaveLength(1)
  })

  test('点"退出编辑"时离线、这一下被忽略：联网恢复之后再点一次，回到阅读', async ({ page, context }) => {
    await openAndEnterEditing(page, await openNewSheet(page, 'def096-exit'))
    await offlineButLooksEnabled(context, page, exitEditButton(page))
    await restoreAfterRecognition(context, exitEditing(page))
    expect(def096Notes()).toHaveLength(1)
  })
})

test.describe('US-M1-05 保存到云端：点"保存"时浏览器短暂离线（DEF-096）', () => {
  test('点"保存"时离线、这一下被忽略：联网恢复之后再点一次，已保存到云端', async ({ page, context }) => {
    const documentId = await openNewSheet(page, 'def096-save')
    await openAndEnterEditing(page, documentId)
    await typeInCell(page, 'A1', 'def096')
    await offlineButLooksEnabled(context, page, saveButton(page))
    await restoreAfterRecognition(context, saveAndWait(page))
    expect(def096Notes()).toHaveLength(1)
    expect(cellOf((await savedContent(page, documentId)).snapshot, 'A1')?.v).toBe('def096')
  })
})

test.describe('US-M1-05 保存到云端：在单元格里按保存的快捷键时浏览器短暂离线（DEF-096）', () => {
  test('按 Cmd/Ctrl+S 时离线、没有上传：联网恢复之后再按一次，已保存到云端，单元格里还没回车的文字照样存上', async ({ page, context }) => {
    const documentId = await openNewSheet(page, 'def096-shortcut')
    await openAndEnterEditing(page, documentId)
    // 单元格编辑器开着：快捷键在这里按（焦点不移到按钮上），按下的那一刻先提交这一格
    await typeInCell(page, 'A1', 'def096 快捷键', false)
    await expect(saveStatus(page)).toHaveText('有未保存的修改')
    await context.setOffline(true)
    await expect(page.getByText(CONNECTION_REQUIRED, { exact: true }).first()).toBeVisible()
    await restoreAfterRecognition(context, saveByShortcutAndWait(page))
    expect(def096Notes()).toHaveLength(1)
    expect(cellOf((await savedContent(page, documentId)).snapshot, 'A1')?.v).toBe('def096 快捷键')
  })
})

test.describe('US-M5-13 CSV 导入：点"导入 CSV"时浏览器短暂离线（DEF-096）', () => {
  test('点"导入 CSV"时离线、这一下被忽略：联网恢复之后再点一次，打开导入的对话框', async ({ page, context }) => {
    await openAndEnterEditing(page, await openNewSheet(page, 'def096-csv-import'))
    await offlineButLooksEnabled(context, page, page.getByRole('button', { name: '导入 CSV', exact: true }), { attribute: 'disabled' })
    await restoreAfterRecognition(context, openCsvImport(page))
    expect(def096Notes()).toHaveLength(1)
    await expect(page.getByRole('dialog', { name: '导入 CSV', exact: true })).toBeVisible()
  })
})
