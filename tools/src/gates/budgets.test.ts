import type { BuildOutput, EntryBudget, LazyPageBudget, ViteManifest, WorkerBudget } from './budgets.ts'
import { describe, expect, it } from 'vitest'
import { checkBudgets, checkLazyPageBudgets, entryWorkers, initialFiles, lazyPageFiles, reachableFiles, workerClosure } from './budgets.ts'
import { ENTRY_BUDGETS, LAZY_PAGE_BUDGETS } from './policy.ts'

const MANIFEST: ViteManifest = {
  'index.html': { file: 'assets/index.js', isEntry: true, imports: ['_shared.js'], css: ['assets/index.css'] },
  '_shared.js': { file: 'assets/shared.js', imports: ['_deep.js'], css: ['assets/shared.css'] },
  '_deep.js': { file: 'assets/deep.js' },
  // 只被动态加载的块（manifest 里在 dynamicImports，不在 imports）
  'src/lazy.ts': { file: 'assets/lazy.js' },
  // 编辑器页的入口块创建公式 Worker：Vite 把 Worker 的产物列在 assets 里
  'editor.html': { file: 'assets/editor.js', isEntry: true, imports: ['_shared.js'], dynamicImports: ['src/lazy.ts'], assets: ['assets/formula.worker-AbC_12xy.js', 'assets/logo-Q1.png'] },
}

const SIZES: Record<string, number> = {
  'assets/index.js': 10_000,
  'assets/shared.js': 20_000,
  'assets/deep.js': 5_000,
  'assets/lazy.js': 900_000,
  'assets/editor.js': 1_000,
  'assets/formula.worker-AbC_12xy.js': 7_000,
  'assets/worker-chunk-X1.js': 3_000,
}

/** 产物的内容：编辑器的入口块创建公式 Worker，Worker 静态引用一个块、动态加载一个块 */
const TEXTS: Record<string, string> = {
  'assets/editor.js': 'const w=new Worker(new URL(`/assets/formula.worker-AbC_12xy.js`,``+import.meta.url),{type:`module`})',
  'assets/formula.worker-AbC_12xy.js': 'import{a as e}from"./worker-chunk-X1.js";e();import("./worker-lazy-L1.js")',
  'assets/worker-chunk-X1.js': 'export const a=()=>1',
  'assets/worker-lazy-L1.js': 'export const b=2',
}

/** 产物里的全部脚本：构建清单里的块、公式 Worker 与它的块 */
const FILES = ['assets/index.js', 'assets/shared.js', 'assets/deep.js', 'assets/lazy.js', 'assets/editor.js', 'assets/formula.worker-AbC_12xy.js', 'assets/worker-chunk-X1.js', 'assets/worker-lazy-L1.js', 'assets/index.css', 'assets/logo-Q1.png']

const OUTPUT: BuildOutput = { files: FILES, gzipSize: file => SIZES[file] ?? 0, readText: file => TEXTS[file] ?? '' }

const budget = (entry: string, maxGzipBytes: number): EntryBudget => ({ entry, label: '平台页面', maxGzipBytes, reason: '测试' })
const workerBudget = (worker: string, maxGzipBytes: number): WorkerBudget => ({ entry: 'editor.html', worker, label: '公式 Worker', maxGzipBytes, reason: '测试' })
/** 编辑器页与它的公式 Worker 的预算都足够：只看平台页面的结果 */
const editorBudget = budget('editor.html', 10_000_000)
const formulaBudget = workerBudget('formula.worker', 10_000_000)

