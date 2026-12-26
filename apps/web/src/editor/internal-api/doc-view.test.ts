// 文字文档视图状态的两处内部 API（doc-view.ts，M6-P2 S5 spec §10）：正文里的主选区与主视口的滚动；全部文字选区与键盘焦点（M6-P4 S3）；
// 把光标放到页面上的一点（M6-P4 S5）；正文的宽、排不排得出来（S6）；光标看不看得见（S4 spec §4.4）
import { Univer } from '@univerjs/core'
import { DocSelectionManagerService, DocSkeletonManagerService } from '@univerjs/docs'
import { DocBackScrollRenderController, DocSelectionRenderService, DocsRenderService } from '@univerjs/docs-ui'
import { IRenderManagerService } from '@univerjs/engine-render'
import { ILayoutService } from '@univerjs/ui'
import { describe, expect, it, vi } from 'vitest'
import { docCaretInView, docLayoutFailed, docMainSelection, docMainViewport, docTextArea, docTextSelections, focusDoc, placeDocCaretAt } from './doc-view.ts'

const UNIT = 'doc-1'

/** 只有给定服务的假 Univer：注入器按标识取 */
function univerWith(services: ReadonlyMap<unknown, unknown>): Univer {
  const injector = { has: (token: unknown) => services.has(token), get: (token: unknown) => services.get(token) }
  return { __getInjector: () => injector } as unknown as Univer
}

/** 假的选区服务：按查询的 unitId 与 subUnitId 给出选区 */
function selectionService(ranges: Readonly<Record<string, readonly object[]>>): { getTextRanges: (params: { unitId: string, subUnitId: string }) => readonly object[] | undefined } {
  return { getTextRanges: ({ unitId, subUnitId }) => unitId === subUnitId ? ranges[unitId] : undefined }
}

describe('正文里的主选区', () => {
  it('按这份文档取（unitId 与 subUnitId 都是文档的 id），取标为当前的一个', () => {
    const service = selectionService({
      [UNIT]: [{ startOffset: 0, endOffset: 2, isActive: false, segmentId: '' }, { startOffset: 5, endOffset: 9, isActive: true, segmentId: '' }],
      other: [{ startOffset: 1, endOffset: 1, isActive: true, segmentId: '' }],
    })
    expect(docMainSelection(univerWith(new Map([[DocSelectionManagerService, service]])), UNIT)).toEqual({ start: 5, end: 9 })
  })

  it('没有标为当前的：取第一个；没有 segmentId 的算正文', () => {
    const service = selectionService({ [UNIT]: [{ startOffset: 3, endOffset: 3, isActive: false }, { startOffset: 7, endOffset: 8, isActive: false }] })
    expect(docMainSelection(univerWith(new Map([[DocSelectionManagerService, service]])), UNIT)).toEqual({ start: 3, end: 3 })
  })

  it('页眉页脚里的（segmentId 不为空）不算；没有选区时为 undefined', () => {
    const inHeader = selectionService({ [UNIT]: [{ startOffset: 1, endOffset: 2, isActive: true, segmentId: 'header-1' }] })
    expect(docMainSelection(univerWith(new Map([[DocSelectionManagerService, inHeader]])), UNIT)).toBeUndefined()
    expect(docMainSelection(univerWith(new Map([[DocSelectionManagerService, selectionService({ [UNIT]: [] })]])), UNIT)).toBeUndefined()
    expect(docMainSelection(univerWith(new Map([[DocSelectionManagerService, selectionService({})]])), UNIT)).toBeUndefined()
  })
})

describe('正文里的全部文字选区', () => {
  it('当前的排在最前，其余照原来的先后；页眉页脚里的不算', () => {
    const service = selectionService({
      [UNIT]: [
        { startOffset: 0, endOffset: 2, isActive: false, segmentId: '' },
        { startOffset: 9, endOffset: 9, isActive: true, segmentId: 'header-1' },
        { startOffset: 5, endOffset: 9, isActive: false },
        { startOffset: 12, endOffset: 14, isActive: true, segmentId: '' },
      ],
    })
    expect(docTextSelections(univerWith(new Map([[DocSelectionManagerService, service]])), UNIT)).toEqual([{ start: 12, end: 14 }, { start: 0, end: 2 }, { start: 5, end: 9 }])
  })

  it('没有选区（选中的是几个单元格时，文字选区也没有）、服务不在时是空的', () => {
    expect(docTextSelections(univerWith(new Map([[DocSelectionManagerService, selectionService({})]])), UNIT)).toEqual([])
    expect(docTextSelections(univerWith(new Map()), UNIT)).toEqual([])
  })
})

