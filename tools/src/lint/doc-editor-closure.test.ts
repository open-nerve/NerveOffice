// 文字文档编辑器的分块不带表格与公式的包（M6-P2 S3 spec §1.1）：Univer 的包都没有声明 sideEffects，静态引用到就打进分块。
// 从 apps/web/src/editor/doc-editor.ts 出发，沿静态的相对引用走遍走得到的源文件，收集它们引用的包，不许有 sheets*、engine-formula、rpc。
// 静态引用是 import … from、export … from 与副作用的 import '…'；整句的 import type、export type 不进产物，不走；
// 行内的 import { type X } 照走（只写行内 type 的导入会留下对模块的引用，ADR-010）；动态 import() 是另一个分块（测试构建的探针），不走，
// 探针本身另走一遍。web 的测试拿不到 node:fs，所以放在 tools。S4 接上页面之后再按构建产物核对
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, posix } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { REPO_ROOT } from '../shared/repo.ts'

/** 表格与公式的包（包本身与它的子路径）：与 apps/web/src/editor/internal-api/registry.test.ts 的 SHEET_PACKAGE 同一口径 */
const SHEET_PACKAGE = /^@univerjs\/(?:sheets(?:-[\w-]+)?|engine-formula|rpc)(?:\/|$)/

/**
 * 一条静态的引用（行首，关键字之间一个空格，lint 的格式保证）：import … from '…'、export … from '…'、import '…'。
 * 第一组是整句只引类型（import type、export type）。中间的部分不跨引号与分号，所以 export const X = '…' 这样的行认不成引用
 */
