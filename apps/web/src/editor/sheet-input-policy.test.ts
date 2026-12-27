// 表格编辑器页的输入策略（M6-P3 S2 spec §9、§10，DEF-097、DEF-098）：装上之后，页面上全部 docs-ui 编辑器的隐藏输入框（单元格编辑器、编辑栏、
// 面板里的公式框与范围选择框等；按 id 的前缀与 SDK 的标记现查，装上之后才建的也认）上的组字按 Chrome 的顺序到达 SDK；不是 docs-ui 隐藏输入框的元素
// 原样放行；销毁时待发的先补发，之后不再拦。归一本身的各种情形在 ime/ime-normalize.test.ts。
// 收尾时还没选定的拼音撤回；整个编辑只有这段拼音的，放弃这次编辑（M6-P5 S8，DEF-107）
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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

/** 单元格编辑器的替身：开着没有，放弃了几次。SDK 在第一次文字非空的 update 时打开它（只选中单元格、直接打字的情形） */
function cellEditor(open: boolean) {
  const state = { open }
  return {
    state,
    cellEditorOpen: () => state.open,
    abortCellEdit: vi.fn(() => {
      state.open = false
    }),
  }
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
    const policy = installSheetInputPolicy({ view: window, ...cellEditor(false) })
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
    const policy = installSheetInputPolicy({ view: window, ...cellEditor(false) })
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
    const policy = installSheetInputPolicy({ view: window, ...cellEditor(false) })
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
    const policy = installSheetInputPolicy({ view: window, ...cellEditor(false) })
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

// 离开编辑时单元格随即提交，不等组字结束：不先撤回，拼音就存进了表格
describe('收尾时还没选定的拼音（M6-P5 S8，DEF-107）', () => {
  it('编辑器本来就开着（双击、已经打了字、在编辑栏里）：撤回拼音，不放弃编辑，已经打好的字照常提交', () => {
    const cell = cellEditor(true)
    const policy = installSheetInputPolicy({ view: window, ...cell })
    try {
      const input = hiddenInput(CELL_EDITOR_UNIT)
      compositionOn(input.element, 'compositionstart', '')
      compositionOn(input.element, 'compositionupdate', 'ni')
      policy.settle()
      expect(input.received).toEqual([['compositionstart', ''], ['compositionupdate', 'ni'], ['compositionend', '']])
      expect(cell.abortCellEdit).not.toHaveBeenCalled()
    }
    finally {
      policy.dispose()
    }
  })

  it('只选中单元格、直接打拼音：这次编辑就是由它打开的，SDK 已经清空了原有的内容，先撤回、再放弃这次编辑，只放弃一次', () => {
    const cell = cellEditor(false)
    const policy = installSheetInputPolicy({ view: window, ...cell })
    try {
      const input = hiddenInput(CELL_EDITOR_UNIT)
      compositionOn(input.element, 'compositionstart', '')
      compositionOn(input.element, 'compositionupdate', 'ni')
      cell.state.open = true
      cell.abortCellEdit.mockImplementationOnce(() => {
        expect(input.received.at(-1), '先撤回').toEqual(['compositionend', ''])
        cell.state.open = false
      })
      policy.settle()
      policy.settle()
      expect(cell.abortCellEdit).toHaveBeenCalledOnce()
    }
    finally {
      policy.dispose()
    }
  })

  it('直接打拼音、选定了一个词之后，第二个词打到一半：前一个词要留下，不放弃', () => {
    const cell = cellEditor(false)
    const policy = installSheetInputPolicy({ view: window, ...cell })
    try {
      const input = hiddenInput(CELL_EDITOR_UNIT)
      compositionOn(input.element, 'compositionstart', '')
      compositionOn(input.element, 'compositionupdate', 'ni')
      cell.state.open = true
      compositionOn(input.element, 'compositionupdate', '你')
      compositionOn(input.element, 'compositionend', '你')
      compositionOn(input.element, 'compositionstart', '')
      compositionOn(input.element, 'compositionupdate', 'hao')
      policy.settle()
      expect(input.received.at(-1)).toEqual(['compositionend', ''])
      expect(cell.abortCellEdit).not.toHaveBeenCalled()
    }
    finally {
      policy.dispose()
    }
  })

  it('不放弃的几种：词选定了、结束还待发；没有在组字；在面板的编辑框里组字（单元格编辑器没有开）', () => {
    const cell = cellEditor(false)
    const policy = installSheetInputPolicy({ view: window, ...cell })
    try {
      const input = hiddenInput(CELL_EDITOR_UNIT)
      commitInWebKitOrder(input.element)
      cell.state.open = true
      policy.settle()
      expect(input.received).toEqual(NORMALIZED)
      policy.settle()
      cell.state.open = false
      const panel = hiddenInput('__INTERNAL_EDITOR__embedding_formula_editor-3fa9')
      compositionOn(panel.element, 'compositionstart', '')
      compositionOn(panel.element, 'compositionupdate', 'ni')
      policy.settle()
      expect(panel.received.at(-1)).toEqual(['compositionend', ''])
      expect(cell.abortCellEdit).not.toHaveBeenCalled()
    }
    finally {
      policy.dispose()
    }
  })

  it('离开没成、同一次组字接着来，又一次离开：编辑器是它重新打开的，照样放弃', () => {
    const cell = cellEditor(false)
    const policy = installSheetInputPolicy({ view: window, ...cell })
    try {
      const input = hiddenInput(CELL_EDITOR_UNIT)
      compositionOn(input.element, 'compositionstart', '')
      for (const text of ['ni', 'ni hao']) {
        compositionOn(input.element, 'compositionupdate', text)
        cell.state.open = true
        policy.settle()
        expect(cell.state.open).toBe(false)
      }
      expect(cell.abortCellEdit).toHaveBeenCalledTimes(2)
    }
    finally {
      policy.dispose()
    }
  })

  it('销毁之后不再记组字的开始，收尾什么也不做', () => {
    const cell = { ...cellEditor(false), cellEditorOpen: vi.fn(() => false) }
    const policy = installSheetInputPolicy({ view: window, ...cell })
    policy.dispose()
    const input = hiddenInput(CELL_EDITOR_UNIT)
    compositionOn(input.element, 'compositionstart', '')
    compositionOn(input.element, 'compositionupdate', 'ni')
    policy.settle()
    expect(cell.cellEditorOpen).not.toHaveBeenCalled()
    expect(input.received).toEqual([['compositionstart', ''], ['compositionupdate', 'ni']])
  })
})
