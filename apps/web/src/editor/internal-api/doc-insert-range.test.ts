// 段落菜单设下的插入位置（doc-insert-range.ts，M6-P3 S4 spec §4.2）：docs 的 DocContentInsertService 只有取走、没有只看。
// 用真实的服务（@univerjs/docs 导出的类），核对只看之后 SDK 的命令仍取得到、别的文档的不动、清掉之后取不到
import type { Univer } from '@univerjs/core'
import { DocContentInsertService } from '@univerjs/docs'
import { describe, expect, it } from 'vitest'
import { clearDocInsertPosition, peekDocInsertPosition, setDocInsertPosition } from './doc-insert-range.ts'

const UNIT = 'doc-1'

/** 只有给定服务的假 Univer：注入器按标识取 */
function univerWith(services: ReadonlyMap<unknown, unknown>): Univer {
  const injector = { has: (token: unknown) => services.has(token), get: (token: unknown) => services.get(token) }
  return { __getInjector: () => injector } as unknown as Univer
}

function withService(): { readonly univer: Univer, readonly service: DocContentInsertService } {
  const service = new DocContentInsertService()
  return { univer: univerWith(new Map([[DocContentInsertService, service]])), service }
}

describe('段落菜单设下的插入位置', () => {
  it('只看：交回开始偏移与 segmentId，原样放回，SDK 的命令之后仍取得到同一份', () => {
    const { univer, service } = withService()
    const range = { unitId: UNIT, startOffset: 12, endOffset: 12, segmentId: '' }
    service.setInsertRange(range)
    expect(peekDocInsertPosition(univer, UNIT)).toEqual({ start: 12, segmentId: '' })
    expect(peekDocInsertPosition(univer, UNIT)).toEqual({ start: 12, segmentId: '' })
    expect(service.consumeInsertRange(UNIT)).toBe(range)
    expect(peekDocInsertPosition(univer, UNIT)).toBeUndefined()
  })

  it('没有 segmentId 的算正文（空串）；页眉页脚里的照实交回', () => {
    const { univer, service } = withService()
    service.setInsertRange({ unitId: UNIT, startOffset: 3, endOffset: 3 })
    expect(peekDocInsertPosition(univer, UNIT)).toEqual({ start: 3, segmentId: '' })
    service.setInsertRange({ unitId: UNIT, startOffset: 4, endOffset: 4, segmentId: 'header-1' })
    expect(peekDocInsertPosition(univer, UNIT)).toEqual({ start: 4, segmentId: 'header-1' })
  })

  it('别的文档的位置：交回 undefined，留着不动', () => {
    const { univer, service } = withService()
    const other = { unitId: 'other', startOffset: 5, endOffset: 5, segmentId: '' }
    service.setInsertRange(other)
    expect(peekDocInsertPosition(univer, UNIT)).toBeUndefined()
    expect(service.consumeInsertRange('other')).toBe(other)
  })

  it('设下的位置：SDK 的命令取得到，在正文里、没有选中文字；换掉原来的', () => {
    const { univer, service } = withService()
    service.setInsertRange({ unitId: 'other', startOffset: 5, endOffset: 5, segmentId: '' })
    setDocInsertPosition(univer, UNIT, 9)
    expect(service.consumeInsertRange(UNIT)).toEqual({ unitId: UNIT, startOffset: 9, endOffset: 9, segmentId: '' })
  })

  it('清掉之后取不到', () => {
    const { univer, service } = withService()
    service.setInsertRange({ unitId: UNIT, startOffset: 7, endOffset: 7, segmentId: '' })
    clearDocInsertPosition(univer)
    expect(peekDocInsertPosition(univer, UNIT)).toBeUndefined()
    expect(service.consumeInsertRange(UNIT)).toBeNull()
  })

  it('服务不在（没注册 docs 插件）时不抛出：只看交回 undefined，设下与清掉什么也不做', () => {
    const univer = univerWith(new Map())
    expect(() => setDocInsertPosition(univer, UNIT, 1)).not.toThrow()
    expect(peekDocInsertPosition(univer, UNIT)).toBeUndefined()
    expect(() => clearDocInsertPosition(univer)).not.toThrow()
  })
})
