// 文字文档的输入策略（M6-P3 S2 spec §2）：装上之后，这份文档的隐藏输入框（按 id 与 SDK 的标记现查，装上之后才建的也认）上的组字按 Chrome 的顺序
// 到达 SDK；别的文档的输入框原样放行；销毁时待发的先补发，之后不再拦。归一本身的各种情形在 ime-normalize.test.ts
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installDocInputPolicy } from './input-policy.ts'

/** SDK 在隐藏输入框上（目标阶段）收到的组字事件：类型与文字 */
type Received = readonly [type: string, data: string]

/** 照 SDK（docs-ui 的 _initInput）建一个文档的隐藏输入框，挂上记录收到的组字事件的替身 */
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

describe('文字文档的输入策略（M6-P3 S2 spec §2）', () => {
  it('这份文档的隐藏输入框（装上之后才建的）：WebKit 的顺序归成 Chrome 的——先补发最终文字的 update，一个宏任务之后补发 end，原 end 收不到', () => {
    const policy = installDocInputPolicy({ unitId: 'doc-1', view: window })
    try {
      const input = hiddenInput('doc-1')
      commitInWebKitOrder(input.element)
      expect(input.received).toEqual(NORMALIZED.slice(0, 3))
      vi.advanceTimersByTime(0)
      expect(input.received).toEqual(NORMALIZED)
    }
    finally {
      policy.dispose()
    }
  })

  it('别的文档的隐藏输入框：原样放行', () => {
    const policy = installDocInputPolicy({ unitId: 'doc-1', view: window })
    try {
      const other = hiddenInput('doc-2')
      commitInWebKitOrder(other.element)
      vi.advanceTimersByTime(0)
      expect(other.received).toEqual(WEBKIT_ORDER)
    }
    finally {
      policy.dispose()
    }
  })

  it('销毁：待发的 end 当即补发；之后原样放行；可以重复调用', () => {
    const policy = installDocInputPolicy({ unitId: 'doc-1', view: window })
    const input = hiddenInput('doc-1')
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
})
