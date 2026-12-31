// US-M6-11 粘贴，US-M6-04、05、06 的粘贴部分（M6-P4 S6 spec §9）：
// - 网页、Word、WPS 的内容（样本按真实剪贴板的结构编，与单元测试同一份）：标题、编号、表格、链接与常用格式保留，外站的图片去掉并说明，
//   一个发往第三方的请求也没有；一步撤销；保存之后重开一致。转换的每条规则在单元测试里，这里看它真的写进文档、画得出来、存得下；
// - 单元格里：表格换成文字，图片去掉，各说明一次；整张表格贴进正文时，它的单元格里同样不放图片；
// - 本平台复制的：带链接、图片的段落，表格里的几格，表格编辑器里的几格，整张表格贴在一段的中间，链接的中间；数据不齐全的片段；
// - 夹带 data: 图片的先上传；纯文本里的几行网址各是各的（UR-015）；“粘贴选项”的三种方式；
// - SDK 写到一半出错：正文退回粘贴之前；换一种粘贴方式时出错，先前贴的还在。
// 用到探针与测试构建：标签 @test-build
import type { Page } from '@playwright/test'
import type { TestUser } from '../../support/database.ts'
import { DOC_TABLE_TOKENS } from '@nerve-office/contracts'
import { inertHandlerReports } from '../../support/csp-violations.ts'
import { createUser, grantDocument } from '../../support/database.ts'
import { cellAt, clickAt, inserted, openDoc, QUIET_MS, stream, wait } from '../../support/doc-editing.ts'
import { bodyOf, expectSavedAndReopened, LINE_INSET, offsetOf, stylesOf } from '../../support/doc-format.ts'
import { docImages, expectImagePainted, imageOperation, watchUploads } from '../../support/doc-images.ts'
import { redoByShortcut, undoByShortcut } from '../../support/doc-ime.ts'
import { docMessages, recordDocMessages } from '../../support/doc-messages.ts'
import { choosePasteMode, copySelected, fragmentHtml, outline, pasteSample, recordClipboard, switchPasteMode } from '../../support/doc-paste.ts'
import { docSnapshot, docTextIn, focusDoc, setDocSelection } from '../../support/doc-probe.ts'
import { pasteIntoDoc } from '../../support/doc-read-only.ts'
import { convergedTemplate } from '../../support/doc-roundtrip.ts'
import { caretPointAt } from '../../support/doc-tables.ts'
import { expect, test } from '../../support/fixtures.ts'
import { pressUniverShortcut } from '../../support/keyboard.ts'
import { startTargetServer } from '../../support/servers.ts'
import { loginThroughApi } from '../../support/session.ts'
import { createSheetThroughApi, EDITOR_TEST_TIMEOUT, openAndEnterEditing, openReader, saveAndWait, selectCell, selectRange, typeInCell } from '../../support/sheet.ts'

// 打开编辑器的用例：整份 spec 放宽时限（support/sheet.ts 里有实测数字与理由）
test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

/** 样本 minimal 只有这一段 */
const FIRST = 'M0 文字文档样本'
const LOST = (count: number): string => `有 ${count} 张图片没有带进来，请在原处复制图片再粘贴，或者用“插入图片”。`
const TABLE_AS_TEXT = '表格里不能再放表格，已换成文字。'
const NO_CELL_IMAGE = '表格里不能放图片，已去掉图片。'
const GRID = '<table><tr><td>一</td><td>二</td></tr><tr><td>三</td><td>四</td></tr></table>'
const UNDONE = '这段内容排不出来，没有粘贴，正文没有变。'
/** 有的网页这样写懒加载的占位图：SDK 自己拆不开，遇到它整段都不粘贴 */
const UNREADABLE_IMAGE = `<img src="data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='600' height='400'></svg>" width="600" height="400">`

interface Link {
  readonly startIndex: number
  readonly endIndex: number
  readonly properties?: { readonly url?: string }
}

/** 正文里的链接：文字与地址，按先后 */
function linksOf(snapshotText: string): string[] {
  const { dataStream, customRanges = [] } = (JSON.parse(snapshotText) as { readonly body: { readonly dataStream: string, readonly customRanges?: readonly Link[] } }).body
  return customRanges.toSorted((a, b) => a.startIndex - b.startIndex).map(({ startIndex, endIndex, properties }) => `${dataStream.slice(startIndex, endIndex + 1)} → ${properties?.url}`)
}

/** 打开只有一段文字的文档，光标放在它下面新的一段里。交回文档 id 与粘贴之前的正文 */
async function openBlank(page: Page, prefix: string, author?: TestUser): Promise<{ readonly documentId: string, readonly base: string, readonly at: number }> {
  const documentId = await openDoc(page, prefix, convergedTemplate('minimal'), author)
  await setDocSelection(page, FIRST, FIRST.length)
  await page.keyboard.press('Enter')
  const base = `${FIRST}\r\r\n`
  await expect.poll(async () => stream(page), { message: '多了一个空段落' }).toBe(base)
  await wait(page, QUIET_MS)
  await recordDocMessages(page)
  return { documentId, base, at: FIRST.length + 1 }
}

