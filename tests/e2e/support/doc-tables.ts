// 文字文档表格的 E2E 共用部分（M6-P3 S4 spec §5.2；specs/doc-editor/tables.spec.ts 与 slash.spec.ts）：
// - SDK 新建的空表格的 dataStream（docs-ui 1.0.1 的 genEmptyTable，lib/es/index.js:4695：每格是一个空段落加节的结尾），以及各格有文字时的；
// - 插入表格的对话框（docs-ui 的 DocCreateTableOperation 经确认框打开，标题是 docs-ui.toolbar.table.insert“插入表格”；行数与列数是
//   design 的 InputNumber，输入框改了即生效）；
// - 功能区“插入”页签上的“表格”按钮（doc.menu.table）与它下拉里的“插入表格”；
// - 段落把手（docs-ui 的段落菜单，:28949 的 data-u-comp="paragraph-menu"）：鼠标停在一段的文字上时出现，点开是这一段的菜单；停在表格的
//   上沿时是表格的把手；
// - 单元格的右键菜单、拖着选中几格；连同合并的格子把表格画成几行字（M6-P4 S11）；
// - 锚点在单元格里的浮动图片的样本（改前由 SDK 自己拖进去、保存下来，S4 spec §5.2 第 8 条）。
import type { Locator, Page } from '@playwright/test'
import type { CanvasPoint } from './doc-format.ts'
import { readFileSync } from 'node:fs'
import { DOC_TABLE_TOKENS } from '@nerve-office/contracts'
import { LINE_INSET } from './doc-format.ts'
import { docViewState } from './doc-probe.ts'
import { expect } from './fixtures.ts'
import { nextFrames } from './read-only.ts'

/** 各格的文字（按行）组成的表格的 dataStream：每格是这段文字、一个段落的结尾与节的结尾 */
export function tableStreamOf(cells: readonly (readonly string[])[]): string {
  const { tableStart, rowStart, cellStart, cellEnd, rowEnd, tableEnd } = DOC_TABLE_TOKENS
  return `${tableStart}${cells.map(row => `${rowStart}${row.map(text => `${cellStart}${text}\r\n${cellEnd}`).join('')}${rowEnd}`).join('')}${tableEnd}`
}

/** SDK 新建的 rows 行 cols 列的空表格的 dataStream */
export function emptyTableStream(rows: number, cols: number): string {
  return tableStreamOf(Array.from({ length: rows }, () => Array.from<string>({ length: cols }).fill('')))
}

/** 插入表格的对话框 */
export function tableDialog(page: Page): Locator {
  return page.getByRole('dialog').filter({ hasText: '插入表格' })
}

/** 对话框里的行数与列数 */
export interface TableSize {
  readonly rows: number
  readonly cols: number
}

/** 等对话框打开；size 给出时填上行数与列数（省略时是 SDK 默认的 3 行 5 列），点“确定”，等对话框关上 */
export async function confirmTableDialog(page: Page, size?: TableSize): Promise<void> {
  const dialog = tableDialog(page)
  await expect(dialog, '插入表格的对话框打开').toBeVisible()
  if (size !== undefined) {
    const inputs = dialog.locator('input')
    await expect(inputs, '对话框里有行数与列数两个输入框').toHaveCount(2)
    await inputs.nth(0).fill(String(size.rows))
    await inputs.nth(1).fill(String(size.cols))
  }
  await dialog.getByRole('button', { name: '确定' }).click()
  await expect(dialog, '确定之后对话框关上').toHaveCount(0)
}

/** 光标在空段落里：键入 `/`，在平台的菜单里按键选“插入表格”（倒数第二项），打开对话框 */
export async function openTableDialogFromSlashMenu(page: Page): Promise<void> {
  await page.keyboard.press('/')
  const menu = page.locator('[data-nerve-slash-menu="menu"]')
  await expect(menu, '平台的菜单打开').toBeVisible()
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  await expect(menu.locator('[aria-selected="true"]'), '当前项').toHaveText('插入表格')
  await page.keyboard.press('Enter')
}

