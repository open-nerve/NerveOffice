// DEF-013 的五份记录（M6-P3 S2 spec §4）：副本（./def013-records/，与 spikes/m0/e2e/results/v13/ime-real/ 的原件逐字节相同）按模块引入原文，
// 给 ime-records.test.ts 与 doc-input/ime-normalize.test.ts 的回放用。web 的单元测试读不了文件，模块边界也不许引用 spikes/；
// 原件与副本的摘要由 E2E 一侧的 Node 测试（tests/e2e/support/doc-ime.test.ts）核对
import type { ImeReplay } from './ime-records.ts'
import R3Z2RQH from './def013-records/3z2rqh.json?raw'
import D9RKOX from './def013-records/d9rkox.json?raw'
import K4GSD7 from './def013-records/k4gsd7.json?raw'
import VEV6YO from './def013-records/vev6yo.json?raw'
import XX68YX from './def013-records/xx68yx.json?raw'
import { DEF013_RECORDS, imeReplayOf } from './ime-records.ts'

const TEXTS: Readonly<Record<string, string>> = { 'k4gsd7': K4GSD7, '3z2rqh': R3Z2RQH, 'd9rkox': D9RKOX, 'xx68yx': XX68YX, 'vev6yo': VEV6YO }

/** 副本的原文（名字见 ime-records.ts 的 DEF013_RECORDS） */
export function def013Text(name: string): string {
  const text = TEXTS[name]
  if (text === undefined)
    throw new Error(`没有这份 DEF-013 记录的副本：${name}`)
  return text
}

/** 五份记录的回放，按 DEF013_RECORDS 的顺序 */
export function def013Replays(): ImeReplay[] {
  return DEF013_RECORDS.map(({ name }) => imeReplayOf(name, JSON.parse(def013Text(name))))
}