/** 一张 60×40 的 PNG，左红右蓝，data: 地址 */
async function inlineImage(page: Page): Promise<string> {
  return page.evaluate(() => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 60, height: 40 })
    const context = canvas.getContext('2d')
    for (const [color, x] of [['rgb(200, 20, 30)', 0], ['rgb(20, 40, 200)', 30]] as const) {
      if (context !== null)
        context.fillStyle = color
      context?.fillRect(x, 0, 30, 40)
    }
    return canvas.toDataURL('image/png')
  })
}

/** 粘贴 html，等它写进正文。交回粘贴之后的快照 */
async function pasteHtml(page: Page, html: string, text = ''): Promise<string> {
  const before = await stream(page)
  await pasteIntoDoc(page, { html, text })
  await expect.poll(async () => stream(page), { message: '粘贴进来了' }).not.toBe(before)
  return docSnapshot(page)
}

/** 一步撤销回到 before，一步重做回到 after */
async function expectOneStep(page: Page, before: string, after: string): Promise<void> {
  await wait(page, QUIET_MS)
  await undoByShortcut(page)
  expect(await stream(page), '一步撤销').toBe(before)
  await redoByShortcut(page)
  expect(await stream(page), '一步重做').toBe(after)
}

test.describe('US-M6-11 从网页、Word、WPS 粘贴（M6-P4 S6）', { tag: '@test-build' }, () => {
  test('US-M6-11 网页文章：标题、编号、引用、表格、代码块、链接与格式都保留，外站的图片去掉并说明；没有一个请求发往第三方；一步撤销；保存重开一致', async ({ page }) => {
    const target = await startTargetServer()
    try {
      const { documentId, base, at } = await openBlank(page, 'paste-article')
      const html = (await pasteSample('web-article')).replaceAll('https://example.com/', `${target.origin}/`)
      const snapshot = await pasteHtml(page, `${html}<p>配图<img src="${target.origin}/a.png" width="300" height="200"></p>`)
      const body = bodyOf(snapshot)
      expect(outline(body, at)).toEqual([
        'H1 快速开始',
        '本文介绍如何部署团队文档平台，并说明常见问题。源码见 代码仓库，配置项用 config.yaml。',
        'H2 准备工作',
        'ORDER_LIST@0 安装 Node.js 24',
        'ORDER_LIST@0 准备数据库',
        'BULLET_LIST@1 PostgreSQL 17',
        'BULLET_LIST@1 开启 逻辑复制 WAL 归档',
        'ORDER_LIST@0 配置反向代理',
        '注意：生产环境必须开启 HTTPS。',
        '┆|参数',
        '|默认值',
        '┆|端口',
        '|8080',
        '┆|快照上限',
        '|5 MiB',
        '第一行',
        '第二行（同一段里的换行）',
        'H5 六级标题',
        'docker compose up -d',
        '配图',
        '',
      ])
      expect(stylesOf(body, '团队文档平台').every(style => style.bl === 1), '粗体').toBe(true)
      expect(stylesOf(body, '常见问题').every(style => style.it === 1 && style.bl === undefined), '斜体，不是粗体').toBe(true)
      expect(linksOf(snapshot)).toEqual([`代码仓库 → ${target.origin}/repo`])
      await expect.poll(async () => docMessages(page)).toEqual([LOST(1)])
      await expectOneStep(page, base, body.dataStream)
      await expectSavedAndReopened(page, documentId)
      expect(target.requests(), '没有发往第三方的请求').toEqual([])
    }
    finally {
      await target.close()
    }
  })

  test('US-M6-11 从 Word 复制：标题、多级编号、对齐、上下标、高亮、表格与邮箱链接，编号的标记文字不留在正文里；一步撤销；保存重开一致', async ({ page }) => {
    const { documentId, base, at } = await openBlank(page, 'paste-word')
    const snapshot = await pasteHtml(page, await pasteSample('word-win'))
    const body = bodyOf(snapshot)
    expect(outline(body, at)).toEqual([
      'H1 项目周报2026年第39周',
      '本周完成了文字文档的验证：斜体、下划线、删除线、H2O、x2、红色文字、黄色高亮、四号黑体。',
      '居中的段落',
      '右对齐的段落',
      'H2 一、进展',
      'ORDER_LIST@0 完成能力矩阵',
      'ORDER_LIST@0 中文输入法验证',
      'ORDER_LIST_1@1 拼音',
      'BULLET_LIST@0 项目符号：第一条',
      'BULLET_LIST@0 项目符号：第二条',
      'H2 二、数据',
      '┆|事项',
      '|负责人',
      '|状态',
      '┆|能力矩阵',
      '|张三',
      '|已完成',
      '详见完整报告，或联系pm@example.com。',
      '',
    ])
    expect(stylesOf(body, '黄色高亮').map(style => style.bg)).toEqual(Array.from({ length: 4 }, () => ({ rgb: '#ffff00' })))
    expect(linksOf(snapshot)).toEqual(['完整报告 → https://example.com/weekly/39', 'pm@example.com → mailto:pm@example.com'])
    expect(await docMessages(page), '都带进来了，不用说明').toEqual([])
    await expectOneStep(page, base, body.dataStream)
    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-11 从 WPS 复制：编号里的标记文字去掉，表格与格式保留；一步撤销；保存重开一致', async ({ page }) => {
    const { documentId, base, at } = await openBlank(page, 'paste-wps')
    const body = bodyOf(await pasteHtml(page, await pasteSample('wps')))
    expect(outline(body, at)).toEqual(['H1 季度总结', '本季度的重点是交付在线文档平台。', 'ORDER_LIST@0 表格与文字文档', 'ORDER_LIST@0 本地优先保存', '┆|指标', '|数值', '┆|用户数', '|100', '', ''])
    expect(stylesOf(body, '重点').every(style => style.bl === 1 && style.fs === 10.5), '粗体、五号').toBe(true)
    await expectOneStep(page, base, body.dataStream)
    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-11 带脚本、事件与危险链接的网页内容：只留文字，脚本不执行，危险链接去掉；没有一个请求发往第三方', async ({ page, browser, browserName, cspViolations }) => {
    // Chromium 156～158 把解析出来的副本里的事件属性报成页面的违规（csp-violations.ts）：下面按个数核对，别的违规一条也不许有
    cspViolations.expectViolations()
    const target = await startTargetServer()
    try {
      const { at } = await openBlank(page, 'paste-malicious')
      const html = `${(await pasteSample('malicious')).replaceAll(/https?:\/\/[^/"'\s]+\//g, `${target.origin}/`)}<img src="${target.origin}/x.png" onerror="window.__ran = true"><script>window.__ran = true</script><p>结尾<a href="javascript:window.__ran = true">点我</a></p>`
      const snapshot = await pasteHtml(page, html)
      const text = outline(bodyOf(snapshot), at).join('\n')
      expect(text).toContain('结尾点我')
      expect(text).not.toContain('__ran')
      // 本站相对地址是合法的写法（S3）：本平台复制的内容里就有
      expect(linksOf(snapshot).filter(link => !/→ (?:https?:|mailto:|\/(?!\/))/.test(link)), '没有危险的链接').toEqual([])
      await wait(page, QUIET_MS)
      expect(await page.evaluate(() => '__ran' in window), '脚本没有执行').toBe(false)
      expect(cspViolations.list().map(({ directive, blockedUri }) => ({ directive, blockedUri })), '没有把事件属性放进页面').toEqual(inertHandlerReports(html, browserName, browser.version()))
      expect(target.requests(), '没有发往第三方的请求').toEqual([])
    }
    finally {
      await target.close()
    }
  })

  test('US-M6-11 夹带 data: 图片的网页内容：先上传再粘贴，图片画得出来；外站的与读不出数据的不收，说明少了几张；保存重开一致', async ({ page }) => {
    const { documentId, base, at } = await openBlank(page, 'paste-inline')
    const uploads = watchUploads(page)
    const image = await inlineImage(page)
    const snapshot = await pasteHtml(page, `<h2>配图说明</h2><p>左红右蓝<img src="${image}" style="max-width: 100%; height: auto"></p><p>外站<img src="https://third.example/a.png" width="90" height="90"></p><p>占位${UNREADABLE_IMAGE}</p>`)
    expect(outline(bodyOf(snapshot), at)).toEqual(['H2 配图说明', '左红右蓝[图]', '外站', '占位', ''])
    expect(uploads.count()).toBe(1)
    const [placed] = docImages(snapshot)
    expect(placed).toMatchObject({ layoutType: 0, width: 60, height: 40, source: expect.stringMatching(/^\/api\/assets\/[\da-f-]{36}$/) })
    await expectImagePainted(page, placed?.drawingId ?? '')
    await expect(imageOperation(page)).toHaveText('粘贴已完成。已插入 1/1 张图片。')
    await expect.poll(async () => docMessages(page)).toEqual([LOST(2)])
    await expectOneStep(page, base, bodyOf(snapshot).dataStream)
    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-11 整张表格贴进正文：单元格里的图片去掉并说明、不上传，外面的照收；写着 1 像素宽的一列放得下字，表格的底色在每一格里；保存重开一致', async ({ page }) => {
    const { documentId, base, at } = await openBlank(page, 'paste-table')
    const uploads = watchUploads(page)
    const image = await inlineImage(page)
    const snapshot = await pasteHtml(page, `<p>外<img src="${image}"></p><table style="background:#1f4e79;color:#fff"><tr><td style="width:1px;white-space:nowrap">编号一二</td><td style="width:900px">图<img src="${image}"></td></tr><tr style="background:#fff;color:#000"><td>1</td><td>2</td></tr></table>`)
    const body = bodyOf(snapshot)
    expect(outline(body, at)).toEqual(['外[图]', '┆|编号一二', '|图', '┆|1', '|2', ''])
    expect(uploads.count()).toBe(1)
    await expect.poll(async () => docMessages(page)).toEqual([NO_CELL_IMAGE])
    const [table] = Object.values((JSON.parse(snapshot) as { readonly tableSource: Readonly<Record<string, { readonly tableRows: readonly { readonly tableCells: readonly { readonly backgroundColor?: { readonly rgb: string } }[] }[] }>> }).tableSource)
    expect(table?.tableRows.map(row => row.tableCells.map(cell => cell.backgroundColor?.rgb))).toEqual([['#1f4e79', '#1f4e79'], [undefined, undefined]])
    expect(stylesOf(body, '编号').map(style => style.cl), '深色底上的白字').toEqual([{ rgb: '#ffffff' }, { rgb: '#ffffff' }])
    const [first, last] = await Promise.all(['编', '二'].map(async char => caretPointAt(page, offsetOf(body, char))))
    expect(last?.y, '四个字在一行里').toBe(first?.y)
    await expectOneStep(page, base, body.dataStream)
    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-11 只有外站图片：什么也不粘贴，选中的文字还在，说明原因', async ({ page }) => {
    const { base } = await openBlank(page, 'paste-nothing')
    await setDocSelection(page, FIRST, 0, FIRST.length)
    await pasteIntoDoc(page, { html: '<img src="https://third.example/a.png" width="90" height="90">' })
    await expect.poll(async () => docMessages(page)).toEqual([`没有可以粘贴的内容。${LOST(1)}`])
    expect(await stream(page)).toBe(base)
  })
})

