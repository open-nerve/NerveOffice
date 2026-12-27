// lint 规则的自测（编辑器适配层对外的边界）：谁能引用编辑器（P4 设计 §3.1）、SDK 的 DOM 标记只在 internal-api 里写、
// @univerjs/* 值引用的白名单、E2E 探针只能动态引入、页面自检与 E2E 共用的文件不引用任何模块、内部 API 只经两个出口。
// 另一半（内部符号、取注入器、引用 Univer 的写法）在 lint-rules-editor-internal.test.ts。共用的准备与时限见 lint-harness.test-support.ts
import type { RestrictedImports } from './lint-harness.test-support.ts'
import { describe, expect, it } from 'vitest'
import {
  E2E_FILE,
  EDITOR_FILE,
  INTERNAL_API_FILE,
  INTERNAL_MESSAGE,
  LINT_TIMEOUT,
  PLATFORM_ENTRY,
  prepareLint,
  PROBE_FILES,
  restrictedImports,
  restrictedSyntaxSelectors,
  WEB_FEATURE_FILE,
  WEB_FILE,
  WEB_SHARED_FILE,
  WEB_TEST_FILE,
} from './lint-harness.test-support.ts'

const { lint, rulesFor, lintAtProbe, configFor } = prepareLint({ warmUp: [WEB_FILE], probes: true })

const GUARD_FILE = 'apps/web/src/editor/read-only/read-only-guard.ts'

