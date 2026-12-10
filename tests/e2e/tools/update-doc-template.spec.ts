// 更新文字文档的模板快照（M6-P2 设计 §3.5）：做法同表格，见 template-convergence.ts。
// 从经接口新建的一份文字文档（用当前的模板）出发，打开、保存直到收敛，把结果（id 换回占位值）写回 contracts 的 doc-template.ts，
// 再用 ESLint 整理写法。第一份模板是手写的起点（一个空段落、文末一个分节符、MODERN）。E2E 的“模板收敛”用例随后回归。
import { DOC_TEMPLATE_UNIT_ID } from '@nerve-office/contracts'
import { createDocDocument, createUser } from '../support/database.ts'
import { expect, test } from '../support/fixtures.ts'
import { loginThroughApi } from '../support/session.ts'
import { createDocumentThroughApi } from '../support/sheet.ts'
import { MAX_ROUNDS, saveUntilStable, templateFile, templateLiteral, withUnitId, writeTemplateModule } from './template-convergence.ts'

/** doc-template.ts 的全文：顶层的 id 用占位常量 */
function renderModule(template: Record<string, unknown>): string {
  return `// 新建文字文档用的模板快照（M6-P2 设计 §3.5）：按生产档案"打开 → 保存"收敛之后的空白文字文档，新建时换上文档自己的 unitId。
// 由更新脚本生成，不要手改：SDK 升级或插件档案变更时重新生成（pnpm --filter @nerve-office/e2e run update:doc-template）。
// 起点是手写的最小文字文档：一个空段落、文末一个分节符、MODERN，语言、页面与边距同 M0 的空白样本（spikes/m0/fixtures/doc/empty.json）。
// E2E 回归"新建的文档打开后立即保存，快照与模板逐字节相同（id 除外）"。

/** 模板里的占位 unitId：实例化时换成文档自己的。 */
export const DOC_TEMPLATE_UNIT_ID = '${DOC_TEMPLATE_UNIT_ID}'

/** 收敛的空白文字文档（Univer 的 IDocumentData）。键的顺序就是 SDK 保存时的顺序，序列化的结果与 SDK 保存的字节相同。 */
export const DOC_TEMPLATE = ${templateLiteral(template, 'DOC_TEMPLATE_UNIT_ID')} as const

/** 一份新文字文档的快照 JSON：模板换上文档的 unitId。模板本身就是 JSON.stringify 的输出，只有 id 不同（单元测试核对）。 */
export function docTemplateSnapshotFor(unitId: string): string {
  return JSON.stringify({ ...DOC_TEMPLATE, id: unitId })
}
`
}

test('更新文字文档的模板快照', async ({ page }) => {
  test.setTimeout(MAX_ROUNDS * 60_000)
  const author = await createUser('doc-template-update')
  await loginThroughApi(page, author)
  const first = await createDocumentThroughApi(page, 'doc')
  const converged = await saveUntilStable(page, first, async uploaded => createDocDocument(author, '模板', { snapshotFor: unitId => withUnitId(uploaded, unitId) }))
  expect(converged, `${MAX_ROUNDS} 轮之内没有收敛`).toBeDefined()
  writeTemplateModule(templateFile('doc-template.ts'), renderModule(JSON.parse(converged ?? '{}') as Record<string, unknown>))
})
