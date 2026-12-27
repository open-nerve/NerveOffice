// 文字文档页面自检落笔的地方与预期的值（doc-selftest-edits.ts，M6-P2 S10 spec §3.5）：按文字找落笔的地方（只出现一次才算）、
// 按键的子集核对写进文档的值、五项格式各走一种入口、插入之后的正文；M6-P3 S7 的 doc-slash 做完之后的正文与“标题1”那一段；
// M6-P4 S8 的 doc-paste 做完之后的正文与粘贴的格式。
// 与样本的一致性（只出现一次、互不重叠）在 E2E 的 support/doc-samples.test.ts 里核对（样本在那里）
import { DOC_TABLE_TOKENS } from '@nerve-office/contracts'
import { describe, expect, it } from 'vitest'
import { DOC_COMPOSITION, DOC_ENTER_EXIT_TYPING, DOC_FORMAT_EDITS, DOC_PASTE, DOC_SLASH, DOC_TABLE_FIRST_CELL, DOC_TABLE_MARKS, docFormatProblem, docFormatProblems, docPasteFormatProblems, docPasteProblems, docPasteStream, docSlashProblems, docSlashStream, docTableStream, docTextTable, insertedAt, insertedBefore, paragraphEndOf, sameValue, streamDifference, uniqueOffset } from './doc-selftest-edits.ts'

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

describe('正文上的小工具', () => {
  it('insertedAt：把文字插在偏移 at 处；at 不在正文里时抛错', () => {
    expect(insertedAt('甲乙\r\n', 1, '/')).toBe('甲/乙\r\n')
    expect(insertedAt('甲乙\r\n', 0, '你')).toBe('你甲乙\r\n')
    expect(() => insertedAt('甲乙\r\n', 5, '/')).toThrow(/5/)
    expect(() => insertedAt('甲乙\r\n', -1, '/')).toThrow(/-1/)
  })

  it('paragraphEndOf：锚点（只出现一次）所在那一段的段落结尾 \\r 的下标；锚点没有、不止一处时抛错', () => {
    expect(paragraphEndOf('甲乙丙\r丁戊\r\n', '乙')).toBe(3)
    expect(paragraphEndOf('甲乙丙\r丁戊\r\n', '丁戊')).toBe(6)
    expect(() => paragraphEndOf('甲乙\r\n', '丙')).toThrow(/丙/)
    expect(() => paragraphEndOf('甲甲\r\n', '甲')).toThrow(/甲/)
  })

  it('streamDifference：说明第一处不同的偏移与那里的几个字（控制字符按 JSON 的转义写出）与两者的长度', () => {
    expect(streamDifference('甲乙\r/\r\n', '甲乙\r\r\n')).toBe('偏移 3 起是 "/\\r\\n"，应当是 "\\r\\n"（长度 6，应当是 5）')
    expect(streamDifference('甲\u001A\r\n', '甲\r\n')).toBe('偏移 1 起是 "\\u001a\\r\\n"，应当是 "\\r\\n"（长度 4，应当是 3）')
  })
})