describe('US-M1-11 lint 规则的自测：谁能引用编辑器（P4 设计 §3.1）', () => {
  it('历史预览只有两类各自的分块根可经公开入口创建只读实例（M6-P5 S3），组装入口、控制器、列表和共享层都没有这个入口', async () => {
    const PREVIEW = 'apps/web/src/features/history-preview'
    const sheet = 'import { createSheetEditor } from \'../../editor/index.ts\'\nexport const f = createSheetEditor\n'
    const doc = 'import { createDocEditor } from \'../../editor/doc.ts\'\nexport const f = createDocEditor\n'
    const failures = 'import { DocEditorLoadError } from \'../../editor/load-errors.ts\'\nexport const f = DocEditorLoadError\n'
    expect(await rulesFor(sheet, `${PREVIEW}/sheet-preview.ts`)).not.toContain('boundaries/dependencies')
    expect(await rulesFor(doc, `${PREVIEW}/doc-preview.ts`)).not.toContain('boundaries/dependencies')
    expect(await rulesFor(failures, `${PREVIEW}/doc-preview.ts`)).not.toContain('boundaries/dependencies')
    // 各用各的入口：文字文档的分块引到表格的入口，就会带进表格与公式
    expect(await rulesFor(sheet, `${PREVIEW}/doc-preview.ts`)).toContain('boundaries/dependencies')
    expect(await rulesFor(doc, `${PREVIEW}/sheet-preview.ts`)).toContain('boundaries/dependencies')
    for (const file of [`${PREVIEW}/start.tsx`, `${PREVIEW}/preview-editors.ts`, `${PREVIEW}/preview-controller.ts`, 'apps/web/src/features/document-history/history-page.tsx']) {
      expect(await rulesFor(sheet, file), file).toContain('boundaries/dependencies')
      expect(await rulesFor(doc, file), file).toContain('boundaries/dependencies')
      expect(await rulesFor(failures, file), file).toContain('boundaries/dependencies')
    }
    // 组装入口的测试造得出真的加载失败
    expect(await rulesFor(failures, `${PREVIEW}/start.test.tsx`)).not.toContain('boundaries/dependencies')
    expect(await rulesFor(sheet.replace('/index.ts', '/sheet-editor.ts'), `${PREVIEW}/sheet-preview.ts`)).toContain('boundaries/dependencies')
  })

  it('只有编辑器页的入口与编辑器页（sheet-editor 功能）能引用编辑器，而且只经公开入口', async () => {
    const importEditor = (path: string): string => `import { createSheetEditor } from '${path}'\n\nexport const f = createSheetEditor\n`
    expect((await lintAtProbe(importEditor('../../editor/index.ts'), PROBE_FILES.editorEntry)).rules).not.toContain('boundaries/dependencies')
    expect((await lintAtProbe(importEditor('../../editor/index.ts'), PROBE_FILES.sheetEditor)).rules).not.toContain('boundaries/dependencies')
    expect((await lintAtProbe(importEditor('../../editor/sheet-editor.ts'), PROBE_FILES.editorEntry)).rules).toContain('boundaries/dependencies')
    expect((await lintAtProbe(importEditor('../../editor/sheet-editor.ts'), PROBE_FILES.sheetEditor)).rules).toContain('boundaries/dependencies')
    // 其他功能模块与平台的应用层都不能引用编辑器
    expect(await rulesFor(importEditor('../../editor/index.ts'), WEB_FEATURE_FILE)).toContain('boundaries/dependencies')
    expect(await rulesFor(importEditor('../editor/index.ts'), WEB_FILE)).toContain('boundaries/dependencies')
  })

  it('适配层按类型的公开入口（M6-P2 S4 spec §3）：只转出两个加载失败的 load-errors.ts 只给表格的轻 kit（sheet-editor 的 start.tsx）开口子', async () => {
    const code = 'import { SheetEditorLoadError } from \'../../editor/load-errors.ts\'\nexport const f = SheetEditorLoadError\n'
    expect(await rulesFor(code, 'apps/web/src/features/sheet-editor/start.tsx')).not.toContain('boundaries/dependencies')
    // 表格功能的别的文件照旧只经 index.ts；别的功能、历史预览不能引用
    expect(await rulesFor(code, 'apps/web/src/features/sheet-editor/sheet-editor-page.ts')).toContain('boundaries/dependencies')
    expect(await rulesFor(code, 'apps/web/src/features/history-preview/start.tsx')).toContain('boundaries/dependencies')
    expect(await rulesFor(code, WEB_FEATURE_FILE)).toContain('boundaries/dependencies')
    // 口子只开这一个文件：适配层的其他内部文件照旧不行
    expect(await rulesFor(code.replace('/load-errors.ts', '/sheet-editor-error.ts'), 'apps/web/src/features/sheet-editor/start.tsx')).toContain('boundaries/dependencies')
  })

  it('同上，文字文档的轻 kit（doc-editor 的 start.ts）与它的测试、组合处的测试（editor-kit.test.ts）能引用 load-errors.ts；别的文件不行', async () => {
    const code = 'import { DocEditorLoadError } from \'../../editor/load-errors.ts\'\nexport const f = DocEditorLoadError\n'
    for (const file of ['apps/web/src/features/doc-editor/start.ts', 'apps/web/src/features/doc-editor/start.test.ts', 'apps/web/src/entries/editor/editor-kit.test.ts'])
      expect(await rulesFor(code, file), file).not.toContain('boundaries/dependencies')
    for (const file of ['apps/web/src/features/doc-editor/doc-editor-page.ts', 'apps/web/src/entries/editor/editor-kit.ts', 'apps/web/src/entries/editor/mount.tsx'])
      expect(await rulesFor(code, file), file).toContain('boundaries/dependencies')
    expect(await rulesFor(code.replace('/load-errors.ts', '/doc-editor-error.ts'), 'apps/web/src/features/doc-editor/start.ts')).toContain('boundaries/dependencies')
  })

  it('文字文档的公开入口（doc.ts）只给文字文档的功能；文字文档的功能不能引用表格的 index.ts 与适配层的内部文件', async () => {
    const importDoc = (path: string): string => `import { createDocEditor } from '${path}'\nexport const f = createDocEditor\n`
    for (const file of ['apps/web/src/features/doc-editor/assembly.ts', 'apps/web/src/features/doc-editor/doc-editor-page.ts'])
      expect(await rulesFor(importDoc('../../editor/doc.ts'), file), file).not.toContain('boundaries/dependencies')
    // 表格编辑器、历史预览、别的功能、平台的应用层与编辑器页的入口都不能引用它（编辑器页的入口经文字文档的轻 kit 按需引入）
    for (const file of ['apps/web/src/features/sheet-editor/sheet-editor-page.ts', 'apps/web/src/features/history-preview/start.tsx', WEB_FEATURE_FILE])
      expect(await rulesFor(importDoc('../../editor/doc.ts'), file), file).toContain('boundaries/dependencies')
    expect(await rulesFor(importDoc('../editor/doc.ts'), WEB_FILE)).toContain('boundaries/dependencies')
    expect((await lintAtProbe(importDoc('../../editor/doc.ts'), PROBE_FILES.editorEntry)).rules).toContain('boundaries/dependencies')
    // 文字文档的功能经别的路径都不行：表格的 index.ts、适配层的内部文件
    expect(await rulesFor('import { createSheetEditor } from \'../../editor/index.ts\'\nexport const f = createSheetEditor\n', 'apps/web/src/features/doc-editor/assembly.ts')).toContain('boundaries/dependencies')
    expect(await rulesFor(importDoc('../../editor/doc-editor.ts'), 'apps/web/src/features/doc-editor/assembly.ts')).toContain('boundaries/dependencies')
  })

  it('文字文档的轻 kit（doc-editor 的 start.ts）只引 doc.ts 的类型：值引用报错，只引类型照常（S11 审查 B M-3）', async () => {
    const valueImport = 'import { createDocEditor } from \'../../editor/doc.ts\'\nexport const f = createDocEditor\n'
    const typeImport = 'import type { ImageInputState } from \'../../editor/doc.ts\'\nexport type State = ImageInputState\n'
    const report = await lint(valueImport, 'apps/web/src/features/doc-editor/start.ts')
    expect(report.rules).toContain('boundaries/dependencies')
    expect(report.messages.join('\n')).toContain('只引 editor/doc.ts 的类型')
    expect(await rulesFor(typeImport, 'apps/web/src/features/doc-editor/start.ts')).not.toContain('boundaries/dependencies')
    // 只收紧这一个文件：分块里的文件照常能值引用
    expect(await rulesFor(valueImport, 'apps/web/src/features/doc-editor/assembly.ts')).not.toContain('boundaries/dependencies')
  })
}, LINT_TIMEOUT)