test.describe('US-M6-04 粘贴进单元格（M6-P4 S6）', { tag: '@test-build' }, () => {
  test('US-M6-04 单元格里粘贴表格与图片：表格一行一段、格与格之间是制表符，图片去掉，说明；别的格子不变；保存重开一致', async ({ page }) => {
    const documentId = await openDoc(page, 'paste-cell')
    await recordDocMessages(page)
    const base = await stream(page)
    const at = cellAt(base, 0)
    await clickAt(page, at)
    await wait(page, QUIET_MS)
    const source = docImages(await docSnapshot(page))[0]?.source ?? ''
    const snapshot = await pasteHtml(page, `<p>说明<img src="${source}" width="30" height="20"></p><table><tr><td>甲</td><td>乙</td></tr><tr><td>丙</td><td>丁</td></tr></table>`)
    const { dataStream } = bodyOf(snapshot)
    expect(dataStream).toBe(inserted(base, at, '说明\r甲\t乙\r丙\t丁'))
    await expect.poll(async () => docMessages(page)).toEqual([`${TABLE_AS_TEXT}${NO_CELL_IMAGE}`])
    await expectOneStep(page, base, dataStream)
    await expectSavedAndReopened(page, documentId)
  })
})

test('US-M6-04 单元格里粘贴列表：每一项都有编号，一步撤销；后面多出的空段落按一次退格去掉；保存重开一致', { tag: '@test-build' }, async ({ page }) => {
  const { documentId, at } = await openBlank(page, 'paste-cell-list')
  await pasteHtml(page, '<table><tr><td>头</td><td></td></tr></table>')
  const base = await stream(page)
  const cell = base.indexOf(DOC_TABLE_TOKENS.cellStart, base.indexOf('头')) + 1
  await clickAt(page, cell)
  await wait(page, QUIET_MS)
  const after = bodyOf(await pasteHtml(page, '<ul><li>甲</li><li>乙</li></ul>'))
  expect(outline(after, at)).toEqual(['┆|头', '|BULLET_LIST@0 甲', 'BULLET_LIST@0 乙', '', ''])
  await expectOneStep(page, base, after.dataStream)
  await wait(page, QUIET_MS)
  await page.keyboard.press('Backspace')
  await expect.poll(async () => stream(page), { message: '空段落去掉了' }).toBe(inserted(base, cell, '甲\r乙'))
  expect(outline(bodyOf(await docSnapshot(page)), at)).toEqual(['┆|头', '|BULLET_LIST@0 甲', 'BULLET_LIST@0 乙', ''])
  await expectSavedAndReopened(page, documentId)
})

