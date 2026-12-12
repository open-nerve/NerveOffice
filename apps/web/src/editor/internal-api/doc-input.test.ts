// 文字文档的隐藏输入框（doc-input.ts，M6-P3 S2 spec §2）：按真实 SDK 建出的元素核对 DOM 约定，SDK 改了 id 或标记时这里先失败。
// 表格编辑器页认全部 docs-ui 编辑框的判定（isAnyDocHiddenInput，S2 spec §10，DEF-098）同样按真实 SDK 建出的元素核对
import { DocSelectionRenderService } from '@univerjs/docs-ui'
import { afterEach, describe, expect, it } from 'vitest'
import { clearDocHiddenInput, docHiddenInputText, isAnyDocHiddenInput, isDocHiddenInput, isDocHiddenInputScroll } from './doc-input.ts'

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

describe('任何一份文档的隐藏输入框（isAnyDocHiddenInput，M6-P3 S2 spec §10，DEF-098）', () => {
  it.each([
    ['单元格编辑器', '__INTERNAL_EDITOR__DOCS_NORMAL'],
    ['编辑栏', '__INTERNAL_EDITOR__DOCS_FORMULA_BAR'],
    ['面板里的公式框', '__INTERNAL_EDITOR__embedding_formula_editor-3fa9'],
    ['范围选择框（RichTextEditor）', '__INTERNAL_EDITOR__RICH_TEXT_EDITOR-8c1d'],
    ['调用方给的、不带内部编辑器前缀的编辑器', 'custom-editor'],
    ['文字文档', 'doc-1'],
  ])('真实 SDK 建出的输入框都认得出，不论单元 id：%s', (_name, unitId) => {
    expect(isAnyDocHiddenInput(sdkHiddenInput(unitId))).toBe(true)
  })

  it('id 对、没有 SDK 的标记的元素不算', () => {
    const lookalike = document.createElement('div')
    lookalike.id = sdkHiddenInput('doc-1').id
    expect(isAnyDocHiddenInput(lookalike)).toBe(false)
  })

  it('有标记、id 不以前缀开头或只有前缀的元素不算', () => {
    const other = sdkHiddenInput('doc-1')
    other.id = 'doc-1'
    expect(isAnyDocHiddenInput(other)).toBe(false)
    other.id = 'x__editor_doc-1'
    expect(isAnyDocHiddenInput(other)).toBe(false)
    other.id = '__editor_'
    expect(isAnyDocHiddenInput(other)).toBe(false)
  })

  it('不是元素的目标不算：文字节点、文档、窗口、没有目标；页头那样的普通输入框也不算', () => {
    const input = sdkHiddenInput('doc-1')
    input.textContent = '你好'
    expect(isAnyDocHiddenInput(input.firstChild)).toBe(false)
    expect(isAnyDocHiddenInput(document)).toBe(false)
    expect(isAnyDocHiddenInput(window)).toBe(false)
    expect(isAnyDocHiddenInput(null)).toBe(false)
    const field = document.createElement('input')
    document.body.append(field)
    expect(isAnyDocHiddenInput(field)).toBe(false)
  })
})

/** SDK 处理隐藏输入框事件的那一步（DocSelectionRenderService._eventHandle）：交回它读到的文字。取选区的几个方法换成空的（jsdom 里没有渲染单元） */
function sdkEventHandle(input: HTMLElement, preserveInput: boolean): string {
  const service = Object.create(DocSelectionRenderService.prototype) as object
  Object.assign(service, { _input: input, _getPendingSelection: () => null, _getAllTextRanges: () => [], _getActiveRange: () => null })
  const eventHandle = Reflect.get(service, '_eventHandle') as (this: object, event: Event, func: (config: { content: string }) => void, preserveInput: boolean) => void
  let content: string | undefined
  eventHandle.call(service, new Event('input'), (config) => {
    content = config.content
  }, preserveInput)
  if (content === undefined)
    throw new Error('SDK 没有交出读到的文字')
  return content
}