describe('US-M1-11 lint 规则的自测：SDK 的 DOM 标记（data-u-comp）只在 internal-api 里写（P3 审查 A8）', () => {
  const DOM_MARKER_MESSAGE = 'SDK 的 DOM 标记（data-u-comp）只在 apps/web/src/editor/internal-api/ 里写并登记'
  const codes = [
    'export const selector = \'[data-u-comp="formula-bar"]\'\n',
    'export const selector = `[data-u-comp="formula-bar"]`\n',
    `export const selector = \`[data-u-comp="\${String(1)}"]\`\n`,
    'export function comp(element: HTMLElement): string | undefined {\n  return element.dataset.uComp\n}\n',
    'export function comp(element: HTMLElement): string | null {\n  return element.getAttribute(\'data-u-comp\')\n}\n',
  ]
  const jsx = 'export function Fake() {\n  return <div data-u-comp="formula-bar" />\n}\n'

  it.each(['apps/web/src/editor/sheet-editor.ts', 'apps/web/src/editor/read-only/formula-bar.ts', WEB_FEATURE_FILE, WEB_SHARED_FILE, WEB_FILE, PLATFORM_ENTRY, 'apps/web/src/shared/ui/dialog.tsx'])('编辑器、平台代码、入口与弹窗的文件里的字符串、模板、JSX 属性与 dataset.uComp 都失败：%s', async (file) => {
    for (const code of file.endsWith('.tsx') ? [...codes, jsx] : codes) {
      const report = await lint(code, file)
      expect(report.rules, code).toContain('no-restricted-syntax')
      expect(report.messages.join('\n'), code).toContain(DOM_MARKER_MESSAGE)
    }
  })

  // internal-api（逐项登记的出口）与测试代码（按 SDK 的结构造元素）不受限
  it.each(['apps/web/src/editor/internal-api/dom-markers.ts', 'apps/web/src/editor/read-only/formula-bar.test.ts', WEB_TEST_FILE])('internal-api 与测试代码不受限：%s', async (file) => {
    for (const code of codes)
      expect((await lint(code, file)).messages.join('\n'), code).not.toContain(DOM_MARKER_MESSAGE)
  })

  it('只是含有相近字样的普通字符串不算', async () => {
    expect((await lint('export const word = \'uComposer data-u-component-x\'\n', WEB_FEATURE_FILE)).messages.join('\n')).not.toContain(DOM_MARKER_MESSAGE)
  })
}, LINT_TIMEOUT)

