// 表格编辑器页的输入策略（M6-P3 S2 spec §9、§10，DEF-097、DEF-098）：装上之后，页面上全部 docs-ui 编辑器的隐藏输入框（单元格编辑器、编辑栏、
// 面板里的公式框与范围选择框等；按 id 的前缀与 SDK 的标记现查，装上之后才建的也认）上的组字按 Chrome 的顺序到达 SDK；不是 docs-ui 隐藏输入框的元素
// 原样放行；销毁时待发的先补发，之后不再拦。归一本身的各种情形在 ime/ime-normalize.test.ts。
// 收尾时还没选定的拼音撤回（M6-P5 S8，DEF-107）
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { watchComposition } from './composition-watch.ts'
import { installSheetInputPolicy } from './sheet-input-policy.ts'

/** SDK 在隐藏输入框上（目标阶段）收到的组字事件：类型与文字 */
type Received = readonly [type: string, data: string]

/**
 * 单元格编辑器的单元 id：core 的 DOCS_NORMAL_EDITOR_UNIT_ID_KEY 的值。E2E 里聚焦之后的活动元素就是 #__editor_ 加它
 * （S2 第 4 批的观察）。表格编辑器页上别的编辑器见下面“认全部”的一组
 */
const CELL_EDITOR_UNIT = '__INTERNAL_EDITOR__DOCS_NORMAL'

/** 挂上记录收到的组字事件的替身，放进页面 */
function recording(element: HTMLElement): { readonly element: HTMLElement, readonly received: Received[] } {
  document.body.append(element)
  const received: Received[] = []
  for (const type of ['compositionstart', 'compositionupdate', 'compositionend'])
    element.addEventListener(type, event => received.push([event.type, (event as CompositionEvent).data]))
  return { element, received }
}

/** 照 SDK（docs-ui 的 _initInput）建一个编辑器的隐藏输入框，挂上记录收到的组字事件的替身 */
function hiddenInput(unitId: string): { readonly element: HTMLElement, readonly received: Received[] } {
  const element = document.createElement('div')
  element.id = `__editor_${unitId}`
  element.dataset.uComp = 'editor'
  element.contentEditable = 'true'
  return recording(element)
}

/** WebKit 的提交顺序：最后一次 update 仍是拼音，end 的文字是最终文字 */
function commitInWebKitOrder(target: HTMLElement): void {
  target.dispatchEvent(new CompositionEvent('compositionstart', { data: '', bubbles: true, composed: true }))
  target.dispatchEvent(new CompositionEvent('compositionupdate', { data: 'ni', bubbles: true, composed: true }))
  target.dispatchEvent(new CompositionEvent('compositionend', { data: '你', bubbles: true, composed: true }))
}

/** 派发一个组字事件，像真实的浏览器那样会冒泡 */
function compositionOn(target: HTMLElement, type: 'compositionstart' | 'compositionupdate' | 'compositionend', data: string): void {
  target.dispatchEvent(new CompositionEvent(type, { data, bubbles: true, composed: true }))
}

const WEBKIT_ORDER: readonly Received[] = [['compositionstart', ''], ['compositionupdate', 'ni'], ['compositionend', '你']]
const NORMALIZED: readonly Received[] = [['compositionstart', ''], ['compositionupdate', 'ni'], ['compositionupdate', '你'], ['compositionend', '你']]

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
  document.body.replaceChildren()
})

