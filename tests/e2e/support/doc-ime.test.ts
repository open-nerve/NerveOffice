// 文字文档输入法 E2E 的助手（doc-ime.ts，M6-P3 S2 spec §4、§5.2）：
// - DEF-013 的五份记录：原件（spikes/m0/e2e/results/v13/ime-real/）与副本（apps/web 的 editor/testing/def013-records/）的摘要都要等于
//   ime-records.ts 的常量，原件或副本改了就失败；两个目录里都只有这五份；E2E 读副本得到五份回放；
// - 合成的事件：组字的两种提交顺序与页面自检（doc-selftest-input.ts）的序列相同；Safari 的中文标点；回放按记录里的间隔分组
import type { CompositionSegment, ImeReplay, ReplayEvent } from '../../../apps/web/src/editor/testing/ime-records.ts'
import type { ImeStep } from './doc-ime.ts'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { DEF013_RECORDS } from '../../../apps/web/src/editor/testing/ime-records.ts'
import { commitGroup, comparableDocContent, composingGroups, DEF013_COPIES, def013Replays, mergedTextRuns, REPLAY_TASK_GAP_MS, replayGroups, safariPunctuationGroups } from './doc-ime.ts'
import { docContentOf } from './doc-probe.ts'

/** 原件所在的目录（只读，作出处的核对） */
const ORIGINALS = new URL('../../../spikes/m0/e2e/results/v13/ime-real/', import.meta.url)

function sha256Of(file: URL): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

describe('DEF-013 的五份记录：原件与副本', () => {
  it('原件的摘要等于常量', () => {
    for (const { original, sha256 } of DEF013_RECORDS)
      expect(sha256Of(new URL(original, ORIGINALS)), original).toBe(sha256)
  })

  it('副本的摘要等于常量（与原件逐字节相同）', () => {
    for (const { name, sha256 } of DEF013_RECORDS)
      expect(sha256Of(new URL(`${name}.json`, DEF013_COPIES)), name).toBe(sha256)
  })

  it('两个目录里都只有这五份', () => {
    expect(readdirSync(ORIGINALS).sort()).toEqual(DEF013_RECORDS.map(record => record.original).sort())
    expect(readdirSync(DEF013_COPIES).sort()).toEqual(DEF013_RECORDS.map(record => `${record.name}.json`).sort())
  })

  it('E2E 读副本得到五份回放，顺序与常量相同', () => {
    expect(def013Replays().map(replay => replay.name)).toEqual(DEF013_RECORDS.map(record => record.name))
  })
})

/** 组字中的一步（update 与 insertCompositionText 的 input） */
function step(text: string): ImeStep[] {
  return [{ type: 'compositionupdate', data: text }, { type: 'input', inputType: 'insertCompositionText', data: text, isComposing: true }]
}

describe('合成的组字：与页面自检的序列相同', () => {
  it('开始与各步：第一步与开始同一组，之后每步一组', () => {
    expect(composingGroups(['n', 'ni', 'ni h'])).toEqual([
      [{ type: 'compositionstart', data: '' }, ...step('n')],
      step('ni'),
      step('ni h'),
    ])
  })

  it('没有步骤时只有开始', () => {
    expect(composingGroups([])).toEqual([[{ type: 'compositionstart', data: '' }]])
  })

  it('Chrome 的顺序：文字为最终文字的 update 与 input，之后 end', () => {
    expect(commitGroup('chrome', '你好')).toEqual([...step('你好'), { type: 'compositionend', data: '你好' }])
  })

  it('WebKit 的顺序：deleteCompositionText 与 insertFromComposition 的 input，之后 end；没有文字为最终文字的 update', () => {
    expect(commitGroup('webkit', '你好')).toEqual([
      { type: 'input', inputType: 'deleteCompositionText', data: null, isComposing: true },
      { type: 'input', inputType: 'insertFromComposition', data: '你好', isComposing: true },
      { type: 'compositionend', data: '你好' },
    ])
  })
})

describe('Safari 的中文标点（DEF-013 的 d9rkox）', () => {
  it('insertText 的 beforeinput 与 input 一组；之后 keyCode 229、isComposing 为假的按下一组，原来的 keyCode 松开一组', () => {
    expect(safariPunctuationGroups('，', { key: ',', code: 'Comma', keyCode: 188 })).toEqual([
      [
        { type: 'beforeinput', inputType: 'insertText', data: '，', isComposing: false },
        { type: 'input', inputType: 'insertText', data: '，', isComposing: false },
      ],
      [{ type: 'keydown', key: ',', code: 'Comma', keyCode: 229, isComposing: false, shift: false }],
      [{ type: 'keyup', key: ',', code: 'Comma', keyCode: 188, isComposing: false, shift: false }],
    ])
  })
})

