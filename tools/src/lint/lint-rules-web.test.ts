// lint 规则的自测（平台页面）：前端的模块边界与入口、按需加载与平台页面的首屏、Radix 的弹窗原语、人名的拼法、读屏用的状态区。
// 共用的准备与时限见 lint-harness.test-support.ts
import { readdirSync, readFileSync } from 'node:fs'
import { join, posix } from 'node:path'
import { describe, expect, it } from 'vitest'
import { REPO_ROOT } from '../shared/repo.ts'
import {
  LINT_TIMEOUT,
  PLATFORM_ENTRY,
  prepareLint,
  PROBE,
  PROBE_FILES,
  RADIX_DIALOG_MESSAGE,
  restrictedSyntaxSelectors,
  severity,
  WEB_FEATURE_FILE,
  WEB_FILE,
  WEB_SHARED_FILE,
  WEB_TEST_FILE,
  WEB_TEST_SUPPORT,
} from './lint-harness.test-support.ts'

const { lint, rulesFor, lintAtProbe, configFor } = prepareLint({ warmUp: [WEB_FILE], probes: true })

const ROUTES_FILE = 'apps/web/src/app/routes.ts'
const dynamicImport = (path: string): string => `export async function pages() {\n  return import('${path}')\n}\n`

describe('US-M1-11 lint 规则的自测：平台页面的模块边界与入口', () => {
  it('跨越模块边界的引用会失败（平台代码引用仓库工具）', async () => {
    const code = 'import { stripAiTrailers } from \'../../../../tools/src/git/strip-ai-trailers.ts\'\nexport const f = stripAiTrailers\n'
    expect(await rulesFor(code, WEB_FILE)).toContain('boundaries/dependencies')
  })

  it('平台页面的入口不能引用编辑器', async () => {
    const report = await lint(`import { probe } from '../../editor/${PROBE}/editor-part.ts'\nexport const p = probe\n`, PLATFORM_ENTRY)
    expect(report.rules).toContain('boundaries/dependencies')
    expect(report.messages.join('\n')).toContain('平台页面的入口不得引用编辑器')
  })

  it('应用的入口只写副作用导入，第一个是 zod-jitless（ADR-008，审查 B1）', async () => {
    const valid = 'import \'../../shared/lib/zod-jitless.ts\'\nimport \'../../app/styles.css\'\nimport \'./mount.tsx\'\n'
    expect(await rulesFor(valid, PLATFORM_ENTRY)).toEqual([])
    const wrongOrder = 'import \'../../app/styles.css\'\nimport \'../../shared/lib/zod-jitless.ts\'\nimport \'./mount.tsx\'\n'
    const reordered = await lint(wrongOrder, PLATFORM_ENTRY)
    expect(reordered.rules).toContain('no-restricted-syntax')
    expect(reordered.messages.join('\n')).toContain('第一个导入 shared/lib/zod-jitless.ts')
    const withCode = 'import \'../../shared/lib/zod-jitless.ts\'\nimport { createAppRuntime } from \'../../app/runtime.ts\'\n\ncreateAppRuntime()\n'
    const mixed = await lint(withCode, PLATFORM_ENTRY)
    expect(mixed.rules.filter(rule => rule === 'no-restricted-syntax')).toHaveLength(2)
    expect(mixed.messages.join('\n')).toContain('只写副作用导入')
  })

  it('写成 main.ts 的入口同样受约束；CSP 阳性对照与页面自检的入口页除外（复验 R7；M3-P2 复核 B4）', async () => {
    const config = await configFor('apps/web/src/entries/editor/main.ts')
    const syntax = config.rules?.['no-restricted-syntax']
    expect(JSON.stringify(syntax)).toContain('zod-jitless')
    const probe = await configFor('apps/web/src/entries/csp-probe/main.ts')
    expect(JSON.stringify(probe.rules?.['no-restricted-syntax'])).not.toContain('zod-jitless')
    const selftest = await configFor('apps/web/src/entries/selftest/main.ts')
    expect(JSON.stringify(selftest.rules?.['no-restricted-syntax'])).not.toContain('zod-jitless')
  })

  it('每个页面（apps/web/*.html）引用的入口脚本都受入口规则约束：CSP 阳性对照除外，页面自检的入口页改受"自给自足"的规则约束；入口换了名字或写法也不会漏掉（复验 S7；M3-P2 复核 B4）', async () => {
    const pages = readdirSync(join(REPO_ROOT, 'apps/web')).filter(name => name.endsWith('.html'))
    expect(pages).toContain('index.html')
    for (const page of pages) {
      const html = readFileSync(join(REPO_ROOT, 'apps/web', page), 'utf8')
      const scripts = [...html.matchAll(/<script[^>]*\ssrc="\/([^"]+)"/g)].map(match => `apps/web/${match[1] ?? ''}`)
      expect(scripts, page).not.toEqual([])
      for (const script of scripts) {
        const config = await configFor(script)
        const syntax = JSON.stringify(config.rules?.['no-restricted-syntax'])
        if (page === 'csp-probe.html') {
          expect(syntax, script).not.toContain('zod-jitless')
        }
        else if (page === 'selftest.html') {
          expect(syntax, script).not.toContain('zod-jitless')
          expect(JSON.stringify(config.rules?.['ts/no-restricted-imports']), script).toContain('selftest-report')
        }
        else {
          expect(syntax, script).toContain('zod-jitless')
        }
      }
    }
  })

  it('页面自检的入口页（只在测试构建里）只许引用自己目录里的文件与结果的格式：平台页面与编辑器页共用的模块（contracts、shared、zod-jitless）一概不许（M3-P2 复核 B4）', async () => {
    const signIn = 'apps/web/src/entries/selftest/sign-in.ts'
    expect(await rulesFor('import \'./sign-in.ts\'\n', 'apps/web/src/entries/selftest/main.ts')).toEqual([])
    expect(await rulesFor('import { NEXT_PARAM } from \'../../editor/testing/selftest-report.ts\'\n\nexport const next = NEXT_PARAM\n', signIn)).toEqual([])
    for (const code of [
      'import { documentPagePath } from \'@nerve-office/contracts\'\n\nexport const path = documentPagePath\n',
      'import { apiRequest } from \'../../shared/api/index.ts\'\n\nexport const request = apiRequest\n',
      'import \'../../shared/lib/zod-jitless.ts\'\n',
    ]) {
      const report = await lint(code, signIn)
      expect(report.rules, code).toContain('ts/no-restricted-imports')
      expect(report.messages.join('\n'), code).toContain('页面自检的入口页只引用自己目录里的文件与结果的格式')
    }
  })

  it('页面自检的入口页里动态 import() 一律报错（复验 C3：受限导入只看声明，复验者动态引入 shared/api 时 lint 放行、入口块照样与生产的不同）：共用的模块、自己目录里的文件、结果的格式都算；在 web 的整组限制之上只加了这一条', async () => {
    const signIn = 'apps/web/src/entries/selftest/sign-in.ts'
    const load = (source: string): string => `export async function load(): Promise<unknown> {\n  return import('${source}')\n}\n`
    for (const source of ['../../shared/api/index.ts', '@nerve-office/contracts', '../../shared/lib/zod-jitless.ts', './helper.ts', '../../editor/testing/selftest-report.ts']) {
      const report = await lint(load(source), signIn)
      expect(report.rules, source).toContain('no-restricted-syntax')
      expect(report.messages.join('\n'), source).toContain('页面自检的入口页不用动态 import()')
    }
    // web 的整组限制：编辑器页的文件只有这一组（平台页面的文件另加了本机发件箱那一条，M4-P1）
    const webSyntax = restrictedSyntaxSelectors(await configFor('apps/web/src/features/sheet-editor/sheet-editor-page.ts'))
    for (const entry of [signIn, 'apps/web/src/entries/selftest/main.ts'])
      expect(restrictedSyntaxSelectors(await configFor(entry)), entry).toEqual([...webSyntax, 'ImportExpression'])
  })

  it('不能借"无主"文件中转绕过边界', async () => {
    expect(await rulesFor(`import { probe } from '../../${PROBE}.ts'\nexport const p = probe\n`, PLATFORM_ENTRY)).toContain('boundaries/no-unknown-dependencies')
    const config = await configFor('apps/web/src/stray.ts')
    expect(severity(config.rules?.['boundaries/no-unknown-files'])).toBe(2)
  })

  it('跨元素只能引用公开入口', async () => {
    expect(await rulesFor('import { errorResponseSchema } from \'../../../../packages/contracts/src/errors/error-response.ts\'\nexport const s = errorResponseSchema\n', WEB_FILE)).toContain('boundaries/dependencies')
  })

  it('前端分层：共享层不能引用应用层；功能模块之间只经对方的公开入口（审查 B23）', async () => {
    expect(await rulesFor('import { createAppRuntime } from \'../../app/runtime.ts\'\nexport const f = createAppRuntime\n', WEB_SHARED_FILE)).toContain('boundaries/dependencies')
    expect(await rulesFor('import { fetchPersonalDocuments } from \'../documents/documents-api.ts\'\nexport const f = fetchPersonalDocuments\n', WEB_FEATURE_FILE)).toContain('boundaries/dependencies')
    expect(await rulesFor('import { DocumentListPage } from \'../documents/index.ts\'\nexport const f = DocumentListPage\n', WEB_FEATURE_FILE)).not.toContain('boundaries/dependencies')
  })

  it('平台的应用层、其他入口与其他功能不能引用编辑器页；编辑器页自己内部的引用不受影响', async () => {
    const importPart = (path: string): string => `import { probe } from '${path}'\n\nexport const p = probe\n`
    const part = `${PROBE}-part.ts`
    for (const [file, path] of [[WEB_FILE, `../features/sheet-editor/${part}`], [WEB_FEATURE_FILE, `../sheet-editor/${part}`], ['apps/web/src/entries/platform/mount.tsx', `../../features/sheet-editor/${part}`]] as const) {
      const report = await lint(importPart(path), file)
      expect(report.rules, file).toContain('boundaries/dependencies')
      expect(report.messages.join('\n'), file).toContain('只由编辑器页的入口引用')
    }
    expect((await lintAtProbe(importPart(`./${part}`), PROBE_FILES.sheetEditor)).rules).not.toContain('boundaries/dependencies')
    // 编辑器页的入口不受这条限制（它照常只能经公开入口引用编辑器页）
    const fromEntry = await lintAtProbe(importPart(`../../features/sheet-editor/${part}`), PROBE_FILES.editorEntry)
    expect(fromEntry.messages.join('\n')).not.toContain('只由编辑器页的入口引用')
  })
}, LINT_TIMEOUT)

