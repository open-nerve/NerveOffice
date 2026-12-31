// 图片插在哪里（image-place.ts，M6-P4 S4 spec §4）：开始时的位置只看正文与选区；上传期间用 core 真实的 TextX、JSONX 拼出变更，按 SDK 的换算跟着走
import type { TextXAction } from '@univerjs/core'
import type { DocImagePlace, DocImageSelection } from './image-place.ts'
import { DOC_TABLE_TOKENS } from '@nerve-office/contracts'
import { JSONX, TextXActionType } from '@univerjs/core'
import { describe, expect, it, vi } from 'vitest'
import { docImagePlace, docImagePlaceInTable, trackDocImagePlace } from './image-place.ts'

vi.hoisted(() => {
  // jsdom 没有 Path2D：界面包在模块求值时可能创建它。这里不渲染
  globalThis.Path2D ??= class {} as unknown as typeof Path2D
})

const { tableStart, rowStart, cellStart, cellEnd, rowEnd, tableEnd } = DOC_TABLE_TOKENS
const TABLE = `${tableStart}${rowStart}${cellStart}格\r\n${cellEnd}${rowEnd}${tableEnd}`

function place(dataStream: string, source: { readonly insertPosition?: number, readonly selection?: readonly [number, number], readonly others?: readonly DocImageSelection[], readonly cellsSelected?: boolean }) {
  const { insertPosition, selection, others = [], cellsSelected = false } = source
  return docImagePlace({ dataStream, insertPosition, selections: selection === undefined ? [] : [{ start: selection[0], end: selection[1] }, ...others], cellsSelected })
}

describe('开始时的位置', () => {
  it('段落把手：所指的段落有内容时在它下面单独成段，是空的就插在里面；不看光标在哪儿', () => {
    expect(place('甲乙\r丙\r\n', { insertPosition: 3, selection: [4, 4] })).toEqual({ at: 3, replaced: 0, ownParagraph: true })
    expect(place('甲\r\r乙\r\n', { insertPosition: 3, selection: [0, 0] })).toEqual({ at: 2, replaced: 0, ownParagraph: false })
    expect(place('\r\n', { insertPosition: 1 })).toEqual({ at: 0, replaced: 0, ownParagraph: false })
    // 只有一张图片的段落不算空的
    expect(place('\b\r\n', { insertPosition: 2 })).toEqual({ at: 2, replaced: 0, ownParagraph: true })
  })

  it('光标处；选中了一段之内的文字时换掉它，末尾带着的段落结尾留着', () => {
    expect(place('甲乙丙\r\n', { selection: [1, 1] })).toEqual({ at: 1, replaced: 0, ownParagraph: false })
    expect(place('甲乙丙\r\n', { selection: [1, 3] })).toEqual({ at: 1, replaced: 2, ownParagraph: false })
    expect(place('甲乙丙\r丁\r\n', { selection: [0, 4] })).toEqual({ at: 0, replaced: 3, ownParagraph: false })
    expect(place('甲\t乙\r\n', { selection: [0, 3] })).toEqual({ at: 0, replaced: 3, ownParagraph: false })
  })

  it('跨了段、有图片或表格：插在选区末尾，什么也不删；末尾带着段落结尾时留在这一段，不跑到下一段', () => {
    expect(place('甲乙\r丙丁\r\n', { selection: [1, 4] })).toEqual({ at: 4, replaced: 0, ownParagraph: false })
    expect(place('甲乙\r丙丁\r戊\r\n', { selection: [1, 6] })).toEqual({ at: 5, replaced: 0, ownParagraph: false })
    expect(place('甲\b乙\r\n', { selection: [0, 3] })).toEqual({ at: 3, replaced: 0, ownParagraph: false })
    const text = `前\r${TABLE}后面\r\n`
    expect(place(text, { selection: [0, text.length - 3] })).toEqual({ at: text.length - 3, replaced: 0, ownParagraph: false })
    // 只选中了一个段落结尾
    expect(place('甲\r\r乙\r\n', { selection: [2, 3] })).toEqual({ at: 2, replaced: 0, ownParagraph: false })
  })

  it('选中的不止这一段文字（从表格上面选到下面、连同几个单元格、另选了一处）：插在这一段的末尾，什么也不删', () => {
    const text = `前面\r${TABLE}后面\r\n`
    const after = text.indexOf('后')
    const own = { at: after + 1, replaced: 0, ownParagraph: false }
    expect(place(text, { selection: [after, after + 1], cellsSelected: true })).toEqual(own)
    expect(place(text, { selection: [after, after + 1], others: [{ start: 1, end: 3 }] })).toEqual(own)
  })

  it('落在表格里、选中的是几个单元格：不插；没有光标：不插，说法不同', () => {
    const text = `前\r${TABLE}后\r\n`
    const cell = text.indexOf('格')
    expect(place(text, { selection: [cell, cell] })).toBe('in-table')
    expect(place(text, { selection: [cell, cell + 1] })).toBe('in-table')
    expect(place(text, { insertPosition: cell + 2, selection: [0, 0] })).toBe('in-table')
    // 从表格外面选进单元格：末尾在表格里
    expect(place(text, { selection: [0, cell + 1] })).toBe('in-table')
    expect(place(text, { cellsSelected: true })).toBe('in-table')
    expect(place(text, {})).toBe('no-place')
    expect(place('', {})).toBe('no-place')
  })

  it('在不在表格里只看偏移：表格前后都不算', () => {
    const text = `前\r${TABLE}后\r\n`
    expect(docImagePlaceInTable(text, { at: 2 })).toBe(false)
    expect(docImagePlaceInTable(text, { at: text.indexOf('格') })).toBe(true)
    expect(docImagePlaceInTable(text, { at: text.indexOf('后') })).toBe(false)
  })
})