/** 回放里的一条事件对应的派发（字段原样） */
function stepOf(event: ReplayEvent): ImeStep {
  if ('keyCode' in event)
    return { type: event.type, key: event.key, code: event.code, keyCode: event.keyCode, isComposing: event.isComposing, shift: event.shift }
  if ('inputType' in event)
    return { type: event.type, inputType: event.inputType, data: event.data, isComposing: event.isComposing }
  return { type: event.type, data: event.data }
}

/** 手写的一份回放：events 都在隐藏输入框上，一次组字是全部 */
function craftedReplay(events: readonly ReplayEvent[]): { readonly replay: ImeReplay, readonly segment: CompositionSegment } {
  const segment: CompositionSegment = { from: 0, to: events.length, text: '你', cancelled: false }
  return { replay: { name: 'crafted', browser: 'webkit', policy: 'default', events, removedPairs: 0, compositions: [segment] }, segment }
}

const BASE = { target: 'hidden-input', source: 'recorded' } as const

describe('DEF-013 的回放按记录里的间隔分组', () => {
  const replays = def013Replays()

  it('每次组字派发的就是段里的事件，字段原样（五份的段里没有 standard 来源的事件与按着 Meta 的按键）', () => {
    for (const replay of replays) {
      for (const segment of replay.compositions)
        expect(replayGroups(replay, segment).flat(), `${replay.name} [${segment.from}, ${segment.to})`).toEqual(replay.events.slice(segment.from, segment.to).map(stepOf))
    }
  })

  it(`同一组里相邻两条的间隔不到 ${REPLAY_TASK_GAP_MS} ms，组与组之间至少 ${REPLAY_TASK_GAP_MS} ms`, () => {
    for (const replay of replays) {
      for (const segment of replay.compositions) {
        const sizes = replayGroups(replay, segment).map(group => group.length)
        const events = replay.events.slice(segment.from, segment.to)
        let position = 0
        for (const [index, size] of sizes.entries()) {
          const group = events.slice(position, position + size)
          for (const [at, event] of group.entries()) {
            const previous = at === 0 ? events[position - 1] : group[at - 1]
            if (previous === undefined)
              continue
            const gap = event.at - previous.at
            if (at === 0)
              expect(gap, `${replay.name} [${segment.from}, ${segment.to}) 第 ${index} 组的开头`).toBeGreaterThanOrEqual(REPLAY_TASK_GAP_MS)
            else
              expect(gap, `${replay.name} [${segment.from}, ${segment.to}) 第 ${index} 组的第 ${at} 条`).toBeLessThan(REPLAY_TASK_GAP_MS)
          }
          position += size
        }
        expect(position).toBe(events.length)
      }
    }
  })

  it('3z2rqh 的第一次组字：WebKit 的提交（删除与插入的 beforeinput、input，以及 end）同一组，之后 229 的按下另成一组', () => {
    const replay = replays.find(candidate => candidate.name === '3z2rqh')
    const segment = replay?.compositions[0]
    if (replay === undefined || segment === undefined)
      throw new Error('没有 3z2rqh 的第一次组字')
    const groups = replayGroups(replay, segment)
    expect(groups.at(-2)).toEqual([
      { type: 'beforeinput', inputType: 'deleteCompositionText', data: null, isComposing: true },
      { type: 'input', inputType: 'deleteCompositionText', data: null, isComposing: true },
      { type: 'beforeinput', inputType: 'insertFromComposition', data: '你好', isComposing: true },
      { type: 'input', inputType: 'insertFromComposition', data: '你好', isComposing: true },
      { type: 'compositionend', data: '你好' },
    ])
    expect(groups.at(-1)).toEqual([{ type: 'keydown', key: ' ', code: 'Space', keyCode: 229, isComposing: false, shift: false }])
  })

  it('不派发 standard 来源的事件与按着 Meta 的按键', () => {
    const { replay, segment } = craftedReplay([
      { ...BASE, at: 0, type: 'compositionstart', data: '' },
      { ...BASE, at: 10, type: 'keydown', key: 'z', code: 'KeyZ', keyCode: 90, isComposing: true, meta: true, shift: false },
      { ...BASE, at: 20, type: 'compositionupdate', data: 'n' },
      { ...BASE, at: 20, source: 'standard', type: 'input', inputType: 'insertText', data: '/', isComposing: false },
      { ...BASE, at: 30, type: 'compositionend', data: '你' },
    ])
    expect(replayGroups(replay, segment)).toEqual([
      [{ type: 'compositionstart', data: '' }],
      [{ type: 'compositionupdate', data: 'n' }],
      [{ type: 'compositionend', data: '你' }],
    ])
  })

  it('段里有目标不是隐藏输入框的事件时报错，写明是哪一份、第几条', () => {
    const { replay, segment } = craftedReplay([
      { ...BASE, at: 0, type: 'compositionstart', data: '' },
      { ...BASE, at: 5, target: { element: 'DIV' }, type: 'keydown', key: 'Escape', code: 'Escape', keyCode: 27, isComposing: true, meta: false, shift: false },
      { ...BASE, at: 30, type: 'compositionend', data: '你' },
    ])
    expect(() => replayGroups(replay, segment)).toThrow('DEF-013 回放 crafted 的 events[1]（keydown）：目标不是隐藏输入框（DIV）')
  })
})

