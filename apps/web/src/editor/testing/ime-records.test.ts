// DEF-013 的五份记录转换成回放（ime-records.ts，M6-P3 S2 spec §4、§5.1）：副本的摘要，浏览器与 M0 的策略，剔除 M0 补发的事件，
// 按标准补上被取消的那段，组字的分段（与 spec §1.3 的表一致），时刻与目标，校验出错时写明是哪一份、第几条；
// 另有按 userAgent 判定组字的提交顺序（compositionOrderOf，页面自检的驱动 doc-selftest-input.ts 也用它）
import type { CompositionSegment, ImeReplay, ReplayEvent } from './ime-records.ts'
import { describe, expect, it } from 'vitest'
import { def013Replays, def013Text } from './def013-records.test-support.ts'
import { compositionOrderOf, DEF013_RECORDS, imeReplayOf } from './ime-records.ts'

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

interface Expected {
  readonly browser: 'chrome' | 'webkit'
  readonly policy: 'default' | 'platform'
  /** 记录里的事件条数 */
  readonly events: number
  /** 提交时文字与最后一次非空的 update 不同（WebKit 的顺序）、相同、取消（文字为空）的次数 */
  readonly differ: number
  readonly same: number
  readonly cancelled: number
  /** M0 补发的对数 */
  readonly pairs: number
  /** 每次组字的最终文字（取消的为空） */
  readonly texts: readonly string[]
  /** 按标准补上的条数 */
  readonly standard: number
}

/**
 * spec §1.3 的表（浏览器、M0 的策略、事件、组字的次数、不同、相同、取消、M0 补发的对数），另加按记录逐条数出的：每次组字的最终文字；
 * 按标准补上的条数（keydown `/` 之后没有 beforeinput 的补两条：k4gsd7 9 处，d9rkox、vev6yo 各 1 处，xx68yx 2 处；
 * beforeinput `/` 之后没有 input 的补一条：d9rkox 2 处）
 */
const TABLE: Readonly<Record<string, Expected>> = {
  'k4gsd7': { browser: 'chrome', policy: 'default', events: 289, differ: 0, same: 4, cancelled: 2, pairs: 0, texts: ['', '你好', '中文输入', '替换', '', 'ceshi'], standard: 18 },
  '3z2rqh': { browser: 'webkit', policy: 'default', events: 124, differ: 4, same: 0, cancelled: 0, pairs: 0, texts: ['你好', '你好', '看', '看监控'], standard: 0 },
  'd9rkox': { browser: 'webkit', policy: 'platform', events: 337, differ: 4, same: 1, cancelled: 1, pairs: 4, texts: ['你好', '中文输入', '替换', '', 'ceshi', 'ceshi'], standard: 4 },
  'xx68yx': { browser: 'chrome', policy: 'platform', events: 231, differ: 0, same: 3, cancelled: 2, pairs: 0, texts: ['你好', '', 'ceshi', '', 'ceshi'], standard: 4 },
  'vev6yo': { browser: 'webkit', policy: 'default', events: 125, differ: 0, same: 2, cancelled: 1, pairs: 0, texts: ['', 'ceshi', 'ceshi'], standard: 2 },
}

function expected(name: string): Expected {
  const row = TABLE[name]
  if (row === undefined)
    throw new Error(`表里没有 ${name}`)
  return row
}

let memo: ImeReplay[] | undefined
function replays(): ImeReplay[] {
  memo ??= def013Replays()
  return memo
}

function replay(name: string): ImeReplay {
  const found = replays().find(item => item.name === name)
  if (found === undefined)
    throw new Error(`没有 ${name} 的回放`)
  return found
}

function eventsOf(record: ImeReplay, segment: CompositionSegment): readonly ReplayEvent[] {
  return record.events.slice(segment.from, segment.to)
}

/** 这次组字提交时的情形：取消（文字为空）；与最后一次非空的 update 相同（Chrome 的顺序）；不同（WebKit 的顺序） */
function kindOf(record: ImeReplay, segment: CompositionSegment): 'cancelled' | 'same' | 'differ' {
  const events = eventsOf(record, segment)
  const end = events.findIndex(event => event.type === 'compositionend')
  const updates = events.slice(0, end).filter(event => event.type === 'compositionupdate' && event.data !== '')
  const last = updates.at(-1)
  if (segment.text === '')
    return 'cancelled'
  return last !== undefined && last.type === 'compositionupdate' && last.data === segment.text ? 'same' : 'differ'
}

function isKey(event: ReplayEvent | undefined): boolean {
  return event !== undefined && (event.type === 'keydown' || event.type === 'keyup')
}