describe('US-M1-11 lint 规则的自测：按需加载的页面不进平台页面的首屏', () => {
  it('退出与维护能力只从指定入口引入，普通平台不能静态引用', async () => {
    expect(await rulesFor(dynamicImport('../features/local-data/index.ts'), ROUTES_FILE)).not.toContain('boundaries/dependencies')
    expect(await rulesFor(dynamicImport('../features/local-data/notice.ts'), 'apps/web/src/app/local-data-notice.tsx')).not.toContain('boundaries/dependencies')
    expect(await rulesFor('import { LocalDataNotice } from \'../local-data/notice.ts\'\nexport const notice = LocalDataNotice\n', 'apps/web/src/features/document-editor/start.tsx')).not.toContain('boundaries/dependencies')
    for (const [code, file] of [
      ['import { LogoutPage } from \'../features/local-data/index.ts\'\nexport const page = LogoutPage\n', ROUTES_FILE],
      [dynamicImport('../features/local-data/logout-page.tsx'), ROUTES_FILE],
      [dynamicImport('../features/local-data/index.ts'), WEB_FILE],
      [dynamicImport('../local-data/index.ts'), WEB_FEATURE_FILE],
      [dynamicImport('../local-data/index.ts'), 'apps/web/src/features/document-editor/start.tsx'],
    ] as const)
      expect(await rulesFor(code, file)).toContain('boundaries/dependencies')
  }, LINT_TIMEOUT)

  it('本机草稿页只有路由动态公开入口；内部可用共享能力和确认框，普通平台仍受限', async () => {
    expect(await rulesFor(dynamicImport('../features/local-drafts/index.ts'), ROUTES_FILE)).not.toContain('boundaries/dependencies')
    for (const [code, file] of [
      ['import { LocalDraftsPage } from \'../features/local-drafts/index.ts\'\nexport const page = LocalDraftsPage\n', ROUTES_FILE],
      [dynamicImport('../features/local-drafts/local-drafts-page.tsx'), ROUTES_FILE],
      [dynamicImport('../features/local-drafts/index.ts'), WEB_FILE],
      [dynamicImport('../local-drafts/index.ts'), WEB_FEATURE_FILE],
    ] as const) {
      expect(await rulesFor(code, file), `${file}: ${code}`).toContain('boundaries/dependencies')
    }
    const page = 'apps/web/src/features/local-drafts/local-drafts-page.tsx'
    for (const code of [
      'import { createDraftCatalog } from \'../../shared/local-drafts/draft-catalog.ts\'\nexport const create = createDraftCatalog\n',
      'import { storagePersisted } from \'../../shared/outbox/storage-status.ts\'\nexport const read = storagePersisted\n',
      'import { ConfirmDialog } from \'../confirmation/index.ts\'\nexport const dialog = ConfirmDialog\n',
    ]) {
      const report = await rulesFor(code, page)
      expect(report).not.toContain('boundaries/dependencies')
      expect(report).not.toContain('ts/no-restricted-imports')
      expect(await rulesFor(code, 'apps/web/src/features/spaces/space-page.tsx')).toEqual(expect.arrayContaining([expect.stringMatching(/boundaries\/dependencies|ts\/no-restricted-imports/)]))
    }
  }, LINT_TIMEOUT)

  it('历史列表只由路由动态引入，预览入口不能经平台或其他功能转入', async () => {
    expect(await rulesFor(dynamicImport('../features/document-history/index.ts'), ROUTES_FILE)).not.toContain('boundaries/dependencies')
    expect(await rulesFor('import { startHistoryPreview } from \'../../features/history-preview/index.ts\'\nexport const start = startHistoryPreview\n', 'apps/web/src/entries/history-preview/mount.tsx')).not.toContain('boundaries/dependencies')
    for (const [code, file] of [
      ['import { HistoryPage } from \'../features/document-history/index.ts\'\nexport const page = HistoryPage\n', ROUTES_FILE],
      [dynamicImport('../features/document-history/index.ts'), WEB_FILE],
      [dynamicImport('../features/history-preview/index.ts'), ROUTES_FILE],
      [dynamicImport('../history-preview/index.ts'), WEB_FEATURE_FILE],
      [dynamicImport('../../features/history-preview/index.ts'), PLATFORM_ENTRY],
    ] as const)
      expect(await rulesFor(code, file), `${file}: ${code}`).toContain('boundaries/dependencies')
  }, LINT_TIMEOUT)

  describe('管理界面按需加载（M2-P1 审查 B2）', () => {
    it('只有路由表能动态 import() 它的公开入口；静态引用、类型引用、再导出、别处的动态引用都不行', async () => {
      expect(await rulesFor(dynamicImport('../features/admin/index.ts'), ROUTES_FILE)).not.toContain('boundaries/dependencies')
      const violations: [string, string][] = [
        // 路由表：静态引用、动态引用内部文件
        [`import { AdminLayout } from '../features/admin/index.ts'\n\nexport const layout = AdminLayout\n`, ROUTES_FILE],
        [dynamicImport('../features/admin/users-page.tsx'), ROUTES_FILE],
        // 应用层的其他文件、功能模块、入口
        [dynamicImport('../features/admin/index.ts'), WEB_FILE],
        [`import type { AdminLayout } from '../admin/index.ts'\n\nexport type Layout = typeof AdminLayout\n`, WEB_FEATURE_FILE],
        [`export { AdminLayout } from '../../features/admin/index.ts'\n`, PLATFORM_ENTRY],
      ]
      for (const [code, file] of violations) {
        const report = await lint(code, file)
        expect(report.rules, `${file}：${code}`).toContain('boundaries/dependencies')
        expect(report.messages.join('\n'), file).toContain('管理界面（features/admin）按需加载')
      }
      // 管理界面自己内部的引用不受影响
      expect(await rulesFor('import { ADMIN_QUERY_KEY } from \'./admin-api.ts\'\n\nexport const key = ADMIN_QUERY_KEY\n', 'apps/web/src/features/admin/users-page.tsx')).not.toContain('boundaries/dependencies')
    })

    it('弹窗不经 shared 的任何文件转出：Radix Dialog 会随桶文件进首屏（复验 N2）。按解析之后的路径判断，中转与换写法都拦得住（复验 X6）', async () => {
      const BARREL = 'apps/web/src/shared/ui/index.ts'
      const relayed: [string, string][] = [
        [`export { Dialog } from './dialog.tsx'\n`, BARREL],
        [`export * from './dialog.tsx'\n`, BARREL],
        [`export { Dialog } from '../ui/dialog.tsx'\n`, BARREL],
        [`export { Dialog } from './dialog.js'\n`, BARREL],
        [`export { Dialog } from './dialog'\n`, BARREL],
        [`export type { DialogContent } from './dialog.tsx'\n`, BARREL],
        // shared 里别的文件中转
        [`export { Dialog } from '../ui/dialog.tsx'\n`, WEB_SHARED_FILE],
      ]
      for (const [code, file] of relayed) {
        const report = await lint(code, file)
        expect(report.rules, `${file}：${code}`).toContain('import-x/no-restricted-paths')
        expect(report.messages.join('\n'), code).toContain('弹窗（shared/ui/dialog.tsx，Radix Dialog）不经 shared 的其他文件转出')
      }
      expect(await rulesFor(`export { Button } from './button.tsx'\n`, BARREL)).not.toContain('import-x/no-restricted-paths')
    })

    it('shared 的其他文件直接从 radix-ui 引入弹窗原语同样拦下；别的原语与弹窗自己的文件不受影响；用到弹窗的功能模块直接引用它', async () => {
      const BARREL = 'apps/web/src/shared/ui/index.ts'
      const radixDialog = 'import { Dialog } from \'radix-ui\'\n\nexport const Root = Dialog.Root\n'
      expect((await lint(radixDialog, WEB_SHARED_FILE)).messages.join('\n')).toContain('弹窗类的 Radix 原语（Dialog、AlertDialog）只在 shared/ui/dialog.tsx 里引入')
      expect((await lint(`export { AlertDialog } from 'radix-ui'\n`, BARREL)).messages.join('\n')).toContain('弹窗类的 Radix 原语')
      expect((await lint('import { Label } from \'radix-ui\'\n\nexport const Root = Label.Root\n', 'apps/web/src/shared/ui/label.tsx')).messages.join('\n')).not.toContain('弹窗类的 Radix 原语')
      expect((await lint(radixDialog, 'apps/web/src/shared/ui/dialog.tsx')).messages.join('\n')).not.toContain('弹窗类的 Radix 原语')
      // 用到弹窗的功能模块（确认的弹窗、按需加载的管理界面）直接引用它
      expect(await rulesFor('import { DialogContent } from \'../../shared/ui/dialog.tsx\'\n\nexport const content = DialogContent\n', 'apps/web/src/features/confirmation/confirm-dialog.tsx')).not.toContain('import-x/no-restricted-paths')
    })
  })

  describe('成员页按需加载；确认的弹窗只由按需加载的功能引用（M2-P2 设计 §3.10）', () => {
    const importConfirm = (path: string): string => `import { ConfirmDialog } from '${path}'\n\nexport const dialog = ConfirmDialog\n`

    it('成员页：只有路由表能动态 import() 它的公开入口', async () => {
      expect(await rulesFor(dynamicImport('../features/members/index.ts'), ROUTES_FILE)).not.toContain('boundaries/dependencies')
      const members: [string, string][] = [
        // 路由表：静态引用、动态引用内部文件
        [`import { MembersPage } from '../features/members/index.ts'\n\nexport const page = MembersPage\n`, ROUTES_FILE],
        [dynamicImport('../features/members/members-page.tsx'), ROUTES_FILE],
        // 应用层的其他文件、功能模块、入口的再导出
        [dynamicImport('../features/members/index.ts'), WEB_FILE],
        [`import type { MembersPage } from '../members/index.ts'\n\nexport type Page = typeof MembersPage\n`, WEB_FEATURE_FILE],
        [`export { MembersPage } from '../../features/members/index.ts'\n`, PLATFORM_ENTRY],
      ]
      for (const [code, file] of members) {
        const report = await lint(code, file)
        expect(report.rules, `${file}：${code}`).toContain('boundaries/dependencies')
        expect(report.messages.join('\n'), file).toContain('成员页（features/members）按需加载')
      }
    })

    it('确认的弹窗：按需加载的功能照常引用，首屏的功能、应用层与入口不行；它自己内部的引用不受限（M2-P2 审查 B8）', async () => {
      for (const file of ['apps/web/src/features/admin/users-page.tsx', 'apps/web/src/features/members/members-page.tsx'])
        expect(await rulesFor(importConfirm('../confirmation/index.ts'), file), file).not.toContain('boundaries/dependencies')
      const confirmation: [string, string][] = [
        [importConfirm('../confirmation/index.ts'), WEB_FEATURE_FILE],
        [importConfirm('../confirmation/index.ts'), 'apps/web/src/features/spaces/space-page.tsx'],
        [importConfirm('../features/confirmation/index.ts'), WEB_FILE],
        [importConfirm('../../features/confirmation/index.ts'), PLATFORM_ENTRY],
      ]
      for (const [code, file] of confirmation) {
        const report = await lint(code, file)
        expect(report.rules, `${file}：${code}`).toContain('boundaries/dependencies')
        expect(report.messages.join('\n'), file).toContain('确认的弹窗（features/confirmation，带 Radix Dialog）只由按需加载的功能')
      }
      expect(await rulesFor('export { ConfirmDialog } from \'./confirm-dialog.tsx\'\n', 'apps/web/src/features/confirmation/index.ts')).not.toContain('boundaries/dependencies')
    })
  })

  describe('回收站页与搜索结果页按需加载（M2-P4 设计 §3.7）：只有路由表能动态 import() 它们的公开入口', () => {
    const names: Readonly<Record<string, string>> = { trash: '回收站页（features/trash）按需加载', search: '搜索结果页（features/search）按需加载' }
    const pages: Readonly<Record<string, string>> = { trash: 'TrashPage', search: 'SearchPage' }

    it.each(['trash', 'search'])('%s', async (feature) => {
      const page = pages[feature] ?? ''
      expect(await rulesFor(dynamicImport(`../features/${feature}/index.ts`), ROUTES_FILE)).not.toContain('boundaries/dependencies')
      const lazyPages: [string, string][] = [
        // 路由表：静态引用、动态引用内部文件
        [`import { ${page} } from '../features/${feature}/index.ts'\n\nexport const page = ${page}\n`, ROUTES_FILE],
        [dynamicImport(`../features/${feature}/${feature}-page.tsx`), ROUTES_FILE],
        // 应用层的其他文件、功能模块、入口的再导出
        [dynamicImport(`../features/${feature}/index.ts`), WEB_FILE],
        [`import type { ${page} } from '../${feature}/index.ts'\n\nexport type Page = typeof ${page}\n`, WEB_FEATURE_FILE],
        [`export { ${page} } from '../../features/${feature}/index.ts'\n`, PLATFORM_ENTRY],
      ]
      for (const [code, file] of lazyPages) {
        const report = await lint(code, file)
        expect(report.rules, `${file}：${code}`).toContain('boundaries/dependencies')
        expect(report.messages.join('\n'), file).toContain(names[feature] ?? '')
      }
    })

    it('回收站页按需加载，所以它可以带确认的弹窗（永久删除要确认）；搜索结果页不带弹窗，引用了照样拦下', async () => {
      const importConfirm = (path: string): string => `import { ConfirmDialog } from '${path}'\n\nexport const dialog = ConfirmDialog\n`
      const importDialog = (path: string): string => `import { DialogContent } from '${path}'\n\nexport const content = DialogContent\n`
      expect(await rulesFor(importConfirm('../confirmation/index.ts'), 'apps/web/src/features/trash/trash-page.tsx')).not.toContain('boundaries/dependencies')
      expect(await rulesFor(importDialog('../../shared/ui/dialog.tsx'), 'apps/web/src/features/trash/trash-page.tsx')).not.toContain('boundaries/dependencies')
      const denied = await lint(importConfirm('../confirmation/index.ts'), 'apps/web/src/features/search/search-page.tsx')
      expect(denied.rules).toContain('boundaries/dependencies')
      expect(denied.messages.join('\n')).toContain('确认的弹窗（features/confirmation，带 Radix Dialog）只由按需加载的功能')
    })
  })

  describe('弹窗的文件（shared/ui/dialog.tsx）与按关键词选一项（features/colleagues）只由按需加载的功能引用（M2-P2 审查 B8）', () => {
    it('弹窗的文件', async () => {
      const importDialog = (path: string): string => `import { DialogContent } from '${path}'\n\nexport const content = DialogContent\n`
      for (const file of ['apps/web/src/features/admin/users-page.tsx', 'apps/web/src/features/members/members-page.tsx', 'apps/web/src/features/confirmation/confirm-dialog.tsx'])
        expect(await rulesFor(importDialog('../../shared/ui/dialog.tsx'), file), file).not.toContain('boundaries/dependencies')
      const dialog: [string, string][] = [
        // 首屏的功能（包括同样按需加载、却不带弹窗的同事选择）、应用层、入口
        [importDialog('../../shared/ui/dialog.tsx'), WEB_FEATURE_FILE],
        [importDialog('../../shared/ui/dialog.tsx'), 'apps/web/src/features/spaces/space-page.tsx'],
        [importDialog('../../shared/ui/dialog.tsx'), 'apps/web/src/features/colleagues/keyword-picker.tsx'],
        [importDialog('../shared/ui/dialog.tsx'), WEB_FILE],
        [`export type { DialogContent } from '../../shared/ui/dialog.tsx'\n`, PLATFORM_ENTRY],
      ]
      for (const [code, file] of dialog) {
        const report = await lint(code, file)
        expect(report.rules, `${file}：${code}`).toContain('boundaries/dependencies')
        expect(report.messages.join('\n'), file).toContain('弹窗（shared/ui/dialog.tsx，带 Radix Dialog）只由按需加载的功能')
      }
      // 共享层的其他组件照常引用
      expect(await rulesFor('import { Button } from \'../../shared/ui/index.ts\'\n\nexport const button = Button\n', 'apps/web/src/features/spaces/space-page.tsx')).not.toContain('boundaries/dependencies')
    })

    it('按关键词选一项', async () => {
      const importPicker = (path: string): string => `import { ColleaguePicker } from '${path}'\n\nexport const picker = ColleaguePicker\n`
      for (const file of ['apps/web/src/features/admin/transfer-page.tsx', 'apps/web/src/features/members/members-page.tsx'])
        expect(await rulesFor(importPicker('../colleagues/index.ts'), file), file).not.toContain('boundaries/dependencies')
      // 同事选择自己内部的引用不受限
      expect(await rulesFor(importPicker('./colleague-picker.tsx'), 'apps/web/src/features/colleagues/index.ts')).not.toContain('boundaries/dependencies')
      const colleagues: [string, string][] = [
        [importPicker('../colleagues/index.ts'), WEB_FEATURE_FILE],
        [importPicker('../colleagues/index.ts'), 'apps/web/src/features/spaces/space-page.tsx'],
        [importPicker('../colleagues/index.ts'), 'apps/web/src/features/confirmation/confirm-dialog.tsx'],
        [`import type { KeywordPickerTexts } from '../features/colleagues/index.ts'\n\nexport type Texts = KeywordPickerTexts\n`, WEB_FILE],
        [`export { ColleaguePicker } from '../../features/colleagues/index.ts'\n`, PLATFORM_ENTRY],
      ]
      for (const [code, file] of colleagues) {
        const report = await lint(code, file)
        expect(report.rules, `${file}：${code}`).toContain('boundaries/dependencies')
        expect(report.messages.join('\n'), file).toContain('按关键词选一项（features/colleagues）只由按需加载的功能')
      }
    })
  })

  describe('分享对话框与"与我共享"页（M2-P5 设计 §3.5）', () => {
    const SHARE_ENTRY = 'apps/web/src/features/documents/share-entry.tsx'
    const EDITOR_SHARE_ENTRY = 'apps/web/src/features/document-editor/share-entry.tsx'
    const importShare = (path: string): string => `import { ShareDialog } from '${path}'\n\nexport const dialog = ShareDialog\n`

    it('分享对话框：平台页面只有文档行操作的入口文件能动态 import() 它的公开入口；编辑器页的页头文件静态引用（另一个包）；别处一律不行', async () => {
      expect(await rulesFor(dynamicImport('../sharing/index.ts'), SHARE_ENTRY)).not.toContain('boundaries/dependencies')
      expect(await rulesFor(importShare('../sharing/index.ts'), EDITOR_SHARE_ENTRY)).not.toContain('boundaries/dependencies')
      const denied: [string, string][] = [
        // 平台页面的入口文件：静态引用（会进首屏）、动态引用内部文件
        [importShare('../sharing/index.ts'), SHARE_ENTRY],
        [`import type { ShareDialogProps } from '../sharing/index.ts'\n\nexport type Props = ShareDialogProps\n`, SHARE_ENTRY],
        [dynamicImport('../sharing/share-dialog.tsx'), SHARE_ENTRY],
        // 编辑器页的页头文件同样只经公开入口
        [importShare('../sharing/share-dialog.tsx'), EDITOR_SHARE_ENTRY],
        // 行操作、编辑器页头的其他文件、别的功能、应用层、入口
        [dynamicImport('../sharing/index.ts'), 'apps/web/src/features/documents/item-actions.tsx'],
        [dynamicImport('../sharing/index.ts'), 'apps/web/src/features/document-editor/editor-chrome.tsx'],
        [dynamicImport('../sharing/index.ts'), WEB_FEATURE_FILE],
        [dynamicImport('../features/sharing/index.ts'), ROUTES_FILE],
        [`export { ShareDialog } from '../../features/sharing/index.ts'\n`, PLATFORM_ENTRY],
      ]
      for (const [code, file] of denied) {
        const report = await lint(code, file)
        expect(report.rules, `${file}：${code}`).toContain('boundaries/dependencies')
        if (!code.includes('share-dialog.tsx'))
          expect(report.messages.join('\n'), file).toContain('分享对话框（features/sharing）只由入口所在的两个文件引用')
      }
    })

    it('分享对话框可以带弹窗、确认的弹窗与同事选择（三处白名单）', async () => {
      const imports = [
        'import { DialogContent } from \'../../shared/ui/dialog.tsx\'\n\nexport const content = DialogContent\n',
        'import { ConfirmDialog } from \'../confirmation/index.ts\'\n\nexport const dialog = ConfirmDialog\n',
        'import { ColleaguePicker } from \'../colleagues/index.ts\'\n\nexport const picker = ColleaguePicker\n',
      ]
      for (const code of imports)
        expect(await rulesFor(code, 'apps/web/src/features/sharing/share-dialog.tsx'), code).not.toContain('boundaries/dependencies')
      // "与我共享"页不带弹窗，引用了照样拦下
      expect(await rulesFor(imports[0] ?? '', 'apps/web/src/features/shared-with-me/shared-page.tsx')).toContain('boundaries/dependencies')
    })

    it('"与我共享"页：只有路由表能动态 import() 它的公开入口', async () => {
      expect(await rulesFor(dynamicImport('../features/shared-with-me/index.ts'), ROUTES_FILE)).not.toContain('boundaries/dependencies')
      const denied: [string, string][] = [
        [`import { SharedWithMePage } from '../features/shared-with-me/index.ts'\n\nexport const page = SharedWithMePage\n`, ROUTES_FILE],
        [dynamicImport('../features/shared-with-me/shared-page.tsx'), ROUTES_FILE],
        [dynamicImport('../features/shared-with-me/index.ts'), WEB_FILE],
        [`import type { SharedWithMePage } from '../shared-with-me/index.ts'\n\nexport type Page = typeof SharedWithMePage\n`, WEB_FEATURE_FILE],
        [`export { SharedWithMePage } from '../../features/shared-with-me/index.ts'\n`, PLATFORM_ENTRY],
      ]
      for (const [code, file] of denied) {
        const report = await lint(code, file)
        expect(report.rules, `${file}：${code}`).toContain('boundaries/dependencies')
        expect(report.messages.join('\n'), file).toContain('"与我共享"页（features/shared-with-me）按需加载')
      }
    })
  })

  describe('只给按需加载的页面与编辑器页用的文案（shared/i18n/zh-cn/<功能>.ts）只由对应的功能引用；测试不受限（M2-P6 复核第二批）', () => {
    const importTexts = (path: string, name: string): string => `import { ${name} } from '${path}'\n\nexport const texts = ${name}\n`
    const TEXTS_MESSAGE = /这份文案（shared\/i18n\/zh-cn\/[\w-]+\.ts）只由按需加载的 features\/[\w{},-]+ 引用/

    it('对应的功能照常引用', async () => {
      const allowed: [string, string][] = [
        [importTexts('../../shared/i18n/zh-cn/admin.ts', 'adminMessages'), 'apps/web/src/features/admin/users-page.tsx'],
        [importTexts('../../shared/i18n/zh-cn/members.ts', 'membersMessages'), 'apps/web/src/features/members/members-page.tsx'],
        [importTexts('../../shared/i18n/zh-cn/colleagues.ts', 'colleaguesMessages'), 'apps/web/src/features/colleagues/keyword-picker.tsx'],
        [importTexts('../../shared/i18n/zh-cn/trash.ts', 'trashMessages'), 'apps/web/src/features/trash/trash-page.tsx'],
        [importTexts('../../shared/i18n/zh-cn/search.ts', 'searchMessages'), 'apps/web/src/features/search/search-page.tsx'],
        [importTexts('../../shared/i18n/zh-cn/sharing.ts', 'sharingMessages'), 'apps/web/src/features/sharing/share-dialog.tsx'],
        [importTexts('../../shared/i18n/zh-cn/shared-with-me.ts', 'sharedWithMeMessages'), 'apps/web/src/features/shared-with-me/shared-page.tsx'],
        [importTexts('../../shared/i18n/zh-cn/editor.ts', 'editorMessages'), 'apps/web/src/features/document-editor/editor-chrome.tsx'],
        // 页头的骨架搬进会话层之后（M6-P1 S8c），表格编辑器里表格的插槽同样引用
        [importTexts('../../shared/i18n/zh-cn/editor.ts', 'editorMessages'), 'apps/web/src/features/sheet-editor/sheet-chrome.tsx'],
        // 编辑器页的文案也由共用编辑会话层引用（M6-P1 S6：恢复的提示）
        [importTexts('../../../shared/i18n/zh-cn/editor.ts', 'editorMessages'), 'apps/web/src/features/document-editor/recovery/recovery-notice.tsx'],
        // 文字文档编辑器的页头插槽（M6-P2 S4）
        [importTexts('../../shared/i18n/zh-cn/editor.ts', 'editorMessages'), 'apps/web/src/features/doc-editor/doc-chrome.tsx'],
      ]
      for (const [code, file] of allowed)
        expect(await rulesFor(code, file), `${file}：${code}`).not.toContain('boundaries/dependencies')
    })

    it('测试与测试辅助照常引用（不进产物）；首屏的文案照常由各处引用，拆出去的文件引用首屏的那份也照常', async () => {
      const allowed: [string, string][] = [
        [importTexts('../shared/i18n/zh-cn/admin.ts', 'adminMessages'), WEB_TEST_FILE],
        [importTexts('../shared/i18n/zh-cn/editor.ts', 'editorMessages'), WEB_TEST_SUPPORT],
        [importTexts('../../shared/i18n/index.ts', 'messages'), WEB_FEATURE_FILE],
        [importTexts('./messages.ts', 'messages'), 'apps/web/src/shared/i18n/zh-cn/admin.ts'],
      ]
      for (const [code, file] of allowed)
        expect(await rulesFor(code, file), `${file}：${code}`).not.toContain('boundaries/dependencies')
    })

    it('首屏的功能、别的按需加载的功能、应用层、入口、编辑器适配层引用都失败', async () => {
      const denied: [string, string][] = [
        [importTexts('../../shared/i18n/zh-cn/admin.ts', 'adminMessages'), 'apps/web/src/features/spaces/space-page.tsx'],
        [importTexts('../../shared/i18n/zh-cn/admin.ts', 'adminMessages'), 'apps/web/src/features/members/members-page.tsx'],
        [importTexts('../shared/i18n/zh-cn/members.ts', 'membersMessages'), WEB_FILE],
        [`export type { trashMessages } from '../../shared/i18n/zh-cn/trash.ts'\n`, PLATFORM_ENTRY],
        [importTexts('../../shared/i18n/zh-cn/editor.ts', 'editorMessages'), 'apps/web/src/features/documents/new-document-buttons.tsx'],
        [importTexts('../shared/i18n/zh-cn/editor.ts', 'editorMessages'), 'apps/web/src/editor/sheet-editor.ts'],
        // 分享对话框的文案：入口所在的文件（平台页面的首屏、编辑器页的页头）与"与我共享"页都不行
        [importTexts('../../shared/i18n/zh-cn/sharing.ts', 'sharingMessages'), 'apps/web/src/features/documents/share-entry.tsx'],
        [importTexts('../../shared/i18n/zh-cn/sharing.ts', 'sharingMessages'), 'apps/web/src/features/document-editor/share-entry.tsx'],
        [importTexts('../../shared/i18n/zh-cn/sharing.ts', 'sharingMessages'), 'apps/web/src/features/shared-with-me/shared-page.tsx'],
        [importTexts('../shared/i18n/zh-cn/shared-with-me.ts', 'sharedWithMeMessages'), WEB_FILE],
      ]
      for (const [code, file] of denied) {
        const report = await lint(code, file)
        expect(report.rules, `${file}：${code}`).toContain('boundaries/dependencies')
        expect(report.messages.join('\n'), file).toMatch(TEXTS_MESSAGE)
      }
    })

    it('共享层内部的引用模块边界不检查（同一个元素），改按解析之后的路径拦下：shared/i18n/index.ts 的转出、别的共享文件的中转、弹窗的文件；共享层的测试辅助不受限', async () => {
      const insideShared: [string, string][] = [
        [`export { searchMessages } from './zh-cn/search.ts'\n`, 'apps/web/src/shared/i18n/index.ts'],
        [`export type { adminMessages } from './zh-cn/admin.ts'\n`, 'apps/web/src/shared/i18n/index.ts'],
        [`export { sharingMessages } from './zh-cn/sharing.ts'\n`, 'apps/web/src/shared/i18n/index.ts'],
        [importTexts('../i18n/zh-cn/shared-with-me.ts', 'sharedWithMeMessages'), 'apps/web/src/shared/ui/space-label.tsx'],
        [importTexts('../i18n/zh-cn/colleagues.ts', 'colleaguesMessages'), WEB_SHARED_FILE],
        [importTexts('./trash.ts', 'trashMessages'), 'apps/web/src/shared/i18n/zh-cn/messages.ts'],
        [importTexts('../i18n/zh-cn/members.ts', 'membersMessages'), 'apps/web/src/shared/ui/dialog.tsx'],
      ]
      for (const [code, file] of insideShared) {
        const report = await lint(code, file)
        expect(report.rules, `${file}：${code}`).toContain('import-x/no-restricted-paths')
        expect(report.messages.join('\n'), file).toMatch(TEXTS_MESSAGE)
      }
      expect(await rulesFor(importTexts('../i18n/zh-cn/admin.ts', 'adminMessages'), 'apps/web/src/shared/testing/people.test-support.ts')).not.toContain('import-x/no-restricted-paths')
    })

    it('只给平台页面用的请求层模块不经 shared/api/index.ts 转出（编辑器页也引用这个桶文件）；按路径引用照常', async () => {
      for (const code of [`export { createRequestIdLedger } from './request-ids.ts'\n`, `export type { RequestIdLedger } from './request-ids.ts'\n`, `export { writeFailureText } from './write-outcome.ts'\n`]) {
        const report = await lint(code, 'apps/web/src/shared/api/index.ts')
        expect(report.rules, code).toContain('import-x/no-restricted-paths')
        expect(report.messages.join('\n'), code).toContain('只给平台页面用，不经 shared/api/index.ts 转出')
      }
      expect(await rulesFor('import { createRequestIdLedger } from \'../shared/api/request-ids.ts\'\n\nexport const ledger = createRequestIdLedger\n', WEB_FILE)).not.toContain('import-x/no-restricted-paths')
    })
  })

  it('首屏的限制只管平台页面：编辑器页（它的入口与 sheet-editor）是另一个包，可以引用弹窗、确认的弹窗与同事选择（M2-P2 复验）', async () => {
    const imports = [
      'import { DialogContent } from \'../../shared/ui/dialog.tsx\'\n\nexport const content = DialogContent\n',
      'import { ConfirmDialog } from \'../confirmation/index.ts\'\n\nexport const dialog = ConfirmDialog\n',
      'import { ColleaguePicker } from \'../colleagues/index.ts\'\n\nexport const picker = ColleaguePicker\n',
    ]
    for (const code of imports)
      expect(await rulesFor(code, 'apps/web/src/features/sheet-editor/sheet-editor-page.ts'), code).not.toContain('boundaries/dependencies')
    expect((await lintAtProbe(imports[0] ?? '', PROBE_FILES.editorEntry)).rules).not.toContain('boundaries/dependencies')
  })
}, LINT_TIMEOUT)

