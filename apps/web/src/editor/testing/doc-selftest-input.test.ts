// 文字文档页面自检在正文上的操作（doc-selftest-input.ts，M6-P2 S10 spec §3）：组字的事件序列按浏览器选（Chromium 系与 WebKit 的提交顺序不同），
// 依次派发时每个事件之后清空微任务、之间不让出宏任务；打字是 beforeinput 与 input（beforeinput 被取消时不插入）；粘贴交回页面有没有处理它；
// SDK 的消息按弹出的先后记下；功能区的项只在看得见的工具栏里找；量到的光标位置核对左右画的是不是目标的字（M6-P6）。
import { afterEach, describe, expect, it, vi } from 'vitest'
import { caretStandsAt, compositionCommitEvents, compositionStartEvents, compositionStepEvents, dispatchInputSteps, DOC_KEYS, docInputOf, letterKey, pasteContent, pasteText, ribbonItem, ribbonSplitMain, safariPunctuation, typeKey, typeText, watchToasts } from './doc-selftest-input.ts'

afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

/** jsdom 不做布局：让元素有一个布局的方框 */
function laidOut<T extends Element>(element: T): T {
  vi.spyOn(element as Element, 'getClientRects').mockReturnValue([{ x: 0, y: 0, width: 10, height: 10 }] as unknown as DOMRectList)
  return element
}

describe('组字的事件序列（提交的顺序按浏览器选，判定在 ./ime-records.ts，测试在 ./ime-records.test.ts）', () => {
  it('开始与每一步：compositionstart（空的），每步 compositionupdate 与组字中的 input', () => {
    expect(compositionStartEvents()).toEqual([{ event: 'compositionstart', data: '' }])
    expect(compositionStepEvents('ni h')).toEqual([
      { event: 'compositionupdate', data: 'ni h' },
      { event: 'input', inputType: 'insertCompositionText', data: 'ni h' },
    ])
  })

  it('提交：Chromium 系先 compositionupdate 与 input 再 compositionend；WebKit 先删掉组字的文字、插入选定的、再 compositionend', () => {
    expect(compositionCommitEvents('chrome', '你好')).toEqual([
      { event: 'compositionupdate', data: '你好' },
      { event: 'input', inputType: 'insertCompositionText', data: '你好' },
      { event: 'compositionend', data: '你好' },
    ])
    expect(compositionCommitEvents('webkit', '你好')).toEqual([
      { event: 'input', inputType: 'deleteCompositionText', data: null },
      { event: 'input', inputType: 'insertFromComposition', data: '你好' },
      { event: 'compositionend', data: '你好' },
    ])
  })
})

describe('依次派发', () => {
  it('事件的类型与属性：组合事件带 data，input 带 inputType、data 与 isComposing；都冒泡、穿过 shadow 边界', async () => {
    const input = document.createElement('div')
    const seen: Event[] = []
    for (const type of ['compositionstart', 'compositionupdate', 'compositionend', 'input'])
      input.addEventListener(type, event => seen.push(event))
    await dispatchInputSteps(input, [...compositionStartEvents(), ...compositionStepEvents('n'), ...compositionCommitEvents('webkit', '你')])
    expect(seen.map(event => event.type)).toEqual(['compositionstart', 'compositionupdate', 'input', 'input', 'input', 'compositionend'])
    expect(seen.every(event => event.bubbles && event.composed)).toBe(true)
    expect(seen.filter(event => event instanceof CompositionEvent).map(event => (event).data)).toEqual(['', 'n', '你'])
    expect(seen.filter(event => event.type === 'input').map((event) => {
      const inputEvent = event as InputEvent
      return [inputEvent.inputType, inputEvent.data, inputEvent.isComposing]
    })).toEqual([['insertCompositionText', 'n', true], ['deleteCompositionText', null, true], ['insertFromComposition', '你', true]])
  })

  it('每个事件之后清空微任务（监听里的异步流程走完才派发下一个），之间不让出宏任务', async () => {
    const input = document.createElement('div')
    const log: string[] = []
    input.addEventListener('compositionupdate', () => {
      // SDK 的组字：几层 async 之后才记下这一次的文字
      void (async () => {
        for (let depth = 0; depth < 6; depth += 1)
          await Promise.resolve()
        log.push('异步流程走完')
      })()
      setTimeout(() => log.push('宏任务'), 0)
    })
    input.addEventListener('compositionend', () => log.push('compositionend'))
    await dispatchInputSteps(input, compositionCommitEvents('chrome', '你好'))
    expect(log).toEqual(['异步流程走完', 'compositionend'])
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(log).toEqual(['异步流程走完', 'compositionend', '宏任务'])
  })

  it('交回最后一个事件派发完的时刻（清空微任务之前）', async () => {
    const input = document.createElement('div')
    let endAt = Number.NaN
    input.addEventListener('compositionend', () => {
      endAt = performance.now()
    })
    const now = vi.spyOn(performance, 'now')
    const returned = await dispatchInputSteps(input, compositionCommitEvents('chrome', '你好'))
    expect(returned).toBeGreaterThanOrEqual(endAt)
    expect(now).toHaveBeenCalled()
  })
})

