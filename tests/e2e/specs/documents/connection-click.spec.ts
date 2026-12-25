// 平台页里点需要联网的控件时浏览器短暂离线（DEF-096，M6-P3 设计 §3.1）：页面在离线时按设计不开始、也不排队，这一下被忽略；
// "需要联网"的说明在按钮旁边或者确认框里，不在编辑器的页头（确认框开着时，确认框之外的内容在 aria-hidden 之下）。共用的助手
// （support/connection-click.ts）按整页认这句说明；没有另给开始的样子时，按控件本身的变化判断（换成"正在新建…"、确认框关掉）。
// 场景的造法同 specs/editor/connection-click.spec.ts（support/offline-click.ts）
import { clickNeedingConnection } from '../../support/connection-click.ts'
import { chooseCsv, clickCsvAction, documentsAt } from '../../support/csv.ts'
import { createDocument, createUser, grantDocument, grantsOn } from '../../support/database.ts'
import { expect, test } from '../../support/fixtures.ts'
import { def096Notes, offlineButLooksEnabled, restoreAfterRecognition } from '../../support/offline-click.ts'
import { plainName } from '../../support/people.ts'
import { loginThroughApi } from '../../support/session.ts'
import { createFromList, EDITOR_TEST_TIMEOUT, waitForEditorAccess } from '../../support/sheet.ts'

// 新建之后打开编辑器的用例：整份 spec 放宽时限（support/sheet.ts 里有实测数字与理由）
test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

test.describe('US-M1-04 新建表格并进入编辑：点"新建表格"时浏览器短暂离线（DEF-096）', () => {
  test('点"新建表格"时离线、这一下被忽略（说明在按钮旁边）：联网恢复之后再点一次，新表格在编辑器页进入编辑', async ({ page, context }) => {
    await loginThroughApi(page, await createUser('def096-create'))
    await page.goto('/')
    const button = page.getByRole('button', { name: '新建表格', exact: true })
    await expect(button).toBeVisible()
    await offlineButLooksEnabled(context, page, button)
    await restoreAfterRecognition(context, createFromList(page, '新建表格'))
    expect(def096Notes()).toHaveLength(1)
    await expect(page).toHaveURL(/\/documents\/[\da-f-]{36}$/)
  })
})

test.describe('US-M1-04 新建表格并进入编辑：点"新建表格"之后看的那一眼正赶上整页跳转（DEF-096）', () => {
  // M6-P3 S1 第三轮的回归里撞上的竞争：平台页的"正在新建…"晚一个任务才画出，助手看那一眼时按钮原样、地址也没换；接着找那句说明时
  // 新建已经完成、整页跳到编辑器页，旧页面随之销毁，Playwright 报 Execution context was destroyed。确定地造出这一刻：
  // 开始的样子换成一次一直等到旧页面销毁的查询（点下去之后页面换了文档，与换了地址一样算开始了）
  test('点"新建表格"之后整页跳转、那一眼的查询正赶上旧页面销毁：算开始了，照原样往下等，不记注解', async ({ page }) => {
    await loginThroughApi(page, await createUser('def096-navigate'))
    await page.goto('/')
    const button = page.getByRole('button', { name: '新建表格', exact: true })
    await expect(button).toBeVisible()
    await clickNeedingConnection(page, button, '新建表格', { started: async () => page.evaluate(async () => new Promise<boolean>(() => {})) })
    await waitForEditorAccess(page, 'edit')
    expect(def096Notes()).toHaveLength(0)
    await expect(page).toHaveURL(/\/documents\/[\da-f-]{36}$/)
  })
})

test.describe('US-M5-13 从 CSV 新建：点"确认创建并导入"时浏览器短暂离线（DEF-096）', () => {
  test('点"确认创建并导入"时离线、这一下被忽略（说明是这一页的状态说明，按钮原生不可用）：联网恢复之后再点一次，新表格导入 CSV', async ({ page, context }) => {
    const user = await createUser('def096-csv')
    await loginThroughApi(page, user)
    await page.goto(`/spaces/${user.personalSpaceId}`)
    await clickNeedingConnection(page, page.getByRole('link', { name: '从 CSV 新建', exact: true }), '从 CSV 新建')
    await chooseCsv(page, 'DEF-096 标记,001')
    await expect(page.getByText('共 1 行、2 列', { exact: true })).toBeVisible()
    const button = page.getByRole('button', { name: '确认创建并导入', exact: true })
    const notice = page.getByRole('status').filter({ hasText: /^当前无法连接服务，请联网后重试。$/ })
    await offlineButLooksEnabled(context, page, button, { notice, attribute: 'disabled' })
    await restoreAfterRecognition(context, clickCsvAction(page, '确认创建并导入'))
    expect(def096Notes()).toHaveLength(1)
    await expect(page.getByText('CSV 已导入，请查看页头保存状态。', { exact: true })).toBeVisible()
    expect((await documentsAt(page, user.personalSpaceId)).items).toHaveLength(1)
  })
})

test.describe('US-M2-10 单独分享：确认"取消分享"时浏览器短暂离线（DEF-096）', () => {
  test('确认框里点"取消分享"时离线、这一下被忽略（说明在确认框里）：联网恢复之后再点一次，授权取消', async ({ page, context }) => {
    const owner = await createUser('def096-share')
    const reader = await createUser('def096-reader', '读者')
    const title = '离线时取消分享的表'
    const documentId = await createDocument(owner, title)
    await grantDocument(documentId, reader, 'viewer', owner)
    await loginThroughApi(page, owner)
    await page.goto('/')
    await page.getByRole('button', { name: `操作 ${title}`, exact: true }).click()
    await clickNeedingConnection(page, page.getByRole('list', { name: '文档列表' }).getByRole('button', { name: '分享', exact: true }), '分享')
    const dialog = page.getByRole('dialog', { name: `分享「${title}」` })
    await clickNeedingConnection(page, dialog.getByRole('button', { name: `取消分享 ${plainName(reader)}`, exact: true }), '取消分享')
    const button = page.getByRole('dialog', { name: `取消分享给 ${plainName(reader)}？` }).getByRole('button', { name: '取消分享', exact: true })
    await offlineButLooksEnabled(context, page, button)
    await restoreAfterRecognition(context, clickNeedingConnection(page, button, '取消分享'))
    expect(def096Notes()).toHaveLength(1)
    await expect.poll(async () => grantsOn(documentId)).toEqual({})
  })
})
