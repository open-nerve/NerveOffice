// 图片的把手拖过边线（engine-render 1.0.1 的 Transformer；平台补丁 patches/@univerjs__engine-render@1.0.1.patch，散列在 patches/univer-images.json；
// M6-P6，UR-095、DEF-120）：松手之后图片停在边线上，对面的一边不动。文字文档的边线是页面的左边与上边，不在 0；SDK 从 0 量起，图片猛地多出页面左边外面
// 的那一截。表格的边线就在 0，原来就对。整张都在边线外面的（方向键挪得过去），一截也不在线里，照拖到的地方：从边线量起宽高是负数，图片从此点不中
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

interface Box { readonly left: number, readonly top: number, readonly width: number, readonly height: number }

/** 画布上的一样东西（没有写就是 (300, 100)、120×80），边线在 (left, top)；抓住它的一个把手拖这么多，松手 */
function drag([left, top]: readonly [number, number], handle: string, dx: number, dy: number, box: Box = { left: 300, top: 100, width: 120, height: 80 }) {
  const viewer = new SceneViewer('viewer')
  const scene = new Scene('scene', viewer, { width: 1600, height: 1200 })
  opened.push(scene, viewer)
  vi.spyOn(scene, 'getEngine').mockReturnValue({ activeScene: scene, setCapture: () => {}, setCanvasCursor: () => {} } as never)
  const shape = new Rect('shape', { ...box })
  scene.addObject(shape)
  const transformer = scene.getTransformerByCreate()
  transformer.resetProps({ zeroLeft: left, zeroTop: top, keepRatio: false })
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

  // 文字文档，页面从 (240, 20) 开始
  it.each([
    ['整张在左边线外面，拖右边的把手，还是没有够到页面', 'ResizeRM', 20, 0, { left: 100, top: 100, width: 80, height: 60 }, { left: 100, top: 100, width: 100, height: 60 }],
    ['左边伸出去一截，把右边往左拖过边线', 'ResizeRM', -100, 0, { left: 200, top: 100, width: 120, height: 60 }, { left: 200, top: 100, width: 20, height: 60 }],
    ['整张在上边线外面，拖下边的把手，还是没有够到页面', 'ResizeCB', 0, 10, { left: 300, top: -60, width: 80, height: 60 }, { left: 300, top: -60, width: 80, height: 70 }],
  ] as const)('%s：照拖到的地方，宽高不成负数', (_name, handle, dx, dy, box, expected) => {
    expect(drag([240, 20], handle, dx, dy, box)).toEqual(expected)
  })

  it('原来整张在左边线外面，拖右边的把手够到了页面：停在边线上，只留页面里的那一截', () => {
    expect(drag([240, 20], 'ResizeRM', 100, 0, { left: 100, top: 100, width: 80, height: 60 })).toEqual({ left: 240, top: 100, width: 40, height: 60 })
  })
})
