// 数据验证的详情面板（US-M5-04 的 data-validation-panel.spec.ts；M6-P3 S12 的 ime.spec.ts 在应用范围框里组字，DEF-098）
import type { Locator, Page } from '@playwright/test'
import sharp from 'sharp'
import { nameBox } from './editor-probe.ts'
import { expect } from './fixtures.ts'
import { pressUniverShortcut } from './keyboard.ts'

/**
 * 应用范围框的隐藏输入框：sheets-formula-ui 的 RangeSelector 画的是 docs-ui 的 RichTextEditor，单元 id 是内部编辑器的前缀加
 * RICH_TEXT_EDITOR- 与随机串（docs-ui 1.0.1 的 lib/es/index.js:30971）
 */
export const DATA_VALIDATION_RANGE_INPUT = '[data-u-comp="editor"][id^="__editor___INTERNAL_EDITOR__RICH_TEXT_EDITOR-"]'

/** 数据验证的详情面板 */
export function dataValidationDetail(page: Page): Locator {
  return page.locator('[data-u-comp="data-validation-detail"]')
}

/**
 * 选中应用范围框里的文字：等范围文字画出，双击文字，等范围框的内部文档取得焦点，再全选；核对全选没有误作用到主表
 * （名称框仍是打开面板时选中的 selected）
 */
export async function selectDataValidationRangeText(page: Page, selected: string): Promise<void> {
  const canvas = dataValidationDetail(page).locator('canvas').filter({ visible: true }).first()
  // 详情 DOM 先于内部文档绘制出现；确认范围文字已画出，避免点击尚未就绪的画布只触发 React 的 mouseup 聚焦。
  await expect.poll(async () => {
    const { data, info } = await sharp(await canvas.screenshot({ scale: 'css' })).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    let ink = 0
    for (let offset = 0; offset < data.length; offset += info.channels) {
      if (data[offset + 3]! > 128 && Math.min(data[offset]!, data[offset + 1]!, data[offset + 2]!) < 180)
        ink += 1
    }
    return ink
  }, { message: '范围文字须已绘制，再进行真实文本选择' }).toBeGreaterThan(5)
  // 范围从画布左端绘制；双击实际文字建立文档选区，再全选。仅取得隐藏输入框的 DOM 焦点还不代表选区就绪。
  await canvas.dblclick({ position: { x: 12, y: 8 } })
  // 等内部文档取得焦点，再核对全选没有误作用到主表。
  await expect(page.locator(DATA_VALIDATION_RANGE_INPUT)).toBeFocused()
  await pressUniverShortcut(page, 'A')
  await expect(nameBox(page)).toHaveValue(selected)
}
