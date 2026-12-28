// 剪切（UR-093，docs-ui 与 ui 的补丁，散列在 patches/univer-native-focus.json、univer-images.json；M6-P6，DEF-117）：浏览器拒绝写剪贴板，或者等它写的
// 时候正文变了，就不删。剪切、正文的变更与浏览器的剪贴板服务都是 SDK 真的，只有浏览器自己的接口是替身。真实的按键与菜单在 E2E
// （doc-editor/clipboard-entries.spec.ts；表格的单元格编辑器在 editor/capabilities-formatting.spec.ts）
import type { LocaleService } from '@univerjs/core'
import { ICommandService, JSONX, TextX, TextXActionType } from '@univerjs/core'
import { CutContentCommand } from '@univerjs/docs-ui'
import { BrowserClipboardService } from '@univerjs/ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDocClipboard } from '../testing/doc-clipboard.test-support.ts'
import { canvasStandIn, docOf, openLaidOutDoc } from '../testing/doc-layout.test-support.ts'
import { injectorOf } from './injector.ts'

vi.hoisted(() => {
  // jsdom 没有 Path2D：界面包在模块求值时可能创建它。这里不渲染
  globalThis.Path2D ??= class {} as unknown as typeof Path2D
})

const cleanups: (() => void)[] = []
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => canvasStandIn())
})
afterEach(() => {
  for (const cleanup of cleanups.splice(0).toReversed())
    cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

/** 在开头插入文字 */
function insertedAtStart(text: string): unknown {
  const textX = new TextX()
  textX.push({ t: TextXActionType.INSERT, body: { dataStream: text }, len: text.length })
  return JSONX.getInstance().editOp(textX.serialize())
}

/** 把第一个字改成粗体 */
function firstCharBold(): unknown {
  const textX = new TextX()
  textX.push({ t: TextXActionType.RETAIN, len: 1, body: { dataStream: '', textRuns: [{ st: 0, ed: 1, ts: { bl: 1 } }] } })
  return JSONX.getInstance().editOp(textX.serialize())
}

/** 正文是“甲乙丙丁”，选中“乙丙”；剪贴板服务的 write 由用例给 */
function opened(write: (text: string) => Promise<unknown>) {
  const sample = docOf('甲乙丙丁\r\n')
  const doc = openLaidOutDoc({ ...sample, body: { ...sample.body, dataStream: '甲乙丙丁\r\n', textRuns: [] } })
  cleanups.push(() => doc.dispose())
  const written = vi.fn(write)
  const { service } = openDocClipboard(doc.univer, { supportClipboard: true, write: written })
  injectorOf(doc.univer).get(ICommandService).registerCommand(CutContentCommand)
  doc.select(1, 3)
  return { doc, written, cut: async () => service.cut(), stream: () => doc.snapshot().body?.dataStream }
}

/** 写剪贴板停在半路，由用例放行 */
function held() {
  let release: () => void = () => {}
  const writing = new Promise<void>((resolve) => {
    release = resolve
  })
  return { write: async () => writing, release: () => release() }
}

describe('剪切', () => {
  it('写成了：删掉选中的', async () => {
    const { cut, written, stream } = opened(async () => {})
    await expect(cut()).resolves.toBe(true)
    expect(written).toHaveBeenCalledWith('乙丙', expect.stringContaining('乙丙'), expect.anything())
    expect(stream()).toBe('甲丁\r\n')
  })

  it('浏览器拒绝了：一个字也不删；仍算处理过了，表格的单元格编辑器里不会接着去剪切整个单元格', async () => {
    const { doc, cut, stream } = opened(async () => false)
    await expect(cut()).resolves.toBe(true)
    expect(stream()).toBe('甲乙丙丁\r\n')
    expect(doc.selections(), '选区还在').toEqual([[1, 3]])
  })

  it('等它写的时候前面又多了字：原来的位置上已经是别的字，不删', async () => {
    const { write, release } = held()
    const { doc, cut, stream } = opened(write)
    const cutting = cut()
    doc.mutate(insertedAtStart('新'))
    release()
    await expect(cutting).resolves.toBe(true)
    expect(stream()).toBe('新甲乙丙丁\r\n')
  })

  it('等它写的时候只改了样式、挪开了光标：还是原来选中的那几个字，照删', async () => {
    const { write, release } = held()
    const { doc, cut, stream } = opened(write)
    const cutting = cut()
    doc.mutate(firstCharBold())
    doc.select(0)
    release()
    await expect(cutting).resolves.toBe(true)
    expect(doc.snapshot().body?.textRuns, '前提：样式改了').toEqual([{ st: 0, ed: 1, ts: { bl: 1 } }])
    expect(stream()).toBe('甲丁\r\n')
  })
})

describe('浏览器的剪贴板服务：写成了没有', () => {
  const REFUSED = new DOMException('没有授权', 'NotAllowedError')
  const CUSTOM = { 'web application/x-sample': '片段' }

  /** 浏览器的 write 依次这样答复 */
  function service(...answers: readonly (Error | undefined)[]) {
    const write = vi.fn(async () => {
      const answer = answers[write.mock.calls.length - 1]
      if (answer !== undefined)
        throw answer
    })
    vi.stubGlobal('navigator', { clipboard: { write, readText: async () => '' } })
    vi.stubGlobal('ClipboardItem', class {})
    const show = vi.fn()
    const browser = new BrowserClipboardService({ t: (key: string) => key } as unknown as LocaleService, { error: () => {} } as never, { show })
    return { browser, write, show }
  }

  it('没有写成的交回 false，提示一次：带自己的格式写不成时先去掉它再试', async () => {
    const { browser, write, show } = service(REFUSED, REFUSED)
    await expect(browser.write('字', '<p>字</p>', CUSTOM)).resolves.toBe(false)
    expect(write).toHaveBeenCalledTimes(2)
    expect(show).toHaveBeenCalledOnce()
    const plain = service(REFUSED)
    await expect(plain.browser.write('字', '<p>字</p>')).resolves.toBe(false)
    expect(plain.write).toHaveBeenCalledOnce()
    expect(plain.show).toHaveBeenCalledOnce()
  })

  it('写成了的不是 false，不提示：第一次就成，或者去掉自己的格式之后成', async () => {
    for (const answers of [[undefined], [REFUSED, undefined]]) {
      const { browser, show } = service(...answers)
      await expect(browser.write('字', '<p>字</p>', CUSTOM)).resolves.not.toBe(false)
      expect(show).not.toHaveBeenCalled()
    }
  })
})