/** 一份只有文字的正文：edit 按真实的写法拼出变更，正文与监听的一方都收到它 */
function documentOf(initial: string, selected: readonly DocImageSelection[]) {
  let text = initial
  let selections = selected
  const listeners = new Set<(actions: unknown) => void>()
  return {
    tracking: {
      dataStream: (): string | undefined => text,
      selections: () => selections,
      onEdit: (listener: (actions: unknown) => void) => {
        listeners.add(listener)
        return () => {
          listeners.delete(listener)
        }
      },
    },
    listeners,
    select: (start: number, end = start) => {
      selections = [{ start, end }]
    },
    edit(at: number, removed: number, added: string): void {
      const textX: TextXAction[] = [
        ...(at > 0 ? [{ t: TextXActionType.RETAIN, len: at } as const] : []),
        ...(added === '' ? [] : [{ t: TextXActionType.INSERT, len: added.length, body: { dataStream: added } } as const]),
        ...(removed > 0 ? [{ t: TextXActionType.DELETE, len: removed } as const] : []),
      ]
      text = text.slice(0, at) + added + text.slice(at + removed)
      const actions = JSONX.getInstance().editOp(textX, ['body'])
      for (const listener of [...listeners])
        listener(actions)
    },
  }
}

const CARET: DocImagePlace = { at: 2, replaced: 0, ownParagraph: false }