describe('US-M1-11 lint 规则的自测：对 @univerjs/* 的值引用只允许白名单里的公开符号（M2-P6 复核 F4）', () => {
  const PUBLIC_VALUE_MESSAGE = '对 @univerjs/* 的值引用只允许白名单（eslint.config.ts 的 UNIVER_PUBLIC_VALUES）里的公开符号'
  /** 编辑器里 internal-api 与测试代码之外的几类文件：编辑器的组装、只读守卫、测试构建的探针、公式 Worker */
  const OUTSIDE_INTERNAL_API = [EDITOR_FILE, GUARD_FILE, 'apps/web/src/editor/testing/e2e-probe.ts', 'apps/web/src/editor/workers/formula.worker.ts']

  it('白名单里的通过：插件类、Univer 与 FUniver、枚举、mergeLocales、主题、语言包的默认导出；副作用导入（Facade、样式）不受限', async () => {
    const code = [
      'import { CommandType, LifecycleStages, LocaleType, LogLevel, mergeLocales, Univer } from \'@univerjs/core\'',
      'import { FUniver } from \'@univerjs/core/facade\'',
      'import { DeviceInputEventType, UniverRenderEnginePlugin } from \'@univerjs/engine-render\'',
      'import { UniverRemoteSheetsFormulaPlugin, UniverSheetsFormulaPlugin } from \'@univerjs/sheets-formula\'',
      'import SheetsZhCN from \'@univerjs/sheets/locale/zh-CN\'',
      'import { defaultTheme } from \'@univerjs/themes\'',
      'import { KeyCode, UniverUIPlugin } from \'@univerjs/ui\'',
      'import \'@univerjs/sheets/facade\'',
      'import \'@univerjs/sheets-filter/facade\'',
      'import \'@univerjs/design/lib/index.css\'',
      '',
      'export const used = [CommandType, LifecycleStages, LocaleType, LogLevel, mergeLocales, Univer, FUniver, DeviceInputEventType, UniverRenderEnginePlugin, UniverRemoteSheetsFormulaPlugin, UniverSheetsFormulaPlugin, SheetsZhCN, defaultTheme, KeyCode, UniverUIPlugin]',
      '',
    ].join('\n')
    for (const file of OUTSIDE_INTERNAL_API)
      expect(await rulesFor(code, file), file).not.toContain('no-restricted-imports')
  })

  // 没登记的内部符号报错：命名导入、改名、默认导入、命名空间导入、再导出与 export * 都算，没列出的包与包里没列出的出口也算
  it.each([
    // 原反例的 SheetPermissionCheckController 已在 M5 登记；换成仍未登记的权限初始化控制器，保持值/类型边界的对照。
    ['命名导入', 'import { SheetPermissionInitController } from \'@univerjs/sheets\'\n\nexport const c = SheetPermissionInitController\n'],
    ['改名', 'import { ICommandService as Commands } from \'@univerjs/core\'\n\nexport const c = Commands\n'],
    ['ui 包里的服务', 'import { ILayoutService } from \'@univerjs/ui\'\n\nexport const s = ILayoutService\n'],
    ['默认导入', 'import Sheets from \'@univerjs/sheets\'\n\nexport const s = Sheets\n'],
    ['命名空间导入', 'import * as filter from \'@univerjs/sheets-filter\'\n\nexport const f = filter\n'],
    ['再导出', 'export { SheetPermissionInitController } from \'@univerjs/sheets\'\n'],
    ['export *', 'export * from \'@univerjs/sheets-filter\'\n'],
    ['包里没列出的出口', 'import { FRange } from \'@univerjs/sheets/facade\'\n\nexport const r = FRange\n'],
    ['没列出的包', 'import { UniverSheetsTablePlugin } from \'@univerjs/sheets-table\'\n\nexport const p = UniverSheetsTablePlugin\n'],
    ['语言包的命名导出', 'import { zhCN } from \'@univerjs/sheets/locale/zh-CN\'\n\nexport const l = zhCN\n'],
  ])('没登记的值引用报错：%s', async (_kind, code) => {
    for (const file of OUTSIDE_INTERNAL_API) {
      const report = await lint(code, file)
      expect(report.rules, file).toContain('no-restricted-imports')
      expect(report.messages.join('\n'), file).toContain(PUBLIC_VALUE_MESSAGE)
    }
  })

  it('登记过的内部符号的值引用：清单与白名单各报一条', async () => {
    const registered = await lint('import { IPermissionService } from \'@univerjs/core\'\n\nexport const s = IPermissionService\n', EDITOR_FILE)
    expect(registered.messages.join('\n')).toContain(INTERNAL_MESSAGE)
    expect(registered.messages.join('\n')).toContain(PUBLIC_VALUE_MESSAGE)
  })

  it.each(OUTSIDE_INTERNAL_API)('类型引用通过（没登记的内部符号的类型、没列出的出口的类型、export type）：%s', async (file) => {
    const types = [
      'import type { SheetPermissionInitController } from \'@univerjs/sheets\'\n\nexport type C = SheetPermissionInitController\n',
      'import type { IShortcutItem } from \'@univerjs/ui\'\n\nexport type S = IShortcutItem\n',
      'import type { FRange } from \'@univerjs/sheets/facade\'\n\nexport type R = FRange\n',
      // 命名空间的类型导入：包里有登记过的内部符号时（例如 @univerjs/sheets）仍由清单拦下，见下面
      'import type * as Filter from \'@univerjs/sheets-filter\'\n\nexport type F = Filter.FilterModel\n',
      'export type { ICommandInfo } from \'@univerjs/core\'\n',
    ]
    for (const code of types)
      expect(await rulesFor(code, file), code).not.toContain('no-restricted-imports')
  })

  it('登记过的内部符号的类型仍由清单拦下', async () => {
    for (const code of ['import type { SheetPermissionCheckController } from \'@univerjs/sheets\'\n\nexport type C = SheetPermissionCheckController\n', 'import type { IUndoRedoService } from \'@univerjs/core\'\n\nexport type U = IUndoRedoService\n', 'import type * as Sheets from \'@univerjs/sheets\'\n\nexport type W = Sheets.SheetInterceptorService\n']) {
      const registeredType = await lint(code, EDITOR_FILE)
      expect(registeredType.messages.join('\n'), code).toContain(INTERNAL_MESSAGE)
      expect(registeredType.messages.join('\n'), code).not.toContain(PUBLIC_VALUE_MESSAGE)
    }
  })

  it('internal-api 里不受限；测试代码不受白名单限制（登记过的内部符号仍由清单拦下）', async () => {
    const unregistered = 'import { SheetPermissionInitController } from \'@univerjs/sheets\'\nimport { ICommandService } from \'@univerjs/core\'\n\nexport const used = [SheetPermissionInitController, ICommandService]\n'
    for (const file of [INTERNAL_API_FILE, 'apps/web/src/editor/internal-api/ui.ts'])
      expect(await rulesFor(unregistered, file), file).not.toContain('no-restricted-imports')
    const testFile = 'apps/web/src/editor/read-only/freeze-handles.test.ts'
    expect(await rulesFor('import { createInterceptorKey, InterceptorManager } from \'@univerjs/core\'\n\nexport const used = [createInterceptorKey, InterceptorManager]\n', testFile)).not.toContain('no-restricted-imports')
    expect((await lint('import { IPermissionService } from \'@univerjs/core\'\n\nexport const s = IPermissionService\n', testFile)).messages.join('\n')).toContain(INTERNAL_MESSAGE)
  })

  it('编辑器里 internal-api 与测试代码之外的每个文件都带着白名单；internal-api 与测试代码没有', async () => {
    const allowed = (paths: RestrictedImports['paths']): string[] => (paths ?? []).filter(path => 'allowImportNames' in path).map(path => path.name)
    for (const file of [...OUTSIDE_INTERNAL_API, 'apps/web/src/editor/index.ts', 'apps/web/src/editor/profile/sheet-profile.ts', 'apps/web/src/editor/profile/locale.ts']) {
      const names = allowed(restrictedImports(await configFor(file)).paths)
      expect(names, file).toEqual(expect.arrayContaining(['@univerjs/core', '@univerjs/core/facade', '@univerjs/sheets', '@univerjs/ui']))
    }
    for (const file of [INTERNAL_API_FILE, 'apps/web/src/editor/read-only/read-only-guard.test.ts', 'apps/web/src/editor/testing/e2e-probe.test.ts'])
      expect(allowed(restrictedImports(await configFor(file)).paths), file).toEqual([])
  })
}, LINT_TIMEOUT)

