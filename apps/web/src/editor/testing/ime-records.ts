// DEF-013 的五份真实输入法记录（M0 v13 的人工记录：spikes/m0/e2e/results/v13/ime-real/，记录页见 spikes/m0/src/harness/ime-recorder.ts）
// 转换成回放（M6-P3 S2 spec §4）。单元测试（ime-records.test.ts、doc-input/ime-normalize.test.ts 的回放）与 E2E（support/doc-ime.ts）共用：
// 纯函数，不读文件，不引用任何模块（SELFTEST_SHARED_FILES），调用方读记录交给它。web 的单元测试读不了文件，模块边界也不许引用 spikes/，
// 所以五份逐字节复制到 ./def013-records/（文件名用记录的名字：原件名里的大写字母过不了文件名的 lint），E2E 在 Node 里读同一批副本；
// 原件与副本的摘要都要等于 DEF013_RECORDS 里的常量（tests/e2e/support/doc-ime.test.ts）。
// - 剔除 M0 补发的事件：M0 的平台策略（docpolicy=platform）补发过文字为最终文字的 compositionupdate 与 compositionend，都是 untrusted。
//   一条 untrusted 的 update，连同它之后三条之内、文字相同的 untrusted end，成对剔除。不能按 trusted 过滤：Chrome 原始的 end 全是 untrusted，
//   但它前面没有 untrusted 的 update；
// - 按标准补上被取消的那段（来源 standard，给 S3 的 `/` 用，S2 的回放不派发）：keydown `/`（keyCode 不是 229）到下一个按键之前没有
//   insertText `/` 的 beforeinput，补上 beforeinput 与 input；insertText `/` 的 beforeinput 紧接着的不是 input，补上 input；
// - 组字的分段：从 compositionstart 到它的 compositionend，含其间的输入与按键，再加结束之后紧接着的 keyCode 229 的按键（WebKit 提交用的键）。
// 另有按 userAgent 判定组字的提交顺序（compositionOrderOf）：页面自检的驱动（doc-selftest-input.ts）与这里共用这一个判定

/** 组字的提交顺序：Chromium 系先派发文字为最终文字的 update 再派发 end；WebKit 先派发文字为最终文字的 end，最后一次 update 仍是拼音（spec §1.3） */
export type CompositionOrder = 'chrome' | 'webkit'

