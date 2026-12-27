// 粘贴之后的一句说明（paste-notice.ts，M6-P4 S6 spec §7）
import { expect, it } from 'vitest'
import { DOC_PASTE_TEXTS } from '../profile/doc-locale.ts'
import { newPasteReport } from './paste-clean.ts'
import { pasteNotice } from './paste-notice.ts'

const { plain, cellTables, cellImages, images, nothing, failed, undone } = DOC_PASTE_TEXTS

it('都带进来了就不说；没能照原样带进来的一次说清', () => {
  expect(pasteNotice(newPasteReport(), true)).toBeUndefined()
  expect(pasteNotice({ ...newPasteReport(), images: 2 }, true)).toBe(images(2))
  expect(pasteNotice({ ...newPasteReport(), images: 1, cellImages: 3, cellTables: true, plain: true }, true)).toBe(`${plain}${cellTables}${cellImages}${images(1)}`)
})

it('没有写进文档：先说没有粘贴，再说少了什么', () => {
  expect(pasteNotice(newPasteReport(), false)).toBe(failed)
  expect(pasteNotice({ ...newPasteReport(), empty: true }, false)).toBe(nothing)
  expect(pasteNotice({ ...newPasteReport(), empty: true, images: 1 }, false)).toBe(`${nothing}${images(1)}`)
})

it('写到一半退回去了：只说没有变，少了什么不用说', () => {
  expect(pasteNotice({ ...newPasteReport(), undone: true, images: 1 }, false)).toBe(undone)
})