describe('US-M1-11 lint 规则的自测：弹窗类的 Radix 原语只在 shared/ui/dialog.tsx 里引入（M2-P2 复验）', () => {
  it('命名导入、改名、命名空间导入、export *、动态导入与 @radix-ui/react-dialog 都拦下；其他原语照常', async () => {
    expect(await rulesFor('import { Dialog as DialogPrimitive } from \'radix-ui\'\n\nexport const root = DialogPrimitive.Root\n', 'apps/web/src/shared/ui/dialog.tsx')).not.toContain('no-restricted-syntax')
    // 其他原语照常按名字引入
    expect(await rulesFor('import { Slot } from \'radix-ui\'\n\nexport const slot = Slot\n', 'apps/web/src/features/spaces/space-page.tsx')).not.toContain('no-restricted-syntax')
    const codes = [
      'import { Dialog } from \'radix-ui\'\n\nexport const root = Dialog.Root\n',
      'import { AlertDialog as Alert } from \'radix-ui\'\n\nexport const root = Alert.Root\n',
      'import * as Radix from \'radix-ui\'\n\nexport const root = Radix.Slot\n',
      'export * from \'radix-ui\'\n',
      'export async function load() {\n  return import(\'radix-ui\')\n}\n',
      'import { Root } from \'@radix-ui/react-dialog\'\n\nexport const root = Root\n',
    ]
    for (const code of codes) {
      const report = await lint(code, 'apps/web/src/features/spaces/space-page.tsx')
      expect(report.rules, code).toContain('no-restricted-syntax')
      expect(report.messages.join('\n'), code).toContain(RADIX_DIALOG_MESSAGE)
    }
  })

  it('对 web 的每类文件都生效：功能、应用层、平台页面的入口、共享层、编辑器适配层与内部 API 各有自己的配置块，都带上这组限制', async () => {
    const code = 'import { Dialog } from \'radix-ui\'\n\nexport const root = Dialog.Root\n'
    for (const file of ['apps/web/src/features/spaces/space-page.tsx', WEB_FILE, PLATFORM_ENTRY, WEB_SHARED_FILE, 'apps/web/src/editor/index.ts', 'apps/web/src/editor/internal-api/registry.ts']) {
      const report = await lint(code, file)
      expect(report.rules, file).toContain('no-restricted-syntax')
      expect(report.messages.join('\n'), file).toContain(RADIX_DIALOG_MESSAGE)
    }
  })
}, LINT_TIMEOUT)