describe('打字', () => {
  it('beforeinput 没有被取消：把文字写进输入框，派发 input（insertText），交回真', () => {
    const input = document.createElement('div')
    const seen: InputEvent[] = []
    input.addEventListener('beforeinput', event => seen.push(event))
    input.addEventListener('input', (event) => {
      seen.push(event)
      expect(input.textContent).toBe('自检')
    })
    expect(typeText(input, '自检')).toBe(true)
    expect(seen.map(event => [event.type, event.inputType, event.data, event.bubbles])).toEqual([['beforeinput', 'insertText', '自检', true], ['input', 'insertText', '自检', true]])
    expect(seen[0]?.cancelable).toBe(true)
  })

  it('beforeinput 被取消：不写进输入框，没有 input，交回假', () => {
    const input = document.createElement('div')
    const inputs = vi.fn()
    input.addEventListener('beforeinput', event => event.preventDefault())
    input.addEventListener('input', inputs)
    expect(typeText(input, '自检')).toBe(false)
    expect(input.textContent).toBe('')
    expect(inputs).not.toHaveBeenCalled()
  })
})

describe('粘贴', () => {
  /** jsdom 没有 DataTransfer 与 ClipboardEvent：只做到这里用到的 */
  function stubClipboard(): void {
    vi.stubGlobal('DataTransfer', class {
      private readonly data = new Map<string, string>()
      setData(type: string, value: string): void {
        this.data.set(type, value)
      }

      getData(type: string): string {
        return this.data.get(type) ?? ''
      }
    })
    vi.stubGlobal('ClipboardEvent', class extends Event {
      readonly clipboardData: unknown
      constructor(type: string, init: EventInit & { clipboardData?: unknown }) {
        super(type, init)
        this.clipboardData = init.clipboardData
      }
    })
  }

  it('剪贴板里是纯文字；页面处理了（取消了默认的粘贴）交回真，没人处理交回假', () => {
    stubClipboard()
    const input = document.createElement('div')
    const texts: string[] = []
    input.addEventListener('paste', (event) => {
      texts.push((event as unknown as { clipboardData: DataTransfer }).clipboardData.getData('text/plain'))
      event.preventDefault()
    })
    expect(pasteText(input, '检查')).toBe(true)
    expect(texts).toEqual(['检查'])
    expect(pasteText(document.createElement('div'), '检查')).toBe(false)
  })

  it('网页内容与纯文字一起交给页面', () => {
    stubClipboard()
    const input = document.createElement('div')
    const seen: unknown[] = []
    input.addEventListener('paste', (event) => {
      seen.push([event.clipboardData?.getData('text/html'), event.clipboardData?.getData('text/plain')])
    })
    pasteContent(input, { html: '<p>甲</p>', text: '甲' })
    expect(seen).toEqual([['<p>甲</p>', '甲']])
  })
})

describe('SDK 的消息', () => {
  it('按弹出的先后记下每条消息的文字（单独加进来的、随容器一起加进来的都算），别的元素不算；停下之后不再记', async () => {
    const toasts = watchToasts()
    const first = document.createElement('li')
    first.setAttribute('data-sonner-toast', '')
    first.innerHTML = '<div> 这份文档只能查看，不能修改。 </div>'
    document.body.append(first)
    const list = document.createElement('ol')
    list.innerHTML = '<li data-sonner-toast><span>第二条</span></li><li>不是消息</li>'
    document.body.append(list)
    await Promise.resolve()
    expect(toasts.texts()).toEqual(['这份文档只能查看，不能修改。', '第二条'])
    toasts.dispose()
    const late = document.createElement('li')
    late.setAttribute('data-sonner-toast', '')
    late.textContent = '停下之后'
    document.body.append(late)
    await Promise.resolve()
    expect(toasts.texts()).toEqual(['这份文档只能查看，不能修改。', '第二条'])
  })
})