/** 等对话框打开，点“取消”，等对话框关上 */
export async function cancelTableDialog(page: Page): Promise<void> {
  const dialog = tableDialog(page)
  await expect(dialog, '插入表格的对话框打开').toBeVisible()
  await dialog.getByRole('button', { name: '取消' }).click()
  await expect(dialog, '取消之后对话框关上').toHaveCount(0)
}

/** 功能区的页签（“开始”“插入”） */
export function ribbonTab(page: Page, name: '开始' | '插入'): Locator {
  return page.locator('[data-u-comp="ribbon-header-menu"]').getByRole('tab').filter({ hasText: name })
}

/** 功能区“插入”页签上的“表格”按钮 */
export function ribbonTableButton(page: Page): Locator {
  return page.locator('[data-u-comp="ribbon-toolbar"] [data-u-command="doc.menu.table"]')
}

/** 切到“插入”页签，点“表格”按钮，在下拉里选“插入表格”（打开对话框） */
export async function insertTableFromRibbon(page: Page): Promise<void> {
  await ribbonTab(page, '插入').click()
  await ribbonTableButton(page).click()
  await page.getByRole('menuitem', { name: '插入表格' }).filter({ visible: true }).click()
}

/** 键盘焦点在这份文档的隐藏输入框里 */
export async function focusInDocInput(page: Page): Promise<boolean> {
  return page.evaluate(() => document.activeElement?.id === `__editor_${window.__nerveDocProbe?.document.getId()}`)
}

/** SDK 隐藏输入框的容器所在的位置（它挪到光标的左上角）；读不到时为空串 */
async function inputPosition(page: Page): Promise<string> {
  return page.evaluate(() => {
    const unitId = window.__nerveDocProbe?.document.getId()
    const box = document.getElementById(`__editor_${unitId}`)?.parentElement?.getBoundingClientRect()
    return box === undefined ? '' : `${box.left},${box.top}`
  })
}

/**
 * 正文偏移 at 处的光标位置（页面坐标，光标的左上角）：经探针把光标放到那里，等 SDK 把隐藏输入框挪过去（隔两帧读两次相同才算挪好；
 * 同 doc-format.ts 的 caretPoint，那里按文字定位）。之后在这一点往下 LINE_INSET 点画布，就点在这一行上
 */
export async function caretPointAt(page: Page, at: number): Promise<CanvasPoint> {
  await page.evaluate((offset) => {
    const document = window.__nerveDocProbe?.document
    if (document === undefined)
      throw new Error('页面里没有文字文档的探针')
    document.setSelection(offset, offset)
  }, at)
  return settledCaret(page, `等 SDK 把输入框挪到偏移 ${at}`)
}

/** 光标现在的位置（页面坐标，光标的左上角），不动选区：等 SDK 的隐藏输入框停稳。光标滚出画面时在画布外面 */
export async function currentCaretPoint(page: Page): Promise<CanvasPoint> {
  return settledCaret(page, '等 SDK 把输入框挪到光标处')
}

async function settledCaret(page: Page, message: string): Promise<CanvasPoint> {
  let last = ''
  await expect.poll(async () => {
    await nextFrames(page)
    const current = await inputPosition(page)
    const settled = current !== '' && current === last
    last = current
    return settled
  }, { message }).toBe(true)
  const [x = Number.NaN, y = Number.NaN] = last.split(',').map(Number)
  return { x, y }
}

/**
 * 偏移 at 处的光标位置，量完把光标放回原处（原来没有光标时留在 at）。真实的界面上只是鼠标移过去，光标还在别处：把手的菜单、悬停链接的弹窗要落在
 * 鼠标指着的那一处，不能因为用例恰好把光标留在那里才对（UR-087 就是这样漏过去的）
 */
export async function pointAt(page: Page, at: number): Promise<CanvasPoint> {
  const before = await docViewState(page)
  const point = await caretPointAt(page, at)
  if (before?.selection === undefined)
    return point
  const measured = await docViewState(page)
  await page.evaluate(({ start, end }) => window.__nerveDocProbe?.document.setSelection(start, end), before.selection)
  await settledCaret(page, '等光标回到原处')
  const after = await docViewState(page)
  expect(after?.scroll, '前提：光标回到原处时画面没有滚动，量到的位置还对').toEqual(measured?.scroll)
  return point
}

