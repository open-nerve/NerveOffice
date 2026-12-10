// DEF-013 的五份记录（doc-ime.ts，M6-P3 S2 spec §4）：原件（spikes/m0/e2e/results/v13/ime-real/）与副本（apps/web 的
// editor/testing/def013-records/）的摘要都要等于 ime-records.ts 的常量，原件或副本改了就失败；两个目录里都只有这五份；E2E 读副本得到五份回放
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { DEF013_RECORDS } from '../../../apps/web/src/editor/testing/ime-records.ts'
import { DEF013_COPIES, def013Replays } from './doc-ime.ts'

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