/** Chromium 系（Chrome、Edge）是 chrome，Safari 与 Playwright 的 WebKit 是 webkit；认不出的按 chrome */
export function compositionOrderOf(userAgent: string): CompositionOrder {
  if (/Chrome\/|Chromium\/|Edg\//.test(userAgent))
    return 'chrome'
  return /AppleWebKit\//.test(userAgent) ? 'webkit' : 'chrome'
}

/** 五份记录：名字（副本是 ./def013-records/<名字>.json），原件的文件名，SHA-256（原件与副本逐字节相同） */
export const DEF013_RECORDS = [
  { name: 'k4gsd7', original: '2026-11-17T09-02-19-401Z-k4gsd7.json', sha256: 'eafb30ab38703c8411a7949572b4fe5a4ea5c0cd02088ea0b22895bf261b8040' },
  { name: '3z2rqh', original: '2026-11-17T09-02-19-473Z-3z2rqh.json', sha256: '22fce57074112fded87f90e91cf7265fcce41d004d14fd776b7d9c84141f41b1' },
  { name: 'd9rkox', original: '2026-11-17T09-11-20-734Z-d9rkox.json', sha256: 'e35e68c5f5ae0d0e92ec6826aca387e9842665bdca7cea9e527e3b0c3265dce2' },
  { name: 'xx68yx', original: '2026-11-17T09-50-13-809Z-xx68yx.json', sha256: '304571aef538028f732e4f95665620136ddeac6253dbc2a5a148e0c0261faf47' },
  { name: 'vev6yo', original: '2026-11-17T09-51-32-438Z-vev6yo.json', sha256: '07bfe3f70942fe6d6b872c9ab171cbcef69c42b2b94340085e2f6f8795c320ec' },
] as const

/** M0 记录页的策略（页面参数 docpolicy）：SDK 的默认行为；M0 的平台策略 */
export type M0Policy = 'default' | 'platform'

/** 事件的来源：记录里的；按标准补上的 */
export type ReplaySource = 'recorded' | 'standard'

/** 记录里的目标：这份文档的隐藏输入框（id 以 __editor_ 开头），或者别的元素（记录里是它的 id 或标签名，例如菜单的 'DIV'） */
export type ReplayTarget = 'hidden-input' | { readonly element: string }

interface ReplayEventBase {
  /** 相对记录里第一条事件的毫秒数（保留记录的 0.1 毫秒） */
  readonly at: number
  readonly target: ReplayTarget
  readonly source: ReplaySource
}

export interface ReplayKeyEvent extends ReplayEventBase {
  readonly type: 'keydown' | 'keyup'
  readonly key: string
  readonly code: string
  readonly keyCode: number
  readonly isComposing: boolean
  readonly meta: boolean
  readonly shift: boolean
}

export interface ReplayInputEvent extends ReplayEventBase {
  readonly type: 'beforeinput' | 'input'
  readonly inputType: string
  readonly data: string | null
  readonly isComposing: boolean
}

export interface ReplayCompositionEvent extends ReplayEventBase {
  readonly type: 'compositionstart' | 'compositionupdate' | 'compositionend'
  readonly data: string
}

export type ReplayEvent = ReplayKeyEvent | ReplayInputEvent | ReplayCompositionEvent

/** 一次组字：events 里的下标范围 [from, to) */
export interface CompositionSegment {
  readonly from: number
  readonly to: number
  /** compositionend 的文字（最终文字）；取消时为空 */
  readonly text: string
  readonly cancelled: boolean
}

/** 一份记录的回放 */
export interface ImeReplay {
  readonly name: string
  readonly browser: CompositionOrder
  readonly policy: M0Policy
  readonly events: readonly ReplayEvent[]
  /** 剔除的 M0 补发的事件（update 与 end）的对数 */
  readonly removedPairs: number
  readonly compositions: readonly CompositionSegment[]
}

function isKeyType(type: string): type is ReplayKeyEvent['type'] {
  return type === 'keydown' || type === 'keyup'
}

function isInputType(type: string): type is ReplayInputEvent['type'] {
  return type === 'beforeinput' || type === 'input'
}

function isCompositionType(type: string): type is ReplayCompositionEvent['type'] {
  return type === 'compositionstart' || type === 'compositionupdate' || type === 'compositionend'
}

/** 校验之后的一条事件：at 先是记录里的时刻；trusted 剔除 M0 补发的事件用；index 是它在记录里的下标（报错用，补上的事件取触发它的那条的） */
interface Item {
  readonly event: ReplayEvent
  readonly trusted: boolean
  readonly index: number
}

type Fields = Readonly<Record<string, unknown>>

function isFields(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 抛错：写明是哪一份，以及第几条（events 的下标）、什么事件 */
function fail(name: string, problem: string, where?: { readonly index: number, readonly type?: string }): never {
  const position = where === undefined ? '' : ` 的 events[${where.index}]${where.type === undefined ? '' : `（${where.type}）`}`
  throw new Error(`DEF-013 记录 ${name}${position}：${problem}`)
}

/** 按字段读取并校验类型 */
interface FieldReader {
  readonly string: (key: string) => string
  readonly stringOrNull: (key: string) => string | null
  readonly number: (key: string) => number
  readonly boolean: (key: string) => boolean
}

/** 出错时交给 problem 抛出 */
function fieldReader(fields: Fields, problem: (message: string) => never): FieldReader {
  return {
    string(key: string): string {
      const value = fields[key]
      return typeof value === 'string' ? value : problem(`${key} 缺少或不是字符串`)
    },
    stringOrNull(key: string): string | null {
      const value = fields[key]
      return typeof value === 'string' || value === null ? value : problem(`${key} 缺少或不是字符串或 null`)
    },
    number(key: string): number {
      const value = fields[key]
      return typeof value === 'number' && Number.isFinite(value) ? value : problem(`${key} 缺少或不是数字`)
    },
    boolean(key: string): boolean {
      const value = fields[key]
      return typeof value === 'boolean' ? value : problem(`${key} 缺少或不是布尔值`)
    },
  }
}

function targetOf(recorded: string): ReplayTarget {
  return recorded.startsWith('__editor_') ? 'hidden-input' : { element: recorded }
}

/** 记录里的一条事件，at 暂时是记录里的时刻 */
function itemOf(name: string, raw: unknown, index: number): Item {
  if (!isFields(raw))
    fail(name, '不是对象', { index })
  const { type } = raw
  if (typeof type !== 'string' || !(isKeyType(type) || isInputType(type) || isCompositionType(type)))
    return fail(name, `事件类型认不出（${String(type)}）`, { index })
  const read = fieldReader(raw, problem => fail(name, problem, { index, type }))
  const base = { at: read.number('t'), target: targetOf(read.string('target')), source: 'recorded' as const }
  const trusted = read.boolean('trusted')
  if (isKeyType(type)) {
    const event: ReplayKeyEvent = { ...base, type, key: read.string('key'), code: read.string('code'), keyCode: read.number('keyCode'), isComposing: read.boolean('isComposing'), meta: read.boolean('meta'), shift: read.boolean('shift') }
    return { event, trusted, index }
  }
  if (isInputType(type)) {
    const event: ReplayInputEvent = { ...base, type, inputType: read.string('inputType'), data: read.stringOrNull('data'), isComposing: read.boolean('isComposing') }
    return { event, trusted, index }
  }
  const event: ReplayCompositionEvent = { ...base, type, data: read.string('data') }
  return { event, trusted, index }
}

/** 全部事件，时刻改成相对第一条的（保留记录的 0.1 毫秒）；时刻不能比上一条早 */
function itemsOf(name: string, events: readonly unknown[]): Item[] {
  const items = events.map((raw, index) => itemOf(name, raw, index))
  items.forEach((item, position) => {
    const previous = items[position - 1]
    if (previous !== undefined && item.event.at < previous.event.at)
      fail(name, `t 比上一条（events[${previous.index}]）早`, { index: item.index, type: item.event.type })
  })
  const start = items[0]?.event.at ?? 0
  return items.map(item => ({ ...item, event: { ...item.event, at: Math.round((item.event.at - start) * 10) / 10 } }))
}

/** 剔除 M0 补发的事件：一条 untrusted 的 compositionupdate，连同它之后三条之内、文字相同的 untrusted compositionend */
function withoutM0Pairs(items: readonly Item[]): { readonly kept: Item[], readonly pairs: number } {
  const removed = new Set<number>()
  items.forEach((item, position) => {
    const { event } = item
    if (item.trusted || event.type !== 'compositionupdate')
      return
    const offset = items.slice(position + 1, position + 4).findIndex((next, at) => !removed.has(position + 1 + at) && !next.trusted && next.event.type === 'compositionend' && next.event.data === event.data)
    if (offset !== -1)
      removed.add(position).add(position + 1 + offset)
  })
  return { kept: items.filter((_, position) => !removed.has(position)), pairs: removed.size / 2 }
}

function isSlashBeforeInput(event: ReplayEvent | undefined): boolean {
  return event !== undefined && event.type === 'beforeinput' && event.inputType === 'insertText' && event.data === '/'
}

function isSlashInput(event: ReplayEvent | undefined): boolean {
  return event !== undefined && event.type === 'input' && event.inputType === 'insertText' && event.data === '/'
}

function isKey(event: ReplayEvent): boolean {
  return event.type === 'keydown' || event.type === 'keyup'
}

function is229Key(event: ReplayEvent | undefined): boolean {
  return event !== undefined && (event.type === 'keydown' || event.type === 'keyup') && event.keyCode === 229
}

/** 按标准补上的 insertText `/`，时刻与目标同触发它的事件 */
function standardSlash(trigger: Item, type: ReplayInputEvent['type']): Item {
  const { at, target } = trigger.event
  return { event: { at, target, source: 'standard', type, inputType: 'insertText', data: '/', isComposing: false }, trusted: true, index: trigger.index }
}

/** 按标准补上被取消的那段：keydown `/`（不是 229）到下一个按键之前没有 beforeinput 的，补上 beforeinput 与 input；beforeinput 之后没有 input 的，补上 input */
function withStandardSlash(kept: readonly Item[]): Item[] {
  return kept.flatMap((item, position) => {
    const { event } = item
    if (event.type === 'keydown' && event.key === '/' && event.keyCode !== 229) {
      const rest = kept.slice(position + 1)
      const nextKey = rest.findIndex(next => isKey(next.event))
      const window = nextKey === -1 ? rest : rest.slice(0, nextKey)
      if (!window.some(next => isSlashBeforeInput(next.event)))
        return [item, standardSlash(item, 'beforeinput'), standardSlash(item, 'input')]
    }
    if (isSlashBeforeInput(event) && !isSlashInput(kept[position + 1]?.event))
      return [item, standardSlash(item, 'input')]
    return [item]
  })
}

/**
 * 组字的分段：compositionstart 到它的 compositionend，再加结束之后紧接着的 229 按键（它们不是组字事件，下一次组字的开始不在其内，
 * 段与段不会重叠）。组字没有结束、上一次没结束又开始、没有开始的组字事件，都抛错
 */
function compositionsOf(name: string, items: readonly Item[]): CompositionSegment[] {
  const segments: CompositionSegment[] = []
  let open: { readonly from: number, readonly index: number } | undefined
  for (const [position, { event, index }] of items.entries()) {
    if (event.type === 'compositionstart') {
      if (open !== undefined)
        fail(name, `上一次组字（events[${open.index}]）还没有结束`, { index, type: event.type })
      open = { from: position, index }
      continue
    }
    if (event.type !== 'compositionupdate' && event.type !== 'compositionend')
      continue
    if (open === undefined)
      return fail(name, '前面没有 compositionstart', { index, type: event.type })
    if (event.type === 'compositionend') {
      let to = position + 1
      while (is229Key(items[to]?.event))
        to += 1
      segments.push({ from: open.from, to, text: event.data, cancelled: event.data === '' })
      open = undefined
    }
  }
  if (open !== undefined)
    fail(name, '之后没有 compositionend', { index: open.index, type: 'compositionstart' })
  return segments
}

function policyOf(name: string, url: string): M0Policy {
  let policy: string | null
  try {
    policy = new URL(url).searchParams.get('docpolicy')
  }
  catch {
    fail(name, `url 不是地址（${url}）`)
  }
  if (policy === 'default' || policy === 'platform')
    return policy
  return fail(name, `url 里的 docpolicy 认不出（${String(policy)}），应为 default 或 platform`)
}

/** 一份记录（name 写进报错与回放）转换成回放 */
export function imeReplayOf(name: string, record: unknown): ImeReplay {
  if (!isFields(record))
    fail(name, '不是对象')
  const read = fieldReader(record, problem => fail(name, problem))
  const browser = compositionOrderOf(read.string('userAgent'))
  const policy = policyOf(name, read.string('url'))
  const { events } = record
  if (!Array.isArray(events))
    fail(name, 'events 缺少或不是数组')
  const { kept, pairs } = withoutM0Pairs(itemsOf(name, events))
  const items = withStandardSlash(kept)
  return { name, browser, policy, events: items.map(item => item.event), removedPairs: pairs, compositions: compositionsOf(name, items) }
}