describe('US-M1-11 首屏 JS 的体积预算', () => {
  it('首屏的文件：入口块与它静态引用的块（递归），不含动态加载的块；共用的块只算一次', () => {
    expect(initialFiles(MANIFEST, 'index.html')).toEqual(['assets/deep.js', 'assets/index.js', 'assets/shared.js'])
    expect(initialFiles(MANIFEST, 'missing.html')).toBeUndefined()
  })

  it('入口能加载到的全部文件：首屏的块、动态加载的块与样式', () => {
    expect(reachableFiles(MANIFEST, 'editor.html')).toEqual(['assets/deep.js', 'assets/editor.js', 'assets/lazy.js', 'assets/shared.css', 'assets/shared.js'])
    expect(reachableFiles(MANIFEST, 'missing.html')).toEqual([])
  })

  it('不超过预算：通过，并给出实测值', () => {
    const result = checkBudgets(MANIFEST, [budget('index.html', 35_000), editorBudget], [formulaBudget], OUTPUT)
    expect(result.violations).toEqual([])
    expect(result.notes[0]).toContain('34.2 KiB')
  })

  it('超过预算：违规', () => {
    const result = checkBudgets(MANIFEST, [budget('index.html', 34_999), editorBudget], [formulaBudget], OUTPUT)
    expect(result.violations.map(v => v.rule)).toEqual(['budgets/exceeded'])
  })

  it('完整闭包预算包括延迟 JS、去重共享块，保留独立的首屏文件数限制', () => {
    const full: EntryBudget = { ...editorBudget, maxGzipBytes: 26_000, maxReachableGzipBytes: 925_999, maxInitialFiles: 3 }
    const result = checkBudgets(MANIFEST, [budget('index.html', 35_000), full], [formulaBudget], OUTPUT)
    expect(result.violations).toEqual([expect.objectContaining({ rule: 'budgets/exceeded', subject: 'editor.html' })])
    expect(result.notes[2]).toContain('完整闭包 JS')
    expect(checkBudgets(MANIFEST, [budget('index.html', 35_000), { ...full, maxReachableGzipBytes: 926_000 }], [formulaBudget], OUTPUT).violations).toEqual([])
  })

  it('首屏文件数的上限（M2-P6 复核第三批 S-b）：不超过时通过；超过时违规、列出全部文件，体积还在预算之内也一样；不设上限时只看体积', () => {
    const limited = (maxInitialFiles: number): EntryBudget => ({ ...budget('index.html', 35_000), maxInitialFiles })
    expect(checkBudgets(MANIFEST, [limited(3), editorBudget], [formulaBudget], OUTPUT).violations).toEqual([])
    const exceeded = checkBudgets(MANIFEST, [limited(2), editorBudget], [formulaBudget], OUTPUT)
    expect(exceeded.violations).toEqual([expect.objectContaining({ rule: 'budgets/too-many-files', subject: 'index.html' })])
    expect(exceeded.violations[0]?.detail).toContain('首屏有 3 个 JS 文件（assets/deep.js、assets/index.js、assets/shared.js），上限 2 个')
    // 体积照常报出
    expect(exceeded.notes[0]).toContain('34.2 KiB')
    expect(checkBudgets(MANIFEST, [budget('index.html', 35_000), editorBudget], [formulaBudget], OUTPUT).violations).toEqual([])
  })

  it('平台首屏 182 KiB（M6-P2 react-router 8.5.3 的安全升级，需求方 2026-12-03 决定），三入口共享关系限为 3 个文件；编辑器页、历史预览的入口都只算类型未知时的首屏（M6-P2 S4、M6-P5 S3）；历史预览的完整闭包另外计量', () => {
    expect(ENTRY_BUDGETS.find(entry => entry.entry === 'index.html')).toMatchObject({ maxInitialFiles: 3, maxGzipBytes: 182 * 1024 })
    expect(ENTRY_BUDGETS.find(entry => entry.entry === 'editor.html')).toMatchObject({ label: '编辑器页（类型未知时）', maxGzipBytes: 300 * 1024 })
    expect(ENTRY_BUDGETS.find(entry => entry.entry === 'history-preview.html')).toMatchObject({ label: '历史只读预览（类型未知时）', maxGzipBytes: 300 * 1024, maxReachableGzipBytes: 3300 * 1024 })
  })

  it('预算指向的入口不存在：违规（预算表要跟着入口一起改）', () => {
    const manifest: ViteManifest = { 'index.html': { file: 'assets/index.js', isEntry: true } }
    const result = checkBudgets(manifest, [budget('index.html', 1_000_000), budget('platform.html', 1)], [], { ...OUTPUT, files: ['assets/index.js'], gzipSize: () => 0 })
    expect(result.violations.map(v => v.rule)).toEqual(['budgets/missing-entry'])
  })

  it('构建清单里的入口没有预算：违规（新增入口时一起定下预算，复验 RA5）', () => {
    const manifest: ViteManifest = { 'index.html': { file: 'assets/index.js', isEntry: true }, 'report.html': { file: 'assets/report.js', isEntry: true } }
    const result = checkBudgets(manifest, [budget('index.html', 1_000_000)], [], { ...OUTPUT, files: ['assets/index.js', 'assets/report.js'] })
    expect(result.violations).toEqual([expect.objectContaining({ rule: 'budgets/unbudgeted-entry', subject: 'report.html' })])
  })

  it('构建清单里的块引用了清单里没有的块：违规（它的体积无从计入预算，不能静默跳过）', () => {
    const manifest: ViteManifest = {
      'index.html': { file: 'assets/index.js', isEntry: true, imports: ['_gone.js'], dynamicImports: ['src/gone-lazy.ts'] },
    }
    const result = checkBudgets(manifest, [budget('index.html', 1_000_000)], [], { ...OUTPUT, files: ['assets/index.js'] })
    expect(result.violations).toEqual([
      expect.objectContaining({ rule: 'budgets/missing-chunk', subject: 'index.html → _gone.js' }),
      expect.objectContaining({ rule: 'budgets/missing-chunk', subject: 'index.html → src/gone-lazy.ts' }),
    ])
  })
})

