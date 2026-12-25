// 由嵌入型改成浮动时图片留在原来的水平位置（doc-image-wrap.ts，M6-P4 S4 spec §6.3）：jsdom 里真实的 Univer core 与命令服务；排版结果、SDK 自己的
// 换算（排在平台前面的监听）与命令用替身。真实的 SDK 在 E2E（images.spec.ts 的“由嵌入型改成浮动”）
import type { IDocumentData } from '@univerjs/core'
import { BooleanNumber, CommandType, DrawingTypeEnum, ICommandService, ObjectRelativeFromH, ObjectRelativeFromV, PositionedObjectLayoutType, Univer, UniverInstanceType, WrapTextType } from '@univerjs/core'
import { IRenderManagerService } from '@univerjs/engine-render'
import { afterEach, describe, expect, it } from 'vitest'
import { keepImageLeftOnWrap } from './doc-image-wrap.ts'
import { injectorOf } from './injector.ts'

const UNIT = 'doc-1'
const WRAP = 'doc.command.update-doc-drawing-wrapping-style'
const cleanups: (() => void)[] = []

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse())
    cleanup()
})

type Drawing = NonNullable<IDocumentData['drawings']>[string]

function drawingOf(drawingId: string, layoutType: PositionedObjectLayoutType): Drawing {
  return {
    unitId: UNIT,
    subUnitId: UNIT,
    drawingId,
    drawingType: DrawingTypeEnum.DRAWING_IMAGE,
    title: '',
    description: '',
    layoutType,
    wrapText: WrapTextType.BOTH_SIDES,
    behindDoc: BooleanNumber.FALSE,
    distB: 0,
    distL: 0,
    distR: 0,
    distT: 0,
    docTransform: { size: { width: 48, height: 32 }, positionH: { relativeFrom: ObjectRelativeFromH.PAGE, posOffset: 0 }, positionV: { relativeFrom: ObjectRelativeFromV.PARAGRAPH, posOffset: 0 }, angle: 0 },
  }
}

/** 正文里排着三张图片：内联的 inline、浮动的 floating、排版结果里没有的 missing；SDK 的换算给每张都写上“从正文左边量”的 304 */
function setUp() {
  const univer = new Univer()
  cleanups.push(() => univer.dispose())
  univer.createUnit(UniverInstanceType.UNIVER_DOC, {
    id: UNIT,
    documentStyle: {},
    body: { dataStream: '\b\b\b\r\n', customBlocks: [{ startIndex: 0, blockId: 'inline' }, { startIndex: 1, blockId: 'floating' }, { startIndex: 2, blockId: 'missing' }] },
    drawings: { inline: drawingOf('inline', PositionedObjectLayoutType.INLINE), floating: drawingOf('floating', PositionedObjectLayoutType.WRAP_SQUARE), missing: drawingOf('missing', PositionedObjectLayoutType.INLINE) },
    drawingsOrder: ['inline', 'floating', 'missing'],
  })
  const injector = injectorOf(univer)
  const skeletonData = { pages: [{ marginLeft: 10, skeDrawings: new Map() }, { marginLeft: 67, skeDrawings: new Map([['inline', { aLeft: 304 }], ['floating', { aLeft: 304 }]]) }] }
  injector.add([IRenderManagerService, { useValue: { getRenderUnitById: (unitId: string) => unitId === UNIT ? { with: () => ({ getSkeleton: () => ({ getSkeletonData: () => skeletonData }) }) } : null } as never }])
  const commands = injector.get(ICommandService)
  let relativeFrom = ObjectRelativeFromH.PAGE
  commands.beforeCommandExecuted(({ id, params }) => {
    const wrap = params as { wrappingStyle: string, drawings: object[] }
    if (id === WRAP && wrap.wrappingStyle !== 'inline')
      wrap.drawings = wrap.drawings.map(drawing => ({ ...drawing, docTransform: { size: { width: 48, height: 32 }, positionH: { relativeFrom, posOffset: 304 }, positionV: { relativeFrom: ObjectRelativeFromV.PARAGRAPH, posOffset: 3 } } }))
  })
  const executed: object[] = []
  commands.registerCommand({ id: WRAP, type: CommandType.COMMAND, handler: (_accessor, params) => {
    executed.push(params as object)
    return true
  } })
  const kept = keepImageLeftOnWrap(univer, UNIT)
  return {
    kept,
    measureFrom: (from: ObjectRelativeFromH) => {
      relativeFrom = from
    },
    wrap: (wrappingStyle: string, drawingIds: readonly string[], unitId = UNIT): unknown => {
      commands.syncExecuteCommand(WRAP, { unitId, subUnitId: unitId, wrappingStyle, drawings: drawingIds.map(drawingId => ({ drawingId })) })
      return (executed.at(-1) as { drawings: { drawingId: string, docTransform?: { positionH: { posOffset: number }, positionV: { posOffset: number } } }[] }).drawings.map(({ drawingId, docTransform }) => [drawingId, docTransform?.positionH.posOffset, docTransform?.positionV.posOffset])
    },
  }
}

describe('改环绕方式之前补正水平位置', () => {
  it('由嵌入型改成浮动：加上所在那一页的页边距；竖直位置照 SDK 算的', () => {
    expect(setUp().wrap('wrapSquare', ['inline'])).toEqual([['inline', 371, 3]])
  })

  it('本来就是浮动的、排版结果里没有的：照 SDK 算的', () => {
    expect(setUp().wrap('inFrontOfText', ['floating', 'missing'])).toEqual([['floating', 304, 3], ['missing', 304, 3]])
  })

  it('改回嵌入型：没有位置可补', () => {
    expect(setUp().wrap('inline', ['inline'])).toEqual([['inline', undefined, undefined]])
  })

  it('水平位置不是以页面为准的（别处来的内容）：不动', () => {
    const { measureFrom, wrap } = setUp()
    measureFrom(ObjectRelativeFromH.COLUMN)
    expect(wrap('wrapSquare', ['inline'])).toEqual([['inline', 304, 3]])
  })

  it('别的文档、撤掉之后：不管', () => {
    const { kept, wrap } = setUp()
    expect(wrap('wrapSquare', ['inline'], 'doc-2')).toEqual([['inline', 304, 3]])
    kept.dispose()
    expect(wrap('wrapSquare', ['inline'])).toEqual([['inline', 304, 3]])
  })
})