describe('doc-slash（M6-P3 S7，P3 设计 §3.9）', () => {
  /** 含全部锚点的一份小正文：以“检查换行。”结尾的一段、居中段落、右对齐段落、五级标题与最后的空段落 */
  const SMALL = '正文检查换行。\r居中段落\r右对齐段落\r五级标题\r\r\n'

  it('表格的标记与契约的 DOC_TABLE_TOKENS 相同（这个文件不引用模块，另外写出）；第一格的文字从表格起点往后第 3 个字开始', () => {
    expect(DOC_TABLE_MARKS).toEqual(DOC_TABLE_TOKENS)
    expect(DOC_TABLE_FIRST_CELL).toBe(DOC_TABLE_MARKS.tableStart.length + DOC_TABLE_MARKS.rowStart.length + DOC_TABLE_MARKS.cellStart.length)
  })

  it('表格的 dataStream：每格是这一格的文字、段落结尾与节的结尾（SDK 新建的空表格），按行；第一格的文字可以给', () => {
    expect(docTableStream(1, 2)).toBe('\u001A\u001B\u001C\r\n\u001D\u001C\r\n\u001D\u000E\u000F')
    expect(docTableStream(2, 1, '/')).toBe('\u001A\u001B\u001C/\r\n\u001D\u000E\u001B\u001C\r\n\u001D\u000E\u000F')
    expect(docTableStream(3, 5, '/').charAt(DOC_TABLE_FIRST_CELL)).toBe('/')
  })

  it('落笔的地方：两条路各接着打几个小写字母；插入表格在 keydown 那一路留下的那一段之后；“标题1”与“插入表格”是菜单里的项', () => {
    expect(DOC_SLASH.keydown.typed).toMatch(/^[a-z]+$/)
    expect(DOC_SLASH.beforeinput.typed).toMatch(/^[a-z]+$/)
    expect(DOC_SLASH.table.anchor).toBe(`/${DOC_SLASH.keydown.typed}`)
    expect([DOC_SLASH.heading.label, DOC_SLASH.heading.namedStyleType]).toEqual(['标题1', 4])
    expect([DOC_SLASH.table.label, DOC_SLASH.table.rows, DOC_SLASH.table.cols]).toEqual(['插入表格', 3, 5])
  })

  it('做完之后的正文：两条路各新起一段（`/` 加接着打的字），Esc 那一段留下 `/`，“标题1”那一段不变（`/` 删去），表格插在 keydown 那一段之后、第一格是 `/`，非空段落里插了一个 `/`', () => {
    expect(docSlashStream(SMALL)).toBe(`正文检查换行。\r/usr\r${docTableStream(3, 5, '/')}\r\r居中/段落\r/tmp\r右对齐段落\r/\r五级标题\r\r\n`)
  })

  it('锚点没有或不止一处时抛错（计划写错了）', () => {
    expect(() => docSlashStream('正文\r\n')).toThrow(/检查换行。/)
    expect(() => docSlashStream(SMALL.replace('居中段落', '居中段落居中段落'))).toThrow(/居中段落/)
  })

  it('docSlashProblems：正文对、“五级标题”之后的空段落是标题 1 时没有问题', () => {
    const dataStream = docSlashStream(SMALL)
    const heading = dataStream.indexOf('五级标题') + '五级标题'.length + 1
    expect(dataStream.charAt(heading)).toBe('\r')
    const paragraphs = [{ startIndex: heading - 1 }, { startIndex: heading, paragraphStyle: { namedStyleType: 4, spaceAbove: { v: 20 } } }]
    expect(docSlashProblems({ dataStream, paragraphs }, SMALL)).toEqual([])
  })

  it('docSlashProblems：正文不对时说明第一处不同；那一段不是标题 1 时说明它的样式', () => {
    const dataStream = docSlashStream(SMALL)
    const heading = dataStream.indexOf('五级标题') + '五级标题'.length + 1
    const titled = [{ startIndex: heading, paragraphStyle: { namedStyleType: 4 } }]
    // `/` 没有删去（“标题1”那一段还有 `/`）
    const leftover = insertedAt(dataStream, heading, '/')
    expect(docSlashProblems({ dataStream: leftover, paragraphs: [{ startIndex: heading + 1, paragraphStyle: { namedStyleType: 4 } }] }, SMALL)).toEqual([`正文不是 doc-slash 做完的样子：${streamDifference(leftover, dataStream)}`])
    expect(docSlashProblems({ dataStream, paragraphs: [{ startIndex: heading }] }, SMALL)).toEqual(['“五级标题”之后的空段落的样式是 {}，应当是标题 1（namedStyleType 4）'])
    expect(docSlashProblems({ dataStream, paragraphs: [{ startIndex: heading, paragraphStyle: { namedStyleType: 5 } }] }, SMALL)).toEqual(['“五级标题”之后的空段落的样式是 {"namedStyleType":5}，应当是标题 1（namedStyleType 4）'])
    expect(docSlashProblems({ dataStream, paragraphs: titled }, SMALL)).toEqual([])
    // 正文里没有“五级标题”：两条都说
    expect(docSlashProblems({ dataStream: '正文\r\n', paragraphs: [] }, SMALL)).toEqual([`正文不是 doc-slash 做完的样子：${streamDifference('正文\r\n', dataStream)}`, '正文里没有“五级标题”'])
  })
})