function is229Key(event: ReplayEvent | undefined): boolean {
  return event !== undefined && (event.type === 'keydown' || event.type === 'keyup') && event.keyCode === 229
}

function isSlashBeforeInput(event: ReplayEvent | undefined): boolean {
  return event !== undefined && event.type === 'beforeinput' && event.inputType === 'insertText' && event.data === '/'
}

function isSlashInput(event: ReplayEvent | undefined): boolean {
  return event !== undefined && event.type === 'input' && event.inputType === 'insertText' && event.data === '/'
}

describe('DEF-013 的五份记录（副本）', () => {
  it('副本的摘要与常量相同；五份的顺序与 spec §1.3 的表相同', async () => {
    expect(DEF013_RECORDS.map(record => record.name)).toEqual(Object.keys(TABLE))
    for (const { name, sha256: digest } of DEF013_RECORDS)
      expect(await sha256(def013Text(name)), name).toBe(digest)
  })

  it('原件的文件名以记录的名字结尾（副本用名字作文件名：原件名里的大写字母过不了文件名的 lint）', () => {
    for (const { name, original } of DEF013_RECORDS)
      expect(original, name).toMatch(new RegExp(`^2026-11-17T[\\d-]+Z-${name}\\.json$`))
  })
})

describe('转换成回放', () => {
  it('浏览器按 userAgent 判定（compositionOrderOf），M0 的策略按地址里的 docpolicy', () => {
    for (const record of replays())
      expect({ browser: record.browser, policy: record.policy }, record.name).toEqual({ browser: expected(record.name).browser, policy: expected(record.name).policy })
  })

  it('剔除 M0 补发的事件：d9rkox 恰好 4 对（untrusted 的 update 与三条之内、文字相同的 untrusted end），其余四份为 0；记录里别的事件都在', () => {
    for (const record of replays()) {
      const row = expected(record.name)
      expect(record.removedPairs, record.name).toBe(row.pairs)
      expect(record.events.filter(event => event.source === 'recorded'), record.name).toHaveLength(row.events - 2 * row.pairs)
    }
  })

  it('剔除之后每次组字恰好一个 compositionend：整份里 compositionend 与组字一样多，每段里各一个', () => {
    for (const record of replays()) {
      expect(record.events.filter(event => event.type === 'compositionend'), record.name).toHaveLength(record.compositions.length)
      for (const segment of record.compositions)
        expect(eventsOf(record, segment).filter(event => event.type === 'compositionend'), `${record.name} ${segment.from}`).toHaveLength(1)
    }
  })

  it('按标准补上被取消的那段（来源 standard）：条数按份核对', () => {
    for (const record of replays())
      expect(record.events.filter(event => event.source === 'standard'), record.name).toHaveLength(expected(record.name).standard)
  })

  it('补上的事件紧跟在触发它的事件之后，时刻与目标相同；补完之后，keydown `/` 之后都有 beforeinput，beforeinput `/` 之后都有 input', () => {
    for (const record of replays()) {
      record.events.forEach((event, index) => {
        const before = record.events[index - 1]
        const after = record.events[index + 1]
        const where = `${record.name} events[${index}]`
        if (event.source === 'standard') {
          expect(event.type === 'beforeinput' || event.type === 'input', where).toBe(true)
          expect(event, where).toMatchObject({ inputType: 'insertText', data: '/', isComposing: false })
          expect(before, where).toBeDefined()
          expect(event.at, where).toBe(before?.at)
          expect(event.target, where).toEqual(before?.target)
          if (event.type === 'beforeinput') {
            expect(before?.type === 'keydown' && before.key === '/' && before.keyCode !== 229 && before.source === 'recorded', where).toBe(true)
            expect(isSlashInput(after) && after?.source === 'standard', where).toBe(true)
          }
          else {
            expect(isSlashBeforeInput(before), where).toBe(true)
          }
        }
        if (event.type === 'keydown' && event.key === '/' && event.keyCode !== 229) {
          const rest = record.events.slice(index + 1)
          const nextKey = rest.findIndex(item => isKey(item))
          expect(rest.slice(0, nextKey === -1 ? rest.length : nextKey).some(item => isSlashBeforeInput(item)), where).toBe(true)
        }
        if (isSlashBeforeInput(event))
          expect(isSlashInput(after), where).toBe(true)
      })
    }
  })

  it('组字的分段：次数、最终文字、取消的标记，以及提交时文字与最后一次 update 不同、相同的次数，都与表一致', () => {
    for (const record of replays()) {
      const row = expected(record.name)
      expect(record.compositions.map(segment => segment.text), record.name).toEqual(row.texts)
      expect(record.compositions.map(segment => segment.cancelled), record.name).toEqual(row.texts.map(text => text === ''))
      const kinds = record.compositions.map(segment => kindOf(record, segment))
      expect({ differ: kinds.filter(kind => kind === 'differ').length, same: kinds.filter(kind => kind === 'same').length, cancelled: kinds.filter(kind => kind === 'cancelled').length }, record.name)
        .toEqual({ differ: row.differ, same: row.same, cancelled: row.cancelled })
    }
  })

  it('每段从 compositionstart 起，含其间的输入与按键，到它的 compositionend，再加紧接着的 229 按键为止；段与段不重叠', () => {
    for (const record of replays()) {
      let previousEnd = 0
      for (const segment of record.compositions) {
        const where = `${record.name} ${segment.from}`
        const events = eventsOf(record, segment)
        expect(segment.from, where).toBeGreaterThanOrEqual(previousEnd)
        previousEnd = segment.to
        expect(events[0]?.type, where).toBe('compositionstart')
        expect(events.slice(1).some(event => event.type === 'compositionstart'), where).toBe(false)
        const end = events.findIndex(event => event.type === 'compositionend')
        expect(events[end]?.type === 'compositionend' && events[end].data, where).toBe(segment.text)
        expect(events.slice(end + 1).every(event => is229Key(event)), where).toBe(true)
        expect(is229Key(record.events[segment.to]), where).toBe(false)
        expect(events.every(event => event.target === 'hidden-input' && event.source === 'recorded'), where).toBe(true)
      }
    }
    // WebKit 提交用的空格（keyCode 229、不在组字中）在结束之后：3z2rqh 每段都以它结尾；Chrome 的提交键在 update 之前，段在 end 处结束
    for (const segment of replay('3z2rqh').compositions)
      expect(replay('3z2rqh').events[segment.to - 1]).toMatchObject({ type: 'keydown', key: ' ', keyCode: 229, isComposing: false })
    for (const segment of replay('k4gsd7').compositions)
      expect(replay('k4gsd7').events[segment.to - 1]?.type).toBe('compositionend')
  })

  it('时刻是相对第一条事件的毫秒数（保留记录的 0.1 毫秒）；目标认出隐藏输入框，别的元素留下记录里的标签名', () => {
    expect(replay('3z2rqh').events.slice(0, 3).map(event => event.at)).toEqual([0, 1, 18])
    expect(replay('k4gsd7').events.slice(0, 3).map(event => event.at)).toEqual([0, 0.7, 0.9])
    const elsewhere = replay('k4gsd7').events.filter(event => event.target !== 'hidden-input')
    expect(elsewhere).toEqual([expect.objectContaining({ type: 'keydown', key: 'Meta', target: { element: 'DIV' } })])
    for (const record of replays().filter(item => item.name !== 'k4gsd7'))
      expect(record.events.every(event => event.target === 'hidden-input'), record.name).toBe(true)
  })

  it('键盘、输入与组字事件各留下各自的字段（不带 trusted）', () => {
    const events = replay('3z2rqh').events
    expect(events[0]).toEqual({ at: 0, type: 'compositionstart', target: 'hidden-input', data: '', source: 'recorded' })
    expect(events[2]).toEqual({ at: 18, type: 'beforeinput', target: 'hidden-input', inputType: 'insertCompositionText', data: 'n', isComposing: true, source: 'recorded' })
    expect(events[4]).toEqual({ at: 20, type: 'keydown', target: 'hidden-input', key: 'n', code: 'KeyN', keyCode: 229, isComposing: true, meta: false, shift: false, source: 'recorded' })
    expect(events[26]).toEqual({ at: 1023, type: 'beforeinput', target: 'hidden-input', inputType: 'deleteCompositionText', data: null, isComposing: true, source: 'recorded' })
  })
})

