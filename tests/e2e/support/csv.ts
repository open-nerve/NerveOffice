import type { DocumentListResponse } from '@nerve-office/contracts'
import type { Page } from '@playwright/test'
import { Buffer } from 'node:buffer'
import { readFile } from 'node:fs/promises'
import { sheetSnapshotFor } from '@nerve-office/contracts'
import { clickNeedingConnection, controlChanged } from './connection-click.ts'
import { expect } from './fixtures.ts'

/**
 * 表格编辑器里点"导入 CSV"，打开导入的对话框（DEF-096）：开始了的样子是对话框打开（按钮随之落到 aria-hidden 之下）。离线时按钮原生不可用，
 * 抢在重绘之前落下的点击页面说暂时不能导入、不打开对话框：这一下被忽略，等联网恢复之后再点一次
 */
export async function openCsvImport(page: Page): Promise<void> {
  const button = page.getByRole('button', { name: '导入 CSV', exact: true })
  const changed = controlChanged(page, button)
  const dialog = page.getByRole('dialog', { name: '导入 CSV', exact: true })
  await clickNeedingConnection(page, button, '导入 CSV', { started: async () => await changed() || await dialog.count() > 0 })
}

/** 点导入对话框里的"确认导入"（DEF-096）：开始了的样子按控件本身的变化（换成"正在导入…"、标成忙，或者对话框关掉） */
export async function confirmCsvImport(page: Page): Promise<void> {
  await clickNeedingConnection(page, page.getByRole('button', { name: '确认导入', exact: true }), '确认导入')
}

/** 正式文件输入，不向产品控制器注入解析结果。 */
export async function chooseCsv(page: Page, data: string | Uint8Array): Promise<void> {
  const picking = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: /^(?:选择文件|更换文件)$/ }).click()
  await (await picking).setFiles({ name: 'sample.csv', mimeType: 'text/csv', buffer: typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data) })
}

/**
 * 点 CSV 新建页的"确认创建并导入"或"重试"（DEF-096）：开始了的样子是页面说正在处理，或者按钮换了（确认没成换成"重试"，
 * 重试之后换回"确认创建并导入"）、整页换了地址。点击时短暂离线、这一下被忽略的（页面的状态说明说当前无法连接服务），
 * 等联网恢复之后再点一次
 */
export async function clickCsvAction(page: Page, label: '确认创建并导入' | '重试'): Promise<void> {
  const button = page.getByRole('button', { name: label, exact: true })
  const changed = controlChanged(page, button)
  const working = page.getByRole('status').filter({ hasText: /^正在处理，请稍候…$/ })
  await clickNeedingConnection(page, button, label, { started: async () => await changed() || await working.count() > 0 })
}

/** 文件保留在浏览器本轮受管临时目录，由运行器收尾；这里只读取实际下载字节。 */
export async function downloadCsv(page: Page, sheetName: string): Promise<{ name: string, bytes: Buffer }> {
  await page.getByRole('button', { name: '导出 CSV', exact: true }).click()
  await page.getByLabel('工作表', { exact: true }).selectOption({ label: sheetName })
  const finished = page.waitForEvent('download')
  await page.getByRole('button', { name: '下载 CSV', exact: true }).click()
  const download = await finished
  expect(await download.failure()).toBeNull()
  return { name: download.suggestedFilename(), bytes: await readFile(await download.path()) }
}

export async function documentsAt(page: Page, spaceId: string, folderId?: string): Promise<DocumentListResponse> {
  const query = new URLSearchParams({ spaceId, ...(folderId === undefined ? {} : { folderId }) })
  const response = await page.request.get(`/api/documents?${query.toString()}`)
  expect(response.status()).toBe(200)
  return await response.json() as DocumentListResponse
}

interface CsvFormulaSample {
  sheetOrder: string[]
  sheets: Record<string, {
    name: string
    cellData: Record<string, Record<string, { v: string | number, t: number, f?: string, s?: { n: { pattern: string } } }>>
  }>
}

export const CSV_FORMULA_SHEET = 'CSV计算样本'

/** 只有数组锚点带故意过时的缓存；溢出格须由实际引擎计算，样本不填写结果。 */
export function csvFormulaSampleFor(unitId: string): string {
  const book = JSON.parse(sheetSnapshotFor(unitId)) as CsvFormulaSample
  const first = book.sheets[book.sheetOrder[0] ?? '']
  if (first === undefined)
    throw new Error('CSV 公式样本缺少模板工作表')
  first.name = CSV_FORMULA_SHEET
  first.cellData = { 0: {
    0: { f: '=SEQUENCE(2,3)', v: 999, t: 2 },
    3: { v: 1234.5, t: 2, s: { n: { pattern: '#,##0.00' } } },
    4: { v: 45292, t: 2, s: { n: { pattern: 'yyyy-mm-dd' } } },
    5: { v: ' =1+2', t: 1 },
    6: { v: '行一\n"行二"', t: 1 },
    7: { v: -12.5, t: 2 },
  } }
  return JSON.stringify(book)
}