describe('doc-paste（M6-P4 S8，P4 设计 §3.9）', () => {
  /** 含全部锚点的一份小正文 */
  const SMALL = '正文检查换行。\r居中段落\r五级标题\r\r\n'
  const { web, own } = DOC_PASTE

  /** 做完之后的正文：标题、列表、两处的粗体与链接都在 */
  function pasted(dataStream = docPasteStream(SMALL)) {
    const end = (text: string): number => dataStream.indexOf(`${text}\r`) + text.length
    const places = [dataStream.indexOf(own.text), dataStream.lastIndexOf(own.text)]
    return {
      dataStream,
      paragraphs: [{ startIndex: end(web.heading), paragraphStyle: { namedStyleType: 5 } }, ...web.items.map(item => ({ startIndex: end(item), bullet: { listType: 'BULLET_LIST' } })), { startIndex: end('只要文字') }],
      textRuns: places.map(at => ({ st: at + 2, ed: at + 4, ts: { bl: 1 } })),
      customRanges: places.map(at => ({ startIndex: at + 6, endIndex: at + 7, properties: { url: own.url } })),
    }
  }

  it('做完之后的正文：仅保留文本的两段在第一个锚点之后新起的一段，网页内容在第二个之后，复制的一段在最后的空段落里', () => {
    const table = docTextTable([['甲', '乙'], ['丙', '丁']])
    expect(docPasteStream(SMALL)).toBe(`正文检查换行。\r只要文字\r粗与斜\r居中段落\r粘贴的标题\r正文加粗，见说明。\r一项\r两项\r${table}配图\r\r五级标题\r正文加粗，见说明。\r\n`)
    expect(() => docPasteStream('正文\r\n')).toThrow(/检查换行。/)
  })

  it('粘贴的内容带着一张外站的图片，正文里没有它；复制的是网页内容里带粗体与链接的一段', () => {
    expect(web.html).toContain(`src="https://${web.thirdParty}/`)
    expect(docPasteStream(SMALL)).not.toContain(web.thirdParty)
    expect(web.html).toContain(`<b>${own.bold}</b>`)
    expect(web.html).toContain(`<a href="${own.url}">${own.link}</a>`)
  })

  it('正文与格式都对时没有问题', () => {
    expect(docPasteProblems(pasted(), SMALL)).toEqual([])
  })

  it('哪里不对就说哪里：正文、标题、项目符号、粗体、链接，仅保留文本却带着标题，少了一处', () => {
    const body = pasted()
    expect(docPasteProblems({ ...body, dataStream: `${body.dataStream}多` }, SMALL)).toEqual([`正文不是 doc-paste 做完的样子：${streamDifference(`${body.dataStream}多`, body.dataStream)}`])
    expect(docPasteProblems({ ...body, paragraphs: [] }, SMALL)).toEqual([
      '“粘贴的标题”的样式是 namedStyleType undefined，应当是标题 2（5）',
      '“一项”的编号是 undefined，应当是项目符号',
      '“两项”的编号是 undefined，应当是项目符号',
    ])
    expect(docPasteProblems({ ...body, textRuns: body.textRuns.slice(1) }, SMALL)).toEqual(['第 1 处“正文加粗，见说明。”里的“加粗”不是粗体'])
    expect(docPasteProblems({ ...body, customRanges: body.customRanges.slice(0, 1) }, SMALL)).toEqual([`第 2 处“正文加粗，见说明。”里“说明”的链接是 undefined，应当是 ${own.url}`])
    const styled = body.paragraphs.map(paragraph => 'bullet' in paragraph || 'paragraphStyle' in paragraph ? paragraph : { ...paragraph, paragraphStyle: { namedStyleType: 6 } })
    expect(docPasteProblems({ ...body, paragraphs: styled }, SMALL)).toEqual(['“仅保留文本”的“只要文字”带着标题的样式 6'])
    expect(docPasteFormatProblems(body, 1)).toEqual(['“正文加粗，见说明。”有 2 处，应当是 1 处'])
  })
})