describe('把键盘焦点放回文档', () => {
  it('经布局服务按这份文档聚焦；服务不在时什么也不做', () => {
    const focus = vi.fn()
    focusDoc(univerWith(new Map([[ILayoutService, { focus }]])), UNIT)
    expect(focus).toHaveBeenCalledExactlyOnceWith(UNIT)
    expect(() => focusDoc(univerWith(new Map()), UNIT)).not.toThrow()
  })
})

describe('把光标放到页面上的一点', () => {
  /** 假的渲染服务：画布在页面的 (100, 50)，宽 200、高 80 */
  function canvasAt(): { readonly univer: Univer, readonly calls: unknown[] } {
    const calls: unknown[] = []
    const canvas = { getBoundingClientRect: () => ({ left: 100, top: 50, right: 300, bottom: 130 }) }
    const unit = {
      engine: { getCanvasElement: () => canvas },
      scene: { getTransformer: () => ({ clearSelectedObjects: () => calls.push('取消选中') }) },
      with: (token: unknown) => {
        expect(token).toBe(DocSelectionRenderService)
        return { setCursorManually: (...args: unknown[]) => calls.push(args) }
      },
    }
    return { calls, univer: univerWith(new Map([[IRenderManagerService, { getRenderUnitById: (unitId: string) => unitId === UNIT ? unit : null }]])) }
  }

  it('换成画布上的坐标交给选区渲染服务（不在文字上时取最近的一行）；选中的图片先取消选中', () => {
    const { univer, calls } = canvasAt()
    expect(placeDocCaretAt(univer, UNIT, { clientX: 130, clientY: 60 })).toBe(true)
    expect(calls).toEqual(['取消选中', [30, 10, true, true, { strict: false }]])
  })

  it.each([[99, 60], [300, 60], [130, 49], [130, 130]])('不在画布上（%d, %d）：什么也不做', (clientX, clientY) => {
    const { univer, calls } = canvasAt()
    expect(placeDocCaretAt(univer, UNIT, { clientX, clientY })).toBe(false)
    expect(calls).toEqual([])
  })

  it('没有渲染单元、渲染服务不在：什么也不做', () => {
    expect(placeDocCaretAt(canvasAt().univer, 'other', { clientX: 130, clientY: 60 })).toBe(false)
    expect(placeDocCaretAt(univerWith(new Map()), UNIT, { clientX: 130, clientY: 60 })).toBe(false)
  })
})

describe('光标看不看得见', () => {
  /** 主视口现在露出内容坐标里横向 100～300、纵向 50～130 的一块；光标（或选区的第一行）在 position，1 宽，不给高时是一行字的 16 */
  function caretAt(position: { readonly left: number, readonly top: number, readonly height?: number } | undefined, { range = true, viewport = true, rendered = true }: { readonly range?: boolean, readonly viewport?: boolean, readonly rendered?: boolean } = {}): boolean {
    const unit = {
      scene: { getViewport: (key: string) => {
        expect(key).toBe('viewMain')
        return viewport ? { calcViewportInfo: () => ({ viewBound: { left: 100, top: 50, right: 300, bottom: 130 } }) } : undefined
      } },
      with: (token: unknown) => {
        expect(token).toBe(DocSelectionRenderService)
        return { getActiveTextRange: () => range ? { getAbsolutePosition: () => position === undefined ? undefined : { width: 1, height: 16, ...position } } : undefined }
      },
    }
    return docCaretInView(univerWith(new Map([[IRenderManagerService, { getRenderUnitById: (unitId: string) => rendered && unitId === UNIT ? unit : null }]])), UNIT)
  }

  it('露出一点就算看得见；整个在画面的上面、下面或左右两边之外：看不见', () => {
    expect(caretAt({ left: 150, top: 60 })).toBe(true)
    expect(caretAt({ left: 150, top: 35 }), '只露出下边').toBe(true)
    expect(caretAt({ left: 150, top: 129 }), '只露出上边').toBe(true)
    expect(caretAt({ left: 150, top: 34 })).toBe(false)
    expect(caretAt({ left: 150, top: 130 })).toBe(false)
    expect(caretAt({ left: 99, top: 60 })).toBe(false)
    expect(caretAt({ left: 300, top: 60 })).toBe(false)
  })

  it('光标跟在高的图片后面时与图片一样高：看的是下端，接着打的字在那里；只露出上半截不算', () => {
    expect(caretAt({ left: 150, top: 60, height: 400 })).toBe(false)
    expect(caretAt({ left: 150, top: -300, height: 400 })).toBe(true)
    expect(caretAt({ left: 150, top: -260, height: 400 }), '下端露出一点').toBe(true)
    expect(caretAt({ left: 150, top: -350, height: 400 }), '整个在上面').toBe(false)
  })

  it('读不出来时当作看得见，由 SDK 照旧处理：没有选区、还没排好、没有主视口与渲染单元、服务不在', () => {
    const outside = { left: 150, top: 30 }
    expect(caretAt(outside, { range: false })).toBe(true)
    expect(caretAt(undefined)).toBe(true)
    expect(caretAt(outside, { viewport: false })).toBe(true)
    expect(caretAt(outside, { rendered: false })).toBe(true)
    expect(docCaretInView(univerWith(new Map()), UNIT)).toBe(true)
  })
})