test.describe('US-M6-11 粘贴本平台复制的内容（M6-P4 S6）', { tag: '@test-build' }, () => {
  test('US-M6-11 带链接与图片的几段：复制到文末，链接、图片与格式都在；一步撤销；保存重开一致', async ({ page }) => {
    const documentId = await openDoc(page, 'copy-rich')
    await recordDocMessages(page)
    await recordClipboard(page)
    const before = await docSnapshot(page)
    const { dataStream } = bodyOf(before)
    const links = linksOf(before)
    expect(links.length, '前提：样本里有链接').toBeGreaterThan(0)
    // 从开头到表格之前的一段：标题、格式、链接、编号与嵌入型的图片
    const end = dataStream.lastIndexOf('\r', dataStream.indexOf('\x1A') - 2) + 1
    await focusDoc(page)
    await page.evaluate(end => window.__nerveDocProbe?.document.setSelection(0, end), end)
    const copied = await copySelected(page)
    const last = dataStream.length - 2
    await page.evaluate(at => window.__nerveDocProbe?.document.setSelection(at, at), last)
    await wait(page, QUIET_MS)
    const after = await pasteHtml(page, copied.html, copied.text)
    const body = bodyOf(after)
    expect(body.dataStream.slice(0, last), '原来的不变').toBe(dataStream.slice(0, last))
    expect(outline(body, last, last + end)).toEqual(outline(bodyOf(before), 0, end))
    expect(linksOf(after)).toEqual([...links, ...links])
    expect(await docMessages(page)).toEqual([])
    await expectOneStep(page, dataStream, body.dataStream)
    expect(linksOf(await docSnapshot(page)), '重做之后链接都在').toEqual([...links, ...links])
    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-11 片段里缺了必需的数据（任何网页都能往剪贴板里放一份）：照样贴得进来、画得出来，接着能打字；保存重开一致', async ({ page }) => {
    const documentId = await openDoc(page, 'paste-incomplete')
    await recordDocMessages(page)
    const before = await docSnapshot(page)
    const last = bodyOf(before).dataStream.length - 2
    await page.evaluate(at => window.__nerveDocProbe?.document.setSelection(at, at), last)
    await wait(page, QUIET_MS)
    const { tableStart, rowStart, cellStart, cellEnd, rowEnd, tableEnd } = DOC_TABLE_TOKENS
    const table = `${tableStart}${rowStart}${cellStart}格\r\n${cellEnd}${cellStart}子\r\n${cellEnd}${rowEnd}${tableEnd}`
    // 边框没有认得出的颜色，图片没有位置，行高、列宽没有数字：SDK 排版、绘制时都会去取，取不到就抛错，文档从此打不开
    const paragraphStyle = { borderBottom: { color: { rgb: 'auto' }, width: 1, padding: 5, dashStyle: 1 } }
    const after = await pasteHtml(page, fragmentHtml({
      body: {
        dataStream: `图\b\r甲\r乙\r${table}尾\r`,
        paragraphs: [{ startIndex: 2, paragraphId: 'a' }, { startIndex: 4, paragraphId: 'b', paragraphStyle }, { startIndex: 6, paragraphId: 'c', paragraphStyle }],
        customBlocks: [{ startIndex: 1, blockId: 'image' }],
        tables: [{ startIndex: 7, endIndex: 7 + table.length, tableId: 'table' }],
      },
      drawings: { image: { drawingType: 0, source: docImages(before)[0]?.source, layoutType: 3, docTransform: { size: { width: 40, height: 30 } } } },
      tableSource: { table: { tableId: 'table', align: 3, tableRows: [{ tableCells: [{}, {}], trHeight: { hRule: 1 } }], tableColumns: [{ size: { type: 1 } }, { size: { type: 1 } }] } },
    }))
    expect(outline(bodyOf(after), last)).toEqual(['图[图]', '甲', '乙', '┆|格', '|子', '尾', ''])
    expect(await docMessages(page), '都带进来了').toEqual([])
    const known = new Set(docImages(before).map(({ drawingId }) => drawingId))
    await expectImagePainted(page, docImages(after).find(({ drawingId }) => !known.has(drawingId))?.drawingId ?? '')
    await page.keyboard.type('abc')
    await expect.poll(async () => stream(page), { message: '接着能打字' }).toBe(inserted(bodyOf(after).dataStream, bodyOf(after).dataStream.length - 2, 'abc'))
    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-11 表格里的几格：贴成一张小表格，内容与链接都在原来的格子里；一步撤销；保存重开一致', async ({ page }) => {
    const { documentId, at } = await openBlank(page, 'copy-cells')
    await recordClipboard(page)
    await pasteHtml(page, '<table><tr><td>甲1</td><td>甲2</td><td>甲3</td></tr><tr><td>乙1</td><td><a href="https://example.com/b2">乙2</a></td><td>乙3</td></tr><tr><td>丙1</td><td>丙2</td><td>丙3</td></tr></table>')
    const table = await stream(page)
    // 从“甲2”拖到“乙3”：选中 2 行 2 列
    const cell = async (text: string) => {
      const { x, y } = await caretPointAt(page, table.indexOf(text) + 1)
      return { x, y: y + LINE_INSET }
    }
    const from = await cell('甲2')
    const to = await cell('乙3')
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 5 })
    await page.mouse.move(to.x, to.y, { steps: 5 })
    await page.mouse.up()
    const copied = await copySelected(page)
    expect(copied.text, '前提：复制的是这几格').toContain('甲2')
    expect(copied.text).not.toContain('甲1')
    expect(copied.html, '贴到别的程序里时链接也在原来的字上').toMatch(/<a [^>]*href="https:\/\/example\.com\/b2"[^>]*>(?:<[^>]+>)*乙2</)
    await clickAt(page, (await stream(page)).lastIndexOf('\r'))
    await wait(page, QUIET_MS)
    const start = (await stream(page)).lastIndexOf('\r')
    const after = await pasteHtml(page, copied.html, copied.text)
    // 上面紧挨着原来那张表格：中间留一个空段落（S2）
    expect(outline(bodyOf(after), start)).toEqual(['', '┆|甲2', '|甲3', '┆|乙2', '|乙3', ''])
    expect(linksOf(after)).toEqual(['乙2 → https://example.com/b2', '乙2 → https://example.com/b2'])
    expect(bodyOf(after).dataStream.slice(0, start), '原来的不变').toBe(table.slice(0, start))
    expect(at).toBeLessThan(start)
    await expectOneStep(page, table, bodyOf(after).dataStream)
    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-11 从本平台的表格里复制几格：贴成一张表格，文字与加粗都在；只复制一格时就是它的文字；保存重开一致', async ({ page }) => {
    const author = await createUser('paste-sheet', '作者')
    await loginThroughApi(page, author)
    await openAndEnterEditing(page, await createSheetThroughApi(page), 'steady')
    for (const [cell, text] of [['A1', '事项'], ['B1', '数量'], ['A2', '图片'], ['B2', '3']] as const)
      await typeInCell(page, cell, text)
    await selectRange(page, 'A1', 'B1')
    await pressUniverShortcut(page, 'B')
    await recordClipboard(page)
    await selectRange(page, 'A1', 'B2')
    const cells = await copySelected(page)
    await selectCell(page, 'A2')
    const single = await copySelected(page)
    await saveAndWait(page)

    const { documentId, base, at } = await openBlank(page, 'paste-sheet-doc', author)
    const after = bodyOf(await pasteHtml(page, cells.html, cells.text))
    expect(outline(after, at)).toEqual(['┆|事项', '|数量', '┆|图片', '|3', ''])
    expect(stylesOf(after, '数量').every(style => style.bl === 1), '加粗还在').toBe(true)
    expect(stylesOf(after, '图片').some(style => style.bl === 1), '没有加粗的照旧').toBe(false)
    expect(await docMessages(page), '都带进来了，不用说明').toEqual([])
    await expectOneStep(page, base, after.dataStream)
    await setDocSelection(page, FIRST, FIRST.length)
    expect(outline(bodyOf(await pasteHtml(page, single.html, single.text)))[0]).toBe(`${FIRST}图片`)
    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-11 把表格贴在一段的中间：这一段分成前后两段，表格前后都有段落；一步撤销；保存重开一致', async ({ page }) => {
    const { documentId, base } = await openBlank(page, 'paste-middle')
    await setDocSelection(page, FIRST, 3)
    const after = bodyOf(await pasteHtml(page, '<table><tr><td>甲</td><td>乙</td></tr></table>'))
    expect(outline(after)).toEqual(['M0 ', '┆|甲', '|乙', '文字文档样本', ''])
    await expectOneStep(page, base, after.dataStream)
    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-11 贴在链接的中间：文字进去，存得下；一步撤销；保存重开一致', async ({ page }) => {
    const { documentId, at } = await openBlank(page, 'paste-in-link')
    await pasteHtml(page, '<p><a href="https://example.com/outer">外层链接</a></p>')
    await setDocSelection(page, '外层链接', 2)
    await wait(page, QUIET_MS)
    const before = await stream(page)
    const after = await pasteHtml(page, '<p>甲<a href="https://example.com/inner">乙</a></p>')
    expect(outline(bodyOf(after), at)[0]).toBe('外层甲乙链接')
    expect(linksOf(after).length).toBeGreaterThan(0)
    await expectOneStep(page, before, bodyOf(after).dataStream)
    await expectSavedAndReopened(page, documentId)
  })
})