describe('US-M1-11 lint 规则的自测：流的读取器用完不调用 releaseLock()（DEF-167）', () => {
  const MESSAGE = '流的读取器用完不要调用 releaseLock()'
  /** 平台页面、入口、功能模块、共享层、弹窗的文件、编辑器适配层与内部 API 各有自己的配置块 */
  const FILES = [WEB_FILE, PLATFORM_ENTRY, WEB_FEATURE_FILE, WEB_SHARED_FILE, 'apps/web/src/shared/ui/dialog.tsx', 'apps/web/src/shared/outbox/draft-codec.ts', 'apps/web/src/editor/index.ts', 'apps/web/src/editor/internal-api/registry.ts']
  const using = (call: string): string => `export async function drain(stream: ReadableStream): Promise<void> {\n  const reader = stream.getReader()\n  const bodyReader = reader\n  await bodyReader.read()\n  ${call}\n}\n`

  it('名字以 reader 结尾的变量上调用都拦下，可选链也算；web 的每类文件都生效', async () => {
    for (const file of FILES) {
      for (const call of ['reader.releaseLock()', 'bodyReader.releaseLock()', 'reader?.releaseLock()']) {
        const report = await lint(using(call), file)
        expect(report.rules, `${file} ${call}`).toContain('no-restricted-syntax')
        expect(report.messages.join('\n'), `${file} ${call}`).toContain(MESSAGE)
      }
    }
  })

  it('取消读取照常；编辑会话的 releaseLock() 放的是另一种锁，照常', async () => {
    expect((await lint(using('await reader.cancel()'), WEB_SHARED_FILE)).messages.join('\n')).not.toContain(MESSAGE)
    expect((await lint('export function leave(editing: { releaseLock: () => void }): void {\n  editing.releaseLock()\n}\n', WEB_FEATURE_FILE)).messages.join('\n')).not.toContain(MESSAGE)
  })
}, LINT_TIMEOUT)

describe('US-M1-11 lint 规则的自测：人名经 PersonName 显示，显示名不和登录名、别的文字拼成一段（规范 §2.4，M2-P6 第 6 片复核 S5）', () => {
  const PERSON_NAME_MESSAGE = '人名经 PersonName（shared/ui）显示，纯文字里用 messages.people.text'
  /** 各种拼法：模板字符串、+、JSX 里和文字、字符串、登录名同在一个元素里（显示名在前在后都算） */
  const JOINED = [
    `export function label(user: { displayName: string, username: string }): string {\n  return \`\${user.displayName}（\${user.username}）\`\n}\n`,
    `export function label(displayName: string): string {\n  return \`用户 \${displayName}\`\n}\n`,
    'export function label(user: { displayName: string }): string {\n  return \'用户 \' + user.displayName\n}\n',
    'export function Name({ user }: { user: { displayName: string, username: string } }) {\n  return <span>{user.displayName}（{user.username}）</span>\n}\n',
    'export function Name({ user }: { user: { displayName: string } }) {\n  return <span>用户：{user.displayName}</span>\n}\n',
    'export function Name({ user }: { user: { displayName: string } }) {\n  return <span>{user.displayName}{\'（管理员）\'}</span>\n}\n',
    'export function Name({ displayName, username }: { displayName: string, username: string }) {\n  return <span>{username}{displayName}</span>\n}\n',
  ]

  it.each(['apps/web/src/features/spaces/space-page.tsx', 'apps/web/src/features/admin/users-page.tsx', WEB_FILE])('%s', async (file) => {
    for (const code of JOINED) {
      const report = await lint(code, file)
      expect(report.rules, code).toContain('no-restricted-syntax')
      expect(report.messages.join('\n'), code).toContain(PERSON_NAME_MESSAGE)
    }
  })

  it('入口、弹窗的文件与编辑器同样生效；显示名单独占一个元素（表格里"显示名"那一列、PersonName 自己）照常；测试不受限', async () => {
    const joined = JOINED[0] ?? ''
    for (const file of [PLATFORM_ENTRY, 'apps/web/src/shared/ui/dialog.tsx', 'apps/web/src/editor/sheet-editor.ts'])
      expect((await lint(joined, file)).messages.join('\n'), file).toContain(PERSON_NAME_MESSAGE)
    const alone = 'export function Cell({ user }: { user: { displayName: string } }) {\n  return <td><bdi>{user.displayName}</bdi></td>\n}\n'
    expect((await lint(alone, 'apps/web/src/features/admin/users-page.tsx')).messages.join('\n')).not.toContain(PERSON_NAME_MESSAGE)
    expect((await lint(joined, WEB_TEST_FILE)).messages.join('\n')).not.toContain(PERSON_NAME_MESSAGE)
  })

  it('外面套着不改变值的写法同样认得：可选链、??、条件表达式的一支、非空断言，两层套在一起也算（M2-P6 第 6 片复核第二批 S-2）', async () => {
    const wrapped = [
      `export function label(user?: { displayName: string, username: string }): string {\n  return \`\${user?.displayName}（\${user?.username}）\`\n}\n`,
      `export function label(user: { displayName: string | null }): string {\n  return \`用户 \${user.displayName ?? ''}\`\n}\n`,
      `export function label(user?: { displayName: string }): string {\n  return \`用户 \${user?.displayName ?? ''}\`\n}\n`,
      'export function label(user?: { displayName: string }): string {\n  return \'用户 \' + user?.displayName\n}\n',
      `export function label(me: boolean, user: { displayName: string }): string {\n  return \`\${me ? '我' : user.displayName}：\`\n}\n`,
      'export function Name({ user }: { user?: { displayName: string, username: string } }) {\n  return <span>{user?.displayName}（{user?.username}）</span>\n}\n',
      'export function Name({ user }: { user: { displayName: string | null, username: string } }) {\n  return <span>{user.displayName ?? \'\'}（{user.username}）</span>\n}\n',
      'export function Name({ user }: { user?: { displayName?: string } }) {\n  return <span>用户：{user?.displayName!}</span>\n}\n',
    ]
    for (const code of wrapped)
      expect((await lint(code, 'apps/web/src/features/admin/users-page.tsx')).messages.join('\n'), code).toContain(PERSON_NAME_MESSAGE)
  })

  it('值不是显示名本身的照常：条件表达式的条件、显示名的长度；套着可选链与 ?? 单独占一个元素也照常', async () => {
    const notJoined = [
      `export function label(user: { displayName: string }): string {\n  return \`显示名\${user.displayName ? '已填' : '未填'}\`\n}\n`,
      `export function label(user: { displayName: string }): string {\n  return \`\${user.displayName.length} 个字\`\n}\n`,
      'export function Cell({ user }: { user?: { displayName: string } }) {\n  return <td><bdi>{user?.displayName ?? \'\'}</bdi></td>\n}\n',
    ]
    for (const code of notJoined)
      expect((await lint(code, 'apps/web/src/features/admin/users-page.tsx')).messages.join('\n'), code).not.toContain(PERSON_NAME_MESSAGE)
  })
}, LINT_TIMEOUT)

describe('US-M1-11 lint 规则的自测：读屏用的状态区（role="status"）不能 display: none 或 invisible，空的时候用 StatusRegion（M2-P5 审查 B 的 M1）', () => {
  const LIVE_STATUS_MESSAGE = '读屏用的状态区（role="status"）要一直在无障碍树里'
  const FEATURE_FILE = 'apps/web/src/features/sharing/share-dialog.tsx'
  /**
   * 几种写法：字符串里的 hidden 与带变体前缀的、cn() 的参数里条件表达式的一支、模板字符串、hidden 属性、style、invisible 与 role={'status'}；
   * cn()、clsx() 的对象写法里键是标识符的 hidden、invisible（含简写），状态区自己带 aria-hidden（M2-P5 复验 G1）
   */
  const HIDING = [
    'export function Notice({ text }: { text: string }) {\n  return <p role="status" className="text-sm empty:hidden">{text}</p>\n}\n',
    'export function Notice({ text }: { text: string }) {\n  return <p role="status" className="hidden">{text}</p>\n}\n',
    'declare function cn(...parts: unknown[]): string\nexport function Notice({ text }: { text?: string }) {\n  return <p role="status" className={cn(\'m-0 text-sm\', text === undefined ? \'hidden\' : \'rounded-lg border p-2\')}>{text}</p>\n}\n',
    `export function Notice({ text }: { text: string }) {\n  return <p role="status" className={\`md:hidden \${text}\`}>{text}</p>\n}\n`,
    'export function Notice({ text }: { text?: string }) {\n  return <p role="status" hidden={text === undefined}>{text}</p>\n}\n',
    'export function Notice({ text }: { text: string }) {\n  return <p role="status" style={{ display: \'none\' }}>{text}</p>\n}\n',
    'export function Notice({ text }: { text: string }) {\n  return <span role={\'status\'} className="!invisible text-sm">{text}</span>\n}\n',
    'declare function cn(...parts: unknown[]): string\nexport function Notice({ text }: { text?: string }) {\n  return <p role="status" className={cn(\'text-sm\', { hidden: text === undefined })}>{text}</p>\n}\n',
    'declare function clsx(...parts: unknown[]): string\nexport function Notice({ text, invisible }: { text: string, invisible: boolean }) {\n  return <p role="status" className={clsx(\'text-sm\', { invisible })}>{text}</p>\n}\n',
    'export function Notice({ text }: { text?: string }) {\n  return <p role="status" aria-hidden={text === undefined}>{text}</p>\n}\n',
    'export function Notice({ text }: { text: string }) {\n  return <span role={\'status\'} aria-hidden="true">{text}</span>\n}\n',
  ]

  it.each([FEATURE_FILE, WEB_FILE, 'apps/web/src/shared/ui/dialog.tsx', PLATFORM_ENTRY])('%s', async (file) => {
    for (const code of HIDING) {
      const report = await lint(code, file)
      expect(report.rules, code).toContain('no-restricted-syntax')
      expect(report.messages.join('\n'), code).toContain(LIVE_STATUS_MESSAGE)
    }
  })

  it('照常的写法：视觉隐藏（sr-only）、overflow-hidden 这类不让元素离开无障碍树的类名、对象写法里别的键与计算出来的键、状态区里面的图标带 aria-hidden、不是状态区的元素、共用的 StatusRegion；测试不受限', async () => {
    const fine = [
      'export function Notice({ text }: { text: string }) {\n  return <p role="status" className="sr-only">{text}</p>\n}\n',
      'export function Notice({ text }: { text: string }) {\n  return <p role="status" className="overflow-hidden text-sm aria-hidden:opacity-0">{text}</p>\n}\n',
      'declare function cn(...parts: unknown[]): string\ndeclare const key: string\nexport function Notice({ text }: { text?: string }) {\n  return <p role="status" className={cn({ hiddenText: text === undefined, \'overflow-hidden\': true, [key]: true })}>{text}</p>\n}\n',
      'export function Notice({ text }: { text: string }) {\n  return <p role="status"><svg aria-hidden />{text}</p>\n}\n',
      'declare function cn(...parts: unknown[]): string\nexport function Notice({ text, hidden }: { text: string, hidden: boolean }) {\n  return <p className={cn({ hidden })} aria-hidden={hidden}>{text}</p>\n}\n',
      'export function Notice({ text }: { text: string }) {\n  return <p className="hidden">{text}</p>\n}\n',
      'declare function StatusRegion(props: { className?: string, children?: string }): null\nexport function Notice({ text }: { text: string }) {\n  return <StatusRegion className="mt-2 text-sm">{text}</StatusRegion>\n}\n',
    ]
    for (const code of fine)
      expect((await lint(code, FEATURE_FILE)).messages.join('\n'), code).not.toContain(LIVE_STATUS_MESSAGE)
    expect((await lint(HIDING[0] ?? '', WEB_TEST_FILE)).messages.join('\n')).not.toContain(LIVE_STATUS_MESSAGE)
  })

  it('规则的说明里列出的漏报与误报（M2-P5 复验 G1）：漏报照旧认不出、误报照旧拦下——改了规则让哪一种变了，一并改说明', async () => {
    const missed = [
      'declare const HIDE: string\ndeclare const SHOW: string\nexport function Notice({ text }: { text?: string }) {\n  return <p role="status" className={text === undefined ? HIDE : SHOW}>{text}</p>\n}\n',
      'export function Notice({ text }: { text?: string }) {\n  return <p role="status" style={{ display: text === undefined ? \'none\' : \'block\' }}>{text}</p>\n}\n',
      'export function Notice({ text }: { text: string }) {\n  return <p role="status" style={{ \'display\': \'none\' }}>{text}</p>\n}\n',
      'export function Notice({ text }: { text: string }) {\n  return <p role="status" className="collapse">{text}</p>\n}\n',
      'export function Notice({ text }: { text: string }) {\n  return <p role="status" inert>{text}</p>\n}\n',
      'export function Notice({ text }: { text: string }) {\n  return <div aria-live="polite" className="hidden">{text}</div>\n}\n',
      'declare function StatusRegion(props: { className?: string, children?: string }): null\nexport function Notice({ text }: { text: string }) {\n  return <StatusRegion className="hidden md:block">{text}</StatusRegion>\n}\n',
    ]
    for (const code of missed)
      expect((await lint(code, FEATURE_FILE)).messages.join('\n'), code).not.toContain(LIVE_STATUS_MESSAGE)
    const falsePositives = [
      'export function Notice({ text }: { text: string }) {\n  return <p role="status" hidden={false}>{text}</p>\n}\n',
      'export function Notice({ text }: { text: string }) {\n  return <p role="status" aria-hidden={false}>{text}</p>\n}\n',
      'declare function cn(...parts: unknown[]): string\nexport function Notice({ text }: { text: string }) {\n  return <p role="status" className={cn(\'x\', text === \'hidden\' && \'y\')}>{text}</p>\n}\n',
    ]
    for (const code of falsePositives)
      expect((await lint(code, FEATURE_FILE)).messages.join('\n'), code).toContain(LIVE_STATUS_MESSAGE)
  })
}, LINT_TIMEOUT)

