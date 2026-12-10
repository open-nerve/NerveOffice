// US-M6-08 用大纲侧栏浏览长文档（M6-P2 S8；总设计的故事：侧栏列出标题与 H1–H5，点击跳转；阅读模式下同样可用；不写入任何内容。
// P2 设计 §3.9）。
// - 长文档（support/doc-samples.ts 的 docOutlineSampleFor）：标题、副标题与一到五级标题各一段，带 SDK 设标题时写下的 headingId，
//   标题之间与文末都是长正文；
// - 大纲是 docs-ui 的侧栏（UniverDocsUIPlugin 的 toc: true）：“文档大纲”按钮收起与展开，导航“文档大纲”里每个标题一项（按钮，名字是标题的文字），
//   当前所在的一项 aria-current="location"。副标题不列（SDK 的大纲只列标题与一到五级）。文档左边的空白不到 240 像素时它是浮层，
//   点了一项就收起：每次点之前先看它展开着没有；
// - 点击跳转：编辑器的主视口滚到这个标题（滚动位置一项比一项大），这一项成为当前项；再把光标放到标题的段首，SDK 把隐藏的输入框挪到光标处，
//   它在画布顶部一带，滚动位置也没变（标题已在屏幕上，设选区不用再滚）。最后点“标题”滚回去，同样落在标题上；
// - 查看者、能编辑的人在阅读时（还没进入编辑）与编辑时都这样；全程没有改动文档的 mutation、没有保存请求，内存里的内容与打开时相同；
// - 编辑时另核对大纲跟着内容变：把一段正文设成标题2，大纲里多出这一项、点它跳过去；撤销之后这一项没了。
// 用到探针（只在测试构建里）：标签 @test-build
import type { Page } from '@playwright/test'
import type { DocScene } from '../../support/doc-read-only.ts'
import { caretPoint, chooseFromRibbon, docRibbonItem } from '../../support/doc-format.ts'
import { docCanvas, docCommandMark, docContentOf, docSnapshot, docViewState, expectDocUnchanged, focusDoc, setDocSelection, waitForDocCommand } from '../../support/doc-probe.ts'
import { docScene } from '../../support/doc-read-only.ts'
import { DOC_OUTLINE_HEADINGS, docOutlineSampleFor, outlineBodyText } from '../../support/doc-samples.ts'
import { expect, test } from '../../support/fixtures.ts'
import { watch } from '../../support/read-only.ts'
import { loginThroughApi } from '../../support/session.ts'
import { EDITOR_TEST_TIMEOUT, enterEditButton, openAndEnterEditing, openReader, saveStatus } from '../../support/sheet.ts'

// 打开编辑器的用例：整份 spec 放宽时限（support/sheet.ts 里有实测数字与理由）
test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

/** 大纲里按先后列出的标题：标题与一到五级（副标题不列） */
const LISTED = [DOC_OUTLINE_HEADINGS.title, ...DOC_OUTLINE_HEADINGS.levels]

/** 收起与展开大纲的按钮 */
function outlineToggle(page: Page) {
  return page.getByRole('button', { name: '文档大纲', exact: true })
}

/** 大纲（展开时才在页面上） */
function outline(page: Page) {
  return page.getByRole('navigation', { name: '文档大纲', exact: true })
}

/** 大纲里文字是 text 的一项 */
function outlineItem(page: Page, text: string) {
  return outline(page).getByRole('button', { name: text, exact: true })
}

/** 大纲收起着就展开（浮层时点了一项就收起） */
async function showOutline(page: Page): Promise<void> {
  if (!await outline(page).isVisible()) {
    await expect(outlineToggle(page), '页面上有“文档大纲”按钮').toBeVisible()
    await outlineToggle(page).click()
  }
  await expect(outline(page)).toBeVisible()
}

/** 主视口现在滚到的位置（内容坐标） */
async function scrollY(page: Page): Promise<number> {
  return (await docViewState(page))?.scroll.y ?? Number.NaN
}

/**
 * 点大纲里的 text：主视口从 from 往 direction 滚（down 往下、up 往上），这一项成为当前项；标题在画布顶部一带——光标放到它的段首，
 * 输入框在画布上方四分之一以内，滚动位置不变。交回跳过去之后的滚动位置
 */
async function expectJump(page: Page, text: string, from: number, direction: 'down' | 'up'): Promise<number> {
  await showOutline(page)
  await outlineItem(page, text).click()
  if (direction === 'down')
    await expect.poll(async () => scrollY(page), { message: `点“${text}”往下滚` }).toBeGreaterThan(from)
  else
    await expect.poll(async () => scrollY(page), { message: `点“${text}”往上滚` }).toBeLessThan(from)
  const landed = await scrollY(page)
  await showOutline(page)
  await expect(outlineItem(page, text), `“${text}”成为当前项`).toHaveAttribute('aria-current', 'location')
  const canvas = await docCanvas(page).boundingBox()
  expect(canvas, '看得见画布').not.toBeNull()
  const top = canvas?.y ?? 0
  const height = canvas?.height ?? 0
  const caret = await caretPoint(page, text, 0)
  expect(await scrollY(page), `“${text}”已在屏幕上：设选区不用再滚`).toBe(landed)
  expect(caret.y - top, `“${text}”在画布顶部一带`).toBeGreaterThanOrEqual(0)
  expect(caret.y - top, `“${text}”在画布顶部一带`).toBeLessThan(height / 4)
  return landed
}

