// 更新文字文档保存重开的回归样本（M6-P2 S9 spec §5.1，A02）：做法同模板，见 template-convergence.ts。
// 每份样本（support/doc-roundtrip.ts 的 M0 的 7 份与 P3 的 1 份）从种子出发（M0 的由原件换上占位，P3 的另存时已带占位）：经接口新建一份文字文档、按真实的保存协议存进种子
// （support/doc-roundtrip-documents.ts：换上这份文档的 unitId 与本次上传的两张图片），打开到 steady、进入编辑、保存，直到上传的与打开的
// 逐字节相同；不同时把上传的（换回占位）存成新的一份再来一遍。收敛的结果（unitId 与图片地址换回占位）写进
// support/doc-roundtrip/converged.json，再用 ESLint 整理写法。随后跑单元测试（doc-roundtrip.test.ts：与原件逐项对照、基线清单）与
// E2E 的 specs/doc-editor/roundtrip.spec.ts 回归。SDK 升级或插件档案变更之后执行一次（与 E2E 用同一套服务：先 pnpm db:up、构建后端与
// web 的测试构建，同 pnpm test:e2e），只用 Chromium：pnpm --filter @nerve-office/e2e run update:doc-samples
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createUser } from '../support/database.ts'
import { createRoundtripDocument, uploadRoundtripImages } from '../support/doc-roundtrip-documents.ts'
import { DOC_REGRESSION_SAMPLES, seedTemplate, withPlaceholders } from '../support/doc-roundtrip.ts'
import { expect, test } from '../support/fixtures.ts'
import { loginThroughApi } from '../support/session.ts'
import { MAX_ROUNDS, saveUntilStable } from './template-convergence.ts'

const REPO_ROOT = resolve(import.meta.dirname, '../../..')
const CONVERGED_FILE = resolve(import.meta.dirname, '../support/doc-roundtrip/converged.json')

test('更新文字文档保存重开的回归样本', async ({ page }) => {
  test.setTimeout(DOC_REGRESSION_SAMPLES.length * MAX_ROUNDS * 60_000)
  await loginThroughApi(page, await createUser('doc-samples-update', '作者'))
  const images = await uploadRoundtripImages(page)
  /** 上传的快照换回占位：它的 unitId 取自快照本身 */
  const placeholders = (text: string): string => withPlaceholders(text, { unitId: (JSON.parse(text) as { id: string }).id, images })
  const converged: Record<string, unknown> = {}
  for (const name of DOC_REGRESSION_SAMPLES) {
    const first = await createRoundtripDocument(page, seedTemplate(name), images)
    const result = await saveUntilStable(page, first.documentId, async uploaded => (await createRoundtripDocument(page, placeholders(uploaded), images)).documentId)
    expect(result, `${name}：${MAX_ROUNDS} 轮之内没有收敛`).toBeDefined()
    converged[name] = JSON.parse(placeholders(result ?? '{}')) as unknown
  }
  writeFileSync(CONVERGED_FILE, `${JSON.stringify(converged, null, 2)}\n`)
  execFileSync('pnpm', ['exec', 'eslint', '--fix', CONVERGED_FILE], { cwd: REPO_ROOT, stdio: 'inherit' })
})