describe('US-M1-11 入口创建的 Worker 的体积预算（P4 设计 §3.9）', () => {
  const entryBudgets = [budget('index.html', 10_000_000), editorBudget]

  it('按构建清单找到入口能加载到的块创建的 Worker（块的 assets 里的脚本；图片不算）', () => {
    expect(entryWorkers(MANIFEST, 'editor.html')).toEqual(['assets/formula.worker-AbC_12xy.js'])
    expect(entryWorkers(MANIFEST, 'index.html')).toEqual([])
    expect(entryWorkers(MANIFEST, 'missing.html')).toEqual([])
  })

  it('Worker 的产物与它引用的块：首屏按静态引用；要全部能加载到的产物时连同动态加载的块', () => {
    expect(workerClosure('assets/formula.worker-AbC_12xy.js', OUTPUT.readText)).toEqual(['assets/formula.worker-AbC_12xy.js', 'assets/worker-chunk-X1.js'])
    expect(workerClosure('assets/formula.worker-AbC_12xy.js', OUTPUT.readText, true)).toEqual(['assets/formula.worker-AbC_12xy.js', 'assets/worker-chunk-X1.js', 'assets/worker-lazy-L1.js'])
  })

  it('不超过预算：通过，并给出实测值；超过：违规', () => {
    const passed = checkBudgets(MANIFEST, entryBudgets, [workerBudget('formula.worker', 10_000)], OUTPUT)
    expect(passed.violations).toEqual([])
    expect(passed.notes).toContain('公式 Worker（formula.worker）首屏 JS 9.8 KiB / 预算 10 KiB（gzip，2 个文件）')
    const exceeded = checkBudgets(MANIFEST, entryBudgets, [workerBudget('formula.worker', 9_999)], OUTPUT)
    expect(exceeded.violations.map(v => v.rule)).toEqual(['budgets/exceeded'])
  })

  it('入口能加载到的块没有创建这个 Worker：违规（预算表要跟着 Worker 一起改）', () => {
    const result = checkBudgets(MANIFEST, entryBudgets, [formulaBudget, workerBudget('image.worker', 1)], OUTPUT)
    expect(result.violations.map(v => v.rule)).toEqual(['budgets/missing-worker'])
  })

  it('产物里没有归属的脚本（例如 Worker 里再创建的 Worker）：违规（复验 SA5）', () => {
    const output: BuildOutput = { ...OUTPUT, files: [...FILES, 'assets/nested.worker-N1n2N3n4.js'] }
    const result = checkBudgets(MANIFEST, entryBudgets, [formulaBudget], output)
    expect(result.violations).toEqual([expect.objectContaining({ rule: 'budgets/unattributed-script', subject: 'assets/nested.worker-N1n2N3n4.js' })])
  })

  it('同一个预算匹配到两个同名的产物：违规，不只量其中一个（复验 TA8）', () => {
    // 另一个很小的同名产物按名字排在前面；真正的公式 Worker 超出预算
    const manifest: ViteManifest = { ...MANIFEST, 'editor.html': { ...MANIFEST['editor.html'] ?? { file: '' }, assets: ['assets/formula.worker-AAAAAAAA.js', 'assets/formula.worker-AbC_12xy.js'] } }
    const output: BuildOutput = { ...OUTPUT, files: [...FILES, 'assets/formula.worker-AAAAAAAA.js'], gzipSize: file => file === 'assets/formula.worker-AbC_12xy.js' ? 20_000_000 : OUTPUT.gzipSize(file) }
    const result = checkBudgets(manifest, entryBudgets, [formulaBudget], output)
    expect(result.violations).toEqual([expect.objectContaining({ rule: 'budgets/ambiguous-worker', subject: 'formula.worker' })])
    expect(result.violations[0]?.detail).toContain('assets/formula.worker-AAAAAAAA.js、assets/formula.worker-AbC_12xy.js')
  })

  it('名字以登记的 Worker 开头的另一个 Worker 不算登记过（复验 SA9）', () => {
    const manifest: ViteManifest = { ...MANIFEST, 'editor.html': { ...MANIFEST['editor.html'] ?? { file: '' }, assets: ['assets/formula.worker-extra-Z9z8Z7z6.js'] } }
    const output: BuildOutput = { ...OUTPUT, files: [...FILES.filter(file => !file.includes('formula.worker') && !file.includes('worker-')), 'assets/formula.worker-extra-Z9z8Z7z6.js'] }
    const result = checkBudgets(manifest, entryBudgets, [formulaBudget], output)
    expect(result.violations.map(v => v.rule).sort()).toEqual(['budgets/missing-worker', 'budgets/unbudgeted-worker'])
  })

  it('没有登记预算的 Worker：首屏块创建的、?worker 写法的与动态加载的块创建的都违规（审查 A 路建议 B2，复验 RA5）', () => {
    const manifest: ViteManifest = {
      ...MANIFEST,
      'editor.html': { ...MANIFEST['editor.html'] ?? { file: '' }, assets: ['assets/formula.worker-AbC_12xy.js', 'assets/sync.worker-Z9.js'] },
      'src/lazy.ts': { file: 'assets/lazy.js', assets: ['assets/lazy.worker-K2.js'] },
    }
    const result = checkBudgets(manifest, entryBudgets, [formulaBudget], OUTPUT)
    expect(result.violations).toEqual([
      expect.objectContaining({ rule: 'budgets/unbudgeted-worker', subject: 'assets/lazy.worker-K2.js' }),
      expect.objectContaining({ rule: 'budgets/unbudgeted-worker', subject: 'assets/sync.worker-Z9.js' }),
    ])
  })
})