const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0.1 Safari/605.1.15'
const URL_DEFAULT = 'http://localhost/doc.html?sample=minimal&imelog=1&docpolicy=default'
const START = { t: 0, type: 'compositionstart', target: '__editor_doc', data: '', trusted: true }
const END = { t: 2, type: 'compositionend', target: '__editor_doc', data: '你', trusted: true }
const KEYDOWN = { t: 1, type: 'keydown', target: '__editor_doc', key: 'a', code: 'KeyA', keyCode: 65, isComposing: false, trusted: true, meta: false, shift: false }

function record(events: unknown, overrides: Readonly<Record<string, unknown>> = {}): unknown {
  return { session: 's', userAgent: SAFARI, url: URL_DEFAULT, startedAt: '2026-11-17T00:00:00.000Z', events, checkpoints: [], ...overrides }
}

describe('校验：缺字段、类型不对、认不出时抛错，写明是哪一份、第几条', () => {
  it.each([
    { name: '不是对象', input: null, message: /^DEF-013 记录 坏的：不是对象/ },
    { name: '缺 userAgent', input: record([], { userAgent: undefined }), message: /^DEF-013 记录 坏的：userAgent / },
    { name: '地址不是字符串', input: record([], { url: 1 }), message: /^DEF-013 记录 坏的：url / },
    { name: '认不出 M0 的策略', input: record([], { url: 'http://localhost/doc.html?docpolicy=other' }), message: /^DEF-013 记录 坏的：.*docpolicy.*other/ },
    { name: 'events 不是数组', input: record({}), message: /^DEF-013 记录 坏的：events / },
    { name: '事件不是对象', input: record([KEYDOWN, 'x']), message: /^DEF-013 记录 坏的 的 events\[1\]：不是对象/ },
    { name: '事件类型认不出', input: record([{ ...KEYDOWN, type: 'wheel' }]), message: /^DEF-013 记录 坏的 的 events\[0\]：事件类型认不出（wheel）/ },
    { name: '按键缺 keyCode', input: record([KEYDOWN, { ...KEYDOWN, keyCode: undefined }]), message: /^DEF-013 记录 坏的 的 events\[1\]（keydown）：keyCode / },
    { name: '输入的 data 类型不对', input: record([{ t: 0, type: 'input', target: '__editor_doc', inputType: 'insertText', data: 1, isComposing: false, trusted: true }]), message: /^DEF-013 记录 坏的 的 events\[0\]（input）：data / },
    { name: '时刻不是数字', input: record([{ ...START, t: '0' }, END]), message: /^DEF-013 记录 坏的 的 events\[0\]（compositionstart）：t / },
    { name: '缺 trusted', input: record([{ ...KEYDOWN, trusted: undefined }]), message: /^DEF-013 记录 坏的 的 events\[0\]（keydown）：trusted / },
    { name: '时刻比上一条早', input: record([{ ...KEYDOWN, t: 5 }, { ...KEYDOWN, t: 4 }]), message: /^DEF-013 记录 坏的 的 events\[1\]（keydown）：t 比上一条（events\[0\]）早/ },
    { name: '组字没有结束', input: record([KEYDOWN, { ...START, t: 2 }]), message: /^DEF-013 记录 坏的 的 events\[1\]（compositionstart）：.*compositionend/ },
    { name: '上一次组字没结束又开始', input: record([START, START, END]), message: /^DEF-013 记录 坏的 的 events\[1\]（compositionstart）：/ },
    { name: '没有开始的组字事件', input: record([KEYDOWN, END]), message: /^DEF-013 记录 坏的 的 events\[1\]（compositionend）：/ },
  ])('$name', ({ input, message }) => {
    expect(() => imeReplayOf('坏的', input)).toThrow(message)
  })

  it('格式对的记录照常转换', () => {
    expect(imeReplayOf('好的', record([START, END, { ...KEYDOWN, t: 6, key: ' ', code: 'Space', keyCode: 229 }]))).toEqual({
      name: '好的',
      browser: 'webkit',
      policy: 'default',
      removedPairs: 0,
      events: [
        { at: 0, type: 'compositionstart', target: 'hidden-input', data: '', source: 'recorded' },
        { at: 2, type: 'compositionend', target: 'hidden-input', data: '你', source: 'recorded' },
        { at: 6, type: 'keydown', target: 'hidden-input', key: ' ', code: 'Space', keyCode: 229, isComposing: false, meta: false, shift: false, source: 'recorded' },
      ],
      compositions: [{ from: 0, to: 3, text: '你', cancelled: false }],
    })
  })
})

describe('按 userAgent 判定组字的提交顺序', () => {
  const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36'
  const EDGE = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 Edg/141.0.0.0'

  it('Chrome 与 Edge（Chromium 系）是 chrome，Safari 与 Playwright 的 WebKit 是 webkit，认不出的按 chrome', () => {
    expect(compositionOrderOf(CHROME)).toBe('chrome')
    expect(compositionOrderOf(EDGE)).toBe('chrome')
    expect(compositionOrderOf(SAFARI)).toBe('webkit')
    expect(compositionOrderOf('Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0')).toBe('chrome')
  })
})
