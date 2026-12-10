// 文字文档的输入法 E2E 的助手（M6-P3 S2 spec §4、§5.2）。DEF-013 的五份记录：E2E 在 Node 里读 web 的单元测试用的同一批副本
// （apps/web 的 editor/testing/def013-records/），经与页面自检共用的转换（ime-records.ts，不引用任何模块）得到回放
import type { ImeReplay } from '../../../apps/web/src/editor/testing/ime-records.ts'
import { readFileSync } from 'node:fs'
import { DEF013_RECORDS, imeReplayOf } from '../../../apps/web/src/editor/testing/ime-records.ts'

/** 五份记录的副本所在的目录：每份是 <名字>.json（名字见 DEF013_RECORDS） */
export const DEF013_COPIES = new URL('../../../apps/web/src/editor/testing/def013-records/', import.meta.url)

/** 读副本、转换成回放，按 DEF013_RECORDS 的顺序 */
export function def013Replays(): ImeReplay[] {
  return DEF013_RECORDS.map(({ name }) => imeReplayOf(name, JSON.parse(readFileSync(new URL(`${name}.json`, DEF013_COPIES), 'utf8'))))
}
