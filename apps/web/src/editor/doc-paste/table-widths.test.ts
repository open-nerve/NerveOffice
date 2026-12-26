// 粘贴的表格每一列多宽（table-widths.ts，M6-P4 S6 spec §5.3）
import { describe, expect, it } from 'vitest'
import { tableColumnWidths } from './table-widths.ts'

const total = (widths: readonly number[]): number => widths.reduce((sum, width) => sum + width, 0)

describe('粘贴的表格每一列多宽', () => {
  it.each([
    ['都没写：平分', [undefined, undefined, undefined], [220, 220, 220]],
    ['比正文窄：照写的', [100, 200], [100, 200]],
    ['没写的平分剩下的', [100, 200, undefined], [100, 200, 360]],
    ['剩下的不多：没写的至少有平均的一半', [400, 400, undefined], [290.11, 290.11, 79.78]],
    ['比正文宽：按比例缩小', [900, 420], [450, 210]],
    ['比单元格的内边距还窄的当作没写', [1, 300, undefined], [180, 300, 180]],
    ['很窄的放宽到放得下一两个字', [30, 200], [40, 200]],
    ['缩小时最窄的一列不再缩，别的列分担', [30, 900, 420], [40, 422.73, 197.27]],
    ['列很多：最窄是平均的一半', [320, ...Array.from<number>({ length: 19 }).fill(20)], [301.71, ...Array.from<number>({ length: 19 }).fill(18.86)]],
  ])('%s', (_name, written, expected) => {
    const widths = tableColumnWidths(written, 660)
    expect(widths).toEqual(expected)
  })

  it('不论写了什么：每一列都不窄于下限，总宽不超过正文，再算一次不变', () => {
    // 固定的种子：线性同余
    let seed = 7
    const next = (limit: number): number => {
      seed = (seed * 48_271) % 2_147_483_647
      return seed % limit
    }
    for (let round = 0; round < 3000; round += 1) {
      const written = Array.from({ length: next(63) + 1 }, () => [undefined, next(3), next(60), next(400), next(5000)][next(5)])
      const widths = tableColumnWidths(written, 660)
      const note = JSON.stringify(written)
      expect(Math.min(...widths), note).toBeGreaterThan(Math.min(40, 330 / written.length) - 0.01)
      expect(total(widths), note).toBeLessThanOrEqual(661)
      expect(tableColumnWidths(widths, 660), note).toEqual(widths)
    }
  })
})
