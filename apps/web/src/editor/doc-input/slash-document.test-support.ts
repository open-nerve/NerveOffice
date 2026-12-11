// `/` 的接管用的假文档接口（slash-input.ts 的 SlashDocument，M6-P3 S3 spec §2）：slash-input.test.ts 与 input-policy.test.ts 共用。
// 插入换掉选区、删去光标前一个字，其他命令只记下；都同步改完再交回（同 SDK：命令的 mutation 在执行的调用里同步完成）
import type { SlashDocument } from './slash-input.ts'
import { DOC_TABLE_TOKENS } from '@nerve-office/contracts'

export const INSERT = 'doc.command.insert-special-character'
export const DELETE_LEFT = 'doc.command.delete-left'
/** 插入 `/` 那一次执行的记录 */
export const INSERT_SLASH = `${INSERT} {"value":"/"}`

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
  stream: string
  range: { start: number, end: number } | undefined
  /** 执行过的命令：id，带参数时后跟参数的 JSON；同时记进 log（给了的话） */
  readonly calls: string[]
  /** 按命令的 id 换掉执行的结果（不再改正文） */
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
    selection: () => document.range,
    execute: async (id, params) => {
      const call = params === undefined ? id : `${id} ${JSON.stringify(params)}`
      document.calls.push(call)
      log?.push(`execute:${call}`)
      const result = document.results.get(id)
      if (result !== undefined)
        return result()
      const range = document.range
      if (id === INSERT && range !== undefined) {
        const { value } = params as { value: string }
        document.stream = `${document.stream.slice(0, range.start)}${value}${document.stream.slice(range.end)}`
        document.range = { start: range.start + value.length, end: range.start + value.length }
      }
      if (id === DELETE_LEFT && range !== undefined && range.start === range.end && range.start > 0) {
        document.stream = `${document.stream.slice(0, range.start - 1)}${document.stream.slice(range.start)}`
        document.range = { start: range.start - 1, end: range.start - 1 }
      }
      return true
    },
  }
  return document
}