describe('正文的宽与左边的页边距', () => {
  const withPages = (pages: readonly object[] | undefined): Univer => univerWith(new Map([[IRenderManagerService, { getRenderUnitById: (unitId: string) => unitId === UNIT
    ? { with: (token: unknown) => token === DocSkeletonManagerService ? { getSkeleton: () => ({ getSkeletonData: () => pages === undefined ? null : { pages } }) } : undefined }
    : null }]]))

  it('按排版结果：第一页的页宽减去两边', () => {
    expect(docTextArea(withPages([{ pageWidth: 794, marginLeft: 60, marginRight: 74 }]), UNIT)).toEqual({ width: 660, marginLeft: 60 })
  })

  it('还没有排版、宽度算不出来、渲染单元或渲染服务不在：undefined', () => {
    expect(docTextArea(withPages(undefined), UNIT)).toBeUndefined()
    expect(docTextArea(withPages([]), UNIT)).toBeUndefined()
    expect(docTextArea(withPages([{ pageWidth: Number.POSITIVE_INFINITY, marginLeft: 0, marginRight: 0 }]), UNIT)).toBeUndefined()
    expect(docTextArea(withPages([{ pageWidth: 794, marginLeft: 67, marginRight: 67 }]), 'other')).toBeUndefined()
    expect(docTextArea(univerWith(new Map()), UNIT)).toBeUndefined()
  })
})

describe('SDK 排不排得出这份文档', () => {
  const withRender = (unit: object | undefined, docsUi = true): Univer => univerWith(new Map<unknown, unknown>([
    [IRenderManagerService, { getRenderUnitById: (unitId: string) => unitId === UNIT ? unit : undefined }],
    ...(docsUi ? [[DocsRenderService, {}] as const] : []),
  ]))
  const laidOut = (data: object | null | undefined): object => ({ with: (token: unknown) => token === DocSkeletonManagerService ? { getSkeleton: () => ({ getSkeletonData: () => data }) } : undefined })

  it('第一页算出来了：排得出来', () => {
    expect(docLayoutFailed(withRender(laidOut({ pages: [{ pageWidth: 794, marginLeft: 67, marginRight: 67 }] })), UNIT)).toBe(false)
  })

  it('界面插件在，渲染单元却没建起来、或者没有排版结果：排不出来', () => {
    expect(docLayoutFailed(withRender(undefined), UNIT)).toBe(true)
    expect(docLayoutFailed(withRender(laidOut(null)), UNIT)).toBe(true)
    expect(docLayoutFailed(withRender(laidOut({ pages: [] })), UNIT)).toBe(true)
  })

  it('没有注册界面插件（不画）：不算', () => {
    expect(docLayoutFailed(withRender(undefined, false), UNIT)).toBe(false)
  })
})