// M6-P2 S4（spec §10）：编辑器页取到文档信息之后才引入那一类的分块，新建表格页先引入它的分块。这样的页面的首屏是入口的静态闭包加上分块根的
// 静态闭包（共用的块只算一次）；分块的根要是入口能加载到的块；文字文档编辑器页的首屏里不能有表格与公式插件的标识
describe('入口之后按需引入的页面的预算（M6-P2 S4 spec §10）', () => {
  const LAZY_MANIFEST: ViteManifest = {
    'editor.html': { file: 'assets/editor.js', isEntry: true, imports: ['_session.js'], dynamicImports: ['src/sheet/assembly.ts', 'src/doc/assembly.ts'] },
    '_session.js': { file: 'assets/session.js' },
    'src/sheet/assembly.ts': { file: 'assets/sheet.js', isDynamicEntry: true, imports: ['_univer.js', '_session.js'] },
    'src/doc/assembly.ts': { file: 'assets/doc.js', isDynamicEntry: true, imports: ['_univer.js'], dynamicImports: ['src/doc/probe.ts'] },
    'src/doc/probe.ts': { file: 'assets/doc-probe.js', isDynamicEntry: true },
    '_univer.js': { file: 'assets/univer.js' },
    // 别的入口才引入的块：编辑器页加载不到
    'src/other.ts': { file: 'assets/other.js', isDynamicEntry: true },
  }
  const LAZY_SIZES: Record<string, number> = {
    'assets/editor.js': 1_000,
    'assets/session.js': 2_000,
    'assets/sheet.js': 30_000,
    'assets/doc.js': 10_000,
    'assets/doc-probe.js': 500,
    'assets/univer.js': 50_000,
    'assets/other.js': 7,
  }
  const LAZY_TEXTS: Record<string, string> = {
    'assets/sheet.js': 'const n="SHEET_PLUGIN";',
    'assets/doc.js': 'const n="DOCS_PLUGIN";',
    'assets/doc-probe.js': 'const n="SHEET_PLUGIN";',
  }
  const LAZY_OUTPUT: BuildOutput = { files: Object.keys(LAZY_SIZES), gzipSize: file => LAZY_SIZES[file] ?? 0, readText: file => LAZY_TEXTS[file] ?? '' }
  const page = (root: string, maxGzipBytes: number, forbiddenMarkers?: readonly string[]): LazyPageBudget => ({ entry: 'editor.html', root, label: '某类编辑器页', maxGzipBytes, reason: '测试', ...(forbiddenMarkers === undefined ? {} : { forbiddenMarkers }) })

  it('这一页的首屏：入口的静态闭包加上分块根的静态闭包，共用的块只算一次；根动态加载的块不算', () => {
    expect(lazyPageFiles(LAZY_MANIFEST, page('src/sheet/assembly.ts', 1))).toEqual(['assets/editor.js', 'assets/session.js', 'assets/sheet.js', 'assets/univer.js'])
    expect(lazyPageFiles(LAZY_MANIFEST, page('src/doc/assembly.ts', 1))).toEqual(['assets/doc.js', 'assets/editor.js', 'assets/session.js', 'assets/univer.js'])
  })

  it('不超过预算：通过，并给出实测值；超过：违规', () => {
    const fits = checkLazyPageBudgets(LAZY_MANIFEST, [page('src/sheet/assembly.ts', 83_000)], LAZY_OUTPUT)
    expect(fits.violations).toEqual([])
    expect(fits.notes).toEqual([expect.stringContaining('81.1 KiB')])
    const exceeded = checkLazyPageBudgets(LAZY_MANIFEST, [page('src/sheet/assembly.ts', 82_999)], LAZY_OUTPUT)
    expect(exceeded.violations).toEqual([expect.objectContaining({ rule: 'budgets/exceeded', subject: 'src/sheet/assembly.ts' })])
  })

  it('分块的根不在入口能加载到的块里（别的入口的、清单里没有的）或者入口不在：违规，预算挂错了地方', () => {
    const result = checkLazyPageBudgets(LAZY_MANIFEST, [page('src/other.ts', 1_000_000), page('src/gone.ts', 1_000_000), { ...page('src/sheet/assembly.ts', 1_000_000), entry: 'missing.html' }], LAZY_OUTPUT)
    expect(result.violations).toEqual([
      expect.objectContaining({ rule: 'budgets/unreachable-root', subject: 'src/other.ts' }),
      expect.objectContaining({ rule: 'budgets/unreachable-root', subject: 'src/gone.ts' }),
      expect.objectContaining({ rule: 'budgets/missing-entry', subject: 'missing.html' }),
    ])
  })

  it('首屏里不能有的标识：这一页首屏的文件里出现就违规、列出文件与标识；只在别的块里（另一类的分块、动态加载的探针）不算', () => {
    const markers = ['"SHEET_PLUGIN"', '"UNIVER_ENGINE_FORMULA_PLUGIN"']
    expect(checkLazyPageBudgets(LAZY_MANIFEST, [page('src/doc/assembly.ts', 1_000_000, markers)], LAZY_OUTPUT).violations).toEqual([])
    const leaked = checkLazyPageBudgets(LAZY_MANIFEST, [page('src/doc/assembly.ts', 1_000_000, markers)], { ...LAZY_OUTPUT, readText: file => file === 'assets/univer.js' ? 'x="SHEET_PLUGIN"' : LAZY_TEXTS[file] ?? '' })
    expect(leaked.violations).toEqual([expect.objectContaining({ rule: 'budgets/foreign-code', subject: 'src/doc/assembly.ts' })])
    expect(leaked.violations[0]?.detail).toContain('assets/univer.js')
    expect(leaked.violations[0]?.detail).toContain('"SHEET_PLUGIN"')
  })

  it('预算表：表格编辑器页、从 CSV 新建表格页与表格的历史预览首屏各 2350 KiB，文字文档的两页各 1350 KiB，根是各自的分块', () => {
    expect(LAZY_PAGE_BUDGETS).toEqual(expect.arrayContaining([
      expect.objectContaining({ entry: 'editor.html', root: 'src/features/sheet-editor/assembly.ts', maxGzipBytes: 2350 * 1024 }),
      expect.objectContaining({ entry: 'editor.html', root: 'src/features/sheet-editor/csv-create-start.tsx', maxGzipBytes: 2350 * 1024 }),
      expect.objectContaining({ entry: 'editor.html', root: 'src/features/doc-editor/assembly.ts', maxGzipBytes: 1350 * 1024 }),
      expect.objectContaining({ entry: 'history-preview.html', root: 'src/features/history-preview/sheet-preview.ts', maxGzipBytes: 2350 * 1024 }),
      expect.objectContaining({ entry: 'history-preview.html', root: 'src/features/history-preview/doc-preview.ts', maxGzipBytes: 1350 * 1024 }),
    ]))
  })

  it('文字文档的编辑器页与历史预览，首屏不能有表格与公式的插件（表格、表格界面、公式引擎、表格公式的插件名，构建产物里以字符串字面量出现）', () => {
    const docs = LAZY_PAGE_BUDGETS.filter(page => page.root.includes('/doc-'))
    expect(docs).toHaveLength(2)
    for (const page of docs)
      expect(page.forbiddenMarkers, page.label).toEqual(['SHEET_PLUGIN', 'SHEET_UI_PLUGIN', 'UNIVER_ENGINE_FORMULA_PLUGIN', 'SHEETS_FORMULA_PLUGIN'])
    // 表格的几页不设标识：它们本来就带着表格与公式
    for (const page of LAZY_PAGE_BUDGETS.filter(page => !docs.includes(page)))
      expect(page.forbiddenMarkers ?? [], page.label).toEqual([])
  })
})