/** 接下来的一次粘贴，写进去之后排不出来：SDK 在变更执行之后的监听里排版，在同一处抛一次错 */
async function breakNextPaste(page: Page): Promise<void> {
  await page.evaluate(() => {
    const { _commandService: commands } = window.__nerveDocProbe?.univerAPI as unknown as { readonly _commandService: { readonly onCommandExecuted: (listener: (command: { readonly id: string, readonly params?: unknown }) => void) => void } }
    let broken = false
    commands.onCommandExecuted(({ id, params }) => {
      if (broken || id !== 'doc.mutation.rich-text-editing' || (params as { readonly trigger?: string }).trigger !== 'doc.command.inner-paste')
        return
      broken = true
      throw new Error('排不出来')
    })
  })
}

test('US-M6-11 选中一段文字再粘贴表格：选中的都换掉，一个字也不剩（UR-061）；一步撤销；保存重开一致', { tag: '@test-build' }, async ({ page }) => {
  const { documentId, at } = await openBlank(page, 'paste-over')
  const text = '甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳午未申酉'
  await page.keyboard.insertText(`前${text}后`)
  await expect.poll(async () => stream(page)).toContain(text)
  await wait(page, QUIET_MS)
  const before = await stream(page)
  await setDocSelection(page, text, 0, text.length)
  const after = bodyOf(await pasteHtml(page, GRID))
  expect(outline(after, at)).toEqual(['前', '┆|一', '|二', '┆|三', '|四', '后'])
  await expectOneStep(page, before, after.dataStream)
  await expectSavedAndReopened(page, documentId)
})

