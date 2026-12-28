// 哪一种 CSP 违规是浏览器的误报（csp-violations.ts）：用 CI 注解里的原文核对，差一项都照算违规
import type { CspViolation } from './csp-violations.ts'
import { describe, expect, it } from 'vitest'
import { createViolationLog, inertHandlerReports, isLeavingImageRequest, sortViolations } from './csp-violations.ts'

/** WebKit，上一份文档离开途中才开始加载的图片：2026-12-27 main 的 CI #130，送到时新文档一个脚本都没有载入 */
const REPORTED: CspViolation = {
  directive: 'connect-src',
  blockedUri: 'blob',
  documentUri: 'http://127.0.0.1:44913/documents/01a2b64f-cd94-70d0-b726-e8a30f0bcd66',
  sourceFile: '',
  line: 0,
  sample: '',
}

/** 同一种，2026-12-28 的 CI #132：网络进程过了 21 毫秒才答复，新文档的第一个脚本已经从缓存载入 */
const REPORTED_LATE: CspViolation = { ...REPORTED, documentUri: 'http://127.0.0.1:46839/login' }

/** 页面自己取 blob 地址：三个浏览器都写得出行号（2026-12-28 实测，fetch 与 XMLHttpRequest 一样） */
const OWN_FETCH: CspViolation = { ...REPORTED, line: 1 }

describe('上一份文档离开途中才开始加载的图片', () => {
  it('浏览器记着一张被拦下的，对应的那一条不算违规', () => {
    expect(sortViolations([REPORTED], 1)).toEqual({ violations: [], notices: [REPORTED] })
    expect(sortViolations([REPORTED_LATE], 1)).toEqual({ violations: [], notices: [REPORTED_LATE] })
  })

  it('浏览器没有记着这样的图片：照算违规', () => {
    expect(sortViolations([REPORTED], 0)).toEqual({ violations: [REPORTED], notices: [] })
  })

  it('一张图片只抵一条：多出来的照算违规', () => {
    expect(sortViolations([REPORTED, REPORTED_LATE], 1)).toEqual({ violations: [REPORTED_LATE], notices: [REPORTED] })
  })

  it('那一条送得比监听装上还早、没有收到：剩下的图片不抵页面自己取的那一条', () => {
    expect(sortViolations([OWN_FETCH], 1)).toEqual({ violations: [OWN_FETCH], notices: [] })
  })

  it.each<[string, Partial<CspViolation>]>([
    ['别的指令', { directive: 'img-src' }],
    ['被拦的是别的地址', { blockedUri: 'https://target.example' }],
    ['被拦的是 data 地址', { blockedUri: 'data' }],
    ['说得出是哪个脚本', { sourceFile: 'http://127.0.0.1:44913/assets/editor.js' }],
    ['说得出是哪一行', { line: 12 }],
  ])('%s：照算违规', (_name, difference) => {
    const violation = { ...REPORTED, ...difference }
    expect(sortViolations([violation], 1)).toEqual({ violations: [violation], notices: [] })
  })
})

// 误报送到的是同一个页面接着打开的文档：别的页面、别的设备（上下文）里离开途中的图片说明不了它（Codex 评审 P5P6 的 CX12）
describe('一个用例里几个页面的违规各记各的', () => {
  const HERE = {}
  const THERE = {}

  it('同一个页面的图片抵同一个页面的报告，谁先到都行', () => {
    const log = createViolationLog()
    log.report(HERE, REPORTED)
    expect(log.violations(), '另一半还没到').toEqual([REPORTED])
    log.leavingImage(HERE)
    expect([log.violations(), log.notices()]).toEqual([[], [REPORTED]])
    log.leavingImage(THERE)
    log.report(THERE, REPORTED_LATE)
    expect([log.violations(), log.notices()]).toEqual([[], [REPORTED, REPORTED_LATE]])
  })

  it('一个页面离开途中的图片，不抵另一个页面的报告', () => {
    const log = createViolationLog()
    log.leavingImage(HERE)
    log.report(THERE, REPORTED)
    expect([log.violations(), log.notices()]).toEqual([[REPORTED], []])
  })
})

describe('解析出来的副本里的事件属性，Chromium 156～158 报在页面头上', () => {
  const html = '<p onclick="a()">正文</p><img src="x" ONERROR = "b()"><a href="/on=1" title="on call">链接</a>'
  const report = { directive: 'script-src-attr', blockedUri: 'inline' }

  it.each(['156.0.8078.4', '157.0.8103.2', '158.0.8127.3'])('%s：一个属性一条，不是事件的不算', (version) => {
    expect(inertHandlerReports(html, 'chromium', version)).toEqual([report, report])
  })

  it.each<[string, string]>([
    ['chromium', '155.0.8059.6'],
    ['chromium', '159.0.8154.113'],
    ['webkit', '27.2'],
  ])('%s %s：一条也没有', (browserName, version) => {
    expect(inertHandlerReports(html, browserName, version)).toEqual([])
  })
})

describe('浏览器记下的离开途中的图片', () => {
  it('走的是离开页面也发得出去的通道（ping），取的是 blob 地址', () => {
    expect(isLeavingImageRequest('blob:http://127.0.0.1:46839/3b0078f7-5d0a-47c5-8689-08e9616697e3', 'ping')).toBe(true)
  })

  it.each<[string, string, string]>([
    ['页面还在时加载的图片', 'blob:http://127.0.0.1:46839/3b0078f7', 'image'],
    ['页面自己取', 'blob:http://127.0.0.1:46839/3b0078f7', 'fetch'],
    ['页面自己取（XMLHttpRequest）', 'blob:http://127.0.0.1:46839/3b0078f7', 'xhr'],
    ['同一条通道，但不是 blob 地址', 'http://127.0.0.1:46839/api/documents/1/lease', 'ping'],
  ])('%s：不是', (_name, url, resourceType) => {
    expect(isLeavingImageRequest(url, resourceType)).toBe(false)
  })
})
