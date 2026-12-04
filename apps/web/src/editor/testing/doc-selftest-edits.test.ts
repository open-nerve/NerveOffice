// 文字文档页面自检落笔的地方与预期的值（doc-selftest-edits.ts，M6-P2 S10 spec §3.5）：按文字找落笔的地方（只出现一次才算）、
// 按键的子集核对写进文档的值、五项格式各走一种入口、插入之后的正文。与样本的一致性（只出现一次、互不重叠）在 E2E 的
// support/doc-samples.test.ts 里核对（样本在那里）
import { describe, expect, it } from 'vitest'
import { DOC_COMPOSITION, DOC_ENTER_EXIT_TYPING, DOC_FORMAT_EDITS, docFormatProblem, docFormatProblems, insertedBefore, sameValue, uniqueOffset } from './doc-selftest-edits.ts'

/** 一份小正文：两段（“甲乙丙丁”“戊己庚辛”），段落结尾的 \r 在下标 4、9 */
function body(overrides: { textRuns?: { st: number, ed: number, ts?: Record<string, unknown> }[], paragraphs?: { startIndex: number, paragraphStyle?: Record<string, unknown>, bullet?: { listType: string } }[] } = {}) {
  return {
    dataStream: '甲乙丙丁\r戊己庚辛\r\n',
    textRuns: overrides.textRuns ?? [],
    paragraphs: overrides.paragraphs ?? [{ startIndex: 4 }, { startIndex: 9 }],
  }
}

/** 落在小正文上的一项（其余字段照五项里的第一项） */
function editOn(target: string, select: { from: number, to: number }, expected: (typeof DOC_FORMAT_EDITS)[number]['expected']): (typeof DOC_FORMAT_EDITS)[number] {
  const [first] = DOC_FORMAT_EDITS
  if (first === undefined)
    throw new Error('五项格式是空的')
  return { ...first, target, select, expected }
}

describe('按文字找落笔的地方', () => {
  it('只出现一次时交回起点；没有、不止一次都交回 undefined（不知道改的是哪一处）', () => {
    expect(uniqueOffset('甲乙丙丁\r戊己\r\n', '丙丁')).toBe(2)
    expect(uniqueOffset('甲乙丙丁\r戊己\r\n', '庚')).toBeUndefined()
    expect(uniqueOffset('甲乙甲乙\r\n', '甲乙')).toBeUndefined()
    // 重叠的两次也算不止一次
    expect(uniqueOffset('啊啊啊\r\n', '啊啊')).toBeUndefined()
  })
})

describe('按键的子集核对写进文档的值', () => {
  it('预期的键都在、值相同（嵌套的对象也按子集），实际多出的键不管', () => {
    expect(sameValue({ bl: 1, it: 1 }, { bl: 1 })).toBe(true)
    expect(sameValue({ indentStart: { v: 24 }, namedStyleType: 3 }, { indentStart: { v: 24 } })).toBe(true)
    expect(sameValue({ bl: 0 }, { bl: 1 })).toBe(false)
    expect(sameValue({}, { bl: 1 })).toBe(false)
    expect(sameValue({ indentStart: { v: 12 } }, { indentStart: { v: 24 } })).toBe(false)
    expect(sameValue({ indentStart: 24 }, { indentStart: { v: 24 } })).toBe(false)
    expect(sameValue(undefined, { bl: 1 })).toBe(false)
    expect(sameValue(null, { bl: 1 })).toBe(false)
  })

  it('数组逐项、长度相同；基本值严格相等', () => {
    expect(sameValue([1, { a: 1, b: 2 }], [1, { a: 1 }])).toBe(true)
    expect(sameValue([1], [1, 2])).toBe(false)
    expect(sameValue({ a: [1] }, { a: 1 })).toBe(false)
    expect(sameValue('1', 1)).toBe(false)
    expect(sameValue(Number.NaN, Number.NaN)).toBe(true)
  })
})

describe('一项格式写进文档的值', () => {
  it('文字的样式：选中范围里每个字的样式都含预期的键；范围外的字不看', () => {
    const edit = editOn('乙丙丁', { from: 0, to: 2 }, { text: { bl: 1 } })
    expect(docFormatProblem(body({ textRuns: [{ st: 1, ed: 3, ts: { bl: 1, fs: 12 } }] }), edit)).toBeUndefined()
    // 第二个字没有加粗
    expect(docFormatProblem(body({ textRuns: [{ st: 1, ed: 2, ts: { bl: 1 } }] }), edit)).toMatch(/第 2 个字/)
    // 一个字也没有样式
    expect(docFormatProblem(body(), edit)).toMatch(/第 1 个字/)
  })

  it('段落的样式：落笔的文字所在的那一段（第二段）含预期的键', () => {
    const edit = editOn('己庚', { from: 1, to: 1 }, { paragraph: { indentStart: { v: 24 } } })
    expect(docFormatProblem(body({ paragraphs: [{ startIndex: 4 }, { startIndex: 9, paragraphStyle: { indentStart: { v: 24 }, namedStyleType: 3 } }] }), edit)).toBeUndefined()
    // 改到了第一段
    expect(docFormatProblem(body({ paragraphs: [{ startIndex: 4, paragraphStyle: { indentStart: { v: 24 } } }, { startIndex: 9 }] }), edit)).toMatch(/段落的样式/)
  })

  it('列表：落笔的文字所在的那一段是这种列表的列表项', () => {
    const edit = editOn('甲乙', { from: 1, to: 1 }, { list: 'ORDER_LIST' })
    expect(docFormatProblem(body({ paragraphs: [{ startIndex: 4, bullet: { listType: 'ORDER_LIST' } }, { startIndex: 9 }] }), edit)).toBeUndefined()
    expect(docFormatProblem(body({ paragraphs: [{ startIndex: 4, bullet: { listType: 'BULLET_LIST' } }, { startIndex: 9 }] }), edit)).toMatch(/BULLET_LIST/)
    expect(docFormatProblem(body(), edit)).toMatch(/不是列表项/)
  })

  it('落笔的文字不在正文里、或者不止一处：说明找不到', () => {
    expect(docFormatProblem(body(), editOn('壬癸', { from: 0, to: 1 }, { text: { bl: 1 } }))).toMatch(/正文里没有/)
    const twice = { ...body(), dataStream: '甲乙甲乙\r戊己庚辛\r\n' }
    expect(docFormatProblem(twice, editOn('甲乙', { from: 0, to: 1 }, { text: { bl: 1 } }))).toMatch(/不止一处/)
  })
})

