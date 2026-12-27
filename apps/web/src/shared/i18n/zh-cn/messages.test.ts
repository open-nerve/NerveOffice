import { DOCUMENT_TYPES, UNKNOWN_DOCUMENT_TYPE } from '@nerve-office/contracts'
import { describe, expect, it } from 'vitest'
import { messages } from './messages.ts'

describe('文档类型的名称（列表、管理端的转移页）', () => {
  it('表格与文字文档各有名称；响应里没见过的类型是以后的版本加的，说明“未知类型”并请人刷新页面（M6 总设计 §2.2 第 5 条，US-M6-14）', () => {
    expect(messages.documents.typeName('sheet')).toBe('表格')
    expect(messages.documents.typeName('doc')).toBe('文字文档')
    expect(messages.documents.typeName(UNKNOWN_DOCUMENT_TYPE)).toBe('未知类型（请刷新页面）')
    const names = DOCUMENT_TYPES.map(type => messages.documents.typeName(type))
    expect(new Set([...names, messages.documents.typeName(UNKNOWN_DOCUMENT_TYPE)]).size).toBe(DOCUMENT_TYPES.length + 1)
  })
})

describe('新建的文案按类型（M6-P2 S7）', () => {
  const text = messages.documents
  const NOT_REFRESHED = '列表没能刷新，显示的可能还是之前的，请稍后再看'

  it('表格的每一条与按类型给出之前逐字节相同', () => {
    expect(text.create('sheet')).toBe('新建表格')
    expect(text.createFailed('sheet', '原因')).toBe('新建表格失败：原因')
    expect(text.createOutcomeUnknown('sheet', '原因', true)).toBe('没能确认表格是否已经建好（原因）。列表已刷新；再点"新建表格"不会重复新建。')
    expect(text.createOutcomeUnknown('sheet', '原因', false)).toBe(`没能确认表格是否已经建好（原因）。${NOT_REFRESHED}；再点"新建表格"不会重复新建。`)
    expect(text.createdEarlier('sheet', true)).toBe('上一次新建可能已经建好（当时没能确认结果），列表已刷新：先在列表里找找它；还要另建一份时再点"新建表格"。')
    expect(text.createdEarlier('sheet', false)).toBe(`上一次新建可能已经建好（当时没能确认结果），${NOT_REFRESHED}：先在列表里找找它；还要另建一份时再点"新建表格"。`)
    expect(text.createdReplayed('sheet', '周报')).toBe('上一次新建其实已经完成（当时没能确认结果），这次没有再建一份：就是「周报」。还要另建一份时，再点"新建表格"。')
    expect(text.createDenied('sheet', '原因')).toBe('没能新建表格：原因')
  })

  it('文字文档的各条换成它的名称（按钮写"新建文字文档"）；进行中与"打开它"两类共用', () => {
    expect(text.create('doc')).toBe('新建文字文档')
    expect(text.createFailed('doc', '原因')).toBe('新建文字文档失败：原因')
    expect(text.createOutcomeUnknown('doc', '原因', true)).toBe('没能确认文字文档是否已经建好（原因）。列表已刷新；再点"新建文字文档"不会重复新建。')
    expect(text.createdEarlier('doc', false)).toBe(`上一次新建可能已经建好（当时没能确认结果），${NOT_REFRESHED}：先在列表里找找它；还要另建一份时再点"新建文字文档"。`)
    expect(text.createdReplayed('doc', '会议纪要')).toBe('上一次新建其实已经完成（当时没能确认结果），这次没有再建一份：就是「会议纪要」。还要另建一份时，再点"新建文字文档"。')
    expect(text.createDenied('doc', '空间已归档，只能查看')).toBe('没能新建文字文档：空间已归档，只能查看')
    expect(text.creating).toBe('正在新建…')
    expect(text.openReplayed).toBe('打开它')
  })
})