describe('US-M1-11 lint 规则的自测：编辑器的 E2E 探针（editor/testing/**）只能动态引入（M2-P6 复核 F5）', () => {
  const PROBE_MESSAGE = '编辑器的 E2E 探针（editor/testing/**）只在测试构建里，只能经动态 import() 引入'
  const RULE = 'ts/no-restricted-imports'

  it('静态导入、import type、副作用导入、再导出与 export * 都报错：编辑器的组装、公开入口、只读守卫与 internal-api 都一样', async () => {
    const cases: (readonly [string, string])[] = [
      [EDITOR_FILE, 'import { installEditorProbe } from \'./testing/e2e-probe.ts\'\n\nexport const install = installEditorProbe\n'],
      [EDITOR_FILE, 'import type { EditorProbe } from \'./testing/e2e-probe.ts\'\n\nexport type P = EditorProbe\n'],
      [EDITOR_FILE, 'import \'./testing/probe-facades.ts\'\n\nexport const a = 1\n'],
      ['apps/web/src/editor/index.ts', 'export { installEditorProbe } from \'./testing/e2e-probe.ts\'\n'],
      ['apps/web/src/editor/index.ts', 'export * from \'./testing/e2e-probe.ts\'\n'],
      [GUARD_FILE, 'import \'../testing/probe-facades.ts\'\n\nexport const a = 1\n'],
      [INTERNAL_API_FILE, 'export { installEditorProbe } from \'../testing/e2e-probe.ts\'\n'],
      // 大小写不同（不区分大小写的文件系统上照样找得到）
      [EDITOR_FILE, 'import \'./Testing/probe-facades.ts\'\n\nexport const a = 1\n'],
    ]
    for (const [file, code] of cases) {
      const report = await lint(code, file)
      expect(report.rules, `${file}\n${code}`).toContain(RULE)
      expect(report.messages.join('\n'), `${file}\n${code}`).toContain(PROBE_MESSAGE)
    }
  })

  it('动态 import() 通过；testing/ 里的文件之间照常静态引用；测试代码不受限；同一份限制里仍拦着测试与测试辅助', async () => {
    const load = 'export async function load(): Promise<unknown> {\n  return import(\'./testing/e2e-probe.ts\')\n}\n'
    expect(await rulesFor(load, EDITOR_FILE)).not.toContain(RULE)
    expect(await rulesFor('import \'./probe-facades.ts\'\n\nexport const a = 1\n', 'apps/web/src/editor/testing/e2e-probe.ts')).not.toContain(RULE)
    expect(await rulesFor('import { installEditorProbe } from \'./testing/e2e-probe.ts\'\n\nexport const install = installEditorProbe\n', 'apps/web/src/editor/sheet-editor.test.ts')).not.toContain(RULE)
    // 这一块覆盖了 nerve/test-code-only-in-tests 的同名规则：测试辅助照样拦下
    const report = await lint('import { UNIT } from \'./change-tracking/formula-sequences.test-support.ts\'\n\nexport const unit = UNIT\n', EDITOR_FILE)
    expect(report.rules).toContain(RULE)
    expect(report.messages.join('\n')).toContain('测试与测试辅助')
    // 别的目录里叫 testing 的包名不算（只认路径里的 testing 这一段）
    expect(await rulesFor('import { render } from \'@testing-library/react\'\n\nexport const r = render\n', EDITOR_FILE)).not.toContain(RULE)
  })
}, LINT_TIMEOUT)

