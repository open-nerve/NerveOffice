// 实际 SDK 的文字文档尺寸控制器（docs-ui 1.0.1 的 DocResizeRenderController；UR-044，平台补丁 patches/@univerjs__docs-ui@1.0.1.patch，
// 散列在 patches/univer-native-focus.json）：它随插件的 onRendered 登记，晚于 ui 插件挂上画布时那一次尺寸通知。原来要等容器下一次变尺寸
// （engine-render 经 ResizeObserver 与不带超时的 requestIdleCallback）才算出正文的位置，挂画布之前算出的 -10000（画在看不见的地方）一直留着：
// Chromium 上进入、退出编辑之后正文空白约 1 秒（M6-P2 S6 之前的调查，实施记录）。补丁在它开始订阅时补算一次。
// 这个类没有导出：经插件登记渲染模块的那一步取到真实的类（替身的渲染服务只记下登记的内容），用替身的上下文与服务构造它
import { DOCS_NORMAL_EDITOR_UNIT_ID_KEY, EventSubject } from '@univerjs/core'
import { UniverDocsUIPlugin } from '@univerjs/docs-ui'
import { Subject } from 'rxjs'
import { describe, expect, it, vi } from 'vitest'

interface ResizeController {
  readonly dispose: () => void
}

type ResizeControllerClass = new (context: unknown, pageLayout: unknown, selections: unknown, sidebar: unknown) => ResizeController

/** 插件登记的渲染模块里的 DocResizeRenderController（真实的、打过补丁的类）：恰好一个 */
function resizeControllerClass(): ResizeControllerClass {
  const registered: unknown[] = []
  const plugin = UniverDocsUIPlugin.prototype as unknown as { _initRenderModules: (this: unknown) => void }
  plugin._initRenderModules.call({ _renderManagerSrv: { registerRenderModule: (_type: unknown, module: readonly unknown[]) => registered.push(module[0]) } })
  const found = registered.filter(dependency => typeof dependency === 'function' && dependency.name === 'DocResizeRenderController')
  expect(found).toHaveLength(1)
  return found[0] as ResizeControllerClass
}

/** 替身：这份文档的渲染上下文（引擎的尺寸通知、主组件的排版）、正文位置的服务、选区服务与侧栏 */
function scene(unitId = 'doc-1', pages: readonly object[] = [{}]) {
  const engine = { onTransformChange$: new EventSubject<unknown>() }
  let laidOut = [...pages]
  const mainComponent = { getSkeleton: () => ({ getSkeletonData: () => ({ pages: laidOut }) }) }
  const pageLayout = { calculatePagePosition: vi.fn() }
  const selections = { refreshSelection: vi.fn() }
  const sidebar = { sidebarOptions$: new Subject<unknown>() }
  return {
    engine,
    pageLayout,
    selections,
    build: (): ResizeController => new (resizeControllerClass())({ unitId, engine, mainComponent }, pageLayout, selections, sidebar),
    layOut: (next: readonly object[]) => {
      laidOut = [...next]
    },
  }
}

/** 节流经 rxjs 的 animationFrameScheduler 排到下一帧：jsdom 没有 requestAnimationFrame，装一个（setup 在每条用例之后撤掉） */
function animationFrames(): void {
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 0))
  vi.stubGlobal('cancelAnimationFrame', (handle: ReturnType<typeof setTimeout>) => clearTimeout(handle))
}

describe('实际 SDK 的文字文档尺寸控制器：开始订阅时补算正文位置（UR-044）', () => {
  it('登记时引擎已经挂上画布、排版能画：立刻算一次正文的位置并刷新选区（不再等容器下一次变尺寸）', () => {
    const s = scene()
    const controller = s.build()
    try {
      expect(s.pageLayout.calculatePagePosition).toHaveBeenCalledOnce()
      expect(s.selections.refreshSelection).toHaveBeenCalledExactlyOnceWith({ unitId: 'doc-1', subUnitId: 'doc-1' })
    }
    finally {
      controller.dispose()
    }
  })

  it('排版还不能画（没有页）：登记时不算；之后引擎的尺寸通知照旧重算', () => {
    animationFrames()
    const s = scene('doc-1', [])
    const controller = s.build()
    try {
      expect(s.pageLayout.calculatePagePosition).not.toHaveBeenCalled()
      s.layOut([{}])
      s.engine.onTransformChange$.emitEvent({ type: 1, value: { width: 1280, height: 600 } })
      expect(s.pageLayout.calculatePagePosition).toHaveBeenCalledOnce()
    }
    finally {
      controller.dispose()
    }
  })

  it('内部编辑器（单元格编辑等）：照旧不订阅、不算', () => {
    animationFrames()
    const s = scene(DOCS_NORMAL_EDITOR_UNIT_ID_KEY)
    const controller = s.build()
    try {
      s.engine.onTransformChange$.emitEvent({ type: 1, value: { width: 1280, height: 600 } })
      expect(s.pageLayout.calculatePagePosition).not.toHaveBeenCalled()
      expect(s.selections.refreshSelection).not.toHaveBeenCalled()
    }
    finally {
      controller.dispose()
    }
  })

  it('销毁之后：引擎的尺寸通知不再重算', () => {
    animationFrames()
    const s = scene()
    s.build().dispose()
    s.pageLayout.calculatePagePosition.mockClear()
    s.engine.onTransformChange$.emitEvent({ type: 1, value: { width: 1280, height: 600 } })
    expect(s.pageLayout.calculatePagePosition).not.toHaveBeenCalled()
  })
})