/** 段落把手 */
export function paragraphHandle(page: Page): Locator {
  return page.locator('[data-u-comp="paragraph-menu"]')
}

/** 让偏移 at 所在那一段的段落把手出现：鼠标移到这一行上（分两步移，SDK 按鼠标的移动判定停在哪一段），光标不动 */
export async function showParagraphHandle(page: Page, at: number): Promise<void> {
  const point = await pointAt(page, at)
  await page.mouse.move(point.x + 4, point.y + LINE_INSET)
  await page.mouse.move(point.x + 8, point.y + LINE_INSET + 1)
  await expect(paragraphHandle(page), `偏移 ${at} 那一段的段落把手出现`).toBeVisible()
}

/** 段落把手的菜单里看得见的一项 */
export function paragraphMenuItem(page: Page, label: string): Locator {
  return page.getByText(label, { exact: true }).filter({ visible: true })
}

/** 点开偏移 at 那一段的段落把手，菜单留着 */
export async function openParagraphMenu(page: Page, at: number): Promise<void> {
  await showParagraphHandle(page, at)
  await openHandleMenu(page, [])
}

/** 偏移 at 那一段的段落把手：点开菜单，依次选 path（中间各级悬停展开子菜单，最后一级点击） */
export async function chooseFromParagraphMenu(page: Page, at: number, path: readonly string[]): Promise<void> {
  await showParagraphHandle(page, at)
  await chooseFromHandle(page, path)
}

/** 表格的把手（cell 是它第一格的偏移）：鼠标移到表格的上沿，它出现，光标不动；点开菜单，依次选 path */
export async function chooseFromTableMenu(page: Page, cell: number, path: readonly string[]): Promise<void> {
  const point = await pointAt(page, cell)
  await page.mouse.move(point.x + 300, point.y - 60)
  await page.mouse.move(point.x + 300, point.y - 45, { steps: 4 })
  await expect(paragraphHandle(page).locator('.univerjs-icon-grid-icon'), '表格的把手出现').toBeVisible()
  await chooseFromHandle(page, path)
}

async function chooseFromHandle(page: Page, path: readonly string[]): Promise<void> {
  await openHandleMenu(page, path.slice(0, -1))
  const item = paragraphMenuItem(page, path.at(-1) ?? '')
  await expect(item, `段落把手的菜单里有“${path.at(-1)}”`).toBeVisible()
  await item.click()
}

/** 点开把手的菜单，依次悬停 path 展开各级子菜单 */
async function openHandleMenu(page: Page, path: readonly string[]): Promise<void> {
  await paragraphHandle(page).click()
  for (const label of path) {
    const item = paragraphMenuItem(page, label)
    await expect(item, `段落把手的菜单里有“${label}”`).toBeVisible()
    await item.hover()
  }
}

/**
 * 偏移 at 那一段的段落把手：菜单（path 为空）或子菜单里的一个图标按钮（样式、列表、对齐、颜色），按名字认。
 * 色块没有名字，SDK 写的是它的菜单项 id
 */
export async function pickIconFromParagraphMenu(page: Page, at: number, path: readonly string[], icon: string): Promise<void> {
  await showParagraphHandle(page, at)
  await openHandleMenu(page, path)
  const menu = path.length === 0 ? page.locator('section') : page.locator('[data-u-context-menu-submenu]')
  const button = menu.getByRole('button', { name: icon, exact: true }).filter({ visible: true })
  await expect(button, `段落把手的菜单里有“${[...path, icon].join(' → ')}”`).toBeVisible()
  await button.click()
}

/** 单元格里右键（at 是格子里的偏移）：点开右键菜单，悬停 path[0] 展开子菜单，点 path[1] */
export async function chooseFromCellMenu(page: Page, at: number, path: readonly [string, string]): Promise<void> {
  const point = await caretPointAt(page, at)
  await openCellMenu(page, { x: point.x + 1, y: point.y + LINE_INSET }, path)
}

