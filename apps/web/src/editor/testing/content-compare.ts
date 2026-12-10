// "改动被拦住"怎么判断（M2-P3 设计 §3.7，M3-P2 设计 §3.5）：E2E 与测试构建的页面自检共用的比较口径。
// - 内存快照的内容（contentOf）：画布上的内容读不出来，比较探针给出的内存快照；
// - 命令日志里哪些是"改文档的 mutation"（documentChangesIn、documentChangeAttemptsIn）：与编辑器的变更检测同一个判定
//   （change-tracking/change-classifier.ts 的排除标记、档案的排除名单，单元测试核对两边一致）。
// 这个文件不引用任何模块：E2E 经模块边界的例外引用它（eslint.config.ts），Playwright 的进程里不能带进 Univer 与 web 的其他代码。
// 所以服务端"内容相同不递增"的规范化内容（contracts 的 documents/content-canonical.ts，M3-P3）它也引用不了：
// 口径相同（视图状态、空资源与"不在"等价、资源 data 只在第一层去掉空键、不看键序），单元测试核对两边对"内容相同"的判断一致。
// 两边一起收窄（M3-P3 审查 A5）：原来每一层都去空，把更深处语义不同的空值（例如筛选的"为空"条件 {val:""}）判成相同；
// 现在 E2E 的"改动被拦住"与服务端用同一个口径，SDK 在更深的层级上不改内容地来回变化，E2E 先失败。
// 口径按档案（M6-P1 S4）：与服务端一样，各档案只去掉自己的视图状态。不传档案时按表格——现有的自检与 E2E 都是表格；
// 文字文档的自检与 E2E（P2 起）显式传 doc@1。漏传时用表格的口径比较文字文档，缩放的差别被当成内容变化，判断偏向“不同”，用例失败而不会误放行。
// “改文档的 mutation”的排除名单同样按档案（M6-P2 S5）：漏传时文字文档清除图片变换框的那一条被算作修改，同样偏向失败

/** 比较口径的档案：与 contracts 的 DOCUMENT_PROFILES 相同（这个文件不能引用 contracts，单元测试核对） */
export const CONTENT_PROFILES = ['sheet@1', 'doc@1'] as const
export type ContentProfile = (typeof CONTENT_PROFILES)[number]

type Snapshot = Record<string, unknown> & { sheets?: Record<string, Record<string, unknown>>, resources?: readonly { name: string, data: string }[] }

/** 各档案去掉自己的视图状态（与 contracts 的 content-canonical.ts 第 1 步相同）：就地改写刚解析出的快照 */
const WITHOUT_VIEW_STATE: Readonly<Record<ContentProfile, (snapshot: Snapshot) => void>> = {
  'sheet@1': (snapshot) => {
    for (const sheet of Object.values(snapshot.sheets ?? {})) {
      delete sheet.zoomRatio
      delete sheet.scrollTop
      delete sheet.scrollLeft
    }
  },
  'doc@1': (snapshot) => {
    const settings = snapshot.settings
    if (settings !== null && typeof settings === 'object' && !Array.isArray(settings))
      delete (settings as Record<string, unknown>).zoomRatio
  },
}

/**
 * 快照的内容（比较用，M0-P3 报告 §3.4 的口径，spikes/m0/src/harness/content-compare.ts；去空收窄到资源 data 的第一层，审查 A5）：
 * - 资源的 data 解析成对象，整项为空的资源去掉；data 是对象时只在第一层（每张表一个键）去掉取值为空的键（空数组、空对象、null、空串）：
 *   SDK 的读取会给模型补上空的规则表（{ "<表>": [] }，观察者效应，M0-P3 报告 §2.3 第 4 条），复制单元格、删除工作表的命令即使被取消
 *   也会读一次数据验证的规则表，这类差别不是改动；更深的层级原样比较（那里的空值是内容）；
 * - 去掉视图状态：表格是工作表的 zoomRatio、scrollTop、scrollLeft，文字文档是 settings 的 zoomRatio；缩放与滚动不产生 mutation，
 *   只读时照常可用（M0-P3 报告 §2.3 第 6 条）；
 * - 资源按名称排序；对象键的顺序不影响比较（sameContent 按排好键的写法比较，E2E 的 toEqual 本来就不看键的顺序）。
 * 单元格、样式、工作表的结构与顺序原样比较
 */
export function contentOf(snapshotText: string, profile: ContentProfile = 'sheet@1'): unknown {
  const snapshot = JSON.parse(snapshotText) as Snapshot
  WITHOUT_VIEW_STATE[profile](snapshot)
  const resources = [...snapshot.resources ?? []]
    .map(resource => ({ name: resource.name, data: resource.data === '' ? null : JSON.parse(resource.data) as unknown }))
    .filter(resource => !isEmptyValue(resource.data))
    .map(resource => ({ name: resource.name, data: withoutEmptyEntries(resource.data) }))
    .sort((a, b) => a.name.localeCompare(b.name))
  return { ...snapshot, resources }
}

