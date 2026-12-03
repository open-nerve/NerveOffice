// 模板快照的收敛（P4 设计 §3.4；M6-P2 S7 起表格与文字文档的更新脚本共用）：只经产品本身，不另写测试钩子。
// 在编辑器页里把一份文档打开到 steady、进入编辑、保存，看本页上传的快照：与打开的逐字节相同就是收敛。
// 看上传的正文、不看服务器上的（M3-P3 设计 §3.11）：内容相同（规范化之后）的保存服务端不存这次的字节，服务器上的字节不变不说明收敛。
// 不同时把上传的写成新的一份文档（直接写库）再打开、保存，直到相同；各脚本把结果（id 换回占位值）写回 contracts 的模板模块，
// 再用 ESLint 整理写法。E2E 的“模板收敛”用例随后回归。
import type { Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { openAndEnterEditing, saveAndCapture, savedContent } from '../support/sheet.ts'

const REPO_ROOT = resolve(import.meta.dirname, '../../..')

/** 手写的快照第二次保存才稳定（M0-P2 报告 §2.2）；多给几轮余量 */
export const MAX_ROUNDS = 5

/** contracts 里模板模块的绝对路径 */
export function templateFile(name: string): string {
  return resolve(REPO_ROOT, 'packages/contracts/src/documents', name)
}

/** 快照换上另一个 unitId：只有顶层的 id 是它（与模板的实例化相同）；展开再覆盖已有的键，键的位置不变 */
export function withUnitId(text: string, unitId: string): string {
  return JSON.stringify({ ...JSON.parse(text) as Record<string, unknown>, id: unitId })
}

/** 打开到 steady、保存，返回本页上传的快照 */
async function openAndUpload(page: Page, documentId: string): Promise<string> {
  await openAndEnterEditing(page, documentId, 'steady')
  return (await saveAndCapture(page)).uploaded
}

/**
 * 从 first（经接口新建的文档，用的是当前的模板）出发，打开、保存，直到上传的与打开的逐字节相同；返回收敛的快照，
 * MAX_ROUNDS 轮之内没有收敛时为 undefined。不同时由 reseed 把上传的写成新的一份文档（直接写库：它与打开的内容相同时
 * 服务端不存这次的字节），下一轮打开那一份
 */
export async function saveUntilStable(page: Page, first: string, reseed: (uploaded: string) => Promise<string>): Promise<string | undefined> {
  let documentId = first
  for (let round = 1; round <= MAX_ROUNDS; round += 1) {
    const opened = (await savedContent(page, documentId)).text
    const uploaded = await openAndUpload(page, documentId)
    if (uploaded === opened)
      return uploaded
    documentId = await reseed(uploaded)
  }
  return undefined
}

/** 模板对象字面量的写法：按 JSON 写出（ESLint 之后改成项目的写法），顶层的 id 换成占位常量的名字 */
export function templateLiteral(template: Record<string, unknown>, unitIdConstant: string): string {
  return JSON.stringify({ ...template, id: '__UNIT_ID__' }, null, 2).replace('"__UNIT_ID__"', unitIdConstant)
}

/** 写回模板模块，再用 ESLint 整理写法 */
export function writeTemplateModule(file: string, text: string): void {
  writeFileSync(file, text)
  execFileSync('pnpm', ['exec', 'eslint', '--fix', file], { cwd: REPO_ROOT, stdio: 'inherit' })
}