/** 在画布的这一点右键，不先动选区：选中了几格时用 */
export async function openCellMenu(page: Page, { x, y }: CanvasPoint, path: readonly [string, string]): Promise<void> {
  await page.mouse.click(x, y, { button: 'right' })
  // 右键菜单的面板（ui 的 ContextMenuPanel，tabIndex -1 的根）按单元格里也有的“段落设置”认
  const panel = page.locator('div[tabindex="-1"]').filter({ has: page.getByText('段落设置', { exact: true }) }).last()
  await expect(panel, '右键菜单打开').toBeVisible()
  await panel.getByText(path[0], { exact: true }).hover()
  await page.locator('[data-u-context-menu-submenu]').getByText(path[1], { exact: true }).click()
}

/** 从偏移 from 按下鼠标拖到偏移 to 松开（分别在两格里）：选中一片格子。交回松开的地方 */
export async function dragAcrossCells(page: Page, from: number, to: number): Promise<CanvasPoint> {
  const place = async (at: number): Promise<CanvasPoint> => {
    const { x, y } = await caretPointAt(page, at)
    return { x: x + 1, y: y + LINE_INSET }
  }
  const start = await place(from)
  const end = await place(to)
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move((start.x + end.x) / 2, (start.y + end.y) / 2, { steps: 5 })
  await page.mouse.move(end.x, end.y, { steps: 5 })
  await page.mouse.up()
  return end
}

interface TableSnapshot {
  readonly body: { readonly dataStream: string }
  readonly tableSource?: Readonly<Record<string, { readonly tableRows: readonly { readonly tableCells: readonly { readonly rowSpan?: number, readonly columnSpan?: number }[] }[] }>>
}

/**
 * 快照里仅有的一张表格画成几行字：一格写它的文字，被左边的格子盖住的写 ←，被上面的盖住的写 ↑。盖住的格子对不上（没有谁盖着它、里面还有字、
 * 两处合并叠在一起）时写 ？
 */
export function drawnTable(snapshotText: string): string[][] {
  const { body: { dataStream }, tableSource = {} } = JSON.parse(snapshotText) as TableSnapshot
  const [source, ...others] = Object.values(tableSource)
  expect([source, ...others], '快照里正好一张表格').toHaveLength(1)
  const { tableStart, tableEnd, rowStart, cellStart, cellEnd } = DOC_TABLE_TOKENS
  const texts = dataStream.slice(dataStream.indexOf(tableStart), dataStream.indexOf(tableEnd)).split(rowStart).slice(1).map(row => row.split(cellStart).slice(1).map(cell => cell.slice(0, cell.indexOf(cellEnd)).replace(/\r\n$/, '')))
  const spans = source?.tableRows.map(row => row.tableCells.map(({ rowSpan = 1, columnSpan = 1 }) => ({ rowSpan, columnSpan }))) ?? []
  const drawn = texts.map((row, line) => row.map((text, column) => {
    const { rowSpan, columnSpan } = spans[line]?.[column] ?? { rowSpan: 0, columnSpan: 0 }
    return rowSpan > 0 && columnSpan > 0 ? text : '？'
  }))
  for (const [row, line] of spans.entries()) {
    for (const [column, { rowSpan, columnSpan }] of line.entries()) {
      for (let covered = 1; covered < rowSpan * columnSpan; covered += 1) {
        const [below, right] = [row + Math.floor(covered / columnSpan), column + covered % columnSpan]
        const target = drawn[below] ?? []
        target[right] = target[right] === '？' && texts[below]?.[right] === '' ? below === row ? '←' : '↑' : '？？'
      }
    }
  }
  return drawn
}

/** 锚点在单元格里的浮动图片的样本（doc-all 经 SDK 拖动之后保存下来，换上占位；createRoundtripDocument 的模板） */
export function floatingImageInCellTemplate(): string {
  return readFileSync(new URL('doc-tables/floating-image-in-cell.json', import.meta.url), 'utf8')
}
