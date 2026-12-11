// 按键判定（ime-key.ts，M6-P3 S2 spec §3.5）：keyCode 229 或 isComposing 为真，表示输入法已经处理了这个键
import { describe, expect, it } from 'vitest'
import { imeHandledKey } from './ime-key.ts'

/** keydown：keyCode 是遗留的只读属性，构造参数不一定认，在这个事件对象上定义它（同 testing/selftest-dom.ts） */
function keydown(key: string, keyCode: number, isComposing: boolean): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, isComposing, bubbles: true, cancelable: true })
  Object.defineProperty(event, 'keyCode', { get: () => keyCode })
  return event
}

describe('按键是否已由输入法处理', () => {
  it('keyCode 229：组字中（Chrome 提交用的键）与组字之后（Safari 结束组字、输入中文标点之后的那个键）都算', () => {
    expect(imeHandledKey(keydown('Process', 229, true))).toBe(true)
    expect(imeHandledKey(keydown(' ', 229, false))).toBe(true)
    expect(imeHandledKey(keydown('/', 229, false))).toBe(true)
  })

  it('isComposing 为真：keyCode 不是 229 也算', () => {
    expect(imeHandledKey(keydown('/', 191, true))).toBe(true)
    expect(imeHandledKey(keydown('Escape', 27, true))).toBe(true)
  })

  it('普通的按键不算：`/`、Esc、字母、回车', () => {
    expect(imeHandledKey(keydown('/', 191, false))).toBe(false)
    expect(imeHandledKey(keydown('Escape', 27, false))).toBe(false)
    expect(imeHandledKey(keydown('a', 65, false))).toBe(false)
    expect(imeHandledKey(keydown('Enter', 13, false))).toBe(false)
  })
})
