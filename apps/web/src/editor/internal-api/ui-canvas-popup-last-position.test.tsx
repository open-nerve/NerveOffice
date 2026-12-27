// 画布上的弹层跟到最后的位置（ui 1.0.1 的 SingleCanvasPopup；UR-065，平台补丁 patches/@univerjs__ui@1.0.1.patch，散列在
// patches/univer-images.json；M6-P4 S7）：弹层的位置一帧只取一次，SDK 取的是这一帧里的第一次，后面的丢掉。粘贴之后画面滚动、弹层的位置随之
// 更新，丢掉的正是滚动之后的那一次：弹层停在滚动之前的位置，被判定在画布外面，“粘贴选项”从此不出来。补丁让一帧结束时再取最后一次。
// 组件与它用的服务都是真实的；画布与弹层的大小由用例给
import { act, render } from '@testing-library/react'
import { ConfigService, IConfigService, Injector, LocaleService } from '@univerjs/core'
import { RediContext, SingleCanvasPopup } from '@univerjs/ui'
import { BehaviorSubject } from 'rxjs'
import { describe, expect, it } from 'vitest'

const rectAt = (top: number) => ({ left: 100, right: 120, top, bottom: top + 20 })

async function nextFrames(count: number): Promise<void> {
  for (let turn = 0; turn < count; turn += 1)
    await act(async () => new Promise<void>(resolve => requestAnimationFrame(() => resolve())))
}

describe('画布上的弹层跟到最后的位置（UR-065）', () => {
  /** 画布 800×600；弹层从 from 开始 */
  function open(from: number) {
    const anchorRect$ = new BehaviorSubject(rectAt(from))
    const canvasElement = document.createElement('canvas')
    canvasElement.getBoundingClientRect = () => new DOMRect(0, 0, 800, 600)
    const injector = new Injector([[IConfigService, { useClass: ConfigService }], [LocaleService]])
    const popup = { anchorRect$, canvasElement, componentKey: '', unitId: 'doc-1', subUnitId: 'doc-1' }
    const view = render(<RediContext value={{ injector }}><SingleCanvasPopup popup={popup as never}><p>粘贴选项</p></SingleCanvasPopup></RediContext>)
    return { anchorRect$, shown: () => view.queryByText('粘贴选项') !== null }
  }

  it('打开时在画布外面，同一帧里滚进画布：出来', async () => {
    const { anchorRect$, shown } = open(700)
    act(() => anchorRect$.next(rectAt(400)))
    await nextFrames(3)
    expect(shown()).toBe(true)
  })

  it('打开时在画布里，同一帧里滚出画布：收起', async () => {
    const { anchorRect$, shown } = open(400)
    act(() => {
      anchorRect$.next(rectAt(500))
      anchorRect$.next(rectAt(700))
    })
    await nextFrames(3)
    expect(shown()).toBe(false)
  })
})