describe('五项格式（spec §3.2）', () => {
  it('依次是加粗、斜体、标题 1、有序列表、左缩进：每种入口各一项，左缩进最后（之后关掉侧栏）', () => {
    expect(DOC_FORMAT_EDITS.map(edit => edit.id)).toEqual(['bold', 'italic', 'heading', 'list', 'indent'])
    expect(DOC_FORMAT_EDITS.map(edit => edit.entry.kind)).toEqual(['ribbon-button', 'shortcut', 'ribbon-dropdown', 'ribbon-split-button', 'paragraph-setting'])
    expect(DOC_FORMAT_EDITS.map(edit => edit.undoRedo)).toEqual(['ribbon', 'ribbon', 'shortcut', 'shortcut', 'ribbon'])
  })

  it('入口与等的命令：功能区的按钮、分体按钮与下拉按命令 id 找，就是等的那一条；斜体是 Ctrl/Cmd+I；左缩进填侧栏的“左边距(px)”', () => {
    for (const edit of DOC_FORMAT_EDITS) {
      if ('item' in edit.entry)
        expect(edit.entry.item, edit.name).toBe(edit.command)
    }
    expect(DOC_FORMAT_EDITS[1]?.entry).toEqual({ kind: 'shortcut', key: 'i', code: 'KeyI', keyCode: 73 })
    expect(DOC_FORMAT_EDITS[1]?.command).toBe('doc.command.set-inline-format-italic')
    expect(DOC_FORMAT_EDITS[4]?.entry).toEqual({ kind: 'paragraph-setting', field: '左边距(px)', value: '24' })
    expect(DOC_FORMAT_EDITS[4]?.command).toBe('doc-paragraph-setting.command')
  })

  it('文字的两项选中落笔文字里的一段，段落的三项只放光标（段落的格式改光标所在的段落）；选的范围在落笔的文字里', () => {
    for (const edit of DOC_FORMAT_EDITS) {
      const { from, to } = edit.select
      expect(from, edit.name).toBeGreaterThanOrEqual(0)
      expect(to, edit.name).toBeLessThanOrEqual(edit.target.length)
      if ('text' in edit.expected)
        expect(to, edit.name).toBeGreaterThan(from)
      else
        expect(to, edit.name).toBe(from)
      expect(edit.target, edit.name).not.toMatch(/[\r\n]/)
    }
  })

  it('五项写进的都改了样本里原来没有的值：在一份全无格式的正文上，五项都不成立', () => {
    const plain = { dataStream: `${DOC_FORMAT_EDITS.map(edit => edit.target).join('\r')}\r\n`, textRuns: [], paragraphs: DOC_FORMAT_EDITS.map((_, index, all) => ({ startIndex: all.slice(0, index + 1).reduce((sum, edit) => sum + edit.target.length + 1, 0) - 1 })) }
    expect(docFormatProblems(plain)).toHaveLength(DOC_FORMAT_EDITS.length)
    expect(docFormatProblems(plain)[0]).toMatch(/^加粗：/)
  })
})

describe('插入之后的正文', () => {
  it('把文字插在只出现一次的那段文字之前', () => {
    expect(insertedBefore('甲乙\r丙丁\r\n', '丙丁', '你好')).toBe('甲乙\r你好丙丁\r\n')
  })

  it('那段文字没有或不止一处时抛错（计划写错了）', () => {
    expect(() => insertedBefore('甲乙\r\n', '丙', '你好')).toThrow(/丙/)
    expect(() => insertedBefore('甲甲\r\n', '甲', '你好')).toThrow(/甲/)
  })

  it('进入退出编辑的打字与组字：插在不同的段落里，提交的字不是拼音', () => {
    expect(DOC_ENTER_EXIT_TYPING.before).not.toBe(DOC_COMPOSITION.before)
    expect(DOC_COMPOSITION.steps).toEqual(['n', 'ni', 'ni h', 'ni ha', 'ni hao'])
    expect(DOC_COMPOSITION.commit).toBe('你好')
    expect(DOC_COMPOSITION.commit).not.toMatch(/[a-z]/)
  })
})