/** 结构上为空：null、空串、空数组、空对象，或者各层都为空 */
function isEmptyValue(value: unknown): boolean {
  if (value === null || value === undefined || value === '')
    return true
  if (Array.isArray(value))
    return value.every(isEmptyValue)
  if (typeof value === 'object')
    return Object.values(value).every(isEmptyValue)
  return false
}

/** data 是对象时去掉第一层取值为空的键（例如某张工作表对应的空规则表），它们与"没有这个键"在内容上等价；更深的层级与别的值原样保留 */
function withoutEmptyEntries(value: unknown): unknown {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    return value
  return Object.fromEntries(Object.entries(value).filter(([, item]) => !isEmptyValue(item)))
}

/** JSON 的值排好对象的键之后的写法：两个值的写法相同，内容就相同（不看键的顺序） */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => {
    if (item === null || typeof item !== 'object' || Array.isArray(item))
      return item
    return Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
  })
}

/** 两份快照的内容相同（contentOf 的口径，profile 见文件开头） */
export function sameContent(snapshotText: string, otherText: string, profile: ContentProfile = 'sheet@1'): boolean {
  return canonicalJson(contentOf(snapshotText, profile)) === canonicalJson(contentOf(otherText, profile))
}

/** 命令日志里的一条（与 testing/e2e-probe.ts 的 ProbeCommand 同样的字段，这里只声明判断用到的） */
export interface LoggedCommand {
  /** before：执行前（canceled 是排在探针之前的订阅者给出的结果）；executed：执行完 */
  readonly phase: 'before' | 'executed'
  readonly id: string
  readonly kind: 'command' | 'operation' | 'mutation'
  readonly canceled: boolean
  /** 参数里的 unitId；没有时为 undefined */
  readonly unitId?: string | undefined
  /** 执行选项里为真的标记（onlyLocal、fromFormula 等） */
  readonly flags: readonly string[]
}

/** 执行选项里带这些标记的 mutation 不是用户的修改（与 change-tracking/change-classifier.ts 的 EXCLUDED_EXECUTION_OPTIONS 相同，单元测试核对） */
export const NOT_USER_CHANGE_FLAGS: readonly string[] = ['onlyLocal', 'fromCollab', 'fromChangeset', 'fromFormula']

/**
 * 类型是 MUTATION、实际只清除界面上的图片变换框，按档案（与 sheet-profile.ts 的 CHANGE_DETECTION_EXCLUDED_MUTATIONS、
 * doc-profile.ts 的 DOC_CHANGE_DETECTION_EXCLUDED_MUTATIONS 相同，单元测试核对；M6-P2 S5 起按档案）
 */
export const NOT_CHANGE_MUTATIONS: Readonly<Record<ContentProfile, readonly string[]>> = {
  'sheet@1': ['sheet.operation.clear-drawing-transformer'],
  'doc@1': ['doc.operation.clear-drawing-transformer'],
}

/** 变更检测会认作修改的 mutation（本文档的、不带排除标记的、不在这个档案的排除名单里的）在 phase 这一阶段的记录 */
function changesIn<T extends LoggedCommand>(commands: readonly T[], phase: LoggedCommand['phase'], unitId: string, profile: ContentProfile): T[] {
  return commands.filter(command => command.phase === phase && command.kind === 'mutation'
    && (command.unitId === undefined || command.unitId === unitId)
    && !command.flags.some(flag => NOT_USER_CHANGE_FLAGS.includes(flag))
    && !NOT_CHANGE_MUTATIONS[profile].includes(command.id))
}

/**
 * 命令日志里执行了的、变更检测会认作修改的 mutation：只读时一条都不应该有（防火墙的不变量，M2-P3 设计 §3.3）。
 * 不传档案时按表格（同 contentOf）
 */
export function documentChangesIn<T extends LoggedCommand>(commands: readonly T[], unitId: string, profile: ContentProfile = 'sheet@1'): T[] {
  return changesIn(commands, 'executed', unitId, profile)
}

/**
 * 尝试过的、变更检测会认作修改的 mutation（执行前的记录，被取消的也算）：就绪到 steady 之间一条都不应该有，
 * 否则就是进入只读时 SDK 试图改文档、被防火墙取消了（M2-P3 审查 B9）
 */
export function documentChangeAttemptsIn<T extends LoggedCommand>(commands: readonly T[], unitId: string, profile: ContentProfile = 'sheet@1'): T[] {
  return changesIn(commands, 'before', unitId, profile)
}
