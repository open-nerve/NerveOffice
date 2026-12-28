// 图片的把手拖过边线（engine-render 1.0.1 的 Transformer；平台补丁 patches/@univerjs__engine-render@1.0.1.patch，散列在 patches/univer-images.json；
// M6-P6，UR-095、DEF-120）：松手之后图片停在边线上，对面的一边不动。文字文档的边线是页面的左边与上边，不在 0；SDK 从 0 量起，图片猛地多出页面左边外面
// 的那一截。表格的边线就在 0，原来就对
import type { BaseObject, IPointerEvent } from '@univerjs/engine-render'
import { Group, Rect, Scene, SceneViewer } from '@univerjs/engine-render'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.hoisted(() => {
  // jsdom 没有 Path2D：engine-render 在模块求值时创建它。这里不渲染
  globalThis.Path2D ??= class {} as unknown as typeof Path2D
})

const opened: { dispose: () => void }[] = []
afterEach(() => {
  for (const item of opened.splice(0))
    item.dispose()
})

const pointer = (x: number, y: number): IPointerEvent => ({ offsetX: x, offsetY: y, button: 0, ctrlKey: false }) as unknown as IPointerEvent

/** 画布上 (300, 100)、120×80 的一样东西，边线在 (left, top)；抓住它的一个把手拖这么多，松手 */
function drag([left, top]: readonly [number, number], handle: string, dx: number, dy: number, keepRatio = false) {
  const viewer = new SceneViewer('viewer')
  const scene = new Scene('scene', viewer, { width: 1600, height: 1200 })
  opened.push(scene, viewer)
  vi.spyOn(scene, 'getEngine').mockReturnValue({ activeScene: scene, setCapture: () => {}, setCanvasCursor: () => {} } as never)
  const shape = new Rect('shape', { left: 300, top: 100, width: 120, height: 80 })
  scene.addObject(shape)
  const transformer = scene.getTransformerByCreate()
  transformer.resetProps({ zeroLeft: left, zeroTop: top, keepRatio })
  scene.attachTransformerTo(shape)
  transformer.setSelectedControl(shape)
  const [control] = scene.getAllObjects().flatMap((item): BaseObject[] => item instanceof Group ? item.getObjects() : []).filter(({ oKey }) => oKey.startsWith(`__SpreadsheetTransformer${handle}__`))
  if (control === undefined)
    throw new Error(`没有把手 ${handle}`)
  control.onPointerDown$.emitEvent(pointer(300, 100))
  scene.onPointerMove$.emitEvent(pointer(300 + dx / 2, 100 + dy / 2))
  scene.onPointerMove$.emitEvent(pointer(300 + dx, 100 + dy))
  scene.onPointerUp$.emitEvent(pointer(300 + dx, 100 + dy))
  return { left: shape.left, top: shape.top, width: shape.width, height: shape.height }
}

describe('拖过边线：停在边线上，对面的一边不动（UR-095）', () => {
  // 页面从 (240, 20) 开始：右边在 420，下边在 180
  it('文字文档：左边的把手', () => {
    expect(drag([240, 20], 'ResizeLM', -100, 0)).toEqual({ left: 240, top: 100, width: 180, height: 80 })
  })

  it('文字文档：上边的把手', () => {
    expect(drag([240, 20], 'ResizeCT', 0, -95)).toEqual({ left: 300, top: 20, width: 120, height: 160 })
  })

  it('文字文档：左上角的把手，两边都越过', () => {
    expect(drag([240, 20], 'ResizeLT', -100, -95)).toEqual({ left: 240, top: 20, width: 180, height: 160 })
  })

  it('表格：边线在 0，不变', () => {
    expect(drag([0, 0], 'ResizeLM', -350, 0)).toEqual({ left: 0, top: 100, width: 420, height: 80 })
  })

  it('没有越过的不动', () => {
    expect(drag([240, 20], 'ResizeLM', -40, 0)).toEqual({ left: 260, top: 100, width: 160, height: 80 })
  })
})
