// 更新表格的模板快照（P4 设计 §3.4）：只经产品本身，不另写测试钩子；收敛的做法见 template-convergence.ts（M6-P2 S7 起与文字文档共用）。
// 从经接口新建的一份表格（用当前的模板）出发，打开、保存直到收敛，把结果（id 换回占位值）写回 contracts 的 sheet-template.ts，
// 再用 ESLint 整理写法。E2E 的"模板收敛"用例随后回归。
import { SHEET_TEMPLATE_UNIT_ID } from '@nerve-office/contracts'
import { createDocument, createUser } from '../support/database.ts'
import { expect, test } from '../support/fixtures.ts'
import { loginThroughApi } from '../support/session.ts'
import { createSheetThroughApi } from '../support/sheet.ts'
import { MAX_ROUNDS, saveUntilStable, templateFile, templateLiteral, withUnitId, writeTemplateModule } from './template-convergence.ts'

/** sheet-template.ts 的全文：顶层的 id 用占位常量 */
function renderModule(template: Record<string, unknown>): string {
  return `// 新建表格用的模板快照（P4 设计 §3.4）：按生产档案"打开 → 保存"收敛之后的空白工作簿，新建时换上文档自己的 unitId。
// 由更新脚本生成，不要手改：SDK 升级或插件档案变更时重新生成（pnpm --filter @nerve-office/e2e run update:sheet-template），
// E2E 回归"新建的文档打开后立即保存，快照与模板逐字节相同（id 除外）"。

/** 模板里的占位 unitId：实例化时换成文档自己的。 */
export const SHEET_TEMPLATE_UNIT_ID = '${SHEET_TEMPLATE_UNIT_ID}'

/** 收敛的空白工作簿（Univer 的 IWorkbookData）。键的顺序就是 SDK 保存时的顺序，序列化的结果与 SDK 保存的字节相同。 */
export const SHEET_TEMPLATE = ${templateLiteral(template, 'SHEET_TEMPLATE_UNIT_ID')} as const

/** 一份新表格的快照 JSON：模板换上文档的 unitId。模板本身就是 JSON.stringify 的输出，只有 id 不同（单元测试核对）。 */
export function sheetSnapshotFor(unitId: string): string {
  return JSON.stringify({ ...SHEET_TEMPLATE, id: unitId })
}
`
}

test('更新表格的模板快照', async ({ page }) => {
  test.setTimeout(MAX_ROUNDS * 60_000)
  const author = await createUser('template-update')
  await loginThroughApi(page, author)
  const first = await createSheetThroughApi(page)
  const converged = await saveUntilStable(page, first, async uploaded => createDocument(author, '模板', unitId => withUnitId(uploaded, unitId)))
  expect(converged, `${MAX_ROUNDS} 轮之内没有收敛`).toBeDefined()
  writeTemplateModule(templateFile('sheet-template.ts'), renderModule(JSON.parse(converged ?? '{}') as Record<string, unknown>))
})