test('US-M6-11 一行很长、没有空格的字（一段 base64、压缩过的代码）：贴得进来、画得出来，接着能打字（UR-074）；保存重开一致', { tag: '@test-build' }, async ({ page }) => {
  const { documentId, at } = await openBlank(page, 'paste-long-word')
  const word = 'abcdefghij'.repeat(10_000)
  await pasteIntoDoc(page, { text: word })
  await expect.poll(async () => (await stream(page)).slice(at), { message: '贴进来了', timeout: 60_000 }).toBe(`${word}\r\n`)
  await page.keyboard.type('完')
  await expect.poll(async () => (await stream(page)).slice(at), { timeout: 60_000 }).toBe(`${word}完\r\n`)
  const view = { x: 0, y: 0, width: 1280, height: 1400 }
  // 认出语言、词典载好之后，SDK 按断词的规则在行末加连字符，早晚不一定
  expect((await docTextIn(page, view)).replaceAll('-', ''), '画出来的是最后几行').toMatch(/^[a-j]{1000,}完$/)
  await expectSavedAndReopened(page, documentId)
  expect((await docTextIn(page, view)).startsWith(`${FIRST}abcdefghij`), '重开之后画得出来').toBe(true)
})

test('US-M6-11 SDK 写到一半出错（排不出来）：正文退回粘贴之前并说明，重做也带不回来，接着能编辑、能撤销；保存重开一致', { tag: '@test-build' }, async ({ page }) => {
  const { documentId, base, at } = await openBlank(page, 'paste-broken')
  await breakNextPaste(page)
  await pasteIntoDoc(page, { html: '<h2>小标题</h2><p>内容</p>' })
  await expect.poll(async () => docMessages(page)).toEqual([UNDONE])
  expect(await stream(page)).toBe(base)
  await redoByShortcut(page)
  expect(await stream(page), '没有可以重做的').toBe(base)
  await page.keyboard.type('abc')
  await expect.poll(async () => stream(page)).toBe(inserted(base, at, 'abc'))
  await expectOneStep(page, base, inserted(base, at, 'abc'))
  const after = bodyOf(await pasteHtml(page, '<h2>小标题</h2><p>内容</p>'))
  expect(outline(after, at), '再粘贴一次就好了').toEqual(['H2 abc小标题', '内容', ''])
  await expectSavedAndReopened(page, documentId)
})

