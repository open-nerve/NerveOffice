import { describe, expect, it } from 'vitest'
import { resultFileName } from './result-file.ts'

describe('结果文件的名字', () => {
  it('按开始的时刻命名（UTC，没有冒号与毫秒）', () => {
    expect(resultFileName(new Date('2026-10-04T02:31:05.123Z'))).toBe('2026-10-04T02-31-05Z.json')
  })
})