describe('功能区与输入框', () => {
  it('功能区的项只在看得见的工具栏里找，项本身也要看得见；找不到时 undefined', () => {
    document.body.innerHTML = '<div id="hidden-bar"><button data-u-command="univer.command.undo" id="fake">撤销</button></div>'
      + '<div role="toolbar" id="bar"><button data-u-command="univer.command.undo" id="undo">撤销</button><button data-u-command="univer.command.redo" id="redo">重做</button></div>'
    laidOut(document.getElementById('fake') as HTMLElement)
    laidOut(document.getElementById('bar') as HTMLElement)
    laidOut(document.getElementById('undo') as HTMLElement)
    expect(ribbonItem('univer.command.undo')?.id).toBe('undo')
    // 重做没有布局（收在“更多”里）
    expect(ribbonItem('univer.command.redo')).toBeUndefined()
    expect(ribbonItem('doc.command.order-list')).toBeUndefined()
  })

  it('分体按钮的主按钮是它的第一个子元素（右半边打开样式的下拉）', () => {
    document.body.innerHTML = '<div data-u-command="doc.command.order-list"><span id="main">1.</span><span id="more">▾</span></div>'
    expect(ribbonSplitMain(document.querySelector('[data-u-command]') as HTMLElement)?.id).toBe('main')
    expect(ribbonSplitMain(document.createElement('div'))).toBeUndefined()
  })

  it('SDK 的输入框（__editor_ 加文档的 unitId）只认编辑器容器里的', () => {
    const surface = document.createElement('div')
    const input = document.createElement('div')
    input.id = '__editor_doc-1'
    surface.append(input)
    document.body.append(surface)
    expect(docInputOf(surface, 'doc-1')).toBe(input)
    expect(docInputOf(surface, 'doc-2')).toBeNull()
    expect(docInputOf(document.createElement('div'), 'doc-1')).toBeNull()
  })

  it('用到的组合键：重做按两种平台都有的 Ctrl/Cmd+Y（Cmd+Shift+Z 只注册在苹果的平台），keyCode 照 SDK 的换算', () => {
    expect(DOC_KEYS.redo).toEqual({ key: 'y', code: 'KeyY', keyCode: 89, primary: true })
    expect(DOC_KEYS.undo).toEqual({ key: 'z', code: 'KeyZ', keyCode: 90, primary: true })
    expect(DOC_KEYS.bold).toEqual({ key: 'b', code: 'KeyB', keyCode: 66, primary: true })
    expect(DOC_KEYS.backspace).toEqual({ key: 'Backspace', code: 'Backspace', keyCode: 8 })
    expect(DOC_KEYS.arrowRight).toEqual({ key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 })
  })
})

describe('`/` 用到的按键（M6-P3 S7 的 doc-slash）', () => {
  it('`/`、回车、Esc、↑ 的 key、code 与 keyCode（同浏览器的 KeyboardEvent；SDK 与平台的菜单按 key 或 keyCode 认），都不带修饰键', () => {
    expect([DOC_KEYS.slash, DOC_KEYS.enter, DOC_KEYS.escape, DOC_KEYS.arrowUp]).toEqual([
      { key: '/', code: 'Slash', keyCode: 191 },
      { key: 'Enter', code: 'Enter', keyCode: 13 },
      { key: 'Escape', code: 'Escape', keyCode: 27 },
      { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 },
    ])
  })

  it('小写字母的键：code 是 Key 加大写字母，keyCode 是大写字母的码；别的字抛错', () => {
    expect(letterKey('u')).toEqual({ key: 'u', code: 'KeyU', keyCode: 85 })
    expect(letterKey('a')).toEqual({ key: 'a', code: 'KeyA', keyCode: 65 })
    expect(() => letterKey('U')).toThrow(/小写字母/)
    expect(() => letterKey('ab')).toThrow(/小写字母/)
    expect(() => letterKey('/')).toThrow(/小写字母/)
  })

  it('按键打一个字母：按下、beforeinput、写进输入框的 input、松开，按这个先后；beforeinput 被取消时没有 input、照样松开', () => {
    const input = document.createElement('div')
    const seen: string[] = []
    for (const type of ['keydown', 'keyup', 'beforeinput', 'input']) {
      input.addEventListener(type, (event) => {
        const detail = event instanceof KeyboardEvent ? `${event.key}/${event.keyCode}` : `${(event as InputEvent).inputType}/${(event as InputEvent).data ?? ''}/${input.textContent ?? ''}`
        seen.push(`${type} ${detail}`)
      })
    }
    expect(typeKey(input, 'u')).toBe(true)
    expect(seen).toEqual(['keydown u/85', 'beforeinput insertText/u/', 'input insertText/u/u', 'keyup u/85'])
    seen.length = 0
    input.textContent = ''
    input.addEventListener('beforeinput', event => event.preventDefault(), { once: true })
    expect(typeKey(input, 's')).toBe(false)
    expect(seen).toEqual(['keydown s/83', 'beforeinput insertText/s/', 'keyup s/83'])
  })

  it('Safari 中文标点的序列：beforeinput（可取消）与 input 同步派发，让出宏任务之后是 keyCode 229 的按下，再之后松开（keyCode 是这个键的）；交回 beforeinput 有没有被取消', async () => {
    const input = document.createElement('div')
    const seen: string[] = []
    for (const type of ['keydown', 'keyup', 'beforeinput', 'input']) {
      input.addEventListener(type, (event) => {
        seen.push(event instanceof KeyboardEvent ? `${type} ${event.key}/${event.keyCode}/${String(event.isComposing)}` : `${type} ${(event as InputEvent).inputType}/${(event as InputEvent).data ?? ''}/${String(event.cancelable)}`)
      })
    }
    const pending = safariPunctuation(input, '/', DOC_KEYS.slash)
    // 同一个任务里只有 beforeinput 与 input；按下与松开在之后的任务里
    expect(seen).toEqual(['beforeinput insertText///true', 'input insertText///false'])
    expect(await pending).toBe(false)
    expect(seen).toEqual(['beforeinput insertText///true', 'input insertText///false', 'keydown //229/false', 'keyup //191/false'])
    seen.length = 0
    input.addEventListener('beforeinput', event => event.preventDefault(), { once: true })
    expect(await safariPunctuation(input, '/', DOC_KEYS.slash)).toBe(true)
    expect(seen).toEqual(['beforeinput insertText///true', 'keydown //229/false', 'keyup //191/false'])
  })
})