describe('表格编辑器页的输入策略（M6-P3 S2 spec §9、§10，DEF-097、DEF-098）', () => {
  it.each([
    ['单元格编辑器', CELL_EDITOR_UNIT],
    ['编辑栏', '__INTERNAL_EDITOR__DOCS_FORMULA_BAR'],
    ['面板里的公式框（FormulaEditor）', '__INTERNAL_EDITOR__embedding_formula_editor-3fa9'],
    ['范围选择框（RangeSelector 画的 RichTextEditor）', '__INTERNAL_EDITOR__RICH_TEXT_EDITOR-8c1d'],
    ['调用方给了单元 id、不带内部编辑器前缀的编辑器', 'custom-editor'],
  ])('认全部 docs-ui 编辑框——%s的隐藏输入框（装上之后才建的）：WebKit 的顺序归成 Chrome 的，先补发最终文字的 update，一个宏任务之后补发 end，原 end 收不到', (_name, unitId) => {
    const policy = installSheetInputPolicy({ view: window })
    try {
      const input = hiddenInput(unitId)
      commitInWebKitOrder(input.element)
      expect(input.received).toEqual(NORMALIZED.slice(0, 3))
      vi.advanceTimersByTime(0)
      expect(input.received).toEqual(NORMALIZED)
    }
    finally {
      policy.dispose()
    }
  })

  it('不是 docs-ui 隐藏输入框的元素：原样放行（页头那样的输入框、id 对而没有 SDK 标记的元素）', () => {
    const policy = installSheetInputPolicy({ view: window })
    try {
      const lookalike = document.createElement('div')
      lookalike.id = `__editor_${CELL_EDITOR_UNIT}`
      for (const element of [document.createElement('input'), lookalike]) {
        const other = recording(element)
        commitInWebKitOrder(other.element)
        vi.advanceTimersByTime(0)
        expect(other.received).toEqual(WEBKIT_ORDER)
      }
    }
    finally {
      policy.dispose()
    }
  })

  it('销毁：待发的 end 当即补发；之后原样放行；可以重复调用', () => {
    const policy = installSheetInputPolicy({ view: window })
    const input = hiddenInput(CELL_EDITOR_UNIT)
    commitInWebKitOrder(input.element)
    policy.dispose()
    expect(input.received).toEqual(NORMALIZED)
    expect(vi.getTimerCount()).toBe(0)
    policy.dispose()
    input.received.length = 0
    commitInWebKitOrder(input.element)
    vi.advanceTimersByTime(0)
    expect(input.received).toEqual(WEBKIT_ORDER)
  })

  it('收尾（M6-P3 S10，交互屏障拦下输入之前）：待发的 end 当即补发；监听仍在，之后照样归一；可以重复调用', () => {
    const policy = installSheetInputPolicy({ view: window })
    try {
      const input = hiddenInput(CELL_EDITOR_UNIT)
      commitInWebKitOrder(input.element)
      policy.settle()
      expect(input.received).toEqual(NORMALIZED)
      expect(vi.getTimerCount()).toBe(0)
      policy.settle()
      input.received.length = 0
      commitInWebKitOrder(input.element)
      vi.advanceTimersByTime(0)
      expect(input.received).toEqual(NORMALIZED)
    }
    finally {
      policy.dispose()
    }
  })
})

// 离开编辑时单元格随即提交，不等组字结束：不先撤回，拼音就存进了表格。整次编辑里只打过拼音的，由 sheet-editor.ts 放弃这次编辑
describe('收尾时还没选定的拼音（M6-P5 S8，DEF-107）', () => {
  it.each([
    ['单元格编辑器', CELL_EDITOR_UNIT],
    ['编辑栏', '__INTERNAL_EDITOR__DOCS_FORMULA_BAR'],
    ['面板里的公式框', '__INTERNAL_EDITOR__embedding_formula_editor-3fa9'],
  ])('%s：撤回（SDK 收到文字为空的 end，据此去掉写进去的拼音）；选定了、end 还待发的照常补发；没有在组字时什么也不做', (_name, unitId) => {
    const policy = installSheetInputPolicy({ view: window })
    try {
      const input = hiddenInput(unitId)
      compositionOn(input.element, 'compositionstart', '')
      compositionOn(input.element, 'compositionupdate', 'ni')
      policy.settle()
      policy.settle()
      expect(input.received).toEqual([['compositionstart', ''], ['compositionupdate', 'ni'], ['compositionend', '']])
      input.received.length = 0
      commitInWebKitOrder(input.element)
      policy.settle()
      expect(input.received).toEqual(NORMALIZED)
    }
    finally {
      policy.dispose()
    }
  })

  // 离开没成、留在编辑时：同一次组字接着来，SDK 会重新打开单元格编辑器。它是不是由组字打开的看组合输入的观察（cell-editing-watch.ts）
  it('撤回之后同一次组字接着来：组合输入的观察先看到结束、再看到补发的开始，SDK 收到文字时已经在组字', () => {
    const policy = installSheetInputPolicy({ view: window })
    const composition = watchComposition(document)
    try {
      const input = hiddenInput(CELL_EDITOR_UNIT)
      const composingAtSdk: boolean[] = []
      input.element.addEventListener('compositionupdate', () => composingAtSdk.push(composition.composing()))
      compositionOn(input.element, 'compositionstart', '')
      compositionOn(input.element, 'compositionupdate', 'ni')
      policy.settle()
      expect(composition.composing()).toBe(false)
      compositionOn(input.element, 'compositionupdate', 'ni hao')
      expect(composingAtSdk).toEqual([true, true])
    }
    finally {
      composition.dispose()
      policy.dispose()
    }
  })
})
