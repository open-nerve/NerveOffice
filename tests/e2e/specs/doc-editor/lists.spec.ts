// US-M6-03 使用列表（M6-P2 S8；总设计的故事：有序、无序、复选列表与层级：入口、撤销重做、保存重开都一致）。
// - 入口在界面上：功能区（开始页签）的有序列表、无序列表（按钮左半边，右半边是样式的下拉）与任务列表按钮；层级是列表项段首的
//   Tab（下一级）与 Shift+Tab（上一级，docs-ui 的 TabCommand 交给列表的自动格式：光标在段首、不是列表的第一项）；任务列表点方框勾选
//   （画布上方框所在的地方：段落文字的左边）。落笔的地方经探针放光标或选中（同只读用例）；
// - 每一步（support/doc-format.ts 的 expectUiStep）：等这一步的命令执行完，核对段落的 bullet（列表类型、同一个列表、层级），
//   点功能区的“撤销”回到之前、“重做”回到之后；
// - 最后保存、重新打开：保存的与内存里的相同，重开之后与保存的相同。三个浏览器跑同一份断言。
// 用到探针（只在测试构建里）：标签 @test-build
import type { DocBody } from '../../support/doc-format.ts'
import { caretPoint, docRibbonItem, expectSavedAndReopened, expectUiStep, LINE_INSET, paragraphOf } from '../../support/doc-format.ts'
import { focusDoc, setDocSelection } from '../../support/doc-probe.ts'
import { docScene } from '../../support/doc-read-only.ts'
import { DOC_SAMPLE_TEXT } from '../../support/doc-samples.ts'
import { expect, test } from '../../support/fixtures.ts'
import { watch } from '../../support/read-only.ts'
import { loginThroughApi } from '../../support/session.ts'
import { EDITOR_TEST_TIMEOUT, openAndEnterEditing } from '../../support/sheet.ts'

// 打开编辑器的用例：整份 spec 放宽时限（support/sheet.ts 里有实测数字与理由）
test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

/** 段落的列表项：类型、所在的列表与层级（不是列表项时为 undefined） */
function bulletOf(body: DocBody, text: string): { listType: string, listId: string, nestingLevel: number } | undefined {
  return paragraphOf(body, text).bullet
}

/** 两段都是 listType 的列表项、在同一个列表里、都在第一级 */
function expectNewList(body: DocBody, first: string, second: string, listType: string): void {
  const a = bulletOf(body, first)
  const b = bulletOf(body, second)
  expect(a, `${first}：列表项`).toMatchObject({ listType, nestingLevel: 0 })
  expect(b, `${second}：列表项`).toMatchObject({ listType, nestingLevel: 0 })
  expect(b?.listId, '两段在同一个列表里').toBe(a?.listId)
}

/** 功能区上列表按钮的左半边（右半边打开样式的下拉） */
function listButton(page: Parameters<typeof docRibbonItem>[0], id: string) {
  return docRibbonItem(page, id).locator('svg').first()
}

/** 光标放到 text 的段首，按 key（Tab 或 Shift+Tab）：交给 expectUiStep 的操作。先点画布让键盘焦点回到正文（之前点的是功能区的按钮） */
function pressAtStart(page: Parameters<typeof docRibbonItem>[0], text: string, key: string): () => Promise<void> {
  return async () => {
    await focusDoc(page)
    await setDocSelection(page, text, 0)
    await page.keyboard.press(key)
  }
}

test.describe('US-M6-03 使用列表', { tag: '@test-build' }, () => {
  test('有序、无序与任务列表：功能区的入口，Tab 与 Shift+Tab 调层级，点方框勾选；撤销重做正确，保存重开一致', async ({ page }) => {
    const s = await docScene('dls-lists')
    const watched = watch(page, s.documentId)
    await loginThroughApi(page, s.author)
    await openAndEnterEditing(page, s.documentId, 'steady')
    await focusDoc(page)
    const { centered, right } = DOC_SAMPLE_TEXT

    await test.step('有序列表：选中居中、右对齐两段，点有序列表', async () => {
      const both = `${centered}\r${right}`
      await setDocSelection(page, both, 0, both.length)
      await expectUiStep(page, {
        label: '有序列表',
        act: async () => listButton(page, 'doc.command.order-list').click(),
        command: 'doc.command.order-list',
        check: body => expectNewList(body, centered, right, 'ORDER_LIST'),
      })
    })

    for (const [key, level] of [['Tab', 1], ['Tab', 2], ['Shift+Tab', 1]] as const) {
      await test.step(`层级：第二项段首按 ${key}，到第 ${level + 1} 级`, async () => {
        await expectUiStep(page, {
          label: `${key} 到第 ${level + 1} 级`,
          act: pressAtStart(page, right, key),
          command: 'doc.command.change-list-nesting-level',
          check: (body) => {
            expect(bulletOf(body, right), '第二项的层级').toMatchObject({ listType: 'ORDER_LIST', nestingLevel: level })
            expect(bulletOf(body, centered), '第一项不变').toMatchObject({ listType: 'ORDER_LIST', nestingLevel: 0 })
          },
        })
      })
    }

    await test.step('无序列表：选中二级、三级标题两段，点无序列表；第二项按 Tab 到第二级', async () => {
      const both = '二级标题\r三级标题'
      await setDocSelection(page, both, 0, both.length)
      await expectUiStep(page, {
        label: '无序列表',
        act: async () => listButton(page, 'doc.command.bullet-list').click(),
        command: 'doc.command.bullet-list',
        check: body => expectNewList(body, '二级标题', '三级标题', 'BULLET_LIST'),
      })
      await expectUiStep(page, {
        label: '无序列表的 Tab',
        act: pressAtStart(page, '三级标题', 'Tab'),
        command: 'doc.command.change-list-nesting-level',
        check: body => expect(bulletOf(body, '三级标题')).toMatchObject({ listType: 'BULLET_LIST', nestingLevel: 1 }),
      })
    })

    await test.step('任务列表：选中四级、五级标题两段，点任务列表；点第二项的方框勾选', async () => {
      const both = '四级标题\r五级标题'
      await setDocSelection(page, both, 0, both.length)
      await expectUiStep(page, {
        label: '任务列表',
        act: async () => docRibbonItem(page, 'doc.command.check-list').click(),
        command: 'doc.command.check-list',
        check: body => expectNewList(body, '四级标题', '五级标题', 'CHECK_LIST'),
      })
      // 方框画在段落文字的左边：段首光标往左 10 像素、这一行里
      const start = await caretPoint(page, '五级标题', 0)
      await expectUiStep(page, {
        label: '勾选',
        act: async () => page.mouse.click(start.x - 10, start.y + LINE_INSET),
        command: 'doc.command.toggle-check-list',
        check: (body) => {
          expect(bulletOf(body, '五级标题'), '勾上了').toMatchObject({ listType: 'CHECK_LIST_CHECKED', nestingLevel: 0 })
          expect(bulletOf(body, '四级标题'), '另一项没勾').toMatchObject({ listType: 'CHECK_LIST' })
        },
      })
    })

    await expectSavedAndReopened(page, s.documentId)
    expect(watched.pageErrors).toEqual([])
  })
})
