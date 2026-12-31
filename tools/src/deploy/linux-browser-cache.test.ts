import type { ResourceCapture } from './container-e2e-resources.ts'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { assertNoOutstandingImageCache, LinuxBrowserCache } from './linux-browser-cache.ts'
import { GIB, PLAYWRIGHT_IMAGE } from './linux-browser.ts'

const roots: string[] = []
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })))

function fixture(present = false) {
  const directory = mkdtempSync(join(tmpdir(), 'nerve-linux-cache-'))
  roots.push(directory)
  const state = { present, daemon: 'daemon-one', used: false, extraTag: false, ownAlias: false, logicalSize: '3.48GB', queryFailed: false }
  const calls: string[][] = []
  function capture(args: readonly string[]): ResourceCapture {
    calls.push([...args])
    const ok = (value: unknown) => ({ status: 0, stdout: typeof value === 'string' ? value : JSON.stringify(value), stderr: '' })
    if (state.queryFailed)
      return { status: 1, stdout: '', stderr: 'unavailable' }
    if (args[0] === 'info')
      return ok(state.daemon)
    if (args[0] === 'image' && args[1] === 'inspect') {
      return state.present
        ? ok({ id: `sha256:${'a'.repeat(64)}`, bytes: 100, os: 'linux', arch: 'arm64', tags: state.extraTag ? ['other-project:keep'] : state.ownAlias ? [PLAYWRIGHT_IMAGE] : null, digests: [PLAYWRIGHT_IMAGE] })
        : { status: 1, stdout: '', stderr: `Error response from daemon: No such image: ${PLAYWRIGHT_IMAGE}` }
    }
    if (args[0] === 'image' && args[1] === 'ls')
      return ok({ id: `sha256:${'a'.repeat(64)}`, size: state.logicalSize })
    if (args[0] === 'container' && args[1] === 'ls')
      return ok(state.used ? 'container-foreign' : '')
    if (args[0] === 'image' && args[1] === 'rm') {
      state.present = false
      return ok('removed')
    }
    throw new Error('unexpected query')
  }
  const cache = new LinuxBrowserCache(directory, 'run-one', capture)
  return { state, calls, cache, directory, record: () => JSON.parse(readFileSync(join(directory, 'linux-browser-image.json'), 'utf8')) as { state: string } }
}

it('拉取前持久登记；成功或失败结束只非强制删除本轮新增且未共享的 digest', () => {
  const { cache, state, calls, record } = fixture()
  expect(cache.reserve()).toBe(true)
  expect(record().state).toBe('intent')
  state.present = true
  cache.acquired()
  expect(cache.release(true)).toBe(true)
  expect(record().state).toBe('released')
  expect(calls.filter(args => args[1] === 'rm')).toEqual([['image', 'rm', PLAYWRIGHT_IMAGE]])
  expect(cache.release(true)).toBe(true)
  expect(calls.filter(args => args[1] === 'rm')).toHaveLength(1)
})

it('既有镜像只借用，其他容器或新引用出现时保留共享镜像', () => {
  const existing = fixture(true)
  expect(existing.cache.reserve()).toBe(false)
  expect(existing.cache.release(true)).toBe(true)
  expect(existing.calls.some(args => args[1] === 'rm')).toBe(false)
  for (const field of ['used', 'extraTag'] as const) {
    const { cache, state, calls, record } = fixture()
    cache.reserve()
    state.present = true
    cache.acquired()
    state[field] = true
    expect(cache.release(true)).toBe(true)
    expect(record().state).toBe('shared')
    expect(calls.some(args => args[1] === 'rm')).toBe(false)
  }
})

it('中断拉取未确认退出、daemon 改变或查询失败都不删除', () => {
  for (const problem of ['producer', 'daemon', 'query']) {
    const { cache, state, calls, record } = fixture()
    cache.reserve()
    state.present = true
    cache.acquired()
    if (problem === 'daemon')
      state.daemon = 'other-daemon'
    if (problem === 'query')
      state.queryFailed = true
    expect(cache.release(problem !== 'producer')).toBe(false)
    expect(record().state).toBe('uncertain')
    expect(calls.some(args => args[1] === 'rm')).toBe(false)
  }
})

it.each(['identity', 'bytes', 'bom'])('同 UUID 台账被改写也不取得删除权或覆盖未知台账：%s', (mode) => {
  const { cache, state, calls, directory } = fixture()
  cache.reserve()
  state.present = true
  cache.acquired()
  const path = join(directory, 'linux-browser-image.json')
  const original = readFileSync(path, 'utf8')
  const changed = mode === 'identity' ? original.replace('daemon-one', 'other-daemon') : mode === 'bom' ? `\uFEFF${original}` : `${original} `
  writeFileSync(path, changed)
  expect(cache.release(true)).toBe(false)
  expect(calls.some(args => args[1] === 'rm')).toBe(false)
  expect(readFileSync(path, 'utf8')).toBe(changed)
})

it('固定 digest 的同名 tag 不被误判为其他项目的共享引用', () => {
  const { cache, state, calls, record } = fixture()
  cache.reserve()
  state.present = true
  state.ownAlias = true
  cache.acquired()
  expect(cache.release(true)).toBe(true)
  expect(record().state).toBe('released')
  expect(calls.some(args => args[1] === 'rm')).toBe(true)
})

it('拉取后及借用时仍预留 5 GiB；不能用压缩 inspect 字节降低预算', () => {
  for (const existing of [false, true]) {
    const { cache, state } = fixture(existing)
    cache.reserve()
    state.present = true
    expect(cache.acquired()).toBe(5 * GIB)
  }
  const { cache, state } = fixture()
  cache.reserve()
  state.present = true
  state.logicalSize = '6GB'
  expect(() => cache.acquired()).toThrow()
})

describe('升级 Playwright 之后，原来那份镜像的台账', () => {
  const OLD_IMAGE = `mcr.microsoft.com/playwright@sha256:${'b'.repeat(64)}`

  /** 一轮运行的台账：引用换成 ref，状态换成 state */
  function runs(ref: string, state: string): string {
    const { cache, directory } = fixture(true)
    cache.reserve()
    const root = mkdtempSync(join(tmpdir(), 'nerve-linux-runs-'))
    roots.push(root)
    mkdirSync(join(root, 'run-one'))
    const record = JSON.parse(readFileSync(join(directory, 'linux-browser-image.json'), 'utf8')) as Record<string, unknown>
    writeFileSync(join(root, 'run-one', 'linux-browser-image.json'), JSON.stringify({ ...record, ref, state }))
    return root
  }

  it.each(['borrowed', 'released'])('已经了结的（%s）不挡新的一轮', (state) => {
    expect(() => assertNoOutstandingImageCache(runs(OLD_IMAGE, state))).not.toThrow()
  })

  it.each(['intent', 'acquired', 'uncertain'])('没有了结的（%s）照样要先处理', (state) => {
    expect(() => assertNoOutstandingImageCache(runs(OLD_IMAGE, state))).toThrow('image-cache-requires-reconciliation')
  })

  it.each([`example.com/playwright@sha256:${'b'.repeat(64)}`, 'mcr.microsoft.com/playwright:v1.64.1-noble'])('不是按摘要钉住的 Playwright 镜像：拒绝（%s）', (ref) => {
    expect(() => assertNoOutstandingImageCache(runs(ref, 'released'))).toThrow()
  })
})
