// 覆盖 SDK 界面文字的共用部分（M6-P2 S5 由 locale.ts 挪来，表格与文字文档共用）：深合并的用例原在 locale.test.ts
import type { ILanguagePack } from '@univerjs/core'
import { describe, expect, it } from 'vitest'
import { overrideLanguagePack, READ_ONLY_TEXT_PREFIX } from './locale-override.ts'

describe('语言包的深合并', () => {
  const base: ILanguagePack = { a: { b: { c: '原来', d: '不动' }, e: '也不动' }, f: '顶层' }

  it('只替换给出的叶子，不改传入的对象', () => {
    const merged = overrideLanguagePack(base, { a: { b: { c: '新的' } } })
    expect(merged).toEqual({ a: { b: { c: '新的', d: '不动' }, e: '也不动' }, f: '顶层' })
    expect(base).toEqual({ a: { b: { c: '原来', d: '不动' }, e: '也不动' }, f: '顶层' })
  })

  it('路径不存在或类型不对：报错（写错了键名，或者 SDK 升级后改了名）', () => {
    expect(() => overrideLanguagePack(base, { a: { x: '新的' } })).toThrow('a.x')
    expect(() => overrideLanguagePack(base, { f: { g: '新的' } })).toThrow('f')
  })
})

describe('只读的说法', () => {
  it('两类文档的只读提示都以同一句开头', () => {
    expect(READ_ONLY_TEXT_PREFIX).toBe('这份文档只能查看，')
  })
})