describe('US-M1-11 lint 规则的自测：编辑器页的测试构建探针（features/{sheet-editor,document-editor}/**/testing/**）只能动态引入（M4-P1 设计 §3.1；M6-P1 S6）', () => {
  const PROBE_MESSAGE = '编辑器页的测试构建探针（features/{sheet-editor,document-editor,doc-editor}/**/testing/**）与编辑器的 testing/ 只在测试构建里，只能经动态 import() 引入'
  const RULE = 'ts/no-restricted-imports'
  /** 编辑器页的组装处（M6-P1 S8c 起是会话层的 start.tsx） */
  const START = 'apps/web/src/features/document-editor/start.tsx'
  const PAGE = 'apps/web/src/features/sheet-editor/sheet-editor-page.ts'
  /** 共用编辑会话层的生产文件：同样只能动态引入探针（M6-P1 S6） */
  const SESSION = 'apps/web/src/features/document-editor/edit-lease.ts'
  const OUTBOX_PROBE = '../document-editor/outbox/testing/outbox-probe.ts'

  it('静态导入、import type、副作用导入、再导出与 export * 都报错：发件箱的探针与编辑器的 testing/ 都一样，表格编辑器与会话层都一样', async () => {
    const cases: (readonly [string, string])[] = [
      [START, `import { installOutboxProbe } from '${OUTBOX_PROBE}'\n\nexport const install = installOutboxProbe\n`],
      [PAGE, `import type { OutboxProbe } from '${OUTBOX_PROBE}'\n\nexport type P = OutboxProbe\n`],
      [PAGE, `import '${OUTBOX_PROBE}'\n\nexport const a = 1\n`],
      [PAGE, `export { installOutboxProbe } from '${OUTBOX_PROBE}'\n`],
      [PAGE, `export * from '${OUTBOX_PROBE}'\n`],
      [PAGE, 'import { installHandoverLog } from \'../../editor/testing/handover-log.ts\'\n\nexport const install = installHandoverLog\n'],
      // 大小写不同（不区分大小写的文件系统上照样找得到）
      [PAGE, 'import \'../document-editor/outbox/Testing/outbox-probe.ts\'\n\nexport const a = 1\n'],
      // 会话层自己的生产文件引用自己目录里的探针、编辑器的 testing/
      [SESSION, 'import { installOutboxProbe } from \'./outbox/testing/outbox-probe.ts\'\n\nexport const install = installOutboxProbe\n'],
      [SESSION, 'import type { ReloadDiagnostics } from \'../../editor/testing/selftest-reload-diagnostics.ts\'\n\nexport type D = ReloadDiagnostics\n'],
    ]
    for (const [file, code] of cases) {
      const report = await lint(code, file)
      expect(report.rules, `${file}\n${code}`).toContain(RULE)
      expect(report.messages.join('\n'), `${file}\n${code}`).toContain(PROBE_MESSAGE)
    }
  })

  it('动态 import() 通过；testing/ 里的文件之间照常静态引用；页面自检的挂接与测试代码不受限；同一份限制里仍拦着测试与测试辅助', async () => {
    expect(await rulesFor(dynamicImport(OUTBOX_PROBE), START)).not.toContain(RULE)
    expect(await rulesFor(dynamicImport('./outbox/testing/outbox-probe.ts'), SESSION)).not.toContain(RULE)
    expect(await rulesFor('import { OUTBOX_PROBE_NAME } from \'../testing/outbox-probe.ts\'\n\nexport const name = OUTBOX_PROBE_NAME\n', 'apps/web/src/features/document-editor/outbox/testing/outbox-probe.ts')).not.toContain(RULE)
    expect(await rulesFor('import type { SelftestHost } from \'../../editor/testing/selftest.ts\'\n\nexport type H = SelftestHost\n', 'apps/web/src/features/sheet-editor/selftest-hook.ts')).not.toContain(RULE)
    expect(await rulesFor(`import { installOutboxProbe } from '${OUTBOX_PROBE}'\n\nexport const install = installOutboxProbe\n`, 'apps/web/src/features/sheet-editor/sheet-editor-page.test.ts')).not.toContain(RULE)
    // 这一块覆盖了 nerve/test-code-only-in-tests 的同名规则：测试辅助照样拦下（两个功能都是）
    for (const [file, code] of [
      [PAGE, 'import { unusedCsv } from \'./csv.test-support.ts\'\n\nexport const csv = unusedCsv\n'],
      [SESSION, 'import { fakeBrowser } from \'./same-browser.test-support.ts\'\n\nexport const browser = fakeBrowser\n'],
    ] as const) {
      const report = await lint(code, file)
      expect(report.rules, file).toContain(RULE)
      expect(report.messages.join('\n'), file).toContain('测试与测试辅助')
    }
    // 别的目录里叫 testing 的包名不算（只认路径里的 testing 这一段）
    expect(await rulesFor('import { render } from \'@testing-library/react\'\n\nexport const r = render\n', PAGE)).not.toContain(RULE)
  })
}, LINT_TIMEOUT)

