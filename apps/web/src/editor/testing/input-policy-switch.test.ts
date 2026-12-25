// 测试构建的输入策略开关（M6-P3 S2 spec §5.1）：没有参数时装；inputPolicy=off 时不装；认不出的取值报错，写明参数名与可选的值
import { describe, expect, it } from 'vitest'
import { INPUT_POLICY_PARAM, inputPolicyEnabled } from './input-policy-switch.ts'

describe('测试构建的输入策略开关（M6-P3 S2 spec §2）', () => {
  it('参数名是 inputPolicy', () => {
    expect(INPUT_POLICY_PARAM).toBe('inputPolicy')
  })

  it('没有这个参数：装（别的参数不相干）', () => {
    expect(inputPolicyEnabled('')).toBe(true)
    expect(inputPolicyEnabled('?edit=new')).toBe(true)
    expect(inputPolicyEnabled('?profileFault=drawing&sample=minimal')).toBe(true)
  })

  it('inputPolicy=off：不装（与别的参数一起、写了两遍都一样）', () => {
    expect(inputPolicyEnabled('?inputPolicy=off')).toBe(false)
    expect(inputPolicyEnabled('?edit=new&inputPolicy=off')).toBe(false)
    expect(inputPolicyEnabled('?inputPolicy=off&inputPolicy=off')).toBe(false)
  })

  it.each([
    ['?inputPolicy=on', 'on'],
    ['?inputPolicy=OFF', 'OFF'],
    ['?inputPolicy=', ''],
    ['?inputPolicy', ''],
    ['?inputPolicy=off&inputPolicy=no', 'no'],
  ])('认不出的取值（%s）：报错，写明参数名、认不出的值与可选的值（写错了的用例不会悄悄地照常装上）', (search, value) => {
    expect(() => inputPolicyEnabled(search)).toThrow(`输入策略开关（inputPolicy）的取值认不出：“${value}”；可选的值只有 off`)
  })
})