describe('主视口的滚动', () => {
  /** 假的渲染服务：这份文档的渲染单元的场景里有一个主视口；controller 给出时，渲染单元里有 docs-ui 的回滚控制器 */
  function renderWith(viewport: object | undefined, controller?: { readonly isViewportReady: () => boolean }): { getRenderUnitById: (unitId: string) => object | undefined, asked: string[], resized: () => number } {
    const asked: string[] = []
    let resized = 0
    const unit = {
      engine: { resize: () => {
        resized += 1
      } },
      scene: { getViewport: (key: string) => {
        asked.push(key)
        return viewport
      } },
      getInjector: () => ({ has: (token: unknown) => controller !== undefined && token === DocBackScrollRenderController }),
      with: (token: unknown) => {
        if (controller === undefined || token !== DocBackScrollRenderController)
          throw new Error('渲染单元里没有这个依赖')
        return controller
      },
    }
    return { asked, getRenderUnitById: unitId => unitId === UNIT ? unit : undefined, resized: () => resized }
  }

  it('让画布跟上容器：这份文档的引擎按容器调整一次尺寸（尺寸没变时引擎自己什么也不做）', () => {
    const viewport = { viewportScrollX: 0, viewportScrollY: 0, scrollToViewportPos: vi.fn() }
    const render = renderWith(viewport)
    const main = docMainViewport(univerWith(new Map([[IRenderManagerService, render]])), UNIT)
    expect(render.resized()).toBe(0)
    main?.fitContainer()
    expect(render.resized()).toBe(1)
  })

  it('从这份文档的渲染单元的场景里取主视口（viewMain）：读内容坐标的滚动位置，滚动经 scrollToViewportPos', () => {
    const viewport = { viewportScrollX: 12, viewportScrollY: 340, scrollToViewportPos: vi.fn() }
    const render = renderWith(viewport)
    const main = docMainViewport(univerWith(new Map([[IRenderManagerService, render]])), UNIT)
    expect(main?.position()).toEqual({ x: 12, y: 340 })
    main?.scrollTo({ x: 0, y: 120 })
    expect(viewport.scrollToViewportPos).toHaveBeenCalledExactlyOnceWith({ viewportScrollX: 0, viewportScrollY: 120 })
    expect(render.asked.every(key => key === 'viewMain')).toBe(true)
  })

  it('读的是当时的位置（每次调用时现读）', () => {
    const viewport = { viewportScrollX: 0, viewportScrollY: 0, scrollToViewportPos: vi.fn() }
    const main = docMainViewport(univerWith(new Map([[IRenderManagerService, renderWith(viewport)]])), UNIT)
    viewport.viewportScrollY = 88
    expect(main?.position()).toEqual({ x: 0, y: 88 })
  })

  it('排好了没有：问渲染单元里 docs-ui 的回滚控制器（isViewportReady，Facade 设选区用的同一个判断），每次调用时现问', () => {
    let ready = false
    const viewport = { viewportScrollX: 0, viewportScrollY: 0, scrollToViewportPos: vi.fn() }
    const main = docMainViewport(univerWith(new Map([[IRenderManagerService, renderWith(viewport, { isViewportReady: () => ready })]])), UNIT)
    expect(main?.ready()).toBe(false)
    ready = true
    expect(main?.ready()).toBe(true)
  })

  it('渲染单元里没有回滚控制器（不是 docs-ui 建的）：当作排好了', () => {
    const viewport = { viewportScrollX: 0, viewportScrollY: 0, scrollToViewportPos: vi.fn() }
    expect(docMainViewport(univerWith(new Map([[IRenderManagerService, renderWith(viewport)]])), UNIT)?.ready()).toBe(true)
  })

  it('没有渲染单元、场景里没有主视口时为 undefined', () => {
    expect(docMainViewport(univerWith(new Map([[IRenderManagerService, renderWith(undefined)]])), UNIT)).toBeUndefined()
    expect(docMainViewport(univerWith(new Map([[IRenderManagerService, renderWith({})]])), 'other')).toBeUndefined()
  })
})

describe('没有注册文档与渲染的插件', () => {
  it('取不到选区服务与渲染服务：都是 undefined，不抛出', () => {
    const univer = new Univer()
    try {
      expect(docMainSelection(univer, UNIT)).toBeUndefined()
      expect(docMainViewport(univer, UNIT)).toBeUndefined()
    }
    finally {
      univer.dispose()
    }
  })
})