describe('US-M1-11 lint 规则的自测：共用编辑会话层（features/document-editor）的依赖方向与入口（M6-P1 设计 §3.1，S6）', () => {
  const RULE = 'boundaries/dependencies'
  const SESSION_MESSAGE = '共用编辑会话层（features/document-editor）只由编辑器页引用'
  const DIRECTION_MESSAGE = '共用编辑会话层（features/document-editor）不引用两类编辑器'
  const SHEET_PAGE = 'apps/web/src/features/sheet-editor/sheet-editor-page.ts'
  const SHEET_TEST = 'apps/web/src/features/sheet-editor/sheet-editor-page.test.ts'
  const SHEET_START = 'apps/web/src/features/sheet-editor/start.tsx'
  const SESSION = 'apps/web/src/features/document-editor/edit-lease.ts'
  // 取公开入口里仍有的名字（S10：blockInteractions 只有测试用到，移进了测试入口；经内部文件引用时取定义它的 autosave.ts）
  const viaIndex = (path: string): string => `import { DEFAULT_AUTOSAVE_LIMITS } from '${path}'\n\nexport const limits = DEFAULT_AUTOSAVE_LIMITS\n`

  it('平台的应用层、其他入口与其他功能引用会话层都报错，经公开入口也不行；编辑器页的入口与表格编辑器经公开入口照常', async () => {
    for (const [file, path] of [
      [WEB_FILE, '../features/document-editor/index.ts'],
      [WEB_FEATURE_FILE, '../document-editor/index.ts'],
      ['apps/web/src/entries/platform/mount.tsx', '../../features/document-editor/index.ts'],
      ['apps/web/src/features/history-preview/start.tsx', '../document-editor/index.ts'],
    ] as const) {
      const report = await lint(viaIndex(path), file)
      expect(report.rules, file).toContain(RULE)
      expect(report.messages.join('\n'), file).toContain(SESSION_MESSAGE)
    }
    expect((await lintAtProbe(viaIndex('../../features/document-editor/index.ts'), PROBE_FILES.editorEntry)).rules).not.toContain(RULE)
    expect(await rulesFor(viaIndex('../document-editor/index.ts'), SHEET_PAGE)).not.toContain(RULE)
  })

  it('表格编辑器的生产代码只经公开入口：引用内部文件与测试入口都报错', async () => {
    for (const code of [
      viaIndex('../document-editor/autosave.ts'),
      'import type { EditLease } from \'../document-editor/edit-lease.ts\'\n\nexport type L = EditLease\n',
      'import { fakeBrowser } from \'../document-editor/index.test-support.ts\'\n\nexport const browser = fakeBrowser\n',
    ])
      expect(await rulesFor(code, SHEET_PAGE), code).toContain(RULE)
  })

  it('表格编辑器的测试经公开入口或测试入口照常；会话层别的文件（测试辅助与生产文件）报错', async () => {
    for (const code of [
      viaIndex('../document-editor/index.ts'),
      'import { fakeBrowser } from \'../document-editor/index.test-support.ts\'\n\nexport const browser = fakeBrowser\n',
    ])
      expect(await rulesFor(code, SHEET_TEST), code).not.toContain(RULE)
    for (const code of [
      'import { fakeBrowser } from \'../document-editor/same-browser.test-support.ts\'\n\nexport const browser = fakeBrowser\n',
      'import { lockNameOf } from \'../document-editor/same-browser.ts\'\n\nexport const name = lockNameOf\n',
    ])
      expect(await rulesFor(code, SHEET_TEST), code).toContain(RULE)
  })

  it('表格编辑器里只有页面自检的挂接能动态 import() 会话层的探针：表格的启动装配（sheet-editor 的 start.tsx）不再引入它们（S8 spec §3.4 收紧：探针改由会话层的 start.tsx 自己引入）；静态引用、别的文件动态引用都报错', async () => {
    expect(await rulesFor(dynamicImport('../document-editor/outbox/testing/outbox-probe.ts'), SHEET_START)).toContain(RULE)
    expect(await rulesFor(dynamicImport('../document-editor/recovery/testing/reload-diagnostics.ts'), SHEET_START)).toContain(RULE)
    expect(await rulesFor(dynamicImport('../document-editor/outbox/testing/outbox-review-probe.ts'), 'apps/web/src/features/sheet-editor/selftest-hook.ts')).not.toContain(RULE)
    expect(await rulesFor('import { installOutboxProbe } from \'../document-editor/outbox/testing/outbox-probe.ts\'\n\nexport const install = installOutboxProbe\n', SHEET_START)).toContain(RULE)
    expect(await rulesFor(dynamicImport('../document-editor/outbox/testing/outbox-probe.ts'), SHEET_PAGE)).toContain(RULE)
    // 只开 testing/：会话层别的内部文件动态引入也不行
    expect(await rulesFor(dynamicImport('../document-editor/edit-lease.ts'), SHEET_START)).toContain(RULE)
  })

  it('会话层不引用表格编辑器（报出依赖方向的说明），也不引用编辑器适配层；自己内部的引用不受限', async () => {
    for (const [code, file] of [
      ['import { sheetEditorPageKit } from \'../sheet-editor/index.ts\'\n\nexport const kit = sheetEditorPageKit\n', SESSION],
      [`import { probe } from '../sheet-editor/${PROBE}-part.ts'\n\nexport const p = probe\n`, SESSION],
    ] as const) {
      const report = await lint(code, file)
      expect(report.rules, code).toContain(RULE)
      expect(report.messages.join('\n'), code).toContain(DIRECTION_MESSAGE)
    }
    expect(await rulesFor('import { createSheetEditor } from \'../../editor/index.ts\'\n\nexport const create = createSheetEditor\n', SESSION)).toContain(RULE)
    expect((await lintAtProbe(`import { probe } from './${PROBE}-part.ts'\n\nexport const p = probe\n`, PROBE_FILES.documentEditor)).rules).not.toContain(RULE)
  })

  it('保存层与编辑器槽位搬进会话层之后（S7 spec §5.3、§5.5）：在真实路径上连类型也不引用编辑器适配层；表格编辑器经公开入口取槽位，引用会话层的 editor-slot.ts 报错；会话层的测试辅助不引用表格编辑器的测试辅助', async () => {
    for (const [code, file] of [
      ['import type { UncommittedInput } from \'../../editor/index.ts\'\n\nexport type U = UncommittedInput\n', 'apps/web/src/features/document-editor/save-coordinator.ts'],
      ['import type { SheetEditor } from \'../../editor/index.ts\'\n\nexport type E = SheetEditor\n', 'apps/web/src/features/document-editor/editor-slot.ts'],
    ] as const)
      expect(await rulesFor(code, file), file).toContain(RULE)
    // 公开入口里槽位只转出类型（S10：createEditorSlot 只有测试用到，移进了测试入口）
    expect(await rulesFor('import type { EditorSlot } from \'../document-editor/index.ts\'\n\nexport type S = EditorSlot<unknown, string, object>\n', SHEET_PAGE)).not.toContain(RULE)
    expect(await rulesFor('import { createEditorSlot } from \'../document-editor/editor-slot.ts\'\n\nexport const create = createEditorSlot\n', SHEET_PAGE)).toContain(RULE)
    const report = await lint('import { unusedCsv } from \'../sheet-editor/csv.test-support.ts\'\n\nexport const csv = unusedCsv\n', 'apps/web/src/features/document-editor/editing-session.test-support.ts')
    expect(report.rules).toContain(RULE)
    expect(report.messages.join('\n')).toContain(DIRECTION_MESSAGE)
  })

  it('编辑模式与打开自检的上报搬进会话层之后（S8 spec §1.3、§1.7）：在真实路径上连类型也不引用编辑器适配层', async () => {
    for (const [code, file] of [
      ['import type { SheetEditor } from \'../../editor/index.ts\'\n\nexport type E = SheetEditor\n', 'apps/web/src/features/document-editor/edit-mode.ts'],
      ['import type { OpenCheck } from \'../../editor/index.ts\'\n\nexport type C = OpenCheck\n', 'apps/web/src/features/document-editor/open-check-report.ts'],
    ] as const)
      expect(await rulesFor(code, file), file).toContain(RULE)
  })

  it('表格的编辑模式（sheet-edit-mode.ts）经公开入口取 createEditMode；引用会话层的 edit-mode.ts 报错（S8 spec §1.7）', async () => {
    const SHEET_EDIT_MODE = 'apps/web/src/features/sheet-editor/sheet-edit-mode.ts'
    expect(await rulesFor('import { createEditMode } from \'../document-editor/index.ts\'\n\nexport const create = createEditMode\n', SHEET_EDIT_MODE)).not.toContain(RULE)
    expect(await rulesFor('import { createEditMode } from \'../document-editor/edit-mode.ts\'\n\nexport const create = createEditMode\n', SHEET_EDIT_MODE)).toContain(RULE)
  })

  it('编辑器页搬进会话层之后（S8 spec §2.8、§2.10）：在真实路径上连类型也不引用编辑器适配层与表格编辑器（报出依赖方向的说明）', async () => {
    const PAGE = 'apps/web/src/features/document-editor/editor-page.ts'
    expect(await rulesFor('import type { ImageInputState } from \'../../editor/index.ts\'\n\nexport type S = ImageInputState\n', PAGE)).toContain(RULE)
    for (const code of [
      'import type { sheetEditorPageKit } from \'../sheet-editor/index.ts\'\n\nexport type K = typeof sheetEditorPageKit\n',
      'import type { SheetEditMode } from \'../sheet-editor/sheet-edit-mode.ts\'\n\nexport type M = SheetEditMode\n',
    ]) {
      const report = await lint(code, PAGE)
      expect(report.rules, code).toContain(RULE)
      expect(report.messages.join('\n'), code).toContain(DIRECTION_MESSAGE)
    }
  })

  it('表格的装配（sheet-editor-page.ts）经公开入口取通用页面的部件；引用会话层的 editor-page.ts 报错（S8 spec §2.8）', async () => {
    const SHEET_ASSEMBLY = 'apps/web/src/features/sheet-editor/sheet-editor-page.ts'
    // 只看边界规则（同 sheet-edit-mode.ts 那条）：上一条在 document-editor/editor-page.ts 的路径上检查过别的代码，同一个类型程序里那个文件
    // 之后就是那段代码，这里经公开入口取到的名字解析不出来，类型感知的规则可能随之报出，与边界无关。
    // 文件还不在时解析失败，下一句的边界规则报不出来，照样不通过。公开入口取装配实现的 EditorPageExtension（S10：createEditorPage 只有测试用到，移进了测试入口）
    expect(await rulesFor('import type { EditorPageExtension } from \'../document-editor/index.ts\'\n\nexport type E = EditorPageExtension\n', SHEET_ASSEMBLY)).not.toContain(RULE)
    expect(await rulesFor('import { createEditorPage } from \'../document-editor/editor-page.ts\'\n\nexport const create = createEditorPage\n', SHEET_ASSEMBLY)).toContain(RULE)
  })

  it('页头与启动搬进会话层之后（S8 spec §3.2、§3.3）：会话层的 editor-chrome.tsx、start.tsx 在真实路径上连类型也不引用编辑器适配层与表格编辑器（报出依赖方向的说明）；会话层的 start.tsx 在测试构建里自己动态引入探针', async () => {
    for (const file of ['apps/web/src/features/document-editor/editor-chrome.tsx', 'apps/web/src/features/document-editor/start.tsx']) {
      expect(await rulesFor('import type { ImageInputState } from \'../../editor/index.ts\'\n\nexport type S = ImageInputState\n', file), file).toContain(RULE)
      for (const code of [
        'import type { SheetEditorPageMembers } from \'../sheet-editor/sheet-editor-page.ts\'\n\nexport type M = SheetEditorPageMembers\n',
        'import type { sheetEditorPageKit } from \'../sheet-editor/index.ts\'\n\nexport type K = typeof sheetEditorPageKit\n',
      ]) {
        const report = await lint(code, file)
        expect(report.rules, `${file}：${code}`).toContain(RULE)
        expect(report.messages.join('\n'), `${file}：${code}`).toContain(DIRECTION_MESSAGE)
      }
    }
    // 只看边界规则（同 sheet-editor-page.ts 那条）：上面在这两个文件的路径上检查过别的代码
    expect(await rulesFor(dynamicImport('./outbox/testing/outbox-probe.ts'), 'apps/web/src/features/document-editor/start.tsx')).not.toContain(RULE)
  })

  it('编辑器页的入口直接引用会话层的 start.tsx（组合处专用的窄入口，S8 spec §3.3、§3.4）；功能模块、别的入口、应用层都不行，入口引用会话层别的内部文件也不行', async () => {
    const importStart = (path: string): string => `import { startEditorPage } from '${path}'\n\nexport const start = startEditorPage\n`
    // 只看边界规则：上一条在会话层 start.tsx 的路径上检查过别的代码，同一个类型程序里取到的 startEditorPage 成了 any
    expect(await rulesFor(importStart('../../features/document-editor/start.tsx'), 'apps/web/src/entries/editor/mount.tsx')).not.toContain(RULE)
    for (const [code, file] of [
      [importStart('../document-editor/start.tsx'), SHEET_PAGE],
      [importStart('../document-editor/start.tsx'), SHEET_START],
      [importStart('../../features/document-editor/start.tsx'), 'apps/web/src/entries/history-preview/mount.tsx'],
      [importStart('../features/document-editor/start.tsx'), WEB_FILE],
      ['import { EditorChrome } from \'../../features/document-editor/editor-chrome.tsx\'\n\nexport const chrome = EditorChrome\n', 'apps/web/src/entries/editor/mount.tsx'],
    ] as const)
      expect(await rulesFor(code, file), `${file}：${code}`).toContain(RULE)
  })

  it('会话层的页头引用确认的弹窗照常（S8 spec §3.4）；弹窗的文件（shared/ui/dialog.tsx）与同事选择对会话层仍报错', async () => {
    const CHROME = 'apps/web/src/features/document-editor/editor-chrome.tsx'
    expect(await rulesFor('import { ConfirmDialog } from \'../confirmation/index.ts\'\n\nexport const dialog = ConfirmDialog\n', CHROME)).not.toContain(RULE)
    for (const [code, message] of [
      ['import { DialogContent } from \'../../shared/ui/dialog.tsx\'\n\nexport const content = DialogContent\n', '弹窗（shared/ui/dialog.tsx，带 Radix Dialog）只由按需加载的功能'],
      ['import { ColleaguePicker } from \'../colleagues/index.ts\'\n\nexport const picker = ColleaguePicker\n', '按关键词选一项（features/colleagues）只由按需加载的功能'],
    ] as const) {
      const report = await lint(code, CHROME)
      expect(report.rules, code).toContain(RULE)
      expect(report.messages.join('\n'), code).toContain(message)
    }
  })

  it('刷新诊断（recovery/testing/reload-diagnostics.ts）照旧只引用零依赖的诊断格式；会话层别的文件不行', async () => {
    const code = 'import type { ReloadDiagnostics } from \'../../../../editor/testing/selftest-reload-diagnostics.ts\'\n\nexport type D = ReloadDiagnostics\n'
    expect(await rulesFor(code, 'apps/web/src/features/document-editor/recovery/testing/reload-diagnostics.ts')).not.toContain(RULE)
    expect(await rulesFor('import type { ReloadDiagnostics } from \'../../../editor/testing/selftest-reload-diagnostics.ts\'\n\nexport type D = ReloadDiagnostics\n', 'apps/web/src/features/document-editor/recovery/reload-marker.ts')).toContain(RULE)
  })
}, LINT_TIMEOUT)

describe('US-M1-11 lint 规则的自测：文字文档编辑器（features/doc-editor）的边界（M6-P2 S4 spec §5）', () => {
  const RULE = 'boundaries/dependencies'
  const DOC_PAGE = 'apps/web/src/features/doc-editor/doc-editor-page.ts'
  const DOC_TEST = 'apps/web/src/features/doc-editor/doc-editor-page.test.ts'
  const SHEET_PAGE = 'apps/web/src/features/sheet-editor/sheet-editor-page.ts'
  const SESSION = 'apps/web/src/features/document-editor/edit-lease.ts'
  const importKit = (path: string): string => `import { docEditorPageKit } from '${path}'\n\nexport const kit = docEditorPageKit\n`
  const viaIndex = (path: string): string => `import { DEFAULT_AUTOSAVE_LIMITS } from '${path}'\n\nexport const limits = DEFAULT_AUTOSAVE_LIMITS\n`

  it('平台的应用层、其他入口、其他功能与表格编辑器引用它都报错，经公开入口也不行；编辑器页的入口经公开入口照常，内部文件不行', async () => {
    for (const [file, path] of [
      [WEB_FILE, '../features/doc-editor/index.ts'],
      [WEB_FEATURE_FILE, '../doc-editor/index.ts'],
      ['apps/web/src/entries/platform/mount.tsx', '../../features/doc-editor/index.ts'],
      ['apps/web/src/features/history-preview/start.tsx', '../doc-editor/index.ts'],
      [SHEET_PAGE, '../doc-editor/index.ts'],
    ] as const) {
      const report = await lint(importKit(path), file)
      expect(report.rules, file).toContain(RULE)
      expect(report.messages.join('\n'), file).toContain('只由编辑器页的入口引用')
    }
    expect((await lintAtProbe(importKit('../../features/doc-editor/index.ts'), PROBE_FILES.editorEntry)).rules).not.toContain(RULE)
    expect((await lintAtProbe(importKit('../../features/doc-editor/start.ts'), PROBE_FILES.editorEntry)).rules).toContain(RULE)
  })

  it('文字文档编辑器不引用表格编辑器；经公开入口引用会话层照常，内部文件不行；会话层不引用文字文档编辑器（报出依赖方向的说明）', async () => {
    expect(await rulesFor('import { sheetEditorPageKit } from \'../sheet-editor/index.ts\'\n\nexport const kit = sheetEditorPageKit\n', DOC_PAGE)).toContain(RULE)
    expect(await rulesFor(viaIndex('../document-editor/index.ts'), DOC_PAGE)).not.toContain(RULE)
    expect(await rulesFor(viaIndex('../document-editor/autosave.ts'), DOC_PAGE)).toContain(RULE)
    const report = await lint(importKit('../doc-editor/index.ts'), SESSION)
    expect(report.rules).toContain(RULE)
    expect(report.messages.join('\n')).toContain('共用编辑会话层（features/document-editor）不引用两类编辑器')
  })

  it('文字文档编辑器的测试经会话层的测试入口照常；生产代码不行', async () => {
    const code = 'import { fakeBrowser } from \'../document-editor/index.test-support.ts\'\n\nexport const browser = fakeBrowser\n'
    expect(await rulesFor(code, DOC_TEST)).not.toContain(RULE)
    expect(await rulesFor(code, DOC_PAGE)).toContain(RULE)
  })
}, LINT_TIMEOUT)

