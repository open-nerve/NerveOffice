// 文字文档的查找面板（SDK 的 find-replace；specs/doc-editor/find-replace.spec.ts，M6-P3 S5；links.spec.ts，M6-P4 S3）
import type { Locator, Page } from '@playwright/test'
import { stream } from './doc-editing.ts'
import { docViewState } from './doc-probe.ts'
import { expect } from './fixtures.ts'

/** 查找面板（替换面板是同一个对话框，也叫“查找”） */
export function findDialog(page: Page): Locator {
  return page.getByRole('dialog', { name: '查找' })
}

export function findInput(page: Page): Locator {
  return findDialog(page).getByRole('textbox', { name: '输入查找内容' })
}

/**
 * 在查找面板里输入 text（正文里只有这一处），等到选中了它才算找完。只看面板上的“1/1”不够：停下输入半秒之后 SDK 才搜，搜完之前显示的还是上一次的
 * 个数，两次恰好都是一处时等于没等；接着点进正文，迟到的结果就不再选中找到的字（UR-082、DEF-106；处理之前是把光标又带过去，M6-P4 全套
 * WebKit 在 Linux 里碰上过一次）。
 * 用它之前，选区不能已经在 text 上（会提前放行），查找框里也不能已经是 text（SDK 不再搜，等不到）
 */
export async function findOnly(page: Page, text: string): Promise<void> {
  const [before, ...rest] = (await stream(page)).split(text)
  expect(rest, `前提：正文里只有一处“${text}”`).toHaveLength(1)
  const start = before!.length
  await findInput(page).fill(text)
  await expect.poll(async () => (await docViewState(page))?.selection, { message: `选中找到的“${text}”` }).toEqual({ start, end: start + text.length })
  await expect(findDialog(page)).toContainText('1/1')
}

export function replaceInput(page: Page): Locator {
  return findDialog(page).getByRole('textbox', { name: '输入替换内容' })
}

export async function closeFind(page: Page): Promise<void> {
  await findDialog(page).getByRole('button', { name: 'Close' }).click()
  await expect(findDialog(page)).toBeHidden()
}