/**
 * 大纲的整套核对：列出标题与一到五级（副标题不列）；从一级到五级逐项点，每项都跳过去、一项比一项远；再点标题滚回去；收起与展开。
 * 全程不写入：没有改动文档的 mutation，内存里的内容与开始时相同
 */
async function expectOutlineBrowses(page: Page, who: string): Promise<void> {
  const opened = await docSnapshot(page)
  const mark = await docCommandMark(page)
  await showOutline(page)
  await expect(outline(page).getByRole('button'), `${who}：大纲列出标题与一到五级，副标题不列`).toHaveText(LISTED)
  let landed = await scrollY(page)
  expect(landed, `${who}：打开时在文首`).toBe(0)
  for (const text of DOC_OUTLINE_HEADINGS.levels)
    landed = await expectJump(page, text, landed, 'down')
  // 标题段落也按它的位置滚（它上面还有页边距，滚动位置不是 0；文档里没有标题段落时 SDK 才另列文档名、点它回到 0）
  await expectJump(page, DOC_OUTLINE_HEADINGS.title, landed, 'up')

  await showOutline(page)
  await outlineToggle(page).click()
  await expect(outline(page), `${who}：收起`).toBeHidden()
  await expect(outlineToggle(page)).toHaveAttribute('aria-expanded', 'false')
  await outlineToggle(page).click()
  await expect(outline(page), `${who}：展开`).toBeVisible()
  await expect(outlineToggle(page)).toHaveAttribute('aria-expanded', 'true')
  await expectDocUnchanged(page, opened, mark, `${who}：`)
}

/** 长文档的场景 */
async function outlineScene(prefix: string): Promise<DocScene> {
  return docScene(prefix, docOutlineSampleFor)
}

test.describe('US-M6-08 用大纲侧栏浏览长文档', { tag: '@test-build' }, () => {
  test('查看者在阅读时：大纲列出标题与一到五级标题（副标题不列），点每一项都跳到那个标题（最后点标题滚回去），能收起与展开；不写入任何内容', async ({ page }) => {
    const s = await outlineScene('dol-viewer')
    const watched = watch(page, s.documentId)
    await loginThroughApi(page, s.viewer)
    await openReader(page, s.documentId, 'steady')
    await expect(saveStatus(page)).toHaveText('只能查看')
    await expectOutlineBrowses(page, '查看者')
    expect(watched.saves).toEqual([])
    expect(watched.pageErrors).toEqual([])
  })

  test('能编辑的人在阅读时（还没进入编辑）：大纲同样列出、跳转、收起与展开；不写入任何内容', async ({ page }) => {
    const s = await outlineScene('dol-reader')
    const watched = watch(page, s.documentId)
    await loginThroughApi(page, s.author)
    await openReader(page, s.documentId, 'steady')
    await expect(enterEditButton(page)).toBeVisible()
    await expectOutlineBrowses(page, '阅读时')
    expect(watched.saves).toEqual([])
    expect(watched.pageErrors).toEqual([])
  })

  test('编辑时：大纲同样列出、跳转、收起与展开，不写入任何内容；把一段正文设成标题2，大纲里多出这一项、点它跳过去，撤销之后没了', async ({ page }) => {
    const s = await outlineScene('dol-editor')
    const watched = watch(page, s.documentId)
    await loginThroughApi(page, s.author)
    await openAndEnterEditing(page, s.documentId, 'steady')
    await expectOutlineBrowses(page, '编辑时')
    expect(watched.saves, '只看大纲：没有保存请求').toEqual([])

    await test.step('大纲跟着内容变：第 3 段正文（副标题与一级标题之间）设成标题2', async () => {
      const opened = await docSnapshot(page)
      const heading = outlineBodyText(3)
      await focusDoc(page)
      await setDocSelection(page, heading, 1)
      const mark = await docCommandMark(page)
      await chooseFromRibbon(page, 'doc.command.set-paragraph-named-style', '标题2')
      await waitForDocCommand(page, mark, { phase: 'executed', id: 'doc.command.set-paragraph-named-style' })
      await showOutline(page)
      await expect(outline(page).getByRole('button'), '多出这一项，在标题与一级标题之间').toHaveText([LISTED[0] ?? '', heading, ...LISTED.slice(1)])
      // 现在停在标题（上一步最后点的），新的这一项在它下面
      await expectJump(page, heading, await scrollY(page), 'down')

      const undone = await docCommandMark(page)
      await docRibbonItem(page, 'univer.command.undo').click()
      await waitForDocCommand(page, undone, { phase: 'executed', id: 'univer.command.undo' })
      expect(docContentOf(await docSnapshot(page)), '撤销之后与打开时相同').toEqual(docContentOf(opened))
      await showOutline(page)
      await expect(outline(page).getByRole('button'), '撤销之后这一项没了').toHaveText(LISTED)
    })

    expect(watched.pageErrors).toEqual([])
  })
})