describe('US-M1-11 lint 规则的自测：页面自检与 E2E 共用的文件不引用任何模块（M3-P2 设计 §3.5，nerve/editor-testing-shared）', () => {
  const SHARED_FILES = ['read-only-entries.ts', 'content-compare.ts', 'selftest-report.ts', 'switch-timing.ts', 'autosave-control.ts', 'handover-log.ts', 'rebuild-calculation-gate.ts', 'ime-records.ts'].map(file => `apps/web/src/editor/testing/${file}`)
  const REPORT_FILE = 'apps/web/src/editor/testing/selftest-report.ts'

  it('静态导入、import type、再导出都报错：同目录的文件、编辑器的公开入口、别的包都算', async () => {
    const cases: (readonly [string, string])[] = [
      ...SHARED_FILES.map(file => [file, 'import { probe } from \'./e2e-probe.ts\'\n\nexport const p = probe\n'] as const),
      [REPORT_FILE, 'import type { SheetEditor } from \'../index.ts\'\n\nexport type E = SheetEditor\n'],
      [REPORT_FILE, 'export * from \'zod\'\n'],
    ]
    for (const [file, code] of cases) {
      const report = await lint(code, file)
      expect(report.rules, `${file}\n${code}`).toContain('ts/no-restricted-imports')
      expect(report.messages.join('\n'), `${file}\n${code}`).toContain('页面自检与 E2E 共用的文件（SELFTEST_SHARED_FILES）不引用任何模块：')
    }
  })

  it('动态 import() 同样报错（复验 C3：受限导入只看声明）：同目录的文件、web 的模块、别的包都算；在编辑器的整组限制之上只加了这一条，testing/ 里别的文件照常', async () => {
    const load = (source: string): string => `export async function load(): Promise<unknown> {\n  return import('${source}')\n}\n`
    const cases: (readonly [string, string])[] = [
      ...SHARED_FILES.map(file => [file, './e2e-probe.ts'] as const),
      [REPORT_FILE, '../../shared/api/index.ts'],
      [REPORT_FILE, 'zod'],
    ]
    for (const [file, source] of cases) {
      const report = await lint(load(source), file)
      expect(report.rules, `${file} ${source}`).toContain('no-restricted-syntax')
      expect(report.messages.join('\n'), `${file} ${source}`).toContain('页面自检与 E2E 共用的文件（SELFTEST_SHARED_FILES）不引用任何模块，动态 import() 也不行')
    }
    const others = restrictedSyntaxSelectors(await configFor('apps/web/src/editor/testing/e2e-probe.ts'))
    expect(others).not.toContain('ImportExpression')
    for (const file of SHARED_FILES)
      expect(restrictedSyntaxSelectors(await configFor(file)), file).toEqual([...others, 'ImportExpression'])
  })

  it('E2E 可以引用这些文件（例如 DEF-013 记录的转换 ime-records.ts，M6-P3 S2）；testing/ 里别的文件不行（例如页面自检的驱动 doc-selftest-input.ts）', async () => {
    const from = (file: string, name: string): string => `import { ${name} } from '../../../../apps/web/src/editor/testing/${file}'\n\nexport const f = ${name}\n`
    expect(await rulesFor(from('ime-records.ts', 'imeReplayOf'), E2E_FILE)).not.toContain('boundaries/dependencies')
    expect(await rulesFor(from('doc-selftest-input.ts', 'typeText'), E2E_FILE)).toContain('boundaries/dependencies')
  })
}, LINT_TIMEOUT)