test('US-M6-11 粘贴选项换过去的那一种排不出来：先前贴的还在，说明；撤销一步回到粘贴之前，重做回来；保存重开一致', { tag: '@test-build' }, async ({ page }) => {
  const { documentId, base } = await openBlank(page, 'paste-broken-mode')
  const pasted = await pasteHtml(page, '<h2>小标题</h2><p>内容</p>', '小标题\n内容')
  await breakNextPaste(page)
  await choosePasteMode(page, '匹配目标格式')
  await expect.poll(async () => docMessages(page)).toEqual([UNDONE])
  await expect.poll(async () => outline(bodyOf(await docSnapshot(page)))).toEqual(outline(bodyOf(pasted)))
  await expectOneStep(page, base, bodyOf(pasted).dataStream)
  await expectSavedAndReopened(page, documentId)
})

test.describe('US-M6-11 纯文本与粘贴选项（M6-P4 S6）', { tag: '@test-build' }, () => {
  test('US-M6-11 几行网址：每一行的链接是它自己的地址（UR-015）；保存重开一致', async ({ page }) => {
    const { documentId, base } = await openBlank(page, 'paste-urls')
    await pasteIntoDoc(page, { text: 'https://a.example/1\nexample.com\nhttps://b.example/2' })
    await expect.poll(async () => stream(page)).not.toBe(base)
    expect(linksOf(await docSnapshot(page))).toEqual(['https://a.example/1 → https://a.example/1', 'https://b.example/2 → https://b.example/2'])
    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-11 粘贴选项：默认保留源格式；匹配目标格式用目标段落的样式，加粗与编号还在；仅保留文本只剩文字与分段；切回来与第一次相同；换过几次仍是一步撤销；保存重开一致', async ({ page }) => {
    const { documentId, base, at } = await openBlank(page, 'paste-modes')
    const html = '<h2>小标题</h2><p>正文<b style="color:red">加粗</b></p><ul><li>一项</li></ul>'
    const lines = ['H2 小标题', '正文加粗', 'BULLET_LIST@0 一项', '']
    /** “加粗”两个字：粗不粗、颜色；目标的样式由 SDK 照光标处写全（字体、字号、颜色） */
    const looks = (snapshot: string) => stylesOf(bodyOf(snapshot), '加粗').map(({ bl, cl }) => [bl ?? 0, cl])
    const RED = { rgb: '#ff0000' }
    const TARGET = { rgb: '#1b1c1f' }
    const first = await pasteHtml(page, html, '小标题\n正文加粗\n一项')
    expect(outline(bodyOf(first), at)).toEqual(lines)
    expect(looks(first)).toEqual([[1, RED], [1, RED]])

    await switchPasteMode(page, '匹配目标格式')
    const matched = await docSnapshot(page)
    expect(outline(bodyOf(matched), at), '标题用目标段落的样式').toEqual(['小标题', '正文加粗', 'BULLET_LIST@0 一项', ''])
    expect(looks(matched), '加粗还在，颜色是目标的').toEqual([[1, TARGET], [1, TARGET]])

    await switchPasteMode(page, '仅保留文本')
    const plain = await docSnapshot(page)
    expect(outline(bodyOf(plain), at).filter(line => line !== '')).toEqual(['小标题', '正文加粗', '一项'])
    expect(looks(plain), '不粗，颜色是目标的').toEqual([[0, TARGET], [0, TARGET]])

    await switchPasteMode(page, '保留源格式')
    const again = await docSnapshot(page)
    expect(outline(bodyOf(again), at)).toEqual(lines)
    expect(looks(again)).toEqual(looks(first))
    expect(offsetOf(bodyOf(again), '小标题')).toBe(at)

    // 最后停在与第一次不同的一种，重做回来的是哪一种才看得出
    await switchPasteMode(page, '匹配目标格式')
    await expectOneStep(page, base, bodyOf(matched).dataStream)
    const redone = await docSnapshot(page)
    expect(outline(bodyOf(redone), at), '重做回来的是最后选的那一种').toEqual(outline(bodyOf(matched), at))
    expect(looks(redone)).toEqual(looks(matched))
    await expectSavedAndReopened(page, documentId)
  })

  test('US-M6-11 仅保留文本：格与格之间是制表符，表格下面的文字另起一行（UR-063）', async ({ page }) => {
    const { at } = await openBlank(page, 'paste-text-only')
    await pasteHtml(page, `<p>上面</p>${GRID}<p>下面</p>`)
    await wait(page, QUIET_MS)
    await switchPasteMode(page, '仅保留文本')
    // 连空行一起比：表格与下面的文字之间只换一次行；末尾的空段落是网页内容以段落结束时带来的
    expect(outline(bodyOf(await docSnapshot(page)), at)).toEqual(['上面', '一\t二', '三\t四', '下面', ''])
    // 表格在最末尾时后面不多出一行
    await wait(page, QUIET_MS)
    await undoByShortcut(page)
    await wait(page, QUIET_MS)
    await pasteHtml(page, `<p>上面</p>${GRID}`)
    await wait(page, QUIET_MS)
    await switchPasteMode(page, '仅保留文本')
    expect(outline(bodyOf(await docSnapshot(page)), at)).toEqual(['上面', '一\t二', '三\t四'])
  })

  test('US-M6-11 粘贴之后画面跟着滚动：“粘贴选项”每次都出来（UR-065）', async ({ page }) => {
    await openBlank(page, 'paste-scroll')
    await page.setViewportSize({ width: 1280, height: 720 })
    for (let turn = 1; turn <= 6; turn += 1) {
      await wait(page, QUIET_MS)
      // 二十段，光标到了画面下面，画面跟着滚
      await pasteHtml(page, '<p><b>粗</b>一段</p>'.repeat(20), '文字')
      await expect(page.locator('[data-u-comp="rect-popup"]').getByRole('button', { name: '粘贴选项' }), `第 ${turn} 次`).toBeVisible()
    }
  })
})

test('US-M6-11 查看者：能复制，粘贴不进来，文档不变', { tag: '@test-build' }, async ({ page }) => {
  const author = await createUser('paste-author', '作者')
  const viewer = await createUser('paste-viewer', '查看者')
  const documentId = await openDoc(page, 'paste-read', undefined, author)
  await grantDocument(documentId, viewer, 'viewer', author)
  await loginThroughApi(page, viewer)
  await openReader(page, documentId, 'steady')
  await recordClipboard(page)
  const opened = await docSnapshot(page)
  await focusDoc(page)
  await setDocSelection(page, '居中段落', 0, 4)
  expect((await copySelected(page)).text).toBe('居中段落')
  await pasteIntoDoc(page, { html: '<p>不该进来</p>', text: '不该进来' })
  await wait(page, QUIET_MS)
  expect(await docSnapshot(page)).toBe(opened)
})