describe('隐藏输入框的文字（M6-P3 S3 spec §7）：与 SDK 的 _eventHandle 同一个口径', () => {
  it.each([
    ['只有 `/`', '/'],
    ['几段文字', '<span>a</span>/<b>b</b>'],
    ['空的', ''],
  ])('读到的文字与 SDK 读到的一致：%s', (_name, html) => {
    const input = sdkHiddenInput('doc-1')
    input.innerHTML = html
    expect(docHiddenInputText(input)).toBe(sdkEventHandle(input, true))
  })

  it('清空之后的样子与 SDK 处理完 keydown、input、compositionend 时一样（没有子节点、文字为空）', () => {
    const bySdk = sdkHiddenInput('doc-1')
    bySdk.innerHTML = '<span>/</span>x'
    sdkEventHandle(bySdk, false)
    const byPlatform = sdkHiddenInput('doc-2')
    byPlatform.innerHTML = '<span>/</span>x'
    clearDocHiddenInput(byPlatform)
    expect(byPlatform.innerHTML).toBe(bySdk.innerHTML)
    expect(byPlatform.childNodes.length).toBe(0)
    expect(docHiddenInputText(byPlatform)).toBe('')
  })
})

/**
 * 真实 SDK 给这份文档建的整个输入框容器：docs-ui 的 DocSelectionRenderService._initDOM 建容器、1px 的父元素与输入框（_initInput 设样式），
 * 没有布局服务的根容器时放在 body 下。收事件的那一步换成空的（jsdom 里建不出渲染单元）
 */
function sdkInputDom(unitId: string): { readonly container: HTMLElement, readonly inputParent: HTMLElement, readonly input: HTMLElement } {
  const service = Object.create(DocSelectionRenderService.prototype) as object
  Object.assign(service, { _context: { unitId }, _layoutService: { rootContainerElement: null }, _initInputEvents: () => {} })
  const initDom = Reflect.get(service, '_initDOM') as (this: object) => void
  initDom.call(service)
  const field = (name: string): HTMLElement => Reflect.get(service, name) as HTMLElement
  return { container: field('_container'), inputParent: field('_inputParent'), input: field('_input') }
}

describe('隐藏输入框容器里的滚动（M6-P3 S3 spec §4.5）：组字的文字进出时，SDK 包着输入框的 1px 父元素随光标滚动', () => {
  it('真实 SDK 把输入框包在 1px、overflow: hidden 的父元素里，放进这份文档的输入框容器：容器里的 scroll 都算', () => {
    const { container, inputParent, input } = sdkInputDom('doc-1')
    expect(input.parentElement).toBe(inputParent)
    expect(inputParent.parentElement).toBe(container)
    expect([inputParent.style.width, inputParent.style.height, inputParent.style.overflow]).toEqual(['1px', '1px', 'hidden'])
    expect(isDocHiddenInputScroll(inputParent, input)).toBe(true)
    expect(isDocHiddenInputScroll(input, input)).toBe(true)
    expect(isDocHiddenInputScroll(container, input)).toBe(true)
  })

  it('容器之外的不算：body、文档、窗口、没有目标、别的文档的输入框容器', () => {
    const { input } = sdkInputDom('doc-1')
    const other = sdkInputDom('doc-2')
    expect(isDocHiddenInputScroll(document.body, input)).toBe(false)
    expect(isDocHiddenInputScroll(document, input)).toBe(false)
    expect(isDocHiddenInputScroll(window, input)).toBe(false)
    expect(isDocHiddenInputScroll(null, input)).toBe(false)
    expect(isDocHiddenInputScroll(other.inputParent, input)).toBe(false)
  })

  it('输入框不在这份文档的输入框容器里时一律不算（只按 SDK 的这个结构认）', () => {
    const loose = sdkHiddenInput('doc-1')
    expect(isDocHiddenInputScroll(loose, loose)).toBe(false)
    expect(isDocHiddenInputScroll(document.body, loose)).toBe(false)
    const { inputParent } = sdkInputDom('doc-2')
    inputParent.append(loose)
    expect(isDocHiddenInputScroll(inputParent, loose)).toBe(false)
  })
})
