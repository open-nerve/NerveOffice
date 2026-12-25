// GitHub Actions 的注解（github-annotation.ts）：在公开的运行页面上看得到，不登录、不下载产物。
import { describe, expect, it } from 'vitest'
import { annotationLine, inGithubActions, MAX_ANNOTATION_LENGTH } from './github-annotation.ts'

describe('注解的写法（annotationLine）', () => {
  it('正文里的 % 与换行、标题里另加冒号与逗号，按 GitHub 的写法转义', () => {
    expect(annotationLine('error', '自检：a:b,c%', '100% 挡住\r\n了：x,y')).toBe('::error title=自检：a%3Ab%2Cc%25::100%25 挡住%0D%0A了：x,y')
    expect(annotationLine('notice', '探测', '能跑')).toBe('::notice title=探测::能跑')
  })

  it('正文太长时自己截断并写明（托管的运行器超过 4096 个字符就直接截掉，看不出少了）', () => {
    const [, text = ''] = /^::warning title=长::(.*)$/.exec(annotationLine('warning', '长', '字'.repeat(MAX_ANNOTATION_LENGTH + 7))) ?? []
    expect(text).toBe(`${'字'.repeat(MAX_ANNOTATION_LENGTH)}…（还有 7 个字符，见结果文件）`)
    expect(text.length).toBeLessThan(4096)
    expect(annotationLine('warning', '正好', '字'.repeat(MAX_ANNOTATION_LENGTH))).toBe(`::warning title=正好::${'字'.repeat(MAX_ANNOTATION_LENGTH)}`)
  })
})

describe('在不在 GitHub Actions 里（inGithubActions）', () => {
  it('只认 GITHUB_ACTIONS=true（托管 Mac 的自检把 CI 置空，这个变量还在）', () => {
    expect(inGithubActions({ CI: '', GITHUB_ACTIONS: 'true' })).toBe(true)
    expect(inGithubActions({ CI: 'true' })).toBe(false)
    expect(inGithubActions({ GITHUB_ACTIONS: '' })).toBe(false)
  })
})
