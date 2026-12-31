// `/` 的接管用的假文档接口（slash-input.ts 的 SlashDocument，M6-P3 S3 spec §2）：slash-input.test.ts 与 input-policy.test.ts 共用。
// 插入换掉选区、删去光标前一个字，其他命令只记下；都同步改完再交回（同 SDK：命令的 mutation 在执行的调用里同步完成）
import type { SlashDocument } from './slash-input.ts'
import { DOC_TABLE_TOKENS } from '@nerve-office/contracts'

export const INSERT = 'doc.command.insert-special-character'
export const DELETE_LEFT = 'doc.command.delete-left'
/** 插入 `/` 那一次执行的记录 */
export const INSERT_SLASH = `${INSERT} {"value":"/"}`
/** 选区不折叠时把整个选区换成 `/` 的记录（SlashDocument.replaceSelection） */
export const REPLACE_SLASH = 'replaceSelection "/"'

const { tableStart, rowStart, cellStart, cellEnd, rowEnd, tableEnd } = DOC_TABLE_TOKENS

/** 一份正文与光标的偏移 */
export interface DocSample {
  readonly stream: string
  readonly caret: number
}

/** 非空段落“ab”，光标在 a 与 b 之间 */
export const IN_TEXT: DocSample = { stream: 'ab\r\n', caret: 1 }
/** “ab”之后的空段落 */
export const EMPTY_PARAGRAPH: DocSample = { stream: 'ab\r\r\n', caret: 3 }
/** 空单元格里的空段落 */
export const EMPTY_CELL: DocSample = { stream: `${tableStart}${rowStart}${cellStart}\r\n${cellEnd}${rowEnd}${tableEnd}\r\n`, caret: 3 }

export interface FakeDocument extends SlashDocument {
  /** 可以换掉：模拟读选区出错 */
  selection: SlashDocument['selection']
  /** 可以换掉：模拟执行时同步抛出 */
  execute: SlashDocument['execute']
  /** 可以换掉：模拟换掉选区时同步抛出 */
  replaceSelection: SlashDocument['replaceSelection']
  stream: string
  /** more：另外还选着别的（SlashSelection），不写时没有 */
  range: { start: number, end: number, more?: boolean } | undefined
  /** 执行过的命令：id，带参数时后跟参数的 JSON；换掉选区记作 replaceSelection 与文字的 JSON；同时记进 log（给了的话） */
  readonly calls: string[]
  /** 按命令的 id（换掉选区是 replaceSelection）换掉执行的结果（不再改正文） */
  readonly results: Map<string, () => Promise<boolean>>
}

/** 假的文档；log 给了时，执行的命令另记一行 `execute:<记录>`，与别的事件排在一起核对先后 */
export function fakeDocument({ stream, caret }: DocSample, log?: string[]): FakeDocument {
  const document: FakeDocument = {
    stream,
    range: { start: caret, end: caret },
    calls: [],
    results: new Map(),
    dataStream: () => document.stream,
    selection: () => document.range === undefined ? undefined : { more: false, ...document.range },
    execute: async (id, params) => {
      record(params === undefined ? id : `${id} ${JSON.stringify(params)}`)
      const result = document.results.get(id)
      if (result !== undefined)
        return result()
      const range = document.range
      if (id === INSERT)
        replaceRange((params as { value: string }).value)
      if (id === DELETE_LEFT && range !== undefined && range.start === range.end && range.start > 0) {
        document.stream = `${document.stream.slice(0, range.start - 1)}${document.stream.slice(range.start)}`
        document.range = { start: range.start - 1, end: range.start - 1 }
      }
      return true
    },
    replaceSelection: async (text) => {
      record(`replaceSelection ${JSON.stringify(text)}`)
      const result = document.results.get('replaceSelection')
      if (result !== undefined)
        return result()
      replaceRange(text)
      return true
    },
  }
  function record(call: string): void {
    document.calls.push(call)
    log?.push(`execute:${call}`)
  }
  /** 选区换成 text，光标落在它之后 */
  function replaceRange(text: string): void {
    const range = document.range
    if (range === undefined)
      return
    document.stream = `${document.stream.slice(0, range.start)}${text}${document.stream.slice(range.end)}`
    document.range = { start: range.start + text.length, end: range.start + text.length }
  }
  return document
}