describe('US-M4-07 共享草稿能力的边界', () => {
  it('共享恢复能直接使用发件箱，普通平台模块仍只能按需使用', async () => {
    const code = 'import { createDraftWriter } from \'../outbox/draft-writer.ts\'\n\nexport const create = createDraftWriter\n'
    expect((await lintAtProbe(code, PROBE_FILES.localDrafts)).rules).toEqual([])
    expect(await rulesFor(code, WEB_SHARED_FILE)).toContain('ts/no-restricted-imports')
  })

  it('平台首屏不得静态引入共享草稿协调；动态引入保持可用', async () => {
    const path = `../../shared/local-drafts/${PROBE}.ts`
    const code = `import { probe } from '${path}'\n\nexport const value = probe\n`
    expect(await rulesFor(code, WEB_FEATURE_FILE)).toContain('ts/no-restricted-imports')
    expect((await lint(dynamicImport(path), WEB_FEATURE_FILE)).rules).toEqual([])
  })

  it('共享恢复不能反向引用编辑器功能或 SDK 适配层', async () => {
    for (const path of [`../../features/sheet-editor/${PROBE}-part.ts`, `../../features/document-editor/${PROBE}-part.ts`, `../../editor/${PROBE}/editor-part.ts`]) {
      const report = await lintAtProbe(`import { probe } from '${path}'\n\nexport const value = probe\n`, PROBE_FILES.localDrafts)
      expect(report.rules).toContain('boundaries/dependencies')
    }
  })
}, LINT_TIMEOUT)

