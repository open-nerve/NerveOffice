// 测试构建的输入策略开关（M6-P3 S2 spec §2，P3 设计 §3.11，@test-build）：编辑器页的地址带 inputPolicy=off 时，文字文档编辑时不装输入策略
// （doc-input/input-policy.ts），用于 SDK 1.0.1 默认行为的对照用例。写法同 testing/profile-fault.ts：doc-editor.ts 在 e2e 分支里、创建任何东西之前
// 动态引入它（任何一次创建都看地址）；生产构建里没有它（门禁 artifacts 按来源认出 editor/testing/）。别的取值直接报错，写错了的用例不会悄悄地照常装上

/** 地址里的参数名 */
export const INPUT_POLICY_PARAM = 'inputPolicy'

/** 不装输入策略的取值 */
const OFF = 'off'

/** 地址的查询串要不要装输入策略：没有这个参数时装；off 时不装；别的取值抛错 */
export function inputPolicyEnabled(search: string): boolean {
  const values = new URLSearchParams(search).getAll(INPUT_POLICY_PARAM)
  const unknown = values.find(value => value !== OFF)
  if (unknown !== undefined)
    throw new Error(`输入策略开关（${INPUT_POLICY_PARAM}）的取值认不出：“${unknown}”；可选的值只有 ${OFF}`)
  return values.length === 0
}
