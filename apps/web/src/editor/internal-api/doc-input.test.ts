// 文字文档的隐藏输入框（doc-input.ts，M6-P3 S2 spec §2）：按真实 SDK 建出的元素核对 DOM 约定，SDK 改了 id 或标记时这里先失败
import { DocSelectionRenderService } from '@univerjs/docs-ui'
import { afterEach, describe, expect, it } from 'vitest'
import { isDocHiddenInput } from './doc-input.ts'

afterEach(() => {
  document.body.replaceChildren()
})

/**
 * 真实 SDK 给这份文档建的隐藏输入框：docs-ui 的 DocSelectionRenderService._initInput 设 contentEditable、data-u-comp 与 id。
 * 只建它要的两个字段，不走构造与渲染（jsdom 里建不出渲染单元，spec §1.4）
 */
function sdkHiddenInput(unitId: string): HTMLElement {
  const service = Object.create(DocSelectionRenderService.prototype) as object
  const input = document.createElement('div')
  Object.assign(service, { _context: { unitId }, _input: input, _inputParent: document.createElement('div') })
  const initInput = Reflect.get(service, '_initInput') as (this: object) => void
  initInput.call(service)
  document.body.append(input)
  return input
}

describe('文字文档的隐藏输入框', () => {
  it('真实 SDK 建出的这份文档的输入框认得出', () => {
    expect(isDocHiddenInput(sdkHiddenInput('doc-1'), 'doc-1')).toBe(true)
  })

  it('别的文档的输入框不算', () => {
    expect(isDocHiddenInput(sdkHiddenInput('doc-2'), 'doc-1')).toBe(false)
    expect(isDocHiddenInput(sdkHiddenInput('doc-10'), 'doc-1')).toBe(false)
  })

  it('id 相同、没有 SDK 的标记的元素不算', () => {
    const lookalike = document.createElement('div')
    lookalike.id = sdkHiddenInput('doc-1').id
    expect(isDocHiddenInput(lookalike, 'doc-1')).toBe(false)
  })

  it('有标记、id 不对的元素不算（SDK 的其他编辑器）', () => {
    const other = sdkHiddenInput('doc-1')
    other.id = 'doc-1'
    expect(isDocHiddenInput(other, 'doc-1')).toBe(false)
  })

  it('不是元素的目标不算：文字节点、文档、窗口、没有目标', () => {
    const input = sdkHiddenInput('doc-1')
    input.textContent = '你好'
    expect(isDocHiddenInput(input.firstChild, 'doc-1')).toBe(false)
    expect(isDocHiddenInput(document, 'doc-1')).toBe(false)
    expect(isDocHiddenInput(window, 'doc-1')).toBe(false)
    expect(isDocHiddenInput(null, 'doc-1')).toBe(false)
  })
})
