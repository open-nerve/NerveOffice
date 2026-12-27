// 文字文档超链接用例的小助手（specs/doc-editor/links.spec.ts，M6-P4 S3）：正文里的链接、平台的对话框、SDK 的信息弹窗。
// 弹窗里的“编辑”“取消链接”是带图标的 div，没有可用的名字（SDK 的写法，提示悬停时才有），按图标的类名认
import type { Locator, Page } from '@playwright/test'
import { HYPERLINK_RANGE_TYPE } from '@nerve-office/contracts'
import { expect } from './fixtures.ts'

/** 正文里的一条链接：盖住的文字与地址 */
export interface DocLinkText {
  readonly text: string
  readonly url: string
}

interface LinkedBody {
  readonly dataStream: string
  readonly customRanges?: readonly { readonly rangeId: string, readonly rangeType: number, readonly startIndex: number, readonly endIndex: number, readonly properties?: { readonly url?: string } }[]
}

/**
 * 快照的正文里的链接，按先后。连着的、id 与地址都相同的几截合成一条：给链接中间的字改过格式之后，SDK 把它拆成几截，要到下一次插入或
 * 删除文字才合回去，画面上一直是一条
 */
export function linkTexts(snapshotText: string): DocLinkText[] {
  const { body } = JSON.parse(snapshotText) as { body: LinkedBody }
  const links: { id: string, url: string, start: number, end: number }[] = []
  for (const range of (body.customRanges ?? []).filter(item => item.rangeType === HYPERLINK_RANGE_TYPE).toSorted((a, b) => a.startIndex - b.startIndex)) {
    const url = range.properties?.url ?? ''
    const last = links.at(-1)
    if (last !== undefined && last.id === range.rangeId && last.url === url && last.end === range.startIndex)
      last.end = range.endIndex + 1
    else
      links.push({ id: range.rangeId, url, start: range.startIndex, end: range.endIndex + 1 })
  }
  return links.map(({ url, start, end }) => ({ text: body.dataStream.slice(start, end), url }))
}

/** 平台的链接对话框 */
export function linkDialog(page: Page, title: '插入链接' | '编辑链接'): Locator {
  return page.getByRole('dialog', { name: title, exact: true })
}

/** 对话框里的“文字”与“链接地址”两栏 */
export function linkFields(dialog: Locator): { readonly text: Locator, readonly address: Locator } {
  return { text: dialog.getByLabel('文字', { exact: true }), address: dialog.getByLabel('链接地址', { exact: true }) }
}

/** 点对话框里的“确定”，等它关上（写进了文档） */
export async function confirmLink(dialog: Locator): Promise<void> {
  await dialog.getByRole('button', { name: '确定', exact: true }).click()
  await expect(dialog, '确定之后对话框关上').toHaveCount(0)
}

/** 悬停或点在链接上时 SDK 的信息弹窗：显示地址，能编辑时另有“编辑”“取消链接” */
export function linkPopup(page: Page, url: string): Locator {
  return page.locator('[data-u-comp="rect-popup"]').filter({ hasText: url })
}

/** 弹窗里的“编辑” */
export function popupEdit(popup: Locator): Locator {
  return popup.locator('.univerjs-icon-write-icon')
}

/** 弹窗里的“取消链接” */
export function popupUnlink(popup: Locator): Locator {
  return popup.locator('.univerjs-icon-unlink-icon')
}