const STATIC_REFERENCE = /^(?:import|export) (type )?(?:[^'";]*? from )?'([^']+)'/gm

/** 不往下走的相对引用：样式与图片等资源（路径按 ? 之前的部分） */
const ASSET = /\.(?:css|svg|png|jpg|webp|gif)$/

interface Closure {
  /** 走到的源文件（相对 root，用 / 分隔，排好序） */
  readonly files: readonly string[]
  /** 这些文件静态引用的包，去重、排好序 */
  readonly packages: readonly string[]
  /** 认不出的相对引用（不是写明 .ts、.tsx 的源文件，或者文件不在）：报出来，免得漏走 */
  readonly unresolved: readonly string[]
}

function staticClosure(root: string, entry: string): Closure {
  const files = new Set<string>()
  const packages = new Set<string>()
  const unresolved: string[] = []
  const pending = [entry]
  for (let file = pending.pop(); file !== undefined; file = pending.pop()) {
    if (files.has(file))
      continue
    files.add(file)
    for (const [, typeOnly, specifier = ''] of readFileSync(join(root, file), 'utf8').matchAll(STATIC_REFERENCE)) {
      if (typeOnly !== undefined)
        continue
      if (!specifier.startsWith('.')) {
        packages.add(specifier)
        continue
      }
      const path = specifier.split('?')[0] ?? ''
      if (ASSET.test(path))
        continue
      const target = posix.normalize(posix.join(posix.dirname(file), path))
      if (!/\.tsx?$/.test(path) || !existsSync(join(root, target)))
        unresolved.push(`${file} → ${specifier}`)
      else
        pending.push(target)
    }
  }
  return { files: [...files].sort(), packages: [...packages].sort(), unresolved }
}

const DOC_EDITOR = 'apps/web/src/editor/doc-editor.ts'
const DOC_PROBE = 'apps/web/src/editor/testing/doc-probe.ts'
const PROFILE_FAULT = 'apps/web/src/editor/testing/profile-fault.ts'
const DOC_SELFTEST = 'apps/web/src/editor/testing/doc-selftest.ts'
const DOC_SELFTEST_HOOK = 'apps/web/src/features/doc-editor/selftest-hook.ts'

describe('文字文档编辑器的分块不带表格与公式的包（M6-P2 S3）', () => {
  it('从 doc-editor.ts 走得到的文件引用的包里没有 sheets*、engine-formula、rpc；每一条相对引用都认得出', () => {
    const closure = staticClosure(REPO_ROOT, DOC_EDITOR)
    expect(closure.unresolved).toEqual([])
    expect(closure.packages.filter(name => SHEET_PACKAGE.test(name))).toEqual([])
    // 走到了共用的部分与档案（走法本身没有提前停下）；测试构建的探针是动态引入的另一个分块，不在其中
    expect(closure.files).toEqual(expect.arrayContaining([
      'apps/web/src/editor/editor-instance.ts',
      'apps/web/src/editor/identity/editor-authz-io.service.ts',
      'apps/web/src/editor/internal-api/common.ts',
      'apps/web/src/editor/internal-api/common-ui.ts',
      'apps/web/src/editor/change-tracking/change-counter.ts',
      'apps/web/src/editor/profile/doc-profile.ts',
      'apps/web/src/editor/profile/doc-locale.ts',
      'apps/web/src/editor/images/platform-image-io.ts',
    ]))
    expect(closure.files).not.toContain(DOC_PROBE)
    expect(closure.files).not.toContain(PROFILE_FAULT)
    expect(closure.packages).toEqual(expect.arrayContaining(['@univerjs/docs', '@univerjs/docs-ui', '@univerjs/protocol']))
  })

  it('测试构建的探针（doc-probe.ts）同样不带表格与公式的包', () => {
    const closure = staticClosure(REPO_ROOT, DOC_PROBE)
    expect(closure.unresolved).toEqual([])
    expect(closure.packages.filter(name => SHEET_PACKAGE.test(name))).toEqual([])
    expect(closure.files).toContain('apps/web/src/editor/testing/command-log.ts')
  })

  // M6-P2 S10（spec §3）：文字文档的页面自检（挂接与自检模块）只引用文字文档与共用的部分：不带表格与公式的包，也走不到表格的自检、
  // 表格的探针与表格的挂接（两类共用的部分在 selftest-session.ts、selftest-run.ts、selftest-dom.ts、selftest-autosave.ts 与会话层的 selftest-page.ts）
  it.each([DOC_SELFTEST, DOC_SELFTEST_HOOK])('文字文档的页面自检（%s）不带表格与公式的包，走不到表格的自检、探针与挂接', (start) => {
    const closure = staticClosure(REPO_ROOT, start)
    expect(closure.unresolved).toEqual([])
    expect(closure.packages.filter(name => SHEET_PACKAGE.test(name))).toEqual([])
    for (const sheet of ['apps/web/src/editor/testing/selftest.ts', 'apps/web/src/editor/testing/e2e-probe.ts', 'apps/web/src/editor/testing/selftest-capture-common.ts', 'apps/web/src/features/sheet-editor/selftest-hook.ts'])
      expect(closure.files, sheet).not.toContain(sheet)
  })

  it('文字文档的页面自检走到两类共用的部分（走法本身没有提前停下）；挂接静态走不到自检模块（动态引入的另一个分块）', () => {
    expect(staticClosure(REPO_ROOT, DOC_SELFTEST).files).toEqual(expect.arrayContaining([
      'apps/web/src/editor/testing/selftest-session.ts',
      'apps/web/src/editor/testing/selftest-run.ts',
      'apps/web/src/editor/testing/selftest-dom.ts',
      'apps/web/src/editor/testing/selftest-autosave.ts',
      'apps/web/src/editor/testing/doc-selftest-input.ts',
      'apps/web/src/editor/testing/doc-read-only-entries.ts',
    ]))
    const hook = staticClosure(REPO_ROOT, DOC_SELFTEST_HOOK).files
    expect(hook).toContain('apps/web/src/features/document-editor/testing/selftest-page.ts')
    expect(hook).not.toContain(DOC_SELFTEST)
  })

  it('测试构建的档案故障开关（profile-fault.ts，M6-P2 S9）不引用任何档案与包：两类编辑器各自交来档案的组', () => {
    const closure = staticClosure(REPO_ROOT, PROFILE_FAULT)
    expect(closure.unresolved).toEqual([])
    expect(closure.files).toEqual([PROFILE_FAULT])
    expect(closure.packages).toEqual([])
  })
})

const DOC_ENTRY = 'apps/web/src/editor/doc.ts'
const DOC_CHUNK_ROOT = 'apps/web/src/features/doc-editor/assembly.ts'

// M6-P2 S4（spec §3、§5）：适配层文字文档的公开入口与文字文档分块的根（编辑器页选中文字文档时动态引入它）
describe('文字文档的公开入口与分块的根不带表格与公式的包（M6-P2 S4 spec §3、§5）', () => {
  it.each([DOC_ENTRY, DOC_CHUNK_ROOT])('从 %s 走得到的文件引用的包里没有 sheets*、engine-formula、rpc；每一条相对引用都认得出', (start) => {
    const closure = staticClosure(REPO_ROOT, start)
    expect(closure.unresolved).toEqual([])
    expect(closure.packages.filter(name => SHEET_PACKAGE.test(name))).toEqual([])
    // 走到了文字文档编辑器（走法本身没有提前停下）；表格编辑器与适配层的表格入口都不在其中
    expect(closure.files).toContain(DOC_EDITOR)
    for (const sheet of ['apps/web/src/editor/index.ts', 'apps/web/src/editor/sheet-editor.ts'])
      expect(closure.files).not.toContain(sheet)
  })

  it('文字文档分块的根走到文字文档的页面装配与会话层，不走到表格编辑器页', () => {
    const closure = staticClosure(REPO_ROOT, DOC_CHUNK_ROOT)
    expect(closure.files).toEqual(expect.arrayContaining([
      DOC_ENTRY,
      'apps/web/src/features/doc-editor/doc-editor-page.ts',
      'apps/web/src/features/doc-editor/doc-edit-mode.ts',
      'apps/web/src/features/document-editor/index.ts',
    ]))
    expect(closure.files.filter(file => file.startsWith('apps/web/src/features/sheet-editor/'))).toEqual([])
  })
})

const EDITOR_ENTRY = 'apps/web/src/entries/editor/main.tsx'
const LOAD_ERRORS = 'apps/web/src/editor/load-errors.ts'

// M6-P2 S4（spec §3）：编辑器页的入口在知道类型之前就执行，静态走得到的部分里不能有 Univer 的包——两类编辑器都在选中时才引入
describe('编辑器页的入口不带 Univer 的包（M6-P2 S4 spec §3）', () => {
  it('从编辑器页的入口（main.tsx）静态走得到的文件不引用任何 @univerjs/ 的包', () => {
    const closure = staticClosure(REPO_ROOT, EDITOR_ENTRY)
    expect(closure.unresolved).toEqual([])
    expect(closure.packages.filter(name => name.startsWith('@univerjs/'))).toEqual([])
    // 走到了组合处（合成的 kit）、会话层的启动、两类的轻 kit 与新建表格页的轻启动（走法本身没有提前停下）；
    // 两类分块的根、新建表格页本身与适配层的两类编辑器都是动态引入的，不在其中
    expect(closure.files).toEqual(expect.arrayContaining([
      'apps/web/src/entries/editor/mount.tsx',
      'apps/web/src/entries/editor/editor-kit.ts',
      'apps/web/src/features/document-editor/start.tsx',
      'apps/web/src/features/document-editor/editor-page.ts',
      'apps/web/src/features/sheet-editor/start.tsx',
      'apps/web/src/features/sheet-editor/csv-create-page.ts',
      'apps/web/src/features/doc-editor/start.ts',
      LOAD_ERRORS,
    ]))
    for (const lazy of ['apps/web/src/features/sheet-editor/assembly.ts', 'apps/web/src/features/sheet-editor/csv-create-start.tsx', 'apps/web/src/editor/index.ts', DOC_CHUNK_ROOT, DOC_ENTRY, DOC_EDITOR])
      expect(closure.files).not.toContain(lazy)
  })

  it('适配层只转出两个加载失败的入口（load-errors.ts）只走到两个错误类型的模块，不引用任何包', () => {
    const closure = staticClosure(REPO_ROOT, LOAD_ERRORS)
    expect(closure.unresolved).toEqual([])
    expect(closure.files).toEqual(['apps/web/src/editor/doc-editor-error.ts', LOAD_ERRORS, 'apps/web/src/editor/sheet-editor-error.ts'])
    expect(closure.packages).toEqual([])
  })
})

const PREVIEW_ENTRY = 'apps/web/src/entries/history-preview/main.tsx'
const SHEET_PREVIEW = 'apps/web/src/features/history-preview/sheet-preview.ts'
const DOC_PREVIEW = 'apps/web/src/features/history-preview/doc-preview.ts'

// M6-P5 S3：历史预览同样在知道类型之后才引入那一类的编辑器
describe('历史预览按类型引入编辑器（M6-P5 S3）', () => {
  it('入口静态走得到的文件不引用任何 @univerjs/ 的包，也走不到两类分块的根与编辑器', () => {
    const closure = staticClosure(REPO_ROOT, PREVIEW_ENTRY)
    expect(closure.unresolved).toEqual([])
    expect(closure.packages.filter(name => name.startsWith('@univerjs/'))).toEqual([])
    expect(closure.files).toEqual(expect.arrayContaining([
      'apps/web/src/features/history-preview/start.tsx',
      'apps/web/src/features/history-preview/preview-controller.ts',
      'apps/web/src/features/history-preview/preview-editors.ts',
    ]))
    for (const lazy of [SHEET_PREVIEW, DOC_PREVIEW, 'apps/web/src/editor/index.ts', DOC_ENTRY])
      expect(closure.files).not.toContain(lazy)
  })

  it('文字文档的分块走到文字文档编辑器，不带表格与公式的包，也不带编辑会话与本机草稿', () => {
    const closure = staticClosure(REPO_ROOT, DOC_PREVIEW)
    expect(closure.unresolved).toEqual([])
    expect(closure.packages.filter(name => SHEET_PACKAGE.test(name))).toEqual([])
    expect(closure.files).toContain(DOC_EDITOR)
    expect(closure.files.filter(file => file.startsWith('apps/web/src/features/document-editor/') || file.startsWith('apps/web/src/features/doc-editor/') || file.startsWith('apps/web/src/shared/local-drafts/'))).toEqual([])
  })
})

describe('静态引用的走法（反例）', () => {
  const roots: string[] = []

  afterEach(() => {
    for (const root of roots.splice(0))
      rmSync(root, { recursive: true, force: true })
  })

  function project(sources: Readonly<Record<string, string>>): string {
    const root = mkdtempSync(join(tmpdir(), 'doc-editor-closure-'))
    roots.push(root)
    for (const [file, text] of Object.entries(sources)) {
      mkdirSync(dirname(join(root, file)), { recursive: true })
      writeFileSync(join(root, file), text)
    }
    return root
  }

  it('沿相对引用走到的文件里引用表格的包会报出来；多行的导入、副作用导入、再导出与行内 type 都算', () => {
    const root = project({
      'entry.ts': 'import {\n  a,\n} from \'./a.ts\'\nimport \'./side.ts\'\nexport { b } from \'./sub/b.ts\'\nimport unavailable from \'./x.svg?url&no-inline\'\n',
      'a.ts': 'import { Workbook } from \'@univerjs/sheets\'\nexport const a = Workbook\n',
      'side.ts': 'import \'@univerjs/sheets-ui/lib/index.css\'\n',
      'sub/b.ts': 'import { type IFunctionService } from \'@univerjs/engine-formula\'\nexport const b = 1\n',
      'x.svg': '<svg/>',
    })
    const closure = staticClosure(root, 'entry.ts')
    expect(closure.unresolved).toEqual([])
    expect(closure.files).toEqual(['a.ts', 'entry.ts', 'side.ts', 'sub/b.ts'])
    expect(closure.packages.filter(name => SHEET_PACKAGE.test(name))).toEqual(['@univerjs/engine-formula', '@univerjs/sheets', '@univerjs/sheets-ui/lib/index.css'])
  })

  it('整句只引类型的、动态引入的都不走；export const 里的字符串不算引用', () => {
    const root = project({
      'entry.ts': 'import type { Workbook } from \'@univerjs/sheets\'\nexport type { T } from \'./types.ts\'\nexport const later = async () => import(\'./probe.ts\')\nexport const label = \'@univerjs/rpc\'\n',
      'types.ts': 'import { FormulaEngine } from \'@univerjs/engine-formula\'\nexport type T = typeof FormulaEngine\n',
      'probe.ts': 'import { RPC } from \'@univerjs/rpc\'\nexport const probe = RPC\n',
    })
    const closure = staticClosure(root, 'entry.ts')
    expect(closure.files).toEqual(['entry.ts'])
    expect(closure.packages).toEqual([])
  })

  it('认不出的相对引用（没写扩展名、文件不在）报出来，不悄悄漏走', () => {
    const root = project({ 'entry.ts': 'import { a } from \'./a\'\nimport { b } from \'./missing.ts\'\n' })
    expect(staticClosure(root, 'entry.ts').unresolved).toEqual(['entry.ts → ./a', 'entry.ts → ./missing.ts'])
  })
})