describe('比较用的内容：正文的 textRuns 合并首尾相接、样式相同的段（同 SDK 的 normalizeTextRuns）', () => {
  it('首尾相接、样式相同的两段合成一段（粗体中间输入再撤销之后的样子）', () => {
    expect(mergedTextRuns([{ st: 29, ed: 30, ts: { bl: 1 } }, { st: 30, ed: 31, ts: { bl: 1 } }])).toEqual([{ st: 29, ed: 31, ts: { bl: 1 } }])
  })

  it('连着的几段一并合成；样式按值比较，不看键的顺序；没有 ts 与空的 ts 相同', () => {
    expect(mergedTextRuns([
      { st: 0, ed: 1, ts: { cl: { rgb: '#1B1C1F' }, bl: 1 } },
      { st: 1, ed: 2, ts: { bl: 1, cl: { rgb: '#1B1C1F' } } },
      { st: 2, ed: 4, ts: { cl: { rgb: '#1B1C1F' }, bl: 1 } },
      { st: 4, ed: 5 },
      { st: 5, ed: 6, ts: {} },
    ])).toEqual([{ st: 0, ed: 4, ts: { cl: { rgb: '#1B1C1F' }, bl: 1 } }, { st: 4, ed: 6, ts: {} }])
  })

  it('样式不同（输入的字带主题的文字颜色）、中间隔着字、sId 或别的字段不同的都不合', () => {
    const runs = [
      { st: 29, ed: 30, ts: { bl: 1 } },
      { st: 30, ed: 32, ts: { cl: { rgb: '#1B1C1F' }, bl: 1 } },
      { st: 32, ed: 33, ts: { bl: 1 } },
      { st: 34, ed: 35, ts: { bl: 1 } },
      { st: 35, ed: 36, ts: { bl: 1 }, sId: 'a' },
      { st: 36, ed: 37, ts: { bl: 1 }, sId: 'b' },
      { st: 37, ed: 38, ts: { bl: 1 }, sId: 'b', extra: 1 },
    ]
    expect(mergedTextRuns(runs)).toEqual(runs)
  })

  it('只改正文的 textRuns，别的与 docContentOf 的口径相同（去掉缩放等视图状态、空的资源）', () => {
    const snapshot = JSON.stringify({
      id: 'doc',
      body: { dataStream: '加粗\r\n', textRuns: [{ st: 0, ed: 1, ts: { bl: 1 } }, { st: 1, ed: 2, ts: { bl: 1 } }], paragraphs: [{ startIndex: 2 }] },
      settings: { zoomRatio: 1.5 },
      resources: [{ name: 'EMPTY', data: '' }],
    })
    const expected = docContentOf(snapshot) as { body: Record<string, unknown> }
    expect(comparableDocContent(snapshot)).toEqual({ ...expected, body: { ...expected.body, textRuns: [{ st: 0, ed: 2, ts: { bl: 1 } }] } })
  })

  it('没有 textRuns 的正文原样', () => {
    const snapshot = JSON.stringify({ id: 'doc', body: { dataStream: '\r\n' } })
    expect(comparableDocContent(snapshot)).toEqual(docContentOf(snapshot))
  })
})