describe('US-M1-11 lint 规则的自测：本机发件箱的区域规则（M4-P1 设计 §3.1，计划 S8 第 2 项；P1 审查 A7、B10）', () => {
  const RULE = 'ts/no-restricted-imports'
  const SYNTAX = 'no-restricted-syntax'
  const GLOBALS = 'no-restricted-globals'
  const PROPERTIES = 'no-restricted-properties'
  const PLATFORM_MESSAGE = '平台页面对本机发件箱（shared/outbox/）只许按需 import() 列表的标记 draft-index.ts'
  const ZOD_FREE_MESSAGE = '本机发件箱的文件（本机密钥 local-key.ts 之外）与测试构建的探针不引用 zod、带 zod 的契约模块与请求层（shared/api/）'
  const WORKER_AREA_MESSAGE = '发件箱 Worker 一侧的文件只引用 Worker 一侧的文件'
  const MAIN_THREAD_MESSAGE = '发件箱 Worker 一侧的文件不引用只在主线程用的模块'
  const PAGE_ONLY_MESSAGE = '发件箱 Worker 一侧的文件不用只在页面里有的全局'
  const PERSIST_MESSAGE = 'StorageManager.persist() 只在页面里有'
  const DYNAMIC_IMPORT_MESSAGE = '发件箱 Worker 一侧的文件不用动态 import()'
  const EDITOR_PAGE = 'apps/web/src/features/sheet-editor/sheet-editor-page.ts'
  const OUTBOX_SHARED = 'apps/web/src/shared/outbox'
  const OUTBOX_FEATURE = 'apps/web/src/features/document-editor/outbox'
  const WORKER_SHARED = `${OUTBOX_SHARED}/writer-fence.ts`
  const WORKER_IMPLEMENTATION = [`${OUTBOX_SHARED}/outbox-protocol.ts`, `${OUTBOX_SHARED}/outbox-worker-handler.ts`, `${OUTBOX_SHARED}/outbox.worker.ts`]
  const WORKER_TESTING = [`${OUTBOX_FEATURE}/testing/transaction-recorder.ts`, `${OUTBOX_FEATURE}/testing/mirror-review.ts`, `${OUTBOX_FEATURE}/testing/outbox-probe.worker.ts`]
  const WORKER_FILES = [WORKER_SHARED, ...WORKER_IMPLEMENTATION, ...WORKER_TESTING]
  /** 存储、生产 Worker 与探针各一个：逐条核对的写法多，每类挑一个 */
  const WORKER_SAMPLES = [WORKER_SHARED, `${OUTBOX_SHARED}/outbox.worker.ts`, `${OUTBOX_FEATURE}/testing/outbox-probe.worker.ts`]
  const PROBE = `${OUTBOX_FEATURE}/testing/outbox-probe.ts`
  /** 只在主线程用的（不在 Worker 一侧）：本机密钥、存储状态、合一的清理、Worker 的客户端、页面一侧的探针 */
  const MAIN_THREAD_FILES = ['local-key.ts', 'storage-status.ts', 'local-cleanup.ts', 'draft-maintenance-store.ts', 'session-store.ts', 'outbox-worker-client.ts', 'outbox-host.ts', 'in-process-outbox-host.ts'].map(name => `${OUTBOX_SHARED}/${name}`).concat(PROBE)

  /** 从 file 引用 shared/outbox 里的 name 的写法 */
  const sharedOutbox = (file: string, name: string): string => `${file.includes('/testing/') ? '../../../../shared/outbox/' : file.includes('/features/') ? '../../../shared/outbox/' : './'}${name}`
  /** 从 file 引用请求层的写法 */
  const apiClient = (file: string): string => `${file.includes('/testing/') ? '../../../../shared' : file.includes('/features/') ? '../../../shared' : '..'}/api/client.ts`

  /** 报出这条规则、带着这条说明；absent 里的说明都没有报（一处引用只报一条） */
  async function expectBlocked(code: string, file: string, rule: string, message: string, ...absent: readonly string[]): Promise<void> {
    const report = await lint(code, file)
    expect(report.rules, `${file}\n${code}`).toContain(rule)
    const reported = report.messages.join('\n')
    expect(reported, `${file}\n${code}`).toContain(message)
    for (const other of absent)
      expect(reported, `${file}\n${code}`).not.toContain(other)
  }

  async function expectAllowed(code: string, file: string, ...messages: readonly string[]): Promise<void> {
    const reported = (await lint(code, file)).messages.join('\n')
    for (const message of messages)
      expect(reported, `${file}\n${code}`).not.toContain(message)
  }

  it('平台页面：静态引用发件箱的任何文件（含 draft-index.ts、import type、副作用导入与再导出）都报错；应用层、功能、shared 的别的文件、平台页面的入口都一样', async () => {
    const cases: (readonly [string, string])[] = [
      [WEB_FILE, 'import { draftDocumentIds } from \'../shared/outbox/draft-index.ts\'\n\nexport const ids = draftDocumentIds\n'],
      [WEB_FILE, 'import type { DraftStore } from \'../shared/outbox/draft-store.ts\'\n\nexport type S = DraftStore\n'],
      [WEB_FEATURE_FILE, 'export { draftDocumentIds } from \'../../shared/outbox/draft-index.ts\'\n'],
      [WEB_SHARED_FILE, 'import { createDraftStore } from \'../outbox/draft-store.ts\'\n\nexport const create = createDraftStore\n'],
      [PLATFORM_ENTRY, 'import \'../../shared/outbox/draft-index.ts\'\n'],
    ]
    for (const [file, code] of cases)
      await expectBlocked(code, file, RULE, PLATFORM_MESSAGE)
  })

  it('平台页面：按需 import() 只许列表的标记 draft-index.ts，别的发件箱文件报错', async () => {
    await expectAllowed(dynamicImport('../../shared/outbox/draft-index.ts'), WEB_FEATURE_FILE, PLATFORM_MESSAGE)
    await expectAllowed(dynamicImport('../shared/outbox/draft-index.ts'), WEB_FILE, PLATFORM_MESSAGE)
    for (const [file, path] of [[WEB_FEATURE_FILE, '../../shared/outbox/draft-store.ts'], [WEB_FILE, '../shared/outbox/local-key.ts'], [WEB_SHARED_FILE, '../outbox/storage-status.ts'], [WEB_FEATURE_FILE, '../../shared/outbox/draft-index.ts?raw']] as const)
      await expectBlocked(dynamicImport(path), file, SYNTAX, PLATFORM_MESSAGE)
    // 带上的是 web 的整组限制再加这一条（不是只剩这一条）
    const selectors = restrictedSyntaxSelectors(await configFor(WEB_FEATURE_FILE))
    expect(selectors).toEqual(expect.arrayContaining(restrictedSyntaxSelectors(await configFor(EDITOR_PAGE))))
    expect(selectors.length).toBe(restrictedSyntaxSelectors(await configFor(EDITOR_PAGE)).length + 1)
  })

  it('编辑器页（表格编辑器与共用编辑会话层）与发件箱自己不受平台页面那一条限制', async () => {
    await expectAllowed('import { createDraftStore } from \'../../shared/outbox/draft-store.ts\'\n\nexport const create = createDraftStore\n', EDITOR_PAGE, PLATFORM_MESSAGE)
    await expectAllowed('import { createDraftStore } from \'../../shared/outbox/draft-store.ts\'\n\nexport const create = createDraftStore\n', 'apps/web/src/features/document-editor/editing-draft.ts', PLATFORM_MESSAGE)
    await expectAllowed(dynamicImport('../../../shared/outbox/local-key.ts'), `${OUTBOX_FEATURE}/outbox-session.ts`, PLATFORM_MESSAGE)
    await expectAllowed(dynamicImport('../../shared/outbox/local-key.ts'), EDITOR_PAGE, PLATFORM_MESSAGE)
    await expectAllowed('import { openOutboxDatabase } from \'./database.ts\'\n\nexport const open = openOutboxDatabase\n', `${OUTBOX_SHARED}/draft-index.ts`, PLATFORM_MESSAGE)
  })

  it('不引用 zod 的几处：探针与探针引用的存储状态、合一的清理引用 zod（含子路径）、请求层、契约里带 zod 的结构都报错；Worker 一侧引用契约里带 zod 的结构报错，zod 与请求层由区域那一条拦；契约里不带 zod 的常量与类型照常', async () => {
    const zod = ['import { z } from \'zod\'\n\nexport const s = z.string()\n', 'import { z } from \'zod/v4\'\n\nexport const s = z.string()\n']
    const zodContract = 'import { localKeySchema } from \'@nerve-office/contracts\'\n\nexport const schema = localKeySchema\n'
    const api = (file: string): string => `import { apiRequest } from '${apiClient(file)}'\n\nexport const request = apiRequest\n`
    for (const file of [PROBE, `${OUTBOX_SHARED}/storage-status.ts`, `${OUTBOX_SHARED}/local-cleanup.ts`]) {
      for (const code of [...zod, zodContract, api(file)])
        await expectBlocked(code, file, RULE, ZOD_FREE_MESSAGE)
    }
    for (const file of WORKER_SAMPLES) {
      await expectBlocked(zodContract, file, RULE, ZOD_FREE_MESSAGE)
      for (const code of [...zod, api(file)])
        await expectBlocked(code, file, RULE, WORKER_AREA_MESSAGE)
    }
    for (const file of [...WORKER_SAMPLES, PROBE, `${OUTBOX_SHARED}/storage-status.ts`]) {
      await expectAllowed('import { LOCAL_DRAFT_RETENTION_DAYS } from \'@nerve-office/contracts\'\n\nexport const days = LOCAL_DRAFT_RETENTION_DAYS\n', file, ZOD_FREE_MESSAGE, WORKER_AREA_MESSAGE)
      await expectAllowed('import type { LocalKey } from \'@nerve-office/contracts\'\n\nexport type K = LocalKey\n', file, ZOD_FREE_MESSAGE, WORKER_AREA_MESSAGE)
    }
  })

  it('本机密钥与 Worker 的客户端不受不引用 zod 那一条与 Worker 一侧的限制；Worker 一侧的同一份限制里仍拦着测试辅助与会话层的 testing/', async () => {
    for (const file of [`${OUTBOX_SHARED}/local-key.ts`, `${OUTBOX_SHARED}/outbox-worker-client.ts`])
      await expectAllowed(`import { localKeySchema } from '@nerve-office/contracts'\nimport { apiRequest } from '${apiClient(file)}'\n\nexport const schema = [localKeySchema, apiRequest]\n`, file, ZOD_FREE_MESSAGE, WORKER_AREA_MESSAGE, MAIN_THREAD_MESSAGE)
    await expectBlocked('import { sampleMeta } from \'./draft-record.test-support.ts\'\n\nexport const meta = sampleMeta\n', WORKER_SHARED, RULE, '测试与测试辅助')
    await expectBlocked('import { sample } from \'./pipeline.test-support.ts\'\n\nexport const s = sample\n', WORKER_TESTING[0] ?? '', RULE, '测试与测试辅助')
    await expectBlocked('import \'../../features/document-editor/outbox/testing/outbox-probe.ts\'\n\nexport const a = 1\n', WORKER_IMPLEMENTATION[0] ?? '', RULE, WORKER_AREA_MESSAGE)
    await expectBlocked('import type { ProbePipeline } from \'../../features/document-editor/outbox/testing/pipeline-probe.ts\'\n\nexport type P = ProbePipeline\n', WORKER_IMPLEMENTATION[1] ?? '', RULE, WORKER_AREA_MESSAGE)
  })

  it('Worker 一侧（直接）：引用只在主线程用的模块报错——三个目录、值、副作用导入与再导出都算，每处只报这一条；类型照常', async () => {
    /** 每个引用各报一次"只在主线程用的"，没有报"区域之外"的 */
    async function expectMainThread(code: string, file: string, count: number): Promise<void> {
      const report = await lint(code, file)
      expect(report.messages.filter(message => message.includes(MAIN_THREAD_MESSAGE)), `${file}\n${code}`).toHaveLength(count)
      expect(report.messages.join('\n'), `${file}\n${code}`).not.toContain(WORKER_AREA_MESSAGE)
    }
    const shared = ['local-key.ts', 'storage-status.ts', 'local-cleanup.ts', 'draft-maintenance-store.ts', 'session-store.ts', 'outbox-worker-client.ts', 'outbox-host.ts', 'in-process-outbox-host.ts']
    for (const file of WORKER_FILES)
      await expectMainThread(`${shared.map((name, index) => `import { a${index} } from '${sharedOutbox(file, name)}'`).join('\n')}\n\nexport const b = [${shared.map((_, index) => `a${index}`).join(', ')}]\n`, file, shared.length)
    for (const file of WORKER_IMPLEMENTATION)
      await expectMainThread('import \'./outbox-worker-client.ts\'\n\nexport const a = 1\n', file, 1)
    const probes = ['outbox-probe.ts', 'crash-probe.ts', 'outbox-review-probe.ts']
    for (const file of WORKER_TESTING)
      await expectMainThread(`export { createPipelineProbe } from './pipeline-probe.ts'\n${probes.map((name, index) => `import { a${index} } from './${name}'`).join('\n')}\nimport { createOutboxWorkerClient } from '../../../../shared/outbox/outbox-worker-client.ts'\n\nexport const b = [a0, a1, a2, createOutboxWorkerClient]\n`, file, probes.length + 2)
    // 类型照常：import type 编译之后就没有了（探针 Worker 记事务用页面一侧探针的类型）
    await expectAllowed('import type { LocalKeyOutcome } from \'./local-key.ts\'\n\nexport type K = LocalKeyOutcome\n', WORKER_SHARED, MAIN_THREAD_MESSAGE, WORKER_AREA_MESSAGE)
    await expectAllowed('import type { ProbeWorkerTransaction } from \'./pipeline-probe.ts\'\n\nexport type T = ProbeWorkerTransaction\n', WORKER_TESTING[0] ?? '', MAIN_THREAD_MESSAGE, WORKER_AREA_MESSAGE)
  })

  it('Worker 一侧（间接）：区域之外的一律报错——没列进 Worker 一侧的文件、编辑器页与 shared 的别的模块、别的包、换了写法或带查询的路径、区域之外的类型、动态 import()；中转的文件只能在 Worker 一侧，它自己同样受约束', async () => {
    const outside: (readonly [string, string])[] = [
      // 页面一侧的模块经中转进 Worker：Worker 的客户端引用的编辑权、同一目录里没列进 Worker 一侧的文件（可能是页面一侧的）
      [WORKER_IMPLEMENTATION[1] ?? '', 'import { a } from \'../../features/document-editor/edit-lease.ts\'\n\nexport const b = a\n'],
      [WORKER_IMPLEMENTATION[1] ?? '', 'import { a } from \'../../features/document-editor/outbox/outbox-session.ts\'\n\nexport const b = a\n'],
      [WORKER_TESTING[0] ?? '', 'import { a } from \'./probe-helper.ts\'\n\nexport const b = a\n'],
      [WORKER_TESTING[0] ?? '', 'import { a } from \'../outbox-session.ts\'\n\nexport const b = a\n'],
      [WORKER_TESTING[0] ?? '', 'import { a } from \'../../edit-lease.ts\'\n\nexport const b = a\n'],
      // 别的目录、别的包
      [WORKER_SHARED, 'import { a } from \'../lib/format.ts\'\n\nexport const b = a\n'],
      [WORKER_IMPLEMENTATION[0] ?? '', 'import { useState } from \'react\'\n\nexport const use = useState\n'],
      [WORKER_IMPLEMENTATION[0] ?? '', 'import { a } from \'../../editor/sheet-editor.ts\'\n\nexport const b = a\n'],
      // 换了写法、带查询（?worker 会另起一个 Worker）
      [WORKER_SHARED, 'import { a } from \'../outbox/draft-record.ts\'\n\nexport const b = a\n'],
      [WORKER_SHARED, 'import { a } from \'./draft-record\'\n\nexport const b = a\n'],
      [WORKER_IMPLEMENTATION[1] ?? '', 'import OutboxWorker from \'./outbox.worker.ts?worker\'\n\nexport const W = OutboxWorker\n'],
      // 区域之外的类型也不放行（放行类型的只有只在主线程用的那几个模块的确切写法）
      [WORKER_IMPLEMENTATION[1] ?? '', 'import type { EditLease } from \'../../features/document-editor/edit-lease.ts\'\n\nexport type L = EditLease\n'],
    ]
    for (const [file, code] of outside)
      await expectBlocked(code, file, RULE, WORKER_AREA_MESSAGE)
    for (const file of WORKER_FILES)
      await expectBlocked(dynamicImport(sharedOutbox(file, 'draft-store.ts')), file, SYNTAX, DYNAMIC_IMPORT_MESSAGE)
    // 区域之内照常：同一目录与别的发件箱目录里 Worker 一侧的文件
    const inside: (readonly [string, string])[] = [
      [WORKER_SHARED, 'import { readDraftMeta } from \'./draft-record.ts\'\n\nexport const read = readDraftMeta\n'],
      [WORKER_IMPLEMENTATION[1] ?? '', 'import { createDraftStore } from \'./draft-store.ts\'\nimport { a } from \'./outbox-protocol.ts\'\n\nexport const b = [createDraftStore, a]\n'],
      [WORKER_TESTING[2] ?? '', 'import \'./transaction-recorder.ts\'\nimport \'../../../../shared/outbox/outbox.worker.ts\'\n'],
      [WORKER_TESTING[1] ?? '', 'import { a } from \'../../../../shared/outbox/mirror-directory.ts\'\nimport { b } from \'../../../../shared/outbox/outbox-protocol.ts\'\n\nexport const c = [a, b]\n'],
    ]
    for (const [file, code] of inside)
      await expectAllowed(code, file, WORKER_AREA_MESSAGE, MAIN_THREAD_MESSAGE)
    // 转了一手：中转的文件只能在 Worker 一侧（上面），它自己同样受这几条约束——现有的文件由 lint 本身逐个检查；shared/outbox 里新放的文件
    // 默认在 Worker 一侧，编辑器页 outbox/ 与 testing/ 里新的 *.worker.ts 也是（文件还不存在，类型感知的检查跑不了，核对算出的配置）
    for (const added of [`${OUTBOX_SHARED}/draft-helper.ts`, `${OUTBOX_FEATURE}/session.worker.ts`, `${OUTBOX_FEATURE}/testing/replay.worker.ts`]) {
      const config = await configFor(added)
      expect(JSON.stringify(config.rules?.[RULE]), added).toContain(WORKER_AREA_MESSAGE)
      expect(JSON.stringify(config.rules?.[RULE]), added).toContain(MAIN_THREAD_MESSAGE)
      expect(JSON.stringify(config.rules?.[GLOBALS]), added).toContain(PAGE_ONLY_MESSAGE)
      expect(JSON.stringify(config.rules?.[PROPERTIES]), added).toContain(PERSIST_MESSAGE)
      expect(JSON.stringify(config.rules?.[SYNTAX]), added).toContain(DYNAMIC_IMPORT_MESSAGE)
    }
  })

  it('Worker 一侧不依赖 DOM：只在页面里有的全局（直接写、经 globalThis）与 StorageManager.persist（各种写法）报错；Worker 里有的照常；self 仍由 antfu 改写成 globalThis', async () => {
    const pageOnly: (readonly [string, string])[] = [
      ['export const title = document.title\n', GLOBALS],
      ['window.addEventListener(\'message\', () => {})\n', GLOBALS],
      ['export const value = localStorage.getItem(\'k\')\n', GLOBALS],
      ['sessionStorage.clear()\n', GLOBALS],
      ['export const title = globalThis.document.title\n', PROPERTIES],
      ['export const storage = globalThis.localStorage\n', PROPERTIES],
      ['export const session = globalThis.sessionStorage\n', PROPERTIES],
    ]
    const persist = [
      'export async function keep() {\n  return navigator.storage.persist()\n}\n',
      'export async function keep() {\n  return globalThis.navigator.storage.persist()\n}\n',
      'export async function keep() {\n  return navigator.storage?.persist?.()\n}\n',
      'export async function keep() {\n  return navigator.storage[\'persist\']()\n}\n',
      'const { persist } = navigator.storage\n\nexport const keep = persist\n',
    ]
    for (const file of WORKER_SAMPLES) {
      for (const [code, rule] of pageOnly)
        await expectBlocked(code, file, rule, PAGE_ONLY_MESSAGE)
      for (const code of persist)
        await expectBlocked(code, file, PROPERTIES, PERSIST_MESSAGE)
      await expectBlocked('self.postMessage(1)\n', file, GLOBALS, 'Use `globalThis` instead.')
    }
    // 名单里的每一个：直接写与经 globalThis 各报一次
    const entry = (await configFor(WORKER_SHARED)).rules?.[GLOBALS]
    const names = (Array.isArray(entry) ? entry.slice(1) as { readonly name: string, readonly message?: string }[] : []).filter(item => item.message?.includes(PAGE_ONLY_MESSAGE) === true).map(item => item.name)
    expect(names).toEqual(expect.arrayContaining(['window', 'document', 'localStorage', 'sessionStorage']))
    const direct = await lint(`export const values = [${names.join(', ')}]\n`, WORKER_SHARED)
    expect(direct.messages.filter(message => message.includes(PAGE_ONLY_MESSAGE))).toHaveLength(names.length)
    const viaGlobal = await lint(`export const values = [${names.map(name => `globalThis.${name}`).join(', ')}]\n`, WORKER_SHARED)
    expect(viaGlobal.messages.filter(message => message.includes(PAGE_ONLY_MESSAGE))).toHaveLength(names.length)
    // Worker 里有的照常：crypto、indexedDB、navigator（locks、storage 的 getDirectory、persisted、estimate）、location、BroadcastChannel
    const available = [
      'export const subtle = crypto.subtle',
      'export const subtleViaGlobal = globalThis.crypto.subtle',
      'export const request = indexedDB.open(\'x\')',
      'export const factory = globalThis.indexedDB',
      'export const locks = navigator.locks',
      'export const directory = navigator.storage.getDirectory()',
      'export const persisted = navigator.storage.persisted()',
      'export const estimate = navigator.storage.estimate()',
      'export const origin = location.origin',
      'export const channel = new BroadcastChannel(\'x\')',
    ].join('\n')
    for (const file of WORKER_SAMPLES) {
      const report = await lint(`${available}\n`, file)
      expect(report.rules, file).not.toContain(GLOBALS)
      expect(report.rules, file).not.toContain(PROPERTIES)
    }
    // 只在主线程用的文件不受这几条限制
    for (const file of MAIN_THREAD_FILES)
      await expectAllowed('export const title = document.title\n\nexport async function keep() {\n  return navigator.storage.persist()\n}\n', file, PAGE_ONLY_MESSAGE, PERSIST_MESSAGE)
  })

  it('Worker 一侧的同名规则带上了原有的整组限制：web 的语法限制（另加动态 import() 一条）、antfu 的 __proto__ 一类与 global、self', async () => {
    for (const file of WORKER_SAMPLES) {
      const selectors = restrictedSyntaxSelectors(await configFor(file))
      const base = restrictedSyntaxSelectors(await configFor(EDITOR_PAGE))
      expect(selectors).toEqual(expect.arrayContaining(base))
      expect(selectors.length).toBe(base.length + 1)
      await expectBlocked('export const prototype = ({}).__proto__\n', file, PROPERTIES, 'Object.getPrototypeOf')
      await expectBlocked('export const g = global\n', file, GLOBALS, 'Use `globalThis` instead.')
    }
  })

  it('发件箱目录里创建的 Worker（new Worker(new URL(…))）的脚本都在 Worker 一侧：它们是 Worker 模块图的起点', async () => {
    const entries: string[] = []
    for (const dir of [OUTBOX_SHARED, OUTBOX_FEATURE, `${OUTBOX_FEATURE}/testing`]) {
      for (const name of readdirSync(join(REPO_ROOT, dir)).filter(name => name.endsWith('.ts') && !name.includes('.test'))) {
        const source = readFileSync(join(REPO_ROOT, dir, name), 'utf8')
        for (const match of source.matchAll(/new Worker\(new URL\('([^']+)', import\.meta\.url\)/g))
          entries.push(posix.join(dir, match[1] ?? ''))
      }
    }
    expect(entries).toContain(`${OUTBOX_SHARED}/outbox.worker.ts`)
    expect(entries.length).toBeGreaterThan(1)
    for (const entry of entries) {
      const config = await configFor(entry)
      expect(JSON.stringify(config.rules?.[RULE]), entry).toContain(WORKER_AREA_MESSAGE)
      expect(JSON.stringify(config.rules?.[GLOBALS]), entry).toContain(PAGE_ONLY_MESSAGE)
    }
  })

  it('放行的契约常量都定义在不引用 zod 的模块里（入口里找到定义它的模块，逐个核对）', async () => {
    const entry = (await configFor(WORKER_SHARED)).rules?.[RULE]
    const options = (Array.isArray(entry) ? entry[1] : {}) as { readonly paths?: readonly { readonly name: string, readonly allowImportNames?: readonly string[] }[] }
    const allowed = options.paths?.find(path => path.name === '@nerve-office/contracts')?.allowImportNames ?? []
    expect(allowed.length).toBeGreaterThan(0)
    const index = readFileSync(join(REPO_ROOT, 'packages/contracts/src/index.ts'), 'utf8')
    for (const name of allowed) {
      const exported = [...index.matchAll(/export \{([^}]*)\} from '(\.\/[^']+)'/g)].find(match => (match[1] ?? '').split(',').map(part => part.trim()).includes(name))
      expect(exported, `${name} 没有从 contracts 的入口转出`).toBeDefined()
      const source = readFileSync(join(REPO_ROOT, 'packages/contracts/src', exported?.[2] ?? ''), 'utf8')
      expect(source, `${name} 定义在 ${exported?.[2]}，它引用了 zod`).not.toMatch(/from 'zod'/)
    }
  })
}, LINT_TIMEOUT)
