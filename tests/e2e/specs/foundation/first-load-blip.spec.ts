// 首次打开时网络闪断（M6-P3 S9）。WebKit 有个缺陷（bug 270357，docs/upstream/UR-054-webkit-failed-modulepreload-stuck.md）：预加载
// （<link rel="modulepreload">）失败的模块，之后在同一个标签页里一直拿失败的结果用，不再请求。平台页与编辑器页因此整页空白，刷新也没用。
// 产品的构建不产生预加载（apps/web/vite.config.ts，ADR-008）；这里经中继真的掐断连接，核对恢复之后都能打开。
// 上下文自己建、不挂路由：挂了路由就不用浏览器缓存，这个缺陷出不来（macOS 的 WebKit 夹具为隔离 OPFS 挂了路由，support/webkit-storage.ts）。
// 只在测试构建上跑：中继只转发本机 HTTP，另要读构建清单。标签 @test-build
import type { Page } from '@playwright/test'
import type { BlipRelay } from '../../support/blip-relay.ts'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { startBlipRelay } from '../../support/blip-relay.ts'
import { createDocument, createUser } from '../../support/database.ts'
import { test as base, expect } from '../../support/fixtures.ts'
import { loginThroughApi } from '../../support/session.ts'
import { EDITOR_TEST_TIMEOUT, waitForEditorAccess } from '../../support/sheet.ts'

const MANIFEST = fileURLToPath(new URL('../../../../apps/web/dist-e2e/.vite/manifest.json', import.meta.url))

/** 平台页在后台检查本机草稿的模块（apps/web/src/shared/lib/draft-maintenance.ts 按需加载它，它再按需加载读草稿要的那些） */
const MAINTENANCE = 'src/shared/local-drafts/browser-maintenance.ts'

interface Chunk {
  readonly file: string
  readonly imports?: readonly string[]
  readonly dynamicImports?: readonly string[]
}

/** 从这几个模块出发静态引用到的脚本的路径 */
function reached(manifest: Readonly<Record<string, Chunk>>, from: readonly string[]): ReadonlySet<string> {
  const keys = new Set<string>()
  const pending = [...from]
  for (let key = pending.pop(); key !== undefined; key = pending.pop()) {
    const chunk = manifest[key]
    if (chunk === undefined)
      throw new Error(`构建清单里没有 ${key}`)
    if (keys.has(key))
      continue
    keys.add(key)
    pending.push(...(chunk.imports ?? []))
  }
  return new Set([...keys].map(key => `/${manifest[key]?.file}`))
}

async function readManifest(): Promise<Readonly<Record<string, Chunk>>> {
  return JSON.parse(await readFile(MANIFEST, 'utf8')) as Record<string, Chunk>
}

/** 一个页面的入口脚本的路径 */
async function entryScript(page: 'editor.html' | 'index.html'): Promise<string> {
  const entry = (await readManifest())[page]
  if (entry === undefined)
    throw new Error(`构建清单里没有 ${page}`)
  return `/${entry.file}`
}

/** 浏览器自己报了失败的请求的路径，随到随加。中继掐断之前就记下路径，只凭它分不清浏览器重试之后有没有加载成 */
function failedPaths(page: Page): readonly string[] {
  const failed: string[] = []
  page.on('requestfailed', request => failed.push(new URL(request.url()).pathname))
  return failed
}

/** 平台页的后台检查按需加载、编辑器页一开始也要的那些脚本；检查自己与平台页先加载的不算（它们失败时平台页另有处理） */
async function sharedBackgroundScripts(): Promise<ReadonlySet<string>> {
  const manifest = await readManifest()
  const first = reached(manifest, ['index.html', MAINTENANCE])
  const editor = reached(manifest, ['editor.html'])
  const later = reached(manifest, manifest[MAINTENANCE]?.dynamicImports ?? [])
  return new Set([...later].filter(path => editor.has(path) && !first.has(path)))
}

const isAsset = (path: string): boolean => path.startsWith('/assets/')

const test = base.extend<{ relay: BlipRelay, plainPage: Page }>({
  relay: async ({}, provide) => {
    const relay = await startBlipRelay()
    await provide(relay)
    await relay.close()
  },
  /** 经中继访问的一页：不挂路由，照样收集 CSP 违规与页面错误 */
  plainPage: async ({ browser, relay, cspViolations, pageErrors }, provide, testInfo) => {
    const { locale, timezoneId } = testInfo.project.use
    const context = await browser.newContext({ baseURL: relay.origin, locale, timezoneId })
    await cspViolations.watch(context)
    pageErrors.watch(context)
    await provide(await context.newPage())
    await context.close()
  },
})

test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

test.describe('首次打开时网络闪断，恢复之后能打开', { tag: '@test-build' }, () => {
  test('平台页在后台加载脚本时闪断：恢复之后点列表里的文档，照常打开', async ({ plainPage: page, relay }) => {
    const user = await createUser('first-load-blip')
    await createDocument(user, '闪断之后打开的表')
    await loginThroughApi(page, user)
    const shared = await sharedBackgroundScripts()
    // 等浏览器自己报出失败再恢复：WebKit 断线后会重试几次，恢复得早就有一次成功，造不出这个情形
    const failed = failedPaths(page)
    relay.blip(path => shared.has(path))
    await page.goto('/')
    // 要走完会话确认与后台检查的前两段，再等浏览器自己重试到失败：机器慢时不止默认的 5 秒
    await expect.poll(() => failed.filter(path => shared.has(path)), { message: '平台页的后台检查没有加载编辑器页也要的脚本，这条用例的前提不在了', timeout: 30_000 }).not.toHaveLength(0)
    const link = page.getByRole('list', { name: '文档列表' }).getByRole('link', { name: '闪断之后打开的表' })
    await expect(link).toBeVisible()
    relay.recover()
    await link.click()
    await waitForEditorAccess(page, 'read')
  })

  test('直接打开文档时闪断、脚本都没加载成：恢复之后刷新，照常打开', async ({ plainPage: page, relay }) => {
    const user = await createUser('first-load-blip')
    const documentId = await createDocument(user, '直接打开的表')
    await loginThroughApi(page, user)
    const [entry, failed] = [await entryScript('editor.html'), failedPaths(page)]
    relay.blip(isAsset)
    await page.goto(`/documents/${documentId}`)
    // 入口脚本真的没有加载成才算数：只断了样式的，刷新之后照样打得开，说明不了什么
    expect(relay.dropped()).toContain(entry)
    await expect.poll(() => failed, { timeout: 30_000 }).toContain(entry)
    relay.recover()
    await page.reload()
    await waitForEditorAccess(page, 'read')
  })

  test('打开平台页时闪断、脚本都没加载成：恢复之后刷新，照常显示', async ({ plainPage: page, relay }) => {
    await loginThroughApi(page, await createUser('first-load-blip'))
    const [entry, failed] = [await entryScript('index.html'), failedPaths(page)]
    relay.blip(isAsset)
    await page.goto('/')
    expect(relay.dropped()).toContain(entry)
    await expect.poll(() => failed, { timeout: 30_000 }).toContain(entry)
    relay.recover()
    await page.reload()
    await expect(page.getByRole('button', { name: '新建表格', exact: true })).toBeVisible()
  })
})
