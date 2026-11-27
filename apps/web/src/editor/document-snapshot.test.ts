import { describe, expect, it } from 'vitest'
import { DocEditorLoadError } from './doc-editor-error.ts'
import { parseDocumentSnapshot } from './document-snapshot.ts'

const VALID = { id: 'doc-1', body: { dataStream: '正文\r\n' }, documentStyle: {}, resources: [] }

function failureOf(text: string): unknown {
  try {
    parseDocumentSnapshot(text)
    return null
  }
  catch (error) {
    return error
  }
}

describe('载入前核对文字文档快照的基本结构', () => {
  it('取出 unitId，交给 SDK 的对象每次都是新解析的', () => {
    const text = JSON.stringify(VALID)
    const first = parseDocumentSnapshot(text)
    const second = parseDocumentSnapshot(text)
    expect(first.unitId).toBe('doc-1')
    expect(first.data).toEqual(VALID)
    expect(first.data).not.toBe(second.data)
  })

  it.each([
    ['不是 JSON', '{'],
    ['顶层是数组', '[]'],
    ['顶层是 null', 'null'],
    ['顶层是字符串', '"x"'],
    ['没有 id', JSON.stringify({ ...VALID, id: undefined })],
    ['id 是空字符串', JSON.stringify({ ...VALID, id: '' })],
    ['id 不是字符串', JSON.stringify({ ...VALID, id: 1 })],
    ['没有 body', JSON.stringify({ ...VALID, body: undefined })],
    ['body 不是对象', JSON.stringify({ ...VALID, body: [] })],
    ['body.dataStream 不是字符串', JSON.stringify({ ...VALID, body: { dataStream: 1 } })],
    ['body 没有 dataStream', JSON.stringify({ ...VALID, body: {} })],
    ['是工作簿', JSON.stringify({ id: 'unit-1', sheetOrder: ['sheet-1'], sheets: { 'sheet-1': { id: 'sheet-1' } } })],
  ])('%s：按 snapshot-invalid 失败', (_, text) => {
    const error = failureOf(text)
    expect(error).toBeInstanceOf(DocEditorLoadError)
    expect((error as DocEditorLoadError).reason).toBe('snapshot-invalid')
  })

  it('解析失败时保留原来的错误', () => {
    expect((failureOf('{') as Error).cause).toBeInstanceOf(SyntaxError)
  })
})
