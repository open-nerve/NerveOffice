// 裁剪过的图片接着缩放、拖动（image-crop.ts，M6-P6）：真实的命令、变更与历史，画布是替身（testing/doc-layout.test-support.ts）。
// 真实的界面在 E2E（specs/doc-editor/image-adjust.spec.ts）
import type { JSONXActions } from '@univerjs/core'
import type { LaidOutDoc } from '../testing/doc-layout.test-support.ts'
import { ICommandService, JSONX } from '@univerjs/core'
import { FUniver } from '@univerjs/core/facade'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { injectorOf } from '../internal-api/common.ts'
import { canvasStandIn, docOf, openLaidOutDoc, UNIT } from '../testing/doc-layout.test-support.ts'
import { installImageCrops } from './image-crop.ts'

vi.hoisted(() => {
  // jsdom 没有 Path2D：界面包在模块求值时可能创建它。这里不渲染
  globalThis.Path2D ??= class {} as unknown as typeof Path2D
})

const cropOpen = vi.hoisted(() => vi.fn(() => false))
vi.mock('../internal-api/common-ui.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../internal-api/common-ui.ts')>()
  return { ...actual, docImageCropOpen: cropOpen }
})

const TRANSFORM = 'doc.command.update-drawing-doc-transform'
const MUTATION = 'doc.mutation.rich-text-editing'
const CROP = { left: 20, top: 0, right: 0, bottom: 8 }
const docs: LaidOutDoc[] = []

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => canvasStandIn())
  cropOpen.mockReturnValue(false)
})

afterEach(() => {
  for (const doc of docs.splice(0))
    doc.dispose()
  vi.restoreAllMocks()
})

/** 一张 100×80 的图片，裁掉过左边 20、下边 8 */
function open(install = true) {
  const data = docOf('甲\b乙\r\n', [{ id: 'a', width: 100, height: 80 }])
  Object.assign(data.drawings?.a ?? {}, { srcRect: CROP })
  data.resources = [{ name: 'DOC_DRAWING_PLUGIN', data: JSON.stringify({ data: data.drawings, order: data.drawingsOrder }) }]
  const doc = openLaidOutDoc(data)
  docs.push(doc)
  const commands = injectorOf(doc.univer).get(ICommandService)
  const stop = install ? installImageCrops(doc.univer, FUniver.newAPI(doc.univer), { unitId: UNIT, snapshot: doc.snapshot }) : () => {}
  const image = () => doc.snapshot().drawings?.a as unknown as { readonly srcRect: object, readonly docTransform: { readonly size: object, readonly angle?: number } }
  return {
    ...doc,
    stop,
    image,
    /** SDK 改图片的命令 */
    change: async (...drawings: readonly { readonly key: string, readonly value: unknown }[]) => commands.executeCommand(TRANSFORM, { unitId: UNIT, subUnitId: UNIT, drawings: drawings.map(drawing => ({ drawingId: 'a', ...drawing })) }),
  }
}

describe('改了裁剪过的图片的尺寸', () => {
  it('裁剪范围按同样的倍数写进同一步：一次撤销、一次重做，两样一起', async () => {
    const doc = open()
    await doc.change({ key: 'size', value: { width: 160, height: 128 } })
    expect(doc.image()).toMatchObject({ srcRect: { left: 32, top: 0, right: 0, bottom: 12.8 }, docTransform: { size: { width: 160, height: 128 } } })
    doc.undo()
    expect(doc.image()).toMatchObject({ srcRect: CROP, docTransform: { size: { width: 100, height: 80 } } })
    doc.redo()
    expect(doc.image()).toMatchObject({ srcRect: { left: 32, top: 0, right: 0, bottom: 12.8 }, docTransform: { size: { width: 160, height: 128 } } })
  })

  it('别的文档的变更不动', () => {
    const doc = open()
    const actions = JSONX.getInstance().replaceOp(['drawings', 'a', 'docTransform', 'size'], { width: 100, height: 80 }, { width: 50, height: 40 })
    const params: { unitId: string, actions: JSONXActions } = { unitId: 'other', actions }
    expect(() => doc.run(MUTATION, params), '前提：没有这份文档').toThrow()
    expect(params.actions).toBe(actions)
  })

  it('撤掉之后不再管', async () => {
    const doc = open()
    doc.stop()
    await doc.change({ key: 'size', value: { width: 160, height: 128 } })
    expect(doc.image().srcRect).toEqual(CROP)
  })
})

describe('拖完、缩放完，drawing-ui 另写的那一次', () => {
  const written = [{ key: 'srcRect', value: { left: 66, top: 0, right: 0, bottom: 0 } }, { key: 'size', value: { width: 160, height: 128 } }, { key: 'positionH', value: { relativeFrom: 0, posOffset: 7 } }]

  it('不让它写：裁剪范围是从画布上读的，可能不对；尺寸与位置由另一条命令写', async () => {
    const doc = open()
    const before = structuredClone(doc.image())
    expect(await doc.change(...written)).toBe(false)
    expect(doc.image()).toEqual(before)
  })

  it('前提：不接管时它照写', async () => {
    const doc = open(false)
    expect(await doc.change(...written)).toBe(true)
    expect(doc.image()).toMatchObject({ srcRect: { left: 66 }, docTransform: { size: { width: 160 } } })
  })

  it('正在裁剪时照写：那就是用户裁出来的', async () => {
    const doc = open()
    cropOpen.mockReturnValue(true)
    expect(await doc.change({ key: 'srcRect', value: { left: 60, top: 0, right: 0, bottom: 8 } }, { key: 'size', value: { width: 60, height: 80 } })).toBe(true)
    expect(cropOpen).toHaveBeenCalledWith(doc.univer, UNIT, ['a', 'a'])
    expect(doc.image()).toMatchObject({ srcRect: { left: 60 }, docTransform: { size: { width: 60, height: 80 } } })
  })

  it('不带裁剪范围的照常：只改角度', async () => {
    const doc = open()
    expect(await doc.change({ key: 'angle', value: 30 })).toBe(true)
    expect(doc.image()).toMatchObject({ srcRect: CROP, docTransform: { angle: 30 } })
  })
})
