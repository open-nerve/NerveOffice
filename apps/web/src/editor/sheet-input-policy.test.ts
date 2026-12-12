// 表格编辑器页的输入策略（M6-P3 S2 spec §9，DEF-097）：装上之后，单元格编辑器与编辑栏的隐藏输入框（按 id 与 SDK 的标记现查，装上之后才建的
// 也认）上的组字按 Chrome 的顺序到达 SDK；别的隐藏输入框（文字文档的、表格里别的 docs-ui 编辑器的）原样放行；销毁时待发的先补发，之后不再拦。
// 归一本身的各种情形在 ime/ime-normalize.test.ts
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SHEET_EDITOR_UNITS } from './internal-api/index.ts'
import { installSheetInputPolicy } from './sheet-input-policy.ts'

/** SDK 在隐藏输入框上（目标阶段）收到的组字事件：类型与文字 */
type Received = readonly [type: string, data: string]

/**
 * 单元格编辑器与编辑栏的单元 id：core 的 DOCS_NORMAL_EDITOR_UNIT_ID_KEY 与 DOCS_FORMULA_BAR_EDITOR_UNIT_ID_KEY 的值（SHEET_EDITOR_UNITS
 * 的两个成员）。这里写字面量：E2E 里聚焦之后的活动元素就是 #__editor_ 加它们（S2 第 4 批的观察，P3 审查 A1 的探查），常量改了值这里先报出
 */
const CELL_EDITOR_UNIT = '__INTERNAL_EDITOR__DOCS_NORMAL'
const FORMULA_BAR_UNIT = '__INTERNAL_EDITOR__DOCS_FORMULA_BAR'

/** 照 SDK（docs-ui 的 _initInput）建一个编辑器的隐藏输入框，挂上记录收到的组字事件的替身 */
function hiddenInput(unitId: string): { readonly element: HTMLElement, readonly received: Received[] } {
  const element = document.createElement('div')
  element.id = `__editor_${unitId}`
  element.dataset.uComp = 'editor'
  element.contentEditable = 'true'
  document.body.append(element)
  const received: Received[] = []
  for (const type of ['compositionstart', 'compositionupdate', 'compositionend'])
    element.addEventListener(type, event => received.push([event.type, (event as CompositionEvent).data]))
  return { element, received }
}

/** WebKit 的提交顺序：最后一次 update 仍是拼音，end 的文字是最终文字 */
function commitInWebKitOrder(target: HTMLElement): void {
  target.dispatchEvent(new CompositionEvent('compositionstart', { data: '', bubbles: true, composed: true }))
  target.dispatchEvent(new CompositionEvent('compositionupdate', { data: 'ni', bubbles: true, composed: true }))
  target.dispatchEvent(new CompositionEvent('compositionend', { data: '你', bubbles: true, composed: true }))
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

describe('表格编辑器页的输入策略（M6-P3 S2 spec §9，DEF-097）', () => {
  it('认的是 SDK 的 SHEET_EDITOR_UNITS：单元格编辑器与编辑栏两个（SDK 升级时成员变了，例如加进全屏的单元格编辑器，这里先报出，回头核对）', () => {
    expect(SHEET_EDITOR_UNITS).toEqual([CELL_EDITOR_UNIT, FORMULA_BAR_UNIT])
  })

  it.each([
    ['单元格编辑器', CELL_EDITOR_UNIT],
    ['编辑栏', FORMULA_BAR_UNIT],
  ])('%s的隐藏输入框（装上之后才建的）：WebKit 的顺序归成 Chrome 的——先补发最终文字的 update，一个宏任务之后补发 end，原 end 收不到', (_name, unitId) => {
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

  it('别的隐藏输入框（文字文档的、表格里别的 docs-ui 编辑器的，例如面板里的公式框）：原样放行', () => {
    const policy = installSheetInputPolicy({ view: window })
    try {
      for (const unitId of ['doc-1', 'formula-input-3fa9']) {
        const other = hiddenInput(unitId)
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
