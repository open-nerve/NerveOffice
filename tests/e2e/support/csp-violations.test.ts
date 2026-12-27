// 哪一种 CSP 违规是浏览器的误报（csp-violations.ts）：用 CI 注解里的原文核对，差一项都照算违规
import type { CspViolation } from './csp-violations.ts'
import { describe, expect, it } from 'vitest'
import { isLeavingImageNotice } from './csp-violations.ts'

/** 2026-12-27 main 的 CI #130：WebKit，上一份文档离开途中才开始加载的图片 */
const REPORTED: CspViolation = {
  directive: 'connect-src',
  blockedUri: 'blob',
  documentUri: 'http://127.0.0.1:44913/documents/01a2b64f-cd94-70d0-b726-e8a30f0bcd66',
  sourceFile: '',
  line: 0,
  sample: '',
  beforeScripts: true,
}

describe('上一份文档离开途中才开始加载的图片', () => {
  it('新文档还没有载入脚本时收到的这一条，不算违规', () => {
    expect(isLeavingImageNotice(REPORTED)).toBe(true)
  })

  it.each<[string, Partial<CspViolation>]>([
    ['文档已经载入了脚本', { beforeScripts: false }],
    ['别的指令', { directive: 'img-src' }],
    ['被拦的是别的地址', { blockedUri: 'https://target.example' }],
    ['被拦的是 data 地址', { blockedUri: 'data' }],
    ['说得出是哪个脚本', { sourceFile: 'http://127.0.0.1:44913/assets/editor.js' }],
    ['说得出是哪一行', { line: 12 }],
  ])('%s：照算违规', (_name, difference) => {
    expect(isLeavingImageNotice({ ...REPORTED, ...difference })).toBe(false)
  })
})