describe('上传期间跟着正文走', () => {
  it('没有改动：还在原处，光标也还在时跟到图片后面', () => {
    const doc = documentOf('甲乙丙\r\n', [{ start: 2, end: 2 }])
    const tracker = trackDocImagePlace(CARET, doc.tracking)
    expect(tracker.spot()).toEqual({ ...CARET, follow: true })
    doc.select(0)
    expect(tracker.spot(), '光标移到别处').toEqual({ ...CARET, follow: false })
  })

  it('前面增删文字：跟着挪；后面的改动不影响', () => {
    const doc = documentOf('甲乙丙丁\r\n', [{ start: 2, end: 2 }])
    const tracker = trackDocImagePlace(CARET, doc.tracking)
    doc.edit(0, 0, '开头')
    doc.select(4)
    expect(tracker.spot()).toMatchObject({ at: 4 })
    doc.edit(5, 1, '后面')
    expect(tracker.spot()).toMatchObject({ at: 4 })
    doc.edit(1, 1, '')
    expect(tracker.spot()).toMatchObject({ at: 3 })
  })

  it('正好在插入位置接着打的字排在图片后面', () => {
    const doc = documentOf('甲乙丙\r\n', [{ start: 2, end: 2 }])
    const tracker = trackDocImagePlace(CARET, doc.tracking)
    doc.edit(2, 0, '新')
    doc.select(3)
    doc.edit(3, 0, '字')
    doc.select(4)
    expect(tracker.spot()).toEqual({ ...CARET, follow: false })
  })

  it('光标移走之后正好又停在开始时的偏移上：不是原来的地方，不跟', () => {
    // “说明：”末尾开始，之后到行首打“图一。”，光标也在 3；插入的位置已经到了 6
    const doc = documentOf('说明：\r\n', [{ start: 3, end: 3 }])
    const tracker = trackDocImagePlace({ at: 3, replaced: 0, ownParagraph: false }, doc.tracking)
    doc.edit(0, 0, '图一。')
    doc.select(3)
    expect(tracker.spot()).toEqual({ at: 6, replaced: 0, ownParagraph: false, follow: false })
  })

  it('别处的修改没有动光标，只是推着它一起走：照样跟到图片后面', () => {
    const doc = documentOf('甲乙丙\r\n', [{ start: 2, end: 2 }])
    const tracker = trackDocImagePlace(CARET, doc.tracking)
    doc.edit(0, 0, '开头')
    doc.select(4)
    expect(tracker.spot()).toEqual({ at: 4, replaced: 0, ownParagraph: false, follow: true })
  })

  it('所在的一段被删掉：落在删掉的地方', () => {
    const doc = documentOf('甲\r乙丙\r丁\r\n', [{ start: 3, end: 3 }])
    const tracker = trackDocImagePlace({ at: 3, replaced: 0, ownParagraph: false }, doc.tracking)
    doc.edit(2, 3, '')
    expect(tracker.spot()).toMatchObject({ at: 2 })
  })

  it('要换掉的文字：选区与文字都没变才换；变过就插在它后面', () => {
    const PLACE: DocImagePlace = { at: 1, replaced: 2, ownParagraph: false }
    const untouched = documentOf('甲乙丙丁\r\n', [{ start: 1, end: 3 }])
    expect(trackDocImagePlace(PLACE, untouched.tracking).spot()).toEqual({ ...PLACE, follow: true })

    const moved = documentOf('甲乙丙丁\r\n', [{ start: 1, end: 3 }])
    const one = trackDocImagePlace(PLACE, moved.tracking)
    moved.select(0)
    expect(one.spot(), '选区变了').toEqual({ at: 3, replaced: 0, ownParagraph: false, follow: false })

    // 前面删了一个字，再选中正好在同样两个偏移之间的另外两个字
    const other = documentOf('甲乙丙丁戊\r\n', [{ start: 1, end: 3 }])
    const shifted = trackDocImagePlace(PLACE, other.tracking)
    other.edit(0, 1, '')
    other.select(1, 3)
    expect(shifted.spot(), '选的不是原来那两个字').toEqual({ at: 2, replaced: 0, ownParagraph: false, follow: false })

    // 选区没有跟着动，里面的字变了（例如别处的查找替换）
    const changed = documentOf('甲乙丙丁\r\n', [{ start: 1, end: 3 }])
    const two = trackDocImagePlace(PLACE, changed.tracking)
    changed.edit(1, 1, '换')
    expect(two.spot(), '文字变了').toMatchObject({ at: 3, replaced: 0 })

    // 要换掉的文字整个没了：插在它原来的地方
    const removed = documentOf('甲乙丙丁\r\n', [{ start: 1, end: 3 }])
    const three = trackDocImagePlace(PLACE, removed.tracking)
    removed.edit(1, 2, '')
    removed.select(1)
    expect(three.spot()).toMatchObject({ at: 1, replaced: 0 })
  })

  it('盖住插入位置的一截换掉、删掉之后又撤销（没贴成退回去的也一样）：正文变回来了，位置也回到原来的地方', () => {
    const doc = documentOf('甲乙丙丁\r\n', [{ start: 2, end: 2 }])
    const tracker = trackDocImagePlace(CARET, doc.tracking)
    doc.edit(0, 3, '换')
    expect(tracker.spot()).toMatchObject({ at: 1 })
    doc.edit(0, 1, '甲乙丙')
    expect(doc.tracking.dataStream(), '前提：正文变回来了').toBe('甲乙丙丁\r\n')
    expect(tracker.spot()).toEqual({ ...CARET, follow: true })
    // 删掉之后又接着改，再一步步撤销
    doc.edit(5, 0, '尾')
    doc.edit(1, 2, '')
    doc.edit(1, 0, '新')
    expect(tracker.spot().at, '说不清了：落在删掉的地方').toBeLessThanOrEqual(2)
    doc.edit(1, 1, '')
    doc.edit(1, 0, '乙丙')
    expect(tracker.spot()).toMatchObject({ at: 2 })
  })

  it('要换掉的文字被删掉、又撤销回来：照样换掉它', () => {
    const PLACE: DocImagePlace = { at: 1, replaced: 2, ownParagraph: false }
    const doc = documentOf('甲乙丙丁\r\n', [{ start: 1, end: 3 }])
    const tracker = trackDocImagePlace(PLACE, doc.tracking)
    doc.edit(0, 4, '')
    doc.edit(0, 0, '甲乙丙丁')
    expect(tracker.spot()).toEqual({ ...PLACE, follow: true })
  })

  it('单独成段：所在的还是一段的开头才单独成段；与前一段合并了就插在合并之后的地方', () => {
    const doc = documentOf('甲\r乙\r\n', [])
    const tracker = trackDocImagePlace({ at: 2, replaced: 0, ownParagraph: true }, doc.tracking)
    expect(tracker.spot()).toMatchObject({ at: 2, ownParagraph: true })
    doc.edit(1, 1, '')
    expect(tracker.spot()).toMatchObject({ at: 1, ownParagraph: false })
  })

  it('一批里的下一张接着前一张；光标没跟过来的，之后的也不跟，跟过来之后又移走的不再跟', () => {
    const doc = documentOf('甲乙\r\n', [{ start: 2, end: 2 }])
    const tracker = trackDocImagePlace(CARET, doc.tracking)
    doc.edit(2, 0, '\b')
    tracker.inserted(3, true)
    doc.select(3)
    expect(tracker.spot()).toEqual({ at: 3, replaced: 0, ownParagraph: false, follow: true })
    doc.edit(3, 0, '\b')
    tracker.inserted(4, true)
    doc.select(0)
    expect(tracker.spot()).toEqual({ at: 4, replaced: 0, ownParagraph: false, follow: false })
    doc.edit(4, 0, '\b')
    tracker.inserted(5, false)
    doc.select(5)
    expect(tracker.spot(), '没跟的一张之后，即使光标正好在那里也不跟').toEqual({ at: 5, replaced: 0, ownParagraph: false, follow: false })
  })

  it('停下之后不再听正文的变更', () => {
    const doc = documentOf('甲乙\r\n', [{ start: 2, end: 2 }])
    const tracker = trackDocImagePlace(CARET, doc.tracking)
    tracker.stop()
    expect(doc.listeners.size).toBe(0)
  })
})