describe('US-M1-11 lint 规则的自测：内部 API 只经四个出口引用：internal-api/index.ts、ui.ts 与不连带表格包的 common.ts、common-ui.ts（M2-P6 复验 N4，M6-P2 S3）', () => {
  const EXITS_MESSAGE = '内部 API 只经四个出口引用：internal-api/index.ts、ui.ts、common.ts 与 common-ui.ts'
  const RULE = 'import-x/no-restricted-paths'

  it('internal-api 之外引用里面别的文件报错：静态导入、import type、再导出与动态 import() 都算，路径换个写法也一样，测试代码也不例外', async () => {
    const cases: (readonly [string, string])[] = [
      // 复验者的变异：只读守卫绕过出口，直接引用 formula-protocol.ts
      [GUARD_FILE, 'import { FORMULA_PROTOCOL } from \'../internal-api/formula-protocol.ts\'\n\nexport const p = FORMULA_PROTOCOL\n'],
      [GUARD_FILE, 'import type { FORMULA_PROTOCOL } from \'../internal-api/formula-protocol.ts\'\n\nexport type P = typeof FORMULA_PROTOCOL\n'],
      [EDITOR_FILE, 'export { injectorOf } from \'./internal-api/injector.ts\'\n'],
      [EDITOR_FILE, 'export async function load(): Promise<unknown> {\n  return import(\'./internal-api/dom-markers.ts\')\n}\n'],
      [GUARD_FILE, 'import { FORMULA_PROTOCOL } from \'../internal-api/./formula-protocol.ts\'\n\nexport const p = FORMULA_PROTOCOL\n'],
      [GUARD_FILE, 'import { FORMULA_PROTOCOL } from \'../read-only/../internal-api/formula-protocol.ts\'\n\nexport const p = FORMULA_PROTOCOL\n'],
      [GUARD_FILE, 'import { INTERNAL_API_REGISTRY } from \'../internal-api/registry.ts\'\n\nexport const r = INTERNAL_API_REGISTRY\n'],
      ['apps/web/src/editor/read-only/read-only-guard.test.ts', 'import { FORMULA_PROTOCOL } from \'../internal-api/formula-protocol.ts\'\n\nexport const p = FORMULA_PROTOCOL\n'],
    ]
    for (const [file, code] of cases) {
      const report = await lint(code, file)
      expect(report.rules, `${file}\n${code}`).toContain(RULE)
      expect(report.messages.join('\n'), `${file}\n${code}`).toContain(EXITS_MESSAGE)
    }
  })

  it('四个出口照常引用；internal-api 里的文件之间照常引用', async () => {
    const exits = [
      'import { FORMULA_PROTOCOL } from \'../internal-api/index.ts\'\n\nexport const p = FORMULA_PROTOCOL\n',
      'import { IEditorService } from \'../internal-api/ui.ts\'\n\nexport const s = IEditorService\n',
      'import { createResourceLoadGuard } from \'../internal-api/common.ts\'\n\nexport const g = createResourceLoadGuard\n',
      'import { imageServiceOverride } from \'../internal-api/common-ui.ts\'\n\nexport const o = imageServiceOverride\n',
    ]
    for (const code of exits)
      expect(await rulesFor(code, GUARD_FILE), code).not.toContain(RULE)
    expect(await rulesFor('export { FORMULA_PROTOCOL } from \'./formula-protocol.ts\'\n', INTERNAL_API_FILE)).not.toContain(RULE)
  })
}, LINT_TIMEOUT)