describe('光标在页面上的位置对不对：左右两边画的正是目标的两个字', () => {
  const [TITLE_Y, SUBTITLE_Y, COPY_Y, TARGET_Y, LEFT, CHAR] = [50, 100, 150, 200, 100, 20]

  /** 画着几行字的页面，每个字宽 20、行高 30；照探针的 textIn，横向过了中线、竖向碰得到的字才算 */
  function drawn(rect: { readonly x: number, readonly y: number, readonly width: number, readonly height: number }): string {
    return ([['文档标题', TITLE_Y], ['副标题：M0', SUBTITLE_Y], ['副本', COPY_Y], ['目标', TARGET_Y]] as const)
      .filter(([, top]) => top < rect.y + rect.height - 1 && top + 30 > rect.y + 1)
      .flatMap(([text]) => [...text].filter((_, index) => {
        const middle = LEFT + index * CHAR + CHAR / 2
        return middle > rect.x && middle < rect.x + rect.width
      }))
      .join('')
  }

  it('在“副”与“标”之间：对；第 0 个字之前只看右边', () => {
    expect(caretStandsAt(drawn, { x: LEFT + CHAR, y: SUBTITLE_Y }, '副标题：M0', 1)).toBe(true)
    expect(caretStandsAt(drawn, { x: LEFT, y: SUBTITLE_Y }, '副标题：M0', 0)).toBe(true)
  })

  it('正文还在重新排版，SDK 没有把输入框挪过去：停在标题的末尾、标题里同一个字之前、副标题的别处，都不对', () => {
    expect(caretStandsAt(drawn, { x: LEFT + 4 * CHAR, y: TITLE_Y }, '副标题：M0', 1)).toBe(false)
    expect(caretStandsAt(drawn, { x: LEFT + 2 * CHAR, y: TITLE_Y }, '副标题：M0', 1)).toBe(false)
    expect(caretStandsAt(drawn, { x: LEFT + 2 * CHAR, y: SUBTITLE_Y }, '副标题：M0', 1)).toBe(false)
  })

  it('只有左边或者只有右边对得上：不对', () => {
    expect(caretStandsAt(drawn, { x: LEFT + CHAR, y: COPY_Y }, '副标题：M0', 1), '“副本”里“副”的后面').toBe(false)
    expect(caretStandsAt(drawn, { x: LEFT + CHAR, y: TARGET_Y }, '副标题：M0', 1), '“目标”里“标”的前面').toBe(false)
  })

  it('还没有排好版、读不到画的是什么：不对', () => {
    expect(caretStandsAt(() => undefined, { x: LEFT + CHAR, y: SUBTITLE_Y }, '副标题：M0', 1)).toBe(false)
  })
})
