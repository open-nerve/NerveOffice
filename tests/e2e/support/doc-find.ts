// 文字文档的查找面板（SDK 的 find-replace；specs/doc-editor/find-replace.spec.ts，M6-P3 S5；links.spec.ts，M6-P4 S3）
import type { Locator, Page } from '@playwright/test'
import { expect } from './fixtures.ts'

/** 查找面板（替换面板是同一个对话框，也叫“查找”） */
export function findDialog(page: Page): Locator {
  return page.getByRole('dialog', { name: '查找' })
}

export function findInput(page: Page): Locator {
  return findDialog(page).getByRole('textbox', { name: '输入查找内容' })
}

export function replaceInput(page: Page): Locator {
  return findDialog(page).getByRole('textbox', { name: '输入替换内容' })
}

export async function closeFind(page: Page): Promise<void> {
  await findDialog(page).getByRole('button', { name: 'Close' }).click()
  await expect(findDialog(page)).toBeHidden()
}
